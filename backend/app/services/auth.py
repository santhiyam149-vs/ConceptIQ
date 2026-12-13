"""Authentication service handling account registration, login verification, and logout revocation."""

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import (
    create_access_token,
    hash_password,
    verify_dummy_password,
    verify_password,
)
from app.models.user import User


class AuthError(Exception):
    """Domain authentication error mapped cleanly to HTTP status codes."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def normalize_email(email: str) -> str:
    """Normalize email addresses consistently for case-insensitive uniqueness."""
    return email.strip().lower()


def register_user(
    db: Session,
    *,
    full_name: str,
    email: str,
    password: str,
) -> User:
    """Create a new user account with Argon2id password hashing and duplicate-email protection."""
    clean_name = " ".join(full_name.split())
    norm_email = normalize_email(email)

    existing = db.scalar(select(User).where(User.email == norm_email))
    if existing is not None:
        raise AuthError(409, "An account with this email already exists.")

    user = User(
        full_name=clean_name,
        email=norm_email,
        password_hash=hash_password(password),
        token_version=0,
        is_active=True,
    )
    try:
        db.add(user)
        db.commit()
        db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise AuthError(409, "An account with this email already exists.") from exc
    return user


def authenticate_user(
    db: Session,
    *,
    email: str,
    password: str,
) -> tuple[User, str, int]:
    """Verify credentials in constant time and issue a short-lived signed access token."""
    norm_email = normalize_email(email)
    user = db.scalar(select(User).where(User.email == norm_email))

    if user is None:
        verify_dummy_password(password)
        raise AuthError(401, "Invalid email or password.")

    if not verify_password(password, user.password_hash):
        raise AuthError(401, "Invalid email or password.")

    if not user.is_active:
        raise AuthError(403, "This account is currently inactive.")

    access_token, expires_in = create_access_token(
        subject=user.id,
        token_version=int(user.token_version),
    )
    return user, access_token, expires_in


def logout_user(db: Session, *, user: User) -> None:
    """Invalidate active tokens for this user by incrementing token_version.

    Note: Because token_version is stored per user, logging out revokes all
    currently active sessions belonging to that user across devices.
    """
    user.token_version = int(user.token_version) + 1
    try:
        db.commit()
        db.refresh(user)
    except Exception:
        db.rollback()
        raise
