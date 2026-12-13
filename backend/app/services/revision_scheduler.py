"""Smart revision scheduling, duplicate prevention, and reminder queries."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.base import ensure_utc, utc_now
from app.models.material import StudyMaterial
from app.models.practice import PracticeAttempt
from app.models.revision import Revision
from app.models.topic import Subtopic, Topic
from app.services.progress_tracking import TopicAttemptStats, get_topic_attempt_stats

DB_STATUS_PENDING = "pending"
DB_STATUS_COMPLETED = "completed"

SCOPE_MATERIAL = "material"
SCOPE_TOPIC = "topic"
SCOPE_SUBTOPIC = "subtopic"
VALID_TARGET_SCOPES = {SCOPE_MATERIAL, SCOPE_TOPIC, SCOPE_SUBTOPIC}

SOURCE_AUTO = "auto"
SOURCE_MANUAL = "manual"

EFFECTIVE_DUE_TODAY = "due_today"
EFFECTIVE_SCHEDULED = "scheduled"
EFFECTIVE_OVERDUE = "overdue"
EFFECTIVE_COMPLETED = "completed"
VALID_EFFECTIVE_STATUSES = {
    EFFECTIVE_DUE_TODAY,
    EFFECTIVE_SCHEDULED,
    EFFECTIVE_OVERDUE,
    EFFECTIVE_COMPLETED,
}

PRIORITY_HIGH = "high"
PRIORITY_MEDIUM = "medium"
PRIORITY_LOW = "low"
_PRIORITY_ORDER = {
    PRIORITY_HIGH: 0,
    PRIORITY_MEDIUM: 1,
    PRIORITY_LOW: 2,
}


class RevisionSchedulerError(Exception):
    """Domain error carrying an HTTP status code and safe client message."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True)
class RevisionRecordView:
    """Enriched revision view combining database columns with dynamic status and stats."""

    id: str
    material_id: str
    material_title: str | None
    topic_id: str | None
    topic_name: str
    subtopic_id: str | None
    subtopic_name: str | None
    target_scope: str
    section_label: str | None
    source: str
    page_start: int | None
    page_end: int | None
    source_pages: str | None
    status: str
    priority: str
    reason: str | None
    recommended_date: date
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    last_score: float | None


def _format_source_pages(start: int | None, end: int | None) -> str | None:
    """Format PDF page ranges cleanly without inventing pages for text notes."""
    if start is None and end is None:
        return None
    if start is not None and end is not None:
        return str(start) if start == end else f"{start}–{end}"
    return str(start if start is not None else end)


def _same_target_filters(
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None,
    subtopic_id: str | None,
    target_scope: str,
) -> list[object]:
    """Build SQLAlchemy filter clauses identifying revisions targeting the exact same scope."""
    clauses: list[object] = [
        Revision.user_id == user_id,
        Revision.material_id == material_id,
        Revision.target_scope == target_scope,
    ]
    if topic_id is not None:
        clauses.append(Revision.topic_id == topic_id)
    else:
        clauses.append(Revision.topic_id.is_(None))
    if subtopic_id is not None:
        clauses.append(Revision.subtopic_id == subtopic_id)
    else:
        clauses.append(Revision.subtopic_id.is_(None))
    return clauses


def _has_active_revision_on_date(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None,
    subtopic_id: str | None,
    target_scope: str,
    target_date: date,
    exclude_revision_id: str | None = None,
) -> bool:
    """Return True if an active revision for the exact same target already exists on target_date."""
    stmt = select(Revision.id).where(
        *_same_target_filters(
            user_id=user_id,
            material_id=material_id,
            topic_id=topic_id,
            subtopic_id=subtopic_id,
            target_scope=target_scope,
        ),
        Revision.status != DB_STATUS_COMPLETED,
        Revision.recommended_date == target_date,
    )
    if exclude_revision_id:
        stmt = stmt.where(Revision.id != exclude_revision_id)
    return db.scalars(stmt).first() is not None


def utc_today() -> date:
    """Return the current UTC calendar date."""
    return datetime.now(timezone.utc).date()


