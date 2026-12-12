"""Pydantic schemas package."""

from app.schemas.dashboard import DashboardResponse, DashboardTopicItem
from app.schemas.health import HealthResponse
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
from app.schemas.topic import (
    SubtopicResponse,
    TopicExtractRequest,
    TopicExtractResponse,
    TopicListResponse,
    TopicResponse,
)

__all__ = [
    "DashboardResponse",
    "DashboardTopicItem",
    "HealthResponse",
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
    "SubtopicResponse",
    "TextMaterialCreate",
    "TopicExtractRequest",
    "TopicExtractResponse",
    "TopicListResponse",
    "TopicResponse",
]
