"""Practice question and attempt SQLAlchemy models."""

from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import CreatedAtMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.material import MaterialChunk, StudyMaterial
    from app.models.topic import Subtopic, Topic
    from app.models.user import User


class PracticeQuestion(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents a practice question generated for a material/topic."""

    __tablename__ = "practice_questions"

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
    subtopic_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("subtopics.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("material_chunks.id", ondelete="SET NULL"),
        nullable=True,
    )
    evidence_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    question_type: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="concept_explanation",
    )
    difficulty: Mapped[str] = mapped_column(String(30), nullable=False, default="adaptive")
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    expected_answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)

    user: Mapped["User"] = relationship(
        "User",
        back_populates="practice_questions",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="practice_questions",
    )
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="practice_questions",
    )
    subtopic: Mapped["Subtopic | None"] = relationship(
        "Subtopic",
        back_populates="practice_questions",
    )
    source_chunk: Mapped["MaterialChunk | None"] = relationship(
        "MaterialChunk",
        back_populates="practice_questions",
    )
    attempts: Mapped[list["PracticeAttempt"]] = relationship(
        "PracticeAttempt",
        back_populates="question",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class PracticeAttempt(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents a learner's submitted answer and evaluation for a question."""

    __tablename__ = "practice_attempts"

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    question_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("practice_questions.id", ondelete="CASCADE"),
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
    user_answer: Mapped[str] = mapped_column(Text, nullable=False)
    is_correct: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    correct_points: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    missing_points: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    misconception: Mapped[str | None] = mapped_column(Text, nullable=True)
    supporting_quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    mastery_delta: Mapped[float | None] = mapped_column(Float, nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")

    user: Mapped["User"] = relationship(
        "User",
        back_populates="practice_attempts",
    )
    question: Mapped["PracticeQuestion"] = relationship(
        "PracticeQuestion",
        back_populates="attempts",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="practice_attempts",
    )
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="practice_attempts",
    )