def _ensure_not_past_date(
    target_date: date,
    *,
    today: date,
    language: str = "en",
) -> None:
    """Reject revision scheduling or rescheduling to a calendar date earlier than today."""
    if target_date < today:
        lang = "hi" if (language or "en").strip().lower() == "hi" else "en"
        if lang == "hi":
            raise RevisionSchedulerError(
                422,
                f"बीती हुई तिथि ({target_date.isoformat()}) के लिए दोहराव निर्धारित नहीं किया जा सकता। "
                f"कृपया आज ({today.isoformat()}) या आने वाली कोई तिथि चुनें।",
            )
        raise RevisionSchedulerError(
            422,
            f"Past dates cannot be scheduled ({target_date.isoformat()}). "
            f"Please choose today ({today.isoformat()}) or a future date.",
        )


def compute_effective_status(
    db_status: str | None,
    recommended_date: date,
    *,
    today: date | None = None,
) -> str:
    """Compute dynamic display/filter status from DB status and recommended_date."""
    normalized = (db_status or "").strip().lower()
    if normalized in {DB_STATUS_COMPLETED, "done"}:
        return EFFECTIVE_COMPLETED
    ref_today = today or utc_today()
    if recommended_date < ref_today:
        return EFFECTIVE_OVERDUE
    if recommended_date == ref_today:
        return EFFECTIVE_DUE_TODAY
    return EFFECTIVE_SCHEDULED


def _truncate_text(text: str, max_len: int = 120) -> str:
    """Shorten explanatory snippets cleanly for concise UI display."""
    cleaned = " ".join(text.split())
    if len(cleaned) <= max_len:
        return cleaned
    return f"{cleaned[: max_len - 3].rstrip()}..."


def determine_revision_plan(
    *,
    mastery_score: float,
    latest_score: float,
    is_correct: bool,
    misconception: str | None,
    completed_history_count: int = 0,
) -> tuple[str, int, str]:
    """Compute (priority, interval_days, reason) from topic mastery and latest attempt.

    Rules:
    - High priority: mastery < 50 OR latest_score < 50 (latest low score always overrides mastery).
      - Very low score (< 35) or significant misconception (not correct or low score): today (0 days).
      - Otherwise: 1 day.
    - Medium priority: (50 <= mastery < 80 with latest_score >= 50) OR (mastery >= 80 with 50 <= latest_score < 70).
      - Misconception detected: 2 days.
      - Otherwise: 3 days.
    - Low priority: mastery >= 80 AND latest_score >= 70.
      - Base 7 days; completed revision history extends conservatively up to 14 days
        (unless a misconception was noted, which keeps it at 7 days).
    """
    mastery = max(0.0, min(100.0, float(mastery_score)))
    latest = max(0.0, min(100.0, float(latest_score)))
    clean_misconception = (misconception or "").strip()
    has_misconception = bool(clean_misconception)

    if mastery < 50.0 or latest < 50.0:
        has_significant_misconception = has_misconception and (
            not is_correct or latest < 60.0 or mastery < 50.0
        )
        if latest < 35.0 or has_significant_misconception:
            interval_days = 0
        else:
            interval_days = 1

        if has_misconception:
            reason = (
                f"Misconception noted (latest {round(latest)}%, mastery {round(mastery)}%): "
                f"{_truncate_text(clean_misconception)}"
            )
        elif latest < 50.0 and mastery >= 50.0:
            reason = (
                f"Recent score dropped to {round(latest)}% despite {round(mastery)}% mastery; "
                f"review {'today' if interval_days == 0 else 'within 1 day'}."
            )
        else:
            reason = (
                f"Needs practice (latest {round(latest)}%, mastery {round(mastery)}%); "
                f"review {'today' if interval_days == 0 else 'within 1 day'}."
            )
        return PRIORITY_HIGH, interval_days, reason

    if mastery < 80.0 or latest < 70.0:
        interval_days = 2 if has_misconception else 3
        if has_misconception:
            reason = (
                f"Misconception detected (latest {round(latest)}%, mastery {round(mastery)}%): "
                f"{_truncate_text(clean_misconception)}"
            )
        elif mastery >= 80.0 and latest < 70.0:
            reason = (
                f"Recent score ({round(latest)}%) dipped below 70% despite {round(mastery)}% mastery; "
                f"revisit in {interval_days} days."
            )
        else:
            reason = (
                f"Developing mastery ({round(mastery)}%, latest {round(latest)}%); "
                f"review in {interval_days} days."
            )
        return PRIORITY_MEDIUM, interval_days, reason

    if has_misconception:
        interval_days = 7
        reason = (
            f"Strong mastery ({round(mastery)}%) with minor misconception; "
            f"maintenance review in 7 days."
        )
    else:
        bonus_days = min(7, max(0, completed_history_count) * 3)
        interval_days = min(14, 7 + bonus_days)
        if completed_history_count > 0:
            reason = (
                f"Mastered ({round(mastery)}%, latest {round(latest)}%) with "
                f"{completed_history_count} completed {'review' if completed_history_count == 1 else 'reviews'}; "
                f"spaced review in {interval_days} days."
            )
        else:
            reason = (
                f"Mastered ({round(mastery)}%, latest {round(latest)}%); "
                f"maintenance review in {interval_days} days."
            )

    return PRIORITY_LOW, interval_days, reason


