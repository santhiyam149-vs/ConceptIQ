"""Pydantic schemas for the GET /api/v1/dashboard endpoint."""

from datetime import date

from pydantic import BaseModel, Field

from app.schemas.material import MaterialResponse, UTCDatetime
from app.schemas.revision import EffectiveRevisionStatus, RevisionPriority, RevisionTargetScope
from app.schemas.topic import AllowedTopicStatus


class DashboardTopicItem(BaseModel):
    """Topic entry formatted for dashboard Continue Learning and Needs Practice panels."""

    id: str
    topic_id: str
    name: str
    topic_name: str
    material_id: str
    material_title: str | None = None
    mastery_score: float | None = None
    status: AllowedTopicStatus
    attempts_count: int | None = None
    last_score: float | None = None
    last_practiced_at: UTCDatetime | None = None
    reason: str | None = None


class DashboardRevisionReminder(BaseModel):
    """Due or overdue revision entry formatted for Dashboard Focus Panel."""

    id: str
    material_id: str
    material_title: str | None = None
    topic_id: str | None = None
    topic_name: str
    subtopic_id: str | None = None
    subtopic_name: str | None = None
    target_scope: RevisionTargetScope = "topic"
    source_pages: str | None = None
    recommended_date: date
    status: EffectiveRevisionStatus
    priority: RevisionPriority
    reason: str | None = None
    last_score: float | None = None


class DashboardResponse(BaseModel):
    """Dashboard summary matching frontend/js/dashboard.js contract."""

    topics_explored: int
    questions_answered: int
    weak_topics_count: int
    weak_topics: list[DashboardTopicItem] = Field(default_factory=list)
    recent_topics: list[DashboardTopicItem] = Field(default_factory=list)
    recent_materials: list[MaterialResponse] = Field(default_factory=list)
    revisions_due_count: int = 0
    revision_reminders: list[DashboardRevisionReminder] = Field(default_factory=list)
