"""Shared FastAPI dependencies for authentication and active user resolution."""

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import TokenValidationError, decode_access_token
from app.models.user import User

_bearer_scheme = HTTPBearer(auto_error=False)
_WWW_AUTHENTICATE_HEADERS = {"WWW-Authenticate": "Bearer"}


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Resolve and validate the authenticated active User from a Bearer JWT."""
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials.strip()
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers=_WWW_AUTHENTICATE_HEADERS,
        )

    try:
        payload = decode_access_token(credentials.credentials.strip())
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers=_WWW_AUTHENTICATE_HEADERS,
        ) from exc

    user = db.get(User, payload["sub"])
    if user is None or not user.is_active or int(user.token_version) != int(payload["tv"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session is invalid or logged out. Please log in again.",
            headers=_WWW_AUTHENTICATE_HEADERS,
        )

    return user
