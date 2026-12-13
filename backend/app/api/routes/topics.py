"""API routes for topic extraction, listing, and detail inspection."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.topic import Topic
from app.models.user import User
from app.schemas.topic import (
    TopicExtractRequest,
    TopicExtractResponse,
    TopicListResponse,
    TopicMapAnalyzeRequest,
    TopicMapAnalyzeResponse,
    TopicResponse,
)
from app.services.concept_map_analyzer import analyze_material_concept_map
from app.services.gemini_client import GeminiServiceError
from app.services.progress_tracking import get_topic_attempt_stats
from app.services.topic_extraction import TopicExtractionError, extract_topics_for_material

router = APIRouter(prefix="/topics", tags=["Topics"])

ALLOWED_LANGUAGES = {"en", "hi"}
ALLOWED_STATUSES = {"mastered", "developing", "needs_practice", "not_tested"}


def _escape_like(value: str) -> str:
    """Escape SQL LIKE wildcard characters in search strings."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _normalize_language_param(language: str | None) -> str:
    """Validate optional language query parameter and default to 'en'."""
    if not language or not language.strip():
        return "en"
    clean = language.strip().lower()
    if clean not in ALLOWED_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Language must be 'en' or 'hi'.",
        )
    return clean


@router.post(
    "/extract",
    response_model=TopicExtractResponse,
    summary="Extract grounded topics and subtopics from a stored study material",
)
def extract_topics(
    payload: TopicExtractRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TopicExtractResponse:
    """Run Gemini topic extraction on an owned material stored in SQLite."""
    try:
        result = extract_topics_for_material(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            language=payload.language,
            force=payload.force,
        )
    except (TopicExtractionError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    items = [TopicResponse.from_orm_topic(topic, language=payload.language) for topic in result.topics]
    return TopicExtractResponse(
        material_id=result.material_id,
        already_extracted=result.already_extracted,
        items=items,
        total=len(items),
    )


@router.post(
    "/analyze-map",
    response_model=TopicMapAnalyzeResponse,
    summary="Analyze extracted topics into chapters and source-grounded diagram structures",
)
def analyze_topic_map(
    payload: TopicMapAnalyzeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TopicMapAnalyzeResponse:
    """Populate chapter groupings and multi-structure diagram layouts on existing topics."""
    try:
        result = analyze_material_concept_map(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            language=payload.language,
            force=payload.force,
            allow_deterministic_fallback=True,
        )
    except (TopicExtractionError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    stats_map = get_topic_attempt_stats(db, [topic.id for topic in result.topics], user_id=current_user.id)
    items = [
        TopicResponse.from_orm_topic(
            topic,
            language=payload.language,
            stats=stats_map.get(topic.id),
        )
        for topic in result.topics
    ]
    return TopicMapAnalyzeResponse(
        material_id=result.material_id,
        already_analyzed=result.already_analyzed,
        analyzed_with_ai=result.analyzed_with_ai,
        items=items,
        total=len(items),
    )


@router.get(
    "",
    response_model=TopicListResponse,
    summary="List extracted topics with optional filtering",
)
def list_topics(
    material_id: str | None = Query(default=None, description="Filter by material ID"),
    search: str | None = Query(default=None, description="Case-insensitive topic name or summary search"),
    topic_status: str | None = Query(
        default=None,
        alias="status",
        description="Filter by mastery status: mastered, developing, needs_practice, not_tested",
    ),
    language: str | None = Query(default=None, description="Preferred explanation language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TopicListResponse:
    """Return persisted topics owned by the authenticated user."""
    resolved_lang = _normalize_language_param(language)

    stmt = (
        select(Topic)
        .options(
            selectinload(Topic.subtopics),
            selectinload(Topic.material),
        )
        .where(Topic.user_id == current_user.id)
    )

    if material_id and material_id.strip():
        stmt = stmt.where(Topic.material_id == material_id.strip())

    if search and search.strip():
        escaped = _escape_like(search.strip())
        pattern = f"%{escaped}%"
        stmt = stmt.where(
            or_(
                Topic.name.ilike(pattern, escape="\\"),
                Topic.name_en.ilike(pattern, escape="\\"),
                Topic.name_hi.ilike(pattern, escape="\\"),
                Topic.summary.ilike(pattern, escape="\\"),
                Topic.summary_en.ilike(pattern, escape="\\"),
                Topic.summary_hi.ilike(pattern, escape="\\"),
            )
        )

    if topic_status and topic_status.strip().lower() not in ("", "all"):
        clean_status = topic_status.strip().lower()
        if clean_status not in ALLOWED_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Status must be one of: mastered, developing, needs_practice, not_tested, or all.",
            )
        stmt = stmt.where(Topic.status == clean_status)

    stmt = stmt.order_by(Topic.order_index.asc(), Topic.created_at.asc())
    topics = list(db.scalars(stmt).all())
    stats_map = get_topic_attempt_stats(db, [topic.id for topic in topics], user_id=current_user.id)
    items = [
        TopicResponse.from_orm_topic(
            topic,
            language=resolved_lang,
            stats=stats_map.get(topic.id),
        )
        for topic in topics
    ]
    return TopicListResponse(items=items, total=len(items))


@router.get(
    "/{topic_id}",
    response_model=TopicResponse,
    summary="Get detailed topic information",
)
def get_topic_detail(
    topic_id: str,
    language: str | None = Query(default=None, description="Preferred explanation language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TopicResponse:
    """Return a single owned topic with subtopics, key points, and language-selected explanation."""
    resolved_lang = _normalize_language_param(language)

    stmt = (
        select(Topic)
        .options(selectinload(Topic.subtopics), selectinload(Topic.material))
        .where(Topic.id == topic_id, Topic.user_id == current_user.id)
    )
    topic = db.scalar(stmt)
    if topic is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Topic not found.",
        )

    stats_map = get_topic_attempt_stats(db, [topic.id], user_id=current_user.id)
    return TopicResponse.from_orm_topic(
        topic,
        language=resolved_lang,
        stats=stats_map.get(topic.id),
    )
