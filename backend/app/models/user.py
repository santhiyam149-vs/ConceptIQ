"""User account SQLAlchemy ORM model."""

from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.ask import AskConversation
    from app.models.history_pin import HistoryPin
    from app.models.material import StudyMaterial
    from app.models.practice import PracticeAttempt, PracticeQuestion
    from app.models.quiz import QuizAttempt, QuizSet
    from app.models.revision import Revision
    from app.models.topic import Topic


class User(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a registered ConceptIQ learner account."""

    __tablename__ = "users"

    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    # Incrementing token_version invalidates all previously issued JWTs for this user across sessions.
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    study_materials: Mapped[list["StudyMaterial"]] = relationship(
        "StudyMaterial",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    topics: Mapped[list["Topic"]] = relationship(
        "Topic",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    practice_questions: Mapped[list["PracticeQuestion"]] = relationship(
        "PracticeQuestion",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    practice_attempts: Mapped[list["PracticeAttempt"]] = relationship(
        "PracticeAttempt",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    revisions: Mapped[list["Revision"]] = relationship(
        "Revision",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ask_conversations: Mapped[list["AskConversation"]] = relationship(
        "AskConversation",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    quiz_sets: Mapped[list["QuizSet"]] = relationship(
        "QuizSet",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    quiz_attempts: Mapped[list["QuizAttempt"]] = relationship(
        "QuizAttempt",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    history_pins: Mapped[list["HistoryPin"]] = relationship(
        "HistoryPin",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
