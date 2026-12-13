"""AI-powered topic and subtopic extraction with chunk-verified page provenance."""

from dataclasses import dataclass

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.material import MaterialChunk, StudyMaterial
from app.models.topic import Subtopic, Topic
from app.services.gemini_client import generate_structured_json

MIN_MATERIAL_CHARS = 50
MIN_MATERIAL_WORDS = 10
MAX_CONTEXT_CHARS = 60_000


class TopicExtractionError(Exception):
    """Raised when topic extraction fails validation or produces unusable output."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class _ExtractedSubtopic(BaseModel):
    name_en: str = ""
    name_hi: str = ""
    summary_en: str = ""
    summary_hi: str = ""
    evidence_chunk_ids: list[str] = Field(default_factory=list)


class _ExtractedTopic(BaseModel):
    name_en: str = ""
    name_hi: str = ""
    summary_en: str = ""
    summary_hi: str = ""
    explanation_en: str = ""
    explanation_hi: str = ""
    key_points_en: list[str] = Field(default_factory=list)
    key_points_hi: list[str] = Field(default_factory=list)
    common_mistakes_en: list[str] = Field(default_factory=list)
    common_mistakes_hi: list[str] = Field(default_factory=list)
    evidence_chunk_ids: list[str] = Field(default_factory=list)
    subtopics: list[_ExtractedSubtopic] = Field(default_factory=list)


class _TopicExtractionPayload(BaseModel):
    topics: list[_ExtractedTopic] = Field(default_factory=list)


class _LocalizedSubtopicPatch(BaseModel):
    subtopic_id: str
    name: str
    summary: str = ""


class _LocalizedTopicPatch(BaseModel):
    topic_id: str
    name: str
    summary: str = ""
    explanation: str = ""
    key_points: list[str] = Field(default_factory=list)
    common_mistakes: list[str] = Field(default_factory=list)
    subtopics: list[_LocalizedSubtopicPatch] = Field(default_factory=list)


class _TopicLocalizationPayload(BaseModel):
    topics: list[_LocalizedTopicPatch] = Field(default_factory=list)


@dataclass(frozen=True)
class TopicExtractionResult:
    """Result returned after extracting or reusing topics for a material."""

    material_id: str
    already_extracted: bool
    topics: list[Topic]


def _build_grounded_context(material: StudyMaterial, chunks: list[MaterialChunk]) -> str:
    """Assemble chunk-ID and page-annotated source text from stored material chunks."""
    parts: list[str] = []
    total_chars = 0

    for chunk in chunks:
        text = chunk.content.strip()
        if not text:
            continue
        if material.source_type == "pdf" and chunk.page_number is not None:
            header = f"[CHUNK_ID: {chunk.id} | PAGE: {chunk.page_number}]"
        else:
            header = f"[CHUNK_ID: {chunk.id}]"
        block = f"{header}\n{text}"

        if total_chars + len(block) > MAX_CONTEXT_CHARS:
            remaining = MAX_CONTEXT_CHARS - total_chars
            if remaining > 200:
                parts.append(block[:remaining].rstrip() + "\n[Truncated due to context budget]")
            break

        parts.append(block)
        total_chars += len(block) + 2

    return "\n\n".join(parts)


def validate_evidence_chunk_ids(
    raw_chunk_ids: list[str],
    chunks_by_id: dict[str, MaterialChunk],
) -> tuple[list[MaterialChunk], list[str]]:
    """Filter returned chunk IDs against actual material chunks, rejecting unknown IDs."""
    verified_chunks: list[MaterialChunk] = []
    rejected_ids: list[str] = []
    seen_ids: set[str] = set()

    for raw_id in raw_chunk_ids:
        clean_id = (raw_id or "").strip()
        if not clean_id:
            continue
        if clean_id in seen_ids:
            continue
        seen_ids.add(clean_id)

        chunk = chunks_by_id.get(clean_id)
        if chunk is not None:
            verified_chunks.append(chunk)
        else:
            rejected_ids.append(clean_id)

    return verified_chunks, rejected_ids


def derive_page_bounds(
    verified_chunks: list[MaterialChunk],
    *,
    is_pdf: bool,
) -> tuple[int | None, int | None]:
    """Derive exact page bounds exclusively from verified chunks (never LLM page guesses)."""
    if not is_pdf or not verified_chunks:
        return None, None
    pages = sorted({c.page_number for c in verified_chunks if c.page_number is not None})
    if not pages:
        return None, None
    return pages[0], pages[-1]


def _clean_list(values: list[str], limit: int) -> list[str]:
    """Strip and filter non-empty list items up to limit."""
    return [v.strip() for v in values if v and v.strip()][:limit]


def build_verified_topics(
    extracted: _TopicExtractionPayload,
    *,
    user_id: str,
    material_id: str,
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
    language: str = "en",
) -> list[Topic]:
    """Build deduplicated bilingual Topic and Subtopic ORM rows with verified chunk provenance."""
    seen_topic_names: set[str] = set()
    new_topics: list[Topic] = []
    lang = (language or "en").strip().lower()

    for item in extracted.topics:
        clean_name_en = item.name_en.strip()
        clean_name_hi = item.name_hi.strip()
        primary_name = (
            (clean_name_hi or clean_name_en)
            if lang == "hi"
            else (clean_name_en or clean_name_hi)
        )
        if not primary_name:
            continue
        norm_name = (clean_name_en or primary_name).casefold()
        if norm_name in seen_topic_names:
            continue

        topic_chunks, _rejected_topic_ids = validate_evidence_chunk_ids(
            item.evidence_chunk_ids,
            chunks_by_id,
        )
        if not topic_chunks:
            # Reject topics whose evidence chunk IDs are missing or unknown for this material.
            continue

        seen_topic_names.add(norm_name)
        p_start, p_end = derive_page_bounds(topic_chunks, is_pdf=is_pdf)
        topic_chunk_ids = [c.id for c in topic_chunks]

        summary_en = item.summary_en.strip()[:1000] or None
        summary_hi = item.summary_hi.strip()[:1000] or None
        primary_summary = (summary_hi or summary_en) if lang == "hi" else (summary_en or summary_hi)

        kp_en = _clean_list(item.key_points_en, 5)
        kp_hi = _clean_list(item.key_points_hi, 5)
        primary_kp = (kp_hi or kp_en) if lang == "hi" else (kp_en or kp_hi)

        cm_en = _clean_list(item.common_mistakes_en, 3)
        cm_hi = _clean_list(item.common_mistakes_hi, 3)
        primary_cm = (cm_hi or cm_en) if lang == "hi" else (cm_en or cm_hi)

        topic_row = Topic(
            user_id=user_id,
            material_id=material_id,
            name=primary_name[:255],
            name_en=(clean_name_en or primary_name)[:255],
            name_hi=(clean_name_hi[:255] if clean_name_hi else None),
            summary=primary_summary,
            summary_en=summary_en,
            summary_hi=summary_hi,
            explanation_en=item.explanation_en.strip()[:2500] or None,
            explanation_hi=item.explanation_hi.strip()[:2500] or None,
            key_points=primary_kp or None,
            key_points_en=kp_en or None,
            key_points_hi=kp_hi or None,
            common_mistakes=primary_cm or None,
            common_mistakes_en=cm_en or None,
            common_mistakes_hi=cm_hi or None,
            source_page_start=p_start,
            source_page_end=p_end,
            source_chunk_ids=topic_chunk_ids,
            mastery_score=0.0,
            status="not_tested",
            order_index=len(new_topics),
        )

        seen_sub_names: set[str] = set()
        for sub in item.subtopics:
            sub_en = sub.name_en.strip()
            sub_hi = sub.name_hi.strip()
            sub_primary = (sub_hi or sub_en) if lang == "hi" else (sub_en or sub_hi)
            if not sub_primary:
                continue
            sub_norm = (sub_en or sub_primary).casefold()
            if sub_norm in seen_sub_names:
                continue

            sub_chunks, _rejected_sub_ids = validate_evidence_chunk_ids(
                sub.evidence_chunk_ids,
                chunks_by_id,
            )
            if not sub_chunks:
                # Reject subtopics without at least one verified material chunk ID.
                continue

            seen_sub_names.add(sub_norm)
            sub_page, _ = derive_page_bounds(sub_chunks, is_pdf=is_pdf)
            sub_sum_en = sub.summary_en.strip()[:800] or None
            sub_sum_hi = sub.summary_hi.strip()[:800] or None
            sub_sum_primary = (sub_sum_hi or sub_sum_en) if lang == "hi" else (sub_sum_en or sub_sum_hi)
            topic_row.subtopics.append(
                Subtopic(
                    name=sub_primary[:255],
                    name_en=(sub_en or sub_primary)[:255],
                    name_hi=(sub_hi[:255] if sub_hi else None),
                    summary=sub_sum_primary,
                    summary_en=sub_sum_en,
                    summary_hi=sub_sum_hi,
                    page_number=sub_page,
                    source_chunk_ids=[c.id for c in sub_chunks],
                    order_index=len(topic_row.subtopics),
                )
            )

        new_topics.append(topic_row)

    return new_topics


def _topic_needs_localization(topic: Topic, target_language: str) -> bool:
    """Return True when a Topic or its Subtopics lack metadata for target_language."""
    if target_language == "hi":
        if not topic.name_hi or not topic.explanation_hi or not topic.summary_hi:
            return True
        if topic.key_points and not topic.key_points_hi:
            return True
        if topic.common_mistakes and not topic.common_mistakes_hi:
            return True
        return any(not sub.name_hi for sub in topic.subtopics)

    if not topic.name_en or not topic.explanation_en or not topic.summary_en:
        return True
    if topic.key_points and not topic.key_points_en:
        return True
    if topic.common_mistakes and not topic.common_mistakes_en:
        return True
    return any(not sub.name_en for sub in topic.subtopics)


def _contains_devanagari(text: str | None) -> bool:
    """Return True if text contains Hindi Devanagari Unicode characters."""
    if not text:
        return False
    return any("\u0900" <= ch <= "\u097f" for ch in text)


def _backfill_same_script_columns(topic: Topic, target_language: str) -> bool:
    """Populate missing target_language columns directly when legacy text is already in that script."""
    changed = False
    is_hi_target = target_language == "hi"
    name_matches = _contains_devanagari(topic.name) if is_hi_target else not _contains_devanagari(topic.name)
    if not name_matches:
        return False

    if is_hi_target and topic.explanation_hi:
        if not topic.name_hi:
            topic.name_hi = topic.name
            changed = True
        if topic.summary and not topic.summary_hi:
            topic.summary_hi = topic.summary
            changed = True
        if topic.key_points and not topic.key_points_hi:
            topic.key_points_hi = list(topic.key_points)
            changed = True
        if topic.common_mistakes and not topic.common_mistakes_hi:
            topic.common_mistakes_hi = list(topic.common_mistakes)
            changed = True
        for sub in topic.subtopics:
            if not sub.name_hi and _contains_devanagari(sub.name):
                sub.name_hi = sub.name
                changed = True
            if sub.summary and not sub.summary_hi and _contains_devanagari(sub.summary):
                sub.summary_hi = sub.summary
                changed = True
    elif not is_hi_target and topic.explanation_en:
        if not topic.name_en:
            topic.name_en = topic.name
            changed = True
        if topic.summary and not topic.summary_en:
            topic.summary_en = topic.summary
            changed = True
        if topic.key_points and not topic.key_points_en:
            topic.key_points_en = list(topic.key_points)
            changed = True
        if topic.common_mistakes and not topic.common_mistakes_en:
            topic.common_mistakes_en = list(topic.common_mistakes)
            changed = True
        for sub in topic.subtopics:
            if not sub.name_en and not _contains_devanagari(sub.name):
                sub.name_en = sub.name
                changed = True
            if sub.summary and not sub.summary_en and not _contains_devanagari(sub.summary):
                sub.summary_hi = sub.summary_hi  # no-op preserve
                sub.summary_en = sub.summary
                changed = True
    return changed


def localize_topics_in_place(
    db: Session,
    *,
    topics: list[Topic],
    target_language: str,
) -> list[Topic]:
    """Translate missing EN/HI metadata in place without deleting topics or altering progress."""
    lang = "hi" if (target_language or "en").strip().lower() == "hi" else "en"
    copied_any = any(_backfill_same_script_columns(t, lang) for t in topics)
    if copied_any:
        db.flush()

    pending = [t for t in topics if _topic_needs_localization(t, lang)]
    if not pending:
        if copied_any:
            db.commit()
        return topics

    target_label = "Hindi (Devanagari script)" if lang == "hi" else "English"
    source_items = [
        {
            "topic_id": t.id,
            "name": t.name,
            "summary": t.summary or "",
            "explanation": t.explanation_en or t.explanation_hi or t.summary or "",
            "key_points": list(t.key_points or []),
            "common_mistakes": list(t.common_mistakes or []),
            "subtopics": [
                {
                    "subtopic_id": s.id,
                    "name": s.name,
                    "summary": s.summary or "",
                }
                for s in t.subtopics
            ],
        }
        for t in pending
    ]

    system_instruction = (
        "You translate existing ConceptIQ academic topic metadata accurately without changing structure, IDs, or adding new facts."
    )
    prompt = (
        f"Translate each item below into clear, natural {target_label} (code: {lang}).\n"
        "Preserve every `topic_id` and `subtopic_id` verbatim. Keep text concise.\n\n"
        f"Items JSON:\n{source_items}"
    )

    payload = generate_structured_json(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_TopicLocalizationPayload,
        temperature=0.1,
    )

    by_topic_id = {t.id: t for t in pending}
    for patch in payload.topics:
        topic = by_topic_id.get(patch.topic_id)
        if topic is None:
            continue
        clean_name = patch.name.strip()[:255]
        clean_sum = patch.summary.strip()[:1000] or None
        clean_exp = patch.explanation.strip()[:2500] or None
        clean_kp = _clean_list(patch.key_points, 5) or None
        clean_cm = _clean_list(patch.common_mistakes, 3) or None

        if lang == "hi":
            if clean_name and not topic.name_hi:
                topic.name_hi = clean_name
            if clean_sum and not topic.summary_hi:
                topic.summary_hi = clean_sum
            if clean_exp and not topic.explanation_hi:
                topic.explanation_hi = clean_exp
            if clean_kp and not topic.key_points_hi:
                topic.key_points_hi = clean_kp
            if clean_cm and not topic.common_mistakes_hi:
                topic.common_mistakes_hi = clean_cm
        else:
            if clean_name and not topic.name_en:
                topic.name_en = clean_name
            if clean_sum and not topic.summary_en:
                topic.summary_en = clean_sum
            if clean_exp and not topic.explanation_en:
                topic.explanation_en = clean_exp
            if clean_kp and not topic.key_points_en:
                topic.key_points_en = clean_kp
            if clean_cm and not topic.common_mistakes_en:
                topic.common_mistakes_en = clean_cm

        subs_by_id = {s.id: s for s in topic.subtopics}
        for sp in patch.subtopics:
            sub = subs_by_id.get(sp.subtopic_id)
            if sub is None:
                continue
            s_name = sp.name.strip()[:255]
            s_sum = sp.summary.strip()[:800] or None
            if lang == "hi":
                if s_name and not sub.name_hi:
                    sub.name_hi = s_name
                if s_sum and not sub.summary_hi:
                    sub.summary_hi = s_sum
            else:
                if s_name and not sub.name_en:
                    sub.name_en = s_name
                if s_sum and not sub.summary_en:
                    sub.summary_en = s_sum

    db.commit()
    return topics


def _load_material_topics(db: Session, material_id: str, *, user_id: str) -> list[Topic]:
    """Load persisted topics with subtopics and material relation for an owned material."""
    stmt = (
        select(Topic)
        .options(selectinload(Topic.subtopics), selectinload(Topic.material))
        .where(Topic.material_id == material_id, Topic.user_id == user_id)
        .order_by(Topic.order_index.asc(), Topic.created_at.asc())
    )
    return list(db.scalars(stmt).all())


def extract_topics_for_material(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    language: str = "en",
    force: bool = False,
) -> TopicExtractionResult:
    """Extract and persist grounded topics & subtopics for an existing StudyMaterial."""
    material = db.scalar(
        select(StudyMaterial)
        .options(selectinload(StudyMaterial.chunks))
        .where(StudyMaterial.id == material_id, StudyMaterial.user_id == user_id)
    )
    if material is None:
        raise TopicExtractionError(404, "Study material not found.")

    chunks = sorted(material.chunks, key=lambda c: c.chunk_index)
    combined_text = (material.raw_text or "").strip() or "\n\n".join(c.content for c in chunks).strip()
    word_count = len(combined_text.split())
    if not chunks or len(combined_text) < MIN_MATERIAL_CHARS or word_count < MIN_MATERIAL_WORDS:
        raise TopicExtractionError(
            422,
            "This material does not have enough extractable content to generate topics.",
        )

    existing_topics = _load_material_topics(db, material_id, user_id=user_id)
    if existing_topics and not force:
        localize_topics_in_place(db, topics=existing_topics, target_language=language)
        refreshed_topics = _load_material_topics(db, material_id, user_id=user_id)
        return TopicExtractionResult(
            material_id=material_id,
            already_extracted=True,
            topics=refreshed_topics,
        )

    is_pdf = material.source_type == "pdf" and material.page_count is not None
    chunks_by_id = {chunk.id: chunk for chunk in chunks}
    grounded_context = _build_grounded_context(material, chunks)

    system_instruction = (
        "You are an academic concept extractor for ConceptIQ. "
        "Extract structured topics and subtopics strictly from the provided study material. "
        "Every topic and subtopic MUST cite one or more exact CHUNK_ID values from the provided context in `evidence_chunk_ids`. "
        "Never invent facts, concepts, examples, or CHUNK_ID strings."
    )

    prompt = (
        f"Material Title: {material.title}\n"
        "Instructions:\n"
        "1. Identify 2 to 6 distinct, non-overlapping topics (or 1 to 3 if the material is short) that are genuinely covered in the material.\n"
        "2. For EVERY topic, populate `evidence_chunk_ids` with the exact CHUNK_ID strings from the context where that topic is taught.\n"
        "3. For EVERY topic, provide 1 to 4 concise subtopics directly found in the material, with `evidence_chunk_ids`, `name_en`, `name_hi`, `summary_en`, and `summary_hi`.\n"
        "4. Copy CHUNK_ID strings verbatim (do not modify, abbreviate, or invent chunk IDs).\n"
        "5. For EVERY topic, populate BOTH English (`*_en`) and natural Hindi Devanagari (`*_hi`) concisely:\n"
        "   - `name_en`, `name_hi` (short topic names)\n"
        "   - `summary_en`, `summary_hi` (1-2 concise sentences)\n"
        "   - `explanation_en`, `explanation_hi` (2-4 clear grounded sentences)\n"
        "   - `key_points_en`, `key_points_hi` (2-4 concise points)\n"
        "   - `common_mistakes_en`, `common_mistakes_hi` (0-2 concise items)\n"
        "6. Keep entries concise to ensure fast, complete JSON output. Never produce duplicate topic or subtopic names.\n\n"
        "Study Material Content:\n"
        f"{grounded_context}"
    )

    extracted = generate_structured_json(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_TopicExtractionPayload,
        temperature=0.2,
    )

    if not extracted.topics:
        raise TopicExtractionError(
            422,
            "Could not extract meaningful topics from this material's content.",
        )

    new_topics = build_verified_topics(
        extracted,
        user_id=user_id,
        material_id=material_id,
        chunks_by_id=chunks_by_id,
        is_pdf=is_pdf,
        language=language,
    )

    if not new_topics:
        raise TopicExtractionError(
            422,
            "Extracted topics could not be verified against the material's source chunks.",
        )

    if force and existing_topics:
        for old_topic in existing_topics:
            db.delete(old_topic)
        db.flush()

    db.add_all(new_topics)
    db.commit()

    persisted_topics = _load_material_topics(db, material_id, user_id=user_id)
    return TopicExtractionResult(
        material_id=material_id,
        already_extracted=False,
        topics=persisted_topics,
    )
