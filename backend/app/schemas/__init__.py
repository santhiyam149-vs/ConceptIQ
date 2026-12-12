"""Pydantic schemas package."""

from app.schemas.ask import (
    AskCitationResponse,
    AskHistoryTurn,
    AskRequest,
    AskResponse,
)
from app.schemas.dashboard import (
    DashboardResponse,
    DashboardRevisionReminder,
    DashboardTopicItem,
)
from app.schemas.health import HealthResponse
from app.schemas.history import (
    HistoryAskMessageTurn,
    HistoryItemResponse,
    HistoryListResponse,
)
from app.schemas.material import (
    MaterialChunkResponse,
    MaterialDeleteResponse,
    MaterialDetailResponse,
    MaterialListResponse,
    MaterialResponse,
    TextMaterialCreate,
)
from app.schemas.practice import (
    PracticeEvaluateRequest,
    PracticeEvaluateResponse,
    PracticeQuestionRequest,
    PracticeQuestionResponse,
)
from app.schemas.retrieval import (
    RetrievalSearchRequest,
    RetrievalSearchResponse,
    RetrievedPassageResponse,
)
from app.schemas.revision import (
    RevisionListResponse,
    RevisionRescheduleRequest,
    RevisionResponse,
)
from app.schemas.topic import (
    SubtopicResponse,
    TopicExtractRequest,
    TopicExtractResponse,
    TopicListResponse,
    TopicResponse,
)

__all__ = [
    "AskCitationResponse",
    "AskHistoryTurn",
    "AskRequest",
    "AskResponse",
    "DashboardResponse",
    "DashboardRevisionReminder",
    "DashboardTopicItem",
    "HealthResponse",
    "HistoryAskMessageTurn",
    "HistoryItemResponse",
    "HistoryListResponse",
    "MaterialChunkResponse",
    "MaterialDeleteResponse",
    "MaterialDetailResponse",
    "MaterialListResponse",
    "MaterialResponse",
    "PracticeEvaluateRequest",
    "PracticeEvaluateResponse",
    "PracticeQuestionRequest",
    "PracticeQuestionResponse",
    "RetrievalSearchRequest",
    "RetrievalSearchResponse",
    "RetrievedPassageResponse",
    "RevisionListResponse",
    "RevisionRescheduleRequest",
    "RevisionResponse",
    "SubtopicResponse",
    "TextMaterialCreate",
    "TopicExtractRequest",
    "TopicExtractResponse",
    "TopicListResponse",
    "TopicResponse",
]
