"""Scalable batch-based AI topic extraction with persistent checkpoints, merging, and provenance."""

from dataclasses import dataclass
import hashlib
import re
import threading
import time
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.models.material import MaterialChunk, StudyMaterial
from app.models.topic import Subtopic, Topic, TopicExtractionBatch
from app.services.gemini_client import GeminiServiceError, generate_structured_json
from app.services.material_extraction import normalize_stored_chunk_text

MIN_MATERIAL_CHARS = 50
MIN_MATERIAL_WORDS = 10

# Per-batch bounds: keeps prompts within optimal Gemini JSON accuracy & timeout budget
# while packing small/medium documents into a single batch with zero extra overhead.
BATCH_CHAR_BUDGET = 45_000
BATCH_MAX_CHUNKS = 45
MAX_BATCH_RETRIES = 3
RETRY_BACKOFF_SECONDS = (0.75, 1.75)

# Keep backward-compatible constant alias for existing diagnostics/tests
MAX_CONTEXT_CHARS = BATCH_CHAR_BUDGET

_LOCKS_REGISTRY_GUARD = threading.Lock()
_MATERIAL_EXTRACT_LOCKS: dict[str, threading.Lock] = {}

_PREFIX_RE = re.compile(
    r"^\s*(?:chapter|unit|module|section|part|theme|topic|problem\s*statement|ps)?\s*"
    r"(?:\d+(?:\.\d+)*|[ivxlcdm]+)\s*[:.\-–—)]\s*",
    re.IGNORECASE,
)
_NON_ALNUM_RE = re.compile(r"[^\w\u0900-\u097F\s]+")
_GENERIC_TOPIC_TOKENS = frozenset(
    {
        "overview",
        "introduction",
        "intro",
        "basics",
        "basic",
        "fundamentals",
        "fundamental",
        "concepts",
        "concept",
        "specifications",
        "specification",
        "details",
        "detail",
        "summary",
        "notes",
        "guide",
        "module",
        "theme",
        "themes",
        "chapter",
        "unit",
        "part",
        "section",
        "and",
        "or",
        "of",
        "the",
        "for",
        "in",
        "on",
        "to",
        "with",
        "from",
        "into",
        "a",
        "an",
    }
)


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


@dataclass(frozen=True)
class _BatchSegment:
    """Single prompt segment bound strictly to a persisted MaterialChunk."""

    chunk_id: str
    chunk_index: int
    page_number: int | None
    block_text: str


@dataclass(frozen=True)
class ChunkBatch:
    """Self-contained prompt batch covering a contiguous slice of document chunks."""

    batch_index: int
    total_batches: int
    segments: tuple[_BatchSegment, ...]
    chunk_ids: tuple[str, ...]
    page_start: int | None
    page_end: int | None
    char_count: int

    @property
    def context_str(self) -> str:
        return "\n\n".join(seg.block_text for seg in self.segments)


def _get_material_lock(material_id: str) -> threading.Lock:
    """Return a dedicated mutex for serializing extraction per material_id."""
    with _LOCKS_REGISTRY_GUARD:
        lock = _MATERIAL_EXTRACT_LOCKS.get(material_id)
        if lock is None:
            lock = threading.Lock()
            _MATERIAL_EXTRACT_LOCKS[material_id] = lock
        return lock


