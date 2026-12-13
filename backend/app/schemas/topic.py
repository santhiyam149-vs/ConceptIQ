"""Pydantic schemas for topics, subtopics, and topic extraction."""

from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.base import ensure_utc
from app.models.topic import Subtopic, Topic
from app.schemas.material import AllowedLanguage, UTCDatetime

if TYPE_CHECKING:
    from app.services.progress_tracking import TopicAttemptStats

AllowedTopicStatus = Literal["mastered", "developing", "needs_practice", "not_tested"]
AllowedDiagramType = Literal[
    "hierarchical",
    "flowchart",
    "cycle",
    "comparison",
    "classification",
    "timeline",
    "concept_map",
]


def _localize_diagram_data(raw: dict[str, Any] | None, language: str) -> dict[str, Any] | None:
    """Resolve EN/HI text inside persisted grounded diagram JSON without mutating stored data."""
    if not isinstance(raw, dict) or not raw:
        return None
    is_hi = (language or "en").strip().lower() == "hi"

    def _pick(obj: dict[str, Any], key: str) -> str:
        if is_hi:
            return str(obj.get(f"{key}_hi") or obj.get(key) or obj.get(f"{key}_en") or "").strip()
        return str(obj.get(f"{key}_en") or obj.get(key) or obj.get(f"{key}_hi") or "").strip()

    nodes = []
    for n in raw.get("nodes") or []:
        if not isinstance(n, dict):
            continue
        nodes.append(
            {
                "id": str(n.get("id") or ""),
                "subtopic_id": n.get("subtopic_id"),
                "kind": str(n.get("kind") or "subtopic"),
                "label": _pick(n, "label"),
                "label_en": n.get("label_en"),
                "label_hi": n.get("label_hi"),
                "summary": _pick(n, "summary") or None,
                "summary_en": n.get("summary_en"),
                "summary_hi": n.get("summary_hi"),
                "page_number": n.get("page_number"),
                "step_order": n.get("step_order"),
            }
        )

    edges = []
    for e in raw.get("edges") or []:
        if not isinstance(e, dict):
            continue
        edges.append(
            {
                "from_id": str(e.get("from_id") or ""),
                "to_id": str(e.get("to_id") or ""),
                "label": _pick(e, "label") or None,
                "label_en": e.get("label_en"),
                "label_hi": e.get("label_hi"),
                "direction": str(e.get("direction") or "forward"),
            }
        )

    return {
        "diagram_type": str(raw.get("diagram_type") or "hierarchical"),
        "rationale": _pick(raw, "rationale") or None,
        "rationale_en": raw.get("rationale_en"),
        "rationale_hi": raw.get("rationale_hi"),
        "related_topic_ids": [str(tid) for tid in (raw.get("related_topic_ids") or []) if tid],
        "nodes": nodes,
        "edges": edges,
    }


def _format_source_pages(start: int | None, end: int | None) -> str | None:
    """Format PDF source page range cleanly without fabricating missing pages."""
    if start is None and end is None:
        return None
    if start is not None and end is not None:
        return str(start) if start == end else f"{start}–{end}"
    return str(start if start is not None else end)


