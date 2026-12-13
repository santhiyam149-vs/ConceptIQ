"""API routes for adaptive practice question generation and answer evaluation."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.base import ensure_utc
from app.models.user import User
from app.schemas.material import AllowedLanguage
from app.schemas.practice import (
    PracticeEvaluateRequest,
    PracticeEvaluateResponse,
    PracticeQuestionRequest,
    PracticeQuestionResponse,
)
from app.schemas.quiz import (
    QuizAttemptResultResponse,
    QuizMaterialSummaryResponse,
    QuizQuestionPublicResponse,
    QuizQuestionReviewResponse,
    QuizSetCreateRequest,
    QuizSetResponse,
    QuizSubmitRequest,
    QuizWeakTopicResponse,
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
from app.services.quiz_mode import (
    MAX_QUIZ_SETS_PER_MATERIAL,
    QUIZ_MASTERY_THRESHOLD,
    QuizAttemptView,
    QuizModeError,
    QuizSetView,
    generate_quiz_set,
    get_quiz_material_summary,
    get_quiz_set_detail,
    submit_quiz_set,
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


def _serialize_quiz_set(view: QuizSetView) -> QuizSetResponse:
    """Serialize an unsubmitted QuizSet without exposing correct_option_index or explanation."""
    qs = view.quiz_set
    questions = sorted(qs.questions, key=lambda q: q.question_index)
    return QuizSetResponse(
        id=qs.id,
        material_id=qs.material_id,
        material_title=view.material_title,
        topic_id=qs.topic_id,
        topic_name=view.topic_name,
        set_number=qs.set_number,
        max_sets=MAX_QUIZ_SETS_PER_MATERIAL,
        sets_remaining=view.sets_remaining,
        language=qs.language,  # type: ignore[arg-type]
        status=qs.status,  # type: ignore[arg-type]
        question_count=qs.question_count,
        focus_topic_names=view.focus_topic_names,
        questions=[
            QuizQuestionPublicResponse(
                id=q.id,
                question_index=q.question_index,
                topic_id=q.topic_id,
                topic_name=view.topic_names_by_id.get(q.topic_id or "") if q.topic_id else None,
                question_text=q.question_text,
                options=list(q.options or []),
                source_reference=q.source_reference,
                page_number=q.page_number,
            )
            for q in questions
        ],
        created_at=ensure_utc(qs.created_at),  # type: ignore[arg-type]
    )


def _serialize_quiz_attempt(view: QuizAttemptView, *, language: str) -> QuizAttemptResultResponse:
    """Serialize a graded QuizAttempt including full review, explanations, and weak topics."""
    att = view.attempt
    qs = view.quiz_set
    questions = sorted(qs.questions, key=lambda q: q.question_index)
    answer_by_qid = {
        str(row.get("question_id")): row
        for row in (att.answers or [])
        if isinstance(row, dict)
    }
    weak_list = [
        QuizWeakTopicResponse(
            topic_id=str(item["topic_id"]) if item.get("topic_id") else None,
            topic_name=view.topic_names_by_id.get(
                str(item.get("topic_id") or ""),
                str(item.get("topic_name") or "Topic"),
            ),
            incorrect_count=int(item.get("incorrect_count") or 0),
            total_count=int(item.get("total_count") or 0),
            accuracy_percentage=float(item.get("accuracy_percentage") or 0.0),
        )
        for item in (att.weak_topics or [])
        if isinstance(item, dict)
    ]

    return QuizAttemptResultResponse(
        id=att.id,
        quiz_set_id=qs.id,
        material_id=att.material_id,
        material_title=view.material_title,
        topic_id=att.topic_id,
        topic_name=view.topic_name,
        set_number=qs.set_number,
        max_sets=MAX_QUIZ_SETS_PER_MATERIAL,
        sets_remaining=view.sets_remaining,
        language=language,  # type: ignore[arg-type]
        correct_count=att.correct_count,
        total_questions=att.total_questions,
        score_percentage=float(att.score_percentage),
        mastery_threshold=QUIZ_MASTERY_THRESHOLD,
        achieved_mastery_target=bool(att.achieved_mastery_target),
        recommendation_code=att.recommendation_code,
        recommendation_message=view.recommendation_message,
        weak_topics=weak_list,
        questions=[
            QuizQuestionReviewResponse(
                id=q.id,
                question_index=q.question_index,
                topic_id=q.topic_id,
                topic_name=view.topic_names_by_id.get(q.topic_id or "") if q.topic_id else None,
                question_text=q.question_text,
                options=list(q.options or []),
                selected_option_index=int((answer_by_qid.get(q.id) or {}).get("selected_option_index", 0)),
                correct_option_index=int(q.correct_option_index),
                is_correct=bool((answer_by_qid.get(q.id) or {}).get("is_correct", False)),
                explanation=q.explanation,
                source_reference=q.source_reference,
                page_number=q.page_number,
            )
            for q in questions
        ],
        created_at=ensure_utc(att.created_at),  # type: ignore[arg-type]
    )


@router.get(
    "/quiz/summary",
    response_model=QuizMaterialSummaryResponse,
    summary="Get Quiz Mode set progress and attempt scores for an owned material",
)
def read_quiz_material_summary(
    material_id: str = Query(..., min_length=1, max_length=36),
    language: AllowedLanguage = Query(default="en"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QuizMaterialSummaryResponse:
    """Return bounded set usage, past quiz attempt scores, and weak-topic recommendation."""
    try:
        summary = get_quiz_material_summary(
            db,
            user_id=current_user.id,
            material_id=material_id.strip(),
            language=language,
        )
    except QuizModeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return QuizMaterialSummaryResponse(**summary)


@router.post(
    "/quiz/sets",
    response_model=QuizSetResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate a new 10-MCQ quiz set for an owned material (max 5 sets)",
)
def create_quiz_set(
    payload: QuizSetCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QuizSetResponse:
    """Generate 10 grounded non-repeating MCQs without returning correct answers."""
    try:
        view = generate_quiz_set(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            topic_id=payload.topic_id,
            language=payload.language,
            focus_weak_topics=payload.focus_weak_topics,
        )
    except (QuizModeError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return _serialize_quiz_set(view)


@router.get(
    "/quiz/sets/{quiz_set_id}",
    response_model=QuizSetResponse,
    summary="Resume an in-progress Quiz Mode set without leaking correct answers",
)
def read_quiz_set(
    quiz_set_id: str,
    language: AllowedLanguage = Query(default="en"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QuizSetResponse:
    """Fetch an unsubmitted owned quiz set for answering."""
    try:
        set_view, attempt_view = get_quiz_set_detail(
            db,
            user_id=current_user.id,
            quiz_set_id=quiz_set_id,
            language=language,
        )
    except QuizModeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if attempt_view is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This quiz set is already completed. Fetch its result instead.",
        )
    return _serialize_quiz_set(set_view)


@router.post(
    "/quiz/sets/{quiz_set_id}/submit",
    response_model=QuizAttemptResultResponse,
    status_code=status.HTTP_200_OK,
    summary="Submit all 10 MCQ answers and receive score, explanations, and weak topics",
)
def submit_quiz_answers(
    quiz_set_id: str,
    payload: QuizSubmitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QuizAttemptResultResponse:
    """Grade all 10 submitted MCQ answers server-side and persist the quiz attempt."""
    try:
        attempt_view = submit_quiz_set(
            db,
            user_id=current_user.id,
            quiz_set_id=quiz_set_id,
            answers=[
                {
                    "question_id": a.question_id,
                    "selected_option_index": a.selected_option_index,
                }
                for a in payload.answers
            ],
            language=payload.language,
        )
    except QuizModeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return _serialize_quiz_attempt(attempt_view, language=payload.language)


@router.get(
    "/quiz/sets/{quiz_set_id}/result",
    response_model=QuizAttemptResultResponse,
    summary="Retrieve graded results for a completed Quiz Mode set",
)
def read_quiz_result(
    quiz_set_id: str,
    language: AllowedLanguage = Query(default="en"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QuizAttemptResultResponse:
    """Return scored review and weak-topic feedback only after submission."""
    try:
        _set_view, attempt_view = get_quiz_set_detail(
            db,
            user_id=current_user.id,
            quiz_set_id=quiz_set_id,
            language=language,
        )
    except QuizModeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if attempt_view is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Quiz results are only available after submitting your answers.",
        )
    return _serialize_quiz_attempt(attempt_view, language=language)
