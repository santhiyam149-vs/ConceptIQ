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
    name: str
    summary: str = ""
    evidence_chunk_ids: list[str] = Field(default_factory=list)


class _ExtractedTopic(BaseModel):
    name: str
    summary: str
    explanation_en: str
    explanation_hi: str
    key_points: list[str] = Field(default_factory=list)
    common_mistakes: list[str] = Field(default_factory=list)
    evidence_chunk_ids: list[str] = Field(default_factory=list)
    subtopics: list[_ExtractedSubtopic] = Field(default_factory=list)


class _TopicExtractionPayload(BaseModel):
    topics: list[_ExtractedTopic] = Field(default_factory=list)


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


def build_verified_topics(
    extracted: _TopicExtractionPayload,
    *,
    material_id: str,
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
) -> list[Topic]:
    """Build deduplicated Topic and Subtopic ORM rows using strictly verified chunk provenance."""
    seen_topic_names: set[str] = set()
    new_topics: list[Topic] = []

    for item in extracted.topics:
        clean_name = item.name.strip()
        if not clean_name:
            continue
        norm_name = clean_name.casefold()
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

        clean_key_points = [pt.strip() for pt in item.key_points if pt and pt.strip()][:6]
        clean_mistakes = [m.strip() for m in item.common_mistakes if m and m.strip()][:4]

        topic_row = Topic(
            material_id=material_id,
            name=clean_name[:255],
            summary=item.summary.strip()[:1500] or None,
            explanation_en=item.explanation_en.strip()[:3000] or None,
            explanation_hi=item.explanation_hi.strip()[:3000] or None,
            key_points=clean_key_points or None,
            common_mistakes=clean_mistakes or None,
            source_page_start=p_start,
            source_page_end=p_end,
            source_chunk_ids=topic_chunk_ids,
            mastery_score=0.0,
            status="not_tested",
            order_index=len(new_topics),
        )

        seen_sub_names: set[str] = set()
        for sub in item.subtopics:
            sub_name = sub.name.strip()
            if not sub_name:
                continue
            sub_norm = sub_name.casefold()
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
            topic_row.subtopics.append(
                Subtopic(
                    name=sub_name[:255],
                    summary=sub.summary.strip()[:1000] or None,
                    page_number=sub_page,
                    source_chunk_ids=[c.id for c in sub_chunks],
                    order_index=len(topic_row.subtopics),
                )
            )

        new_topics.append(topic_row)

    return new_topics


def _load_material_topics(db: Session, material_id: str) -> list[Topic]:
    """Load persisted topics with subtopics and material relation for a material."""
    stmt = (
        select(Topic)
        .options(selectinload(Topic.subtopics), selectinload(Topic.material))
        .where(Topic.material_id == material_id)
        .order_by(Topic.order_index.asc(), Topic.created_at.asc())
    )
    return list(db.scalars(stmt).all())


def extract_topics_for_material(
    db: Session,
    *,
    material_id: str,
    language: str = "en",
    force: bool = False,
) -> TopicExtractionResult:
    """Extract and persist grounded topics & subtopics for an existing StudyMaterial."""
    material = db.scalar(
        select(StudyMaterial)
        .options(selectinload(StudyMaterial.chunks))
        .where(StudyMaterial.id == material_id)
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

    existing_topics = _load_material_topics(db, material_id)
    if existing_topics and not force:
        return TopicExtractionResult(
            material_id=material_id,
            already_extracted=True,
            topics=existing_topics,
        )

    is_pdf = material.source_type == "pdf" and material.page_count is not None
    chunks_by_id = {chunk.id: chunk for chunk in chunks}
    grounded_context = _build_grounded_context(material, chunks)

    target_lang_label = "Hindi (Devanagari script)" if language == "hi" else "English"

    system_instruction = (
        "You are an academic concept extractor for ConceptIQ. "
        "Extract structured topics and subtopics strictly from the provided study material. "
        "Every topic and subtopic MUST cite one or more exact CHUNK_ID values from the provided context in `evidence_chunk_ids`. "
        "Never invent facts, concepts, examples, or CHUNK_ID strings."
    )

    prompt = (
        f"Material Title: {material.title}\n"
        f"Primary Output Language: {target_lang_label} (code: {language})\n\n"
        "Instructions:\n"
        "1. Identify 2 to 8 distinct, non-overlapping topics (or 1 to 3 if the material is short) that are genuinely covered in the material.\n"
        "2. For EVERY topic, populate `evidence_chunk_ids` with the exact CHUNK_ID strings from the context where that topic is taught.\n"
        "3. For EVERY topic, provide 1 to 5 meaningful subtopics directly found in the material, and populate each subtopic's `evidence_chunk_ids` with the exact CHUNK_ID strings supporting that subtopic.\n"
        "4. Copy CHUNK_ID strings verbatim (do not modify, abbreviate, or invent chunk IDs).\n"
        f"5. Write `name`, `summary`, `subtopics` (`name`, `summary`), `key_points` (2-5 concise points), and `common_mistakes` (0-3 items) in {target_lang_label}.\n"
        "6. Always populate BOTH `explanation_en` (clear grounded explanation in English) AND `explanation_hi` (clear grounded explanation in natural Hindi/Devanagari) using only information from the material.\n"
        "7. Do not produce duplicate topic names or duplicate subtopic names.\n\n"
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
        material_id=material_id,
        chunks_by_id=chunks_by_id,
        is_pdf=is_pdf,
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

    persisted_topics = _load_material_topics(db, material_id)
    return TopicExtractionResult(
        material_id=material_id,
        already_extracted=False,
        topics=persisted_topics,
    )
