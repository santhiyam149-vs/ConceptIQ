"""API route for source-grounded BM25 retrieval over study material chunks."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.retrieval import (
    RetrievalSearchRequest,
    RetrievalSearchResponse,
    RetrievedPassageResponse,
)
from app.services.gemini_client import GeminiServiceError
from app.services.retrieval import RetrievalError, search_material_chunks

router = APIRouter(prefix="/retrieval", tags=["Retrieval"])


@router.post(
    "/search",
    response_model=RetrievalSearchResponse,
    summary="Retrieve relevant passages from a material using BM25",
)
def search_material(
    payload: RetrievalSearchRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RetrievalSearchResponse:
    """Search chunks belonging strictly to the authenticated user's material via BM25."""
    try:
        result = search_material_chunks(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            query=payload.query,
            topic_id=payload.topic_id,
            top_k=payload.top_k,
        )
    except (RetrievalError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return RetrievalSearchResponse(
        material_id=result.material_id,
        topic_id=result.topic_id,
        query=result.query,
        has_evidence=result.has_evidence,
        grounded=result.grounded,
        message=result.message,
        results=[
            RetrievedPassageResponse(
                chunk_id=item.chunk_id,
                material_id=item.material_id,
                material_title=item.material_title,
                chunk_index=item.chunk_index,
                page_number=item.page_number,
                score=item.score,
                matched_terms=item.matched_terms,
                content=item.content,
            )
            for item in result.results
        ],
    )
