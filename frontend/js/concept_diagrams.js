/**
 * ConceptIQ — Adaptive Multi-Structure SVG Diagram Engine
 * Renders Level 1 Material Overview Clusters and Level 2 Topic Diagrams across
 * 7 genuine educational structures: hierarchical, flowchart, cycle, comparison,
 * classification, timeline, and concept_map.
 */
(function initConceptDiagrams(global) {
  'use strict';

  const GROUP_PALETTES = [
    { fill: '#ECF8F1', header: '#173D35', stroke: '#86EFAC', accent: '#16834A', text: '#14532D' },
    { fill: '#FFF7ED', header: '#9A3412', stroke: '#FDBA74', accent: '#EA580C', text: '#7C2D12' },
    { fill: '#F0FDFA', header: '#115E59', stroke: '#5EEAD4', accent: '#0F766E', text: '#134E4A' },
    { fill: '#EFF6FF', header: '#1E3A8A', stroke: '#93C5FD', accent: '#2563EB', text: '#1E3A8A' },
    { fill: '#F5F3FF', header: '#4C1D95', stroke: '#C4B5FD', accent: '#7C3AED', text: '#4C1D95' },
  ];

  const BRANCH_ACCENTS = [
    { stroke: '#16834A', bg: '#ECF8F1', border: '#86EFAC', tag: '#14532D' },
    { stroke: '#D97706', bg: '#FFF7ED', border: '#FDBA74', tag: '#9A3412' },
    { stroke: '#0F766E', bg: '#F0FDFA', border: '#5EEAD4', tag: '#115E59' },
    { stroke: '#2563EB', bg: '#EFF6FF', border: '#93C5FD', tag: '#1E3A8A' },
    { stroke: '#7C3AED', bg: '#F5F3FF', border: '#C4B5FD', tag: '#4C1D95' },
    { stroke: '#15803D', bg: '#F0FDF4', border: '#BBF7D0', tag: '#166534' },
  ];

  function statusAccent(status) {
    switch (status) {
      case 'mastered':
        return { bar: '#16834A', pillBg: '#DCFCE7', pillText: '#14532D' };
      case 'developing':
        return { bar: '#F28C28', pillBg: '#FFEDD5', pillText: '#9A3412' };
      case 'needs_practice':
        return { bar: '#7C3AED', pillBg: '#F3E8FF', pillText: '#4C1D95' };
      default:
        return { bar: '#3B7A96', pillBg: '#E0F2FE', pillText: '#1E40AF' };
    }
  }

  function diagramTypeMeta(type, t) {
    const clean = String(type || 'hierarchical').toLowerCase();
    const tr = typeof t === 'function' ? t : (k) => k;
    switch (clean) {
      case 'flowchart':
        return { type: 'flowchart', icon: '➡️', short: tr('top_diag_flow_short'), label: tr('top_diag_flow'), color: '#16834A', bg: '#ECF8F1', border: '#86EFAC' };
      case 'cycle':
        return { type: 'cycle', icon: '🔄', short: tr('top_diag_cycle_short'), label: tr('top_diag_cycle'), color: '#0F766E', bg: '#F0FDFA', border: '#5EEAD4' };
      case 'comparison':
        return { type: 'comparison', icon: '⚖️', short: tr('top_diag_compare_short'), label: tr('top_diag_compare'), color: '#C2410C', bg: '#FFF7ED', border: '#FDBA74' };
      case 'classification':
        return { type: 'classification', icon: '🌳', short: tr('top_diag_class_short'), label: tr('top_diag_class'), color: '#15803D', bg: '#F0FDF4', border: '#86EFAC' };
      case 'timeline':
        return { type: 'timeline', icon: '🗓️', short: tr('top_diag_time_short'), label: tr('top_diag_time'), color: '#1D4ED8', bg: '#EFF6FF', border: '#93C5FD' };
      case 'concept_map':
        return { type: 'concept_map', icon: '🕸️', short: tr('top_diag_cmap_short'), label: tr('top_diag_cmap'), color: '#6D28D9', bg: '#F5F3FF', border: '#C4B5FD' };
      default:
        return { type: 'hierarchical', icon: '🧠', short: tr('top_diag_hier_short'), label: tr('top_diag_hier'), color: '#173D35', bg: '#F3FAF5', border: '#A7F3D0' };
    }
  }

  function wrapLines(text, maxChars = 24, maxLines = 2) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [''];
    const words = clean.split(' ');
    const lines = [];
    let current = '';

    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (!current) {
        current = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
      } else if (current.length + 1 + w.length <= maxChars) {
        current = `${current} ${w}`;
      } else {
        lines.push(current);
        if (lines.length >= maxLines) {
          const prev = lines[maxLines - 1];
          if (!prev.endsWith('…')) {
            lines[maxLines - 1] = prev.length >= maxChars ? `${prev.slice(0, maxChars - 1)}…` : `${prev}…`;
          }
          return lines;
        }
        current = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    return lines.length ? lines : [''];
  }

  function svgWrappedText({ lines, x, y, lineHeight = 15, fill = '#17251C', fontSize = 12.5, fontWeight = 600, anchor = 'start', escapeHtml }) {
    return `
      <text x="${x}" y="${y}" text-anchor="${anchor}" fill="${fill}" font-size="${fontSize}" font-weight="${fontWeight}" font-family="Inter, sans-serif">
        ${lines.map((line, idx) => `<tspan x="${x}" dy="${idx === 0 ? 0 : lineHeight}">${escapeHtml(line)}</tspan>`).join('')}
      </text>
    `;
  }

  function svgDefs() {
    return `
      <defs>
        <marker id="ciq-arrow-green" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#16834A" />
        </marker>
        <marker id="ciq-arrow-teal" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#0F766E" />
        </marker>
        <marker id="ciq-arrow-orange" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#D97706" />
        </marker>
        <marker id="ciq-arrow-slate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#64748B" />
        </marker>
        <filter id="ciq-card-shadow" x="-8%" y="-8%" width="116%" height="122%">
          <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#17251C" flood-opacity="0.08" />
        </filter>
      </defs>
    `;
  }

  function groupTopicsByChapter(topics, t) {
    const ordered = [...topics].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    const groups = [];
    const byKey = new Map();

    ordered.forEach((topic, idx) => {
      const fallbackGroup = ordered.length <= 4
        ? (topic.material_title || t('top_default_group'))
        : `${t('top_module_word')} ${Math.floor(idx / (ordered.length <= 12 ? 3 : 4)) + 1}`;
      const label = (topic.chapter_group && String(topic.chapter_group).trim()) || fallbackGroup;
      const key = `${topic.material_id || 'm'}::${label}`;
      if (!byKey.has(key)) {
        const entry = { key, label, materialTitle: topic.material_title || '', topics: [] };
        byKey.set(key, entry);
        groups.push(entry);
      }
      byKey.get(key).topics.push(topic);
    });
    return groups;
  }

  function renderLevel1OverviewSvg({ topics, selectedTopicId, t, escapeHtml, normalizeStatus }) {
    const groups = groupTopicsByChapter(topics, t);
    const cols = groups.length <= 1 ? 1 : groups.length === 2 ? 2 : groups.length <= 4 ? 2 : 3;
    const padX = 18;
    const padY = 18;
    const colGap = 16;
    const rowGap = 16;
    const cardW = cols === 1 ? 620 : cols === 2 ? 430 : 306;
    const svgWidth = Math.max(720, padX * 2 + cols * cardW + (cols - 1) * colGap);
    const itemH = 52;
    const itemGap = 8;
    const cardHeaderH = 44;
    const cardPadBottom = 12;

    const placedGroups = [];
    const totalRows = Math.ceil(groups.length / cols);
    let currentY = padY;

    for (let r = 0; r < totalRows; r += 1) {
      const rowSlice = groups.slice(r * cols, (r + 1) * cols);
      const maxTopicsInRow = Math.max(...rowSlice.map((g) => g.topics.length));
      const rowH = cardHeaderH + 14 + maxTopicsInRow * itemH + Math.max(0, maxTopicsInRow - 1) * itemGap + cardPadBottom;
      const rowWidthUsed = rowSlice.length * cardW + (rowSlice.length - 1) * colGap;
      const rowStartX = (svgWidth - rowWidthUsed) / 2;

      rowSlice.forEach((grp, cIdx) => {
        placedGroups.push({
          grp,
          idx: r * cols + cIdx,
          x: rowStartX + cIdx * (cardW + colGap),
          y: currentY,
          w: cardW,
          h: rowH,
          palette: GROUP_PALETTES[(r * cols + cIdx) % GROUP_PALETTES.length],
        });
      });

      currentY += rowH + rowGap;
    }

    const svgHeight = Math.max(360, currentY + 6);

    // Subtle progression connectors between adjacent chapters in sequence
    const connectors = [];
    for (let i = 0; i < placedGroups.length - 1; i += 1) {
      const a = placedGroups[i];
      const b = placedGroups[i + 1];
      if (Math.abs(a.y - b.y) < 10) {
        const x1 = a.x + a.w;
        const y1 = a.y + a.h / 2;
        const x2 = b.x - 4;
        const y2 = b.y + b.h / 2;
        connectors.push(
          `<path d="M ${x1} ${y1} L ${x2} ${y2}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#ciq-arrow-slate)" />`
        );
      } else {
        const x1 = a.x + a.w / 2;
        const y1 = a.y + a.h;
        const x2 = b.x + b.w / 2;
        const y2 = b.y - 4;
        const midY = (y1 + y2) / 2;
        connectors.push(
          `<path d="M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#ciq-arrow-slate)" />`
        );
      }
    }

    const groupsMarkup = placedGroups.map((pg) => {
      const { grp, x, y, w, h, palette } = pg;
      const pages = grp.topics
        .flatMap((tp) => [tp.source_page_start, tp.source_page_end])
        .filter((p) => typeof p === 'number');
      const pageTag = pages.length
        ? `${t('label_pages')} ${Math.min(...pages)}${Math.max(...pages) !== Math.min(...pages) ? `–${Math.max(...pages)}` : ''}`
        : `${grp.topics.length} ${grp.topics.length === 1 ? t('top_topic_word') : t('top_topics_word')}`;

      const chapLines = wrapLines(grp.label, cols === 3 ? 28 : 40, 2);

      const topicsHtml = grp.topics.map((topic, tIdx) => {
        const tx = x + 10;
        const ty = y + cardHeaderH + 10 + tIdx * (itemH + itemGap);
        const tw = w - 20;
        const st = normalizeStatus(topic);
        const stAcc = statusAccent(st);
        const isSelected = String(topic.id) === String(selectedTopicId);
        const titleLines = wrapLines(topic.name, cols === 3 ? 32 : 44, 2);
        const scoreTag = typeof topic.mastery_score === 'number'
          ? `${Math.round(topic.mastery_score)}%`
          : (topic.source_pages ? `${t('top_page_short')} ${topic.source_pages}` : '');

        return `
          <g class="map-node-group" data-map-topic="${escapeHtml(topic.id)}">
            <title>${escapeHtml(topic.name)}${topic.summary ? ` — ${escapeHtml(topic.summary)}` : ''}</title>
            <rect class="map-node-rect" x="${tx}" y="${ty}" width="${tw}" height="${itemH}" rx="11"
              fill="#FFFFFF" stroke="${isSelected ? '#16834A' : palette.stroke}" stroke-width="${isSelected ? 2.6 : 1.4}" />
            <rect x="${tx}" y="${ty}" width="6" height="${itemH}" rx="3" fill="${stAcc.bar}" />
            ${svgWrappedText({
              lines: titleLines,
              x: tx + 14,
              y: titleLines.length > 1 ? ty + 20 : ty + 29,
              lineHeight: 15.5,
              fill: '#17251C',
              fontSize: 13,
              fontWeight: 700,
              escapeHtml,
            })}
            ${scoreTag ? `
              <rect x="${tx + tw - 56}" y="${ty + 15}" width="48" height="22" rx="11" fill="${stAcc.pillBg}" />
              <text x="${tx + tw - 32}" y="${ty + 29.5}" text-anchor="middle" fill="${stAcc.pillText}" font-size="10.5" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(scoreTag)}</text>
            ` : ''}
          </g>
        `;
      }).join('');

      return `
        <g filter="url(#ciq-card-shadow)">
          <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1.6" />
          <path d="M ${x} ${y + 18} Q ${x} ${y} ${x + 18} ${y} L ${x + w - 18} ${y} Q ${x + w} ${y} ${x + w} ${y + 18} L ${x + w} ${y + cardHeaderH} L ${x} ${y + cardHeaderH} Z" fill="${palette.header}" />
          ${svgWrappedText({
            lines: chapLines,
            x: x + 16,
            y: chapLines.length > 1 ? y + 20 : y + 29,
            lineHeight: 15,
            fill: '#FFFFFF',
            fontSize: 13,
            fontWeight: 800,
            escapeHtml,
          })}
          <text x="${x + w - 14}" y="${y + cardHeaderH - 10}" text-anchor="end" fill="rgba(255,255,255,0.86)" font-size="10.5" font-weight="600" font-family="Inter, sans-serif">
            ${escapeHtml(pageTag)}
          </text>
          ${topicsHtml}
        </g>
      `;
    }).join('');

    return {
      width: svgWidth,
      height: svgHeight,
      markup: `${svgDefs()}${connectors.join('')}${groupsMarkup}`,
    };
  }

  function normalizeDiagramPayload(topic, t) {
    const raw = topic.diagram_data;
    if (raw && Array.isArray(raw.nodes) && raw.nodes.length >= 2) {
      return {
        diagram_type: raw.diagram_type || topic.diagram_type || 'hierarchical',
        rationale: raw.rationale || '',
        nodes: raw.nodes,
        edges: Array.isArray(raw.edges) ? raw.edges : [],
      };
    }

    const subs = Array.isArray(topic.subtopics) ? topic.subtopics : [];
    const nodes = [
      {
        id: 'core',
        subtopic_id: null,
        kind: 'core',
        label: topic.name,
        summary: topic.summary || topic.explanation || '',
        page_number: topic.source_page_start ?? null,
        step_order: 0,
      },
    ];
    subs.slice(0, 6).forEach((s, idx) => {
      nodes.push({
        id: `sub_${idx + 1}`,
        subtopic_id: s.id || null,
        kind: 'subtopic',
        label: s.name || s.title || '',
        summary: s.summary || '',
        page_number: s.page_number ?? topic.source_page_start ?? null,
        step_order: idx + 1,
      });
    });
    if (nodes.length === 1 && Array.isArray(topic.key_points)) {
      topic.key_points.slice(0, 4).forEach((pt, idx) => {
        nodes.push({
          id: `kp_${idx + 1}`,
          subtopic_id: null,
          kind: 'detail',
          label: pt,
          summary: pt,
          page_number: topic.source_page_start ?? null,
          step_order: idx + 1,
        });
      });
    }
    const edges = nodes.slice(1).map((n) => ({
      from_id: 'core',
      to_id: n.id,
      label: t ? t('top_rel_includes') : 'includes',
      direction: 'forward',
    }));
    return { diagram_type: topic.diagram_type || 'hierarchical', rationale: '', nodes, edges };
  }

  function drawDetailCard({ n, x, y, w, h, accent, isSelected, badgeText, escapeHtml, t }) {
    const lines = wrapLines(n.label, Math.max(18, Math.floor((w - 28) / 7.2)), 2);
    const sumLines = n.summary ? wrapLines(n.summary, Math.max(22, Math.floor((w - 28) / 6.2)), 2) : [];
    const pageBadge = typeof n.page_number === 'number' ? `${t('top_page_short')} ${n.page_number}` : '';

    return `
      <g class="map-node-group" data-map-node="${escapeHtml(n.id)}" filter="url(#ciq-card-shadow)">
        <title>${escapeHtml(n.label)}${n.summary ? ` — ${escapeHtml(n.summary)}` : ''}${pageBadge ? ` (${escapeHtml(pageBadge)})` : ''}</title>
        <rect class="map-node-rect" x="${x}" y="${y}" width="${w}" height="${h}" rx="15"
          fill="${isSelected ? '#FFFFFF' : '#FFFFFF'}"
          stroke="${isSelected ? '#16834A' : accent.border}"
          stroke-width="${isSelected ? 3 : 1.7}" />
        ${isSelected ? `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="17" fill="none" stroke="#16834A" stroke-width="2" stroke-opacity="0.35" />` : ''}
        <rect x="${x}" y="${y}" width="${w}" height="6" rx="3" fill="${accent.stroke}" />
        ${badgeText ? `
          <rect x="${x + 12}" y="${y + 13}" width="${Math.min(w - 64, badgeText.length * 6.8 + 18)}" height="18" rx="9" fill="${accent.bg}" />
          <text x="${x + 21}" y="${y + 25}" fill="${accent.tag}" font-size="10" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(badgeText)}</text>
        ` : ''}
        ${pageBadge ? `<text x="${x + w - 12}" y="${y + 25}" text-anchor="end" fill="#5D6F63" font-size="10.5" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(pageBadge)}</text>` : ''}
        ${svgWrappedText({
          lines,
          x: x + 14,
          y: y + (badgeText || pageBadge ? 44 : 28),
          lineHeight: 16,
          fill: '#173D35',
          fontSize: 13,
          fontWeight: 700,
          escapeHtml,
        })}
        ${sumLines.length ? svgWrappedText({
          lines: sumLines,
          x: x + 14,
          y: y + (badgeText || pageBadge ? 44 : 28) + lines.length * 16 + 4,
          lineHeight: 13.5,
          fill: '#4A5B50',
          fontSize: 11,
          fontWeight: 500,
          escapeHtml,
        }) : ''}
      </g>
    `;
  }

  function drawEdgePillLabel({ x, y, text, escapeHtml }) {
    if (!text) return '';
    const clean = text.length > 20 ? `${text.slice(0, 19)}…` : text;
    const pw = Math.max(50, clean.length * 6.2 + 16);
    return `
      <rect x="${x - pw / 2}" y="${y - 10}" width="${pw}" height="20" rx="10" fill="#FFFFFF" stroke="#CBD8D0" stroke-width="1" />
      <text x="${x}" y="${y + 3.5}" text-anchor="middle" fill="#475569" font-size="10" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(clean)}</text>
    `;
  }

  function drawCoreBanner({ core, topic, x, y, w, h, isSelected, escapeHtml, t }) {
    const lines = wrapLines(core.label || topic.name, Math.floor((w - 36) / 8), 2);
    const pages = topic.source_pages ? `${t('label_pages')} ${topic.source_pages}` : '';
    const titleY = pages
      ? y + (lines.length > 1 ? 48 : 55)
      : y + (lines.length > 1 ? 37 : 48);
    return `
      <g class="map-node-group" data-map-node="${escapeHtml(core.id)}" filter="url(#ciq-card-shadow)">
        <title>${escapeHtml(core.label || topic.name)}${core.summary ? ` — ${escapeHtml(core.summary)}` : ''}</title>
        <rect class="map-node-rect" x="${x}" y="${y}" width="${w}" height="${h}" rx="18"
          fill="#173D35" stroke="${isSelected ? '#F28C28' : '#16834A'}" stroke-width="${isSelected ? 3 : 2}" />
        ${pages ? `<text x="${x + w / 2}" y="${y + 23}" text-anchor="middle" fill="#D1FAE5" font-size="11" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(pages)}</text>` : ''}
        ${svgWrappedText({
          lines,
          x: x + w / 2,
          y: titleY,
          lineHeight: 18,
          fill: '#FFFFFF',
          fontSize: 14.5,
          fontWeight: 800,
          anchor: 'middle',
          escapeHtml,
        })}
      </g>
    `;
  }

  function renderFlowchart({ payload, topic, selectedNodeId, dMeta, t, escapeHtml }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const steps = payload.nodes.filter((n) => n.id !== core.id);
    const cols = Math.min(3, Math.max(1, steps.length));
    const cardW = 250;
    const cardH = 112;
    const gapX = 48;
    const gapY = 52;
    const padX = 36;
    const bannerW = Math.min(480, cols * cardW + (cols - 1) * gapX);
    const svgWidth = Math.max(760, padX * 2 + cols * cardW + Math.max(0, cols - 1) * gapX);
    const bannerX = (svgWidth - bannerW) / 2;
    const bannerY = 22;
    const bannerH = 82;

    const rows = Math.ceil(steps.length / cols);
    const startY = bannerY + bannerH + 46;
    const stepCoords = [];

    for (let r = 0; r < rows; r += 1) {
      const slice = steps.slice(r * cols, (r + 1) * cols);
      const rowW = slice.length * cardW + (slice.length - 1) * gapX;
      const startX = (svgWidth - rowW) / 2;
      slice.forEach((st, idx) => {
        const visualIdx = r % 2 === 1 ? slice.length - 1 - idx : idx;
        stepCoords.push({
          node: st,
          orderNum: r * cols + idx + 1,
          x: startX + visualIdx * (cardW + gapX),
          y: startY + r * (cardH + gapY),
        });
      });
    }

    const svgHeight = Math.max(360, startY + rows * cardH + Math.max(0, rows - 1) * gapY + 34);
    const edgesSvg = [];
    if (stepCoords.length) {
      const first = stepCoords[0];
      edgesSvg.push(
        `<path d="M ${svgWidth / 2} ${bannerY + bannerH} L ${first.x + cardW / 2} ${first.y - 5}" fill="none" stroke="#16834A" stroke-width="2.2" marker-end="url(#ciq-arrow-green)" />`
      );
    }

    for (let i = 0; i < stepCoords.length - 1; i += 1) {
      const a = stepCoords[i];
      const b = stepCoords[i + 1];
      const edgeObj = payload.edges.find((e) => e.from_id === a.node.id && e.to_id === b.node.id);
      const edgeLbl = edgeObj?.label || t('top_rel_next');

      if (Math.abs(a.y - b.y) < 10) {
        const rightDir = b.x > a.x;
        const x1 = rightDir ? a.x + cardW : a.x;
        const x2 = rightDir ? b.x - 5 : b.x + cardW + 5;
        const my = a.y + cardH / 2;
        edgesSvg.push(`<path d="M ${x1} ${my} L ${x2} ${my}" fill="none" stroke="#16834A" stroke-width="2.2" marker-end="url(#ciq-arrow-green)" />`);
        edgesSvg.push(drawEdgePillLabel({ x: (x1 + x2) / 2, y: my - 14, text: edgeLbl, escapeHtml }));
      } else {
        const x1 = a.x + cardW / 2;
        const y1 = a.y + cardH;
        const x2 = b.x + cardW / 2;
        const y2 = b.y - 5;
        edgesSvg.push(`<path d="M ${x1} ${y1} C ${x1} ${y1 + 26}, ${x2} ${y2 - 26}, ${x2} ${y2}" fill="none" stroke="#16834A" stroke-width="2.2" marker-end="url(#ciq-arrow-green)" />`);
        edgesSvg.push(drawEdgePillLabel({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, text: edgeLbl, escapeHtml }));
      }
    }

    const cardsSvg = stepCoords.map((sc, idx) => drawDetailCard({
      n: sc.node,
      x: sc.x,
      y: sc.y,
      w: cardW,
      h: cardH,
      accent: BRANCH_ACCENTS[idx % BRANCH_ACCENTS.length],
      isSelected: String(sc.node.id) === String(selectedNodeId),
      badgeText: `${t('top_step_word')} ${sc.orderNum}`,
      escapeHtml,
      t,
    })).join('');

    return {
      width: svgWidth,
      height: svgHeight,
      markup: `${svgDefs()}${edgesSvg.join('')}${drawCoreBanner({
        core,
        topic,
        x: bannerX,
        y: bannerY,
        w: bannerW,
        h: bannerH,
        dMeta,
        isSelected: String(core.id) === String(selectedNodeId),
        escapeHtml,
        t,
      })}${cardsSvg}`,
    };
  }

  function renderCycle({ payload, topic, selectedNodeId, dMeta, t, escapeHtml }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const stages = payload.nodes.filter((n) => n.id !== core.id);
    const svgWidth = 920;
    const svgHeight = stages.length <= 4 ? 540 : 600;
    const cx = svgWidth / 2;
    const cy = svgHeight / 2;
    const rx = stages.length <= 2 ? 250 : 300;
    const ry = stages.length <= 4 ? 175 : 210;
    const cardW = 216;
    const cardH = 98;

    const placed = stages.map((st, idx) => {
      const angle = -Math.PI / 2 + (idx / Math.max(1, stages.length)) * Math.PI * 2;
      return {
        node: st,
        angle,
        cx: cx + rx * Math.cos(angle),
        cy: cy + ry * Math.sin(angle),
      };
    });

    const ringBg = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#D1FAE5" stroke-width="3" stroke-dasharray="6 6" />`;

    const arcs = [];
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i];
      const b = placed[(i + 1) % placed.length];
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const x1 = a.cx + ux * 68;
      const y1 = a.cy + uy * 48;
      const x2 = b.cx - ux * 74;
      const y2 = b.cy - uy * 52;
      // Bow gently outward from center
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const outX = mx - cx;
      const outY = my - cy;
      const outLen = Math.hypot(outX, outY) || 1;
      const qx = mx + (outX / outLen) * 32;
      const qy = my + (outY / outLen) * 26;
      const edgeObj = payload.edges.find((e) => e.from_id === a.node.id && e.to_id === b.node.id);
      arcs.push(`<path d="M ${x1} ${y1} Q ${qx} ${qy} ${x2} ${y2}" fill="none" stroke="#0F766E" stroke-width="2.4" marker-end="url(#ciq-arrow-teal)" />`);
      if (edgeObj?.label) {
        arcs.push(drawEdgePillLabel({ x: (x1 + x2) / 2 + (outX / outLen) * 18, y: (y1 + y2) / 2 + (outY / outLen) * 14, text: edgeObj.label, escapeHtml }));
      }
    }

    const coreW = 228;
    const coreH = 92;
    const coreBox = drawCoreBanner({
      core,
      topic,
      x: cx - coreW / 2,
      y: cy - coreH / 2,
      w: coreW,
      h: coreH,
      dMeta,
      isSelected: String(core.id) === String(selectedNodeId),
      escapeHtml,
      t,
    });

    const cards = placed.map((p, idx) => drawDetailCard({
      n: p.node,
      x: p.cx - cardW / 2,
      y: p.cy - cardH / 2,
      w: cardW,
      h: cardH,
      accent: BRANCH_ACCENTS[idx % BRANCH_ACCENTS.length],
      isSelected: String(p.node.id) === String(selectedNodeId),
      badgeText: `${t('top_stage_word')} ${idx + 1}`,
      escapeHtml,
      t,
    })).join('');

    return { width: svgWidth, height: svgHeight, markup: `${svgDefs()}${ringBg}${arcs.join('')}${coreBox}${cards}` };
  }

  function renderComparison({ payload, topic, selectedNodeId, dMeta, t, escapeHtml }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const items = payload.nodes.filter((n) => n.id !== core.id);
    const cols = Math.min(3, Math.max(2, items.length));
    const cardW = cols === 2 ? 340 : 265;
    const cardH = 148;
    const gapX = 36;
    const gapY = 28;
    const padX = 36;
    const svgWidth = Math.max(780, padX * 2 + cols * cardW + (cols - 1) * gapX);
    const bannerW = Math.min(480, svgWidth - 80);
    const bannerX = (svgWidth - bannerW) / 2;
    const bannerY = 22;
    const bannerH = 82;
    const startY = bannerY + bannerH + 54;
    const rows = Math.ceil(items.length / cols);
    const svgHeight = Math.max(360, startY + rows * cardH + Math.max(0, rows - 1) * gapY + 34);

    const connectors = [];
    const cards = [];
    for (let r = 0; r < rows; r += 1) {
      const slice = items.slice(r * cols, (r + 1) * cols);
      const rowW = slice.length * cardW + (slice.length - 1) * gapX;
      const rowX = (svgWidth - rowW) / 2;
      const y = startY + r * (cardH + gapY);

      slice.forEach((item, idx) => {
        const x = rowX + idx * (cardW + gapX);
        const accent = BRANCH_ACCENTS[idx % BRANCH_ACCENTS.length];
        if (r === 0) {
          const midY = bannerY + bannerH + 22;
          connectors.push(
            `<path d="M ${svgWidth / 2} ${bannerY + bannerH} L ${svgWidth / 2} ${midY} L ${x + cardW / 2} ${midY} L ${x + cardW / 2} ${y - 5}" fill="none" stroke="${accent.stroke}" stroke-width="2" marker-end="url(#ciq-arrow-slate)" />`
          );
        }
        if (idx < slice.length - 1) {
          const vsX = x + cardW + gapX / 2;
          const vsY = y + cardH / 2;
          connectors.push(`<line x1="${x + cardW}" y1="${vsY}" x2="${x + cardW + gapX}" y2="${vsY}" stroke="#FDBA74" stroke-width="2" stroke-dasharray="4 3" />`);
          connectors.push(drawEdgePillLabel({ x: vsX, y: vsY, text: 'VS', escapeHtml }));
        }
        cards.push(drawDetailCard({
          n: item,
          x,
          y,
          w: cardW,
          h: cardH,
          accent,
          isSelected: String(item.id) === String(selectedNodeId),
          badgeText: `${t('top_option_word')} ${r * cols + idx + 1}`,
          escapeHtml,
          t,
        }));
      });
    }

    return {
      width: svgWidth,
      height: svgHeight,
      markup: `${svgDefs()}${connectors.join('')}${drawCoreBanner({
        core,
        topic,
        x: bannerX,
        y: bannerY,
        w: bannerW,
        h: bannerH,
        dMeta,
        isSelected: String(core.id) === String(selectedNodeId),
        escapeHtml,
        t,
      })}${cards.join('')}`,
    };
  }

  function renderClassification({ payload, topic, selectedNodeId, dMeta, t, escapeHtml }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const items = payload.nodes.filter((n) => n.id !== core.id);
    const cols = Math.min(3, Math.max(1, items.length));
    const cardW = cols <= 2 ? 310 : 254;
    const cardH = 128;
    const gapX = 28;
    const gapY = 34;
    const svgWidth = Math.max(780, 72 + cols * cardW + Math.max(0, cols - 1) * gapX);
    const bannerW = 420;
    const bannerX = (svgWidth - bannerW) / 2;
    const bannerY = 22;
    const bannerH = 82;
    const startY = bannerY + bannerH + 56;
    const rows = Math.ceil(items.length / cols);
    const svgHeight = Math.max(360, startY + rows * cardH + Math.max(0, rows - 1) * gapY + 32);

    const connectors = [];
    const cards = [];
    for (let r = 0; r < rows; r += 1) {
      const slice = items.slice(r * cols, (r + 1) * cols);
      const rowW = slice.length * cardW + (slice.length - 1) * gapX;
      const rowX = (svgWidth - rowW) / 2;
      const y = startY + r * (cardH + gapY);
      const spineY = y - 24;

      if (r === 0) {
        connectors.push(`<line x1="${svgWidth / 2}" y1="${bannerY + bannerH}" x2="${svgWidth / 2}" y2="${spineY}" stroke="#16834A" stroke-width="2.2" />`);
        if (slice.length > 1) {
          connectors.push(`<line x1="${rowX + cardW / 2}" y1="${spineY}" x2="${rowX + rowW - cardW / 2}" y2="${spineY}" stroke="#16834A" stroke-width="2.2" />`);
        }
      }

      slice.forEach((item, idx) => {
        const x = rowX + idx * (cardW + gapX);
        const accent = BRANCH_ACCENTS[(r * cols + idx) % BRANCH_ACCENTS.length];
        connectors.push(`<path d="M ${x + cardW / 2} ${r === 0 ? spineY : y - 18} L ${x + cardW / 2} ${y - 5}" fill="none" stroke="${accent.stroke}" stroke-width="2" marker-end="url(#ciq-arrow-green)" />`);
        cards.push(drawDetailCard({
          n: item,
          x,
          y,
          w: cardW,
          h: cardH,
          accent,
          isSelected: String(item.id) === String(selectedNodeId),
          badgeText: t('top_category_word'),
          escapeHtml,
          t,
        }));
      });
    }

    return {
      width: svgWidth,
      height: svgHeight,
      markup: `${svgDefs()}${connectors.join('')}${drawCoreBanner({
        core,
        topic,
        x: bannerX,
        y: bannerY,
        w: bannerW,
        h: bannerH,
        dMeta,
        isSelected: String(core.id) === String(selectedNodeId),
        escapeHtml,
        t,
      })}${cards.join('')}`,
    };
  }

  function renderTimeline({ payload, topic, selectedNodeId, dMeta, t, escapeHtml }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const items = payload.nodes.filter((n) => n.id !== core.id);
    const stepSpacing = items.length <= 3 ? 250 : 210;
    const cardW = Math.min(230, stepSpacing - 18);
    const cardH = 114;
    const svgWidth = Math.max(820, 120 + items.length * stepSpacing);
    const svgHeight = 520;
    const bannerW = 420;
    const bannerX = (svgWidth - bannerW) / 2;
    const bannerY = 18;
    const bannerH = 78;
    const spineY = 290;

    const spineStartX = 76;
    const spineEndX = svgWidth - 64;
    const spineSvg = `
      <line x1="${spineStartX}" y1="${spineY}" x2="${spineEndX}" y2="${spineY}" stroke="#2563EB" stroke-width="4" stroke-linecap="round" marker-end="url(#ciq-arrow-slate)" />
    `;

    const span = spineEndX - spineStartX - 80;
    const markers = [];
    const cards = [];

    items.forEach((item, idx) => {
      const ratio = items.length === 1 ? 0.5 : idx / (items.length - 1);
      const cx = spineStartX + 40 + ratio * span;
      const above = idx % 2 === 0;
      const cy = above ? spineY - cardH - 36 : spineY + 36;
      const accent = BRANCH_ACCENTS[idx % BRANCH_ACCENTS.length];
      markers.push(`<line x1="${cx}" y1="${spineY}" x2="${cx}" y2="${above ? cy + cardH : cy}" stroke="${accent.stroke}" stroke-width="2" />`);
      markers.push(`<circle cx="${cx}" cy="${spineY}" r="11" fill="#FFFFFF" stroke="${accent.stroke}" stroke-width="3" />`);
      markers.push(`<text x="${cx}" y="${spineY + 4}" text-anchor="middle" fill="#173D35" font-size="11" font-weight="800" font-family="Inter, sans-serif">${idx + 1}</text>`);
      cards.push(drawDetailCard({
        n: item,
        x: cx - cardW / 2,
        y: cy,
        w: cardW,
        h: cardH,
        accent,
        isSelected: String(item.id) === String(selectedNodeId),
        badgeText: `${t('top_phase_word')} ${idx + 1}`,
        escapeHtml,
        t,
      }));
    });

    return {
      width: svgWidth,
      height: svgHeight,
      markup: `${svgDefs()}${spineSvg}${markers.join('')}${drawCoreBanner({
        core,
        topic,
        x: bannerX,
        y: bannerY,
        w: bannerW,
        h: bannerH,
        dMeta,
        isSelected: String(core.id) === String(selectedNodeId),
        escapeHtml,
        t,
      })}${cards.join('')}`,
    };
  }

  function renderRadialOrConceptMap({ payload, topic, selectedNodeId, dMeta, t, escapeHtml, isConceptNet }) {
    const core = payload.nodes.find((n) => n.kind === 'core') || payload.nodes[0];
    const items = payload.nodes.filter((n) => n.id !== core.id);
    const svgWidth = 960;
    const svgHeight = items.length <= 4 ? 500 : 580;
    const cx = svgWidth / 2;
    const cy = svgHeight / 2;
    const coreW = 250;
    const coreH = 92;
    const cardW = 224;
    const cardH = 104;

    const coordsById = { [core.id]: { x: cx, y: cy, w: coreW, h: coreH } };
    const placedItems = [];

    if (isConceptNet || items.length <= 2) {
      const rx = items.length <= 2 ? 290 : 335;
      const ry = items.length <= 3 ? 160 : 196;
      items.forEach((item, idx) => {
        const angle = items.length === 2
          ? (idx === 0 ? Math.PI : 0)
          : (-Math.PI / 2 + (idx / items.length) * Math.PI * 2);
        const px = cx + rx * Math.cos(angle);
        const py = cy + ry * Math.sin(angle);
        coordsById[item.id] = { x: px, y: py, w: cardW, h: cardH };
        placedItems.push({ item, x: px - cardW / 2, y: py - cardH / 2, idx });
      });
    } else {
      // Symmetrical balanced left-right Mind Map
      const leftCount = Math.ceil(items.length / 2);
      const leftItems = items.slice(0, leftCount);
      const rightItems = items.slice(leftCount);
      const colLeftX = 40;
      const colRightX = svgWidth - cardW - 40;

      const layoutSide = (sideItems, xPos, offsetIdx) => {
        const totalH = sideItems.length * cardH + Math.max(0, sideItems.length - 1) * 24;
        const startY = (svgHeight - totalH) / 2;
        sideItems.forEach((item, i) => {
          const yPos = startY + i * (cardH + 24);
          coordsById[item.id] = { x: xPos + cardW / 2, y: yPos + cardH / 2, w: cardW, h: cardH };
          placedItems.push({ item, x: xPos, y: yPos, idx: offsetIdx + i, side: xPos < cx ? 'left' : 'right' });
        });
      };
      layoutSide(leftItems, colLeftX, 0);
      layoutSide(rightItems, colRightX, leftItems.length);
    }

    const edgesMarkup = [];
    const seenPairs = new Set();

    const drawCurvedEdge = (fromId, toId, label, isCross) => {
      const a = coordsById[fromId];
      const b = coordsById[toId];
      if (!a || !b) return;
      const pairKey = `${fromId}->${toId}`;
      if (seenPairs.has(pairKey)) return;
      seenPairs.add(pairKey);

      let x1 = a.x;
      let y1 = a.y;
      let x2 = b.x;
      let y2 = b.y;
      let dPath = '';

      if (!isConceptNet && fromId === core.id) {
        const toLeft = b.x < a.x;
        x1 = toLeft ? a.x - coreW / 2 : a.x + coreW / 2;
        x2 = toLeft ? b.x + cardW / 2 + 5 : b.x - cardW / 2 - 5;
        const cx1 = (x1 + x2) / 2;
        dPath = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx1} ${y2}, ${x2} ${y2}`;
      } else {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        x1 = a.x + (dx / dist) * (a.w * 0.36);
        y1 = a.y + (dy / dist) * (a.h * 0.36);
        x2 = b.x - (dx / dist) * (b.w * 0.48);
        y2 = b.y - (dy / dist) * (b.h * 0.48);
        dPath = `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 - (isCross ? 24 : 0)} ${x2} ${y2}`;
      }

      const stroke = isCross ? '#D97706' : '#16834A';
      const dash = isCross ? 'stroke-dasharray="5 4"' : '';
      const marker = isCross ? 'url(#ciq-arrow-orange)' : 'url(#ciq-arrow-green)';
      edgesMarkup.push(`<path d="${dPath}" fill="none" stroke="${stroke}" stroke-width="${isCross ? 1.8 : 2.3}" ${dash} marker-end="${marker}" />`);
      if (label) {
        edgesMarkup.push(drawEdgePillLabel({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 - (isCross ? 12 : 0), text: label, escapeHtml }));
      }
    };

    payload.edges.forEach((e) => {
      const isCross = e.from_id !== core.id && e.to_id !== core.id;
      drawCurvedEdge(e.from_id, e.to_id, e.label, isCross);
    });

    // Ensure every child is visibly anchored to core if edge was omitted
    items.forEach((item) => {
      const connected = payload.edges.some((e) => e.from_id === item.id || e.to_id === item.id);
      if (!connected) {
        drawCurvedEdge(core.id, item.id, '', false);
      }
    });

    const cardsMarkup = placedItems.map((p) => drawDetailCard({
      n: p.item,
      x: p.x,
      y: p.y,
      w: cardW,
      h: cardH,
      accent: BRANCH_ACCENTS[p.idx % BRANCH_ACCENTS.length],
      isSelected: String(p.item.id) === String(selectedNodeId),
      badgeText: p.item.subtopic_id ? t('top_subtopic_single') : t('top_concept_word'),
      escapeHtml,
      t,
    })).join('');

    const coreMarkup = drawCoreBanner({
      core,
      topic,
      x: cx - coreW / 2,
      y: cy - coreH / 2,
      w: coreW,
      h: coreH,
      dMeta,
      isSelected: String(core.id) === String(selectedNodeId),
      escapeHtml,
      t,
    });

    return { width: svgWidth, height: svgHeight, markup: `${svgDefs()}${edgesMarkup.join('')}${coreMarkup}${cardsMarkup}` };
  }

  function renderLevel2TopicSvg({ topic, selectedNodeId, t, escapeHtml }) {
    const payload = normalizeDiagramPayload(topic, t);
    const dMeta = diagramTypeMeta(payload.diagram_type, t);
    const ctx = { payload, topic, selectedNodeId, dMeta, t, escapeHtml };

    switch (payload.diagram_type) {
      case 'flowchart':
        return { ...renderFlowchart(ctx), diagramMeta: dMeta, payload };
      case 'cycle':
        return { ...renderCycle(ctx), diagramMeta: dMeta, payload };
      case 'comparison':
        return { ...renderComparison(ctx), diagramMeta: dMeta, payload };
      case 'classification':
        return { ...renderClassification(ctx), diagramMeta: dMeta, payload };
      case 'timeline':
        return { ...renderTimeline(ctx), diagramMeta: dMeta, payload };
      case 'concept_map':
        return { ...renderRadialOrConceptMap({ ...ctx, isConceptNet: true }), diagramMeta: dMeta, payload };
      default:
        return { ...renderRadialOrConceptMap({ ...ctx, isConceptNet: false }), diagramMeta: dMeta, payload };
    }
  }

  global.ConceptIQDiagrams = {
    diagramTypeMeta,
    groupTopicsByChapter,
    normalizeDiagramPayload,
    renderLevel1OverviewSvg,
    renderLevel2TopicSvg,
  };
})(window);
