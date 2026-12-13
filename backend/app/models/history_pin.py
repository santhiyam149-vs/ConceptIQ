"""User-scoped pinned learning history entries SQLAlchemy model."""

from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import CreatedAtMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.user import User


class HistoryPin(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Stores an authenticated user's pinned history item across Ask, Practice, Revision, and Uploads."""

    __tablename__ = "history_pins"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "activity_type",
            "item_id",
            name="uq_history_pins_user_type_item",
        ),
    )

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    activity_type: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    item_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)

    user: Mapped["User"] = relationship("User", back_populates="history_pins")
