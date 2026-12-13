"""API routes for user registration, login, session verification, and logout."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.base import ensure_utc
from app.models.user import User
from app.schemas.auth import (
    AuthTokenResponse,
    LoginRequest,
    LogoutResponse,
    RegisterRequest,
    RegisterResponse,
    UserResponse,
)
from app.services.auth import AuthError, authenticate_user, logout_user, register_user

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _to_user_response(user: User) -> UserResponse:
    """Serialize a User ORM object safely without exposing sensitive fields."""
    return UserResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        created_at=ensure_utc(user.created_at),  # type: ignore[arg-type]
    )


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new ConceptIQ user account",
)
def register_account(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Create a user account with validated email, full name, and Argon2-hashed password."""
    try:
        user = register_user(
            db,
            full_name=payload.full_name,
            email=payload.email,
            password=payload.password,
        )
    except AuthError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return RegisterResponse(
        message="Account created successfully. Please log in.",
        user=_to_user_response(user),
    )


@router.post(
    "/login",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_200_OK,
    summary="Authenticate with email and password",
)
def login_account(
    payload: LoginRequest,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Verify credentials and return a short-lived Bearer JWT."""
    try:
        user, token, expires_in = authenticate_user(
            db,
            email=payload.email,
            password=payload.password,
        )
    except AuthError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=exc.detail,
            headers={"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None,
        ) from exc

    return AuthTokenResponse(
        access_token=token,
        token_type="bearer",
        expires_in=expires_in,
        user=_to_user_response(user),
    )


@router.get(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get the currently authenticated user",
)
def read_current_user(
    current_user: User = Depends(get_current_user),
) -> UserResponse:
    """Return the authenticated user's profile after verifying token validity."""
    return _to_user_response(current_user)


@router.post(
    "/logout",
    response_model=LogoutResponse,
    status_code=status.HTTP_200_OK,
    summary="Invalidate the current user's active session",
)
def logout_account(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LogoutResponse:
    """Increment token_version server-side to invalidate active JWTs for this user."""
    logout_user(db, user=current_user)
    return LogoutResponse(
        logged_out=True,
        message="Logged out successfully.",
    )
