"""Pydantic schemas for adaptive practice question generation."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.material import AllowedLanguage, UTCDatetime

AllowedDifficulty = Literal["easy", "medium", "hard", "adaptive"]
ResolvedDifficulty = Literal["easy", "medium", "hard"]
AllowedQuestionType = Literal[
    "concept_explanation",
    "application",
    "comparison",
    "scenario_based",
]


class PracticeQuestionRequest(BaseModel):
    """Request payload matching frontend Practice Lab (quiz.js) question generation."""

    material_id: str = Field(..., min_length=1, max_length=36)
    topic_id: str | None = Field(default=None, max_length=36)
    difficulty: AllowedDifficulty = Field(default="adaptive")
    question_type: AllowedQuestionType = Field(default="concept_explanation")
    language: AllowedLanguage = Field(default="en")

    @field_validator("material_id", mode="before")
    @classmethod
    def strip_material_id(cls, value: object) -> object:
        """Trim surrounding whitespace from material IDs."""
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("topic_id", mode="before")
    @classmethod
    def normalize_topic_id(cls, value: object) -> object:
        """Normalize empty topic_id strings to None."""
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value

    @field_validator("difficulty", "question_type", "language", mode="before")
    @classmethod
    def normalize_enum_strings(cls, value: object) -> object:
        """Lowercase and trim enum string parameters."""
        if isinstance(value, str):
            return value.strip().lower()
        return value


class PracticeQuestionResponse(BaseModel):
    """Response payload compatible with Practice Lab UI without exposing expected_answer."""

    id: str
    material_id: str
    topic_id: str | None = None
    topic_name: str | None = None
    subtopic_id: str | None = None
    question_type: AllowedQuestionType
    difficulty: ResolvedDifficulty
    requested_difficulty: AllowedDifficulty
    adaptive_reason: str | None = None
    language: AllowedLanguage
    prompt: str
    question: str
    source_chunk_id: str | None = None
    evidence_chunk_ids: list[str] = Field(default_factory=list)
    source_reference: str | None = None
    page_number: int | None = None
    page_numbers: list[int] = Field(default_factory=list)
    created_at: UTCDatetime
