"""Health check route."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import check_db_connection, get_db
from app.schemas.health import HealthResponse

router = APIRouter(tags=["Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Check API and database health",
)
def health_check(db: Session = Depends(get_db)) -> HealthResponse | JSONResponse:
    """Return service status after verifying live SQLite database connectivity."""
    now = datetime.now(timezone.utc)
    try:
        check_db_connection(db)
        return HealthResponse(
            status="ok",
            app_name=settings.app_name,
            environment=settings.app_env,
            database="connected",
            timestamp=now,
        )
    except SQLAlchemyError:
        payload = HealthResponse(
            status="degraded",
            app_name=settings.app_name,
            environment=settings.app_env,
            database="disconnected",
            timestamp=now,
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload.model_dump(mode="json"),
        )
