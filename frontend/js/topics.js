/**
 * ConceptIQ — Topics, Interactive Node Map, Doughnut Chart & Topic Details
 * Strict real-data rendering: zero dummy topics, zero artificial edges, zero technical error banners.
 */

document.addEventListener('DOMContentLoaded', () => {
  const { escapeHtml, formatDate, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const materialSelect = document.getElementById('topics-material-select');
  const searchInput = document.getElementById('topics-search');
  const filterBtns = document.querySelectorAll('[data-mastery-filter]');
  const overviewCards = document.querySelectorAll('[data-card-filter]');

  const ovMasteredEl = document.getElementById('overview-mastered');
  const ovDevelopingEl = document.getElementById('overview-developing');
  const ovNeedsPracticeEl = document.getElementById('overview-needs-practice');
  const ovNotTestedEl = document.getElementById('overview-not-tested');

  const masteryMapEl = document.getElementById('concept-mastery-map');
  const doughnutEl = document.getElementById('mastery-doughnut-chart');
  const topicsListEl = document.getElementById('topics-list');
  const topicsCountEl = document.getElementById('topics-count-badge');
  const detailPanelEl = document.getElementById('topic-detail-panel');
  const langBadgeEl = document.getElementById('concept-lang-badge');

  const zoomInBtn = document.getElementById('map-zoom-in');
  const zoomOutBtn = document.getElementById('map-zoom-out');
  const zoomFitBtn = document.getElementById('map-zoom-fit');

  const urlParams = new URLSearchParams(window.location.search);
  let selectedMaterialId = urlParams.get('materialId') || API.getSelectedMaterialId() || '';
  let selectedTopicId = urlParams.get('topicId') || API.getSelectedTopicId() || '';
  let activeFilter = urlParams.get('status') || 'all';

  let materialsCache = [];
  let materialTitleById = new Map();
  let allTopics = [];
  let backendAvailable = false;

  // Interactive SVG map pan/zoom state
  let mapTransform = { x: 0, y: 0, scale: 1 };
  let baseViewBox = { width: 820, height: 380 };

  if (selectedMaterialId) API.setSelectedMaterialId(selectedMaterialId);

  function syncLangBadge(lang) {
    if (langBadgeEl) {
      langBadgeEl.textContent = lang === 'hi' ? 'Hindi (हिन्दी)' : 'English';
    }
  }

  initShell({
    onLanguageChange: (nextLang) => {
      syncLangBadge(nextLang);
      loadTopicsOnly();
      if (selectedTopicId) loadTopicDetail(selectedTopicId);
    }
  });
  syncLangBadge(API.getPreferredLanguage());

  function syncFilterUI() {
    filterBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mastery-filter') === activeFilter);
    });
    overviewCards.forEach((card) => {
      card.classList.toggle('is-active-filter', card.getAttribute('data-card-filter') === activeFilter);
    });
  }
  syncFilterUI();

  function setFilter(nextFilter) {
    activeFilter = nextFilter;
    syncFilterUI();
    renderTopicCards();
  }

  function normalizeStatus(topic) {
    const raw = String(topic.status || '').toLowerCase();
    if (raw === 'mastered') return 'mastered';
    if (raw === 'developing' || raw === 'in_progress') return 'developing';
    if (raw === 'needs_practice' || raw === 'needs_attention' || raw === 'weak') return 'needs_practice';
    if (raw === 'not_tested' || raw === 'untested') return 'not_tested';
    if (typeof topic.mastery_score === 'number') {
      if (topic.mastery_score >= 80) return 'mastered';
      if (topic.mastery_score >= 50) return 'developing';
      return 'needs_practice';
    }
    return 'not_tested';
  }

  function statusVisual(status) {
    switch (status) {
      case 'mastered':
        return { label: 'Mastered', badgeCls: 'badge-green', color: '#245447', stroke: '#16834A', cardCls: 'topic-card-mastered' };
      case 'developing':
        return { label: 'Developing', badgeCls: 'badge-orange', color: '#63411F', stroke: '#F28C28', cardCls: 'topic-card-developing' };
      case 'needs_practice':
        return { label: 'Needs Practice', badgeCls: 'badge-purple-soft', color: '#49345E', stroke: '#7C3AED', cardCls: 'topic-card-needs_practice' };
      default:
        return { label: 'Not Tested', badgeCls: 'badge-blue-soft', color: '#244B5C', stroke: '#3B7A96', cardCls: 'topic-card-not_tested' };
    }
  }

  function getSubtopics(topic) {
    if (Array.isArray(topic.subconcepts)) return topic.subconcepts;
    if (Array.isArray(topic.subtopics)) return topic.subtopics;
    return [];
  }

  function getMaterialTitle(topic) {
    if (topic.material_title) return topic.material_title;
    if (topic.material_id && materialTitleById.has(String(topic.material_id))) {
      return materialTitleById.get(String(topic.material_id));
    }
    return '';
  }

  function getScopedTopics() {
    if (!selectedMaterialId) return allTopics;
    return allTopics.filter((t) => !t.material_id || String(t.material_id) === String(selectedMaterialId));
  }

  function getStatusCounts(topics) {
    const counts = { mastered: 0, developing: 0, needs_practice: 0, not_tested: 0 };
    topics.forEach((t) => {
      counts[normalizeStatus(t)] += 1;
    });
    return counts;
  }

  function renderMasteryOverview() {
    if (!backendAvailable) {
      [ovMasteredEl, ovDevelopingEl, ovNeedsPracticeEl, ovNotTestedEl].forEach((el) => {
        el.textContent = '—';
      });
      return;
    }

    const counts = getStatusCounts(getScopedTopics());
    ovMasteredEl.textContent = String(counts.mastered);
    ovDevelopingEl.textContent = String(counts.developing);
    ovNeedsPracticeEl.textContent = String(counts.needs_practice);
    ovNotTestedEl.textContent = String(counts.not_tested);
  }

  function renderDoughnutChart() {
    const scoped = getScopedTopics();
    const total = scoped.length;
    const counts = getStatusCounts(scoped);

    const segments = [
      { key: 'mastered', label: 'Mastered', color: '#245447', count: counts.mastered },
      { key: 'developing', label: 'Developing', color: '#63411F', count: counts.developing },
      { key: 'needs_practice', label: 'Needs Practice', color: '#49345E', count: counts.needs_practice },
      { key: 'not_tested', label: 'Not Tested', color: '#244B5C', count: counts.not_tested }
    ];

    const r = 74;
    const circumference = 2 * Math.PI * r;
    let offset = 0;

    const arcsHtml = backendAvailable && total > 0
      ? segments.filter((s) => s.count > 0).map((seg) => {
          const sliceLen = (seg.count / total) * circumference;
          const dashArray = `${sliceLen.toFixed(2)} ${(circumference - sliceLen).toFixed(2)}`;
          const dashOffset = (-offset).toFixed(2);
          offset += sliceLen;
          return `
            <circle cx="98" cy="98" r="${r}" fill="none" stroke="${seg.color}" stroke-width="26"
              stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}"
              transform="rotate(-90 98 98)" />
          `;
        }).join('')
      : `<circle cx="98" cy="98" r="${r}" fill="none" stroke="#E5EAE6" stroke-width="26" />`;

    const centerValue = backendAvailable ? String(total) : '—';
    const centerLabel = backendAvailable ? (total === 1 ? 'Topic' : 'Topics') : 'Topics';

    doughnutEl.innerHTML = `
      <div class="doughnut-svg-box">
        <svg viewBox="0 0 196 196" width="196" height="196" role="img" aria-label="Mastery distribution doughnut chart">
          <circle cx="98" cy="98" r="${r}" fill="none" stroke="#EDF2EE" stroke-width="26" />
          ${arcsHtml}
        </svg>
        <div class="doughnut-center">
          <span class="doughnut-total">${centerValue}</span>
          <span class="text-xs muted">${centerLabel}</span>
        </div>
      </div>

      <div class="doughnut-legend-list">
        ${segments.map((seg) => `
          <div class="doughnut-legend-item">
            <span style="display:inline-flex; align-items:center; gap:6px;">
              <span class="map-swatch" style="background:${seg.color};"></span>
              <span>${seg.label}</span>
            </span>
            <strong>${backendAvailable ? seg.count : '—'}</strong>
          </div>
        `).join('')}
      </div>
    `;
  }

  function truncateLabel(text, maxLen) {
    const str = String(text || '');
    return str.length > maxLen ? `${str.slice(0, maxLen - 1)}…` : str;
  }

  function applyMapTransform() {
    const viewport = document.getElementById('map-viewport');
    if (viewport) {
      viewport.setAttribute('transform', `translate(${mapTransform.x}, ${mapTransform.y}) scale(${mapTransform.scale})`);
    }
  }

  function resetMapView() {
    mapTransform = { x: 0, y: 0, scale: 1 };
    applyMapTransform();
  }

  function renderInteractiveMap() {
    if (!backendAvailable) {
      masteryMapEl.innerHTML = `
        <div class="empty-state" style="min-height:260px; justify-content:center;">
          <span class="icon-box icon-box-green">🧠</span>
          <h4>Concept Mastery Map</h4>
          <p>Your extracted topics and subtopic connections will appear here.</p>
        </div>
      `;
      return;
    }

    const scoped = getScopedTopics();

    if (!scoped.length) {
      if (materialsCache.length > 0 && !selectedMaterialId) {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-green">📚</span>
            <h4>Select a study material</h4>
            <p>Choose a material from the dropdown above to inspect its extracted concepts.</p>
          </div>
        `;
      } else {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-green">🧠</span>
            <h4>No topics available yet</h4>
            <p>Upload or process a study material to generate your interactive Concept Mastery Map.</p>
            <a href="upload.html" class="btn btn-primary btn-sm">My Library →</a>
          </div>
        `;
      }
      return;
    }

    // Build real material -> topic -> subtopic node tree (zero artificial nodes)
    const groupsByMat = new Map();
    scoped.forEach((topic) => {
      const mId = String(topic.material_id || 'material');
      const mTitle = getMaterialTitle(topic) || 'Study Material';
      if (!groupsByMat.has(mId)) {
        groupsByMat.set(mId, { id: mId, title: mTitle, topics: [] });
      }
      groupsByMat.get(mId).topics.push(topic);
    });

    const edges = [];
    const nodes = [];
    const rootX = 36;
    const topicX = 270;
    const subX = 550;
    const rowStep = 56;
    let cursorY = 34;

    groupsByMat.forEach((group) => {
      const groupStartY = cursorY;
      const topicAnchors = [];

      group.topics.forEach((topic) => {
        const subs = getSubtopics(topic);
        const topicSpan = Math.max(1, subs.length);
        const topicStartY = cursorY;
        const topicCenterY = topicStartY + ((topicSpan - 1) * rowStep) / 2;

        const st = normalizeStatus(topic);
        const vis = statusVisual(st);
        const isSelected = String(topic.id) === String(selectedTopicId);
        const scoreLabel = typeof topic.mastery_score === 'number'
          ? `${Math.round(topic.mastery_score)}%`
          : 'Not Tested';

        nodes.push({
          kind: 'topic',
          id: String(topic.id),
          x: topicX,
          y: topicCenterY,
          w: 210,
          h: 44,
          fill: vis.color,
          stroke: isSelected ? '#16834A' : vis.stroke,
          selected: isSelected,
          title: truncateLabel(topic.name, 24),
          sub: scoreLabel
        });
        topicAnchors.push({ y: topicCenterY, stroke: vis.stroke });

        subs.forEach((sub, idx) => {
          const subName = typeof sub === 'string' ? sub : (sub.name || sub.title || '');
          if (!subName) return;
          const subY = topicStartY + idx * rowStep;
          const cx1 = topicX + 210 + 34;
          const cx2 = subX - 34;
          edges.push({
            d: `M ${topicX + 210} ${topicCenterY + 22} C ${cx1} ${topicCenterY + 22}, ${cx2} ${subY + 18}, ${subX} ${subY + 18}`,
            color: '#C7D5CC'
          });
          nodes.push({
            kind: 'subtopic',
            parentTopicId: String(topic.id),
            x: subX,
            y: subY + 2,
            w: 196,
            h: 34,
            fill: '#FFFFFF',
            stroke: isSelected ? '#16834A' : '#CBD8D0',
            selected: isSelected,
            title: truncateLabel(subName, 24)
          });
        });

        cursorY += topicSpan * rowStep + 14;
      });

      const groupEndY = cursorY - 14;
      const rootY = (groupStartY + groupEndY) / 2 - 4;
      nodes.push({
        kind: 'material',
        x: rootX,
        y: rootY,
        w: 176,
        h: 44,
        fill: '#173D35',
        stroke: '#16834A',
        title: truncateLabel(group.title, 20),
        sub: `${group.topics.length} ${group.topics.length === 1 ? 'topic' : 'topics'}`
      });

      topicAnchors.forEach((anchor) => {
        const cx1 = rootX + 176 + 28;
        const cx2 = topicX - 28;
        edges.push({
          d: `M ${rootX + 176} ${rootY + 22} C ${cx1} ${rootY + 22}, ${cx2} ${anchor.y + 22}, ${topicX} ${anchor.y + 22}`,
          color: anchor.stroke
        });
      });

      cursorY += 22;
    });

    const svgWidth = 780;
    const svgHeight = Math.max(320, cursorY + 16);
    baseViewBox = { width: svgWidth, height: svgHeight };

    const edgesMarkup = edges.map((e) => (
      `<path d="${e.d}" fill="none" stroke="${e.color}" stroke-width="2" stroke-opacity="0.7" />`
    )).join('');

    const nodesMarkup = nodes.map((n) => {
      if (n.kind === 'material') {
        return `
          <g>
            <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${n.fill}" stroke="${n.stroke}" stroke-width="1.5" />
            <text x="${n.x + 12}" y="${n.y + 19}" fill="#FFFFFF" font-size="12.5" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(n.title)}</text>
            <text x="${n.x + 12}" y="${n.y + 34}" fill="rgba(255,255,255,0.78)" font-size="11" font-family="Inter, sans-serif">${escapeHtml(n.sub)}</text>
          </g>
        `;
      }

      if (n.kind === 'subtopic') {
        return `
          <g class="map-node-group" data-map-topic="${escapeHtml(n.parentTopicId)}">
            <rect class="map-node-rect" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="9" fill="${n.fill}" stroke="${n.stroke}" stroke-width="${n.selected ? 2 : 1.3}" />
            <text x="${n.x + 11}" y="${n.y + 21}" fill="#17251C" font-size="12" font-weight="600" font-family="Inter, sans-serif">${escapeHtml(n.title)}</text>
          </g>
        `;
      }

      return `
        <g class="map-node-group" data-map-topic="${escapeHtml(n.id)}">
          <rect class="map-node-rect" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${n.fill}" stroke="${n.selected ? '#FFFFFF' : n.stroke}" stroke-width="${n.selected ? 3 : 1.5}" />
          ${n.selected ? `<rect x="${n.x - 3}" y="${n.y - 3}" width="${n.w + 6}" height="${n.h + 6}" rx="14" fill="none" stroke="#16834A" stroke-width="2.5" />` : ''}
          <text x="${n.x + 12}" y="${n.y + 19}" fill="#FFFFFF" font-size="12.5" font-weight="700" font-family="Inter, sans-serif">${escapeHtml(n.title)}</text>
          <text x="${n.x + 12}" y="${n.y + 34}" fill="rgba(255,255,255,0.85)" font-size="11" font-family="Inter, sans-serif">${escapeHtml(n.sub)}</text>
        </g>
      `;
    }).join('');

    masteryMapEl.innerHTML = `
      <div id="map-canvas-wrap" class="map-canvas-wrap">
        <svg id="map-svg" class="map-svg" viewBox="0 0 ${baseViewBox.width} ${baseViewBox.height}" role="img" aria-label="Interactive Concept Mastery Map">
          <g id="map-viewport" transform="translate(${mapTransform.x}, ${mapTransform.y}) scale(${mapTransform.scale})">
            ${edgesMarkup}
            ${nodesMarkup}
          </g>
        </svg>
      </div>
    `;

    // Bind node click & pan/wheel
    const canvasWrap = document.getElementById('map-canvas-wrap');
    let isDragging = false;
    let dragMoved = false;
    let startClient = { x: 0, y: 0 };
    let startOffset = { x: 0, y: 0 };

    canvasWrap.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-map-topic]')) return;
      isDragging = true;
      dragMoved = false;
      startClient = { x: e.clientX, y: e.clientY };
      startOffset = { x: mapTransform.x, y: mapTransform.y };
      canvasWrap.classList.add('is-panning');
    });

    window.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startClient.x;
      const dy = e.clientY - startClient.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
      mapTransform.x = startOffset.x + dx;
      mapTransform.y = startOffset.y + dy;
      applyMapTransform();
    });

    window.addEventListener('pointerup', () => {
      if (!isDragging) return;
      isDragging = false;
      canvasWrap.classList.remove('is-panning');
    });

    canvasWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      mapTransform.scale = Math.min(2.2, Math.max(0.55, Number((mapTransform.scale + delta).toFixed(2))));
      applyMapTransform();
    }, { passive: false });

    masteryMapEl.querySelectorAll('[data-map-topic]').forEach((node) => {
      node.addEventListener('click', () => {
        if (dragMoved) return;
        selectTopic(node.getAttribute('data-map-topic'));
      });
    });
  }

  function getFilteredTopics() {
    const query = searchInput.value.trim().toLowerCase();
    return getScopedTopics().filter((t) => {
      const st = normalizeStatus(t);
      const matchesStatus = activeFilter === 'all' || st === activeFilter;
      const matchesSearch = !query
        || String(t.name || '').toLowerCase().includes(query)
        || String(t.summary || '').toLowerCase().includes(query);
      return matchesStatus && matchesSearch;
    });
  }

  function renderTopicCards() {
    if (!backendAvailable) {
      topicsCountEl.textContent = '—';
      topicsListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">🧠</span>
          <h4>Your topics</h4>
          <p>Extracted topics and mastery progress will appear here.</p>
        </div>
      `;
      return;
    }

    const scoped = getScopedTopics();
    const filtered = getFilteredTopics();
    topicsCountEl.textContent = String(filtered.length);

    if (!scoped.length) {
      if (materialsCache.length > 0 && !selectedMaterialId) {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <h4>Select a study material</h4>
            <p>Choose a study material above to view its topics.</p>
          </div>
        `;
      } else {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <h4>No topics available yet</h4>
            <p>Upload or paste study material to extract concepts.</p>
            <a href="upload.html" class="btn btn-primary btn-sm">My Library →</a>
          </div>
        `;
      }
      return;
    }

    if (!filtered.length) {
      topicsListEl.innerHTML = `
        <div class="empty-state">
          <h4>No matching topics</h4>
          <p>Try clearing your search or switching mastery filters.</p>
        </div>
      `;
      return;
    }

    topicsListEl.innerHTML = `
      <div class="topics-cards-grid">
        ${filtered.map((t) => {
          const st = normalizeStatus(t);
          const vis = statusVisual(st);
          const isSelected = String(t.id) === String(selectedTopicId);
          const subs = getSubtopics(t);
          const matTitle = getMaterialTitle(t);
          const hasScore = typeof t.mastery_score === 'number';
          const pct = hasScore ? Math.round(t.mastery_score) : null;
          const matId = encodeURIComponent(t.material_id || selectedMaterialId || '');
          const topId = encodeURIComponent(t.id);

          return `
            <article class="topic-card ${vis.cardCls} ${isSelected ? 'is-selected' : ''}" data-topic-card="${escapeHtml(t.id)}">
              <div>
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
                  <span class="badge ${vis.badgeCls}">${vis.label}</span>
                  <span class="text-xs" style="font-weight:700; color:${vis.color};">${pct !== null ? `${pct}%` : 'Not Tested'}</span>
                </div>
                <h3 style="font-size:15.5px; color:#173D35; margin-bottom:4px;">${escapeHtml(t.name)}</h3>
                <div class="text-xs muted" style="margin-bottom:8px;">
                  ${matTitle ? `📚 ${escapeHtml(matTitle)} · ` : ''}${subs.length} ${subs.length === 1 ? 'subtopic' : 'subtopics'}
                </div>
                ${pct !== null ? `
                  <div class="progress-track" style="height:7px; background:rgba(255,255,255,0.8);">
                    <div class="progress-fill ${st === 'needs_practice' || st === 'developing' ? 'progress-fill-orange' : ''}" style="width:${pct}%"></div>
                  </div>
                ` : ''}
              </div>

              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary btn-sm" data-view-details="${escapeHtml(t.id)}">View Details</button>
                <a href="quiz.html?materialId=${matId}&topicId=${topId}&autostart=1" class="btn btn-primary btn-sm" data-practice-link="${escapeHtml(t.id)}" data-practice-mat="${escapeHtml(t.material_id || selectedMaterialId || '')}">Practice Lab</a>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;

    topicsListEl.querySelectorAll('[data-view-details]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectTopic(btn.getAttribute('data-view-details'));
      });
    });

    topicsListEl.querySelectorAll('[data-topic-card]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('a, button')) return;
        selectTopic(card.getAttribute('data-topic-card'));
      });
    });

    topicsListEl.querySelectorAll('[data-practice-link]').forEach((link) => {
      link.addEventListener('click', () => {
        API.setSelectedMaterialId(link.getAttribute('data-practice-mat'));
        API.setSelectedTopicId(link.getAttribute('data-practice-link'));
      });
    });
  }

  function renderEmptyDetailPanel() {
    detailPanelEl.innerHTML = `
      <div class="empty-state">
        <span class="icon-box icon-box-green">🧠</span>
        <h4>Select a topic</h4>
        <p>${backendAvailable
          ? 'Click a node on the Concept Mastery Map or a topic card to inspect details.'
          : 'Select an extracted topic to inspect subtopics, key points, and practice actions.'}</p>
      </div>
    `;
  }

  function selectTopic(topicId) {
    selectedTopicId = String(topicId);
    API.setSelectedTopicId(selectedTopicId);
    renderInteractiveMap();
    renderTopicCards();
    loadTopicDetail(selectedTopicId);
  }

  async function loadTopicDetail(topicId) {
    detailPanelEl.innerHTML = '<div class="skeleton" style="height:220px;"></div>';
    const lang = API.getPreferredLanguage();
    const res = await API.getTopicDetail(topicId, lang);

    const fallback = allTopics.find((t) => String(t.id) === String(topicId));
    const topic = res.ok && res.data ? res.data : fallback;

    if (!topic) {
      renderEmptyDetailPanel();
      return;
    }

    const st = normalizeStatus(topic);
    const vis = statusVisual(st);
    const keyPoints = Array.isArray(topic.key_points) ? topic.key_points : [];
    const subtopics = getSubtopics(topic);
    const matId = topic.material_id || selectedMaterialId || '';
    const matTitle = getMaterialTitle(topic);
    const scoreText = typeof topic.mastery_score === 'number'
      ? `${Math.round(topic.mastery_score)}%`
      : 'Not Tested';
    const askQuestion = encodeURIComponent(`Explain ${topic.name} clearly with key details from my notes.`);

    const hasPrevPractice = typeof topic.last_score === 'number'
      || typeof topic.attempts_count === 'number'
      || Boolean(topic.last_practiced_at);

    detailPanelEl.innerHTML = `
      <div style="display:grid; gap:15px;">
        <div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:8px;">
            <span class="badge ${vis.badgeCls}">${vis.label}</span>
            <span class="badge badge-neutral">${escapeHtml(scoreText)}</span>
          </div>
          <h3 style="font-size:19px; color:#173D35; margin-bottom:4px;">${escapeHtml(topic.name)}</h3>
          ${matTitle ? `<div class="text-xs muted">📚 ${escapeHtml(matTitle)}${topic.source_pages ? ` • Pages ${escapeHtml(topic.source_pages)}` : ''}</div>` : ''}
        </div>

        <div class="card card-green-tint" style="padding:13px 15px; box-shadow:none;">
          <div class="eyebrow">Concept Summary (${lang === 'hi' ? 'Hindi' : 'English'})</div>
          <p class="text-sm">${escapeHtml(topic.explanation || topic.summary || 'Summary available once extracted from your notes.')}</p>
        </div>

        ${subtopics.length ? `
          <div>
            <h4 style="font-size:13.5px; margin-bottom:8px; color:#173D35;">Subtopics (${subtopics.length})</h4>
            <div style="display:flex; gap:7px; flex-wrap:wrap;">
              ${subtopics.map((sub) => `<span class="badge badge-neutral">${escapeHtml(typeof sub === 'string' ? sub : (sub.name || sub.title))}</span>`).join('')}
            </div>
          </div>
        ` : ''}

        ${keyPoints.length ? `
          <div>
            <h4 style="font-size:13.5px; margin-bottom:8px; color:#173D35;">Key Points from Notes</h4>
            <ul style="margin:0; padding-left:18px; display:grid; gap:5px;" class="text-xs muted">
              ${keyPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}

        ${hasPrevPractice ? `
          <div class="card" style="background:var(--bg); padding:12px 14px; box-shadow:none;">
            <h4 style="font-size:13px; margin-bottom:6px; color:#173D35;">Previous Practice Performance</h4>
            <div style="display:flex; gap:12px; flex-wrap:wrap;" class="text-xs muted">
              ${typeof topic.last_score === 'number' ? `<span>Last score: <strong>${Math.round(topic.last_score)}%</strong></span>` : ''}
              ${typeof topic.attempts_count === 'number' ? `<span>Attempts: <strong>${topic.attempts_count}</strong></span>` : ''}
              ${topic.last_practiced_at ? `<span>Last practiced: <strong>${formatDate(topic.last_practiced_at)}</strong></span>` : ''}
            </div>
          </div>
        ` : ''}

        <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
          <a href="quiz.html?materialId=${encodeURIComponent(matId)}&topicId=${encodeURIComponent(topic.id)}&autostart=1" class="btn btn-primary btn-sm" id="detail-practice-btn">✍️ Practice Lab</a>
          <a href="ask.html?materialId=${encodeURIComponent(matId)}&q=${askQuestion}" class="btn btn-orange-soft btn-sm" id="detail-ask-btn">💬 Ask Your Notes</a>
        </div>
      </div>
    `;

    const pBtn = document.getElementById('detail-practice-btn');
    const aBtn = document.getElementById('detail-ask-btn');
    if (pBtn) {
      pBtn.addEventListener('click', () => {
        API.setSelectedMaterialId(matId);
        API.setSelectedTopicId(topic.id);
      });
    }
    if (aBtn) {
      aBtn.addEventListener('click', () => {
        API.setSelectedMaterialId(matId);
      });
    }
  }

  async function loadTopicsOnly() {
    topicsListEl.innerHTML = '<div class="skeleton" style="height:180px;"></div>';
    masteryMapEl.innerHTML = '<div class="skeleton" style="height:260px;"></div>';

    const res = await API.listTopics({
      materialId: selectedMaterialId,
      language: API.getPreferredLanguage()
    });

    if (!res.ok) {
      backendAvailable = false;
      allTopics = [];
      renderMasteryOverview();
      renderDoughnutChart();
      renderInteractiveMap();
      renderTopicCards();
      renderEmptyDetailPanel();
      return;
    }

    backendAvailable = true;
    allTopics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    resetMapView();
    renderMasteryOverview();
    renderDoughnutChart();
    renderInteractiveMap();
    renderTopicCards();

    const scoped = getScopedTopics();
    if (selectedTopicId && scoped.some((t) => String(t.id) === String(selectedTopicId))) {
      loadTopicDetail(selectedTopicId);
    } else {
      selectedTopicId = '';
      renderEmptyDetailPanel();
    }
  }

  async function loadAll() {
    const matRes = await API.listMaterials();
    if (matRes.ok) {
      materialsCache = Array.isArray(matRes.data) ? matRes.data : (matRes.data && matRes.data.items) || [];
      materialTitleById = new Map();
      materialsCache.forEach((m) => {
        if (m && m.id) materialTitleById.set(String(m.id), m.title || '');
      });
      materialSelect.innerHTML = '<option value="">All Materials</option>' +
        materialsCache.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');
      if (selectedMaterialId && materialsCache.some((m) => String(m.id) === String(selectedMaterialId))) {
        materialSelect.value = selectedMaterialId;
      } else if (selectedMaterialId && materialsCache.length > 0) {
        selectedMaterialId = '';
        API.setSelectedMaterialId('');
      }
    }
    await loadTopicsOnly();
  }

  materialSelect.addEventListener('change', () => {
    selectedMaterialId = materialSelect.value;
    selectedTopicId = '';
    API.setSelectedMaterialId(selectedMaterialId);
    API.setSelectedTopicId('');
    loadTopicsOnly();
  });

  searchInput.addEventListener('input', renderTopicCards);

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => setFilter(btn.getAttribute('data-mastery-filter') || 'all'));
  });

  overviewCards.forEach((card) => {
    card.addEventListener('click', () => {
      const target = card.getAttribute('data-card-filter');
      setFilter(activeFilter === target ? 'all' : target);
    });
  });

  zoomInBtn.addEventListener('click', () => {
    mapTransform.scale = Math.min(2.2, Number((mapTransform.scale + 0.18).toFixed(2)));
    applyMapTransform();
  });

  zoomOutBtn.addEventListener('click', () => {
    mapTransform.scale = Math.max(0.55, Number((mapTransform.scale - 0.18).toFixed(2)));
    applyMapTransform();
  });

  zoomFitBtn.addEventListener('click', resetMapView);

  loadAll();
});
