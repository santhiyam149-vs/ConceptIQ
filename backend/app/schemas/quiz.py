"""Pydantic schemas for Practice Lab Quiz Mode (bounded MCQ sets and scoring)."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.material import AllowedLanguage, UTCDatetime

AllowedQuizSetStatus = Literal["in_progress", "completed"]


class QuizSetCreateRequest(BaseModel):
    """Request payload to generate a new 10-question MCQ quiz set for a material."""

    material_id: str = Field(..., min_length=1, max_length=36)
    topic_id: str | None = Field(default=None, max_length=36)
    language: AllowedLanguage = Field(default="en")
    focus_weak_topics: bool = Field(default=True)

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

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Lowercase and trim language parameter."""
        if isinstance(value, str):
            return value.strip().lower()
        return value


class QuizAnswerSubmission(BaseModel):
    """Single selected option index (0..3) submitted for one MCQ."""

    question_id: str = Field(..., min_length=1, max_length=36)
    selected_option_index: int = Field(..., ge=0, le=3)

    @field_validator("question_id", mode="before")
    @classmethod
    def strip_question_id(cls, value: object) -> object:
        """Trim surrounding whitespace from question IDs."""
        if isinstance(value, str):
            return value.strip()
        return value


class QuizSubmitRequest(BaseModel):
    """Request payload to submit answers for a complete 10-MCQ quiz set."""

    answers: list[QuizAnswerSubmission] = Field(..., min_length=1, max_length=20)
    language: AllowedLanguage = Field(default="en")

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        """Lowercase and trim language parameter."""
        if isinstance(value, str):
            return value.strip().lower()
        return value


class QuizQuestionPublicResponse(BaseModel):
    """Pre-submission MCQ view: intentionally omits correct_option_index and explanation."""

    id: str
    question_index: int
    topic_id: str | None = None
    topic_name: str | None = None
    question_text: str
    options: list[str]
    source_reference: str | None = None
    page_number: int | None = None


class QuizWeakTopicResponse(BaseModel):
    """Weak topic performance summary derived from incorrect quiz answers."""

    topic_id: str | None = None
    topic_name: str
    incorrect_count: int
    total_count: int
    accuracy_percentage: float


class QuizQuestionReviewResponse(BaseModel):
    """Post-submission MCQ review with user choice, true correct answer, and explanation."""

    id: str
    question_index: int
    topic_id: str | None = None
    topic_name: str | None = None
    question_text: str
    options: list[str]
    selected_option_index: int
    correct_option_index: int
    is_correct: bool
    explanation: str
    source_reference: str | None = None
    page_number: int | None = None


class QuizSetResponse(BaseModel):
    """Created or resumed in-progress quiz set returned without leaking answer keys."""

    id: str
    material_id: str
    material_title: str
    topic_id: str | None = None
    topic_name: str | None = None
    set_number: int
    max_sets: int
    sets_remaining: int
    language: AllowedLanguage
    status: AllowedQuizSetStatus
    question_count: int
    focus_topic_names: list[str] = Field(default_factory=list)
    questions: list[QuizQuestionPublicResponse]
    created_at: UTCDatetime


class QuizAttemptResultResponse(BaseModel):
    """Graded quiz submission response with score, explanations, weak topics, and recommendation."""

    id: str
    quiz_set_id: str
    material_id: str
    material_title: str
    topic_id: str | None = None
    topic_name: str | None = None
    set_number: int
    max_sets: int
    sets_remaining: int
    language: AllowedLanguage
    correct_count: int
    total_questions: int
    score_percentage: float
    mastery_threshold: float
    achieved_mastery_target: bool
    recommendation_code: str
    recommendation_message: str
    weak_topics: list[QuizWeakTopicResponse] = Field(default_factory=list)
    questions: list[QuizQuestionReviewResponse]
    created_at: UTCDatetime


class QuizSetSummaryItem(BaseModel):
    """Per-set status and score metadata shown for a material in Quiz Mode."""

    id: str
    attempt_id: str | None = None
    set_number: int
    status: AllowedQuizSetStatus
    topic_id: str | None = None
    topic_name: str | None = None
    language: AllowedLanguage
    question_count: int
    correct_count: int | None = None
    score_percentage: float | None = None
    achieved_mastery_target: bool | None = None
    weak_topics: list[QuizWeakTopicResponse] = Field(default_factory=list)
    created_at: UTCDatetime
    completed_at: UTCDatetime | None = None


class QuizMaterialSummaryResponse(BaseModel):
    """Per-student, per-material Quiz Mode progress and set budget summary."""

    material_id: str
    material_title: str
    sets_used: int
    max_sets: int
    sets_remaining: int
    can_create_new_set: bool
    completed_sets_count: int
    best_score_percentage: float | None = None
    latest_score_percentage: float | None = None
    achieved_mastery_target: bool = False
    mastery_threshold: float
    recommended_focus_topics: list[QuizWeakTopicResponse] = Field(default_factory=list)
    recommendation_message: str | None = None
    sets: list[QuizSetSummaryItem] = Field(default_factory=list)
