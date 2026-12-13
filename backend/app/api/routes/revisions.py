"""API routes for Smart Revision Scheduler listing, completion, and rescheduling."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.revision import (
    RevisionCreateRequest,
    RevisionDeleteResponse,
    RevisionListResponse,
    RevisionRescheduleRequest,
    RevisionResponse,
)
from app.services.revision_scheduler import (
    RevisionRecordView,
    RevisionSchedulerError,
    complete_revision,
    create_manual_revisions,
    delete_revision,
    list_revisions,
    reschedule_revision,
)

router = APIRouter(prefix="/revisions", tags=["Revisions"])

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


def _to_response(view: RevisionRecordView) -> RevisionResponse:
    """Serialize internal RevisionRecordView dataclass to Pydantic response."""
    return RevisionResponse(
        id=view.id,
        material_id=view.material_id,
        material_title=view.material_title,
        topic_id=view.topic_id,
        topic_name=view.topic_name,
        subtopic_id=view.subtopic_id,
        subtopic_name=view.subtopic_name,
        target_scope=view.target_scope,  # type: ignore[arg-type]
        section_label=view.section_label,
        source=view.source,  # type: ignore[arg-type]
        page_start=view.page_start,
        page_end=view.page_end,
        source_pages=view.source_pages,
        status=view.status,  # type: ignore[arg-type]
        priority=view.priority,  # type: ignore[arg-type]
        reason=view.reason,
        recommended_date=view.recommended_date,
        completed_at=view.completed_at,  # type: ignore[arg-type]
        created_at=view.created_at,  # type: ignore[arg-type]
        updated_at=view.updated_at,  # type: ignore[arg-type]
        last_score=view.last_score,
    )


@router.post(
    "",
    response_model=RevisionListResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Manually schedule one or multiple revision dates for a material, topic, or subtopic",
)
def create_revisions_route(
    payload: RevisionCreateRequest,
    language: str | None = Query(default="en", description="Preferred display language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RevisionListResponse:
    """Schedule one or multiple independent revision dates for Entire PDF, Topic, or Subtopic."""
    resolved_lang = _normalize_language_param(language)
    date_list: list = []
    if payload.dates:
        date_list.extend(payload.dates)
    elif payload.recommended_date is not None:
        date_list.append(payload.recommended_date)

    if not date_list:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide recommended_date or at least one date in dates.",
        )

    try:
        views = create_manual_revisions(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            topic_id=payload.topic_id,
            subtopic_id=payload.subtopic_id,
            target_scope=payload.target_scope,
            dates=date_list,
            priority=payload.priority,
            reason=payload.reason,
            language=resolved_lang,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    items = [_to_response(view) for view in views]
    return RevisionListResponse(items=items, total=len(items))


@router.get(
    "",
    response_model=RevisionListResponse,
    summary="List scheduled, due, overdue, and completed revisions",
)
def get_revisions(
    status: str | None = Query(
        default=None,
        description="Optional effective status filter: due_today, scheduled, overdue, completed",
    ),
    material_id: str | None = Query(
        default=None,
        description="Optional study material ID filter",
    ),
    language: str | None = Query(
        default="en",
        description="Preferred display language ('en' or 'hi')",
    ),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RevisionListResponse:
    """Return enriched revisions owned by the authenticated user."""
    resolved_lang = _normalize_language_param(language)
    try:
        views = list_revisions(
            db,
            user_id=current_user.id,
            status_filter=status,
            material_id=material_id,
            language=resolved_lang,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    items = [_to_response(view) for view in views]
    return RevisionListResponse(items=items, total=len(items))


@router.post(
    "/{revision_id}/complete",
    response_model=RevisionResponse,
    summary="Mark a revision as completed",
)
def mark_revision_complete(
    revision_id: str,
    language: str | None = Query(default="en", description="Preferred display language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RevisionResponse:
    """Mark an owned revision completed with a UTC timestamp (idempotent if already completed)."""
    resolved_lang = _normalize_language_param(language)
    try:
        view = complete_revision(
            db,
            user_id=current_user.id,
            revision_id=revision_id,
            language=resolved_lang,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return _to_response(view)


@router.delete(
    "/{revision_id}",
    response_model=RevisionDeleteResponse,
    summary="Delete a scheduled revision session",
)
def delete_revision_route(
    revision_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RevisionDeleteResponse:
    """Delete one owned revision record without modifying other sessions."""
    try:
        deleted_id = delete_revision(
            db,
            user_id=current_user.id,
            revision_id=revision_id,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return RevisionDeleteResponse(deleted=True, id=deleted_id)


@router.post(
    "/{revision_id}/reschedule",
    response_model=RevisionResponse,
    summary="Reschedule a revision to a new date",
)
def reschedule_revision_route(
    revision_id: str,
    payload: RevisionRescheduleRequest,
    language: str | None = Query(default="en", description="Preferred display language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RevisionResponse:
    """Update an owned revision's recommended_date without altering other scheduled revisions."""
    resolved_lang = _normalize_language_param(language)
    try:
        view = reschedule_revision(
            db,
            user_id=current_user.id,
            revision_id=revision_id,
            recommended_date=payload.recommended_date,
            language=resolved_lang,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return _to_response(view)
