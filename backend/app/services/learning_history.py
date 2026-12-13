"""Unified My Learning Journey aggregation over Ask, Practice, Revision, and Upload history."""

from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from app.models.ask import AskConversation
from app.models.base import ensure_utc
from app.models.history_pin import HistoryPin
from app.models.material import StudyMaterial
from app.models.practice import PracticeAttempt
from app.models.revision import Revision
from app.schemas.history import HistoryAskMessageTurn, HistoryItemResponse
from app.services.progress_tracking import get_topic_attempt_stats, recalculate_topic_progress
from app.services.revision_scheduler import (
    _format_source_pages,
    _localize_revision_reason,
    compute_effective_status,
    utc_today,
)

VALID_ITEM_TYPES = {"ask", "practice", "revision", "upload"}


class LearningHistoryError(Exception):
    """Domain error carrying HTTP status code and safe explanation."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _pair_conversation_turns(
    conv: AskConversation,
    *,
    topic_name: str | None,
) -> list[HistoryAskMessageTurn]:
    """Pair sequential user and assistant AskMessage records into displayable turns."""
    ordered = sorted(conv.messages or [], key=lambda m: (m.created_at, m.id))
    turns: list[HistoryAskMessageTurn] = []
    pending_question: str | None = None
    pending_lang: str = conv.language or "en"

    for msg in ordered:
        if msg.role == "user":
            if pending_question is not None:
                turns.append(
                    HistoryAskMessageTurn(
                        question=pending_question,
                        answer="",
                        covered=True,
                        citations=[],
                        language=pending_lang,
                        topic_id=conv.topic_id,
                        topic_name=topic_name,
                    )
                )
            pending_question = msg.content
            pending_lang = msg.language or conv.language or "en"
        elif msg.role == "assistant":
            turns.append(
                HistoryAskMessageTurn(
                    question=pending_question or (conv.title or ""),
                    answer=msg.content if msg.is_grounded else "",
                    covered=bool(msg.is_grounded),
                    message=msg.content if not msg.is_grounded else None,
                    citations=list(msg.citations or []),
                    language=msg.language or pending_lang,
                    topic_id=conv.topic_id,
                    topic_name=topic_name,
                )
            )
            pending_question = None

    if pending_question is not None:
        turns.append(
            HistoryAskMessageTurn(
                question=pending_question,
                answer="",
                covered=True,
                citations=[],
                language=pending_lang,
                topic_id=conv.topic_id,
                topic_name=topic_name,
            )
        )
    return turns


def _localized_upload_summary(material: StudyMaterial, language: str) -> str:
    """Format concise material upload metadata in the requested display language."""
    if language == "hi":
        if material.source_type == "pdf":
            pages = material.page_count or 0
            return f"PDF दस्तावेज़ • {pages} पृष्ठ • {material.chunk_count} खंड"
        return f"पेस्ट किए गए नोट्स • {material.chunk_count} खंड"
    if material.source_type == "pdf":
        pages = material.page_count or 0
        return f"PDF document • {pages} {'page' if pages == 1 else 'pages'} • {material.chunk_count} chunks"
    return f"Pasted notes • {material.chunk_count} {'chunk' if material.chunk_count == 1 else 'chunks'}"


def list_learning_history(
    db: Session,
    *,
    user_id: str,
    activity_type: str = "all",
    material_id: str | None = None,
    search: str | None = None,
    language: str = "en",
) -> list[HistoryItemResponse]:
    """Fetch genuine Ask, Practice, Revision, and Upload history strictly for user_id."""
    lang = "hi" if (language or "en").strip().lower() == "hi" else "en"
    clean_mat_id = (
        material_id.strip()
        if material_id and material_id.strip() and material_id.strip().lower() != "all"
        else None
    )
    items: list[HistoryItemResponse] = []

    if activity_type in ("all", "ask"):
        conv_stmt = (
            select(AskConversation)
            .options(
                selectinload(AskConversation.messages),
                selectinload(AskConversation.material),
                selectinload(AskConversation.topic),
            )
            .where(AskConversation.user_id == user_id)
        )
        if clean_mat_id:
            conv_stmt = conv_stmt.where(AskConversation.material_id == clean_mat_id)
        conversations = list(db.scalars(conv_stmt).all())
        for conv in conversations:
            topic_name = conv.topic.localized_name(lang) if conv.topic is not None else None
            mat_title = conv.material.title if conv.material is not None else None
            turns = _pair_conversation_turns(conv, topic_name=topic_name)
            if not turns:
                continue
            first_q = turns[0].question
            last_turn = turns[-1]
            latest_ts = max(
                (ensure_utc(m.created_at) for m in conv.messages if m.created_at is not None),
                default=ensure_utc(conv.created_at),
            )
            items.append(
                HistoryItemResponse(
                    id=conv.id,
                    type="ask",
                    conversation_id=conv.id,
                    material_id=conv.material_id,
                    material_title=mat_title,
                    topic_id=conv.topic_id,
                    topic_name=topic_name,
                    title=conv.title or first_q,
                    question=first_q,
                    answer=last_turn.answer,
                    language=last_turn.language or conv.language or "en",
                    messages=turns,
                    created_at=latest_ts,  # type: ignore[arg-type]
                )
            )

    if activity_type in ("all", "practice"):
        att_stmt = (
            select(PracticeAttempt)
            .options(
                selectinload(PracticeAttempt.question),
                selectinload(PracticeAttempt.material),
                selectinload(PracticeAttempt.topic),
            )
            .where(PracticeAttempt.user_id == user_id)
        )
        if clean_mat_id:
            att_stmt = att_stmt.where(PracticeAttempt.material_id == clean_mat_id)
        attempts = list(db.scalars(att_stmt).all())
        for att in attempts:
            q = att.question
            topic_name = att.topic.localized_name(lang) if att.topic is not None else None
            mat_title = att.material.title if att.material is not None else None
            q_text = q.question_text if q is not None else None
            items.append(
                HistoryItemResponse(
                    id=att.id,
                    type="practice",
                    attempt_id=att.id,
                    question_id=att.question_id,
                    material_id=att.material_id,
                    material_title=mat_title,
                    topic_id=att.topic_id,
                    topic_name=topic_name,
                    title=topic_name or ("अभ्यास प्रयास" if lang == "hi" else "Practice Attempt"),
                    question=q_text,
                    prompt=q_text,
                    difficulty=q.difficulty if q is not None else None,
                    question_type=q.question_type if q is not None else None,
                    user_answer=att.user_answer,
                    score=round(float(att.score), 2) if att.score is not None else None,
                    is_correct=att.is_correct,
                    feedback=att.feedback,
                    correct_points=list(att.correct_points or []),
                    missing_points=list(att.missing_points or []),
                    misconception=att.misconception,
                    supporting_quote=att.supporting_quote,
                    source_reference=att.source_reference,
                    page_number=att.page_number,
                    language=att.language or "en",
                    created_at=ensure_utc(att.created_at),  # type: ignore[arg-type]
                )
            )

    if activity_type in ("all", "revision"):
        rev_stmt = (
            select(Revision)
            .options(
                selectinload(Revision.topic),
                selectinload(Revision.subtopic),
                selectinload(Revision.material),
            )
            .where(Revision.user_id == user_id)
        )
        if clean_mat_id:
            rev_stmt = rev_stmt.where(Revision.material_id == clean_mat_id)
        revs = list(db.scalars(rev_stmt).all())
        stats_map = get_topic_attempt_stats(
            db,
            [r.topic_id for r in revs if r.topic_id is not None],
            user_id=user_id,
        )
        ref_today = utc_today()
        for rev in revs:
            mat_title = rev.material.title if rev.material is not None else None
            if rev.subtopic is not None and rev.topic is not None:
                topic_name: str | None = f"{rev.topic.localized_name(lang)} — {rev.subtopic.localized_name(lang)}"
            elif rev.topic is not None:
                topic_name = rev.topic.localized_name(lang)
            elif rev.material is not None and rev.material.source_type == "pdf":
                topic_name = "संपूर्ण PDF" if lang == "hi" else "Entire PDF"
            else:
                topic_name = "संपूर्ण अध्ययन सामग्री" if lang == "hi" else "Entire Material"
            stats = stats_map.get(rev.topic_id) if rev.topic_id is not None else None
            last_score = stats.last_score if stats is not None else None
            mastery_val = float(rev.topic.mastery_score) if rev.topic is not None else None
            localized_reason = _localize_revision_reason(
                rev,
                topic_mastery=mastery_val,
                last_score=last_score,
                language=lang,
            )
            eff_status = compute_effective_status(rev.status, rev.recommended_date, today=ref_today)
            ts = ensure_utc(rev.completed_at or rev.updated_at or rev.created_at)
            is_pdf_mat = rev.material is not None and rev.material.source_type == "pdf" and rev.material.page_count is not None
            rev_pages: str | None = None
            if is_pdf_mat:
                if rev.subtopic is not None:
                    rev_pages = _format_source_pages(
                        rev.subtopic.page_number if rev.subtopic.page_number is not None else (rev.topic.source_page_start if rev.topic else None),
                        rev.subtopic.page_number if rev.subtopic.page_number is not None else (rev.topic.source_page_end if rev.topic else None),
                    )
                elif rev.topic is not None:
                    rev_pages = _format_source_pages(rev.topic.source_page_start, rev.topic.source_page_end)
                elif rev.material is not None:
                    rev_pages = _format_source_pages(1, rev.material.page_count)
            items.append(
                HistoryItemResponse(
                    id=rev.id,
                    type="revision",
                    material_id=rev.material_id,
                    material_title=mat_title,
                    topic_id=rev.topic_id,
                    topic_name=topic_name,
                    title=topic_name or ("दोहराव" if lang == "hi" else "Revision"),
                    status=eff_status,
                    priority=rev.priority,
                    recommended_date=rev.recommended_date,
                    summary=localized_reason,
                    section_label=topic_name,
                    source_pages=rev_pages,
                    language=lang,
                    created_at=ts,  # type: ignore[arg-type]
                )
            )

    if search and search.strip():
        q_norm = search.strip().casefold()
        filtered: list[HistoryItemResponse] = []
        for item in items:
            turn_text = " ".join(
                f"{t.question} {t.answer}" for t in (item.messages or [])
            )
            haystack = " ".join(
                str(part)
                for part in (
                    item.title,
                    item.material_title,
                    item.topic_name,
                    item.question,
                    item.user_answer,
                    item.answer,
                    item.feedback,
                    item.misconception,
                    item.summary,
                    turn_text,
                )
                if part
            ).casefold()
            if q_norm in haystack:
                filtered.append(item)
        items = filtered

    pin_rows = list(
        db.scalars(select(HistoryPin).where(HistoryPin.user_id == user_id)).all()
    )
    pin_map = {(pin.activity_type, pin.item_id): ensure_utc(pin.created_at) for pin in pin_rows}
    for item in items:
        pinned_at = pin_map.get((item.type, item.id))
        if pinned_at is not None:
            item.is_pinned = True
            item.pinned_at = pinned_at

    items.sort(
        key=lambda item: item.created_at.timestamp() if isinstance(item.created_at, datetime) else 0.0,
        reverse=True,
    )
    return items


def _verify_owned_history_target(
    db: Session,
    *,
    user_id: str,
    activity_type: str,
    item_id: str,
) -> AskConversation | PracticeAttempt | Revision | StudyMaterial:
    """Resolve and ownership-check an underlying history record by activity_type and item_id."""
    clean_type = (activity_type or "").strip().lower()
    clean_id = (item_id or "").strip()
    if clean_type not in VALID_ITEM_TYPES:
        raise LearningHistoryError(422, "Activity type must be ask, practice, revision, or upload.")
    if not clean_id:
        raise LearningHistoryError(422, "Activity ID is required.")

    if clean_type == "ask":
        conv = db.scalar(
            select(AskConversation)
            .options(selectinload(AskConversation.material))
            .where(AskConversation.id == clean_id, AskConversation.user_id == user_id)
        )
        if conv is None or conv.material is None or conv.material.user_id != user_id:
            raise LearningHistoryError(404, "Conversation activity not found.")
        return conv

    if clean_type == "practice":
        att = db.scalar(
            select(PracticeAttempt)
            .options(selectinload(PracticeAttempt.material))
            .where(PracticeAttempt.id == clean_id, PracticeAttempt.user_id == user_id)
        )
        if att is None or att.material is None or att.material.user_id != user_id:
            raise LearningHistoryError(404, "Practice activity not found.")
        return att

    if clean_type == "revision":
        rev = db.scalar(
            select(Revision)
            .options(selectinload(Revision.material))
            .where(Revision.id == clean_id, Revision.user_id == user_id)
        )
        if rev is None or rev.material is None or rev.material.user_id != user_id:
            raise LearningHistoryError(404, "Revision activity not found.")
        return rev

    mat = db.scalar(
        select(StudyMaterial).where(StudyMaterial.id == clean_id, StudyMaterial.user_id == user_id)
    )
    if mat is None:
        raise LearningHistoryError(404, "Study material activity not found.")
    return mat


def set_history_pin(
    db: Session,
    *,
    user_id: str,
    activity_type: str,
    item_id: str,
    pinned: bool,
) -> tuple[bool, datetime | None]:
    """Pin or unpin an owned history activity persistently for the authenticated user."""
    clean_type = (activity_type or "").strip().lower()
    clean_id = (item_id or "").strip()
    _verify_owned_history_target(db, user_id=user_id, activity_type=clean_type, item_id=clean_id)

    existing = db.scalar(
        select(HistoryPin).where(
            HistoryPin.user_id == user_id,
            HistoryPin.activity_type == clean_type,
            HistoryPin.item_id == clean_id,
        )
    )

    try:
        if pinned:
            if existing is None:
                existing = HistoryPin(
                    user_id=user_id,
                    activity_type=clean_type,
                    item_id=clean_id,
                )
                db.add(existing)
                db.commit()
                db.refresh(existing)
            return True, ensure_utc(existing.created_at)

        if existing is not None:
            db.delete(existing)
            db.commit()
        return False, None
    except Exception:
        db.rollback()
        raise


def delete_history_item(
    db: Session,
    *,
    user_id: str,
    activity_type: str,
    item_id: str,
) -> None:
    """Safely delete an individual owned history entry without removing parent study materials."""
    clean_type = (activity_type or "").strip().lower()
    clean_id = (item_id or "").strip()
    target = _verify_owned_history_target(db, user_id=user_id, activity_type=clean_type, item_id=clean_id)

    if clean_type == "upload":
        raise LearningHistoryError(
            409,
            "Upload history entries represent your stored study material. To protect your PDF, extracted topics, learning progress, and revision schedules, manage or delete materials from My Library instead.",
        )

    affected_topic_id = target.topic_id if isinstance(target, PracticeAttempt) else None

    try:
        db.execute(
            delete(HistoryPin).where(
                HistoryPin.user_id == user_id,
                HistoryPin.activity_type == clean_type,
                HistoryPin.item_id == clean_id,
            )
        )
        db.delete(target)
        db.flush()
        if affected_topic_id:
            recalculate_topic_progress(
                db,
                user_id=user_id,
                topic_id=affected_topic_id,
                latest_attempt=None,
            )
        db.commit()
    except Exception:
        db.rollback()
        raise