def schedule_revision_for_topic(
    db: Session,
    *,
    user_id: str,
    topic_id: str,
    latest_attempt: PracticeAttempt,
    today: date | None = None,
) -> Revision | None:
    """Create or update the single active revision for an owned topic inside the active transaction."""
    topic = db.scalar(
        select(Topic)
        .options(selectinload(Topic.material))
        .where(Topic.id == topic_id, Topic.user_id == user_id)
    )
    if (
        topic is None
        or topic.material is None
        or topic.material.user_id != user_id
        or latest_attempt.user_id != user_id
    ):
        return None

    ref_today = today or utc_today()
    latest_score = (
        float(latest_attempt.score)
        if latest_attempt.score is not None
        else (100.0 if latest_attempt.is_correct else 0.0)
    )
    is_correct = bool(latest_attempt.is_correct) if latest_attempt.is_correct is not None else latest_score >= 70.0

    completed_count = int(
        db.scalar(
            select(func.count(Revision.id)).where(
                Revision.user_id == user_id,
                Revision.topic_id == topic_id,
                Revision.status == DB_STATUS_COMPLETED,
            )
        )
        or 0
    )

    priority, interval_days, reason = determine_revision_plan(
        mastery_score=float(topic.mastery_score),
        latest_score=latest_score,
        is_correct=is_correct,
        misconception=latest_attempt.misconception,
        completed_history_count=completed_count,
    )
    recommended_date = ref_today + timedelta(days=interval_days)

    existing_active = db.scalars(
        select(Revision)
        .where(
            Revision.user_id == user_id,
            Revision.topic_id == topic_id,
            Revision.subtopic_id.is_(None),
            Revision.target_scope == SCOPE_TOPIC,
            Revision.source == SOURCE_AUTO,
            Revision.status != DB_STATUS_COMPLETED,
        )
        .order_by(Revision.created_at.desc(), Revision.id.desc())
    ).first()

    # Ensure automatic recommendations never duplicate or collide with manually scheduled dates.
    candidate_date = recommended_date
    for offset in range(15):
        probe_date = recommended_date + timedelta(days=offset)
        conflict = db.scalars(
            select(Revision.id).where(
                Revision.user_id == user_id,
                Revision.material_id == topic.material_id,
                Revision.topic_id == topic.id,
                Revision.subtopic_id.is_(None),
                Revision.target_scope == SCOPE_TOPIC,
                Revision.source == SOURCE_MANUAL,
                Revision.status != DB_STATUS_COMPLETED,
                Revision.recommended_date == probe_date,
            )
        ).first()
        if conflict is None:
            candidate_date = probe_date
            break

    if existing_active is not None:
        existing_active.material_id = topic.material_id
        existing_active.target_scope = SCOPE_TOPIC
        existing_active.source = SOURCE_AUTO
        existing_active.status = DB_STATUS_PENDING
        existing_active.priority = priority
        existing_active.reason = reason
        existing_active.recommended_date = candidate_date
        existing_active.completed_at = None
        db.flush()
        return existing_active

    revision = Revision(
        user_id=user_id,
        material_id=topic.material_id,
        topic_id=topic.id,
        subtopic_id=None,
        target_scope=SCOPE_TOPIC,
        source=SOURCE_AUTO,
        status=DB_STATUS_PENDING,
        priority=priority,
        reason=reason,
        recommended_date=candidate_date,
        completed_at=None,
    )
    db.add(revision)
    db.flush()
    return revision