def _split_oversized_chunk_text(text: str, max_chars: int) -> list[str]:
    """Split an oversized chunk cleanly without dropping any text."""
    clean = text.strip()
    if len(clean) <= max_chars:
        return [clean] if clean else []

    pieces: list[str] = []
    paragraphs = [p.strip() for p in clean.split("\n\n") if p.strip()]
    buf = ""

    def _flush_buf() -> None:
        nonlocal buf
        if buf:
            pieces.append(buf)
            buf = ""

    for para in paragraphs:
        if len(para) <= max_chars:
            if not buf:
                buf = para
            elif len(buf) + 2 + len(para) <= max_chars:
                buf = f"{buf}\n\n{para}"
            else:
                _flush_buf()
                buf = para
            continue

        _flush_buf()
        sentences = [s.strip() for s in re.split(r"(?<=[.!?।])\s+", para) if s.strip()]
        sent_buf = ""
        for sentence in sentences:
            if len(sentence) <= max_chars:
                if not sent_buf:
                    sent_buf = sentence
                elif len(sent_buf) + 1 + len(sentence) <= max_chars:
                    sent_buf = f"{sent_buf} {sentence}"
                else:
                    pieces.append(sent_buf)
                    sent_buf = sentence
                continue

            if sent_buf:
                pieces.append(sent_buf)
                sent_buf = ""
            words = sentence.split()
            word_buf = ""
            for word in words:
                if len(word) > max_chars:
                    if word_buf:
                        pieces.append(word_buf)
                        word_buf = ""
                    for i in range(0, len(word), max_chars):
                        pieces.append(word[i : i + max_chars])
                elif not word_buf:
                    word_buf = word
                elif len(word_buf) + 1 + len(word) <= max_chars:
                    word_buf = f"{word_buf} {word}"
                else:
                    pieces.append(word_buf)
                    word_buf = word
            if word_buf:
                pieces.append(word_buf)

        if sent_buf:
            pieces.append(sent_buf)

    _flush_buf()
    return pieces


def _compute_corpus_fingerprint(
    chunks: list[MaterialChunk],
    *,
    batch_char_budget: int,
    batch_max_chunks: int,
) -> str:
    """Compute a stable SHA-256 fingerprint for chunk IDs, content lengths, and batch sizing."""
    h = hashlib.sha256()
    h.update(f"{batch_char_budget}:{batch_max_chunks}:".encode("utf-8"))
    for chunk in chunks:
        h.update(f"{chunk.id}:{len(chunk.content or '')}|".encode("utf-8"))
    return h.hexdigest()


def plan_chunk_batches(
    material: StudyMaterial,
    chunks: list[MaterialChunk],
    *,
    batch_char_budget: int = BATCH_CHAR_BUDGET,
    batch_max_chunks: int = BATCH_MAX_CHUNKS,
) -> tuple[str, list[ChunkBatch]]:
    """Group all material chunks into bounded batches without truncating content."""
    is_pdf = material.source_type == "pdf" and material.page_count is not None
    segments: list[_BatchSegment] = []

    for chunk in chunks:
        raw_text = normalize_stored_chunk_text(chunk.content or "", material=material)
        if not raw_text:
            continue
        if is_pdf and chunk.page_number is not None:
            header = f"[CHUNK_ID: {chunk.id} | PAGE: {chunk.page_number}]"
        else:
            header = f"[CHUNK_ID: {chunk.id}]"
        per_piece_limit = max(500, batch_char_budget - len(header) - 8)
        for piece in _split_oversized_chunk_text(raw_text, per_piece_limit):
            block = f"{header}\n{piece}"
            segments.append(
                _BatchSegment(
                    chunk_id=chunk.id,
                    chunk_index=chunk.chunk_index,
                    page_number=chunk.page_number if is_pdf else None,
                    block_text=block,
                )
            )

    fingerprint = _compute_corpus_fingerprint(
        chunks,
        batch_char_budget=batch_char_budget,
        batch_max_chunks=batch_max_chunks,
    )
    if not segments:
        return fingerprint, []

    raw_groups: list[list[_BatchSegment]] = []
    cur_group: list[_BatchSegment] = []
    cur_chars = 0

    for seg in segments:
        seg_len = len(seg.block_text)
        sep = 2 if cur_group else 0
        if cur_group and (
            cur_chars + sep + seg_len > batch_char_budget
            or len(cur_group) >= batch_max_chunks
        ):
            raw_groups.append(cur_group)
            cur_group = [seg]
            cur_chars = seg_len
        else:
            cur_group.append(seg)
            cur_chars += sep + seg_len

    if cur_group:
        raw_groups.append(cur_group)

    total_batches = len(raw_groups)
    planned: list[ChunkBatch] = []
    for idx, grp in enumerate(raw_groups):
        ordered_chunk_ids: list[str] = []
        seen_cid: set[str] = set()
        pages: list[int] = []
        char_sum = 0
        for s_idx, seg in enumerate(grp):
            char_sum += len(seg.block_text) + (2 if s_idx > 0 else 0)
            if seg.chunk_id not in seen_cid:
                seen_cid.add(seg.chunk_id)
                ordered_chunk_ids.append(seg.chunk_id)
            if seg.page_number is not None:
                pages.append(seg.page_number)
        planned.append(
            ChunkBatch(
                batch_index=idx,
                total_batches=total_batches,
                segments=tuple(grp),
                chunk_ids=tuple(ordered_chunk_ids),
                page_start=min(pages) if pages else None,
                page_end=max(pages) if pages else None,
                char_count=char_sum,
            )
        )

    return fingerprint, planned


