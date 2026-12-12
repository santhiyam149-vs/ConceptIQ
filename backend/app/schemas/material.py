"""Pydantic schemas for study materials and extracted chunks."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator

from app.models.base import ensure_utc


def _require_utc(value: datetime) -> datetime:
    """Ensure datetime values are always serialized as UTC-aware timestamps."""
    normalized = ensure_utc(value)
    assert normalized is not None
    return normalized


UTCDatetime = Annotated[datetime, AfterValidator(_require_utc)]
AllowedLanguage = Literal["en", "hi"]


class TextMaterialCreate(BaseModel):
    """Request payload for creating a material from pasted study notes."""

    title: str = Field(..., min_length=3, max_length=255)
    content: str = Field(..., min_length=30, max_length=500_000)
    language: AllowedLanguage = Field(default="en")

    @field_validator("title", "content", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        """Trim surrounding whitespace before length validation."""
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


class MaterialChunkResponse(BaseModel):
    """Serialized representation of an extracted page/text chunk."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    chunk_index: int
    page_number: int | None = None
    section_title: str | None = None
    content: str
    token_count: int | None = None
    created_at: UTCDatetime


class MaterialResponse(BaseModel):
    """Public summary representation of a study material (omits filesystem paths)."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    source_type: str
    language: str
    file_name: str | None = None
    summary: str | None = None
    page_count: int | None = None
    chunk_count: int
    status: str
    created_at: UTCDatetime
    updated_at: UTCDatetime


class MaterialDetailResponse(MaterialResponse):
    """Detailed representation of a study material including extracted chunks."""

    raw_text: str | None = None
    chunks: list[MaterialChunkResponse] = Field(default_factory=list)


class MaterialListResponse(BaseModel):
    """Collection response for listing stored study materials."""

    items: list[MaterialResponse]
    total: int


class MaterialDeleteResponse(BaseModel):
    """Confirmation payload returned after deleting a study material."""

    deleted: bool
    id: str