def _localize_revision_reason(
    revision: Revision,
    *,
    topic_mastery: float | None,
    last_score: float | None,
    language: str,
) -> str | None:
    """Return revision reason in requested language, translating legacy descriptions safely."""
    lang = "hi" if (language or "en").strip().lower() == "hi" else "en"
    raw = (revision.reason or "").strip()
    has_hi = any("\u0900" <= ch <= "\u097f" for ch in raw)

    if raw and ((lang == "hi" and has_hi) or (lang == "en" and not has_hi)):
        return raw

    if (revision.source or SOURCE_AUTO) == SOURCE_MANUAL and not raw:
        return "स्वयं निर्धारित दोहराव सत्र।" if lang == "hi" else "Scheduled revision session."

    priority = (revision.priority or PRIORITY_MEDIUM).strip().lower()
    mastery_pct = round(float(topic_mastery)) if topic_mastery is not None else None
    score_pct = round(float(last_score)) if last_score is not None else None

    if lang == "hi":
        if priority == PRIORITY_HIGH:
            if score_pct is not None and mastery_pct is not None:
                return f"शीघ्र दोहराव आवश्यक (अंतिम स्कोर {score_pct}%, महारत {mastery_pct}%)।"
            return "कमजोर अवधारणा को मजबूत करने के लिए शीघ्र दोहराव आवश्यक है।"
        if priority == PRIORITY_MEDIUM:
            if mastery_pct is not None:
                return f"प्रगतिशील महारत ({mastery_pct}%) — निर्धारित तिथि पर दोहराव करें।"
            return "प्रगतिशील विषय — निर्धारित तिथि पर दोहराव करें।"
        if mastery_pct is not None:
            return f"मजबूत महारत ({mastery_pct}%) — स्मरण बनाए रखने के लिए नियमित दोहराव।"
        return "स्मरण बनाए रखने के लिए नियमित दोहराव।"

    if priority == PRIORITY_HIGH:
        if score_pct is not None and mastery_pct is not None:
            return f"Needs urgent reinforcement (latest {score_pct}%, mastery {mastery_pct}%)."
        return "High-priority review recommended to strengthen understanding."
    if priority == PRIORITY_MEDIUM:
        if mastery_pct is not None:
            return f"Developing mastery ({mastery_pct}%); scheduled spaced review."
        return "Developing topic; review on the scheduled date."
    if mastery_pct is not None:
        return f"Strong mastery ({mastery_pct}%); maintenance review."
    return "Maintenance review to retain mastery."


