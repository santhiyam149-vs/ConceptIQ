"""Pydantic schemas for adaptive practice question generation and answer evaluation."""

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.material import AllowedLanguage, UTCDatetime

WORD_TOKEN_PATTERN = re.compile(r"[\w\u0900-\u097F]+")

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


class PracticeEvaluateRequest(BaseModel):
    """Request payload matching frontend Practice Lab (quiz.js) answer submission."""

    question_id: str = Field(..., min_length=1, max_length=36)
    material_id: str = Field(..., min_length=1, max_length=36)
    topic_id: str | None = Field(default=None, max_length=36)
    answer: str = Field(..., min_length=10, max_length=10_000)
    language: AllowedLanguage = Field(default="en")

    @field_validator("question_id", "material_id", "answer", mode="before")
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        """Trim surrounding whitespace before length and content validation."""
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

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Lowercase and trim language parameter."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("answer", mode="after")
    @classmethod
    def validate_nontrivial_answer(cls, value: str) -> str:
        """Reject trivial, punctuation-only, or single-repeated-character answers."""
        tokens = WORD_TOKEN_PATTERN.findall(value)
        joined_chars = "".join(tokens)
        if len(tokens) < 2 or len(set(joined_chars.casefold())) < 3:
            raise ValueError(
                "Please provide a meaningful explanation in your own words (at least 10 characters and 2 words)."
            )
        return value


class PracticeEvaluateResponse(BaseModel):
    """Evaluation feedback payload compatible with quiz.js and history.js."""

    id: str
    attempt_id: str
    question_id: str
    material_id: str
    topic_id: str | None = None
    score: float
    is_correct: bool
    correct_points: list[str] = Field(default_factory=list)
    missing_points: list[str] = Field(default_factory=list)
    misconception: str | None = None
    improvement_feedback: str
    supporting_quote: str | None = None
    source_reference: str | None = None
    page_number: int | None = None
    evidence_chunk_ids: list[str] = Field(default_factory=list)
    language: AllowedLanguage
    created_at: UTCDatetime
