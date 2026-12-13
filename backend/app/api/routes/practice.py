"""API routes for adaptive practice question generation and answer evaluation."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.base import ensure_utc
from app.models.user import User
from app.schemas.practice import (
    PracticeEvaluateRequest,
    PracticeEvaluateResponse,
    PracticeQuestionRequest,
    PracticeQuestionResponse,
)
from app.services.answer_evaluation import (
    AnswerEvaluationError,
    evaluate_practice_answer,
)
from app.services.gemini_client import GeminiServiceError
from app.services.question_generation import (
    QuestionGenerationError,
    generate_practice_question,
)

router = APIRouter(prefix="/practice", tags=["Practice"])


@router.post(
    "/question",
    response_model=PracticeQuestionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate an adaptive practice question grounded in study material",
)
def create_practice_question(
    payload: PracticeQuestionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PracticeQuestionResponse:
    """Generate and persist one conceptual practice question for the authenticated user."""
    try:
        result = generate_practice_question(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            topic_id=payload.topic_id,
            difficulty=payload.difficulty,
            question_type=payload.question_type,
            language=payload.language,
        )
    except (QuestionGenerationError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    q = result.question
    return PracticeQuestionResponse(
        id=q.id,
        material_id=q.material_id,
        topic_id=q.topic_id,
        topic_name=result.topic_name,
        subtopic_id=q.subtopic_id,
        question_type=q.question_type,  # type: ignore[arg-type]
        difficulty=q.difficulty,  # type: ignore[arg-type]
        requested_difficulty=result.requested_difficulty,  # type: ignore[arg-type]
        adaptive_reason=result.adaptive_reason,
        language=q.language,  # type: ignore[arg-type]
        prompt=q.question_text,
        question=q.question_text,
        source_chunk_id=q.source_chunk_id,
        evidence_chunk_ids=result.evidence_chunk_ids,
        source_reference=q.source_reference,
        page_number=q.page_number,
        page_numbers=result.page_numbers,
        created_at=ensure_utc(q.created_at),  # type: ignore[arg-type]
    )


@router.post(
    "/evaluate",
    response_model=PracticeEvaluateResponse,
    status_code=status.HTTP_200_OK,
    summary="Evaluate a learner's answer and detect misconceptions",
)
def evaluate_answer(
    payload: PracticeEvaluateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PracticeEvaluateResponse:
    """Grade an owned question's answer against verified source chunks and persist PracticeAttempt."""
    try:
        result = evaluate_practice_answer(
            db,
            user_id=current_user.id,
            question_id=payload.question_id,
            material_id=payload.material_id,
            topic_id=payload.topic_id,
            answer=payload.answer,
            language=payload.language,
        )
    except (AnswerEvaluationError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    attempt = result.attempt
    return PracticeEvaluateResponse(
        id=attempt.id,
        attempt_id=attempt.id,
        question_id=attempt.question_id,
        material_id=attempt.material_id,
        topic_id=attempt.topic_id,
        score=float(attempt.score or 0.0),
        is_correct=bool(attempt.is_correct),
        correct_points=result.correct_points,
        missing_points=result.missing_points,
        misconception=result.misconception,
        improvement_feedback=attempt.feedback or "",
        supporting_quote=result.supporting_quote,
        source_reference=attempt.source_reference,
        page_number=attempt.page_number,
        evidence_chunk_ids=result.evidence_chunk_ids,
        language=attempt.language,  # type: ignore[arg-type]
        created_at=ensure_utc(attempt.created_at),  # type: ignore[arg-type]
    )
