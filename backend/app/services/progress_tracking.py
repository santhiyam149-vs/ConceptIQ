"""Topic mastery calculation, practice statistics, and dashboard progress aggregation.

Mastery formula:
- Recalculates from all genuine evaluated PracticeAttempt rows for a topic (where score or
  is_correct is recorded), ordered chronologically from oldest to newest.
- Uses linear recency weights w_i = i + 1 for i = 0..n-1 (oldest=1, newest=n):
    mastery = sum(score_i * (i + 1)) / sum(i + 1)
  Properties:
  1. Single attempt (n=1): mastery equals that exact attempt's score.
  2. Recent attempts carry higher weight than older attempts while still reflecting history.
  3. Recomputing from source attempts prevents floating-point or edit drift.
  4. Result is clamped to [0.0, 100.0] and rounded to 2 decimal places.

Status mapping rules:
- 0 attempts: "not_tested"
- mastery < 50: "needs_practice"
- 50 <= mastery < 80: "developing"
- mastery >= 80: "mastered"
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.base import ensure_utc
from app.models.material import StudyMaterial
from app.models.practice import PracticeAttempt
from app.models.topic import Topic

if TYPE_CHECKING:
    from app.services.revision_scheduler import RevisionRecordView

STATUS_NOT_TESTED = "not_tested"
STATUS_NEEDS_PRACTICE = "needs_practice"
STATUS_DEVELOPING = "developing"
STATUS_MASTERED = "mastered"


@dataclass(frozen=True)
class TopicAttemptStats:
    """Aggregated genuine attempt statistics for a single topic."""

    attempts_count: int
    last_score: float | None
    last_practiced_at: datetime | None


def status_from_mastery(attempts_count: int, mastery_score: float) -> str:
    """Map genuine attempt count and mastery percentage to frontend status enum."""
    if attempts_count <= 0:
        return STATUS_NOT_TESTED
    if mastery_score < 50.0:
        return STATUS_NEEDS_PRACTICE
    if mastery_score < 80.0:
        return STATUS_DEVELOPING
    return STATUS_MASTERED


def _attempt_score(attempt: PracticeAttempt) -> float:
    """Extract clamped 0..100 score from an evaluated PracticeAttempt."""
    raw = float(attempt.score) if attempt.score is not None else (100.0 if attempt.is_correct else 0.0)
    return max(0.0, min(100.0, raw))


def compute_recency_weighted_mastery(scores: list[float]) -> float:
    """Compute linear recency-weighted average over chronological 0..100 scores."""
    if not scores:
        return 0.0
    weighted_sum = sum(score * (idx + 1) for idx, score in enumerate(scores))
    total_weight = len(scores) * (len(scores) + 1) / 2
    mastery = weighted_sum / total_weight
    return round(max(0.0, min(100.0, mastery)), 2)


def recalculate_topic_progress(
    db: Session,
    *,
    user_id: str,
    topic_id: str,
    latest_attempt: PracticeAttempt | None = None,
) -> tuple[float, str, float | None]:
    """Recalculate Topic.mastery_score, Topic.status, and optional PracticeAttempt.mastery_delta."""
    topic = db.scalar(
        select(Topic).where(Topic.id == topic_id, Topic.user_id == user_id)
    )
    if topic is None:
        return 0.0, STATUS_NOT_TESTED, None

    evaluated_filter = or_(
        PracticeAttempt.score.is_not(None),
        PracticeAttempt.is_correct.is_not(None),
    )
    attempts = list(
        db.scalars(
            select(PracticeAttempt)
            .where(
                PracticeAttempt.user_id == user_id,
                PracticeAttempt.topic_id == topic_id,
                evaluated_filter,
            )
            .order_by(PracticeAttempt.created_at.asc(), PracticeAttempt.id.asc())
        ).all()
    )

    if not attempts:
        topic.mastery_score = 0.0
        topic.status = STATUS_NOT_TESTED
        return 0.0, STATUS_NOT_TESTED, None

    scores = [_attempt_score(attempt) for attempt in attempts]
    new_mastery = compute_recency_weighted_mastery(scores)
    new_status = status_from_mastery(len(scores), new_mastery)

    if len(scores) == 1:
        previous_mastery = 0.0
    else:
        previous_mastery = compute_recency_weighted_mastery(scores[:-1])

    mastery_delta = round(new_mastery - previous_mastery, 2)

    topic.mastery_score = new_mastery
    topic.status = new_status
    if latest_attempt is not None:
        latest_attempt.mastery_delta = mastery_delta

    return new_mastery, new_status, mastery_delta


def get_topic_attempt_stats(
    db: Session,
    topic_ids: list[str],
    *,
    user_id: str,
) -> dict[str, TopicAttemptStats]:
    """Fetch attempt count, latest score, and latest timestamp per topic in two grouped queries."""
    clean_ids = list({tid for tid in topic_ids if tid})
    if not clean_ids:
        return {}

    evaluated_filter = or_(
        PracticeAttempt.score.is_not(None),
        PracticeAttempt.is_correct.is_not(None),
    )

    counts_rows = db.execute(
        select(
            PracticeAttempt.topic_id,
            func.count(PracticeAttempt.id),
        )
        .where(
            PracticeAttempt.user_id == user_id,
            PracticeAttempt.topic_id.in_(clean_ids),
            evaluated_filter,
        )
        .group_by(PracticeAttempt.topic_id)
    ).all()
    counts_by_topic = {row[0]: int(row[1]) for row in counts_rows if row[0] is not None}
    if not counts_by_topic:
        return {}

    ranked_subq = (
        select(
            PracticeAttempt.topic_id.label("topic_id"),
            PracticeAttempt.score.label("score"),
            PracticeAttempt.is_correct.label("is_correct"),
            PracticeAttempt.created_at.label("created_at"),
            func.row_number()
            .over(
                partition_by=PracticeAttempt.topic_id,
                order_by=(PracticeAttempt.created_at.desc(), PracticeAttempt.id.desc()),
            )
            .label("rn"),
        )
        .where(
            PracticeAttempt.user_id == user_id,
            PracticeAttempt.topic_id.in_(list(counts_by_topic.keys())),
            evaluated_filter,
        )
        .subquery()
    )

    latest_rows = db.execute(
        select(
            ranked_subq.c.topic_id,
            ranked_subq.c.score,
            ranked_subq.c.is_correct,
            ranked_subq.c.created_at,
        ).where(ranked_subq.c.rn == 1)
    ).all()

    stats_map: dict[str, TopicAttemptStats] = {}
    for tid, raw_score, is_correct, practiced_at in latest_rows:
        if tid is None:
            continue
        last_score = (
            round(max(0.0, min(100.0, float(raw_score))), 2)
            if raw_score is not None
            else (100.0 if is_correct else 0.0)
        )
        stats_map[tid] = TopicAttemptStats(
            attempts_count=counts_by_topic.get(tid, 0),
            last_score=last_score,
            last_practiced_at=ensure_utc(practiced_at),
        )

    return stats_map


@dataclass(frozen=True)
class DashboardSummaryData:
    """Internal aggregation bundle for GET /api/v1/dashboard."""

    topics_explored: int
    questions_answered: int
    weak_topics_count: int
    weak_topics: list[tuple[Topic, TopicAttemptStats | None]]
    recent_topics: list[tuple[Topic, TopicAttemptStats | None]]
    recent_materials: list[StudyMaterial]
    revisions_due_count: int = 0
    revision_reminders: list["RevisionRecordView"] = field(default_factory=list)


def get_dashboard_summary(
    db: Session,
    *,
    user_id: str,
    language: str = "en",
) -> DashboardSummaryData:
    """Aggregate real learning metrics, weak topics, recent topics, and materials for one user."""
    topics = list(
        db.scalars(
            select(Topic)
            .options(selectinload(Topic.material))
            .where(Topic.user_id == user_id)
            .order_by(Topic.updated_at.desc(), Topic.created_at.desc())
        ).all()
    )

    evaluated_filter = or_(
        PracticeAttempt.score.is_not(None),
        PracticeAttempt.is_correct.is_not(None),
    )
    questions_answered = int(
        db.scalar(
            select(func.count(PracticeAttempt.id)).where(
                PracticeAttempt.user_id == user_id,
                evaluated_filter,
            )
        )
        or 0
    )

    topic_ids = [t.id for t in topics]
    stats_map = get_topic_attempt_stats(db, topic_ids, user_id=user_id)

    weak_pairs: list[tuple[Topic, TopicAttemptStats | None]] = []
    for topic in topics:
        stats = stats_map.get(topic.id)
        if topic.status == STATUS_NEEDS_PRACTICE and stats is not None and stats.attempts_count > 0:
            weak_pairs.append((topic, stats))

    weak_pairs.sort(
        key=lambda pair: (
            float(pair[0].mastery_score),
            -(pair[1].last_practiced_at.timestamp() if pair[1] and pair[1].last_practiced_at else 0.0),
        )
    )

    def _activity_sort_key(topic: Topic) -> tuple[int, float]:
        stats = stats_map.get(topic.id)
        if stats is not None and stats.last_practiced_at is not None:
            return (1, stats.last_practiced_at.timestamp())
        fallback_dt = ensure_utc(topic.updated_at) or ensure_utc(topic.created_at)
        return (0, fallback_dt.timestamp() if fallback_dt is not None else 0.0)

    recent_sorted = sorted(topics, key=_activity_sort_key, reverse=True)
    recent_pairs = [(topic, stats_map.get(topic.id)) for topic in recent_sorted[:6]]

    recent_materials = list(
        db.scalars(
            select(StudyMaterial)
            .where(StudyMaterial.user_id == user_id)
            .order_by(StudyMaterial.created_at.desc())
            .limit(6)
        ).all()
    )

    from app.services.revision_scheduler import get_due_revision_summary

    revisions_due_count, revision_reminders = get_due_revision_summary(
        db,
        user_id=user_id,
        limit=10,
        language=language,
    )

    return DashboardSummaryData(
        topics_explored=len(topics),
        questions_answered=questions_answered,
        weak_topics_count=len(weak_pairs),
        weak_topics=weak_pairs[:10],
        recent_topics=recent_pairs,
        recent_materials=recent_materials,
        revisions_due_count=revisions_due_count,
        revision_reminders=revision_reminders,
    )
