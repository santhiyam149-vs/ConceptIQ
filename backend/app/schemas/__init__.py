"""Pydantic schemas package."""

from app.schemas.ask import (
    AskCitationResponse,
    AskHistoryTurn,
    AskRequest,
    AskResponse,
)
from app.schemas.auth import (
    AuthTokenResponse,
    LoginRequest,
    LogoutResponse,
    RegisterRequest,
    RegisterResponse,
    UserResponse,
)
from app.schemas.dashboard import (
    DashboardResponse,
    DashboardRevisionReminder,
    DashboardTopicItem,
)
from app.schemas.health import HealthResponse
from app.schemas.history import (
    HistoryAskMessageTurn,
    HistoryDeleteResponse,
    HistoryItemResponse,
    HistoryListResponse,
    HistoryPinResponse,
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
from app.schemas.quiz import (
    QuizAnswerSubmission,
    QuizAttemptResultResponse,
    QuizMaterialSummaryResponse,
    QuizQuestionPublicResponse,
    QuizQuestionReviewResponse,
    QuizSetCreateRequest,
    QuizSetResponse,
    QuizSetSummaryItem,
    QuizSubmitRequest,
    QuizWeakTopicResponse,
)
from app.schemas.retrieval import (
    RetrievalSearchRequest,
    RetrievalSearchResponse,
    RetrievedPassageResponse,
)
from app.schemas.revision import (
    RevisionCreateRequest,
    RevisionDeleteResponse,
    RevisionListResponse,
    RevisionRescheduleRequest,
    RevisionResponse,
)
from app.schemas.topic import (
    SubtopicResponse,
    TopicExtractRequest,
    TopicExtractResponse,
    TopicListResponse,
    TopicMapAnalyzeRequest,
    TopicMapAnalyzeResponse,
    TopicResponse,
)

__all__ = [
    "AskCitationResponse",
    "AskHistoryTurn",
    "AskRequest",
    "AskResponse",
    "AuthTokenResponse",
    "DashboardResponse",
    "DashboardRevisionReminder",
    "DashboardTopicItem",
    "HealthResponse",
    "HistoryAskMessageTurn",
    "HistoryDeleteResponse",
    "HistoryItemResponse",
    "HistoryListResponse",
    "HistoryPinResponse",
    "LoginRequest",
    "LogoutResponse",
    "MaterialChunkResponse",
    "MaterialDeleteResponse",
    "MaterialDetailResponse",
    "MaterialListResponse",
    "MaterialResponse",
    "PracticeEvaluateRequest",
    "PracticeEvaluateResponse",
    "PracticeQuestionRequest",
    "PracticeQuestionResponse",
    "QuizAnswerSubmission",
    "QuizAttemptResultResponse",
    "QuizMaterialSummaryResponse",
    "QuizQuestionPublicResponse",
    "QuizQuestionReviewResponse",
    "QuizSetCreateRequest",
    "QuizSetResponse",
    "QuizSetSummaryItem",
    "QuizSubmitRequest",
    "QuizWeakTopicResponse",
    "RegisterRequest",
    "RegisterResponse",
    "RetrievalSearchRequest",
    "RetrievalSearchResponse",
    "RetrievedPassageResponse",
    "RevisionCreateRequest",
    "RevisionDeleteResponse",
    "RevisionListResponse",
    "RevisionRescheduleRequest",
    "RevisionResponse",
    "SubtopicResponse",
    "TextMaterialCreate",
    "TopicExtractRequest",
    "TopicExtractResponse",
    "TopicListResponse",
    "TopicMapAnalyzeRequest",
    "TopicMapAnalyzeResponse",
    "TopicResponse",
    "UserResponse",
]
