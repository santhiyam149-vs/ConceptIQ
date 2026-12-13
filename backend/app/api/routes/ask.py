"""API route for source-grounded Ask Your Notes conversations."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.base import ensure_utc
from app.models.user import User
from app.schemas.ask import AskCitationResponse, AskRequest, AskResponse
from app.services.ask_notes import AskNotesError, ask_from_notes
from app.services.gemini_client import GeminiServiceError
from app.services.retrieval import RetrievalError

router = APIRouter(prefix="/ask", tags=["Ask"])


@router.post(
    "",
    response_model=AskResponse,
    status_code=status.HTTP_200_OK,
    summary="Ask a question grounded strictly in a selected study material",
)
def ask_notes_endpoint(
    payload: AskRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AskResponse:
    """Retrieve grounded passages for the authenticated user, answer in EN/HI, and persist turns."""
    history_pairs = [(t.question, t.answer) for t in payload.conversation_history]
    try:
        result = ask_from_notes(
            db,
            user_id=current_user.id,
            material_id=payload.material_id,
            topic_id=payload.topic_id,
            conversation_id=payload.conversation_id,
            question=payload.question,
            language=payload.language,
            client_history=history_pairs,
        )
    except (AskNotesError, RetrievalError, GeminiServiceError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    msg = result.assistant_message
    return AskResponse(
        conversation_id=result.conversation.id,
        message_id=msg.id,
        material_id=result.conversation.material_id,
        topic_id=payload.topic_id if payload.topic_id is not None else result.conversation.topic_id,
        topic_name=result.topic_name,
        covered=result.covered,
        message=result.out_of_material_message,
        answer=msg.content if result.covered else "",
        citations=[
            AskCitationResponse(
                chunk_id=cit.chunk_id,
                quote=cit.quote,
                supporting_quote=cit.quote,
                source_reference=cit.source_reference,
                page_number=cit.page_number,
            )
            for cit in result.citations
        ],
        language=msg.language,  # type: ignore[arg-type]
        created_at=ensure_utc(msg.created_at),  # type: ignore[arg-type]
    )
