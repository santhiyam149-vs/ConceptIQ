"""Topic and subtopic SQLAlchemy models."""

from typing import TYPE_CHECKING

from sqlalchemy import Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.ask import AskConversation
    from app.models.material import StudyMaterial
    from app.models.practice import PracticeAttempt, PracticeQuestion
    from app.models.revision import Revision


class Topic(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a concept topic extracted from a study material."""

    __tablename__ = "topics"

    material_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("study_materials.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_hi: Mapped[str | None] = mapped_column(Text, nullable=True)
    key_points: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    common_mistakes: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source_page_start: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_page_end: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    mastery_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="needs_practice")
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="topics",
    )
    subtopics: Mapped[list["Subtopic"]] = relationship(
        "Subtopic",
        back_populates="topic",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Subtopic.order_index",
    )
    practice_questions: Mapped[list["PracticeQuestion"]] = relationship(
        "PracticeQuestion",
        back_populates="topic",
    )
    practice_attempts: Mapped[list["PracticeAttempt"]] = relationship(
        "PracticeAttempt",
        back_populates="topic",
    )
    revisions: Mapped[list["Revision"]] = relationship(
        "Revision",
        back_populates="topic",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ask_conversations: Mapped[list["AskConversation"]] = relationship(
        "AskConversation",
        back_populates="topic",
    )


class Subtopic(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a granular subtopic belonging to a parent topic."""

    __tablename__ = "subtopics"

    topic_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("topics.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    topic: Mapped["Topic"] = relationship(
        "Topic",
        back_populates="subtopics",
    )
    practice_questions: Mapped[list["PracticeQuestion"]] = relationship(
        "PracticeQuestion",
        back_populates="subtopic",
    )
