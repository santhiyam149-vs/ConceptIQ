"""Pydantic schemas package."""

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
    "HealthResponse",
    "MaterialChunkResponse",
    "MaterialDeleteResponse",
    "MaterialDetailResponse",
    "MaterialListResponse",
    "MaterialResponse",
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
