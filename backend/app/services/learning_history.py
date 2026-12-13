"""Unified My Learning Journey aggregation over Ask, Practice, Revision, and Upload history."""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.ask import AskConversation
from app.models.base import ensure_utc
from app.models.material import StudyMaterial
from app.models.practice import PracticeAttempt
from app.models.revision import Revision
from app.schemas.history import HistoryAskMessageTurn, HistoryItemResponse
from app.services.progress_tracking import get_topic_attempt_stats
from app.services.revision_scheduler import _localize_revision_reason, compute_effective_status, utc_today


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
            .options(selectinload(Revision.topic), selectinload(Revision.material))
            .where(Revision.user_id == user_id)
        )
        if clean_mat_id:
            rev_stmt = rev_stmt.where(Revision.material_id == clean_mat_id)
        revs = list(db.scalars(rev_stmt).all())
        stats_map = get_topic_attempt_stats(db, [r.topic_id for r in revs], user_id=user_id)
        ref_today = utc_today()
        for rev in revs:
            topic_name = rev.topic.localized_name(lang) if rev.topic is not None else None
            mat_title = rev.material.title if rev.material is not None else None
            stats = stats_map.get(rev.topic_id)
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
                    language=lang,
                    created_at=ts,  # type: ignore[arg-type]
                )
            )

    if activity_type in ("all", "upload"):
        mat_stmt = select(StudyMaterial).where(StudyMaterial.user_id == user_id)
        if clean_mat_id:
            mat_stmt = mat_stmt.where(StudyMaterial.id == clean_mat_id)
        materials = list(db.scalars(mat_stmt).all())
        for mat in materials:
            items.append(
                HistoryItemResponse(
                    id=mat.id,
                    type="upload",
                    material_id=mat.id,
                    material_title=mat.title,
                    title=mat.title,
                    source_type=mat.source_type,
                    status=mat.status,
                    summary=_localized_upload_summary(mat, lang),
                    language=mat.language or "en",
                    created_at=ensure_utc(mat.created_at),  # type: ignore[arg-type]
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

    items.sort(
        key=lambda item: item.created_at.timestamp() if isinstance(item.created_at, datetime) else 0.0,
        reverse=True,
    )
    return items
