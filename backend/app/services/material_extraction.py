"""PDF and pasted-text extraction, chunking, and local storage helpers."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import re
from typing import TYPE_CHECKING

import pymupdf

if TYPE_CHECKING:
    from app.models.material import StudyMaterial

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


_UNICODE_LIGATURE_MAP = str.maketrans(
    {
        "\ufb00": "ff",
        "\ufb01": "fi",
        "\ufb02": "fl",
        "\ufb03": "ffi",
        "\ufb04": "ffl",
        "\ufb05": "st",  # LATIN SMALL LIGATURE LONG S T
        "\ufb06": "st",
        "\uf0b7": "•",
    }
)

_CID_LIGATURE_CODEPOINTS: dict[int, str] = {
    0x019F: "ti",  # Unmapped Calibri GID 0x019F (Ɵ)
    0x014C: "ft",  # Unmapped Calibri GID 0x014C (Ō)
    0x01A9: "tt",  # Unmapped Calibri GID 0x01A9 (Ʃ)
    0x019E: "tf",  # Unmapped Calibri GID 0x019E (ƞ)
}

_CID_LIGATURE_RE = re.compile(
    r"(?<=[A-Za-z])([\u019f\u014c\u01a9\u019e])|([\u019f\u014c\u01a9\u019e])(?=[A-Za-z])"
)

_BFCHAR_BLOCK_RE = re.compile(r"beginbfchar(.*?)endbfchar", flags=re.S)
_BFRANGE_BLOCK_RE = re.compile(r"beginbfrange(.*?)endbfrange", flags=re.S)
_HEX_PAIR_RE = re.compile(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>")
_BFRANGE_ARRAY_RE = re.compile(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[(.*?)\]", flags=re.S)
_BFRANGE_OFFSET_RE = re.compile(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>")
_HEX_TOKEN_RE = re.compile(r"<([0-9A-Fa-f]+)>")


def _decode_cmap_unicode_hex(dst_hex: str) -> list[int]:
    """Decode a ToUnicode hex destination string into Unicode codepoints."""
    cleaned = dst_hex.strip()
    if not cleaned:
        return []
    if len(cleaned) >= 4 and len(cleaned) % 4 == 0:
        try:
            text = bytes.fromhex(cleaned).decode("utf-16-be", errors="ignore")
            return [ord(ch) for ch in text]
        except ValueError:
            pass
    try:
        return [int(cleaned, 16)]
    except ValueError:
        return []


def _parse_tounicode_codepoints(cmap_text: str) -> tuple[set[int], set[int]]:
    """Extract mapped source CIDs and target Unicode codepoints from a ToUnicode CMap."""
    src_cids: set[int] = set()
    dst_codepoints: set[int] = set()

    for block in _BFCHAR_BLOCK_RE.findall(cmap_text):
        for src_hex, dst_hex in _HEX_PAIR_RE.findall(block):
            src_cids.add(int(src_hex, 16))
            dst_codepoints.update(_decode_cmap_unicode_hex(dst_hex))

    for block in _BFRANGE_BLOCK_RE.findall(cmap_text):
        stripped = _BFRANGE_ARRAY_RE.sub(
            lambda m: "",
            block,
        )
        for s_hex, e_hex, array_body in _BFRANGE_ARRAY_RE.findall(block):
            s_val, e_val = int(s_hex, 16), int(e_hex, 16)
            if 0 <= e_val - s_val <= 65535:
                src_cids.update(range(s_val, e_val + 1))
            for d_hex in _HEX_TOKEN_RE.findall(array_body):
                dst_codepoints.update(_decode_cmap_unicode_hex(d_hex))

        for s_hex, e_hex, dst_hex in _BFRANGE_OFFSET_RE.findall(stripped):
            s_val, e_val = int(s_hex, 16), int(e_hex, 16)
            if 0 <= e_val - s_val <= 65535:
                src_cids.update(range(s_val, e_val + 1))
                dst_list = _decode_cmap_unicode_hex(dst_hex)
                if len(dst_list) == 1:
                    base = dst_list[0]
                    dst_codepoints.update(range(base, base + (e_val - s_val) + 1))
                else:
                    dst_codepoints.update(dst_list)

    return src_cids, dst_codepoints


def _font_missing_cid_repairs(
    doc: pymupdf.Document,
    font_xref: int,
    encoding: str,
    font_cache: dict[int, dict[str, str]],
) -> dict[str, str]:
    """Return unmapped CID ligature repairs only when an Identity-H font omits their ToUnicode mappings."""
    cached = font_cache.get(font_xref)
    if cached is not None:
        return cached

    if "identity-h" not in (encoding or "").lower():
        font_cache[font_xref] = {}
        return {}

    try:
        xref_obj = doc.xref_object(font_xref, compressed=False)
    except Exception:
        font_cache[font_xref] = {}
        return {}

    to_unicode_match = re.search(r"/ToUnicode\s+(\d+)\s+0\s+R", xref_obj)
    if to_unicode_match:
        try:
            tu_bytes = doc.xref_stream(int(to_unicode_match.group(1)))
            src_cids, dst_codepoints = _parse_tounicode_codepoints(
                tu_bytes.decode("latin1", errors="replace")
            )
        except Exception:
            font_cache[font_xref] = {}
            return {}
        repairs = {
            chr(cid): rep
            for cid, rep in _CID_LIGATURE_CODEPOINTS.items()
            if cid not in src_cids and cid not in dst_codepoints
        }
    elif re.search(r"/CIDToGIDMap\s*/Identity\b", xref_obj):
        repairs = {chr(cid): rep for cid, rep in _CID_LIGATURE_CODEPOINTS.items()}
    else:
        repairs = {}

    font_cache[font_xref] = repairs
    return repairs


def _repair_cid_chars_in_text(
    text: str,
    allowed_repairs: dict[str, str],
    per_char_repairs: list[dict[str, str]] | None = None,
) -> str:
    """Restore unmapped CID ligature characters within ASCII letter words for verified fonts only."""
    if not text or (not allowed_repairs and not per_char_repairs):
        return text

    def _sub(match: re.Match[str]) -> str:
        group_idx = 1 if match.group(1) is not None else 2
        char = match.group(group_idx)
        pos = match.start(group_idx)
        char_map = per_char_repairs[pos] if per_char_repairs is not None else allowed_repairs
        replacement = char_map.get(char)
        if not replacement:
            return char
        left_upper = pos > 0 and text[pos - 1].isupper()
        right_upper = (pos + 1) < len(text) and text[pos + 1].isupper()
        if left_upper and right_upper:
            return replacement.upper()
        return replacement

    return _CID_LIGATURE_RE.sub(_sub, text)


def _extract_page_text_with_font_cid_repair(
    doc: pymupdf.Document,
    page: pymupdf.Page,
    font_cache: dict[int, dict[str, str]],
) -> str:
    """Extract readable page text, applying CID ligature fixes strictly to affected Identity-H spans."""
    font_map_by_name: dict[str, dict[str, str]] = {}
    has_affected_font = False
    for font_entry in page.get_fonts(full=True):
        font_xref = int(font_entry[0])
        basefont = str(font_entry[3] or "")
        pdf_name = str(font_entry[4] or "")
        encoding = str(font_entry[5] or "")
        repairs = _font_missing_cid_repairs(doc, font_xref, encoding, font_cache)
        if repairs:
            has_affected_font = True
        if basefont:
            font_map_by_name[basefont] = repairs
            if "+" in basefont:
                prefix, suffix = basefont.split("+", 1)
                if len(prefix) == 6 and prefix.isalpha() and prefix.isupper() and suffix:
                    font_map_by_name[suffix] = repairs
        if pdf_name:
            font_map_by_name[pdf_name] = repairs

    if not has_affected_font:
        return normalize_text(page.get_text("text") or "")

    page_dict = page.get_text("dict")
    blocks_out: list[str] = []
    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        lines_out: list[str] = []
        for line in block.get("lines", []):
            line_parts: list[str] = []
            char_repairs: list[dict[str, str]] = []
            line_has_repairs = False
            for span in line.get("spans", []):
                span_text = span.get("text", "")
                if not span_text:
                    continue
                span_font = str(span.get("font") or "")
                repairs = font_map_by_name.get(span_font, {})
                if repairs:
                    line_has_repairs = True
                line_parts.append(span_text)
                char_repairs.extend([repairs] * len(span_text))
            raw_line = "".join(line_parts)
            if line_has_repairs and len(char_repairs) == len(raw_line):
                raw_line = _repair_cid_chars_in_text(raw_line, {}, char_repairs)
            lines_out.append(raw_line)
        if lines_out:
            blocks_out.append("\n".join(lines_out))

    return normalize_text("\n\n".join(blocks_out))


@lru_cache(maxsize=64)
def _cached_pdf_missing_cid_items(
    resolved_path: str,
    mtime_ns: int,
    file_size: int,
) -> tuple[tuple[str, str], ...]:
    """Inspect a stored PDF's Identity-H fonts once and cache any confirmed unmapped CID repairs."""
    _ = (mtime_ns, file_size)
    combined: dict[str, str] = {}
    doc = pymupdf.open(resolved_path)
    try:
        font_cache: dict[int, dict[str, str]] = {}
        for page_idx in range(doc.page_count):
            page = doc.load_page(page_idx)
            for font_entry in page.get_fonts(full=True):
                repairs = _font_missing_cid_repairs(
                    doc,
                    int(font_entry[0]),
                    str(font_entry[5] or ""),
                    font_cache,
                )
                combined.update(repairs)
    finally:
        doc.close()
    return tuple(sorted(combined.items()))