def _build_grounded_context(material: StudyMaterial, chunks: list[MaterialChunk]) -> str:
    """Assemble chunk-ID and page-annotated text for a single batch or chunk slice."""
    _, batches = plan_chunk_batches(
        material,
        chunks,
        batch_char_budget=BATCH_CHAR_BUDGET,
        batch_max_chunks=BATCH_MAX_CHUNKS,
    )
    return batches[0].context_str if batches else ""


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
        if not clean_id or clean_id in seen_ids:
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


def _dedupe_preserve_order(values: list[str], limit: int) -> list[str]:
    """Merge string lists preserving order while removing case-insensitive duplicates."""
    seen: set[str] = set()
    out: list[str] = []
    for raw in values:
        clean = " ".join((raw or "").split()).strip()
        if not clean:
            continue
        key = clean.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append(clean)
        if len(out) >= limit:
            break
    return out


def _merge_prose(existing: str | None, addition: str | None, *, max_len: int) -> str | None:
    """Combine summary or explanation prose across batches without repeating identical clauses."""
    a = (existing or "").strip()
    b = (addition or "").strip()
    if not a:
        return b[:max_len] or None
    if not b:
        return a[:max_len] or None
    if b.casefold() in a.casefold():
        return a[:max_len]
    if a.casefold() in b.casefold():
        return b[:max_len]

    existing_sentences = {
        s.strip().casefold()
        for s in re.split(r"(?<=[.!?।])\s+", a)
        if s.strip()
    }
    fresh_sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?।])\s+", b)
        if s.strip() and s.strip().casefold() not in existing_sentences
    ]
    if not fresh_sentences:
        return a[:max_len]
    combined = f"{a} {' '.join(fresh_sentences)}".strip()
    return combined[:max_len]


def _canonical_stripped_name(name: str | None) -> str:
    """Normalize a topic/subtopic name by removing numbering prefixes and punctuation."""
    raw = (name or "").strip()
    if not raw:
        return ""
    without_prefix = _PREFIX_RE.sub("", raw)
    cleaned = _NON_ALNUM_RE.sub(" ", without_prefix).casefold()
    return " ".join(cleaned.split())


def _significant_tokens(name: str | None) -> set[str]:
    """Extract normalized non-generic concept tokens for cross-batch matching."""
    canonical = _canonical_stripped_name(name)
    if not canonical:
        return set()
    words = canonical.split()
    filtered = {w for w in words if w not in _GENERIC_TOPIC_TOKENS}
    return filtered if filtered else set(words)


def _names_match(
    name_en_a: str,
    name_hi_a: str,
    name_en_b: str,
    name_hi_b: str,
) -> bool:
    """Determine if two topics/subtopics refer to the same underlying concept."""
    canon_en_a = _canonical_stripped_name(name_en_a)
    canon_en_b = _canonical_stripped_name(name_en_b)
    if canon_en_a and canon_en_b and canon_en_a == canon_en_b:
        return True

    canon_hi_a = _canonical_stripped_name(name_hi_a)
    canon_hi_b = _canonical_stripped_name(name_hi_b)
    if canon_hi_a and canon_hi_b and canon_hi_a == canon_hi_b:
        return True

    toks_a = _significant_tokens(name_en_a or name_hi_a)
    toks_b = _significant_tokens(name_en_b or name_hi_b)
    if not toks_a or not toks_b:
        return False

    if toks_a == toks_b:
        return True

    inter = toks_a & toks_b
    union = toks_a | toks_b
    jaccard = len(inter) / len(union)
    # Require >=2 shared tokens for multi-word concept similarity so distinct themes
    # sharing one adjective (e.g., "Smart Automation" vs "Smart Vehicles") stay separate.
    return len(inter) >= 2 and jaccard >= 0.65


