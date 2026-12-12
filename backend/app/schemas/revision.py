"""Pydantic schemas for Smart Revision Scheduler endpoints."""

from datetime import date, datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.material import UTCDatetime

EffectiveRevisionStatus = Literal["due_today", "scheduled", "overdue", "completed"]
RevisionPriority = Literal["high", "medium", "low"]

_ISO_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class RevisionResponse(BaseModel):
    """Serialized revision item compatible with frontend/js/revision.js."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    material_id: str
    material_title: str | None = None
    topic_id: str
    topic_name: str
    status: EffectiveRevisionStatus
    priority: RevisionPriority
    reason: str | None = None
    recommended_date: date
    completed_at: UTCDatetime | None = None
    created_at: UTCDatetime
    updated_at: UTCDatetime
    last_score: float | None = None


class RevisionListResponse(BaseModel):
    """Wrapper list response returned by GET /api/v1/revisions."""

    items: list[RevisionResponse] = Field(default_factory=list)
    total: int


class RevisionRescheduleRequest(BaseModel):
    """Request payload for rescheduling a revision to a specific calendar date."""

    recommended_date: date

    @field_validator("recommended_date", mode="before")
    @classmethod
    def validate_iso_date(cls, value: object) -> date:
        """Strictly require a valid calendar date in YYYY-MM-DD format."""
        if isinstance(value, date) and not isinstance(value, datetime):
            return value
        if isinstance(value, str):
            stripped = value.strip()
            if not _ISO_DATE_PATTERN.fullmatch(stripped):
                raise ValueError("recommended_date must be formatted as YYYY-MM-DD.")
            try:
                return date.fromisoformat(stripped)
            except ValueError as exc:
                raise ValueError("recommended_date is not a valid calendar date.") from exc
        raise ValueError("recommended_date must be a YYYY-MM-DD date string.")