def _to_record_view(
    revision: Revision,
    stats: TopicAttemptStats | None,
    *,
    today: date,
    language: str = "en",
) -> RevisionRecordView:
    """Convert a Revision ORM object with eager-loaded relations into RevisionRecordView."""
    lang = "hi" if (language or "en").strip().lower() == "hi" else "en"
    material = getattr(revision, "material", None)
    material_title = material.title if material is not None else None
    is_pdf = material is not None and material.source_type == "pdf" and material.page_count is not None

    topic = getattr(revision, "topic", None)
    subtopic = getattr(revision, "subtopic", None)

    resolved_scope = (revision.target_scope or "").strip().lower()
    if resolved_scope not in VALID_TARGET_SCOPES:
        if revision.subtopic_id is not None:
            resolved_scope = SCOPE_SUBTOPIC
        elif revision.topic_id is not None:
            resolved_scope = SCOPE_TOPIC
        else:
            resolved_scope = SCOPE_MATERIAL

    subtopic_name: str | None = None
    page_start: int | None = None
    page_end: int | None = None

    if resolved_scope == SCOPE_SUBTOPIC and subtopic is not None:
        subtopic_name = subtopic.localized_name(lang)
        parent_name = topic.localized_name(lang) if topic is not None else None
        topic_name = f"{parent_name} — {subtopic_name}" if parent_name else subtopic_name
        section_label = subtopic_name
        if is_pdf:
            if subtopic.page_number is not None:
                page_start = subtopic.page_number
                page_end = subtopic.page_number
            elif topic is not None:
                page_start = topic.source_page_start
                page_end = topic.source_page_end
    elif resolved_scope == SCOPE_TOPIC and topic is not None:
        topic_name = topic.localized_name(lang)
        section_label = topic_name
        if is_pdf:
            page_start = topic.source_page_start
            page_end = topic.source_page_end
    else:
        if material is not None and material.source_type == "pdf":
            topic_name = "संपूर्ण PDF" if lang == "hi" else "Entire PDF"
            section_label = "संपूर्ण दस्तावेज़" if lang == "hi" else "Entire Document"
        else:
            topic_name = "संपूर्ण अध्ययन सामग्री" if lang == "hi" else "Entire Material"
            section_label = "संपूर्ण सामग्री" if lang == "hi" else "Entire Material"
        if is_pdf and material is not None:
            page_start = 1
            page_end = material.page_count

    topic_mastery = float(topic.mastery_score) if topic is not None else None
    effective_status = compute_effective_status(
        revision.status,
        revision.recommended_date,
        today=today,
    )
    raw_priority = (revision.priority or PRIORITY_MEDIUM).strip().lower()
    priority = raw_priority if raw_priority in _PRIORITY_ORDER else PRIORITY_MEDIUM
    raw_source = (revision.source or SOURCE_AUTO).strip().lower()
    source = raw_source if raw_source in {SOURCE_AUTO, SOURCE_MANUAL} else SOURCE_AUTO
    last_score = stats.last_score if stats is not None else None

    return RevisionRecordView(
        id=revision.id,
        material_id=revision.material_id,
        material_title=material_title,
        topic_id=revision.topic_id,
        topic_name=topic_name,
        subtopic_id=revision.subtopic_id,
        subtopic_name=subtopic_name,
        target_scope=resolved_scope,
        section_label=section_label,
        source=source,
        page_start=page_start,
        page_end=page_end,
        source_pages=_format_source_pages(page_start, page_end),
        status=effective_status,
        priority=priority,
        reason=_localize_revision_reason(
            revision,
            topic_mastery=topic_mastery,
            last_score=last_score,
            language=lang,
        ),
        recommended_date=revision.recommended_date,
        completed_at=ensure_utc(revision.completed_at),
        created_at=ensure_utc(revision.created_at),  # type: ignore[arg-type]
        updated_at=ensure_utc(revision.updated_at),  # type: ignore[arg-type]
        last_score=last_score,
    )


def _fetch_revision_or_404(db: Session, revision_id: str, *, user_id: str) -> Revision:
    """Load an owned Revision with owned Material, optional Topic, and optional Subtopic."""
    revision = db.scalars(
        select(Revision)
        .options(
            selectinload(Revision.topic),
            selectinload(Revision.subtopic),
            selectinload(Revision.material),
        )
        .where(Revision.id == revision_id, Revision.user_id == user_id)
    ).first()
    if revision is None or revision.material is None or revision.material.user_id != user_id:
        raise RevisionSchedulerError(404, f"Revision '{revision_id}' not found.")
    if revision.topic_id is not None and (revision.topic is None or revision.topic.user_id != user_id):
        raise RevisionSchedulerError(404, f"Revision '{revision_id}' not found.")
    if revision.subtopic_id is not None and (
        revision.subtopic is None
        or (revision.topic is not None and revision.subtopic.topic_id != revision.topic.id)
    ):
        raise RevisionSchedulerError(404, f"Revision '{revision_id}' not found.")
    return revision


