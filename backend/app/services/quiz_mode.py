"""Quiz Mode service: bounded 10-MCQ generation, anti-repetition, grading, and weak-topic tracking."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import random
import threading
from typing import Iterable

from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models.base import ensure_utc
from app.models.material import MaterialChunk, StudyMaterial
from app.models.quiz import QuizAttempt, QuizQuestion, QuizSet
from app.models.topic import Topic
from app.services.gemini_client import generate_structured_json
from app.services.material_extraction import normalize_stored_chunk_text
from app.services.question_generation import is_duplicate_question
from app.services.retrieval import _scope_chunks_to_topic
from app.services.topic_extraction import (
    MIN_MATERIAL_CHARS,
    MIN_MATERIAL_WORDS,
    derive_page_bounds,
    validate_evidence_chunk_ids,
)

QUIZ_QUESTIONS_PER_SET = 10
MAX_QUIZ_SETS_PER_MATERIAL = 5
QUIZ_MASTERY_THRESHOLD = 70.0
MAX_QUIZ_CONTEXT_CHARS = 42_000
MAX_GENERATION_ROUNDS = 3

_SYS_RNG = random.SystemRandom()
_QUIZ_LOCKS_GUARD = threading.Lock()
_QUIZ_USER_MATERIAL_LOCKS: dict[tuple[str, str], threading.Lock] = {}


def _get_quiz_lock(user_id: str, material_id: str) -> threading.Lock:
    """Return a stable per-(user_id, material_id) lock for concurrent quiz creation."""
    key = (user_id, material_id)
    with _QUIZ_LOCKS_GUARD:
        lock = _QUIZ_USER_MATERIAL_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _QUIZ_USER_MATERIAL_LOCKS[key] = lock
        return lock


class QuizModeError(Exception):
    """Raised when Quiz Mode validation, limits, or grounding rules fail."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class _GeneratedMcqCandidate(BaseModel):
    question_text: str
    options: list[str] = Field(default_factory=list)
    correct_option_index: int = Field(default=0, ge=0, le=3)
    explanation: str = ""
    evidence_chunk_ids: list[str] = Field(default_factory=list)


class _GeneratedQuizBatchPayload(BaseModel):
    questions: list[_GeneratedMcqCandidate] = Field(default_factory=list)


@dataclass(frozen=True)
class QuizSetView:
    """Internal container combining a QuizSet with localized topic/material metadata."""

    quiz_set: QuizSet
    material_title: str
    topic_name: str | None
    sets_used: int
    sets_remaining: int
    focus_topic_names: list[str]
    topic_names_by_id: dict[str, str]


@dataclass(frozen=True)
class QuizAttemptView:
    """Internal container combining a graded QuizAttempt with localized display details."""

    attempt: QuizAttempt
    quiz_set: QuizSet
    material_title: str
    topic_name: str | None
    sets_used: int
    sets_remaining: int
    recommendation_message: str
    topic_names_by_id: dict[str, str]


def _normalize_lang(language: str | None) -> str:
    return "hi" if (language or "en").strip().lower() == "hi" else "en"


