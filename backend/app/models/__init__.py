"""Export all SQLAlchemy ORM models so metadata discovery registers every table."""

from app.models.ask import AskConversation, AskMessage
from app.models.material import MaterialChunk, StudyMaterial
from app.models.practice import PracticeAttempt, PracticeQuestion
from app.models.revision import Revision
from app.models.topic import Subtopic, Topic
from app.models.user import User

__all__ = [
    "AskConversation",
    "AskMessage",
    "MaterialChunk",
    "PracticeAttempt",
    "PracticeQuestion",
    "Revision",
    "StudyMaterial",
    "Subtopic",
    "Topic",
    "User",
]
