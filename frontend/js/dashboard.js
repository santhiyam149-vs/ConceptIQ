/**
 * ConceptIQ — Connected Learning Dashboard Logic
 * Connects directly with Study Materials, Topics, Practice, and Revision APIs.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, formatDate, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const statTopicsEl = document.getElementById('stat-topics-explored');
  const statQuestionsEl = document.getElementById('stat-questions-answered');
  const statWeakEl = document.getElementById('stat-weak-topics');
  const statRevisionsEl = document.getElementById('stat-revisions-due');

  const continueEl = document.getElementById('dashboard-continue');
  const focusBodyEl = document.getElementById('dashboard-focus-body');
  const recentMaterialsEl = document.getElementById('dashboard-recent-materials');

  const focusRevTab = document.getElementById('focus-tab-revision');
  const focusPracTab = document.getElementById('focus-tab-practice');

  let activeFocusTab = 'revision';
  let state = {
    hasBackend: false,
    dashOk: false,
    matOk: false,
    topicsOk: false,
    revsOk: false,
    dashData: {},
    materials: [],
    topics: [],
    revisions: [],
    materialTitleById: new Map()
  };

  function renderUnavailableBanner(targetEl) {
    if (!targetEl) return;
    targetEl.innerHTML = `
      <div class="status-banner status-banner-error" role="alert" style="margin-bottom:0;">
        <div><strong>${escapeHtml(t('err_service_unavailable'))}</strong> — ${escapeHtml(t('err_check_back'))}</div>
      </div>
    `;
  }

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      if (authReady) loadDashboard();
    }
  });
  if (!authUser) return;
  authReady = true;

  function setLoading() {
    continueEl.innerHTML = '<div class="skeleton" style="height:64px;"></div>';
    focusBodyEl.innerHTML = '<div class="skeleton" style="height:88px;"></div>';
    recentMaterialsEl.innerHTML = '<div class="skeleton" style="height:88px;"></div>';
  }

  function normalizeTopicStatus(topic) {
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

  function masteryBadge(topic) {
    const st = normalizeTopicStatus(topic);
    const pct = typeof topic.mastery_score === 'number' ? ` · ${Math.round(topic.mastery_score)}%` : '';
    if (st === 'mastered') return `<span class="badge badge-green">${escapeHtml(t('status_mastered'))}${pct}</span>`;
    if (st === 'developing') return `<span class="badge badge-orange">${escapeHtml(t('status_developing'))}${pct}</span>`;
    if (st === 'needs_practice') return `<span class="badge badge-orange">${escapeHtml(t('status_needs_practice'))}${pct}</span>`;
    return `<span class="badge badge-neutral">${escapeHtml(t('status_not_tested'))}</span>`;
  }

  function materialStatusBadge(status) {
    const s = String(status || 'ready').toLowerCase();
    if (s === 'processing' || s === 'pending') return `<span class="badge badge-orange">${escapeHtml(t('label_processing'))}</span>`;
    if (s === 'failed' || s === 'error') return `<span class="badge badge-red">${escapeHtml(t('label_needs_retry'))}</span>`;
    return `<span class="badge badge-green">${escapeHtml(t('label_ready'))}</span>`;
  }

  function resolveMaterialTitle(item) {
    if (item.material_title) return item.material_title;
    if (item.material_id && state.materialTitleById.has(String(item.material_id))) {
      return state.materialTitleById.get(String(item.material_id));
    }
    return '';
  }

  function persistContext(materialId, topicId) {
    if (materialId) API.setSelectedMaterialId(materialId);
    if (topicId) API.setSelectedTopicId(topicId);
  }

  function renderContinueLearning() {
    const dashTopics = Array.isArray(state.dashData.recent_topics)
      ? state.dashData.recent_topics
      : (state.dashData.continue_learning && state.dashData.continue_learning.material_id
        ? [state.dashData.continue_learning]
        : []);

    const topicItems = dashTopics.length ? dashTopics : state.topics;

    if (!topicItems.length) {
      if (!state.hasBackend || (!state.dashOk && !state.topicsOk)) {
        renderUnavailableBanner(continueEl);
        return;
      }
      continueEl.innerHTML = `
        <div class="dash-empty-compact">
          <span class="text-sm muted">${escapeHtml(t('dash_no_topics'))}</span>
          <div style="display:flex; gap:12px;">
            <a href="topics.html" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_concept_map_link'))}</a>
            <a href="upload.html" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_open_library'))}</a>
          </div>
        </div>
      `;
      return;
    }

    continueEl.innerHTML = `
      <div class="dash-list">
        ${topicItems.slice(0, 4).map((item) => {
          const rawMatId = item.material_id || '';
          const rawTopId = item.topic_id || item.id || '';
          const matId = encodeURIComponent(rawMatId);
          const topId = encodeURIComponent(rawTopId);
          const topicHref = `topics.html?materialId=${matId}${rawTopId ? `&topicId=${topId}` : ''}`;
          const practiceHref = `quiz.html?materialId=${matId}${rawTopId ? `&topicId=${topId}` : ''}&autostart=1`;
          const sourceTitle = resolveMaterialTitle(item);

          return `
            <div class="dash-row">
              <div class="dash-row-main">
                <a href="${topicHref}" class="dash-row-title" data-ctx-mat="${escapeHtml(rawMatId)}" data-ctx-top="${escapeHtml(rawTopId)}" style="display:inline-block;">
                  ${escapeHtml(item.topic_name || item.name || item.material_title)}
                </a>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:4px;">
                  ${sourceTitle ? `<span class="text-xs muted">📚 ${escapeHtml(sourceTitle)}</span>` : ''}
                  ${masteryBadge(item)}
                </div>
              </div>
              <a href="${practiceHref}" class="btn btn-primary btn-sm" data-ctx-mat="${escapeHtml(rawMatId)}" data-ctx-top="${escapeHtml(rawTopId)}">${escapeHtml(t('dash_practise_btn'))}</a>
            </div>
          `;
        }).join('')}
      </div>
    `;

    continueEl.querySelectorAll('[data-ctx-mat]').forEach((el) => {
      el.addEventListener('click', () => {
        persistContext(el.getAttribute('data-ctx-mat'), el.getAttribute('data-ctx-top'));
      });
    });
  }

  function getDueRevisionsList() {
    if (Array.isArray(state.dashData.revision_reminders)) {
      return state.dashData.revision_reminders;
    }
    return state.revisions.filter((r) => {
      const st = String(r.status || '').toLowerCase();
      return st !== 'completed' && st !== 'done';
    });
  }

  function getWeakTopicsList() {
    if (Array.isArray(state.dashData.weak_topics)) {
      return state.dashData.weak_topics;
    }
    return state.topics.filter((t) => normalizeTopicStatus(t) === 'needs_practice');
  }

  function renderFocusPanel() {
    if (activeFocusTab === 'revision') {
      const dueRevs = getDueRevisionsList();
      if (!dueRevs.length) {
        const revsAvailable = Array.isArray(state.dashData.revision_reminders) || state.revsOk;
        if (!state.hasBackend || !revsAvailable) {
          renderUnavailableBanner(focusBodyEl);
          return;
        }
        focusBodyEl.innerHTML = `
          <div class="dash-empty-compact">
            <span class="text-sm muted">${escapeHtml(t('dash_no_revs_due'))}</span>
            <a href="revision.html" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_rev_planner_link'))}</a>
          </div>
        `;
        return;
      }

      focusBodyEl.innerHTML = `
        <div class="dash-list">
          ${dueRevs.slice(0, 4).map((rev) => {
            const rawMatId = rev.material_id || '';
            const rawTopId = rev.topic_id || '';
            const matTitle = resolveMaterialTitle(rev);
            const revDate = rev.recommended_date || rev.due_date;
            return `
              <div class="dash-row">
                <div class="dash-row-main">
                  <a href="revision.html" class="dash-row-title" style="display:inline-block;">${escapeHtml(rev.topic_name)}</a>
                  <div class="text-xs muted" style="margin-top:3px;">
                    ${matTitle ? `📚 ${escapeHtml(matTitle)} • ` : ''}${escapeHtml(t('dash_due_prefix'))} ${formatDate(revDate)}
                  </div>
                </div>
                <a href="quiz.html?materialId=${encodeURIComponent(rawMatId)}&topicId=${encodeURIComponent(rawTopId)}&mode=revision&autostart=1" class="btn btn-orange-soft btn-sm" data-ctx-mat="${escapeHtml(rawMatId)}" data-ctx-top="${escapeHtml(rawTopId)}">${escapeHtml(t('dash_revise_btn'))}</a>
              </div>
            `;
          }).join('')}
        </div>
        <div style="margin-top:12px; text-align:right;">
          <a href="revision.html" class="text-xs" style="color:var(--orange); font-weight:700;">${escapeHtml(t('dash_view_rev_schedule'))}</a>
        </div>
      `;

      focusBodyEl.querySelectorAll('[data-ctx-mat]').forEach((el) => {
        el.addEventListener('click', () => {
          persistContext(el.getAttribute('data-ctx-mat'), el.getAttribute('data-ctx-top'));
        });
      });
      return;
    }

    const weakTopics = getWeakTopicsList();
    if (!weakTopics.length) {
      const weakAvailable = Array.isArray(state.dashData.weak_topics) || state.topicsOk;
      if (!state.hasBackend || !weakAvailable) {
        renderUnavailableBanner(focusBodyEl);
        return;
      }
      focusBodyEl.innerHTML = `
        <div class="dash-empty-compact">
          <span class="text-sm muted">${escapeHtml(t('dash_no_weak'))}</span>
          <a href="topics.html" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_concept_map_link'))}</a>
        </div>
      `;
      return;
    }

    focusBodyEl.innerHTML = `
      <div class="dash-list">
        ${weakTopics.slice(0, 4).map((wt) => {
          const rawMatId = wt.material_id || '';
          const rawTopId = wt.id || wt.topic_id || '';
          const matTitle = resolveMaterialTitle(wt);
          return `
            <div class="dash-row">
              <div class="dash-row-main">
                <a href="topics.html?materialId=${encodeURIComponent(rawMatId)}&topicId=${encodeURIComponent(rawTopId)}" class="dash-row-title" data-ctx-mat="${escapeHtml(rawMatId)}" data-ctx-top="${escapeHtml(rawTopId)}" style="display:inline-block;">${escapeHtml(wt.name || wt.topic_name)}</a>
                <div class="text-xs muted" style="margin-top:3px;">${escapeHtml(wt.reason || matTitle || t('status_needs_practice'))}</div>
              </div>
              <a href="quiz.html?materialId=${encodeURIComponent(rawMatId)}&topicId=${encodeURIComponent(rawTopId)}&autostart=1" class="btn btn-primary btn-sm" data-ctx-mat="${escapeHtml(rawMatId)}" data-ctx-top="${escapeHtml(rawTopId)}">${escapeHtml(t('dash_practise_btn'))}</a>
            </div>
          `;
        }).join('')}
      </div>
      <div style="margin-top:12px; text-align:right;">
        <a href="topics.html?status=needs_practice" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_view_all'))}</a>
      </div>
    `;

    focusBodyEl.querySelectorAll('[data-ctx-mat]').forEach((el) => {
      el.addEventListener('click', () => {
        persistContext(el.getAttribute('data-ctx-mat'), el.getAttribute('data-ctx-top'));
      });
    });
  }

  function renderRecentMaterials() {
    const dashRecents = Array.isArray(state.dashData.recent_materials) ? state.dashData.recent_materials : [];
    const recents = dashRecents.length
      ? dashRecents
      : [...state.materials].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    if (!recents.length) {
      const matsAvailable = (state.dashOk && Array.isArray(state.dashData.recent_materials)) || state.matOk;
      if (!state.hasBackend || !matsAvailable) {
        renderUnavailableBanner(recentMaterialsEl);
        return;
      }
      recentMaterialsEl.innerHTML = `
        <div class="dash-empty-compact">
          <span class="text-sm muted">${escapeHtml(t('dash_no_mats'))}</span>
          <a href="upload.html" class="text-xs" style="color:var(--green); font-weight:700;">${escapeHtml(t('dash_open_library'))}</a>
        </div>
      `;
      return;
    }

    recentMaterialsEl.innerHTML = `
      <div class="dash-list">
        ${recents.slice(0, 4).map((mat) => {
          const typeLabel = mat.source_type === 'pdf' ? t('up_type_pdf') : t('up_type_notes');
          const openHref = `upload.html?openMaterialId=${encodeURIComponent(mat.id)}`;
          return `
            <a href="${openHref}" class="dash-row dash-row-link" data-open-mat="${escapeHtml(mat.id)}">
              <div class="dash-row-main">
                <div class="dash-row-title">${escapeHtml(mat.title)}</div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:4px;" class="text-xs muted">
                  <span class="badge badge-neutral">${escapeHtml(typeLabel)}</span>
                  ${materialStatusBadge(mat.status)}
                  <span>${escapeHtml(t('dash_added'))} ${formatDate(mat.created_at)}</span>
                </div>
              </div>
              <span class="text-xs" style="color:var(--green); font-weight:700; flex-shrink:0;">${escapeHtml(t('dash_open_btn'))} →</span>
            </a>
          `;
        }).join('')}
      </div>
    `;

    recentMaterialsEl.querySelectorAll('[data-open-mat]').forEach((link) => {
      link.addEventListener('click', () => {
        API.setSelectedMaterialId(link.getAttribute('data-open-mat'));
      });
    });
  }

  function renderStats() {
    const d = state.dashData;
    const dueRevs = getDueRevisionsList();
    const weakTopics = getWeakTopicsList();

    const topicsVal = typeof d.topics_explored === 'number'
      ? d.topics_explored
      : (typeof d.topics_count === 'number'
        ? d.topics_count
        : (state.topicsOk ? state.topics.length : null));

    const questionsVal = typeof d.questions_answered === 'number' ? d.questions_answered : null;

    const weakVal = typeof d.weak_topics_count === 'number'
      ? d.weak_topics_count
      : ((state.dashOk || state.topicsOk) ? weakTopics.length : null);

    const revVal = typeof d.revisions_due_count === 'number'
      ? d.revisions_due_count
      : ((state.dashOk || state.revsOk) ? dueRevs.length : null);

    statTopicsEl.textContent = topicsVal !== null ? String(topicsVal) : '—';
    statQuestionsEl.textContent = questionsVal !== null ? String(questionsVal) : '—';
    statWeakEl.textContent = weakVal !== null ? String(weakVal) : '—';
    statRevisionsEl.textContent = revVal !== null ? String(revVal) : '—';
  }

  async function loadDashboard() {
    setLoading();
    const lang = API.getPreferredLanguage();

    const [dashRes, matRes, topRes, revRes] = await Promise.all([
      API.getDashboard(lang),
      API.listMaterials(),
      API.listTopics({ language: lang }),
      API.listRevisions({ language: lang })
    ]);

    const materials = matRes.ok && matRes.data
      ? (Array.isArray(matRes.data) ? matRes.data : (matRes.data.items || []))
      : [];
    const topics = topRes.ok && topRes.data
      ? (Array.isArray(topRes.data) ? topRes.data : (topRes.data.items || []))
      : [];
    const revisions = revRes.ok && revRes.data
      ? (Array.isArray(revRes.data) ? revRes.data : (revRes.data.items || []))
      : [];

    const titleMap = new Map();
    materials.forEach((m) => {
      if (m && m.id) titleMap.set(String(m.id), m.title || '');
    });

    state = {
      hasBackend: dashRes.ok || matRes.ok || topRes.ok || revRes.ok,
      dashOk: dashRes.ok,
      matOk: matRes.ok,
      topicsOk: topRes.ok,
      revsOk: revRes.ok,
      dashData: dashRes.ok && dashRes.data ? dashRes.data : {},
      materials,
      topics,
      revisions,
      materialTitleById: titleMap
    };

    renderStats();
    renderContinueLearning();
    renderFocusPanel();
    renderRecentMaterials();
  }

  function setFocusTab(tab) {
    activeFocusTab = tab;
    const isRev = tab === 'revision';
    focusRevTab.classList.toggle('active', isRev);
    focusRevTab.setAttribute('aria-selected', String(isRev));
    focusPracTab.classList.toggle('active', !isRev);
    focusPracTab.setAttribute('aria-selected', String(!isRev));
    renderFocusPanel();
  }

  focusRevTab.addEventListener('click', () => setFocusTab('revision'));
  focusPracTab.addEventListener('click', () => setFocusTab('practice'));

  // Automatically refresh when returning from Study Materials, Topics, or Practice
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && authReady) loadDashboard();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && authReady) loadDashboard();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'conceptiq_last_activity_at' && authReady) loadDashboard();
  });

  loadDashboard();
});
