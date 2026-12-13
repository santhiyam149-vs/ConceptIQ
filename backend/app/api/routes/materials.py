"""API routes for uploading, listing, viewing, and deleting study materials."""

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.base import generate_uuid
from app.models.material import MaterialChunk, StudyMaterial
from app.models.user import User
from app.schemas.material import (
    MaterialDeleteResponse,
    MaterialDetailResponse,
    MaterialListResponse,
    MaterialResponse,
    TextMaterialCreate,
)
from app.services.material_extraction import (
    MaterialValidationError,
    delete_stored_file,
    extract_pdf_pages,
    extract_text_chunks,
    save_pdf_file,
)

router = APIRouter(prefix="/materials", tags=["Materials"])

ALLOWED_LANGUAGES = {"en", "hi"}
ALLOWED_PDF_CONTENT_TYPES = {
    "",
    "application/pdf",
    "application/x-pdf",
    "application/octet-stream",
}
READ_CHUNK_BYTES = 1024 * 1024  # 1 MiB


def _escape_like(value: str) -> str:
    """Escape SQL LIKE wildcard characters in user search queries."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _read_upload_with_limit(file: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded file bytes incrementally while enforcing max_bytes."""
    chunks: list[bytes] = []
    total_size = 0
    while True:
        chunk = await file.read(READ_CHUNK_BYTES)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"PDF file must be {settings.max_upload_size_mb} MB or smaller.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _validate_title_and_language(title: str, language: str) -> tuple[str, str]:
    """Normalize and validate material title and language code."""
    clean_title = title.strip()
    if len(clean_title) < 3 or len(clean_title) > 255:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Document title must be between 3 and 255 characters.",
        )

    clean_language = language.strip().lower()
    if clean_language not in ALLOWED_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Language must be either 'en' or 'hi'.",
        )
    return clean_title, clean_language


