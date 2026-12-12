"""API routes for Smart Revision Scheduler listing, completion, and rescheduling."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.revision import (
    RevisionListResponse,
    RevisionRescheduleRequest,
    RevisionResponse,
)
from app.services.revision_scheduler import (
    RevisionRecordView,
    RevisionSchedulerError,
    complete_revision,
    list_revisions,
    reschedule_revision,
)

router = APIRouter(prefix="/revisions", tags=["Revisions"])


def _to_response(view: RevisionRecordView) -> RevisionResponse:
    """Serialize internal RevisionRecordView dataclass to Pydantic response."""
    return RevisionResponse(
        id=view.id,
        material_id=view.material_id,
        material_title=view.material_title,
        topic_id=view.topic_id,
        topic_name=view.topic_name,
        status=view.status,  # type: ignore[arg-type]
        priority=view.priority,  # type: ignore[arg-type]
        reason=view.reason,
        recommended_date=view.recommended_date,
        completed_at=view.completed_at,  # type: ignore[arg-type]
        created_at=view.created_at,  # type: ignore[arg-type]
        updated_at=view.updated_at,  # type: ignore[arg-type]
        last_score=view.last_score,
    )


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
    db: Session = Depends(get_db),
) -> RevisionListResponse:
    """Return enriched revisions filtered by effective status and/or material ID."""
    try:
        views = list_revisions(
            db,
            status_filter=status,
            material_id=material_id,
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
    db: Session = Depends(get_db),
) -> RevisionResponse:
    """Mark the revision completed with a UTC timestamp (idempotent if already completed)."""
    try:
        view = complete_revision(db, revision_id=revision_id)
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return _to_response(view)


@router.post(
    "/{revision_id}/reschedule",
    response_model=RevisionResponse,
    summary="Reschedule a revision to a new date",
)
def reschedule_revision_route(
    revision_id: str,
    payload: RevisionRescheduleRequest,
    db: Session = Depends(get_db),
) -> RevisionResponse:
    """Update a revision's recommended_date and prevent duplicate active topic revisions."""
    try:
        view = reschedule_revision(
            db,
            revision_id=revision_id,
            recommended_date=payload.recommended_date,
        )
    except RevisionSchedulerError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return _to_response(view)
