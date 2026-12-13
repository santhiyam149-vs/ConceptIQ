"""Adaptive, source-grounded practice question generation service."""

from dataclasses import dataclass
import re

from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.material import MaterialChunk, StudyMaterial
from app.models.practice import PracticeAttempt, PracticeQuestion
from app.models.topic import Topic
from app.services.gemini_client import generate_structured_json
from app.services.material_extraction import normalize_stored_chunk_text
from app.services.retrieval import _scope_chunks_to_topic, tokenize_text
from app.services.topic_extraction import (
    MAX_CONTEXT_CHARS,
    MIN_MATERIAL_CHARS,
    MIN_MATERIAL_WORDS,
    derive_page_bounds,
    validate_evidence_chunk_ids,
)

DIFFICULTY_LADDER = ("easy", "medium", "hard")

QUESTION_TYPE_GUIDANCE = {
    "concept_explanation": (
        "Ask the learner to explain a core mechanism, relationship, or reasoning behind a concept "
        "in their own words—never simple one-word recall."
    ),
    "application": (
        "Ask the learner to apply a principle, rule, or process from the material to solve or "
        "explain a concrete problem or real-world use case."
    ),
    "comparison": (
        "Ask the learner to compare, contrast, or distinguish two related concepts, stages, "
        "mechanisms, or conditions present in the material."
    ),
    "scenario_based": (
        "Present a realistic short scenario or 'what happens if...' situation grounded in the "
        "material and ask the learner to predict and justify the outcome."
    ),
}

DIFFICULTY_GUIDANCE = {
    "easy": "Focus on clear foundational understanding of one core idea directly explained in the notes.",
    "medium": "Require connecting two ideas, explaining cause-and-effect, or applying a rule from the notes.",
    "hard": "Require multi-step reasoning, nuanced distinction, or edge-case analysis grounded in the notes.",
}


