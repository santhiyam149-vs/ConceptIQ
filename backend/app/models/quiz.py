"""Quiz Mode SQLAlchemy models for bounded MCQ sets, questions, and attempts."""

from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.material import StudyMaterial
    from app.models.topic import Topic
    from app.models.user import User


class QuizSet(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents one generated 10-MCQ quiz set (max 5 sets per user and material)."""

    __tablename__ = "quiz_sets"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "material_id",
            "set_number",
            name="uq_quiz_user_material_set",
        ),
    )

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
        ForeignKey("topics.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    set_number: Mapped[int] = mapped_column(Integer, nullable=False)
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="in_progress")
    focus_topic_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    question_count: Mapped[int] = mapped_column(Integer, nullable=False, default=10)

    user: Mapped["User"] = relationship(
        "User",
        back_populates="quiz_sets",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="quiz_sets",
    )
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="quiz_sets",
    )
    questions: Mapped[list["QuizQuestion"]] = relationship(
        "QuizQuestion",
        back_populates="quiz_set",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="QuizQuestion.question_index",
    )
    attempt: Mapped["QuizAttempt | None"] = relationship(
        "QuizAttempt",
        back_populates="quiz_set",
        cascade="all, delete-orphan",
        passive_deletes=True,
        uselist=False,
    )


class QuizQuestion(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents one verified 4-option MCQ inside a QuizSet."""

    __tablename__ = "quiz_questions"

    quiz_set_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("quiz_sets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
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
        ForeignKey("topics.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    question_index: Mapped[int] = mapped_column(Integer, nullable=False)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    correct_option_index: Mapped[int] = mapped_column(Integer, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)

    quiz_set: Mapped["QuizSet"] = relationship(
        "QuizSet",
        back_populates="questions",
    )
    material: Mapped["StudyMaterial"] = relationship("StudyMaterial")
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="quiz_questions",
    )


class QuizAttempt(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents a completed QuizSet submission tracked per student and material."""

    __tablename__ = "quiz_attempts"

    quiz_set_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("quiz_sets.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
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
        ForeignKey("topics.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")
    answers: Mapped[list[dict[str, object]]] = mapped_column(JSON, nullable=False)
    correct_count: Mapped[int] = mapped_column(Integer, nullable=False)
    total_questions: Mapped[int] = mapped_column(Integer, nullable=False)
    score_percentage: Mapped[float] = mapped_column(Float, nullable=False)
    mastery_threshold: Mapped[float] = mapped_column(Float, nullable=False, default=70.0)
    achieved_mastery_target: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    weak_topics: Mapped[list[dict[str, object]] | None] = mapped_column(JSON, nullable=True)
    recommendation_code: Mapped[str] = mapped_column(String(50), nullable=False, default="target_achieved")

    quiz_set: Mapped["QuizSet"] = relationship(
        "QuizSet",
        back_populates="attempt",
    )
    user: Mapped["User"] = relationship(
        "User",
        back_populates="quiz_attempts",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="quiz_attempts",
    )
    topic: Mapped["Topic | None"] = relationship("Topic")
