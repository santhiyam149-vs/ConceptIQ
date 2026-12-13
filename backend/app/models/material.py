"""Study material and material chunk SQLAlchemy models."""

from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.ask import AskConversation, AskMessage
    from app.models.practice import PracticeAttempt, PracticeQuestion
    from app.models.quiz import QuizAttempt, QuizSet
    from app.models.revision import Revision
    from app.models.topic import Topic
    from app.models.user import User


class StudyMaterial(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents an uploaded PDF or pasted study material."""

    __tablename__ = "study_materials"

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    title: Mapped[str] = mapped_column(String(255), nullable=False)
    source_type: Mapped[str] = mapped_column(String(20), nullable=False)
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")
    file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    file_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    chunk_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="uploaded")

    user: Mapped["User"] = relationship(
        "User",
        back_populates="study_materials",
    )
    chunks: Mapped[list["MaterialChunk"]] = relationship(
        "MaterialChunk",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="MaterialChunk.chunk_index",
    )
    topics: Mapped[list["Topic"]] = relationship(
        "Topic",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Topic.order_index",
    )
    practice_questions: Mapped[list["PracticeQuestion"]] = relationship(
        "PracticeQuestion",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    practice_attempts: Mapped[list["PracticeAttempt"]] = relationship(
        "PracticeAttempt",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    revisions: Mapped[list["Revision"]] = relationship(
        "Revision",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ask_conversations: Mapped[list["AskConversation"]] = relationship(
        "AskConversation",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    quiz_sets: Mapped[list["QuizSet"]] = relationship(
        "QuizSet",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    quiz_attempts: Mapped[list["QuizAttempt"]] = relationship(
        "QuizAttempt",
        back_populates="material",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class MaterialChunk(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents a page-indexed text chunk extracted from a study material."""

    __tablename__ = "material_chunks"

    material_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("study_materials.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    section_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="chunks",
    )
    practice_questions: Mapped[list["PracticeQuestion"]] = relationship(
        "PracticeQuestion",
        back_populates="source_chunk",
    )
    ask_messages: Mapped[list["AskMessage"]] = relationship(
        "AskMessage",
        back_populates="source_chunk",
    )
