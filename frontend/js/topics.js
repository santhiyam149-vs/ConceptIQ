/**
 * ConceptIQ — Topics, Interactive Node Map, Doughnut Chart & Topic Details
 * Strict real-data rendering: zero dummy topics, zero artificial edges, zero technical error banners.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, formatDate, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const materialSelect = document.getElementById('topics-material-select');
  const generateTopicsBtn = document.getElementById('generate-topics-btn');
  const extractBannerEl = document.getElementById('topics-extract-banner');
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
  const mapFullscreenBtn = document.getElementById('map-fullscreen-btn');
  const mapBackOverviewBtn = document.getElementById('map-back-overview-btn');
  const mapHeadingTitleEl = document.getElementById('map-heading-title');
  const mapHeadingSubEl = document.getElementById('map-heading-sub');
  const mapReanalyzeBtn = document.getElementById('map-reanalyze-btn');
  const mapRationaleBarEl = document.getElementById('map-rationale-bar');
  const mapRelatedBarEl = document.getElementById('map-related-bar');
  const zoomResetBtn = document.getElementById('map-zoom-reset');

  const mapModalEl = document.getElementById('map-fullscreen-modal');
  const mapModalStageEl = document.getElementById('map-modal-stage');
  const mapModalBackOverviewBtn = document.getElementById('map-modal-back-overview-btn');
  const mapModalTitleEl = document.getElementById('map-modal-title');
  const mapModalCloseBtn = document.getElementById('map-modal-close');
  const mapModalZoomInBtn = document.getElementById('map-modal-zoom-in');
  const mapModalZoomOutBtn = document.getElementById('map-modal-zoom-out');
  const mapModalZoomResetBtn = document.getElementById('map-modal-zoom-reset');
  const mapModalZoomBadgeEl = document.getElementById('map-modal-zoom-badge');

  const urlParams = new URLSearchParams(window.location.search);
  let selectedMaterialId = urlParams.get('materialId') || API.getSelectedMaterialId() || '';
  const initialUrlTopicId = urlParams.get('topicId') || '';
  let selectedTopicId = initialUrlTopicId || '';
  let activeFilter = urlParams.get('status') || 'all';

  let materialsCache = [];
  let materialTitleById = new Map();
  let allTopics = [];
  let backendAvailable = false;
  let isExtracting = false;
  let isAnalyzingMap = false;
  const analyzedMaterials = new Set();
  let viewLevel = initialUrlTopicId ? 'topic' : 'overview'; // 'overview' (Level 1) | 'topic' (Level 2)
  let selectedNodeId = ''; // Level 3 focused node inside active topic diagram
  let activeTopicDetail = null;
  let extractNotice = null; // { kind: 'success' | 'error' | 'loading', message: string }

  // Interactive SVG map pan/zoom & full-screen modal state (single shared diagram instance)
  let mapTransform = { x: 0, y: 0, scale: 1 };
  let baseViewBox = { width: 780, height: 380 };
  let isMapModalOpen = false;
  let lastFocusedBeforeModal = null;
  let lastDragEndedAt = 0;
  let dragState = {
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startOffsetX: 0,
    startOffsetY: 0,
    canPan: false,
    pendingTopicId: null,
  };

  if (selectedMaterialId) API.setSelectedMaterialId(selectedMaterialId);

  function syncExtractControls() {
    const scoped = getScopedTopics();
    const canGenerate = Boolean(backendAvailable && selectedMaterialId && scoped.length === 0);
    if (mapFullscreenBtn) {
      mapFullscreenBtn.classList.toggle('hidden', !backendAvailable || scoped.length === 0);
    }
    if (mapReanalyzeBtn) {
      const canReanalyze = Boolean(backendAvailable && selectedMaterialId && scoped.length > 0);
      mapReanalyzeBtn.classList.toggle('hidden', !canReanalyze);
      mapReanalyzeBtn.disabled = isExtracting || isAnalyzingMap;
    }
    if (generateTopicsBtn) {
      generateTopicsBtn.classList.toggle('hidden', !canGenerate && !isExtracting);
      generateTopicsBtn.disabled = isExtracting || !selectedMaterialId;
      generateTopicsBtn.textContent = isExtracting ? t('top_generating_btn') : t('top_generate_btn');
    }

    if (extractBannerEl) {
      if (!extractNotice) {
        extractBannerEl.classList.add('hidden');
        extractBannerEl.innerHTML = '';
      } else {
        extractBannerEl.classList.remove('hidden');
        const bannerStyle = extractNotice.kind === 'error'
          ? 'background:var(--red-light); border:1px solid var(--red-border); color:#991B1B;'
          : extractNotice.kind === 'loading'
            ? 'background:var(--orange-light); border:1px solid var(--orange-border); color:#9A3412;'
            : 'background:var(--green-light); border:1px solid var(--green-border); color:#14532D;';
        extractBannerEl.innerHTML = `
          <div class="status-banner" role="status" style="${bannerStyle}">
            <div>${escapeHtml(extractNotice.message)}</div>
          </div>
        `;
      }
    }
  }

  function syncLangBadge(lang) {
    if (langBadgeEl) {
      langBadgeEl.textContent = lang === 'hi' ? t('lang_hi') : t('lang_en');
    }
  }

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: (nextLang) => {
      syncLangBadge(nextLang);
      if (materialSelect && materialSelect.options.length > 0) {
        materialSelect.options[0].textContent = t('label_all_materials');
      }
      if (!authReady) return;
      loadTopicsOnly();
      if (selectedTopicId) loadTopicDetail(selectedTopicId);
    }
  });
  if (!authUser) return;
  authReady = true;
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
        return { label: t('status_mastered'), badgeCls: 'badge-green', color: '#245447', stroke: '#16834A', cardCls: 'topic-card-mastered' };
      case 'developing':
        return { label: t('status_developing'), badgeCls: 'badge-orange', color: '#63411F', stroke: '#F28C28', cardCls: 'topic-card-developing' };
      case 'needs_practice':
        return { label: t('status_needs_practice'), badgeCls: 'badge-purple-soft', color: '#49345E', stroke: '#7C3AED', cardCls: 'topic-card-needs_practice' };
      default:
        return { label: t('status_not_tested'), badgeCls: 'badge-blue-soft', color: '#244B5C', stroke: '#3B7A96', cardCls: 'topic-card-not_tested' };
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
      { key: 'mastered', label: t('status_mastered'), color: '#245447', count: counts.mastered },
      { key: 'developing', label: t('status_developing'), color: '#63411F', count: counts.developing },
      { key: 'needs_practice', label: t('status_needs_practice'), color: '#49345E', count: counts.needs_practice },
      { key: 'not_tested', label: t('status_not_tested'), color: '#244B5C', count: counts.not_tested }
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
    const centerLabel = total === 1 ? t('top_topic_word') : t('top_topics_word');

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

  function getMaxMapScale() {
    const heightScale = baseViewBox.height / 240;
    return Math.min(10, Math.max(4, Number(heightScale.toFixed(1))));
  }

  function syncMapZoomVisuals() {
    const canvasWrap = document.getElementById('map-canvas-wrap');
    if (canvasWrap) {
      canvasWrap.classList.toggle('is-zoomed', mapTransform.scale > 1.01);
    }
    if (mapModalZoomBadgeEl) {
      mapModalZoomBadgeEl.textContent = `${Math.round(mapTransform.scale * 100)}%`;
    }
  }

  function applyMapTransform() {
    const viewport = document.getElementById('map-viewport');
    if (viewport) {
      viewport.setAttribute('transform', `translate(${mapTransform.x}, ${mapTransform.y}) scale(${mapTransform.scale})`);
    }
    syncMapZoomVisuals();
  }

  function resetMapView() {
    mapTransform = { x: 0, y: 0, scale: 1 };
    applyMapTransform();
  }

  function getSvgMeetScale(svgEl) {
    if (!svgEl) return 1;
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return 1;
    return Math.min(rect.width / baseViewBox.width, rect.height / baseViewBox.height) || 1;
  }

  function zoomMapBy(factorOrDelta, clientPoint = null) {
    const oldScale = mapTransform.scale;
    const maxScale = getMaxMapScale();
    const nextScale = typeof factorOrDelta === 'function'
      ? factorOrDelta(oldScale)
      : oldScale + factorOrDelta;
    const clampedScale = Math.min(maxScale, Math.max(0.55, Number(nextScale.toFixed(2))));
    if (clampedScale === oldScale) return;

    const svgEl = document.getElementById('map-svg');
    let anchorX = baseViewBox.width / 2;
    let anchorY = baseViewBox.height / 2;

    if (clientPoint && svgEl) {
      const rect = svgEl.getBoundingClientRect();
      const meetScale = getSvgMeetScale(svgEl);
      const offsetX = (rect.width - baseViewBox.width * meetScale) / 2;
      const offsetY = (rect.height - baseViewBox.height * meetScale) / 2;
      anchorX = (clientPoint.clientX - rect.left - offsetX) / meetScale;
      anchorY = (clientPoint.clientY - rect.top - offsetY) / meetScale;
    }

    const contentX = (anchorX - mapTransform.x) / oldScale;
    const contentY = (anchorY - mapTransform.y) / oldScale;

    mapTransform.scale = clampedScale;
    if (clampedScale === 1 && !dragState.moved && mapTransform.x === 0 && mapTransform.y === 0) {
      mapTransform.x = 0;
      mapTransform.y = 0;
    } else {
      mapTransform.x = Number((anchorX - clampedScale * contentX).toFixed(2));
      mapTransform.y = Number((anchorY - clampedScale * contentY).toFixed(2));
    }
    applyMapTransform();
  }

  function openMapModal() {
    if (isMapModalOpen || !mapModalEl || !mapModalStageEl) return;
    const canvasWrap = document.getElementById('map-canvas-wrap');
    if (!canvasWrap) return;

    lastFocusedBeforeModal = document.activeElement;
    mapModalStageEl.appendChild(canvasWrap);
    masteryMapEl.classList.add('is-fullscreen-docked');
    mapModalEl.classList.remove('hidden');
    isMapModalOpen = true;
    document.body.style.overflow = 'hidden';

    // Always open showing the full concept map proportionally within the viewport
    resetMapView();
    if (mapModalCloseBtn) mapModalCloseBtn.focus();
  }

  function closeMapModal() {
    if (!isMapModalOpen || !mapModalEl) return;
    const canvasWrap = document.getElementById('map-canvas-wrap');
    if (canvasWrap && masteryMapEl) {
      masteryMapEl.appendChild(canvasWrap);
    }
    masteryMapEl.classList.remove('is-fullscreen-docked');
    mapModalEl.classList.add('hidden');
    isMapModalOpen = false;
    dragState.active = false;
    document.body.style.overflow = '';
    resetMapView();

    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
      try { lastFocusedBeforeModal.focus(); } catch (_) {}
    }
    lastFocusedBeforeModal = null;
  }

  function bindCanvasInteractions(canvasWrap) {
    if (!canvasWrap || canvasWrap.getAttribute?.('data-bound') === '1') return;
    canvasWrap.setAttribute?.('data-bound', '1');

    canvasWrap.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      const topicTarget = e.target?.closest ? e.target.closest('[data-map-topic]') : null;
      const nodeTarget = e.target?.closest ? e.target.closest('[data-map-node]') : null;
      dragState = {
        active: true,
        moved: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startOffsetX: mapTransform.x,
        startOffsetY: mapTransform.y,
        canPan: true,
        pendingTopicId: topicTarget ? topicTarget.getAttribute('data-map-topic') : null,
        pendingNodeId: nodeTarget ? nodeTarget.getAttribute('data-map-node') : null,
      };
      if (canvasWrap.classList) {
        canvasWrap.classList.add('is-panning');
      }
    });

    canvasWrap.addEventListener('click', (e) => {
      if (dragState.moved || (Date.now() - lastDragEndedAt < 120)) {
        dragState.moved = false;
        return;
      }
      const nodeTarget = e.target?.closest ? e.target.closest('[data-map-node]') : null;
      if (nodeTarget && viewLevel === 'topic') {
        selectDiagramNode(nodeTarget.getAttribute('data-map-node'));
        return;
      }
      const topicTarget = e.target?.closest ? e.target.closest('[data-map-topic]') : null;
      if (topicTarget) {
        openTopicDiagram(topicTarget.getAttribute('data-map-topic'));
        return;
      }
      if (!isMapModalOpen) {
        openMapModal();
      }
    });

    canvasWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      const stepFactor = e.deltaY < 0 ? 1.16 : 0.86;
      zoomMapBy((s) => s * stepFactor, { clientX: e.clientX, clientY: e.clientY });
    }, { passive: false });
  }

  function syncToolbarAndRelated(activeTopic, renderedPayload) {
    const isTopicView = viewLevel === 'topic' && Boolean(activeTopic);

    if (mapBackOverviewBtn) {
      mapBackOverviewBtn.classList.toggle('hidden', !isTopicView);
      mapBackOverviewBtn.textContent = t('top_back_overview');
    }
    if (mapModalBackOverviewBtn) {
      mapModalBackOverviewBtn.classList.toggle('hidden', !isTopicView);
      mapModalBackOverviewBtn.textContent = t('top_back_main_diagram');
    }

    if (mapHeadingTitleEl) {
      mapHeadingTitleEl.textContent = isTopicView ? activeTopic.name : t('top_overview_title');
    }
    if (mapModalTitleEl) {
      mapModalTitleEl.textContent = isTopicView ? activeTopic.name : t('top_overview_title');
    }

    if (mapHeadingSubEl) {
      mapHeadingSubEl.textContent = isTopicView
        ? `${activeTopic.chapter_group ? `${activeTopic.chapter_group} · ` : ''}${activeTopic.source_pages ? `${t('label_pages')} ${activeTopic.source_pages}` : ''}`
        : t('top_overview_sub');
    }

    if (mapRationaleBarEl) {
      const rationale = isTopicView && renderedPayload && renderedPayload.rationale;
      if (rationale) {
        mapRationaleBarEl.classList.remove('hidden');
        mapRationaleBarEl.textContent = rationale;
      } else {
        mapRationaleBarEl.classList.add('hidden');
        mapRationaleBarEl.textContent = '';
      }
    }

    if (mapRelatedBarEl) {
      const scoped = getScopedTopics();
      const byId = new Map(scoped.map((tp) => [String(tp.id), tp]));
      const relatedIds = (isTopicView && activeTopic.diagram_data && Array.isArray(activeTopic.diagram_data.related_topic_ids))
        ? activeTopic.diagram_data.related_topic_ids
        : [];
      const relatedTopics = relatedIds
        .map((id) => byId.get(String(id)))
        .filter(Boolean);

      if (isTopicView && relatedTopics.length) {
        mapRelatedBarEl.classList.remove('hidden');
        mapRelatedBarEl.innerHTML = `
          <span class="map-related-label">${escapeHtml(t('top_related_hdr'))}</span>
          ${relatedTopics.map((rt) => `
            <button type="button" class="map-related-pill" data-jump-topic="${escapeHtml(rt.id)}">
              ${escapeHtml(rt.name)} →
            </button>
          `).join('')}
        `;
        mapRelatedBarEl.querySelectorAll('[data-jump-topic]').forEach((btn) => {
          btn.addEventListener('click', () => {
            openTopicDiagram(btn.getAttribute('data-jump-topic'));
          });
        });
      } else {
        mapRelatedBarEl.classList.add('hidden');
        mapRelatedBarEl.innerHTML = '';
      }
    }
  }

  function renderInteractiveMap() {
    if (!backendAvailable) {
      closeMapModal();
      syncToolbarAndRelated(null, null, null);
      if (mapFullscreenBtn) mapFullscreenBtn.classList.add('hidden');
      masteryMapEl.innerHTML = `
        <div class="empty-state" style="min-height:260px; justify-content:center;">
          <span class="icon-box icon-box-green">🧠</span>
          <h4>${escapeHtml(t('nav_topics'))}</h4>
          <p>${escapeHtml(t('dash_no_topics_sub'))}</p>
        </div>
      `;
      return;
    }

    const scoped = getScopedTopics();

    if (!scoped.length) {
      closeMapModal();
      syncToolbarAndRelated(null, null, null);
      if (mapFullscreenBtn) mapFullscreenBtn.classList.add('hidden');
      if (isExtracting) {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-orange">⏳</span>
            <h4>${escapeHtml(t('top_generating_btn'))}</h4>
            <p>${escapeHtml(t('top_generating_sub'))}</p>
          </div>
        `;
      } else if (selectedMaterialId) {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-green">🧠</span>
            <h4>${escapeHtml(t('top_none_title'))}</h4>
            <p>${escapeHtml(t('top_none_mat_sub'))}</p>
            <button type="button" class="btn btn-primary btn-sm js-generate-topics-action">${escapeHtml(t('top_generate_btn'))}</button>
          </div>
        `;
      } else if (materialsCache.length > 0 && !selectedMaterialId) {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-green">📚</span>
            <h4>${escapeHtml(t('top_select_mat_title'))}</h4>
            <p>${escapeHtml(t('top_select_mat_sub'))}</p>
          </div>
        `;
      } else {
        masteryMapEl.innerHTML = `
          <div class="empty-state" style="min-height:260px; justify-content:center;">
            <span class="icon-box icon-box-green">🧠</span>
            <h4>${escapeHtml(t('top_none_title'))}</h4>
            <p>${escapeHtml(t('top_none_sub'))}</p>
            <a href="upload.html" class="btn btn-primary btn-sm">${escapeHtml(t('dash_open_library'))}</a>
          </div>
        `;
      }
      return;
    }

    const activeTopic = viewLevel === 'topic' && selectedTopicId
      ? (activeTopicDetail && String(activeTopicDetail.id) === String(selectedTopicId)
        ? activeTopicDetail
        : scoped.find((tp) => String(tp.id) === String(selectedTopicId)))
      : null;

    if (viewLevel === 'topic' && !activeTopic) {
      viewLevel = 'overview';
    }

    const Diagrams = window.ConceptIQDiagrams;
    let rendered;
    if (viewLevel === 'topic' && activeTopic) {
      rendered = Diagrams.renderLevel2TopicSvg({
        topic: activeTopic,
        selectedNodeId,
        t,
        escapeHtml,
        normalizeStatus,
      });
      syncToolbarAndRelated(activeTopic, rendered.payload);
    } else {
      rendered = Diagrams.renderLevel1OverviewSvg({
        topics: scoped,
        selectedTopicId,
        t,
        escapeHtml,
        normalizeStatus,
      });
      syncToolbarAndRelated(null, null);
    }

    baseViewBox = { width: rendered.width, height: rendered.height };

    if (mapFullscreenBtn) mapFullscreenBtn.classList.remove('hidden');

    const mapTargetHost = (isMapModalOpen && mapModalStageEl) ? mapModalStageEl : masteryMapEl;
    if (isMapModalOpen) {
      masteryMapEl.innerHTML = '';
      masteryMapEl.classList.add('is-fullscreen-docked');
    } else {
      masteryMapEl.classList.remove('is-fullscreen-docked');
    }

    mapTargetHost.innerHTML = `
      <div id="map-canvas-wrap" class="map-canvas-wrap ${mapTransform.scale > 1.01 ? 'is-zoomed' : ''}">
        <svg id="map-svg" class="map-svg" viewBox="0 0 ${baseViewBox.width} ${baseViewBox.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(viewLevel === 'topic' && activeTopic ? activeTopic.name : t('top_overview_title'))}">
          <g id="map-viewport" transform="translate(${mapTransform.x}, ${mapTransform.y}) scale(${mapTransform.scale})">
            ${rendered.markup}
          </g>
        </svg>
        <span class="map-expand-hint">⤢ ${escapeHtml(t('top_map_expand_hint'))}</span>
      </div>
    `;

    bindCanvasInteractions(document.getElementById('map-canvas-wrap'));
    syncMapZoomVisuals();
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
          <h4>${escapeHtml(t('top_list_heading'))}</h4>
          <p>${escapeHtml(t('dash_no_topics_sub'))}</p>
        </div>
      `;
      return;
    }

    const scoped = getScopedTopics();
    const filtered = getFilteredTopics();
    topicsCountEl.textContent = String(filtered.length);

    if (!scoped.length) {
      if (isExtracting) {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <span class="icon-box icon-box-orange">⏳</span>
            <h4>${escapeHtml(t('top_generating_btn'))}</h4>
            <p>${escapeHtml(t('top_generating_sub'))}</p>
          </div>
        `;
      } else if (selectedMaterialId) {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <h4>${escapeHtml(t('top_none_title'))}</h4>
            <p>${escapeHtml(t('top_none_mat_sub'))}</p>
            <button type="button" class="btn btn-primary btn-sm js-generate-topics-action">${escapeHtml(t('top_generate_btn'))}</button>
          </div>
        `;
      } else if (materialsCache.length > 0 && !selectedMaterialId) {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <h4>${escapeHtml(t('top_select_mat_title'))}</h4>
            <p>${escapeHtml(t('top_select_mat_sub'))}</p>
          </div>
        `;
      } else {
        topicsListEl.innerHTML = `
          <div class="empty-state">
            <h4>${escapeHtml(t('top_none_title'))}</h4>
            <p>${escapeHtml(t('top_none_sub'))}</p>
            <a href="upload.html" class="btn btn-primary btn-sm">${escapeHtml(t('dash_open_library'))}</a>
          </div>
        `;
      }
      return;
    }

    if (!filtered.length) {
      topicsListEl.innerHTML = `
        <div class="empty-state">
          <h4>${escapeHtml(t('top_match_none_title'))}</h4>
          <p>${escapeHtml(t('top_match_none_sub'))}</p>
        </div>
      `;
      return;
    }

    const groups = window.ConceptIQDiagrams.groupTopicsByChapter(filtered, t);

    topicsListEl.innerHTML = `
      <div class="topics-chapter-stack">
        ${groups.map((grp) => {
          const pages = grp.topics.flatMap((tp) => [tp.source_page_start, tp.source_page_end]).filter((p) => typeof p === 'number');
          const pageSpan = pages.length
            ? `${escapeHtml(t('label_pages'))} ${Math.min(...pages)}${Math.max(...pages) !== Math.min(...pages) ? `–${Math.max(...pages)}` : ''}`
            : '';

          return `
            <section class="topics-chapter-section">
              <div class="topics-chapter-header">
                <h3 class="topics-chapter-title">${escapeHtml(grp.label)}</h3>
                <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                  ${pageSpan ? `<span class="badge badge-neutral">${pageSpan}</span>` : ''}
                  <span class="badge badge-green">${grp.topics.length} ${grp.topics.length === 1 ? escapeHtml(t('top_topic_word')) : escapeHtml(t('top_topics_word'))}</span>
                </div>
              </div>
              <div class="topics-cards-grid">
                ${grp.topics.map((tItem) => {
                  const st = normalizeStatus(tItem);
                  const vis = statusVisual(st);
                  const isSelected = String(tItem.id) === String(selectedTopicId);
                  const subs = getSubtopics(tItem);
                  const matTitle = getMaterialTitle(tItem);
                  const hasScore = typeof tItem.mastery_score === 'number';
                  const pct = hasScore ? Math.round(tItem.mastery_score) : null;
                  const matId = encodeURIComponent(tItem.material_id || selectedMaterialId || '');
                  const topId = encodeURIComponent(tItem.id);

                  return `
                    <article class="topic-card ${vis.cardCls} ${isSelected ? 'is-selected' : ''}" data-topic-card="${escapeHtml(tItem.id)}">
                      <div>
                        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                          <span class="badge ${vis.badgeCls}">${escapeHtml(vis.label)}</span>
                          ${pct !== null ? `<span class="text-xs" style="font-weight:700; color:${vis.color};">${pct}%</span>` : ''}
                        </div>
                        <h3 style="font-size:15.5px; color:#173D35; margin-bottom:4px;">${escapeHtml(tItem.name)}</h3>
                        <div class="text-xs muted" style="margin-bottom:8px;">
                          ${matTitle ? `📚 ${escapeHtml(matTitle)} · ` : ''}${tItem.source_pages ? `${escapeHtml(t('label_pages'))} ${escapeHtml(tItem.source_pages)} · ` : ''}${subs.length} ${subs.length === 1 ? escapeHtml(t('top_subtopic_single')) : escapeHtml(t('top_subtopic_plural'))}
                        </div>
                        ${pct !== null ? `
                          <div class="progress-track" style="height:7px; background:rgba(255,255,255,0.8);">
                            <div class="progress-fill ${st === 'needs_practice' || st === 'developing' ? 'progress-fill-orange' : ''}" style="width:${pct}%"></div>
                          </div>
                        ` : ''}
                      </div>

                      <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary btn-sm" data-view-details="${escapeHtml(tItem.id)}">${escapeHtml(t('top_explore_diagram'))}</button>
                        <a href="quiz.html?materialId=${matId}&topicId=${topId}&autostart=1" class="btn btn-primary btn-sm" data-practice-link="${escapeHtml(tItem.id)}" data-practice-mat="${escapeHtml(tItem.material_id || selectedMaterialId || '')}">${escapeHtml(t('nav_quiz'))}</a>
                      </div>
                    </article>
                  `;
                }).join('')}
              </div>
            </section>
          `;
        }).join('')}
      </div>
    `;

    topicsListEl.querySelectorAll('[data-view-details]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTopicDiagram(btn.getAttribute('data-view-details'), { scrollMap: true });
      });
    });

    topicsListEl.querySelectorAll('[data-topic-card]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('a, button')) return;
        openTopicDiagram(card.getAttribute('data-topic-card'), { scrollMap: true });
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
        <h4>${escapeHtml(t('top_sel_topic_title'))}</h4>
        <p>${escapeHtml(t('top_sel_topic_sub'))}</p>
      </div>
    `;
  }

  function returnToOverview() {
    viewLevel = 'overview';
    selectedNodeId = '';
    resetMapView();
    renderInteractiveMap();
    if (selectedTopicId) {
      const topic = activeTopicDetail && String(activeTopicDetail.id) === String(selectedTopicId)
        ? activeTopicDetail
        : allTopics.find((tp) => String(tp.id) === String(selectedTopicId));
      if (topic) renderTopicOrNodeDetail(topic);
      else renderEmptyDetailPanel();
    } else {
      renderEmptyDetailPanel();
    }
  }

  function openTopicDiagram(topicId, opts = {}) {
    selectedTopicId = String(topicId);
    selectedNodeId = '';
    viewLevel = 'topic';
    API.setSelectedTopicId(selectedTopicId);
    resetMapView();
    renderInteractiveMap();
    renderTopicCards();
    loadTopicDetail(selectedTopicId);
    if (opts.scrollMap) {
      document.querySelector('.topics-visual-grid')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function selectDiagramNode(nodeId) {
    selectedNodeId = String(nodeId || '');
    renderInteractiveMap();
    const topic = (activeTopicDetail && String(activeTopicDetail.id) === String(selectedTopicId))
      ? activeTopicDetail
      : allTopics.find((tp) => String(tp.id) === String(selectedTopicId));
    if (topic) renderTopicOrNodeDetail(topic);
  }

  function selectTopic(topicId) {
    openTopicDiagram(topicId);
  }

  function renderTopicOrNodeDetail(topic) {
    if (!topic) {
      renderEmptyDetailPanel();
      return;
    }

    const lang = API.getPreferredLanguage();
    const st = normalizeStatus(topic);
    const vis = statusVisual(st);
    const keyPoints = Array.isArray(topic.key_points) ? topic.key_points : [];
    const subtopics = getSubtopics(topic);
    const matId = topic.material_id || selectedMaterialId || '';
    const matTitle = getMaterialTitle(topic);
    const scoreText = typeof topic.mastery_score === 'number'
      ? `${Math.round(topic.mastery_score)}%`
      : '';
    const payload = window.ConceptIQDiagrams.normalizeDiagramPayload(topic, t);
    const activeNode = selectedNodeId
      ? payload.nodes.find((n) => String(n.id) === String(selectedNodeId))
      : null;

    if (activeNode && activeNode.kind !== 'core') {
      const matchedSub = activeNode.subtopic_id
        ? subtopics.find((s) => String(s.id) === String(activeNode.subtopic_id))
        : null;
      const nodePage = activeNode.page_number ?? matchedSub?.page_number ?? topic.source_page_start;
      const pageLabel = typeof nodePage === 'number'
        ? `${t('label_pages')} ${nodePage}`
        : (topic.source_pages ? `${t('label_pages')} ${topic.source_pages}` : '');
      const nodeExplanation = activeNode.summary || matchedSub?.summary || topic.explanation || topic.summary || t('top_summary_fallback');
      const nodeById = new Map(payload.nodes.map((n) => [n.id, n]));
      const links = payload.edges
        .filter((e) => e.from_id === activeNode.id || e.to_id === activeNode.id)
        .map((e) => {
          const other = nodeById.get(e.from_id === activeNode.id ? e.to_id : e.from_id);
          if (!other) return '';
          return e.from_id === activeNode.id
            ? `${activeNode.label} → ${e.label ? `${e.label} → ` : ''}${other.label}`
            : `${other.label} → ${e.label ? `${e.label} → ` : ''}${activeNode.label}`;
        })
        .filter(Boolean);
      const askPrompt = lang === 'hi'
        ? `मेरे नोट्स से "${topic.name}" के अंतर्गत "${activeNode.label}" को स्पष्ट रूप से समझाएं।`
        : `Explain "${activeNode.label}" under "${topic.name}" clearly using my notes.`;

      detailPanelEl.innerHTML = `
        <div style="display:grid; gap:14px;">
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="detail-back-topic-btn">${escapeHtml(t('top_back_topic'))}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="detail-back-overview-btn">${escapeHtml(t('top_back_overview'))}</button>
          </div>
          <div>
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:8px;">
              <span class="badge ${vis.badgeCls}">${escapeHtml(vis.label)}</span>
              ${pageLabel ? `<span class="badge badge-neutral">📖 ${escapeHtml(pageLabel)}</span>` : ''}
            </div>
            <h3 style="font-size:18px; color:#173D35; margin-bottom:4px;">${escapeHtml(activeNode.label)}</h3>
            <div class="text-xs muted">📚 ${escapeHtml(topic.name)}${matTitle ? ` · ${escapeHtml(matTitle)}` : ''}</div>
          </div>

          <div class="card card-green-tint" style="padding:13px 15px; box-shadow:none;">
            <div class="eyebrow">${escapeHtml(t('top_summary_eyebrow'))} (${lang === 'hi' ? escapeHtml(t('lang_hi_short')) : escapeHtml(t('lang_en'))})</div>
            <p class="text-sm">${escapeHtml(nodeExplanation)}</p>
          </div>

          ${links.length ? `
            <div>
              <h4 style="font-size:13.5px; margin-bottom:8px; color:#173D35;">${escapeHtml(t('top_node_links_hdr'))}</h4>
              <ul style="margin:0; padding-left:18px; display:grid; gap:5px;" class="text-xs muted">
                ${links.map((ln) => `<li>${escapeHtml(ln)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}

          <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
            <a href="quiz.html?materialId=${encodeURIComponent(matId)}&topicId=${encodeURIComponent(topic.id)}&autostart=1" class="btn btn-primary btn-sm" id="detail-practice-btn">✍️ ${escapeHtml(t('nav_quiz'))}</a>
            <a href="ask.html?materialId=${encodeURIComponent(matId)}&q=${encodeURIComponent(askPrompt)}" class="btn btn-orange-soft btn-sm" id="detail-ask-btn">💬 ${escapeHtml(t('nav_ask'))}</a>
          </div>
        </div>
      `;

      document.getElementById('detail-back-topic-btn')?.addEventListener('click', () => selectDiagramNode(''));
      document.getElementById('detail-back-overview-btn')?.addEventListener('click', returnToOverview);
      document.getElementById('detail-practice-btn')?.addEventListener('click', () => {
        API.setSelectedMaterialId(matId);
        API.setSelectedTopicId(topic.id);
      });
      document.getElementById('detail-ask-btn')?.addEventListener('click', () => {
        API.setSelectedMaterialId(matId);
      });
      return;
    }

    const askPromptText = lang === 'hi'
      ? `मेरे नोट्स से "${topic.name}" को मुख्य बिंदुओं के साथ सरल भाषा में समझाएं।`
      : `Explain ${topic.name} clearly with key details from my notes.`;
    const askQuestion = encodeURIComponent(askPromptText);

    const hasPrevPractice = typeof topic.last_score === 'number'
      || typeof topic.attempts_count === 'number'
      || Boolean(topic.last_practiced_at);

    detailPanelEl.innerHTML = `
      <div style="display:grid; gap:15px;">
        ${viewLevel === 'topic' ? `
          <div>
            <button type="button" class="btn btn-secondary btn-sm" id="detail-back-overview-btn">${escapeHtml(t('top_back_overview'))}</button>
          </div>
        ` : ''}
        <div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:8px;">
            <span class="badge ${vis.badgeCls}">${escapeHtml(vis.label)}</span>
            ${scoreText ? `<span class="badge badge-neutral">${escapeHtml(scoreText)}</span>` : ''}
          </div>
          <h3 style="font-size:19px; color:#173D35; margin-bottom:4px;">${escapeHtml(topic.name)}</h3>
          ${matTitle ? `<div class="text-xs muted">📚 ${escapeHtml(matTitle)}${topic.chapter_group ? ` • ${escapeHtml(topic.chapter_group)}` : ''}${topic.source_pages ? ` • ${escapeHtml(t('label_pages'))} ${escapeHtml(topic.source_pages)}` : ''}</div>` : ''}
        </div>

        <div class="card card-green-tint" style="padding:13px 15px; box-shadow:none;">
          <div class="eyebrow">${escapeHtml(t('top_summary_eyebrow'))} (${lang === 'hi' ? escapeHtml(t('lang_hi_short')) : escapeHtml(t('lang_en'))})</div>
          <p class="text-sm">${escapeHtml(topic.explanation || topic.summary || t('top_summary_fallback'))}</p>
        </div>

        ${subtopics.length ? `
          <div>
            <h4 style="font-size:13.5px; margin-bottom:8px; color:#173D35;">${escapeHtml(t('top_subtopics_hdr'))} (${subtopics.length})</h4>
            <div style="display:flex; gap:7px; flex-wrap:wrap;">
              ${subtopics.map((sub) => {
                const subId = sub && sub.id ? String(sub.id) : '';
                const matchedNode = payload.nodes.find((n) => n.subtopic_id && String(n.subtopic_id) === subId);
                const subName = typeof sub === 'string' ? sub : (sub.name || sub.title);
                const pg = sub && typeof sub.page_number === 'number' ? ` (${t('top_page_short')} ${sub.page_number})` : '';
                if (matchedNode) {
                  return `<button type="button" class="subtopic-chip-btn ${String(selectedNodeId) === String(matchedNode.id) ? 'is-active' : ''}" data-chip-node="${escapeHtml(matchedNode.id)}">${escapeHtml(subName)}${escapeHtml(pg)}</button>`;
                }
                return `<span class="badge badge-neutral">${escapeHtml(subName)}${escapeHtml(pg)}</span>`;
              }).join('')}
            </div>
          </div>
        ` : ''}

        ${keyPoints.length ? `
          <div>
            <h4 style="font-size:13.5px; margin-bottom:8px; color:#173D35;">${escapeHtml(t('top_keypoints_hdr'))}</h4>
            <ul style="margin:0; padding-left:18px; display:grid; gap:5px;" class="text-xs muted">
              ${keyPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}

        ${hasPrevPractice ? `
          <div class="card" style="background:var(--bg); padding:12px 14px; box-shadow:none;">
            <h4 style="font-size:13px; margin-bottom:6px; color:#173D35;">${escapeHtml(t('top_prev_perf_hdr'))}</h4>
            <div style="display:flex; gap:12px; flex-wrap:wrap;" class="text-xs muted">
              ${typeof topic.last_score === 'number' ? `<span>${escapeHtml(t('top_last_score'))} <strong>${Math.round(topic.last_score)}%</strong></span>` : ''}
              ${typeof topic.attempts_count === 'number' ? `<span>${escapeHtml(t('top_attempts'))} <strong>${topic.attempts_count}</strong></span>` : ''}
              ${topic.last_practiced_at ? `<span>${escapeHtml(t('top_last_practiced'))} <strong>${formatDate(topic.last_practiced_at)}</strong></span>` : ''}
            </div>
          </div>
        ` : ''}

        <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
          <a href="quiz.html?materialId=${encodeURIComponent(matId)}&topicId=${encodeURIComponent(topic.id)}&autostart=1" class="btn btn-primary btn-sm" id="detail-practice-btn">✍️ ${escapeHtml(t('nav_quiz'))}</a>
          <a href="ask.html?materialId=${encodeURIComponent(matId)}&q=${askQuestion}" class="btn btn-orange-soft btn-sm" id="detail-ask-btn">💬 ${escapeHtml(t('nav_ask'))}</a>
        </div>
      </div>
    `;

    document.getElementById('detail-back-overview-btn')?.addEventListener('click', returnToOverview);
    detailPanelEl.querySelectorAll('[data-chip-node]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (viewLevel !== 'topic') {
          viewLevel = 'topic';
          resetMapView();
        }
        selectDiagramNode(btn.getAttribute('data-chip-node'));
      });
    });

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

  async function loadTopicDetail(topicId) {
    detailPanelEl.innerHTML = '<div class="skeleton" style="height:220px;"></div>';
    const lang = API.getPreferredLanguage();
    const res = await API.getTopicDetail(topicId, lang);

    const fallback = allTopics.find((t) => String(t.id) === String(topicId));
    const topic = res.ok && res.data ? res.data : fallback;
    activeTopicDetail = topic || null;

    if (!topic) {
      renderEmptyDetailPanel();
      return;
    }

    if (viewLevel === 'topic') {
      renderInteractiveMap();
    }
    renderTopicOrNodeDetail(topic);
  }

  async function runMapAnalysisForMaterial(materialId, { force = false } = {}) {
    if (!materialId || isAnalyzingMap) return;
    isAnalyzingMap = true;
    analyzedMaterials.add(String(materialId));
    if (!extractNotice || force) {
      extractNotice = { kind: 'loading', message: t('top_analyzing_msg') };
    }
    syncExtractControls();

    const res = await API.analyzeTopicMap({
      materialId,
      language: API.getPreferredLanguage(),
      force
    });

    isAnalyzingMap = false;
    if (res.ok && res.data && Array.isArray(res.data.items)) {
      const updatedById = new Map(res.data.items.map((tp) => [String(tp.id), tp]));
      allTopics = allTopics.map((tp) => updatedById.get(String(tp.id)) || tp);
      if (selectedTopicId && updatedById.has(String(selectedTopicId))) {
        activeTopicDetail = updatedById.get(String(selectedTopicId));
      }
      extractNotice = force ? { kind: 'success', message: t('top_generate_success') } : null;
      syncExtractControls();
      renderInteractiveMap();
      renderTopicCards();
      if (activeTopicDetail) renderTopicOrNodeDetail(activeTopicDetail);
    } else {
      extractNotice = null;
      syncExtractControls();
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
      activeTopicDetail = null;
      syncExtractControls();
      renderMasteryOverview();
      renderDoughnutChart();
      renderInteractiveMap();
      renderTopicCards();
      renderEmptyDetailPanel();
      return;
    }

    backendAvailable = true;
    allTopics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    syncExtractControls();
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
      selectedNodeId = '';
      activeTopicDetail = null;
      viewLevel = 'overview';
      renderEmptyDetailPanel();
    }

    // Automatically enrich any legacy extracted material lacking diagram_data (preserving all IDs/progress)
    const distinctMats = Array.from(new Set(scoped.map((tp) => tp.material_id).filter(Boolean)));
    const matToAnalyze = selectedMaterialId || (distinctMats.length === 1 ? distinctMats[0] : '');
    if (
      matToAnalyze &&
      !analyzedMaterials.has(String(matToAnalyze)) &&
      scoped.some((tp) => String(tp.material_id) === String(matToAnalyze) && (!tp.diagram_data || !tp.chapter_group))
    ) {
      runMapAnalysisForMaterial(matToAnalyze, { force: false });
    }
  }

  async function handleGenerateTopics() {
    if (isExtracting || !selectedMaterialId) return;
    isExtracting = true;
    extractNotice = { kind: 'loading', message: t('top_generating_sub') };
    syncExtractControls();
    renderInteractiveMap();
    renderTopicCards();

    const res = await API.extractTopics({
      materialId: selectedMaterialId,
      language: API.getPreferredLanguage(),
      force: false
    });

    isExtracting = false;

    if (!res.ok) {
      const msg = res.networkError
        ? t('err_service_unavailable')
        : (res.error || t('top_generate_fail'));
      extractNotice = { kind: 'error', message: msg };
      syncExtractControls();
      renderInteractiveMap();
      renderTopicCards();
      showToast(t('top_generate_fail'), 'error');
      return;
    }

    extractNotice = { kind: 'success', message: t('top_generate_success') };
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    showToast(t('top_generate_success'), 'success');
    await loadTopicsOnly();
  }

  async function loadAll() {
    const matRes = await API.listMaterials();
    if (matRes.ok) {
      materialsCache = Array.isArray(matRes.data) ? matRes.data : (matRes.data && matRes.data.items) || [];
      materialTitleById = new Map();
      materialsCache.forEach((m) => {
        if (m && m.id) materialTitleById.set(String(m.id), m.title || '');
      });
      materialSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_materials'))}</option>` +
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
    selectedNodeId = '';
    activeTopicDetail = null;
    viewLevel = 'overview';
    extractNotice = null;
    API.setSelectedMaterialId(selectedMaterialId);
    API.setSelectedTopicId('');
    loadTopicsOnly();
  });

  if (mapBackOverviewBtn) {
    mapBackOverviewBtn.addEventListener('click', returnToOverview);
  }
  if (mapReanalyzeBtn) {
    mapReanalyzeBtn.addEventListener('click', () => {
      if (selectedMaterialId) runMapAnalysisForMaterial(selectedMaterialId, { force: true });
    });
  }
  if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', resetMapView);
  }

  if (generateTopicsBtn) {
    generateTopicsBtn.addEventListener('click', handleGenerateTopics);
  }
  [masteryMapEl, topicsListEl].forEach((container) => {
    if (container) {
      container.addEventListener('click', (e) => {
        const trigger = e.target.closest('.js-generate-topics-action');
        if (trigger) handleGenerateTopics();
      });
    }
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

  window.addEventListener('pointermove', (e) => {
    if (!dragState.active) return;
    const dxPx = e.clientX - dragState.startClientX;
    const dyPx = e.clientY - dragState.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) {
      dragState.moved = true;
    }
    if (!dragState.canPan || !dragState.moved) return;

    const svgEl = document.getElementById('map-svg');
    const meetScale = getSvgMeetScale(svgEl);
    mapTransform.x = Number((dragState.startOffsetX + dxPx / meetScale).toFixed(2));
    mapTransform.y = Number((dragState.startOffsetY + dyPx / meetScale).toFixed(2));
    applyMapTransform();
  });

  function endMapDrag() {
    if (!dragState.active) return;
    if (dragState.moved && dragState.canPan) {
      lastDragEndedAt = Date.now();
    }
    dragState.active = false;
    dragState.moved = false;
    const canvasWrap = document.getElementById('map-canvas-wrap');
    if (canvasWrap) canvasWrap.classList.remove('is-panning');
  }

  window.addEventListener('pointerup', endMapDrag);
  window.addEventListener('pointercancel', endMapDrag);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isMapModalOpen) {
      closeMapModal();
    }
  });

  zoomInBtn.addEventListener('click', () => {
    zoomMapBy((s) => s * 1.25);
  });

  zoomOutBtn.addEventListener('click', () => {
    zoomMapBy((s) => s * 0.8);
  });

  zoomFitBtn.addEventListener('click', resetMapView);

  if (mapFullscreenBtn) {
    mapFullscreenBtn.addEventListener('click', openMapModal);
  }
  if (mapModalZoomInBtn) {
    mapModalZoomInBtn.addEventListener('click', () => zoomMapBy((s) => s * 1.25));
  }
  if (mapModalZoomOutBtn) {
    mapModalZoomOutBtn.addEventListener('click', () => zoomMapBy((s) => s * 0.8));
  }
  if (mapModalZoomResetBtn) {
    mapModalZoomResetBtn.addEventListener('click', resetMapView);
  }
  if (mapModalBackOverviewBtn) {
    mapModalBackOverviewBtn.addEventListener('click', returnToOverview);
  }
  if (mapModalCloseBtn) {
    mapModalCloseBtn.addEventListener('click', closeMapModal);
  }
  if (mapModalEl) {
    mapModalEl.addEventListener('click', (e) => {
      if (e.target === mapModalEl) {
        closeMapModal();
      }
    });
  }

  loadAll();
});
