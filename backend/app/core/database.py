"""SQLAlchemy database engine, session management, and initialization."""

from collections.abc import Generator
from pathlib import Path

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _ensure_sqlite_directory(database_url: str) -> None:
    """Create parent directory for file-based SQLite databases if missing."""
    prefix = "sqlite:///"
    if not database_url.startswith(prefix):
        return
    db_target = database_url[len(prefix):]
    if db_target in ("", ":memory:") or db_target.startswith("file:"):
        return
    Path(db_target).parent.mkdir(parents=True, exist_ok=True)


def _create_engine() -> Engine:
    """Create and configure the SQLAlchemy engine."""
    db_url = settings.resolved_database_url
    _ensure_sqlite_directory(db_url)

    connect_args: dict[str, object] = {}
    if db_url.startswith("sqlite"):
        connect_args["check_same_thread"] = False

    return create_engine(
        db_url,
        connect_args=connect_args,
        echo=False,
        future=True,
    )


engine = _create_engine()


@event.listens_for(engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection: object, _connection_record: object) -> None:
    """Ensure SQLite enforces foreign key constraints and cascade deletions."""
    if settings.resolved_database_url.startswith("sqlite"):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
    class_=Session,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency that yields a database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_sqlite_provenance_columns() -> None:
    """Safely add provenance columns to existing SQLite databases without losing data."""
    if not settings.resolved_database_url.startswith("sqlite"):
        return

    migrations = (
        ("topics", "source_chunk_ids", "JSON"),
        ("topics", "name_en", "VARCHAR(255)"),
        ("topics", "name_hi", "VARCHAR(255)"),
        ("topics", "summary_en", "TEXT"),
        ("topics", "summary_hi", "TEXT"),
        ("topics", "key_points_en", "JSON"),
        ("topics", "key_points_hi", "JSON"),
        ("topics", "common_mistakes_en", "JSON"),
        ("topics", "common_mistakes_hi", "JSON"),
        ("subtopics", "source_chunk_ids", "JSON"),
        ("subtopics", "name_en", "VARCHAR(255)"),
        ("subtopics", "name_hi", "VARCHAR(255)"),
        ("subtopics", "summary_en", "TEXT"),
        ("subtopics", "summary_hi", "TEXT"),
        ("practice_questions", "evidence_chunk_ids", "JSON"),
        ("practice_attempts", "correct_points", "JSON"),
        ("practice_attempts", "missing_points", "JSON"),
        ("practice_attempts", "misconception", "TEXT"),
        ("practice_attempts", "supporting_quote", "TEXT"),
        ("practice_attempts", "evidence_chunk_ids", "JSON"),
    )

    with engine.begin() as connection:
        for table_name, col_name, col_type in migrations:
            existing_cols = {
                row[1]
                for row in connection.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            }
            if existing_cols and col_name not in existing_cols:
                connection.execute(
                    text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")
                )


def init_db() -> None:
    """Import all ORM models and create missing database tables."""
    import app.models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    _ensure_sqlite_provenance_columns()


def check_db_connection(db: Session | None = None) -> bool:
    """Verify live database connectivity by executing a lightweight query."""
    if db is not None:
        db.execute(text("SELECT 1"))
        return True

    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return True