def _localize_recommendation_message(
    *,
    recommendation_code: str,
    score_percentage: float,
    sets_remaining: int,
    next_set_number: int,
    weak_topics: list[dict[str, object]],
    language: str,
) -> str:
    """Build a localized recommendation message from genuine attempt performance."""
    lang = _normalize_lang(language)
    weak_names = [
        str(item.get("topic_name") or "").strip()
        for item in weak_topics
        if str(item.get("topic_name") or "").strip()
    ]
    weak_str = ", ".join(weak_names[:3])

    if recommendation_code == "target_achieved":
        if lang == "hi":
            base = (
                f"बधाई हो! आपने {round(score_percentage)}% स्कोर के साथ "
                f"{int(QUIZ_MASTERY_THRESHOLD)}% प्रारंभिक दक्षता लक्ष्य प्राप्त कर लिया है।"
            )
            if sets_remaining > 0:
                return f"{base} आप चाहें तो यहीं रुक सकते हैं या आगे और अभ्यास जारी रख सकते हैं।"
            return base
        base = (
            f"Great work! You achieved {round(score_percentage)}%, meeting the "
            f"{int(QUIZ_MASTERY_THRESHOLD)}% initial mastery target."
        )
        if sets_remaining > 0:
            return f"{base} You can stop here or optionally continue practicing."
        return base

    if recommendation_code == "retry_weak_topics":
        if lang == "hi":
            if weak_str:
                return (
                    f"सटीकता {round(score_percentage)}% है ({int(QUIZ_MASTERY_THRESHOLD)}% से कम)। "
                    f"सेट {next_set_number} में कमज़ोर विषयों ({weak_str}) पर विशेष ध्यान देने की सलाह दी जाती है।"
                )
            return (
                f"सटीकता {round(score_percentage)}% है ({int(QUIZ_MASTERY_THRESHOLD)}% से कम)। "
                f"बेहतर समझ के लिए अगला क्विज़ सेट {next_set_number} हल करने की सलाह दी जाती है।"
            )
        if weak_str:
            return (
                f"Accuracy is {round(score_percentage)}% (below the {int(QUIZ_MASTERY_THRESHOLD)}% mastery target). "
                f"We recommend Set {next_set_number}, focusing more on: {weak_str}."
            )
        return (
            f"Accuracy is {round(score_percentage)}% (below the {int(QUIZ_MASTERY_THRESHOLD)}% mastery target). "
            f"We recommend taking Quiz Set {next_set_number} next."
        )

    if lang == "hi":
        if weak_str:
            return (
                f"इस सामग्री के सभी {MAX_QUIZ_SETS_PER_MATERIAL} क्विज़ सेट पूरे हो चुके हैं। "
                f"कमज़ोर विषयों ({weak_str}) को प्रश्न-उत्तर या दोहराव योजनाकार से मजबूत करें।"
            )
        return (
            f"इस सामग्री के सभी {MAX_QUIZ_SETS_PER_MATERIAL} क्विज़ सेट पूरे हो चुके हैं। "
            "गहरी समझ के लिए प्रश्न-उत्तर अभ्यास या नोट्स से पूछें का उपयोग करें।"
        )
    if weak_str:
        return (
            f"All {MAX_QUIZ_SETS_PER_MATERIAL} quiz sets for this material are complete. "
            f"Reinforce weak topics ({weak_str}) using Question–Answer mode or Revision Planner."
        )
    return (
        f"All {MAX_QUIZ_SETS_PER_MATERIAL} quiz sets for this material are complete. "
        "Continue strengthening understanding with Question–Answer practice or Ask Your Notes."
    )


