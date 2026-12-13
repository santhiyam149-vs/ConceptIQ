"""Pydantic schemas for user registration, login, session info, and logout."""

import re

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.material import UTCDatetime

_EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")


class RegisterRequest(BaseModel):
    """Request payload for creating a new learner account."""

    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=254)
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=1, max_length=128)

    @field_validator("full_name", mode="before")
    @classmethod
    def validate_full_name(cls, value: object) -> object:
        """Trim surrounding whitespace and reject blank names."""
        if isinstance(value, str):
            cleaned = " ".join(value.split())
            if len(cleaned) < 2:
                raise ValueError("Full name must be at least 2 characters.")
            return cleaned
        return value

    @field_validator("email", mode="before")
    @classmethod
    def validate_email(cls, value: object) -> object:
        """Normalize email to lowercase and validate address format."""
        if isinstance(value, str):
            cleaned = value.strip().lower()
            if len(cleaned) > 254 or not _EMAIL_RE.match(cleaned):
                raise ValueError("Please enter a valid email address.")
            return cleaned
        return value

    @field_validator("password")
    @classmethod
    def validate_password_strength(cls, value: str) -> str:
        """Enforce minimum password strength without blocking natural passphrases."""
        if not value.strip():
            raise ValueError("Password cannot be empty or whitespace only.")
        has_letter = any(ch.isalpha() for ch in value)
        has_digit = any(ch.isdigit() for ch in value)
        if not (has_letter and has_digit):
            raise ValueError("Password must be at least 8 characters and include a letter and a number.")
        return value

    @model_validator(mode="after")
    def validate_passwords_match(self) -> "RegisterRequest":
        """Ensure password and confirm_password match."""
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match.")
        return self


class LoginRequest(BaseModel):
    """Request payload for email + password authentication."""

    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_login_email(cls, value: object) -> object:
        """Trim and lowercase email for case-insensitive lookup."""
        if isinstance(value, str):
            cleaned = value.strip().lower()
            if not _EMAIL_RE.match(cleaned):
                raise ValueError("Please enter a valid email address.")
            return cleaned
        return value


class UserResponse(BaseModel):
    """Public learner profile returned by auth endpoints (never exposes secrets)."""

    id: str
    full_name: str
    email: str
    created_at: UTCDatetime


class RegisterResponse(BaseModel):
    """Response returned after successful registration."""

    message: str
    user: UserResponse


class AuthTokenResponse(BaseModel):
    """Bearer JWT response returned after successful login."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse


class LogoutResponse(BaseModel):
    """Confirmation returned after server-side session invalidation."""

    logged_out: bool = True
    message: str
