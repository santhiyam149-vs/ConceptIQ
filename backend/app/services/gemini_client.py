"""Official Google GenAI SDK wrapper for backend-only Gemini calls."""

import json
from typing import TypeVar

from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import settings

SchemaT = TypeVar("SchemaT", bound=BaseModel)


class GeminiServiceError(Exception):
    """Domain exception mapping Gemini configuration or API failures to safe HTTP errors."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _build_client(api_key: str | None = None) -> genai.Client:
    """Create a configured google-genai Client using backend settings."""
    resolved_key = (api_key if api_key is not None else (settings.gemini_api_key or "")).strip()
    if not resolved_key or resolved_key == "your_gemini_api_key_here":
        raise GeminiServiceError(
            status_code=503,
            detail="Gemini API key is not configured on the server.",
        )

    timeout_ms = max(5_000, settings.gemini_timeout_seconds * 1000)
    return genai.Client(
        api_key=resolved_key,
        http_options=genai_types.HttpOptions(
            timeout=timeout_ms,
            retry_options=genai_types.HttpRetryOptions(
                attempts=2,
                initial_delay=0.5,
                max_delay=1.5,
            ),
        ),
    )


def _map_api_error(exc: genai_errors.APIError) -> GeminiServiceError:
    """Translate google-genai APIError into a safe, user-facing error without leaking secrets."""
    code = getattr(exc, "code", None)
    status_text = str(getattr(exc, "status", "") or "").upper()
    message_lower = str(getattr(exc, "message", "") or str(exc)).lower()

    if code in (401, 403) or "api_key_invalid" in message_lower or "api key not valid" in message_lower or "permission_denied" in status_text or "unauthenticated" in status_text:
        return GeminiServiceError(
            status_code=502,
            detail="AI service authentication failed. Please verify the configured Gemini API key.",
        )

    if code == 400 and ("api key" in message_lower or "invalid argument" in message_lower and "key" in message_lower):
        return GeminiServiceError(
            status_code=502,
            detail="AI service authentication failed. Please verify the configured Gemini API key.",
        )

    if code == 429 or "resource_exhausted" in status_text or "quota" in message_lower or "rate limit" in message_lower:
        return GeminiServiceError(
            status_code=429,
            detail="AI service rate limit or quota exceeded. Please try again shortly.",
        )

    if code == 504 or "deadline_exceeded" in status_text or "timeout" in message_lower:
        return GeminiServiceError(
            status_code=504,
            detail="AI service request timed out. Please try again.",
        )

    if code == 503 or "unavailable" in status_text:
        return GeminiServiceError(
            status_code=503,
            detail="AI service is temporarily busy. Please try again shortly.",
        )

    if code == 404 or "not_found" in status_text:
        return GeminiServiceError(
            status_code=502,
            detail="Configured Gemini model is unavailable or not found.",
        )

    return GeminiServiceError(
        status_code=502,
        detail="AI service is temporarily unavailable. Please try again.",
    )


def generate_structured_json(
    *,
    system_instruction: str,
    prompt: str,
    response_schema: type[SchemaT],
    temperature: float = 0.2,
    model_name: str | None = None,
    api_key: str | None = None,
) -> SchemaT:
    """Invoke Gemini to produce a validated Pydantic structured JSON response."""
    client = _build_client(api_key=api_key)
    selected_model = (model_name or settings.gemini_model).strip()

    config = genai_types.GenerateContentConfig(
        system_instruction=system_instruction,
        temperature=temperature,
        response_mime_type="application/json",
        response_schema=response_schema,
    )

    try:
        response = client.models.generate_content(
            model=selected_model,
            contents=prompt,
            config=config,
        )
    except genai_errors.APIError as exc:
        raise _map_api_error(exc) from exc
    except (httpx.TimeoutException, TimeoutError) as exc:
        raise GeminiServiceError(
            status_code=504,
            detail="AI service request timed out. Please try again.",
        ) from exc
    except Exception as exc:
        msg = str(exc).lower()
        if "timed out" in msg or "timeout" in msg:
            raise GeminiServiceError(
                status_code=504,
                detail="AI service request timed out. Please try again.",
            ) from exc
        raise GeminiServiceError(
            status_code=502,
            detail="Failed to communicate with the AI service.",
        ) from exc
    finally:
        close_fn = getattr(client, "close", None)
        if callable(close_fn):
            try:
                close_fn()
            except Exception:
                pass

    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, response_schema):
        return parsed

    raw_text = (getattr(response, "text", None) or "").strip()
    if not raw_text:
        raise GeminiServiceError(
            status_code=502,
            detail="AI service returned an empty response.",
        )

    try:
        data = json.loads(raw_text)
        return response_schema.model_validate(data)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise GeminiServiceError(
            status_code=502,
            detail="AI service returned an unexpected response format.",
        ) from exc
