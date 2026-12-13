"""BM25-based source-grounded passage retrieval over stored material chunks.

Evidence gating thresholds:
- Single-content-term queries (after stopword and framing-word filtering): require 1 matched
  term and BM25 score > MIN_BM25_SCORE (0.1), preserving valid short lookups (e.g., "RuBisCO",
  "Explain glycolysis").
- Multi-term queries (>= 2 unique content terms): require at least MIN_MULTI_TERM_MATCHES (2)
  and query-term coverage >= MIN_MULTI_TERM_COVERAGE (0.5) in a passage, plus BM25 score >
  MIN_BM25_SCORE. This prevents unrelated/misleading queries that share only a single domain
  keyword (e.g., "photosynthesis on Mars") from passing as grounded evidence.
"""

from dataclasses import dataclass
import re

from pydantic import BaseModel, Field
from rank_bm25 import BM25Okapi, BM25Plus
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.material import MaterialChunk, StudyMaterial
from app.models.topic import Topic
from app.services.gemini_client import GeminiServiceError, generate_structured_json

MIN_BM25_SCORE = 0.1
MIN_MULTI_TERM_MATCHES = 2
MIN_MULTI_TERM_COVERAGE = 0.5

ENGLISH_STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
        "can", "could", "did", "do", "does", "doing", "done", "for", "from",
        "had", "has", "have", "having", "he", "her", "here", "hers", "him",
        "his", "how", "i", "if", "in", "into", "is", "it", "its", "may", "me",
        "might", "more", "most", "must", "my", "no", "not", "of", "on", "or",
        "our", "ours", "out", "over", "should", "so", "some", "such", "than",
        "that", "the", "their", "theirs", "them", "then", "there", "these",
        "they", "this", "those", "through", "to", "too", "under", "up", "very",
        "was", "we", "were", "what", "when", "where", "which", "while", "who",
        "whom", "why", "will", "with", "would", "you", "your", "yours",
    }
)

HINDI_STOPWORDS = frozenset(
    {
        "और", "का", "की", "के", "को", "क्या", "क्यों", "कैसे", "कब", "कहाँ",
        "कि", "किस", "किसी", "कुछ", "गया", "गई", "गये", "था", "थी",
        "थे", "दो", "न", "नहीं", "ने", "पर", "भी", "में", "यह", "यहाँ", "ये",
        "रहा", "रही", "रहे", "ले", "वह", "वहाँ", "वे", "सकता", "सकती", "सकते",
        "से", "है", "हैं", "हूँ", "हो", "होता", "होती", "होते", "होना", "एक",
    }
)

# Question-framing words stripped ONLY from queries (when domain terms remain) so short
# instructional queries like "Explain glycolysis" or "How does RuBisCO work?" stay valid.
QUERY_FRAMING_WORDS = frozenset(
    {
        "explain", "define", "describe", "summarize", "summarise", "list", "tell",
        "give", "state", "meaning", "definition", "overview", "details", "detail",
        "summary", "notes", "work", "works", "happen", "happens", "occur", "occurs",
        "mean", "means", "समझाएं", "समझाइए", "बताएं", "बताइए", "परिभाषा", "संक्षेप",
    }
)

PROTECTED_ASCII_WORDS = frozenset(
    {
        "atlas", "bias", "chaos", "ethos", "genetics", "lens", "mars",
        "mathematics", "news", "physics", "politics", "series", "species",
    }
)
PROTECTED_ASCII_ENDINGS = ("ss", "us", "is", "as", "os", "ics", "ous")

ALL_STOPWORDS = ENGLISH_STOPWORDS | HINDI_STOPWORDS
TOKEN_PATTERN = re.compile(r"[\w\u0900-\u097F]+")


