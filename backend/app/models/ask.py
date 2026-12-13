"""Ask-from-notes conversation and message SQLAlchemy models."""

from typing import TYPE_CHECKING, Any

from sqlalchemy import Boolean, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.material import MaterialChunk, StudyMaterial
    from app.models.topic import Topic
    from app.models.user import User


class AskConversation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents a grounded Q&A conversation scoped to a study material."""

    __tablename__ = "ask_conversations"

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
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")

    user: Mapped["User"] = relationship(
        "User",
        back_populates="ask_conversations",
    )
    material: Mapped["StudyMaterial"] = relationship(
        "StudyMaterial",
        back_populates="ask_conversations",
    )
    topic: Mapped["Topic | None"] = relationship(
        "Topic",
        back_populates="ask_conversations",
    )
    messages: Mapped[list["AskMessage"]] = relationship(
        "AskMessage",
        back_populates="conversation",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="AskMessage.created_at",
    )


class AskMessage(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Represents a single user or assistant turn within an AskConversation."""

    __tablename__ = "ask_messages"

    conversation_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("ask_conversations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source_chunk_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("material_chunks.id", ondelete="SET NULL"),
        nullable=True,
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    language: Mapped[str] = mapped_column(String(10), nullable=False, default="en")
    citations: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_grounded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    conversation: Mapped["AskConversation"] = relationship(
        "AskConversation",
        back_populates="messages",
    )
    source_chunk: Mapped["MaterialChunk | None"] = relationship(
        "MaterialChunk",
        back_populates="ask_messages",
    )