class SubtopicResponse(BaseModel):
    """Serialized subtopic belonging to a parent topic."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    name_en: str | None = None
    name_hi: str | None = None
    summary: str | None = None
    summary_en: str | None = None
    summary_hi: str | None = None
    page_number: int | None = None
    source_chunk_ids: list[str] = Field(default_factory=list)
    order_index: int

    @field_validator("source_chunk_ids", mode="before")
    @classmethod
    def coerce_chunk_ids(cls, value: object) -> list[str]:
        """Convert NULL database JSON values into an empty list."""
        if value is None:
            return []
        return list(value) if isinstance(value, (list, tuple)) else []

    @classmethod
    def from_orm_subtopic(cls, subtopic: Subtopic, language: str = "en") -> "SubtopicResponse":
        """Build a language-aware SubtopicResponse with safe fallbacks."""
        lang = language.strip().lower() if language else "en"
        return cls(
            id=subtopic.id,
            name=subtopic.localized_name(lang),
            name_en=subtopic.name_en,
            name_hi=subtopic.name_hi,
            summary=subtopic.localized_summary(lang),
            summary_en=subtopic.summary_en,
            summary_hi=subtopic.summary_hi,
            page_number=subtopic.page_number,
            source_chunk_ids=list(subtopic.source_chunk_ids or []),
            order_index=subtopic.order_index,
        )


class TopicResponse(BaseModel):
    """Topic payload matching the ConceptIQ Concept Map and Dashboard frontend contract."""

    id: str
    material_id: str
    material_title: str | None = None
    name: str
    name_en: str | None = None
    name_hi: str | None = None
    summary: str | None = None
    summary_en: str | None = None
    summary_hi: str | None = None
    explanation: str | None = None
    explanation_en: str | None = None
    explanation_hi: str | None = None
    key_points: list[str] = Field(default_factory=list)
    common_mistakes: list[str] = Field(default_factory=list)
    source_page_start: int | None = None
    source_page_end: int | None = None
    source_pages: str | None = None
    source_chunk_ids: list[str] = Field(default_factory=list)
    chapter_group: str | None = None
    chapter_group_en: str | None = None
    chapter_group_hi: str | None = None
    diagram_type: str | None = None
    diagram_data: dict[str, Any] | None = None
    mastery_score: float | None = None
    status: AllowedTopicStatus
    order_index: int
    subtopics: list[SubtopicResponse] = Field(default_factory=list)
    last_score: float | None = None
    attempts_count: int | None = None
    last_practiced_at: UTCDatetime | None = None
    created_at: UTCDatetime
    updated_at: UTCDatetime

    @classmethod
    def from_orm_topic(
        cls,
        topic: Topic,
        language: str = "en",
        stats: "TopicAttemptStats | None" = None,
    ) -> "TopicResponse":
        """Build a language-aware TopicResponse from an ORM Topic and attempt stats."""
        lang = language.strip().lower() if language else "en"
        resolved_explanation = topic.localized_explanation(lang)
        resolved_name = topic.localized_name(lang)
        resolved_summary = topic.localized_summary(lang)
        resolved_key_points = topic.localized_key_points(lang)
        resolved_mistakes = topic.localized_common_mistakes(lang)

        material_title = topic.material.title if getattr(topic, "material", None) is not None else None
        has_attempts = stats is not None and stats.attempts_count > 0

        if not has_attempts:
            resolved_status = "not_tested"
            resolved_mastery = None
            attempts_count = None
            last_score = None
            last_practiced_at = None
        else:
            resolved_status = topic.status
            resolved_mastery = round(float(topic.mastery_score), 2)
            attempts_count = stats.attempts_count
            last_score = stats.last_score
            last_practiced_at = ensure_utc(stats.last_practiced_at)

        return cls(
            id=topic.id,
            material_id=topic.material_id,
            material_title=material_title,
            name=resolved_name,
            name_en=topic.name_en,
            name_hi=topic.name_hi,
            summary=resolved_summary,
            summary_en=topic.summary_en,
            summary_hi=topic.summary_hi,
            explanation=resolved_explanation,
            explanation_en=topic.explanation_en,
            explanation_hi=topic.explanation_hi,
            key_points=resolved_key_points,
            common_mistakes=resolved_mistakes,
            source_page_start=topic.source_page_start,
            source_page_end=topic.source_page_end,
            source_pages=_format_source_pages(topic.source_page_start, topic.source_page_end),
            source_chunk_ids=list(topic.source_chunk_ids or []),
            chapter_group=topic.localized_chapter_group(lang),
            chapter_group_en=topic.chapter_group_en,
            chapter_group_hi=topic.chapter_group_hi,
            diagram_type=topic.diagram_type,
            diagram_data=_localize_diagram_data(topic.diagram_data, lang),
            mastery_score=resolved_mastery,
            status=resolved_status,  # type: ignore[arg-type]
            order_index=topic.order_index,
            subtopics=[
                SubtopicResponse.from_orm_subtopic(sub, language=lang)
                for sub in topic.subtopics
            ],
            last_score=last_score,
            attempts_count=attempts_count,
            last_practiced_at=last_practiced_at,  # type: ignore[arg-type]
            created_at=ensure_utc(topic.created_at),  # type: ignore[arg-type]
            updated_at=ensure_utc(topic.updated_at),  # type: ignore[arg-type]
        )


class TopicListResponse(BaseModel):
    """Collection response for listing topics."""

    items: list[TopicResponse]
    total: int


class TopicExtractRequest(BaseModel):
    """Request payload for triggering AI topic extraction on a stored material."""

    material_id: str = Field(..., min_length=1, max_length=36)
    language: AllowedLanguage = Field(default="en")
    force: bool = Field(default=False)

    @field_validator("material_id", mode="before")
    @classmethod
    def strip_material_id(cls, value: object) -> object:
        """Trim surrounding whitespace from material IDs."""
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Normalize language codes to lowercase."""
        if isinstance(value, str):
            return value.strip().lower()
        return value


class TopicExtractResponse(BaseModel):
    """Response payload returned after extracting or returning cached topics."""

    material_id: str
    already_extracted: bool
    items: list[TopicResponse]
    total: int


class TopicMapAnalyzeRequest(BaseModel):
    """Request payload for grounded Concept Map structure and chapter analysis."""

    material_id: str = Field(..., min_length=1, max_length=36)
    language: AllowedLanguage = Field(default="en")
    force: bool = Field(default=False)

    @field_validator("material_id", mode="before")
    @classmethod
    def strip_material_id(cls, value: object) -> object:
        """Trim surrounding whitespace from material IDs."""
        return value.strip() if isinstance(value, str) else value

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Normalize language codes to lowercase."""
        return value.strip().lower() if isinstance(value, str) else value


class TopicMapAnalyzeResponse(BaseModel):
    """Response payload after analyzing diagram structures for a material's topics."""

    material_id: str
    already_analyzed: bool
    analyzed_with_ai: bool
    items: list[TopicResponse]
    total: int