class RetrievalError(Exception):
    """Raised when retrieval inputs reference missing or mismatched resources."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class _QueryTranslationPayload(BaseModel):
    translated_query: str = ""
    core_terms: list[str] = Field(default_factory=list)


@dataclass(frozen=True)
class RetrievedPassage:
    """Relevance-ranked chunk with strict material and page-number provenance."""

    chunk_id: str
    material_id: str
    material_title: str
    chunk_index: int
    page_number: int | None
    score: float
    matched_terms: list[str]
    content: str


@dataclass(frozen=True)
class RetrievalResult:
    """Grounded retrieval output with honest out-of-material detection."""

    material_id: str
    topic_id: str | None
    query: str
    has_evidence: bool
    grounded: bool
    message: str | None
    results: list[RetrievedPassage]


def _normalize_token(token: str) -> str:
    """Safely normalize regular ASCII plurals while protecting short/non-plural words and Hindi."""
    if not token.isascii():
        return token
    if len(token) < 5 or token in PROTECTED_ASCII_WORDS or token.endswith(PROTECTED_ASCII_ENDINGS):
        return token
    if len(token) >= 6 and token.endswith("ies"):
        return f"{token[:-3]}y"
    if len(token) >= 6 and token.endswith(("sses", "ches", "shes", "xes", "zzes")):
        return token[:-2]
    if token.endswith("s"):
        return token[:-1]
    return token


def tokenize_text(text: str, *, is_query: bool = False) -> list[str]:
    """Tokenize English and Hindi text, filtering stopwords (and query framing words)."""
    raw_tokens = [m.group(0).casefold() for m in TOKEN_PATTERN.finditer(text)]
    base_tokens = [_normalize_token(tok) for tok in raw_tokens if tok not in ALL_STOPWORDS]
    if not base_tokens:
        base_tokens = [_normalize_token(tok) for tok in raw_tokens]

    if is_query and base_tokens:
        content_tokens = [tok for tok in base_tokens if tok not in QUERY_FRAMING_WORDS]
        if content_tokens:
            return content_tokens
    return base_tokens


def _has_sufficient_evidence(
    *,
    matched_count: int,
    unique_query_len: int,
    bm25_score: float,
) -> bool:
    """Determine whether a chunk satisfies relevance and query-coverage thresholds."""
    if matched_count == 0 or bm25_score < MIN_BM25_SCORE:
        return False
    if unique_query_len <= 1:
        return True
    coverage = matched_count / unique_query_len
    return matched_count >= MIN_MULTI_TERM_MATCHES and coverage >= MIN_MULTI_TERM_COVERAGE


def _scope_chunks_to_topic(
    chunks: list[MaterialChunk],
    topic: Topic,
) -> list[MaterialChunk]:
    """Restrict candidate chunks strictly to the requested topic's verified provenance."""
    # 1. PDF materials with verified page bounds: strictly restrict to those pages (no fallback).
    allowed_pages: set[int] = set()
    if topic.source_page_start is not None and topic.source_page_end is not None:
        allowed_pages.update(range(topic.source_page_start, topic.source_page_end + 1))
    elif topic.source_page_start is not None:
        allowed_pages.add(topic.source_page_start)
    elif topic.source_page_end is not None:
        allowed_pages.add(topic.source_page_end)

    for sub in topic.subtopics:
        if sub.page_number is not None:
            allowed_pages.add(sub.page_number)

    if allowed_pages:
        return [c for c in chunks if c.page_number in allowed_pages]

    # 2. Pasted text (or topics with verified chunk IDs): strictly restrict to verified chunk IDs.
    verified_chunk_ids: set[str] = set(topic.source_chunk_ids or [])
    for sub in topic.subtopics:
        if sub.source_chunk_ids:
            verified_chunk_ids.update(sub.source_chunk_ids)

    if verified_chunk_ids:
        return [c for c in chunks if c.id in verified_chunk_ids]

    # 3. Legacy fallback when neither page bounds nor source_chunk_ids exist: BM25 topic match.
    topic_text_parts = [topic.name, topic.summary or ""]
    for sub in topic.subtopics:
        topic_text_parts.append(sub.name)

    topic_tokens = tokenize_text(" ".join(topic_text_parts), is_query=True)
    topic_token_set = set(topic_tokens)
    if not topic_token_set:
        return []

    chunk_token_lists = [tokenize_text(c.content) for c in chunks]
    non_empty = [(c, toks) for c, toks in zip(chunks, chunk_token_lists) if toks]
    if not non_empty:
        return []

    docs_chunks = [pair[0] for pair in non_empty]
    docs_tokens = [pair[1] for pair in non_empty]
    scorer = BM25Okapi(docs_tokens) if len(docs_tokens) >= 3 else BM25Plus(docs_tokens)
    scores = scorer.get_scores(topic_tokens)

    min_topic_matches = 2 if len(topic_token_set) >= 2 else 1
    scoped: list[MaterialChunk] = []
    for chunk, toks, score in zip(docs_chunks, docs_tokens, scores):
        overlap = len(topic_token_set & set(toks))
        if overlap >= min_topic_matches and float(score) >= MIN_BM25_SCORE:
            scoped.append(chunk)
    return scoped


