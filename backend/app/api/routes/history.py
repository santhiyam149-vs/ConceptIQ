"""API route for unified My Learning Journey history."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.history import HistoryListResponse
from app.services.learning_history import list_learning_history

router = APIRouter(prefix="/history", tags=["History"])

ALLOWED_HISTORY_TYPES = {"all", "ask", "practice", "revision", "upload"}
ALLOWED_LANGUAGES = {"en", "hi"}


@router.get(
    "",
    response_model=HistoryListResponse,
    summary="List real learning history across Ask, Practice, Revision, and Uploads",
)
def get_learning_history(
    activity_type: str = Query(
        default="all",
        alias="type",
        description="Filter by activity type: all, ask, practice, revision, upload",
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
            detail="Type must be one of: all, ask, practice, revision, upload.",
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