def _rotate_chunks_for_set(
    chunks: list[MaterialChunk],
    *,
    set_number: int,
) -> list[MaterialChunk]:
    """Spread chunk order across sets so multi-set quizzes sample different material sections."""
    if len(chunks) <= 1 or set_number <= 1:
        return list(chunks)
    shift = ((set_number - 1) * max(1, len(chunks) // MAX_QUIZ_SETS_PER_MATERIAL)) % len(chunks)
    return chunks[shift:] + chunks[:shift]


def _select_quiz_chunks_and_focus(
    *,
    all_chunks: list[MaterialChunk],
    material_topics: list[Topic],
    target_topic: Topic | None,
    latest_attempt: QuizAttempt | None,
    focus_weak_topics: bool,
    set_number: int,
    language: str,
) -> tuple[list[MaterialChunk], list[Topic], dict[str, list[Topic]]]:
    """Select grounded chunks for quiz generation and build chunk->topic ownership mapping."""
    chunk_to_topics: dict[str, list[Topic]] = defaultdict(list)
    for tp in material_topics:
        scoped = _scope_chunks_to_topic(all_chunks, tp)
        for ch in scoped:
            chunk_to_topics[ch.id].append(tp)

    if target_topic is not None:
        scoped_chunks = _scope_chunks_to_topic(all_chunks, target_topic)
        rotated = _rotate_chunks_for_set(scoped_chunks, set_number=set_number)
        return rotated, [target_topic], chunk_to_topics

    topics_by_id = {tp.id: tp for tp in material_topics}
    focus_topics: list[Topic] = []
    if (
        focus_weak_topics
        and latest_attempt is not None
        and float(latest_attempt.score_percentage) < QUIZ_MASTERY_THRESHOLD
        and isinstance(latest_attempt.weak_topics, list)
    ):
        for entry in latest_attempt.weak_topics:
            if not isinstance(entry, dict):
                continue
            tid = str(entry.get("topic_id") or "").strip()
            if tid and tid in topics_by_id and topics_by_id[tid] not in focus_topics:
                focus_topics.append(topics_by_id[tid])

    if not focus_topics:
        rotated_all = _rotate_chunks_for_set(all_chunks, set_number=set_number)
        return rotated_all, [], chunk_to_topics

    weak_chunks: list[MaterialChunk] = []
    seen_ids: set[str] = set()
    for tp in focus_topics:
        for ch in _scope_chunks_to_topic(all_chunks, tp):
            if ch.id not in seen_ids:
                seen_ids.add(ch.id)
                weak_chunks.append(ch)

    rotated_weak = _rotate_chunks_for_set(weak_chunks, set_number=set_number)
    other_chunks = [ch for ch in _rotate_chunks_for_set(all_chunks, set_number=set_number) if ch.id not in seen_ids]
    # Keep ~70% weak-topic emphasis while retaining general coverage if needed for 10 unique MCQs
    return rotated_weak + other_chunks, focus_topics, chunk_to_topics


def _build_quiz_context(
    material: StudyMaterial,
    ordered_chunks: list[MaterialChunk],
    *,
    chunk_to_topics: dict[str, list[Topic]],
    language: str,
) -> tuple[str, dict[str, MaterialChunk]]:
    """Build bounded source context annotated with CHUNK_ID, PAGE, and TOPIC hints."""
    parts: list[str] = []
    included_chunks: dict[str, MaterialChunk] = {}
    total_chars = 0
    is_pdf = material.source_type == "pdf" and material.page_count is not None

    for ch in ordered_chunks:
        text = normalize_stored_chunk_text(ch.content or "", material=material)
        if not text:
            continue
        topic_list = chunk_to_topics.get(ch.id) or []
        topic_hint = topic_list[0].localized_name(language) if topic_list else ""
        meta_parts = [f"CHUNK_ID: {ch.id}"]
        if is_pdf and ch.page_number is not None:
            meta_parts.append(f"PAGE: {ch.page_number}")
        if topic_hint:
            meta_parts.append(f"TOPIC: {topic_hint}")
        block = f"[{' | '.join(meta_parts)}]\n{text}"
        if parts and total_chars + len(block) + 2 > MAX_QUIZ_CONTEXT_CHARS:
            continue
        parts.append(block)
        included_chunks[ch.id] = ch
        total_chars += len(block) + 2
        if total_chars >= MAX_QUIZ_CONTEXT_CHARS:
            break

    return "\n\n".join(parts), included_chunks


def _clean_distinct_options(raw_options: Iterable[str], correct_index: int) -> tuple[list[str], int] | None:
    """Validate 4 distinct non-empty options and shuffle order so answers vary across A-D."""
    cleaned = [str(opt or "").strip() for opt in raw_options]
    if len(cleaned) != 4 or any(len(opt) < 1 for opt in cleaned):
        return None
    if len({opt.casefold() for opt in cleaned}) != 4:
        return None
    if not (0 <= correct_index < 4):
        return None

    tagged = [(opt, idx == correct_index) for idx, opt in enumerate(cleaned)]
    _SYS_RNG.shuffle(tagged)
    shuffled_options = [pair[0] for pair in tagged]
    new_correct_idx = next(idx for idx, pair in enumerate(tagged) if pair[1])
    return shuffled_options, new_correct_idx


def _resolve_question_topic(
    *,
    verified_chunks: list[MaterialChunk],
    target_topic: Topic | None,
    chunk_to_topics: dict[str, list[Topic]],
    material_topics: list[Topic],
) -> Topic | None:
    """Determine the Topic ID grounded to verified chunks for accurate weak-topic analytics."""
    if target_topic is not None:
        return target_topic

    topic_votes: dict[str, int] = defaultdict(int)
    topic_by_id = {tp.id: tp for tp in material_topics}
    for ch in verified_chunks:
        for tp in chunk_to_topics.get(ch.id) or []:
            topic_votes[tp.id] += 1
    if topic_votes:
        best_id = max(topic_votes.items(), key=lambda item: (item[1], -topic_by_id[item[0]].order_index))[0]
        return topic_by_id.get(best_id)

    pages = {ch.page_number for ch in verified_chunks if ch.page_number is not None}
    if pages:
        for tp in material_topics:
            if (
                tp.source_page_start is not None
                and tp.source_page_end is not None
                and any(tp.source_page_start <= p <= tp.source_page_end for p in pages)
            ):
                return tp
    return None


def generate_quiz_set(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None = None,
    language: str = "en",
    focus_weak_topics: bool = True,
) -> QuizSetView:
    """Generate and atomically persist one grounded 10-MCQ quiz set (max 5 sets per material)."""
    lang = _normalize_lang(language)
    lock = _get_quiz_lock(user_id, material_id)

    with lock:
        material = db.scalar(
            select(StudyMaterial)
            .options(selectinload(StudyMaterial.chunks))
            .where(StudyMaterial.id == material_id, StudyMaterial.user_id == user_id)
        )
        if material is None:
            raise QuizModeError(404, "Study material not found.")

        all_chunks = sorted(material.chunks, key=lambda c: c.chunk_index)
        full_text = (material.raw_text or "").strip() or "\n\n".join(c.content for c in all_chunks).strip()
        if not all_chunks or len(full_text) < MIN_MATERIAL_CHARS or len(full_text.split()) < MIN_MATERIAL_WORDS:
            raise QuizModeError(
                422,
                "This material does not have enough extractable content to generate a quiz.",
            )

        material_topics = list(
            db.scalars(
                select(Topic)
                .options(selectinload(Topic.subtopics))
                .where(Topic.material_id == material_id, Topic.user_id == user_id)
                .order_by(Topic.order_index.asc(), Topic.created_at.asc())
            ).all()
        )
        topic_names_by_id = {tp.id: tp.localized_name(lang) for tp in material_topics}

        target_topic: Topic | None = None
        if topic_id:
            target_topic = next((tp for tp in material_topics if tp.id == topic_id), None)
            if target_topic is None:
                raise QuizModeError(404, "Selected topic was not found for this study material.")
            scoped = _scope_chunks_to_topic(all_chunks, target_topic)
            scoped_text = "\n\n".join(c.content.strip() for c in scoped if c.content.strip())
            if not scoped or len(scoped_text) < 40 or len(scoped_text.split()) < 8:
                raise QuizModeError(422, "Insufficient supporting source evidence for the selected topic.")

        existing_sets = list(
            db.scalars(
                select(QuizSet)
                .where(QuizSet.user_id == user_id, QuizSet.material_id == material_id)
                .order_by(QuizSet.set_number.asc())
            ).all()
        )
        if len(existing_sets) >= MAX_QUIZ_SETS_PER_MATERIAL:
            raise QuizModeError(
                409,
                f"Maximum of {MAX_QUIZ_SETS_PER_MATERIAL} quiz sets reached for this study material.",
            )

        next_set_number = (max((s.set_number for s in existing_sets), default=0)) + 1

        latest_attempt = db.scalar(
            select(QuizAttempt)
            .where(QuizAttempt.user_id == user_id, QuizAttempt.material_id == material_id)
            .order_by(QuizAttempt.created_at.desc())
        )

        ordered_chunks, focus_topics, chunk_to_topics = _select_quiz_chunks_and_focus(
            all_chunks=all_chunks,
            material_topics=material_topics,
            target_topic=target_topic,
            latest_attempt=latest_attempt,
            focus_weak_topics=focus_weak_topics,
            set_number=next_set_number,
            language=lang,
        )
        context_str, allowed_chunks_by_id = _build_quiz_context(
            material,
            ordered_chunks,
            chunk_to_topics=chunk_to_topics,
            language=lang,
        )
        if not allowed_chunks_by_id:
            raise QuizModeError(422, "Insufficient supporting source evidence for quiz generation.")

        existing_quiz_texts = list(
            db.scalars(
                select(QuizQuestion.question_text)
                .where(
                    QuizQuestion.user_id == user_id,
                    QuizQuestion.material_id == material_id,
                )
                .order_by(QuizQuestion.created_at.desc())
            ).all()
        )

        is_pdf = material.source_type == "pdf" and material.page_count is not None
        lang_label = "Hindi (Devanagari script)" if lang == "hi" else "English"
        focus_names = [tp.localized_name(lang) for tp in focus_topics]

        accepted_questions: list[dict[str, object]] = []
        seen_stems = list(existing_quiz_texts)

        system_instruction = (
            "You are an expert ConceptIQ assessment author crafting conceptual multiple-choice questions (MCQs). "
            "Generate original MCQs grounded STRICTLY in the provided study material chunks. "
            "Every MCQ MUST have 4 distinct, plausible answer options, exactly ONE correct answer index (0 to 3), "
            "a clear explanation grounded in the material, and one or more exact CHUNK_ID strings from the context in `evidence_chunk_ids`. "
            "Never fabricate facts, outside knowledge, or CHUNK_ID strings."
        )

        for round_idx in range(MAX_GENERATION_ROUNDS):
            needed = QUIZ_QUESTIONS_PER_SET - len(accepted_questions)
            if needed <= 0:
                break
            ask_count = min(14, max(needed, needed + 3))
            avoid_preview = "\n".join(f"- {q}" for q in seen_stems[-35:]) if seen_stems else "None yet."
            focus_line = (
                f"Focus strongly on these priority topics: {', '.join(focus_names)}\n"
                if focus_names
                else "Cover diverse concepts across the provided material chunks.\n"
            )
            prompt = (
                f"Material Title: {material.title}\n"
                f"Quiz Set: {next_set_number} of {MAX_QUIZ_SETS_PER_MATERIAL}\n"
                f"{focus_line}"
                f"Output Language: {lang_label} (code: {lang})\n\n"
                "Instructions:\n"
                f"1. Generate exactly {ask_count} distinct conceptual MCQs written strictly in {lang_label}.\n"
                "2. Each MCQ must include:\n"
                "   - `question_text`: clear conceptual question testing understanding.\n"
                "   - `options`: array of exactly 4 distinct answer choices (one clearly correct, three plausible distractors).\n"
                "   - `correct_option_index`: integer 0, 1, 2, or 3 indexing the single correct option.\n"
                "   - `explanation`: concise 1-2 sentence explanation citing why the correct answer is right.\n"
                "   - `evidence_chunk_ids`: exact verbatim CHUNK_ID strings from the chunks below.\n"
                "3. NEVER repeat or paraphrase any question in the Previously Asked list.\n\n"
                f"Previously Asked Questions (DO NOT repeat):\n{avoid_preview}\n\n"
                f"Study Material Chunks:\n{context_str}"
            )
            payload = generate_structured_json(
                system_instruction=system_instruction,
                prompt=prompt,
                response_schema=_GeneratedQuizBatchPayload,
                temperature=0.35 if round_idx == 0 else 0.65,
            )

            for cand in payload.questions:
                if len(accepted_questions) >= QUIZ_QUESTIONS_PER_SET:
                    break
                clean_q = cand.question_text.strip()
                clean_exp = cand.explanation.strip()
                if len(clean_q) < 12 or len(clean_exp) < 10:
                    continue
                if is_duplicate_question(clean_q, seen_stems):
                    continue
                shuffled = _clean_distinct_options(cand.options, cand.correct_option_index)
                if shuffled is None:
                    continue
                verified_chunks, _ = validate_evidence_chunk_ids(
                    cand.evidence_chunk_ids,
                    allowed_chunks_by_id,
                )
                if not verified_chunks:
                    continue

                options, correct_idx = shuffled
                resolved_topic = _resolve_question_topic(
                    verified_chunks=verified_chunks,
                    target_topic=target_topic,
                    chunk_to_topics=chunk_to_topics,
                    material_topics=material_topics,
                )
                p_start, p_end = derive_page_bounds(verified_chunks, is_pdf=is_pdf)
                page_number = p_start if is_pdf else None
                if page_number is not None:
                    source_ref = (
                        f"{material.title} (Pages {page_number}–{p_end})"
                        if p_end is not None and p_end != page_number
                        else f"{material.title} (Page {page_number})"
                    )
                else:
                    source_ref = material.title

                seen_stems.append(clean_q)
                accepted_questions.append(
                    {
                        "topic_id": resolved_topic.id if resolved_topic is not None else None,
                        "question_text": clean_q,
                        "options": options,
                        "correct_option_index": correct_idx,
                        "explanation": clean_exp,
                        "evidence_chunk_ids": [c.id for c in verified_chunks],
                        "source_reference": source_ref[:255],
                        "page_number": page_number,
                    }
                )

        if len(accepted_questions) < QUIZ_QUESTIONS_PER_SET:
            raise QuizModeError(
                422,
                "Could not generate 10 unique source-grounded quiz questions from the selected material.",
            )

        quiz_set = QuizSet(
            user_id=user_id,
            material_id=material.id,
            topic_id=target_topic.id if target_topic is not None else None,
            set_number=next_set_number,
            language=lang,
            status="in_progress",
            focus_topic_ids=[tp.id for tp in focus_topics] or None,
            question_count=QUIZ_QUESTIONS_PER_SET,
        )
        db.add(quiz_set)
        db.flush()

        for q_idx, item in enumerate(accepted_questions):
            db.add(
                QuizQuestion(
                    quiz_set_id=quiz_set.id,
                    user_id=user_id,
                    material_id=material.id,
                    topic_id=item["topic_id"],  # type: ignore[arg-type]
                    question_index=q_idx,
                    question_text=str(item["question_text"]),
                    options=list(item["options"]),  # type: ignore[arg-type]
                    correct_option_index=int(item["correct_option_index"]),  # type: ignore[arg-type]
                    explanation=str(item["explanation"]),
                    evidence_chunk_ids=list(item["evidence_chunk_ids"]),  # type: ignore[arg-type]
                    source_reference=str(item["source_reference"]),
                    page_number=item["page_number"],  # type: ignore[arg-type]
                )
            )

        db.commit()
        loaded = db.scalar(
            select(QuizSet)
            .options(selectinload(QuizSet.questions))
            .where(QuizSet.id == quiz_set.id)
        )
        assert loaded is not None
        sets_used = next_set_number
        return QuizSetView(
            quiz_set=loaded,
            material_title=material.title,
            topic_name=target_topic.localized_name(lang) if target_topic is not None else None,
            sets_used=sets_used,
            sets_remaining=max(0, MAX_QUIZ_SETS_PER_MATERIAL - sets_used),
            focus_topic_names=focus_names,
            topic_names_by_id=topic_names_by_id,
        )


def get_quiz_set_detail(
    db: Session,
    *,
    user_id: str,
    quiz_set_id: str,
    language: str = "en",
) -> tuple[QuizSetView, QuizAttemptView | None]:
    """Retrieve an owned quiz set (public pre-submit view OR graded result if completed)."""
    lang = _normalize_lang(language)
    quiz_set = db.scalar(
        select(QuizSet)
        .options(
            selectinload(QuizSet.questions),
            selectinload(QuizSet.attempt),
            selectinload(QuizSet.material),
            selectinload(QuizSet.topic),
        )
        .where(QuizSet.id == quiz_set_id, QuizSet.user_id == user_id)
    )
    if quiz_set is None:
        raise QuizModeError(404, "Quiz set not found.")

    material_topics = list(
        db.scalars(
            select(Topic)
            .where(Topic.material_id == quiz_set.material_id, Topic.user_id == user_id)
        ).all()
    )
    topic_names_by_id = {tp.id: tp.localized_name(lang) for tp in material_topics}
    sets_used = int(
        db.scalar(
            select(func.count(QuizSet.id)).where(
                QuizSet.user_id == user_id,
                QuizSet.material_id == quiz_set.material_id,
            )
        )
        or 0
    )
    sets_remaining = max(0, MAX_QUIZ_SETS_PER_MATERIAL - sets_used)
    mat_title = quiz_set.material.title if quiz_set.material is not None else "Study Material"
    top_name = quiz_set.topic.localized_name(lang) if quiz_set.topic is not None else None
    focus_names = [
        topic_names_by_id[tid]
        for tid in (quiz_set.focus_topic_ids or [])
        if tid in topic_names_by_id
    ]

    set_view = QuizSetView(
        quiz_set=quiz_set,
        material_title=mat_title,
        topic_name=top_name,
        sets_used=sets_used,
        sets_remaining=sets_remaining,
        focus_topic_names=focus_names,
        topic_names_by_id=topic_names_by_id,
    )

    if quiz_set.attempt is None:
        return set_view, None

    weak_topics = _localize_weak_topics(
        list(quiz_set.attempt.weak_topics or []),
        topic_names_by_id=topic_names_by_id,
    )
    rec_msg = _localize_recommendation_message(
        recommendation_code=quiz_set.attempt.recommendation_code,
        score_percentage=float(quiz_set.attempt.score_percentage),
        sets_remaining=sets_remaining,
        next_set_number=min(MAX_QUIZ_SETS_PER_MATERIAL, sets_used + 1),
        weak_topics=weak_topics,
        language=lang,
    )
    attempt_view = QuizAttemptView(
        attempt=quiz_set.attempt,
        quiz_set=quiz_set,
        material_title=mat_title,
        topic_name=top_name,
        sets_used=sets_used,
        sets_remaining=sets_remaining,
        recommendation_message=rec_msg,
        topic_names_by_id=topic_names_by_id,
    )
    return set_view, attempt_view


def _localize_weak_topics(
    weak_topics: list[dict[str, object]],
    *,
    topic_names_by_id: dict[str, str],
) -> list[dict[str, object]]:
    localized: list[dict[str, object]] = []
    for item in weak_topics:
        tid = item.get("topic_id")
        clean_tid = str(tid) if tid else None
        fallback_name = str(item.get("topic_name") or "General Concept")
        localized.append(
            {
                "topic_id": clean_tid,
                "topic_name": topic_names_by_id.get(clean_tid or "", fallback_name),
                "incorrect_count": int(item.get("incorrect_count") or 0),
                "total_count": int(item.get("total_count") or 0),
                "accuracy_percentage": float(item.get("accuracy_percentage") or 0.0),
            }
        )
    return localized


def submit_quiz_set(
    db: Session,
    *,
    user_id: str,
    quiz_set_id: str,
    answers: list[dict[str, int | str]],
    language: str = "en",
) -> QuizAttemptView:
    """Grade an owned QuizSet on the server, detect weak topics, and record QuizAttempt."""
    lang = _normalize_lang(language)
    quiz_set = db.scalar(
        select(QuizSet)
        .options(
            selectinload(QuizSet.questions),
            selectinload(QuizSet.attempt),
            selectinload(QuizSet.material),
            selectinload(QuizSet.topic),
        )
        .where(QuizSet.id == quiz_set_id, QuizSet.user_id == user_id)
    )
    if quiz_set is None:
        raise QuizModeError(404, "Quiz set not found.")
    if quiz_set.status == "completed" or quiz_set.attempt is not None:
        raise QuizModeError(409, "This quiz set has already been submitted.")

    questions = sorted(quiz_set.questions, key=lambda q: q.question_index)
    if not questions:
        raise QuizModeError(422, "This quiz set contains no questions.")

    questions_by_id = {q.id: q for q in questions}
    selected_by_qid: dict[str, int] = {}
    for ans in answers:
        qid = str(ans["question_id"])
        sel = int(ans["selected_option_index"])
        if qid not in questions_by_id:
            raise QuizModeError(422, "One or more submitted answers do not belong to this quiz set.")
        if qid in selected_by_qid:
            raise QuizModeError(422, "Duplicate answer submitted for the same question.")
        if not (0 <= sel <= 3):
            raise QuizModeError(422, "Selected answer option must be between 0 and 3.")
        selected_by_qid[qid] = sel

    if len(selected_by_qid) != len(questions):
        raise QuizModeError(
            422,
            f"Please answer all {len(questions)} questions before submitting the quiz.",
        )

    material_topics = list(
        db.scalars(
            select(Topic).where(Topic.material_id == quiz_set.material_id, Topic.user_id == user_id)
        ).all()
    )
    topic_names_by_id = {tp.id: tp.localized_name(lang) for tp in material_topics}

    graded_answers: list[dict[str, object]] = []
    topic_totals: dict[str, int] = defaultdict(int)
    topic_incorrect: dict[str, int] = defaultdict(int)
    correct_count = 0

    for q in questions:
        chosen_idx = selected_by_qid[q.id]
        is_correct = chosen_idx == int(q.correct_option_index)
        if is_correct:
            correct_count += 1
        if q.topic_id:
            topic_totals[q.topic_id] += 1
            if not is_correct:
                topic_incorrect[q.topic_id] += 1

        graded_answers.append(
            {
                "question_id": q.id,
                "selected_option_index": chosen_idx,
                "correct_option_index": int(q.correct_option_index),
                "is_correct": is_correct,
            }
        )

    total_questions = len(questions)
    score_percentage = round((correct_count / total_questions) * 100.0, 1)
    achieved_target = score_percentage >= QUIZ_MASTERY_THRESHOLD

    weak_topics: list[dict[str, object]] = []
    for tid, inc_cnt in topic_incorrect.items():
        tot_cnt = topic_totals[tid]
        acc_pct = round(((tot_cnt - inc_cnt) / tot_cnt) * 100.0, 1) if tot_cnt > 0 else 0.0
        weak_topics.append(
            {
                "topic_id": tid,
                "topic_name": topic_names_by_id.get(tid, "Topic"),
                "incorrect_count": inc_cnt,
                "total_count": tot_cnt,
                "accuracy_percentage": acc_pct,
            }
        )
    weak_topics.sort(
        key=lambda item: (-int(item["incorrect_count"]), float(item["accuracy_percentage"]))
    )

    sets_used = int(
        db.scalar(
            select(func.count(QuizSet.id)).where(
                QuizSet.user_id == user_id,
                QuizSet.material_id == quiz_set.material_id,
            )
        )
        or 0
    )
    sets_remaining = max(0, MAX_QUIZ_SETS_PER_MATERIAL - sets_used)

    if achieved_target:
        recommendation_code = "target_achieved"
    elif sets_remaining > 0:
        recommendation_code = "retry_weak_topics"
    else:
        recommendation_code = "max_sets_reached"

    attempt = QuizAttempt(
        quiz_set_id=quiz_set.id,
        user_id=user_id,
        material_id=quiz_set.material_id,
        topic_id=quiz_set.topic_id,
        language=lang,
        answers=graded_answers,
        correct_count=correct_count,
        total_questions=total_questions,
        score_percentage=score_percentage,
        mastery_threshold=QUIZ_MASTERY_THRESHOLD,
        achieved_mastery_target=achieved_target,
        weak_topics=weak_topics,
        recommendation_code=recommendation_code,
    )
    quiz_set.status = "completed"
    db.add(attempt)
    db.commit()
    db.refresh(attempt)

    rec_msg = _localize_recommendation_message(
        recommendation_code=recommendation_code,
        score_percentage=score_percentage,
        sets_remaining=sets_remaining,
        next_set_number=min(MAX_QUIZ_SETS_PER_MATERIAL, sets_used + 1),
        weak_topics=weak_topics,
        language=lang,
    )
    mat_title = quiz_set.material.title if quiz_set.material is not None else "Study Material"
    top_name = quiz_set.topic.localized_name(lang) if quiz_set.topic is not None else None

    return QuizAttemptView(
        attempt=attempt,
        quiz_set=quiz_set,
        material_title=mat_title,
        topic_name=top_name,
        sets_used=sets_used,
        sets_remaining=sets_remaining,
        recommendation_message=rec_msg,
        topic_names_by_id=topic_names_by_id,
    )


def get_quiz_material_summary(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    language: str = "en",
) -> dict[str, object]:
    """Return per-student, per-material Quiz Mode sets, scores, and weak-topic recommendation."""
    lang = _normalize_lang(language)
    material = db.scalar(
        select(StudyMaterial).where(
            StudyMaterial.id == material_id,
            StudyMaterial.user_id == user_id,
        )
    )
    if material is None:
        raise QuizModeError(404, "Study material not found.")

    material_topics = list(
        db.scalars(
            select(Topic).where(Topic.material_id == material_id, Topic.user_id == user_id)
        ).all()
    )
    topic_names_by_id = {tp.id: tp.localized_name(lang) for tp in material_topics}

    sets = list(
        db.scalars(
            select(QuizSet)
            .options(selectinload(QuizSet.attempt), selectinload(QuizSet.topic))
            .where(QuizSet.user_id == user_id, QuizSet.material_id == material_id)
            .order_by(QuizSet.set_number.asc())
        ).all()
    )
    sets_used = len(sets)
    sets_remaining = max(0, MAX_QUIZ_SETS_PER_MATERIAL - sets_used)

    completed_attempts = [s.attempt for s in sets if s.attempt is not None]
    scores = [float(a.score_percentage) for a in completed_attempts]
    best_score = round(max(scores), 1) if scores else None
    latest_attempt = completed_attempts[-1] if completed_attempts else None
    latest_score = round(float(latest_attempt.score_percentage), 1) if latest_attempt is not None else None
    achieved_target = bool(best_score is not None and best_score >= QUIZ_MASTERY_THRESHOLD)

    recommended_focus: list[dict[str, object]] = []
    recommendation_msg: str | None = None
    if latest_attempt is not None:
        localized_weak = _localize_weak_topics(
            list(latest_attempt.weak_topics or []),
            topic_names_by_id=topic_names_by_id,
        )
        if float(latest_attempt.score_percentage) < QUIZ_MASTERY_THRESHOLD:
            recommended_focus = localized_weak
        recommendation_msg = _localize_recommendation_message(
            recommendation_code=latest_attempt.recommendation_code,
            score_percentage=float(latest_attempt.score_percentage),
            sets_remaining=sets_remaining,
            next_set_number=min(MAX_QUIZ_SETS_PER_MATERIAL, sets_used + 1),
            weak_topics=localized_weak,
            language=lang,
        )

    set_items: list[dict[str, object]] = []
    for s in sets:
        att = s.attempt
        set_weak = (
            _localize_weak_topics(list(att.weak_topics or []), topic_names_by_id=topic_names_by_id)
            if att is not None
            else []
        )
        set_items.append(
            {
                "id": s.id,
                "attempt_id": att.id if att is not None else None,
                "set_number": s.set_number,
                "status": s.status,
                "topic_id": s.topic_id,
                "topic_name": topic_names_by_id.get(s.topic_id or "", s.topic.localized_name(lang) if s.topic else None)
                if s.topic_id
                else None,
                "language": s.language,
                "question_count": s.question_count,
                "correct_count": att.correct_count if att is not None else None,
                "score_percentage": round(float(att.score_percentage), 1) if att is not None else None,
                "achieved_mastery_target": bool(att.achieved_mastery_target) if att is not None else None,
                "weak_topics": set_weak,
                "created_at": ensure_utc(s.created_at),
                "completed_at": ensure_utc(att.created_at) if att is not None else None,
            }
        )

    return {
        "material_id": material.id,
        "material_title": material.title,
        "sets_used": sets_used,
        "max_sets": MAX_QUIZ_SETS_PER_MATERIAL,
        "sets_remaining": sets_remaining,
        "can_create_new_set": sets_used < MAX_QUIZ_SETS_PER_MATERIAL,
        "completed_sets_count": len(completed_attempts),
        "best_score_percentage": best_score,
        "latest_score_percentage": latest_score,
        "achieved_mastery_target": achieved_target,
        "mastery_threshold": QUIZ_MASTERY_THRESHOLD,
        "recommended_focus_topics": recommended_focus,
        "recommendation_message": recommendation_msg,
        "sets": set_items,
    }
