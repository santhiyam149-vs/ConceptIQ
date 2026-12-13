"""Grounded semantic Concept Map analyzer for progressive multi-structure diagrams."""

from dataclasses import dataclass
import re
import threading
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.material import MaterialChunk, StudyMaterial
from app.models.topic import Subtopic, Topic
from app.services.gemini_client import GeminiServiceError, generate_structured_json
from app.services.topic_extraction import derive_page_bounds, validate_evidence_chunk_ids

ALLOWED_DIAGRAM_TYPES = (
    "hierarchical",
    "flowchart",
    "cycle",
    "comparison",
    "classification",
    "timeline",
    "concept_map",
)

ALLOWED_NODE_KINDS = {
    "core",
    "subtopic",
    "stage",
    "category",
    "entity",
    "milestone",
    "detail",
}

_ANALYSIS_LOCKS_GUARD = threading.Lock()
_MATERIAL_ANALYSIS_LOCKS: dict[str, threading.Lock] = {}


def _get_analysis_lock(material_id: str) -> threading.Lock:
    with _ANALYSIS_LOCKS_GUARD:
        lock = _MATERIAL_ANALYSIS_LOCKS.get(material_id)
        if lock is None:
            lock = threading.Lock()
            _MATERIAL_ANALYSIS_LOCKS[material_id] = lock
        return lock


class _DiagramNodeDraft(BaseModel):
    id: str
    subtopic_id: str | None = None
    kind: str = "subtopic"
    label_en: str = ""
    label_hi: str = ""
    summary_en: str = ""
    summary_hi: str = ""
    evidence_chunk_ids: list[str] = Field(default_factory=list)
    step_order: int | None = None


class _DiagramEdgeDraft(BaseModel):
    from_id: str
    to_id: str
    label_en: str = ""
    label_hi: str = ""
    direction: str = "forward"


class _TopicAnalysisDraft(BaseModel):
    topic_id: str
    chapter_group_en: str = ""
    chapter_group_hi: str = ""
    diagram_type: str = "hierarchical"
    rationale_en: str = ""
    rationale_hi: str = ""
    related_topic_ids: list[str] = Field(default_factory=list)
    nodes: list[_DiagramNodeDraft] = Field(default_factory=list)
    edges: list[_DiagramEdgeDraft] = Field(default_factory=list)


class _MaterialMapAnalysisPayload(BaseModel):
    topics: list[_TopicAnalysisDraft] = Field(default_factory=list)


@dataclass(frozen=True)
class ConceptMapAnalysisResult:
    """Outcome of Concept Map structure & chapter analysis."""

    material_id: str
    already_analyzed: bool
    analyzed_with_ai: bool
    topics: list[Topic]


def _topics_need_analysis(topics: list[Topic]) -> bool:
    """Return True if any topic lacks a persisted grounded diagram_data payload."""
    for t in topics:
        if not t.diagram_type or not isinstance(t.diagram_data, dict):
            return True
        if not t.diagram_data.get("nodes"):
            return True
    return False