def _merge_subtopic_dicts(
    existing_subs: list[dict[str, Any]],
    incoming_subs: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Merge subtopic candidate dicts while preserving distinct subtopics and all verified chunk IDs."""
    merged = [dict(s, evidence_chunk_ids=list(s.get("evidence_chunk_ids") or [])) for s in existing_subs]
    for sub in incoming_subs:
        matched: dict[str, Any] | None = None
        for cur in merged:
            if _names_match(
                cur.get("name_en", ""),
                cur.get("name_hi", ""),
                sub.get("name_en", ""),
                sub.get("name_hi", ""),
            ):
                matched = cur
                break
        if matched is None:
            merged.append(dict(sub, evidence_chunk_ids=list(sub.get("evidence_chunk_ids") or [])))
            continue

        if not matched.get("name_en") and sub.get("name_en"):
            matched["name_en"] = sub["name_en"]
        if not matched.get("name_hi") and sub.get("name_hi"):
            matched["name_hi"] = sub["name_hi"]
        matched["summary_en"] = _merge_prose(matched.get("summary_en"), sub.get("summary_en"), max_len=800) or ""
        matched["summary_hi"] = _merge_prose(matched.get("summary_hi"), sub.get("summary_hi"), max_len=800) or ""
        seen_cids = set(matched["evidence_chunk_ids"])
        for cid in sub.get("evidence_chunk_ids") or []:
            if cid not in seen_cids:
                seen_cids.add(cid)
                matched["evidence_chunk_ids"].append(cid)
    return merged


def merge_verified_batch_candidates(
    batch_candidate_lists: list[list[dict[str, Any]]],
    *,
    chunks_by_id: dict[str, MaterialChunk],
) -> list[dict[str, Any]]:
    """Merge verified topic candidates across all batches without arbitrary truncation."""
    merged_topics: list[dict[str, Any]] = []

    for batch_candidates in batch_candidate_lists:
        for cand in batch_candidates:
            cand_en = (cand.get("name_en") or "").strip()
            cand_hi = (cand.get("name_hi") or "").strip()
            if not (cand_en or cand_hi):
                continue

            matched_target: dict[str, Any] | None = None
            for cur in merged_topics:
                if _names_match(
                    cur.get("name_en", ""),
                    cur.get("name_hi", ""),
                    cand_en,
                    cand_hi,
                ):
                    matched_target = cur
                    break

            if matched_target is None:
                merged_topics.append(
                    {
                        "name_en": cand_en,
                        "name_hi": cand_hi,
                        "summary_en": (cand.get("summary_en") or "").strip(),
                        "summary_hi": (cand.get("summary_hi") or "").strip(),
                        "explanation_en": (cand.get("explanation_en") or "").strip(),
                        "explanation_hi": (cand.get("explanation_hi") or "").strip(),
                        "key_points_en": list(cand.get("key_points_en") or []),
                        "key_points_hi": list(cand.get("key_points_hi") or []),
                        "common_mistakes_en": list(cand.get("common_mistakes_en") or []),
                        "common_mistakes_hi": list(cand.get("common_mistakes_hi") or []),
                        "evidence_chunk_ids": list(cand.get("evidence_chunk_ids") or []),
                        "subtopics": _merge_subtopic_dicts(
                            [],
                            list(cand.get("subtopics") or []),
                        ),
                    }
                )
                continue

            if not matched_target["name_en"] and cand_en:
                matched_target["name_en"] = cand_en
            if not matched_target["name_hi"] and cand_hi:
                matched_target["name_hi"] = cand_hi
            matched_target["summary_en"] = _merge_prose(matched_target["summary_en"], cand.get("summary_en"), max_len=1000) or ""
            matched_target["summary_hi"] = _merge_prose(matched_target["summary_hi"], cand.get("summary_hi"), max_len=1000) or ""
            matched_target["explanation_en"] = _merge_prose(matched_target["explanation_en"], cand.get("explanation_en"), max_len=2500) or ""
            matched_target["explanation_hi"] = _merge_prose(matched_target["explanation_hi"], cand.get("explanation_hi"), max_len=2500) or ""
            matched_target["key_points_en"] = _dedupe_preserve_order(
                matched_target["key_points_en"] + list(cand.get("key_points_en") or []),
                8,
            )
            matched_target["key_points_hi"] = _dedupe_preserve_order(
                matched_target["key_points_hi"] + list(cand.get("key_points_hi") or []),
                8,
            )
            matched_target["common_mistakes_en"] = _dedupe_preserve_order(
                matched_target["common_mistakes_en"] + list(cand.get("common_mistakes_en") or []),
                5,
            )
            matched_target["common_mistakes_hi"] = _dedupe_preserve_order(
                matched_target["common_mistakes_hi"] + list(cand.get("common_mistakes_hi") or []),
                5,
            )

            seen_cids = set(matched_target["evidence_chunk_ids"])
            for cid in cand.get("evidence_chunk_ids") or []:
                if cid not in seen_cids:
                    seen_cids.add(cid)
                    matched_target["evidence_chunk_ids"].append(cid)

            matched_target["subtopics"] = _merge_subtopic_dicts(
                matched_target["subtopics"],
                list(cand.get("subtopics") or []),
            )

    def _earliest_chunk_index(topic_dict: dict[str, Any]) -> int:
        indices = [
            chunks_by_id[cid].chunk_index
            for cid in topic_dict.get("evidence_chunk_ids") or []
            if cid in chunks_by_id
        ]
        return min(indices) if indices else 10**9

    merged_topics.sort(key=_earliest_chunk_index)
    return merged_topics


def build_topics_from_merged(
    merged_candidates: list[dict[str, Any]],
    *,
    user_id: str,
    material_id: str,
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
    language: str = "en",
) -> list[Topic]:
    """Materialize merged verified candidates into bilingual Topic and Subtopic ORM rows."""
    lang = (language or "en").strip().lower()
    new_topics: list[Topic] = []

    for item in merged_candidates:
        clean_name_en = (item.get("name_en") or "").strip()
        clean_name_hi = (item.get("name_hi") or "").strip()
        primary_name = (
            (clean_name_hi or clean_name_en)
            if lang == "hi"
            else (clean_name_en or clean_name_hi)
        )
        if not primary_name:
            continue

        topic_chunks, _ = validate_evidence_chunk_ids(
            list(item.get("evidence_chunk_ids") or []),
            chunks_by_id,
        )
        if not topic_chunks:
            continue
        topic_chunks.sort(key=lambda c: c.chunk_index)

        p_start, p_end = derive_page_bounds(topic_chunks, is_pdf=is_pdf)
        topic_chunk_ids = [c.id for c in topic_chunks]

        summary_en = (item.get("summary_en") or "").strip()[:1000] or None
        summary_hi = (item.get("summary_hi") or "").strip()[:1000] or None
        primary_summary = (summary_hi or summary_en) if lang == "hi" else (summary_en or summary_hi)

        kp_en = _dedupe_preserve_order(list(item.get("key_points_en") or []), 8)
        kp_hi = _dedupe_preserve_order(list(item.get("key_points_hi") or []), 8)
        primary_kp = (kp_hi or kp_en) if lang == "hi" else (kp_en or kp_hi)

        cm_en = _dedupe_preserve_order(list(item.get("common_mistakes_en") or []), 5)
        cm_hi = _dedupe_preserve_order(list(item.get("common_mistakes_hi") or []), 5)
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
            explanation_en=(item.get("explanation_en") or "").strip()[:2500] or None,
            explanation_hi=(item.get("explanation_hi") or "").strip()[:2500] or None,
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

        for sub in item.get("subtopics") or []:
            sub_en = (sub.get("name_en") or "").strip()
            sub_hi = (sub.get("name_hi") or "").strip()
            sub_primary = (sub_hi or sub_en) if lang == "hi" else (sub_en or sub_hi)
            if not sub_primary:
                continue

            sub_chunks, _ = validate_evidence_chunk_ids(
                list(sub.get("evidence_chunk_ids") or []),
                chunks_by_id,
            )
            if not sub_chunks:
                continue
            sub_chunks.sort(key=lambda c: c.chunk_index)

            sub_page, _ = derive_page_bounds(sub_chunks, is_pdf=is_pdf)
            sub_sum_en = (sub.get("summary_en") or "").strip()[:800] or None
            sub_sum_hi = (sub.get("summary_hi") or "").strip()[:800] or None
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


def _validate_extracted_payload_to_dicts(
    extracted: _TopicExtractionPayload,
    *,
    allowed_chunks_by_id: dict[str, MaterialChunk],
) -> list[dict[str, Any]]:
    """Validate one Gemini batch payload strictly against its allowed chunk IDs."""
    validated: list[dict[str, Any]] = []
    for item in extracted.topics:
        clean_en = item.name_en.strip()
        clean_hi = item.name_hi.strip()
        if not (clean_en or clean_hi):
            continue

        topic_chunks, _ = validate_evidence_chunk_ids(
            item.evidence_chunk_ids,
            allowed_chunks_by_id,
        )
        if not topic_chunks:
            continue

        verified_subs: list[dict[str, Any]] = []
        for sub in item.subtopics:
            sub_en = sub.name_en.strip()
            sub_hi = sub.name_hi.strip()
            if not (sub_en or sub_hi):
                continue
            sub_chunks, _ = validate_evidence_chunk_ids(
                sub.evidence_chunk_ids,
                allowed_chunks_by_id,
            )
            if not sub_chunks:
                continue
            verified_subs.append(
                {
                    "name_en": sub_en,
                    "name_hi": sub_hi,
                    "summary_en": sub.summary_en.strip()[:800],
                    "summary_hi": sub.summary_hi.strip()[:800],
                    "evidence_chunk_ids": [c.id for c in sub_chunks],
                }
            )

        topic_cid_set = {c.id for c in topic_chunks}
        merged_topic_cids = [c.id for c in topic_chunks]
        for vs in verified_subs:
            for scid in vs.get("evidence_chunk_ids") or []:
                if scid not in topic_cid_set:
                    topic_cid_set.add(scid)
                    merged_topic_cids.append(scid)

        validated.append(
            {
                "name_en": clean_en,
                "name_hi": clean_hi,
                "summary_en": item.summary_en.strip()[:1000],
                "summary_hi": item.summary_hi.strip()[:1000],
                "explanation_en": item.explanation_en.strip()[:2500],
                "explanation_hi": item.explanation_hi.strip()[:2500],
                "key_points_en": _clean_list(item.key_points_en, 5),
                "key_points_hi": _clean_list(item.key_points_hi, 5),
                "common_mistakes_en": _clean_list(item.common_mistakes_en, 3),
                "common_mistakes_hi": _clean_list(item.common_mistakes_hi, 3),
                "evidence_chunk_ids": merged_topic_cids,
                "subtopics": verified_subs,
            }
        )
    return validated


def build_verified_topics(
    extracted: _TopicExtractionPayload,
    *,
    user_id: str,
    material_id: str,
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
    language: str = "en",
) -> list[Topic]:
    """Build deduplicated bilingual Topic/Subtopic ORM rows from one extraction payload."""
    validated_dicts = _validate_extracted_payload_to_dicts(
        extracted,
        allowed_chunks_by_id=chunks_by_id,
    )
    merged = merge_verified_batch_candidates([validated_dicts], chunks_by_id=chunks_by_id)
    return build_topics_from_merged(
        merged,
        user_id=user_id,
        material_id=material_id,
        chunks_by_id=chunks_by_id,
        is_pdf=is_pdf,
        language=language,
    )


def _is_retryable_gemini_error(exc: GeminiServiceError) -> bool:
    """Return True for transient rate-limit, timeout, or availability errors."""
    if exc.status_code in (429, 503, 504):
        return True
    if exc.status_code == 502:
        detail_low = (exc.detail or "").lower()
        if "authentication failed" in detail_low or "not found" in detail_low or "not configured" in detail_low:
            return False
        return True
    return False


def _extract_batch_with_retry(
    *,
    material: StudyMaterial,
    batch: ChunkBatch,
    batch_chunks_by_id: dict[str, MaterialChunk],
) -> tuple[list[dict[str, Any]], int]:
    """Run Gemini topic extraction for a single batch with bounded retries on transient errors."""
    system_instruction = (
        "You are an academic concept extractor for ConceptIQ. "
        "Extract structured topics and subtopics strictly from the provided study material batch. "
        "Every topic and subtopic MUST cite one or more exact CHUNK_ID values from this batch in `evidence_chunk_ids`. "
        "Never invent facts, concepts, examples, or CHUNK_ID strings."
    )
    page_note = ""
    if batch.page_start is not None and batch.page_end is not None:
        page_note = (
            f" (Pages {batch.page_start}–{batch.page_end})"
            if batch.page_start != batch.page_end
            else f" (Page {batch.page_start})"
        )

    prompt = (
        f"Material Title: {material.title}\n"
        f"Section Scope: Batch {batch.batch_index + 1} of {batch.total_batches}{page_note}\n"
        "Instructions:\n"
        "1. Identify 2 to 6 distinct, non-overlapping topics (or 1 to 3 if this batch is brief) covered in THIS batch.\n"
        "   If this batch contains only a cover page or table of contents with no instructional content, return an empty list.\n"
        "2. For EVERY topic, populate `evidence_chunk_ids` with the exact CHUNK_ID strings from the context where that topic is covered.\n"
        "3. For EVERY topic, provide 1 to 4 concise subtopics directly found in this batch, with `evidence_chunk_ids`, `name_en`, `name_hi`, `summary_en`, and `summary_hi`.\n"
        "4. Copy CHUNK_ID strings verbatim (do not modify, abbreviate, or invent chunk IDs).\n"
        "5. For EVERY topic, populate BOTH English (`*_en`) and natural Hindi Devanagari (`*_hi`) concisely:\n"
        "   - `name_en`, `name_hi` (short topic names)\n"
        "   - `summary_en`, `summary_hi` (1-2 concise sentences)\n"
        "   - `explanation_en`, `explanation_hi` (2-4 clear grounded sentences)\n"
        "   - `key_points_en`, `key_points_hi` (2-4 concise points)\n"
        "   - `common_mistakes_en`, `common_mistakes_hi` (0-2 concise items)\n"
        "6. Keep entries concise to ensure fast, complete JSON output.\n\n"
        "Batch Content:\n"
        f"{batch.context_str}"
    )

    attempts_used = 0
    for attempt_idx in range(MAX_BATCH_RETRIES):
        attempts_used = attempt_idx + 1
        try:
            extracted = generate_structured_json(
                system_instruction=system_instruction,
                prompt=prompt,
                response_schema=_TopicExtractionPayload,
                temperature=0.2,
            )
            validated = _validate_extracted_payload_to_dicts(
                extracted,
                allowed_chunks_by_id=batch_chunks_by_id,
            )
            return validated, attempts_used
        except GeminiServiceError as exc:
            if attempt_idx + 1 < MAX_BATCH_RETRIES and _is_retryable_gemini_error(exc):
                delay = RETRY_BACKOFF_SECONDS[min(attempt_idx, len(RETRY_BACKOFF_SECONDS) - 1)]
                if delay > 0:
                    time.sleep(delay)
                continue
            exc_with_attempts = GeminiServiceError(exc.status_code, exc.detail)
            setattr(exc_with_attempts, "_attempts_used", attempts_used)
            raise exc_with_attempts from exc

    return [], attempts_used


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
    """Load persisted topics with subtopics and material relation for a user's material."""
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
    """Extract, checkpoint, and merge grounded topics across ALL chunks of a StudyMaterial."""
    lock = _get_material_lock(material_id)
    with lock:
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
        fingerprint, planned_batches = plan_chunk_batches(material, chunks)
        if not planned_batches:
            raise TopicExtractionError(
                422,
                "This material does not have enough extractable content to generate topics.",
            )

        # Clean out obsolete batch checkpoints from older chunk layouts or previous force resets
        existing_batches = list(
            db.scalars(
                select(TopicExtractionBatch)
                .where(
                    TopicExtractionBatch.material_id == material_id,
                    TopicExtractionBatch.user_id == user_id,
                )
                .order_by(TopicExtractionBatch.batch_index.asc())
            ).all()
        )
        checkpoint_by_idx: dict[int, TopicExtractionBatch] = {}
        stale_found = any(b.fingerprint != fingerprint for b in existing_batches) or (
            len(existing_batches) != len(planned_batches) and len(existing_batches) > 0
        )
        if stale_found:
            db.execute(
                delete(TopicExtractionBatch).where(
                    TopicExtractionBatch.material_id == material_id,
                    TopicExtractionBatch.user_id == user_id,
                )
            )
            db.commit()
            existing_batches = []

        if not existing_batches:
            for batch in planned_batches:
                row = TopicExtractionBatch(
                    user_id=user_id,
                    material_id=material_id,
                    batch_index=batch.batch_index,
                    total_batches=batch.total_batches,
                    fingerprint=fingerprint,
                    chunk_ids=list(batch.chunk_ids),
                    status="pending",
                    extracted_payload=None,
                    error_message=None,
                    attempts=0,
                )
                db.add(row)
                checkpoint_by_idx[batch.batch_index] = row
            db.commit()
        else:
            for row in existing_batches:
                checkpoint_by_idx[row.batch_index] = row

        # Process only incomplete batches so retries resume cleanly without repeating succeeded batches
        for batch in planned_batches:
            cp = checkpoint_by_idx[batch.batch_index]
            if cp.status == "completed" and cp.extracted_payload is not None:
                continue

            batch_chunks_by_id = {
                cid: chunks_by_id[cid]
                for cid in batch.chunk_ids
                if cid in chunks_by_id
            }
            try:
                batch_dicts, attempts_used = _extract_batch_with_retry(
                    material=material,
                    batch=batch,
                    batch_chunks_by_id=batch_chunks_by_id,
                )
                cp.status = "completed"
                cp.extracted_payload = batch_dicts
                cp.error_message = None
                cp.attempts = int(cp.attempts or 0) + attempts_used
                db.commit()
            except GeminiServiceError as exc:
                attempts_used = int(getattr(exc, "_attempts_used", 1))
                cp.status = "failed"
                cp.error_message = exc.detail
                cp.attempts = int(cp.attempts or 0) + attempts_used
                db.commit()
                raise

        # Every required batch succeeded: merge all verified batch candidates into unified hierarchy
        all_batch_lists = [
            list(checkpoint_by_idx[batch.batch_index].extracted_payload or [])
            for batch in planned_batches
        ]
        merged_candidates = merge_verified_batch_candidates(
            all_batch_lists,
            chunks_by_id=chunks_by_id,
        )
        new_topics = build_topics_from_merged(
            merged_candidates,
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

        try:
            if force and existing_topics:
                for old_topic in existing_topics:
                    db.delete(old_topic)
                db.flush()

            db.add_all(new_topics)
            db.execute(
                delete(TopicExtractionBatch).where(
                    TopicExtractionBatch.material_id == material_id,
                    TopicExtractionBatch.user_id == user_id,
                )
            )
            db.commit()
        except Exception:
            db.rollback()
            raise

        from app.services.concept_map_analyzer import analyze_material_concept_map

        try:
            analyze_material_concept_map(
                db,
                user_id=user_id,
                material_id=material_id,
                language=language,
                force=False,
                allow_deterministic_fallback=True,
            )
        except Exception:
            # Never fail topic extraction if optional diagram enrichment hits a transient error.
            db.rollback()

        persisted_topics = _load_material_topics(db, material_id, user_id=user_id)
        return TopicExtractionResult(
            material_id=material_id,
            already_extracted=False,
            topics=persisted_topics,
        )
