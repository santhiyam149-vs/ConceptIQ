"""Export all SQLAlchemy ORM models so metadata discovery registers every table."""

from app.models.ask import AskConversation, AskMessage
from app.models.history_pin import HistoryPin
from app.models.material import MaterialChunk, StudyMaterial
from app.models.practice import PracticeAttempt, PracticeQuestion
from app.models.quiz import QuizAttempt, QuizQuestion, QuizSet
from app.models.revision import Revision
from app.models.topic import Subtopic, Topic, TopicExtractionBatch
from app.models.user import User

__all__ = [
    "AskConversation",
    "AskMessage",
    "HistoryPin",
    "MaterialChunk",
    "PracticeAttempt",
    "PracticeQuestion",
    "QuizAttempt",
    "QuizQuestion",
    "QuizSet",
    "Revision",
    "StudyMaterial",
    "Subtopic",
    "Topic",
    "TopicExtractionBatch",
    "User",
]