def _contains_devanagari(text: str) -> bool:
    """Return True if text contains Hindi Devanagari script."""
    return bool(re.search(r"[\u0900-\u097F]", text or ""))


def _contains_ascii_letters(text: str) -> bool:
    """Return True if text contains Latin ASCII letters."""
    return bool(re.search(r"[A-Za-z]", text or ""))


def _translate_cross_lingual_query(
    query: str,
    *,
    target_language: str,
) -> list[str]:
    """Translate query concisely into target_language to bridge EN/HI BM25 lookup without broadening scope."""
    target_label = "Hindi (Devanagari script)" if target_language == "hi" else "English"
    system_instruction = (
        "You translate search queries faithfully for academic document retrieval. "
        "Translate ONLY the concepts explicitly asked in the query into the target language. "
        "Never add unrelated topics or broaden an out-of-scope query."
    )
    prompt = (
        f"Translate this student search query into concise {target_label} keywords for document search.\n"
        f"Original Query: {query}\n\n"
        "Return:\n"
        f"- `translated_query`: direct natural translation in {target_label}\n"
        f"- `core_terms`: 1-4 core technical/content nouns directly present in the query in {target_label}"
    )
    payload = generate_structured_json(
        system_instruction=system_instruction,
        prompt=prompt,
        response_schema=_QueryTranslationPayload,
        temperature=0.0,
    )
    translated = payload.translated_query.strip()
    if translated:
        tokens = tokenize_text(translated, is_query=True)
        if tokens:
            return tokens
    fallback_joined = " ".join(t.strip() for t in payload.core_terms if t and t.strip())
    return tokenize_text(fallback_joined, is_query=True) if fallback_joined else []


def _score_bm25_candidates(
    scorer: BM25Okapi | BM25Plus,
    docs_chunks: list[MaterialChunk],
    docs_tokens: list[list[str]],
    query_tokens: list[str],
    *,
    material: StudyMaterial,
) -> list[RetrievedPassage]:
    """Score candidate chunks with strict multi-term coverage and BM25 evidence gating."""
    if not query_tokens:
        return []
    raw_scores = scorer.get_scores(query_tokens)
    query_token_set = set(query_tokens)
    unique_query_len = len(query_token_set)
    scored_passages: list[RetrievedPassage] = []

    for chunk, chunk_toks, bm25_score in zip(docs_chunks, docs_tokens, raw_scores):
        matched_terms = sorted(query_token_set & set(chunk_toks))
        numeric_score = float(bm25_score)
        if not _has_sufficient_evidence(
            matched_count=len(matched_terms),
            unique_query_len=unique_query_len,
            bm25_score=numeric_score,
        ):
            continue

        scored_passages.append(
            RetrievedPassage(
                chunk_id=chunk.id,
                material_id=material.id,
                material_title=material.title,
                chunk_index=chunk.chunk_index,
                page_number=chunk.page_number,
                score=round(numeric_score, 4),
                matched_terms=matched_terms,
                content=chunk.content,
            )
        )
    return scored_passages


