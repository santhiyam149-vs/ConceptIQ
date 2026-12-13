"""Application settings loaded from environment variables and .env."""

from functools import lru_cache
import json
from pathlib import Path
import secrets
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
ENV_FILE_PATH = BACKEND_DIR / ".env"
_EPHEMERAL_DEV_JWT_SECRET = secrets.token_urlsafe(48)
_PLACEHOLDER_PREFIXES = ("your_", "change_me", "replace_me")


class Settings(BaseSettings):
    """Runtime configuration for ConceptIQ backend."""

    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE_PATH),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = Field(default="ConceptIQ API", alias="APP_NAME")
    app_env: str = Field(default="development", alias="APP_ENV")
    debug: bool = Field(default=True, alias="DEBUG")
    api_v1_prefix: str = Field(default="/api/v1", alias="API_V1_PREFIX")

    database_url: str = Field(
        default="sqlite:///./data/conceptiq.db",
        alias="DATABASE_URL",
    )
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://127.0.0.1:5500",
            "http://localhost:5500",
            "http://127.0.0.1:3000",
            "http://localhost:3000",
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:8080",
            "http://localhost:8080",
        ],
        alias="CORS_ORIGINS",
    )
    upload_dir: str = Field(default="./uploads", alias="UPLOAD_DIR")
    max_upload_size_mb: int = Field(default=25, alias="MAX_UPLOAD_SIZE_MB")
    max_text_length: int = Field(default=500_000, alias="MAX_TEXT_LENGTH")
    gemini_api_key: str | None = Field(default=None, alias="GEMINI_API_KEY")
    gemini_model: str = Field(default="gemini-3.5-flash-lite", alias="GEMINI_MODEL")
    gemini_timeout_seconds: int = Field(default=20, alias="GEMINI_TIMEOUT_SECONDS")
    jwt_secret_key: str | None = Field(default=None, alias="JWT_SECRET_KEY")
    jwt_algorithm: str = Field(default="HS256", alias="JWT_ALGORITHM")
    jwt_access_token_expire_minutes: int = Field(
        default=60,
        ge=1,
        le=1440,
        alias="JWT_ACCESS_TOKEN_EXPIRE_MINUTES",
    )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        """Parse comma-separated or JSON-array CORS origins, strip trailing slashes, and reject wildcards."""
        if isinstance(value, list):
            raw_items = value
        elif isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                parsed = json.loads(raw)
                if not isinstance(parsed, list):
                    raise ValueError("CORS_ORIGINS JSON value must be a list of origins.")
                raw_items = parsed
            else:
                raw_items = raw.split(",")
        else:
            return []

        normalized: list[str] = []
        for item in raw_items:
            cleaned = str(item).strip().rstrip("/")
            if not cleaned:
                continue
            if "*" in cleaned:
                raise ValueError("Wildcard CORS origins are not allowed.")
            if cleaned not in normalized:
                normalized.append(cleaned)
        return normalized

    @property
    def resolved_database_url(self) -> str:
        """Resolve relative SQLite file paths against the backend directory."""
        prefix = "sqlite:///"
        if not self.database_url.startswith(prefix):
            return self.database_url
        db_target = self.database_url[len(prefix):]
        if db_target in ("", ":memory:") or db_target.startswith("file:"):
            return self.database_url
        db_path = Path(db_target)
        if not db_path.is_absolute():
            db_path = (BACKEND_DIR / db_path).resolve()
        return f"sqlite:///{db_path.as_posix()}"


    @property
    def resolved_upload_dir(self) -> Path:
        """Resolve upload directory path against the backend directory."""
        upload_path = Path(self.upload_dir)
        if not upload_path.is_absolute():
            upload_path = (BACKEND_DIR / upload_path).resolve()
        return upload_path

    @property
    def max_upload_bytes(self) -> int:
        """Maximum permitted PDF upload size in bytes."""
        return self.max_upload_size_mb * 1024 * 1024

    def resolved_jwt_secret(self) -> str:
        """Return configured JWT secret or an ephemeral dev secret; fail fast in production."""
        raw = (self.jwt_secret_key or "").strip()
        is_placeholder = not raw or raw.lower().startswith(_PLACEHOLDER_PREFIXES)
        if not is_placeholder and len(raw) >= 32:
            return raw
        if self.app_env.strip().lower() in ("development", "dev", "test", "testing"):
            return _EPHEMERAL_DEV_JWT_SECRET
        raise RuntimeError(
            "JWT_SECRET_KEY must be configured with at least 32 characters outside development."
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()


settings = get_settings()
