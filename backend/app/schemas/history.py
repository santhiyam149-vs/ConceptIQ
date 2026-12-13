"""Pydantic schemas for My Learning Journey unified history endpoint."""

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.material import UTCDatetime

AllowedHistoryType = Literal["ask", "practice", "revision", "upload"]


class HistoryAskMessageTurn(BaseModel):
    """Paired user-question and assistant-answer turn for Ask history display & reopen."""

    question: str
    answer: str
    covered: bool = True
    message: str | None = None
    citations: list[dict[str, Any]] = Field(default_factory=list)
    language: str = "en"
    topic_id: str | None = None
    topic_name: str | None = None


class HistoryItemResponse(BaseModel):
    """Unified activity item compatible with frontend/js/history.js and ask.js."""

    id: str
    type: AllowedHistoryType
    material_id: str | None = None
    material_title: str | None = None
    topic_id: str | None = None
    topic_name: str | None = None
    title: str | None = None
    language: str = "en"
    created_at: UTCDatetime

    # Ask Your Notes fields
    conversation_id: str | None = None
    messages: list[HistoryAskMessageTurn] | None = None

    # Practice Lab fields
    attempt_id: str | None = None
    question_id: str | None = None
    question: str | None = None
    prompt: str | None = None
    difficulty: str | None = None
    question_type: str | None = None
    user_answer: str | None = None
    answer: str | None = None
    score: float | None = None
    is_correct: bool | None = None
    feedback: str | None = None
    correct_points: list[str] | None = None
    missing_points: list[str] | None = None
    misconception: str | None = None
    supporting_quote: str | None = None
    source_reference: str | None = None
    page_number: int | None = None

    # Revision / Upload fields
    status: str | None = None
    priority: str | None = None
    recommended_date: date | None = None
    summary: str | None = None
    source_type: str | None = None
    section_label: str | None = None
    source_pages: str | None = None

    # User pin state
    is_pinned: bool = False
    pinned_at: UTCDatetime | None = None


class HistoryListResponse(BaseModel):
    """Collection wrapper returned by GET /api/v1/history."""

    items: list[HistoryItemResponse] = Field(default_factory=list)
    total: int


class HistoryPinResponse(BaseModel):
    """Confirmation payload after pinning or unpinning a history activity."""

    id: str
    type: AllowedHistoryType
    is_pinned: bool
    pinned_at: UTCDatetime | None = None


class HistoryDeleteResponse(BaseModel):
    """Confirmation payload after safely deleting an individual history activity."""

    deleted: bool = True
    id: str
    type: AllowedHistoryType
