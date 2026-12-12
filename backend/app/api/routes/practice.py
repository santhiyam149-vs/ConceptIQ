"""API route for adaptive, source-grounded practice question generation."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.base import ensure_utc
from app.schemas.practice import PracticeQuestionRequest, PracticeQuestionResponse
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
    db: Session = Depends(get_db),
) -> PracticeQuestionResponse:
    """Generate and persist one conceptual practice question with verified chunk provenance."""
    try:
        result = generate_practice_question(
            db,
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