def list_revisions(
    db: Session,
    *,
    user_id: str,
    status_filter: str | None = None,
    material_id: str | None = None,
    language: str = "en",
    today: date | None = None,
) -> list[RevisionRecordView]:
    """List revisions for one user with dynamic status filtering and batched topic statistics."""
    ref_today = today or utc_today()
    clean_status: str | None = None
    if status_filter and status_filter.strip():
        normalized = status_filter.strip().lower()
        if normalized != "all":
            if normalized not in VALID_EFFECTIVE_STATUSES:
                raise RevisionSchedulerError(
                    422,
                    "Status must be one of: due_today, scheduled, overdue, completed.",
                )
            clean_status = normalized

    stmt = (
        select(Revision)
        .outerjoin(Revision.topic)
        .outerjoin(Revision.subtopic)
        .join(Revision.material)
        .options(
            selectinload(Revision.topic),
            selectinload(Revision.subtopic),
            selectinload(Revision.material),
        )
        .where(
            Revision.user_id == user_id,
            StudyMaterial.user_id == user_id,
            or_(Revision.topic_id.is_(None), Topic.user_id == user_id),
        )
    )
    if material_id and material_id.strip() and material_id.strip().lower() != "all":
        stmt = stmt.where(Revision.material_id == material_id.strip())

    if clean_status == EFFECTIVE_COMPLETED:
        stmt = stmt.where(Revision.status == DB_STATUS_COMPLETED)
    elif clean_status == EFFECTIVE_OVERDUE:
        stmt = stmt.where(
            Revision.status != DB_STATUS_COMPLETED,
            Revision.recommended_date < ref_today,
        )
    elif clean_status == EFFECTIVE_DUE_TODAY:
        stmt = stmt.where(
            Revision.status != DB_STATUS_COMPLETED,
            Revision.recommended_date == ref_today,
        )
    elif clean_status == EFFECTIVE_SCHEDULED:
        stmt = stmt.where(
            Revision.status != DB_STATUS_COMPLETED,
            Revision.recommended_date > ref_today,
        )

    rows = list(db.scalars(stmt).all())
    stats_map = get_topic_attempt_stats(
        db,
        [row.topic_id for row in rows if row.topic_id is not None],
        user_id=user_id,
    )
    views = [
        _to_record_view(
            row,
            stats_map.get(row.topic_id) if row.topic_id is not None else None,
            today=ref_today,
            language=language,
        )
        for row in rows
    ]

    if clean_status is not None:
        views = [view for view in views if view.status == clean_status]

    views.sort(
        key=lambda item: (
            1 if item.status == EFFECTIVE_COMPLETED else 0,
            -(item.completed_at.timestamp() if item.completed_at else 0.0)
            if item.status == EFFECTIVE_COMPLETED
            else 0.0,
            item.recommended_date,
            _PRIORITY_ORDER.get(item.priority, 1),
            item.topic_name.lower(),
        )
    )
    return views


def complete_revision(
    db: Session,
    *,
    user_id: str,
    revision_id: str,
    language: str = "en",
    today: date | None = None,
) -> RevisionRecordView:
    """Mark an owned revision completed idempotently and return its enriched view."""
    ref_today = today or utc_today()
    revision = _fetch_revision_or_404(db, revision_id, user_id=user_id)

    try:
        if revision.status != DB_STATUS_COMPLETED:
            revision.status = DB_STATUS_COMPLETED
            revision.completed_at = utc_now()
            db.commit()
        elif revision.completed_at is None:
            revision.completed_at = utc_now()
            db.commit()
    except Exception:
        db.rollback()
        raise

    refreshed = _fetch_revision_or_404(db, revision_id, user_id=user_id)
    stats_map = get_topic_attempt_stats(
        db,
        [refreshed.topic_id] if refreshed.topic_id else [],
        user_id=user_id,
    )
    stats = stats_map.get(refreshed.topic_id) if refreshed.topic_id else None
    return _to_record_view(refreshed, stats, today=ref_today, language=language)