def get_pdf_missing_cid_repairs(file_path_str: str | None) -> dict[str, str]:
    """Return confirmed Identity-H missing-ToUnicode CID repairs for an on-disk PDF, else empty dict."""
    if not file_path_str:
        return {}
    try:
        path = Path(file_path_str).resolve()
        if not path.is_file():
            return {}
        stat = path.stat()
        items = _cached_pdf_missing_cid_items(str(path), stat.st_mtime_ns, stat.st_size)
        return dict(items)
    except Exception:
        return {}


def normalize_text(text: str) -> str:
    """Normalize standard Unicode ligatures, PUA bullets, line endings, and excessive blank lines."""
    cleaned = text.translate(_UNICODE_LIGATURE_MAP)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = "\n".join(line.rstrip() for line in cleaned.split("\n"))
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def normalize_stored_chunk_text(
    text: str,
    *,
    material: "StudyMaterial | None" = None,
) -> str:
    """Normalize stored chunk text, applying CID fallback repair only when verified by its PDF fonts."""
    cleaned = normalize_text(text)
    if (
        material is None
        or material.source_type != "pdf"
        or not material.file_path
    ):
        return cleaned

    pdf_repairs = get_pdf_missing_cid_repairs(material.file_path)
    if not pdf_repairs:
        return cleaned
    return _repair_cid_chars_in_text(cleaned, pdf_repairs)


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
        font_cache: dict[int, dict[str, str]] = {}
        for page_idx in range(total_pages):
            page = doc.load_page(page_idx)
            extracted = _extract_page_text_with_font_cid_repair(doc, page, font_cache)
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