class QuestionGenerationError(Exception):
    """Raised when question generation fails validation, grounding, or uniqueness checks."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class _GeneratedQuestionPayload(BaseModel):
    question_text: str
    expected_answer: str
    explanation: str
    evidence_chunk_ids: list[str] = Field(default_factory=list)


@dataclass(frozen=True)
class QuestionGenerationResult:
    """Persisted question plus derived provenance and adaptive metadata."""

    question: PracticeQuestion
    topic_name: str | None
    requested_difficulty: str
    adaptive_reason: str | None
    evidence_chunk_ids: list[str]
    page_numbers: list[int]


def _normalize_question_for_compare(text: str) -> list[str]:
    """Normalize question text into lowercase word tokens for duplicate detection."""
    cleaned = re.sub(r"[^\w\u0900-\u097F\s]", " ", text.casefold())
    return [tok for tok in cleaned.split() if tok]


def is_duplicate_question(candidate_text: str, existing_texts: list[str]) -> bool:
    """Return True if candidate matches or nearly paraphrases an existing question."""
    cand_tokens = _normalize_question_for_compare(candidate_text)
    if not cand_tokens:
        return True
    cand_joined = " ".join(cand_tokens)
    cand_content = set(tokenize_text(candidate_text, is_query=True))

    for existing in existing_texts:
        ext_tokens = _normalize_question_for_compare(existing)
        if not ext_tokens:
            continue
        if cand_joined == " ".join(ext_tokens):
            return True
        ext_content = set(tokenize_text(existing, is_query=True))
        if len(cand_content) >= 5 and len(ext_content) >= 5:
            jaccard = len(cand_content & ext_content) / len(cand_content | ext_content)
            if jaccard >= 0.82:
                return True
    return False


def _attempt_numeric_score(attempt: PracticeAttempt) -> float:
    """Convert an evaluated PracticeAttempt into a 0..100 score without inventing missing data."""
    if attempt.score is not None:
        return float(attempt.score)
    return 100.0 if attempt.is_correct else 0.0


def _step_difficulty(current: str, delta: int) -> str:
    """Move up or down the easy -> medium -> hard difficulty ladder."""
    idx = DIFFICULTY_LADDER.index(current) if current in DIFFICULTY_LADDER else 0
    next_idx = max(0, min(len(DIFFICULTY_LADDER) - 1, idx + delta))
    return DIFFICULTY_LADDER[next_idx]


def resolve_adaptive_difficulty(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None,
    requested_difficulty: str,
) -> tuple[str, str | None]:
    """Determine effective difficulty using genuine evaluated PracticeAttempt history."""
    if requested_difficulty in DIFFICULTY_LADDER:
        return requested_difficulty, None

    evaluated_filter = or_(
        PracticeAttempt.score.is_not(None),
        PracticeAttempt.is_correct.is_not(None),
    )

    attempts: list[PracticeAttempt] = []
    if topic_id:
        attempts = list(
            db.scalars(
                select(PracticeAttempt)
                .options(joinedload(PracticeAttempt.question))
                .where(
                    PracticeAttempt.user_id == user_id,
                    PracticeAttempt.material_id == material_id,
                    PracticeAttempt.topic_id == topic_id,
                    evaluated_filter,
                )
                .order_by(PracticeAttempt.created_at.desc())
                .limit(5)
            ).all()
        )

    if not attempts:
        attempts = list(
            db.scalars(
                select(PracticeAttempt)
                .options(joinedload(PracticeAttempt.question))
                .where(
                    PracticeAttempt.user_id == user_id,
                    PracticeAttempt.material_id == material_id,
                    evaluated_filter,
                )
                .order_by(PracticeAttempt.created_at.desc())
                .limit(5)
            ).all()
        )

    if not attempts:
        return "easy", "Starting at Easy difficulty for first-time practice."

    scores = [_attempt_numeric_score(attempt) for attempt in attempts]
    latest_q = attempts[0].question
    raw_latest_diff = (latest_q.difficulty if latest_q is not None else "easy").lower()
    baseline = raw_latest_diff if raw_latest_diff in DIFFICULTY_LADDER else "easy"

    if len(scores) >= 2 and all(score >= 80.0 for score in scores[:2]):
        next_diff = _step_difficulty(baseline, 1)
        return (
            next_diff,
            f"Adjusted to {next_diff.title()} after consistently strong recent performance ({round(scores[1])}%, {round(scores[0])}%).",
        )

    if len(scores) >= 2 and all(score < 50.0 for score in scores[:2]):
        next_diff = _step_difficulty(baseline, -1)
        return (
            next_diff,
            f"Adjusted to {next_diff.title()} after repeated low recent scores ({round(scores[1])}%, {round(scores[0])}%).",
        )

    return baseline, f"Continuing at {baseline.title()} based on recent practice performance."


def _select_topic_for_all_topics_mode(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    all_chunks: list[MaterialChunk],
) -> tuple[Topic | None, list[MaterialChunk]]:
    """Select the least-practiced topic in the owned material when topic_id is omitted."""
    topics = list(
        db.scalars(
            select(Topic)
            .options(selectinload(Topic.subtopics))
            .where(Topic.material_id == material_id, Topic.user_id == user_id)
            .order_by(Topic.order_index.asc(), Topic.created_at.asc())
        ).all()
    )
    if not topics:
        return None, all_chunks

    counts_rows = db.execute(
        select(PracticeQuestion.topic_id, func.count(PracticeQuestion.id))
        .where(
            PracticeQuestion.user_id == user_id,
            PracticeQuestion.material_id == material_id,
            PracticeQuestion.topic_id.is_not(None),
        )
        .group_by(PracticeQuestion.topic_id)
    ).all()
    question_counts = {row[0]: int(row[1]) for row in counts_rows}

    for topic in sorted(topics, key=lambda t: (question_counts.get(t.id, 0), t.order_index)):
        scoped = _scope_chunks_to_topic(all_chunks, topic)
        if scoped:
            return topic, scoped

    return topics[0], all_chunks


def _build_question_context(
    material: StudyMaterial,
    chunks: list[MaterialChunk],
) -> str:
    """Format candidate chunks with CHUNK_ID and PAGE provenance headers."""
    parts: list[str] = []
    total_chars = 0
    for chunk in chunks:
        text = normalize_stored_chunk_text(chunk.content or "", material=material)
        if not text:
            continue
        if material.source_type == "pdf" and chunk.page_number is not None:
            header = f"[CHUNK_ID: {chunk.id} | PAGE: {chunk.page_number}]"
        else:
            header = f"[CHUNK_ID: {chunk.id}]"
        block = f"{header}\n{text}"
        if total_chars + len(block) > MAX_CONTEXT_CHARS:
            break
        parts.append(block)
        total_chars += len(block) + 2
    return "\n\n".join(parts)


def generate_practice_question(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None = None,
    difficulty: str = "adaptive",
    question_type: str = "concept_explanation",
    language: str = "en",
) -> QuestionGenerationResult:
    """Generate, evidence-verify, and persist one grounded PracticeQuestion owned by user_id."""
    material = db.scalar(
        select(StudyMaterial)
        .options(selectinload(StudyMaterial.chunks))
        .where(StudyMaterial.id == material_id, StudyMaterial.user_id == user_id)
    )
    if material is None:
        raise QuestionGenerationError(404, "Study material not found.")

    all_chunks = sorted(material.chunks, key=lambda c: c.chunk_index)
    full_text = (material.raw_text or "").strip() or "\n\n".join(c.content for c in all_chunks).strip()
    if not all_chunks or len(full_text) < MIN_MATERIAL_CHARS or len(full_text.split()) < MIN_MATERIAL_WORDS:
        raise QuestionGenerationError(
            422,
            "This material does not have enough extractable content to generate a question.",
        )

    target_topic: Topic | None = None
    if topic_id:
        target_topic = db.scalar(
            select(Topic)
            .options(selectinload(Topic.subtopics))
            .where(
                Topic.id == topic_id,
                Topic.material_id == material_id,
                Topic.user_id == user_id,
            )
        )
        if target_topic is None:
            raise QuestionGenerationError(
                404,
                "Selected topic was not found for this study material.",
            )
        candidate_chunks = _scope_chunks_to_topic(all_chunks, target_topic)
        scoped_text = "\n\n".join(c.content.strip() for c in candidate_chunks if c.content.strip())
        if not candidate_chunks or len(scoped_text) < 40 or len(scoped_text.split()) < 8:
            raise QuestionGenerationError(
                422,
                "Insufficient supporting source evidence for the selected topic.",
            )
    else:
        target_topic, candidate_chunks = _select_topic_for_all_topics_mode(
            db,
            user_id=user_id,
            material_id=material_id,
            all_chunks=all_chunks,
        )

    resolved_difficulty, adaptive_reason = resolve_adaptive_difficulty(
        db,
        user_id=user_id,
        material_id=material_id,
        topic_id=topic_id,
        requested_difficulty=difficulty,
    )

    existing_q_stmt = select(PracticeQuestion.question_text).where(
        PracticeQuestion.user_id == user_id,
        PracticeQuestion.material_id == material_id,
    )
    if target_topic is not None and topic_id is not None:
        existing_q_stmt = existing_q_stmt.where(PracticeQuestion.topic_id == target_topic.id)
    existing_questions = list(
        db.scalars(existing_q_stmt.order_by(PracticeQuestion.created_at.desc()).limit(20)).all()
    )

    is_pdf = material.source_type == "pdf" and material.page_count is not None
    chunks_by_id = {c.id: c for c in candidate_chunks}
    context_str = _build_question_context(material, candidate_chunks)

    lang_label = "Hindi (Devanagari script)" if language == "hi" else "English"
    topic_label = target_topic.localized_name(language) if target_topic is not None else "All Material Concepts"
    subtopic_names = (
        [s.name for s in target_topic.subtopics]
        if target_topic is not None and target_topic.subtopics
        else []
    )
    avoid_block = (
        "\n".join(f"- {q}" for q in existing_questions[:12])
        if existing_questions
        else "None yet."
    )

    system_instruction = (
        "You are an expert ConceptIQ tutor crafting conceptual practice questions. "
        "Generate a single open-ended question grounded STRICTLY in the provided study material chunks. "
        "Do NOT ask trivial rote-memorization trivia; test real conceptual understanding. "
        "Every question MUST cite one or more exact CHUNK_ID strings from the provided context in `evidence_chunk_ids`. "
        "Never invent facts or CHUNK_ID values."
    )

    base_prompt = (
        f"Material Title: {material.title}\n"
        f"Target Topic: {topic_label}\n"
        f"Subtopics: {', '.join(subtopic_names) if subtopic_names else 'N/A'}\n"
        f"Question Type: {question_type} — {QUESTION_TYPE_GUIDANCE[question_type]}\n"
        f"Difficulty: {resolved_difficulty} — {DIFFICULTY_GUIDANCE[resolved_difficulty]}\n"
        f"Output Language: {lang_label} (code: {language})\n\n"
        "Requirements:\n"
        f"1. Write `question_text`, `expected_answer`, and `explanation` strictly in {lang_label}.\n"
        "2. Base the question and expected answer ONLY on facts explicitly present in the chunks below.\n"
        "3. Populate `evidence_chunk_ids` with the exact CHUNK_ID strings supporting both the question and expected answer.\n"
        "4. Do NOT repeat or slightly rephrase any previously asked question below.\n\n"
        f"Previously Asked Questions (DO NOT repeat):\n{avoid_block}\n\n"
        f"Study Material Chunks:\n{context_str}"
    )

    verified_chunks: list[MaterialChunk] = []
    generated: _GeneratedQuestionPayload | None = None
    last_failure_reason: str | None = None

    for attempt_idx, temperature in enumerate((0.25, 0.55)):
        prompt = base_prompt
        if attempt_idx > 0 and last_failure_reason:
            prompt += f"\n\nCorrection for retry: {last_failure_reason}"

        candidate = generate_structured_json(
            system_instruction=system_instruction,
            prompt=prompt,
            response_schema=_GeneratedQuestionPayload,
            temperature=temperature,
        )

        clean_q = candidate.question_text.strip()
        clean_ans = candidate.expected_answer.strip()
        if len(clean_q) < 10 or len(clean_ans) < 10:
            last_failure_reason = "Provide a complete question and grounded expected answer."
            continue

        verified, _rejected = validate_evidence_chunk_ids(
            candidate.evidence_chunk_ids,
            chunks_by_id,
        )
        if not verified:
            last_failure_reason = "Cite exact verbatim CHUNK_ID values from the provided chunks."
            continue

        if is_duplicate_question(clean_q, existing_questions):
            last_failure_reason = f"Your question was too similar to an existing question ('{clean_q}'). Ask about a different concept or angle."
            continue

        generated = candidate
        verified_chunks = verified
        break

    if generated is None or not verified_chunks:
        if last_failure_reason and "similar to an existing question" in last_failure_reason:
            raise QuestionGenerationError(
                409,
                "Could not generate a unique non-duplicate question from the selected material.",
            )
        raise QuestionGenerationError(
            422,
            "Generated question could not be verified against supporting source evidence.",
        )

    p_start, p_end = derive_page_bounds(verified_chunks, is_pdf=is_pdf)
    verified_pages = (
        sorted({c.page_number for c in verified_chunks if c.page_number is not None})
        if is_pdf
        else []
    )
    primary_page = p_start if is_pdf else None
    verified_chunk_ids = [c.id for c in verified_chunks]
    primary_chunk_id = verified_chunk_ids[0]

    if primary_page is not None:
        if p_end is not None and p_end != primary_page:
            source_ref = f"{material.title} (Pages {primary_page}–{p_end})"
        else:
            source_ref = f"{material.title} (Page {primary_page})"
    else:
        source_ref = material.title

    question_row = PracticeQuestion(
        user_id=user_id,
        material_id=material.id,
        topic_id=target_topic.id if target_topic is not None else None,
        subtopic_id=None,
        source_chunk_id=primary_chunk_id,
        evidence_chunk_ids=verified_chunk_ids,
        question_type=question_type,
        difficulty=resolved_difficulty,
        language=language,
        question_text=generated.question_text.strip(),
        options=None,
        expected_answer=generated.expected_answer.strip(),
        explanation=generated.explanation.strip() or None,
        source_reference=source_ref[:255],
        page_number=primary_page,
    )

    db.add(question_row)
    db.commit()
    db.refresh(question_row)

    return QuestionGenerationResult(
        question=question_row,
        topic_name=target_topic.localized_name(language) if target_topic is not None else None,
        requested_difficulty=difficulty,
        adaptive_reason=adaptive_reason,
        evidence_chunk_ids=verified_chunk_ids,
        page_numbers=verified_pages,
    )
