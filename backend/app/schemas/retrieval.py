"""Pydantic schemas for BM25 source-grounded passage retrieval."""

from pydantic import BaseModel, Field, field_validator


class RetrievalSearchRequest(BaseModel):
    """Request payload for BM25 passage retrieval within a study material."""

    material_id: str = Field(..., min_length=1, max_length=36)
    query: str = Field(..., min_length=1, max_length=1000)
    topic_id: str | None = Field(default=None, max_length=36)
    top_k: int = Field(default=5, ge=1, le=20)

    @field_validator("material_id", "query", mode="before")
    @classmethod
    def strip_required_text(cls, value: object) -> object:
        """Trim surrounding whitespace."""
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("topic_id", mode="before")
    @classmethod
    def normalize_optional_topic_id(cls, value: object) -> object:
        """Convert empty topic_id strings to None."""
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value


class RetrievedPassageResponse(BaseModel):
    """Single source-grounded passage with provenance metadata."""

    chunk_id: str
    material_id: str
    material_title: str
    chunk_index: int
    page_number: int | None = None
    score: float
    matched_terms: list[str]
    content: str


class RetrievalSearchResponse(BaseModel):
    """Grounded BM25 retrieval response including out-of-material indicators."""

    material_id: str
    topic_id: str | None = None
    query: str
    has_evidence: bool
    grounded: bool
    message: str | None = None
    results: list[RetrievedPassageResponse]
