"""Pydantic schemas for Smart Revision Scheduler endpoints."""

from datetime import date, datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.material import UTCDatetime

EffectiveRevisionStatus = Literal["due_today", "scheduled", "overdue", "completed"]
RevisionPriority = Literal["high", "medium", "low"]
RevisionTargetScope = Literal["material", "topic", "subtopic"]
RevisionSource = Literal["auto", "manual"]

_ISO_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _parse_iso_date(value: object, *, field_name: str = "recommended_date") -> date:
    """Strictly parse a calendar date in YYYY-MM-DD format."""
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, str):
        stripped = value.strip()
        if not _ISO_DATE_PATTERN.fullmatch(stripped):
            raise ValueError(f"{field_name} must be formatted as YYYY-MM-DD.")
        try:
            return date.fromisoformat(stripped)
        except ValueError as exc:
            raise ValueError(f"{field_name} is not a valid calendar date.") from exc
    raise ValueError(f"{field_name} must be a YYYY-MM-DD date string.")


class RevisionResponse(BaseModel):
    """Serialized revision item compatible with frontend/js/revision.js."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    material_id: str
    material_title: str | None = None
    topic_id: str | None = None
    topic_name: str
    subtopic_id: str | None = None
    subtopic_name: str | None = None
    target_scope: RevisionTargetScope = "topic"
    section_label: str | None = None
    source: RevisionSource = "auto"
    page_start: int | None = None
    page_end: int | None = None
    source_pages: str | None = None
    status: EffectiveRevisionStatus
    priority: RevisionPriority
    reason: str | None = None
    recommended_date: date
    completed_at: UTCDatetime | None = None
    created_at: UTCDatetime
    updated_at: UTCDatetime
    last_score: float | None = None


class RevisionListResponse(BaseModel):
    """Wrapper list response returned by GET /api/v1/revisions and POST /api/v1/revisions."""

    items: list[RevisionResponse] = Field(default_factory=list)
    total: int


class RevisionCreateRequest(BaseModel):
    """Request payload for manually scheduling one or multiple revision dates."""

    material_id: str = Field(min_length=1, max_length=36)
    topic_id: str | None = Field(default=None, max_length=36)
    subtopic_id: str | None = Field(default=None, max_length=36)
    target_scope: RevisionTargetScope | None = None
    recommended_date: date | None = None
    dates: list[date] | None = Field(default=None, max_length=12)
    priority: RevisionPriority = "medium"
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("material_id", mode="before")
    @classmethod
    def clean_material_id(cls, value: object) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("material_id is required.")
        return value.strip()

    @field_validator("topic_id", "subtopic_id", mode="before")
    @classmethod
    def clean_optional_ids(cls, value: object) -> str | None:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        raise ValueError("Identifier must be a string.")

    @field_validator("recommended_date", mode="before")
    @classmethod
    def validate_single_date(cls, value: object) -> date | None:
        if value is None:
            return None
        return _parse_iso_date(value, field_name="recommended_date")

    @field_validator("dates", mode="before")
    @classmethod
    def validate_dates_list(cls, value: object) -> list[date] | None:
        if value is None:
            return None
        if not isinstance(value, (list, tuple)):
            raise ValueError("dates must be a list of YYYY-MM-DD strings.")
        parsed: list[date] = []
        for idx, item in enumerate(value):
            parsed.append(_parse_iso_date(item, field_name=f"dates[{idx}]"))
        return parsed


class RevisionDeleteResponse(BaseModel):
    """Confirmation payload returned when deleting an owned revision entry."""

    deleted: bool = True
    id: str


class RevisionRescheduleRequest(BaseModel):
    """Request payload for rescheduling a revision to a specific calendar date."""

    recommended_date: date

    @field_validator("recommended_date", mode="before")
    @classmethod
    def validate_iso_date(cls, value: object) -> date:
        """Strictly require a valid calendar date in YYYY-MM-DD format."""
        return _parse_iso_date(value, field_name="recommended_date")
