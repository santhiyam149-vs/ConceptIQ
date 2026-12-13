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


def _ensure_sqlite_provenance_columns(target_engine: Engine | None = None) -> None:
    """Safely add provenance columns to existing SQLite databases without losing data."""
    active_engine = target_engine or engine
    if not str(active_engine.url).startswith("sqlite"):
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

    with active_engine.begin() as connection:
        for table_name, col_name, col_type in migrations:
            existing_cols = {
                row[1]
                for row in connection.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            }
            if existing_cols and col_name not in existing_cols:
                connection.execute(
                    text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")
                )


def _ensure_sqlite_auth_ownership_migration(target_engine: Engine | None = None) -> None:
    """Safely introduce user_id ownership on SQLite without dropping populated tables."""
    active_engine = target_engine or engine
    if not str(active_engine.url).startswith("sqlite"):
        return

    ownership_tables = (
        "study_materials",
        "topics",
        "practice_questions",
        "practice_attempts",
        "revisions",
        "ask_conversations",
    )
    # Child tables deleted before parent tables to respect foreign keys cleanly.
    topological_tables = (
        "ask_messages",
        "ask_conversations",
        "revisions",
        "practice_attempts",
        "practice_questions",
        "subtopics",
        "topics",
        "material_chunks",
        "study_materials",
    )

    with active_engine.connect() as connection:
        existing_tables = {
            row[0]
            for row in connection.execute(
                text("SELECT name FROM sqlite_master WHERE type='table'")
            ).fetchall()
        }
        tables_needing_user_id: list[str] = []
        for table_name in ownership_tables:
            if table_name not in existing_tables:
                continue
            cols = {
                row[1]
                for row in connection.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            }
            if "user_id" not in cols:
                tables_needing_user_id.append(table_name)

        total_existing_rows = 0
        if tables_needing_user_id:
            for table_name in topological_tables:
                if table_name in existing_tables:
                    total_existing_rows += int(
                        connection.execute(text(f"SELECT COUNT(*) FROM {table_name}")).scalar() or 0
                    )

    if tables_needing_user_id:
        if total_existing_rows == 0:
            # Database has zero records: rebuild empty tables so NOT NULL + CASCADE DDL matches fresh DBs.
            with active_engine.begin() as connection:
                for table_name in topological_tables:
                    if table_name in existing_tables:
                        connection.execute(text(f"DROP TABLE {table_name}"))
            Base.metadata.create_all(bind=active_engine)
        else:
            # Populated legacy DB: preserve all records without dropping tables or assigning arbitrary owners.
            with active_engine.begin() as connection:
                for table_name in tables_needing_user_id:
                    connection.execute(
                        text(
                            f"ALTER TABLE {table_name} "
                            "ADD COLUMN user_id VARCHAR(36) REFERENCES users(id) ON DELETE CASCADE"
                        )
                    )
                    connection.execute(
                        text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_user_id ON {table_name}(user_id)")
                    )

    with active_engine.connect() as connection:
        fk_violations = connection.execute(text("PRAGMA foreign_key_check")).fetchall()
        if fk_violations:
            raise RuntimeError(f"SQLite foreign key integrity check failed: {fk_violations}")
        integrity_row = connection.execute(text("PRAGMA integrity_check")).fetchone()
        if not integrity_row or str(integrity_row[0]).lower() != "ok":
            raise RuntimeError(f"SQLite integrity check failed: {integrity_row}")



def init_db(target_engine: Engine | None = None) -> None:
    """Import all ORM models, create missing tables, and run controlled SQLite migrations."""
    import app.models  # noqa: F401

    active_engine = target_engine or engine
    Base.metadata.create_all(bind=active_engine)
    _ensure_sqlite_auth_ownership_migration(active_engine)
    _ensure_sqlite_provenance_columns(active_engine)


def check_db_connection(db: Session | None = None) -> bool:
    """Verify live database connectivity by executing a lightweight query."""
    if db is not None:
        db.execute(text("SELECT 1"))
        return True

    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return True
