"""Topic and subtopic SQLAlchemy models."""

from typing import TYPE_CHECKING

from sqlalchemy import Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.ask import AskConversation
    from app.models.material import StudyMaterial
    from app.models.practice import PracticeAttempt, PracticeQuestion
    from app.models.quiz import QuizQuestion, QuizSet
    from app.models.revision import Revision
    from app.models.user import User


class Topic(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a concept topic extracted from a study material."""

    __tablename__ = "topics"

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
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    name_en: Mapped[str | None] = mapped_column(String(255), nullable=True)
    name_hi: Mapped[str | None] = mapped_column(String(255), nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_hi: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_hi: Mapped[str | None] = mapped_column(Text, nullable=True)
    key_points: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    key_points_en: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    key_points_hi: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    common_mistakes: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    common_mistakes_en: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    common_mistakes_hi: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source_page_start: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_page_end: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_chunk_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    chapter_group_en: Mapped[str | None] = mapped_column(String(255), nullable=True)
    chapter_group_hi: Mapped[str | None] = mapped_column(String(255), nullable=True)
    diagram_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    diagram_data: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    mastery_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="needs_practice")
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    user: Mapped["User"] = relationship(
        "User",
        back_populates="topics",
    )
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
    quiz_sets: Mapped[list["QuizSet"]] = relationship(
        "QuizSet",
        back_populates="topic",
    )
    quiz_questions: Mapped[list["QuizQuestion"]] = relationship(
        "QuizQuestion",
        back_populates="topic",
    )

    def localized_name(self, language: str = "en") -> str:
        """Return topic name in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.name_hi or self.name or self.name_en or ""
        return self.name_en or self.name or self.name_hi or ""

    def localized_summary(self, language: str = "en") -> str | None:
        """Return topic summary in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.summary_hi or self.summary or self.summary_en
        return self.summary_en or self.summary or self.summary_hi

    def localized_explanation(self, language: str = "en") -> str | None:
        """Return topic explanation in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.explanation_hi or self.explanation_en or self.summary_hi or self.summary
        return self.explanation_en or self.summary_en or self.summary or self.explanation_hi

    def localized_key_points(self, language: str = "en") -> list[str]:
        """Return topic key points in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return list(self.key_points_hi or self.key_points or self.key_points_en or [])
        return list(self.key_points_en or self.key_points or self.key_points_hi or [])

    def localized_common_mistakes(self, language: str = "en") -> list[str]:
        """Return common mistakes in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return list(self.common_mistakes_hi or self.common_mistakes or self.common_mistakes_en or [])
        return list(self.common_mistakes_en or self.common_mistakes or self.common_mistakes_hi or [])

    def localized_chapter_group(self, language: str = "en") -> str | None:
        """Return chapter/theme group name in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.chapter_group_hi or self.chapter_group_en
        return self.chapter_group_en or self.chapter_group_hi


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
    name_en: Mapped[str | None] = mapped_column(String(255), nullable=True)
    name_hi: Mapped[str | None] = mapped_column(String(255), nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_hi: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    def localized_name(self, language: str = "en") -> str:
        """Return subtopic name in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.name_hi or self.name or self.name_en or ""
        return self.name_en or self.name or self.name_hi or ""

    def localized_summary(self, language: str = "en") -> str | None:
        """Return subtopic summary in requested language with safe fallback."""
        lang = (language or "en").strip().lower()
        if lang == "hi":
            return self.summary_hi or self.summary or self.summary_en
        return self.summary_en or self.summary or self.summary_hi


class TopicExtractionBatch(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Persistent checkpoint for batch-based topic extraction and partial-failure resume."""

    __tablename__ = "topic_extraction_batches"
    __table_args__ = (
        UniqueConstraint("material_id", "batch_index", "fingerprint", name="uq_topic_extract_batch"),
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
    batch_index: Mapped[int] = mapped_column(Integer, nullable=False)
    total_batches: Mapped[int] = mapped_column(Integer, nullable=False)
    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    chunk_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    extracted_payload: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