def search_material_chunks(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    query: str,
    topic_id: str | None = None,
    top_k: int = 5,
) -> RetrievalResult:
    """Run BM25 retrieval strictly within an authenticated user's material (and optional topic)."""
    material = db.scalar(
        select(StudyMaterial)
        .options(selectinload(StudyMaterial.chunks))
        .where(StudyMaterial.id == material_id, StudyMaterial.user_id == user_id)
    )
    if material is None:
        raise RetrievalError(404, "Study material not found.")

    clean_query = query.strip()
    if not clean_query:
        raise RetrievalError(422, "Search query cannot be empty.")

    candidate_chunks = sorted(material.chunks, key=lambda c: c.chunk_index)

    if topic_id:
        topic = db.scalar(
            select(Topic)
            .options(selectinload(Topic.subtopics))
            .where(Topic.id == topic_id, Topic.material_id == material_id, Topic.user_id == user_id)
        )
        if topic is None:
            raise RetrievalError(
                404,
                "Selected topic was not found for this study material.",
            )
        candidate_chunks = _scope_chunks_to_topic(candidate_chunks, topic)

    if not candidate_chunks:
        return RetrievalResult(
            material_id=material_id,
            topic_id=topic_id,
            query=clean_query,
            has_evidence=False,
            grounded=False,
            message="No passages matched the selected material and topic scope.",
            results=[],
        )

    query_tokens = tokenize_text(clean_query, is_query=True)
    if not query_tokens:
        return RetrievalResult(
            material_id=material_id,
            topic_id=topic_id,
            query=clean_query,
            has_evidence=False,
            grounded=False,
            message="Your query did not contain searchable terms.",
            results=[],
        )

    corpus_tokens = [tokenize_text(chunk.content) for chunk in candidate_chunks]
    non_empty_docs = [(chunk, toks) for chunk, toks in zip(candidate_chunks, corpus_tokens) if toks]
    if not non_empty_docs:
        return RetrievalResult(
            material_id=material_id,
            topic_id=topic_id,
            query=clean_query,
            has_evidence=False,
            grounded=False,
            message="The selected material has no searchable text chunks.",
            results=[],
        )

    docs_chunks = [pair[0] for pair in non_empty_docs]
    docs_tokens = [pair[1] for pair in non_empty_docs]

    # Use BM25Okapi for corpora >= 3 chunks; use BM25Plus for 1-2 chunks where Okapi IDF clamps <= 0.
    scorer = BM25Okapi(docs_tokens) if len(docs_tokens) >= 3 else BM25Plus(docs_tokens)
    scored_passages = _score_bm25_candidates(
        scorer,
        docs_chunks,
        docs_tokens,
        query_tokens,
        material=material,
    )

    # Controlled cross-lingual query bridge when direct retrieval finds no evidence.
    # Inspect the full candidate corpus so mixed-script or late-chunk content is detected accurately,
    # and propagate GeminiServiceError rather than masking upstream outages as ungrounded results.
    if not scored_passages:
        corpus_has_hi = any(_contains_devanagari(c.content) for c in docs_chunks)
        corpus_has_en = any(_contains_ascii_letters(c.content) for c in docs_chunks)
        query_has_hi = _contains_devanagari(clean_query)
        query_has_en = _contains_ascii_letters(clean_query)

        target_langs: list[str] = []
        if query_has_hi and corpus_has_en:
            target_langs.append("en")
        if query_has_en and corpus_has_hi:
            target_langs.append("hi")

        by_chunk_id: dict[str, RetrievedPassage] = {}
        for target_lang in target_langs:
            translated_tokens = _translate_cross_lingual_query(
                clean_query,
                target_language=target_lang,
            )
            if not translated_tokens:
                continue
            for item in _score_bm25_candidates(
                scorer,
                docs_chunks,
                docs_tokens,
                translated_tokens,
                material=material,
            ):
                prev = by_chunk_id.get(item.chunk_id)
                if prev is None or item.score > prev.score:
                    by_chunk_id[item.chunk_id] = item

        scored_passages = list(by_chunk_id.values())

    scored_passages.sort(key=lambda item: (-item.score, -len(item.matched_terms), item.chunk_index))
    top_passages = scored_passages[:top_k]

    if not top_passages:
        return RetrievalResult(
            material_id=material_id,
            topic_id=topic_id,
            query=clean_query,
            has_evidence=False,
            grounded=False,
            message="Your selected study material does not contain supporting information for this query.",
            results=[],
        )

    return RetrievalResult(
        material_id=material_id,
        topic_id=topic_id,
        query=clean_query,
        has_evidence=True,
        grounded=True,
        message=None,
        results=top_passages,
    )