def _infer_diagram_type_deterministic(topic: Topic) -> tuple[str, str, str]:
    """Infer the best genuine diagram structure from a topic's actual text and subtopics."""
    sub_text = " ".join(
        f"{s.name_en or s.name} {s.summary_en or s.summary or ''}" for s in topic.subtopics
    )
    kp_text = " ".join(topic.key_points_en or topic.key_points or [])
    corpus = f"{topic.name_en or topic.name} {topic.summary_en or topic.summary or ''} {sub_text} {kp_text}".lower()

    if any(k in corpus for k in ("vs", "versus", "comparison", "contrasting", "distinction", "difference", "and validation", "and loc", "function point")):
        return (
            "comparison",
            "Highlights contrasting concepts, criteria, and differences covered in this topic.",
            "यह आरेख इस विषय में शामिल अवधारणाओं के बीच मुख्य अंतर और तुलना को स्पष्ट करता है।",
        )
    if any(k in corpus for k in ("cycle", "lifecycle", "iterative", "rmmm", "mitigation, monitoring", "continuous", "version control, and change")):
        return (
            "cycle",
            "Represents an iterative lifecycle with recurring stages and continuous feedback.",
            "यह आरेख क्रमिक दोहराए जाने वाले चरणों और निरंतर फीडबैक चक्र को दर्शाता है।",
        )
    if any(k in corpus for k in ("timeline", "gantt", "chronolog", "milestone", "scheduling", "evolution")):
        return (
            "timeline",
            "Tracks milestones, scheduling progression, and ordered developments across pages.",
            "यह आरेख समयरेखा, चरणबद्ध मील के पत्थर और क्रमिक विकास को दर्शाता है।",
        )
    if any(k in corpus for k in ("types of", "categories", "categorization", "styles", "4 p's", "taxonomy", "white-box", "black-box", "classification")):
        return (
            "classification",
            "Organizes distinct categories, subtypes, and methods belonging to this topic.",
            "यह आरेख इस विषय के अंतर्गत विभिन्न श्रेणियों और उप-प्रकारों का वर्गीकरण दिखाता है।",
        )
    if any(k in corpus for k in ("steps", "activities", "process", "systematic process", "inception", "elicitation", "elaboration", "strategies", "basis path", "approaches")):
        return (
            "flowchart",
            "Illustrates sequential stages, activities, or decision flow supported by the notes.",
            "यह फ़्लोचार्ट नोट्स में वर्णित क्रमिक चरणों और प्रक्रिया प्रवाह को दर्शाता है।",
        )
    if any(k in corpus for k in ("architecture", "cohesion and coupling", "principles", "metrics", "traceability", "management", "quality")):
        return (
            "concept_map",
            "Connects core principles, internal components, and their conceptual relationships.",
            "यह कॉन्सेप्ट मैप मुख्य सिद्धांतों, घटकों और उनके आपसी संबंधों को जोड़ता है।",
        )
    return (
        "hierarchical",
        "Groups the main topic alongside its verified subtopics and key takeaways.",
        "यह पदानुक्रमित मैप मुख्य विषय को उसके उप-विषयों और मुख्य बिंदुओं के साथ व्यवस्थित करता है।",
    )


def _split_clean_phrases(text: str | None) -> list[str]:
    """Extract concise grounded sub-concepts from prose/comma-lists without inventing content."""
    if not text:
        return []
    raw_items = re.split(r"(?:\band\b|,|;|→|->)", text)
    out: list[str] = []
    for item in raw_items:
        clean = " ".join(item.split()).strip(" .:;-")
        if 4 <= len(clean) <= 58:
            out.append(clean)
    return out