@router.post(
    "/upload",
    response_model=MaterialDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload and extract a PDF study material",
)
async def upload_pdf_material(
    file: UploadFile = File(...),
    title: str = Form(...),
    language: str = Form("en"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MaterialDetailResponse:
    """Validate an uploaded PDF, extract page-numbered text via PyMuPDF, and persist it."""
    try:
        clean_title, clean_language = _validate_title_and_language(title, language)

        original_name = Path(file.filename or "").name
        content_type = (file.content_type or "").split(";")[0].strip().lower()
        if not original_name.lower().endswith(".pdf"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Please upload a valid PDF (.pdf) file.",
            )
        if content_type not in ALLOWED_PDF_CONTENT_TYPES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Unsupported file content type. Please upload a PDF file.",
            )

        pdf_bytes = await _read_upload_with_limit(file, settings.max_upload_bytes)
        try:
            extraction = extract_pdf_pages(pdf_bytes)
        except MaterialValidationError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

        material_id = generate_uuid()
        saved_path = save_pdf_file(material_id, pdf_bytes, settings.resolved_upload_dir)

        material = StudyMaterial(
            id=material_id,
            user_id=current_user.id,
            title=clean_title,
            source_type="pdf",
            language=clean_language,
            file_name=original_name or f"{material_id}.pdf",
            file_path=str(saved_path),
            raw_text=extraction.raw_text,
            summary=None,
            page_count=extraction.page_count,
            chunk_count=len(extraction.chunks),
            status="ready",
        )
        material.chunks = [
            MaterialChunk(
                chunk_index=chunk.chunk_index,
                page_number=chunk.page_number,
                section_title=None,
                content=chunk.content,
                token_count=chunk.token_count,
            )
            for chunk in extraction.chunks
        ]

        try:
            db.add(material)
            db.commit()
            db.refresh(material)
        except Exception:
            db.rollback()
            delete_stored_file(str(saved_path), settings.resolved_upload_dir)
            raise

        return MaterialDetailResponse.model_validate(material)
    finally:
        await file.close()


@router.post(
    "/text",
    response_model=MaterialDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Save pasted notes as a study material",
)
def create_text_material(
    payload: TextMaterialCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MaterialDetailResponse:
    """Validate pasted study notes, chunk content, and persist them in SQLite."""
    if len(payload.content) > settings.max_text_length:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Notes content must be {settings.max_text_length} characters or fewer.",
        )

    try:
        normalized_text, extracted_chunks = extract_text_chunks(payload.content)
    except MaterialValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    material = StudyMaterial(
        id=generate_uuid(),
        user_id=current_user.id,
        title=payload.title,
        source_type="text",
        language=payload.language,
        file_name=None,
        file_path=None,
        raw_text=normalized_text,
        summary=None,
        page_count=None,
        chunk_count=len(extracted_chunks),
        status="ready",
    )
    material.chunks = [
        MaterialChunk(
            chunk_index=chunk.chunk_index,
            page_number=None,
            section_title=None,
            content=chunk.content,
            token_count=chunk.token_count,
        )
        for chunk in extracted_chunks
    ]

    db.add(material)
    db.commit()
    db.refresh(material)
    return MaterialDetailResponse.model_validate(material)


@router.get(
    "",
    response_model=MaterialListResponse,
    summary="List stored study materials",
)
def list_materials(
    search: str | None = Query(default=None, description="Case-insensitive title search"),
    language: str | None = Query(default=None, description="Filter by language ('en' or 'hi')"),
    source_type: str | None = Query(default=None, description="Filter by source_type ('pdf' or 'text')"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MaterialListResponse:
    """Return stored study materials owned by the authenticated user."""
    stmt = select(StudyMaterial).where(StudyMaterial.user_id == current_user.id)

    if search and search.strip():
        escaped = _escape_like(search.strip())
        stmt = stmt.where(StudyMaterial.title.ilike(f"%{escaped}%", escape="\\"))

    if language and language.strip().lower() not in ("", "all"):
        clean_lang = language.strip().lower()
        if clean_lang not in ALLOWED_LANGUAGES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Language filter must be 'en', 'hi', or 'all'.",
            )
        stmt = stmt.where(StudyMaterial.language == clean_lang)

    if source_type and source_type.strip().lower() not in ("", "all"):
        clean_type = source_type.strip().lower()
        if clean_type not in ("pdf", "text"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Source type filter must be 'pdf', 'text', or 'all'.",
            )
        stmt = stmt.where(StudyMaterial.source_type == clean_type)

    stmt = stmt.order_by(StudyMaterial.created_at.desc())
    materials = list(db.scalars(stmt).all())
    items = [MaterialResponse.model_validate(item) for item in materials]
    return MaterialListResponse(items=items, total=len(items))


@router.get(
    "/{material_id}",
    response_model=MaterialDetailResponse,
    summary="Get study material details",
)
def get_material_detail(
    material_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MaterialDetailResponse:
    """Return a single owned study material and its extracted chunks."""
    stmt = (
        select(StudyMaterial)
        .options(selectinload(StudyMaterial.chunks))
        .where(
            StudyMaterial.id == material_id,
            StudyMaterial.user_id == current_user.id,
        )
    )
    material = db.scalar(stmt)
    if material is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Study material not found.",
        )
    return MaterialDetailResponse.model_validate(material)


@router.delete(
    "/{material_id}",
    response_model=MaterialDeleteResponse,
    summary="Delete a study material and all associated records",
)
def delete_material(
    material_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MaterialDeleteResponse:
    """Delete an owned study material, cascading to child DB records and removing stored uploads."""
    material = db.scalar(
        select(StudyMaterial).where(
            StudyMaterial.id == material_id,
            StudyMaterial.user_id == current_user.id,
        )
    )
    if material is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Study material not found.",
        )

    stored_file_path = material.file_path
    db.delete(material)
    db.commit()
    delete_stored_file(stored_file_path, settings.resolved_upload_dir)
    return MaterialDeleteResponse(deleted=True, id=material_id)
