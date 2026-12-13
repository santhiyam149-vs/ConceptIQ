"""Revision schedule SQLAlchemy model."""

from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import Date, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.material import StudyMaterial
    from app.models.topic import Subtopic, Topic
    from app.models.user import User


class Revision(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a scheduled revision reminder for a material, topic/section, or subtopic."""

    __tablename__ = "revisions"

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    material_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("study_materials.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    topic_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("topics.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    subtopic_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("subtopics.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    target_scope: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="topic",
        server_default="topic",
    )
    source: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="auto",
        server_default="auto",
    )
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="pending")
    priority: Mapped[str] = mapped_column(String(20), nullable=False, default="medium")
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    recommended_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped["User"] = relationship(
        "User",
        back_populates="revisions",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="revisions",
    )
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="revisions",
    )
    subtopic: Mapped["Subtopic | None"] = relationship("Subtopic")
