"""Dashboard API route returning genuine learner progress and weak topics."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.base import ensure_utc
from app.models.topic import Topic
from app.models.user import User
from app.schemas.dashboard import (
    DashboardResponse,
    DashboardRevisionReminder,
    DashboardTopicItem,
)
from app.schemas.material import MaterialResponse
from app.services.progress_tracking import (
    STATUS_NOT_TESTED,
    TopicAttemptStats,
    get_dashboard_summary,
)

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])

ALLOWED_LANGUAGES = {"en", "hi"}


def _normalize_language_param(language: str | None) -> str:
    """Validate optional language query parameter ('en' or 'hi')."""
    if not language or not language.strip():
        return "en"
    clean = language.strip().lower()
    if clean not in ALLOWED_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Language must be 'en' or 'hi'.",
        )
    return clean


def _to_dashboard_topic_item(
    topic: Topic,
    stats: TopicAttemptStats | None,
    *,
    language: str = "en",
    include_weak_reason: bool = False,
) -> DashboardTopicItem:
    """Serialize a Topic and its real attempt stats for Dashboard panels."""
    lang = "hi" if language == "hi" else "en"
    has_attempts = stats is not None and stats.attempts_count > 0
    material_title = topic.material.title if getattr(topic, "material", None) is not None else None
    localized_topic_name = topic.localized_name(lang)

    if not has_attempts:
        resolved_status = STATUS_NOT_TESTED
        resolved_mastery = None
        attempts_count = None
        last_score = None
        last_practiced_at = None
        reason = None
    else:
        resolved_status = topic.status
        resolved_mastery = round(float(topic.mastery_score), 2)
        attempts_count = stats.attempts_count
        last_score = stats.last_score
        last_practiced_at = ensure_utc(stats.last_practiced_at)
        if not include_weak_reason:
            reason = None
        elif lang == "hi":
            reason = f"{attempts_count} प्रयासों में महारत {round(resolved_mastery)}%"
        else:
            reason = (
                f"Mastery at {round(resolved_mastery)}% across {attempts_count} "
                f"{'attempt' if attempts_count == 1 else 'attempts'}"
            )

    return DashboardTopicItem(
        id=topic.id,
        topic_id=topic.id,
        name=localized_topic_name,
        topic_name=localized_topic_name,
        material_id=topic.material_id,
        material_title=material_title,
        mastery_score=resolved_mastery,
        status=resolved_status,  # type: ignore[arg-type]
        attempts_count=attempts_count,
        last_score=last_score,
        last_practiced_at=last_practiced_at,  # type: ignore[arg-type]
        reason=reason,
    )


@router.get(
    "",
    response_model=DashboardResponse,
    summary="Get real student progress, weak topics, and recent learning activity",
)
def get_dashboard(
    language: str | None = Query(default="en", description="Preferred display language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DashboardResponse:
    """Return genuine learning counts, weak topics, recent topics, and recent materials for user."""
    resolved_lang = _normalize_language_param(language)
    summary = get_dashboard_summary(db, user_id=current_user.id, language=resolved_lang)

    return DashboardResponse(
        topics_explored=summary.topics_explored,
        questions_answered=summary.questions_answered,
        weak_topics_count=summary.weak_topics_count,
        weak_topics=[
            _to_dashboard_topic_item(
                topic,
                stats,
                language=resolved_lang,
                include_weak_reason=True,
            )
            for topic, stats in summary.weak_topics
        ],
        recent_topics=[
            _to_dashboard_topic_item(
                topic,
                stats,
                language=resolved_lang,
                include_weak_reason=False,
            )
            for topic, stats in summary.recent_topics
        ],
        recent_materials=[
            MaterialResponse.model_validate(mat) for mat in summary.recent_materials
        ],
        revisions_due_count=summary.revisions_due_count,
        revision_reminders=[
            DashboardRevisionReminder(
                id=rem.id,
                material_id=rem.material_id,
                material_title=rem.material_title,
                topic_id=rem.topic_id,
                topic_name=rem.topic_name,
                subtopic_id=rem.subtopic_id,
                subtopic_name=rem.subtopic_name,
                target_scope=rem.target_scope,  # type: ignore[arg-type]
                source_pages=rem.source_pages,
                recommended_date=rem.recommended_date,
                status=rem.status,  # type: ignore[arg-type]
                priority=rem.priority,  # type: ignore[arg-type]
                reason=rem.reason,
                last_score=rem.last_score,
            )
            for rem in summary.revision_reminders
        ],
    )
