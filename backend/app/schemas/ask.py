"""Pydantic schemas for Ask Your Notes grounded Q&A endpoints."""

from pydantic import BaseModel, Field, field_validator

from app.schemas.material import AllowedLanguage, UTCDatetime


class AskHistoryTurn(BaseModel):
    """Prior conversation turn supplied optionally by the client."""

    question: str = Field(..., min_length=1, max_length=2000)
    answer: str = Field(default="", max_length=4000)


class AskRequest(BaseModel):
    """Request payload matching frontend/js/ask.js POST /api/v1/ask."""

    material_id: str = Field(..., min_length=1, max_length=36)
    topic_id: str | None = Field(default=None, max_length=36)
    conversation_id: str | None = Field(default=None, max_length=36)
    question: str = Field(..., min_length=4, max_length=2000)
    language: AllowedLanguage = Field(default="en")
    conversation_history: list[AskHistoryTurn] = Field(default_factory=list, max_length=20)

    @field_validator("material_id", "question", mode="before")
    @classmethod
    def strip_required(cls, value: object) -> object:
        """Trim surrounding whitespace before length validation."""
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("topic_id", "conversation_id", mode="before")
    @classmethod
    def normalize_optional_id(cls, value: object) -> object:
        """Normalize empty optional IDs to None."""
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Normalize language codes to lowercase."""
        if isinstance(value, str):
            return value.strip().lower()
        return value


class AskCitationResponse(BaseModel):
    """Verified source citation tied strictly to a retrieved MaterialChunk."""

    chunk_id: str
    quote: str | None = None
    supporting_quote: str | None = None
    source_reference: str
    page_number: int | None = None


class AskResponse(BaseModel):
    """Response payload compatible with frontend/js/ask.js and AskMessage history."""

    conversation_id: str
    message_id: str
    material_id: str
    topic_id: str | None = None
    topic_name: str | None = None
    covered: bool
    message: str | None = None
    answer: str
    citations: list[AskCitationResponse] = Field(default_factory=list)
    language: AllowedLanguage
    created_at: UTCDatetime
