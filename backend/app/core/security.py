"""Password hashing (Argon2id) and HS256 JWT token helpers for ConceptIQ."""

from datetime import datetime, timedelta, timezone
from typing import Any
import uuid

import jwt
from jwt import ExpiredSignatureError, InvalidTokenError
from pwdlib import PasswordHash
from pwdlib.exceptions import UnknownHashError

from app.core.config import settings

_password_hasher = PasswordHash.recommended()
_DUMMY_PASSWORD_HASH: str | None = None


class TokenValidationError(Exception):
    """Raised when a bearer JWT is missing, malformed, expired, or invalid."""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored Argon2id hash."""
    if not plain_password or not password_hash:
        return False
    try:
        return bool(_password_hasher.verify(plain_password, password_hash))
    except UnknownHashError:
        return False


def verify_dummy_password(plain_password: str) -> None:
    """Run constant-cost hash verification when email lookup misses to reduce timing leakage."""
    global _DUMMY_PASSWORD_HASH
    if _DUMMY_PASSWORD_HASH is None:
        _DUMMY_PASSWORD_HASH = hash_password("ConceptIQ-Dummy-Timing-Guard-Pass-2026!")
    verify_password(plain_password, _DUMMY_PASSWORD_HASH)


def create_access_token(
    *,
    subject: str,
    token_version: int,
    expires_minutes: int | None = None,
) -> tuple[str, int]:
    """Create a short-lived signed HS256 access token carrying user ID and token_version."""
    ttl_minutes = (
        expires_minutes
        if expires_minutes is not None
        else settings.jwt_access_token_expire_minutes
    )
    now = datetime.now(timezone.utc)
    expires_delta = timedelta(minutes=ttl_minutes)
    exp = now + expires_delta
    payload: dict[str, Any] = {
        "sub": subject,
        "tv": int(token_version),
        "type": "access",
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": exp,
    }
    token = jwt.encode(
        payload,
        settings.resolved_jwt_secret(),
        algorithm=settings.jwt_algorithm,
    )
    return token, int(expires_delta.total_seconds())


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate an HS256 access token, distinguishing expiry cleanly."""
    try:
        payload = jwt.decode(
            token,
            settings.resolved_jwt_secret(),
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "tv", "exp", "iat", "type"]},
        )
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Session expired. Please log in again.") from exc
    except InvalidTokenError as exc:
        raise TokenValidationError("Invalid authentication token.") from exc

    if payload.get("type") != "access" or not isinstance(payload.get("sub"), str):
        raise TokenValidationError("Invalid authentication token.")
    if not isinstance(payload.get("tv"), int):
        raise TokenValidationError("Invalid authentication token.")
    return payload
