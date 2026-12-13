"""API route for unified My Learning Journey history."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.history import HistoryDeleteResponse, HistoryListResponse, HistoryPinResponse
from app.services.learning_history import (
    LearningHistoryError,
    delete_history_item,
    list_learning_history,
    set_history_pin,
)

router = APIRouter(prefix="/history", tags=["History"])

ALLOWED_HISTORY_TYPES = {"all", "ask", "practice", "revision"}
ALLOWED_ITEM_TYPES = {"ask", "practice", "revision", "upload"}
ALLOWED_LANGUAGES = {"en", "hi"}


@router.get(
    "",
    response_model=HistoryListResponse,
    summary="List real learning history across Ask, Practice, and Revision",
)
def get_learning_history(
    activity_type: str = Query(
        default="all",
        alias="type",
        description="Filter by activity type: all, ask, practice, revision",
    ),
    material_id: str | None = Query(default=None, description="Optional material ID filter"),
    search: str | None = Query(default=None, description="Optional case-insensitive text search"),
    language: str | None = Query(default="en", description="Preferred display language ('en' or 'hi')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HistoryListResponse:
    """Return chronological learning records strictly for the authenticated user."""
    clean_type = (activity_type or "all").strip().lower()
    if clean_type not in ALLOWED_HISTORY_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Type must be one of: all, ask, practice, revision.",
        )

    clean_lang = (language or "en").strip().lower()
    if clean_lang not in ALLOWED_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Language must be 'en' or 'hi'.",
        )

    items = list_learning_history(
        db,
        user_id=current_user.id,
        activity_type=clean_type,
        material_id=material_id,
        search=search,
        language=clean_lang,
    )
    return HistoryListResponse(items=items, total=len(items))


@router.post(
    "/{activity_type}/{item_id}/pin",
    response_model=HistoryPinResponse,
    summary="Pin a learning history activity for quick access",
)
def pin_history_item(
    activity_type: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HistoryPinResponse:
    """Persistently pin one owned history activity for the authenticated user."""
    clean_type = (activity_type or "").strip().lower()
    if clean_type not in ALLOWED_ITEM_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Activity type must be ask, practice, revision, or upload.",
        )
    try:
        is_pinned, pinned_at = set_history_pin(
            db,
            user_id=current_user.id,
            activity_type=clean_type,
            item_id=item_id,
            pinned=True,
        )
    except LearningHistoryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return HistoryPinResponse(
        id=item_id,
        type=clean_type,  # type: ignore[arg-type]
        is_pinned=is_pinned,
        pinned_at=pinned_at,  # type: ignore[arg-type]
    )


@router.delete(
    "/{activity_type}/{item_id}/pin",
    response_model=HistoryPinResponse,
    summary="Unpin a learning history activity",
)
def unpin_history_item(
    activity_type: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HistoryPinResponse:
    """Remove a user's persistent pin from an owned history activity."""
    clean_type = (activity_type or "").strip().lower()
    if clean_type not in ALLOWED_ITEM_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Activity type must be ask, practice, revision, or upload.",
        )
    try:
        is_pinned, pinned_at = set_history_pin(
            db,
            user_id=current_user.id,
            activity_type=clean_type,
            item_id=item_id,
            pinned=False,
        )
    except LearningHistoryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return HistoryPinResponse(
        id=item_id,
        type=clean_type,  # type: ignore[arg-type]
        is_pinned=is_pinned,
        pinned_at=pinned_at,  # type: ignore[arg-type]
    )


@router.delete(
    "/{activity_type}/{item_id}",
    response_model=HistoryDeleteResponse,
    summary="Delete an individual learning history entry safely",
)
def remove_history_item(
    activity_type: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HistoryDeleteResponse:
    """Safely delete an individual Ask, Practice, or Revision activity without deleting materials."""
    clean_type = (activity_type or "").strip().lower()
    if clean_type not in ALLOWED_ITEM_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Activity type must be ask, practice, revision, or upload.",
        )
    try:
        delete_history_item(
            db,
            user_id=current_user.id,
            activity_type=clean_type,
            item_id=item_id,
        )
    except LearningHistoryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return HistoryDeleteResponse(
        deleted=True,
        id=item_id,
        type=clean_type,  # type: ignore[arg-type]
    )