def create_manual_revisions(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    topic_id: str | None = None,
    subtopic_id: str | None = None,
    target_scope: str | None = None,
    dates: list[date],
    priority: str = PRIORITY_MEDIUM,
    reason: str | None = None,
    language: str = "en",
    today: date | None = None,
) -> list[RevisionRecordView]:
    """Create one or more independent manual revisions across dates for a material, topic, or subtopic."""
    ref_today = today or utc_today()
    clean_dates: list[date] = []
    seen_dates: set[date] = set()
    for d in dates:
        _ensure_not_past_date(d, today=ref_today, language=language)
        if d in seen_dates:
            raise RevisionSchedulerError(
                409,
                f"Duplicate date selected ({d.isoformat()}). Choose distinct dates for each session.",
            )
        seen_dates.add(d)
        clean_dates.append(d)

    if not clean_dates:
        raise RevisionSchedulerError(422, "At least one revision date is required.")

    material = db.scalar(
        select(StudyMaterial).where(
            StudyMaterial.id == material_id,
            StudyMaterial.user_id == user_id,
        )
    )
    if material is None:
        raise RevisionSchedulerError(404, "Selected study material not found.")

    resolved_subtopic: Subtopic | None = None
    if subtopic_id:
        resolved_subtopic = db.scalars(
            select(Subtopic)
            .join(Subtopic.topic)
            .where(
                Subtopic.id == subtopic_id,
                Topic.material_id == material_id,
                Topic.user_id == user_id,
            )
        ).first()
        if resolved_subtopic is None:
            raise RevisionSchedulerError(404, "Selected subtopic was not found for this material.")
        if topic_id and resolved_subtopic.topic_id != topic_id:
            raise RevisionSchedulerError(422, "Selected subtopic does not belong to the selected topic.")
        topic_id = resolved_subtopic.topic_id

    resolved_topic: Topic | None = None
    if topic_id:
        resolved_topic = db.scalar(
            select(Topic).where(
                Topic.id == topic_id,
                Topic.material_id == material_id,
                Topic.user_id == user_id,
            )
        )
        if resolved_topic is None:
            raise RevisionSchedulerError(404, "Selected topic was not found for this material.")

    inferred_scope = (
        SCOPE_SUBTOPIC if resolved_subtopic is not None else (SCOPE_TOPIC if resolved_topic is not None else SCOPE_MATERIAL)
    )
    clean_scope = (target_scope or inferred_scope).strip().lower()
    if clean_scope not in VALID_TARGET_SCOPES:
        raise RevisionSchedulerError(422, "target_scope must be 'material', 'topic', or 'subtopic'.")
    if clean_scope != inferred_scope:
        if clean_scope == SCOPE_MATERIAL and (resolved_topic is not None or resolved_subtopic is not None):
            raise RevisionSchedulerError(422, "Material scope cannot specify topic_id or subtopic_id.")
        if clean_scope == SCOPE_TOPIC and resolved_topic is None:
            raise RevisionSchedulerError(422, "topic_id is required when target_scope is 'topic'.")
        if clean_scope == SCOPE_SUBTOPIC and resolved_subtopic is None:
            raise RevisionSchedulerError(422, "subtopic_id is required when target_scope is 'subtopic'.")

    for target_date in clean_dates:
        if _has_active_revision_on_date(
            db,
            user_id=user_id,
            material_id=material.id,
            topic_id=resolved_topic.id if resolved_topic else None,
            subtopic_id=resolved_subtopic.id if resolved_subtopic else None,
            target_scope=clean_scope,
            target_date=target_date,
        ):
            raise RevisionSchedulerError(
                409,
                f"A revision for this section is already scheduled on {target_date.isoformat()}.",
            )

    clean_reason = " ".join((reason or "").split())[:500] or None
    if clean_reason is None:
        clean_reason = (
            "स्वयं निर्धारित दोहराव सत्र।" if language == "hi" else "Scheduled revision session."
        )

    created_ids: list[str] = []
    try:
        for target_date in clean_dates:
            rev = Revision(
                user_id=user_id,
                material_id=material.id,
                topic_id=resolved_topic.id if resolved_topic else None,
                subtopic_id=resolved_subtopic.id if resolved_subtopic else None,
                target_scope=clean_scope,
                source=SOURCE_MANUAL,
                status=DB_STATUS_PENDING,
                priority=priority,
                reason=clean_reason,
                recommended_date=target_date,
                completed_at=None,
            )
            db.add(rev)
            db.flush()
            created_ids.append(rev.id)
        db.commit()
    except Exception:
        db.rollback()
        raise

    created_rows = [
        _fetch_revision_or_404(db, rev_id, user_id=user_id)
        for rev_id in created_ids
    ]
    stats_map = get_topic_attempt_stats(
        db,
        [row.topic_id for row in created_rows if row.topic_id],
        user_id=user_id,
    )
    return [
        _to_record_view(
            row,
            stats_map.get(row.topic_id) if row.topic_id else None,
            today=ref_today,
            language=language,
        )
        for row in created_rows
    ]


def delete_revision(
    db: Session,
    *,
    user_id: str,
    revision_id: str,
) -> str:
    """Delete a single owned revision entry without affecting other scheduled sessions."""
    revision = _fetch_revision_or_404(db, revision_id, user_id=user_id)
    deleted_id = revision.id
    try:
        db.delete(revision)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return deleted_id


