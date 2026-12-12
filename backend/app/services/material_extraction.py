"""PDF and pasted-text extraction, chunking, and local storage helpers."""

from dataclasses import dataclass
from pathlib import Path
import re

import pymupdf

MAX_CHUNK_CHARS = 1200


class MaterialValidationError(Exception):
    """Raised when an uploaded PDF or text payload fails validation or extraction."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True)
class ExtractedChunk:
    """Normalized text chunk with optional 1-based source page number."""

    chunk_index: int
    page_number: int | None
    content: str
    token_count: int


@dataclass(frozen=True)
class PdfExtractionResult:
    """Extracted metadata and page-indexed chunks for a PDF document."""

    page_count: int
    raw_text: str
    chunks: list[ExtractedChunk]


def normalize_text(text: str) -> str:
    """Normalize line endings, trailing spaces, and excessive blank lines."""
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = "\n".join(line.rstrip() for line in cleaned.split("\n"))
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _split_oversized_block(block: str, max_chars: int) -> list[str]:
    """Split a long paragraph along sentence or word boundaries."""
    sentences = re.split(r"(?<=[.!?।])\s+", block)
    pieces: list[str] = []
    current = ""

    for sentence in sentences:
        sentence = sentence.strip()
        if not sentence:
            continue
        if len(sentence) > max_chars:
            if current:
                pieces.append(current)
                current = ""
            words = sentence.split()
            word_buf = ""
            for word in words:
                if len(word) > max_chars:
                    if word_buf:
                        pieces.append(word_buf)
                        word_buf = ""
                    for idx in range(0, len(word), max_chars):
                        pieces.append(word[idx : idx + max_chars])
                elif not word_buf:
                    word_buf = word
                elif len(word_buf) + 1 + len(word) <= max_chars:
                    word_buf = f"{word_buf} {word}"
                else:
                    pieces.append(word_buf)
                    word_buf = word
            if word_buf:
                pieces.append(word_buf)
            continue

        if not current:
            current = sentence
        elif len(current) + 1 + len(sentence) <= max_chars:
            current = f"{current} {sentence}"
        else:
            pieces.append(current)
            current = sentence

    if current:
        pieces.append(current)
    return pieces


def split_text_into_chunks(text: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    """Split normalized text into readable chunks without breaking words."""
    normalized = normalize_text(text)
    if not normalized:
        return []

    paragraphs = [p.strip() for p in normalized.split("\n\n") if p.strip()]
    chunks: list[str] = []
    current = ""

    for paragraph in paragraphs:
        if len(paragraph) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            chunks.extend(_split_oversized_block(paragraph, max_chars))
            continue

        if not current:
            current = paragraph
        elif len(current) + 2 + len(paragraph) <= max_chars:
            current = f"{current}\n\n{paragraph}"
        else:
            chunks.append(current)
            current = paragraph

    if current:
        chunks.append(current)
    return chunks


def extract_pdf_pages(pdf_bytes: bytes) -> PdfExtractionResult:
    """Validate and extract page-numbered text chunks from PDF bytes using PyMuPDF."""
    if not pdf_bytes:
        raise MaterialValidationError(400, "The uploaded PDF file is empty.")

    if b"%PDF-" not in pdf_bytes[:1024]:
        raise MaterialValidationError(
            422,
            "Invalid PDF file. Please upload a valid .pdf document.",
        )

    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise MaterialValidationError(
            422,
            "Could not open the uploaded PDF. The file may be corrupted or invalid.",
        ) from exc

    try:
        if doc.needs_pass:
            raise MaterialValidationError(
                422,
                "Password-protected PDFs are not supported. Please upload an unlocked PDF.",
            )

        total_pages = doc.page_count
        if total_pages == 0:
            raise MaterialValidationError(422, "The uploaded PDF has no pages.")

        page_texts: list[tuple[int, str]] = []
        for page_idx in range(total_pages):
            page = doc.load_page(page_idx)
            extracted = normalize_text(page.get_text("text") or "")
            if extracted:
                page_texts.append((page_idx + 1, extracted))
    finally:
        doc.close()

    if not page_texts:
        raise MaterialValidationError(
            422,
            "No extractable text was found in this PDF. Scanned or image-only PDFs are not supported yet; please upload a text-based PDF or paste your notes.",
        )

    chunks: list[ExtractedChunk] = []
    chunk_index = 0
    for page_number, page_text in page_texts:
        for piece in split_text_into_chunks(page_text):
            chunks.append(
                ExtractedChunk(
                    chunk_index=chunk_index,
                    page_number=page_number,
                    content=piece,
                    token_count=len(piece.split()),
                )
            )
            chunk_index += 1

    raw_text = "\n\n".join(text for _page, text in page_texts)
    return PdfExtractionResult(page_count=total_pages, raw_text=raw_text, chunks=chunks)


def extract_text_chunks(content: str) -> tuple[str, list[ExtractedChunk]]:
    """Normalize pasted notes and split them into indexed chunks."""
    normalized = normalize_text(content)
    if not normalized:
        raise MaterialValidationError(422, "Notes content cannot be empty.")

    pieces = split_text_into_chunks(normalized)
    chunks = [
        ExtractedChunk(
            chunk_index=idx,
            page_number=None,
            content=piece,
            token_count=len(piece.split()),
        )
        for idx, piece in enumerate(pieces)
    ]
    return normalized, chunks


def save_pdf_file(material_id: str, pdf_bytes: bytes, upload_dir: Path) -> Path:
    """Persist validated PDF bytes inside the resolved backend upload directory."""
    resolved_dir = upload_dir.resolve()
    resolved_dir.mkdir(parents=True, exist_ok=True)
    target_path = (resolved_dir / f"{material_id}.pdf").resolve()
    if not target_path.is_relative_to(resolved_dir):
        raise ValueError("Resolved upload path escapes the configured upload directory.")
    target_path.write_bytes(pdf_bytes)
    return target_path


def delete_stored_file(file_path_str: str | None, upload_dir: Path) -> None:
    """Safely delete a stored upload file if it resides inside upload_dir."""
    if not file_path_str:
        return
    resolved_dir = upload_dir.resolve()
    target_path = Path(file_path_str).resolve()
    if target_path.is_relative_to(resolved_dir) and target_path.is_file():
        target_path.unlink()