def _derive_deterministic_chapters(topics: list[Topic]) -> dict[str, tuple[str, str]]:
    """Group topics into readable study chapters sequentially when AI chapters are unavailable."""
    total = len(topics)
    if total <= 4:
        return {
            t.id: ("Core Study Topics", "मुख्य अध्ययन विषय")
            for t in topics
        }

    group_size = 3 if total <= 12 else 4
    result: dict[str, tuple[str, str]] = {}
    for idx, topic in enumerate(topics):
        chap_idx = (idx // group_size) + 1
        start_i = ((chap_idx - 1) * group_size)
        end_i = min(total, start_i + group_size) - 1
        p_start = topics[start_i].source_page_start
        p_end = topics[end_i].source_page_end or topics[end_i].source_page_start
        if p_start is not None and p_end is not None:
            en_label = f"Module {chap_idx} (Pages {p_start}–{p_end})"
            hi_label = f"अध्याय {chap_idx} (पृष्ठ {p_start}–{p_end})"
        else:
            en_label = f"Module {chap_idx}: {topics[start_i].localized_name('en')[:28]}"
            hi_label = f"अध्याय {chap_idx}: {topics[start_i].localized_name('hi')[:28]}"
        result[topic.id] = (en_label[:255], hi_label[:255])
    return result


def _find_related_topics_deterministic(topic: Topic, all_topics: list[Topic]) -> list[str]:
    """Find genuine cross-topic links within the same material via shared key concept tokens or adjacent sequence."""
    stop = {"software", "system", "testing", "design", "process", "management", "analysis", "engineering", "model", "models"}
    base_tokens = {
        w.casefold()
        for w in re.findall(r"[A-Za-z\u0900-\u097F]{4,}", f"{topic.name_en or topic.name} {topic.summary_en or ''}")
        if w.casefold() not in stop
    }
    scored: list[tuple[int, str]] = []
    for other in all_topics:
        if other.id == topic.id:
            continue
        other_tokens = {
            w.casefold()
            for w in re.findall(r"[A-Za-z\u0900-\u097F]{4,}", f"{other.name_en or other.name} {other.summary_en or ''}")
            if w.casefold() not in stop
        }
        overlap = len(base_tokens & other_tokens)
        if abs(other.order_index - topic.order_index) == 1:
            overlap += 1
        if overlap >= 1:
            scored.append((overlap, other.id))
    scored.sort(key=lambda item: (-item[0], item[1]))
    return [tid for _, tid in scored[:3]]


def _build_deterministic_diagram(
    topic: Topic,
    all_topics: list[Topic],
    *,
    is_pdf: bool,
) -> dict[str, Any]:
    """Construct a clean, grounded multi-structure diagram purely from verified Topic/Subtopic data."""
    diagram_type, rationale_en, rationale_hi = _infer_diagram_type_deterministic(topic)
    core_page = topic.source_page_start if is_pdf else None
    nodes: list[dict[str, Any]] = [
        {
            "id": "core",
            "subtopic_id": None,
            "kind": "core",
            "label_en": (topic.name_en or topic.name)[:70],
            "label_hi": (topic.name_hi or topic.name)[:70],
            "summary_en": (topic.summary_en or topic.summary or "")[:360],
            "summary_hi": (topic.summary_hi or topic.summary or "")[:360],
            "page_number": core_page,
            "step_order": 0,
        }
    ]
    edges: list[dict[str, Any]] = []

    sub_items = list(topic.subtopics or [])
    child_ids: list[str] = []

    for idx, sub in enumerate(sub_items[:6]):
        nid = f"sub_{idx + 1}"
        kind = (
            "stage"
            if diagram_type in ("flowchart", "cycle")
            else "milestone"
            if diagram_type == "timeline"
            else "category"
            if diagram_type in ("comparison", "classification")
            else "subtopic"
        )
        nodes.append(
            {
                "id": nid,
                "subtopic_id": sub.id,
                "kind": kind,
                "label_en": (sub.name_en or sub.name)[:70],
                "label_hi": (sub.name_hi or sub.name)[:70],
                "summary_en": (sub.summary_en or sub.summary or "")[:320],
                "summary_hi": (sub.summary_hi or sub.summary or "")[:320],
                "page_number": sub.page_number if is_pdf else None,
                "step_order": idx + 1,
            }
        )
        child_ids.append(nid)

    # Supplement sparse subtopic topics (e.g., 1-subtopic SRS / Validation) with verified key_points
    kp_en = list(topic.key_points_en or topic.key_points or [])
    kp_hi = list(topic.key_points_hi or topic.key_points or [])
    if len(child_ids) < 2 and kp_en:
        for k_idx, pt_en in enumerate(kp_en[:4]):
            if len(child_ids) >= 5:
                break
            pt_hi = kp_hi[k_idx] if k_idx < len(kp_hi) else pt_en
            nid = f"kp_{k_idx + 1}"
            short_en = pt_en[:60].rstrip(" .")
            short_hi = pt_hi[:60].rstrip(" .")
            nodes.append(
                {
                    "id": nid,
                    "subtopic_id": None,
                    "kind": "detail",
                    "label_en": short_en,
                    "label_hi": short_hi,
                    "summary_en": pt_en[:320],
                    "summary_hi": pt_hi[:320],
                    "page_number": core_page,
                    "step_order": len(child_ids) + 1,
                }
            )
            child_ids.append(nid)

    if len(child_ids) < 2 and sub_items:
        # Derive crisp grounded facet nodes from the existing subtopic's summary text if only 1 subtopic exists
        phrases = _split_clean_phrases(sub_items[0].summary_en or sub_items[0].summary)
        for p_idx, phrase in enumerate(phrases[:3]):
            if len(child_ids) >= 4:
                break
            nid = f"det_{p_idx + 1}"
            nodes.append(
                {
                    "id": nid,
                    "subtopic_id": None,
                    "kind": "detail",
                    "label_en": phrase[:60],
                    "label_hi": phrase[:60],
                    "summary_en": sub_items[0].summary_en or phrase,
                    "summary_hi": sub_items[0].summary_hi or sub_items[0].summary_en or phrase,
                    "page_number": sub_items[0].page_number if is_pdf else core_page,
                    "step_order": len(child_ids) + 1,
                }
            )
            child_ids.append(nid)

    # Wire edges strictly matching chosen structure
    if diagram_type == "flowchart" and len(child_ids) >= 2:
        edges.append({"from_id": "core", "to_id": child_ids[0], "label_en": "starts with", "label_hi": "प्रारंभ", "direction": "forward"})
        for idx in range(len(child_ids) - 1):
            edges.append({"from_id": child_ids[idx], "to_id": child_ids[idx + 1], "label_en": "next", "label_hi": "अगला", "direction": "forward"})
    elif diagram_type == "cycle" and len(child_ids) >= 2:
        for idx in range(len(child_ids)):
            nxt = child_ids[(idx + 1) % len(child_ids)]
            edges.append({"from_id": child_ids[idx], "to_id": nxt, "label_en": "leads to", "label_hi": "आगे बढ़ता है", "direction": "cycle"})
    elif diagram_type == "timeline" and len(child_ids) >= 2:
        for idx in range(len(child_ids) - 1):
            edges.append({"from_id": child_ids[idx], "to_id": child_ids[idx + 1], "label_en": "progresses", "label_hi": "क्रमिक विकास", "direction": "forward"})
    elif diagram_type == "comparison":
        for cid in child_ids:
            edges.append({"from_id": "core", "to_id": cid, "label_en": "compares", "label_hi": "तुलना", "direction": "forward"})
    elif diagram_type == "classification":
        for cid in child_ids:
            edges.append({"from_id": "core", "to_id": cid, "label_en": "type", "label_hi": "प्रकार", "direction": "forward"})
    elif diagram_type == "concept_map":
        for idx, cid in enumerate(child_ids):
            edges.append({"from_id": "core", "to_id": cid, "label_en": "relates to", "label_hi": "संबंधित", "direction": "forward"})
            if idx > 0 and idx % 2 == 1:
                edges.append({"from_id": child_ids[idx - 1], "to_id": cid, "label_en": "supports", "label_hi": "सहायक", "direction": "forward"})
    else:
        for cid in child_ids:
            edges.append({"from_id": "core", "to_id": cid, "label_en": "includes", "label_hi": "शामिल", "direction": "forward"})

    return {
        "diagram_type": diagram_type,
        "rationale_en": rationale_en,
        "rationale_hi": rationale_hi,
        "related_topic_ids": _find_related_topics_deterministic(topic, all_topics),
        "nodes": nodes,
        "edges": edges,
    }


def _sanitize_draft_diagram(
    draft: _TopicAnalysisDraft,
    *,
    topic: Topic,
    topics_by_id: dict[str, Topic],
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
) -> dict[str, Any]:
    """Validate AI diagram draft strictly against existing DB subtopics, chunks, and pages."""
    clean_dtype = (draft.diagram_type or "hierarchical").strip().lower()
    if clean_dtype not in ALLOWED_DIAGRAM_TYPES:
        clean_dtype = "hierarchical"

    subs_by_id = {s.id: s for s in topic.subtopics}
    allowed_topic_chunk_ids = set(topic.source_chunk_ids or [])
    for sub in topic.subtopics:
        allowed_topic_chunk_ids.update(sub.source_chunk_ids or [])
    topic_chunks_map = {
        cid: chunks_by_id[cid]
        for cid in allowed_topic_chunk_ids
        if cid in chunks_by_id
    }
    if not topic_chunks_map:
        topic_chunks_map = chunks_by_id

    validated_nodes: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, n in enumerate(draft.nodes[:8]):
        nid = re.sub(r"[^a-zA-Z0-9_-]", "", (n.id or "").strip())[:32] or f"n_{idx + 1}"
        if nid in seen_ids:
            nid = f"{nid}_{idx + 1}"
        seen_ids.add(nid)

        label_en = (n.label_en or "").strip()[:72]
        label_hi = (n.label_hi or "").strip()[:72]
        if not (label_en or label_hi):
            continue

        clean_sub_id = (n.subtopic_id or "").strip() or None
        if clean_sub_id and clean_sub_id not in subs_by_id:
            clean_sub_id = None

        kind = (n.kind or "subtopic").strip().lower()
        if kind not in ALLOWED_NODE_KINDS:
            kind = "subtopic"

        # Strict provenance: derive page_number ONLY from verified DB subtopic or DB chunk
        resolved_page: int | None = None
        if is_pdf:
            if clean_sub_id and subs_by_id[clean_sub_id].page_number is not None:
                resolved_page = subs_by_id[clean_sub_id].page_number
            else:
                v_chunks, _ = validate_evidence_chunk_ids(n.evidence_chunk_ids, topic_chunks_map)
                p_start, _ = derive_page_bounds(v_chunks, is_pdf=True)
                resolved_page = p_start if p_start is not None else topic.source_page_start

        # Reuse verified DB summaries when Gemini omits them to keep structured JSON output compact
        db_sub = subs_by_id.get(clean_sub_id) if clean_sub_id else None
        fallback_sum_en = (
            (db_sub.summary_en or db_sub.summary or "")
            if db_sub is not None
            else (topic.summary_en or topic.summary or "") if kind == "core" else ""
        )
        fallback_sum_hi = (
            (db_sub.summary_hi or db_sub.summary or fallback_sum_en)
            if db_sub is not None
            else (topic.summary_hi or topic.summary or fallback_sum_en) if kind == "core" else ""
        )
        sum_en = ((n.summary_en or "").strip() or fallback_sum_en)[:360]
        sum_hi = ((n.summary_hi or "").strip() or fallback_sum_hi or sum_en)[:360]

        validated_nodes.append(
            {
                "id": nid,
                "subtopic_id": clean_sub_id,
                "kind": kind,
                "label_en": label_en or label_hi,
                "label_hi": label_hi or label_en,
                "summary_en": sum_en,
                "summary_hi": sum_hi,
                "page_number": resolved_page,
                "step_order": n.step_order if n.step_order is not None else idx,
            }
        )

    # Guarantee core node exists
    if not any(n["kind"] == "core" for n in validated_nodes):
        validated_nodes.insert(
            0,
            {
                "id": "core",
                "subtopic_id": None,
                "kind": "core",
                "label_en": (topic.name_en or topic.name)[:72],
                "label_hi": (topic.name_hi or topic.name)[:72],
                "summary_en": (topic.summary_en or topic.summary or "")[:360],
                "summary_hi": (topic.summary_hi or topic.summary or "")[:360],
                "page_number": topic.source_page_start if is_pdf else None,
                "step_order": 0,
            },
        )

    # Ensure every persisted DB Subtopic for this topic is represented if room allows
    represented_subs = {n["subtopic_id"] for n in validated_nodes if n["subtopic_id"]}
    for sub in topic.subtopics:
        if sub.id in represented_subs or len(validated_nodes) >= 8:
            continue
        validated_nodes.append(
            {
                "id": f"sub_db_{len(validated_nodes)}",
                "subtopic_id": sub.id,
                "kind": "subtopic",
                "label_en": (sub.name_en or sub.name)[:72],
                "label_hi": (sub.name_hi or sub.name)[:72],
                "summary_en": (sub.summary_en or sub.summary or "")[:320],
                "summary_hi": (sub.summary_hi or sub.summary or "")[:320],
                "page_number": sub.page_number if is_pdf else None,
                "step_order": len(validated_nodes),
            }
        )

    if len(validated_nodes) < 2:
        return _build_deterministic_diagram(topic, list(topics_by_id.values()), is_pdf=is_pdf)

    valid_ids = {n["id"] for n in validated_nodes}
    validated_edges: list[dict[str, Any]] = []
    seen_edges: set[tuple[str, str]] = set()
    for e in draft.edges[:16]:
        f_id = (e.from_id or "").strip()
        t_id = (e.to_id or "").strip()
        if f_id in valid_ids and t_id in valid_ids and f_id != t_id and (f_id, t_id) not in seen_edges:
            seen_edges.add((f_id, t_id))
            direction = (e.direction or "forward").strip().lower()
            if direction not in ("forward", "bidirectional", "cycle"):
                direction = "forward"
            validated_edges.append(
                {
                    "from_id": f_id,
                    "to_id": t_id,
                    "label_en": (e.label_en or "").strip()[:36],
                    "label_hi": (e.label_hi or "").strip()[:36],
                    "direction": direction,
                }
            )

    if not validated_edges:
        core_id = next((n["id"] for n in validated_nodes if n["kind"] == "core"), validated_nodes[0]["id"])
        for n in validated_nodes:
            if n["id"] != core_id:
                validated_edges.append(
                    {
                        "from_id": core_id,
                        "to_id": n["id"],
                        "label_en": "includes",
                        "label_hi": "शामिल",
                        "direction": "forward",
                    }
                )

    valid_related = [
        str(tid).strip()
        for tid in (draft.related_topic_ids or [])
        if tid and str(tid).strip() in topics_by_id and str(tid).strip() != topic.id
    ][:4]

    return {
        "diagram_type": clean_dtype,
        "rationale_en": (draft.rationale_en or "").strip()[:320] or None,
        "rationale_hi": (draft.rationale_hi or "").strip()[:320] or None,
        "related_topic_ids": valid_related,
        "nodes": validated_nodes,
        "edges": validated_edges,
    }


def _topic_prompt_context(
    topic: Topic,
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
) -> dict[str, Any]:
    """Assemble compact, source-grounded context for analyzing one persisted Topic."""
    snippets: list[str] = []
    budget = 360
    for cid in (topic.source_chunk_ids or [])[:2]:
        chunk = chunks_by_id.get(cid)
        if not chunk:
            continue
        text = " ".join((chunk.content or "").split())[:180]
        if is_pdf and chunk.page_number is not None:
            piece = f"[{cid}|p{chunk.page_number}] {text}"
        else:
            piece = f"[{cid}] {text}"
        if sum(len(s) for s in snippets) + len(piece) > budget:
            break
        snippets.append(piece)

    return {
        "topic_id": topic.id,
        "name_en": topic.name_en or topic.name,
        "name_hi": topic.name_hi or "",
        "pages": f"{topic.source_page_start}-{topic.source_page_end}" if (is_pdf and topic.source_page_start) else None,
        "summary_en": (topic.summary_en or topic.summary or "")[:180],
        "key_points_en": [str(kp)[:90] for kp in (topic.key_points_en or topic.key_points or [])[:3]],
        "subtopics": [
            {
                "subtopic_id": s.id,
                "name_en": s.name_en or s.name,
                "name_hi": s.name_hi or "",
            }
            for s in topic.subtopics
        ],
        "excerpts": snippets,
    }


def _run_gemini_map_analysis(
    material: StudyMaterial,
    topics: list[Topic],
    chunks_by_id: dict[str, MaterialChunk],
    is_pdf: bool,
    *,
    allow_partial_on_error: bool = True,
) -> tuple[dict[str, _TopicAnalysisDraft], int]:
    """Analyze topic clusters and diagram structures via Gemini in small batches (~5 topics)."""
    topic_index_summary = [
        {"topic_id": t.id, "name": t.name_en or t.name}
        for t in topics
    ]
    system_instruction = (
        "You are an educational knowledge-visualization architect for ConceptIQ. "
        "Design concise, accurate, source-grounded concept diagrams. "
        "Never invent concepts, subtopics, steps, cycles, or topic links absent from the provided content."
    )

    drafts_by_id: dict[str, _TopicAnalysisDraft] = {}
    prior_chapters: list[dict[str, str]] = []
    seen_chapters: set[str] = set()
    failed_batches = 0
    batch_size = 5

    for offset in range(0, len(topics), batch_size):
        slice_topics = topics[offset : offset + batch_size]
        allowed_slice_ids = {t.id for t in slice_topics}
        payload_items = [_topic_prompt_context(t, chunks_by_id, is_pdf) for t in slice_topics]
        chapter_hint = (
            f"Existing chapters from prior batches (reuse matching names cleanly): {prior_chapters}\n"
            if prior_chapters
            else ""
        )
        prompt = (
            f"Material: {material.title}\n"
            f"All Topics Index (for `related_topic_ids` only): {topic_index_summary}\n"
            f"{chapter_hint}\n"
            "Instructions:\n"
            "1. Assign `chapter_group_en` and `chapter_group_hi`: organize the document's topics into 3 to 6 broad thematic modules (2-5 topics per module when >=5 topics exist; avoid single-topic modules and do not merge unrelated later sections just to reuse a prior label).\n"
            "2. Pick the SINGLE best `diagram_type` strictly supported by each topic's content:\n"
            "   flowchart | cycle | comparison | classification | timeline | concept_map | hierarchical\n"
            "3. Provide 3-6 concise `nodes` per topic:\n"
            "   - First node: id='core', kind='core'.\n"
            "   - Include each existing subtopic with its exact `subtopic_id`.\n"
            "   - Add short grounded stage/category/detail nodes ONLY when helpful (e.g. if <2 subtopics); cite chunk IDs from `excerpts` in `evidence_chunk_ids`.\n"
            "   - Populate short `label_en` & `label_hi`. Keep `summary_en`/`summary_hi` brief (1 short phrase; omit for existing subtopics).\n"
            "4. Provide `edges` (`from_id`, `to_id`, short 1-2 word `label_en`/`label_hi`, `direction`: forward/bidirectional/cycle).\n"
            "5. Provide a 1-sentence `rationale_en` & `rationale_hi` and 0-3 verified `related_topic_ids`.\n\n"
            f"Target Topics:\n{payload_items}"
        )
        try:
            parsed = generate_structured_json(
                system_instruction=system_instruction,
                prompt=prompt,
                response_schema=_MaterialMapAnalysisPayload,
                temperature=0.15,
            )
        except GeminiServiceError:
            if not allow_partial_on_error:
                raise
            failed_batches += 1
            continue

        for draft in parsed.topics:
            if draft.topic_id and draft.topic_id in allowed_slice_ids and draft.nodes:
                drafts_by_id[draft.topic_id] = draft
                c_en = (draft.chapter_group_en or "").strip()
                c_hi = (draft.chapter_group_hi or "").strip()
                if c_en and c_en.casefold() not in seen_chapters:
                    seen_chapters.add(c_en.casefold())
                    prior_chapters.append({"en": c_en[:80], "hi": c_hi[:80]})

    return drafts_by_id, failed_batches


def analyze_material_concept_map(
    db: Session,
    *,
    user_id: str,
    material_id: str,
    language: str = "en",
    force: bool = False,
    allow_deterministic_fallback: bool = True,
) -> ConceptMapAnalysisResult:
    """Analyze existing topics into chapter groups and grounded multi-structure diagrams without losing IDs or progress."""
    lock = _get_analysis_lock(material_id)
    with lock:
        material = db.scalar(
            select(StudyMaterial)
            .options(selectinload(StudyMaterial.chunks))
            .where(StudyMaterial.id == material_id, StudyMaterial.user_id == user_id)
        )
        if material is None:
            from app.services.topic_extraction import TopicExtractionError
            raise TopicExtractionError(404, "Study material not found.")

        topics = list(
            db.scalars(
                select(Topic)
                .options(selectinload(Topic.subtopics), selectinload(Topic.material))
                .where(Topic.material_id == material_id, Topic.user_id == user_id)
                .order_by(Topic.order_index.asc(), Topic.created_at.asc())
            ).all()
        )
        if not topics:
            from app.services.topic_extraction import TopicExtractionError
            raise TopicExtractionError(422, "No topics found yet for this material.")

        if not force and not _topics_need_analysis(topics):
            return ConceptMapAnalysisResult(
                material_id=material_id,
                already_analyzed=True,
                analyzed_with_ai=False,
                topics=topics,
            )

        is_pdf = material.source_type == "pdf" and material.page_count is not None
        chunks_by_id = {c.id: c for c in material.chunks}
        topics_by_id = {t.id: t for t in topics}
        det_chapters = _derive_deterministic_chapters(topics)

        ai_drafts: dict[str, _TopicAnalysisDraft] = {}
        analyzed_with_ai = False
        try:
            ai_drafts, _failed_batches = _run_gemini_map_analysis(
                material,
                topics,
                chunks_by_id,
                is_pdf,
                allow_partial_on_error=allow_deterministic_fallback,
            )
            analyzed_with_ai = bool(ai_drafts)
        except GeminiServiceError:
            if not allow_deterministic_fallback:
                raise
            ai_drafts = {}
            analyzed_with_ai = False

        try:
            for topic in topics:
                draft = ai_drafts.get(topic.id)
                fallback_en, fallback_hi = det_chapters.get(topic.id, ("Core Study Topics", "मुख्य अध्ययन विषय"))
                if draft is not None:
                    c_en = (draft.chapter_group_en or "").strip()[:255]
                    c_hi = (draft.chapter_group_hi or "").strip()[:255]
                    topic.chapter_group_en = c_en or fallback_en
                    topic.chapter_group_hi = c_hi or fallback_hi
                    diagram_payload = _sanitize_draft_diagram(
                        draft,
                        topic=topic,
                        topics_by_id=topics_by_id,
                        chunks_by_id=chunks_by_id,
                        is_pdf=is_pdf,
                    )
                else:
                    topic.chapter_group_en = fallback_en if force else (topic.chapter_group_en or fallback_en)
                    topic.chapter_group_hi = fallback_hi if force else (topic.chapter_group_hi or fallback_hi)
                    diagram_payload = _build_deterministic_diagram(topic, topics, is_pdf=is_pdf)

                topic.diagram_type = diagram_payload["diagram_type"]
                topic.diagram_data = diagram_payload

            db.commit()
        except Exception:
            db.rollback()
            raise
        refreshed = list(
            db.scalars(
                select(Topic)
                .options(selectinload(Topic.subtopics), selectinload(Topic.material))
                .where(Topic.material_id == material_id, Topic.user_id == user_id)
                .order_by(Topic.order_index.asc(), Topic.created_at.asc())
            ).all()
        )
        return ConceptMapAnalysisResult(
            material_id=material_id,
            already_analyzed=False,
            analyzed_with_ai=analyzed_with_ai,
            topics=refreshed,
        )