def reschedule_revision(
    db: Session,
    *,
    user_id: str,
    revision_id: str,
    recommended_date: date,
    language: str = "en",
    today: date | None = None,
) -> RevisionRecordView:
    """Reschedule one revision to recommended_date without altering other scheduled dates."""
    ref_today = today or utc_today()
    _ensure_not_past_date(recommended_date, today=ref_today, language=language)
    revision = _fetch_revision_or_404(db, revision_id, user_id=user_id)
    resolved_scope = (revision.target_scope or "").strip().lower()
    if resolved_scope not in VALID_TARGET_SCOPES:
        if revision.subtopic_id is not None:
            resolved_scope = SCOPE_SUBTOPIC
        elif revision.topic_id is not None:
            resolved_scope = SCOPE_TOPIC
        else:
            resolved_scope = SCOPE_MATERIAL

    if _has_active_revision_on_date(
        db,
        user_id=user_id,
        material_id=revision.material_id,
        topic_id=revision.topic_id,
        subtopic_id=revision.subtopic_id,
        target_scope=resolved_scope,
        target_date=recommended_date,
        exclude_revision_id=revision.id,
    ):
        raise RevisionSchedulerError(
            409,
            f"An active revision for this topic/section is already scheduled on {recommended_date.isoformat()}.",
        )

    try:
        revision.recommended_date = recommended_date
        revision.status = DB_STATUS_PENDING
        revision.completed_at = None
        db.commit()
    except Exception:
        db.rollback()
        raise

    refreshed = _fetch_revision_or_404(db, revision_id, user_id=user_id)
    stats_map = get_topic_attempt_stats(
        db,
        [refreshed.topic_id] if refreshed.topic_id else [],
        user_id=user_id,
    )
    stats = stats_map.get(refreshed.topic_id) if refreshed.topic_id else None
    return _to_record_view(refreshed, stats, today=ref_today, language=language)


def get_due_revision_summary(
    db: Session,
    *,
    user_id: str,
    limit: int = 10,
    language: str = "en",
    today: date | None = None,
) -> tuple[int, list[RevisionRecordView]]:
    """Return total due/overdue count and sorted top reminders for one user's Dashboard."""
    ref_today = today or utc_today()
    due_filter = (
        Revision.user_id == user_id,
        Revision.status != DB_STATUS_COMPLETED,
        Revision.recommended_date <= ref_today,
    )

    due_count = int(
        db.scalar(
            select(func.count(Revision.id))
            .outerjoin(Revision.topic)
            .join(Revision.material)
            .where(
                *due_filter,
                StudyMaterial.user_id == user_id,
                or_(Revision.topic_id.is_(None), Topic.user_id == user_id),
            )
        )
        or 0
    )
    if due_count == 0:
        return 0, []

    priority_rank_expr = case(
        (Revision.priority == PRIORITY_HIGH, 0),
        (Revision.priority == PRIORITY_MEDIUM, 1),
        (Revision.priority == PRIORITY_LOW, 2),
        else_=1,
    )

    rows = list(
        db.scalars(
            select(Revision)
            .outerjoin(Revision.topic)
            .outerjoin(Revision.subtopic)
            .join(Revision.material)
            .options(
                selectinload(Revision.topic),
                selectinload(Revision.subtopic),
                selectinload(Revision.material),
            )
            .where(
                *due_filter,
                StudyMaterial.user_id == user_id,
                or_(Revision.topic_id.is_(None), Topic.user_id == user_id),
            )
            .order_by(
                priority_rank_expr.asc(),
                Revision.recommended_date.asc(),
                func.coalesce(Topic.mastery_score, 50.0).asc(),
                Revision.created_at.asc(),
            )
            .limit(max(1, limit))
        ).all()
    )

    stats_map = get_topic_attempt_stats(
        db,
        [row.topic_id for row in rows if row.topic_id is not None],
        user_id=user_id,
    )
    reminders = [
        _to_record_view(
            row,
            stats_map.get(row.topic_id) if row.topic_id is not None else None,
            today=ref_today,
            language=language,
        )
        for row in rows
    ]
    return due_count, reminders
