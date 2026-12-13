/**
 * ConceptIQ — My Learning Journey Archive Logic
 * Focused strictly on previous conversations, practice attempts, revisions, and material logs.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, formatDate, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const CONV_STORAGE_PREFIX = 'conceptiq_ask_conv_';

  const searchInput = document.getElementById('history-search');
  const materialFilter = document.getElementById('history-material-filter');
  const typeTabs = document.querySelectorAll('[data-history-type]');
  const timelineEl = document.getElementById('history-timeline-container');
  const detailEl = document.getElementById('history-detail-panel');
  const askShortcut = document.getElementById('history-ask-shortcut');

  const params = new URLSearchParams(window.location.search);
  const urlType = (params.get('type') || 'all').toLowerCase();
  const validTypes = ['all', 'ask', 'practice', 'revision', 'upload'];

  let activeType = validTypes.includes(urlType) ? urlType : 'all';
  let activeMaterialId = params.get('materialId') || 'all';
  let activeTopicFilterId = params.get('topicId') || '';
  let targetAttemptId = params.get('attemptId') || '';
  let targetConversationId = params.get('conversationId') || '';

  let historyItems = [];
  let historyUnavailable = false;
  let selectedId = null;

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      if (!authReady) return;
      if (materialFilter && materialFilter.options.length > 0) {
        materialFilter.options[0].textContent = t('label_all_materials_lower');
      }
      loadHistory();
    }
  });
  if (!authUser) return;
  authReady = true;

  // Sync initial active type tab button from URL query param
  typeTabs.forEach((btn) => {
    const t = btn.getAttribute('data-history-type') || 'all';
    const isActive = t === activeType;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  function buildUrl(path, queryObj) {
    const qs = new URLSearchParams();
    Object.entries(queryObj).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString();
    return suffix ? `${path}?${suffix}` : path;
  }

  function syncUrlAndShortcuts(selectedItem) {
    const matId = (selectedItem && selectedItem.material_id)
      || (activeMaterialId !== 'all' ? activeMaterialId : API.getSelectedMaterialId())
      || '';
    const topicId = (selectedItem && selectedItem.topic_id) || activeTopicFilterId || '';
    const convId = (selectedItem && (selectedItem.conversation_id || selectedItem.thread_id))
      || targetConversationId
      || '';
    const attemptId = (selectedItem && (selectedItem.attempt_id || (selectedItem.type === 'practice' || selectedItem.type === 'quiz' ? selectedItem.id : '')))
      || targetAttemptId
      || '';

    if (askShortcut) {
      askShortcut.href = buildUrl('ask.html', {
        materialId: matId,
        topicId,
        conversationId: convId
      });
    }

    try {
      const nextUrl = buildUrl('history.html', {
        type: activeType !== 'all' ? activeType : '',
        materialId: activeMaterialId !== 'all' ? activeMaterialId : '',
        topicId: activeTopicFilterId || '',
        conversationId: convId || '',
        attemptId: attemptId || ''
      });
      window.history.replaceState({}, '', nextUrl);
    } catch (_) {
      // Ignore history API issues
    }
  }

  function cacheAskConversationForReopen(item, convId, messages) {
    if (!convId || !window.sessionStorage) return;
    try {
      const normalizedTurns = messages.map((m) => ({
        question: m.question || '',
        answer: m.answer || m.ai_answer || '',
        covered: m.covered !== false,
        message: m.message || '',
        citations: Array.isArray(m.citations) ? m.citations : [],
        language: m.language || item.language || API.getPreferredLanguage(),
        materialId: m.material_id || item.material_id || '',
        topicId: m.topic_id || item.topic_id || '',
        topicName: m.topic_name || item.topic_name || ''
      }));
      sessionStorage.setItem(`${CONV_STORAGE_PREFIX}${convId}`, JSON.stringify({
        conversationId: convId,
        materialId: item.material_id || '',
        topicId: item.topic_id || '',
        turns: normalizedTurns
      }));
    } catch (_) {
      // Ignore storage failures
    }
  }

  function dateGroupLabel(isoString) {
    if (!isoString) return t('hist_earlier');
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return t('hist_earlier');
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((today - target) / 86400000);
    if (diffDays === 0) return t('hist_today');
    if (diffDays === 1) return t('hist_yesterday');
    return formatDate(isoString);
  }

  function typeBadge(type) {
    const typeKey = String(type || '').toLowerCase();
    if (typeKey === 'ask') return `<span class="badge badge-green">💬 ${escapeHtml(t('nav_ask'))}</span>`;
    if (typeKey === 'practice' || typeKey === 'quiz') return `<span class="badge badge-orange">✍️ ${escapeHtml(t('nav_quiz'))}</span>`;
    if (typeKey === 'revision') return `<span class="badge badge-orange">📅 ${escapeHtml(t('nav_revision'))}</span>`;
    if (typeKey === 'upload' || typeKey === 'material') return `<span class="badge badge-neutral">📚 ${escapeHtml(t('nav_upload'))}</span>`;
    return `<span class="badge badge-neutral">${escapeHtml(type || '')}</span>`;
  }

  function renderDetail(item) {
    syncUrlAndShortcuts(item);

    if (!item) {
      detailEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">🕘</span>
          <h4>${escapeHtml(t('hist_empty_sel_title'))}</h4>
          <p>${escapeHtml(t('hist_empty_sel_sub'))}</p>
        </div>
      `;
      return;
    }

    if (item.material_id) API.setSelectedMaterialId(String(item.material_id));
    if (item.topic_id) API.setSelectedTopicId(String(item.topic_id));

    const itemType = String(item.type || '').toLowerCase();
    const matId = item.material_id ? String(item.material_id) : '';
    const topicId = item.topic_id ? String(item.topic_id) : '';

    // 1. Ask Your Notes Record (Full conversation, answer, quotes, page citations, conversation_id reopen)
    if (itemType === 'ask') {
      const convId = String(item.conversation_id || item.thread_id || item.id || '');
      const histId = String(item.id || '');
      const messages = Array.isArray(item.messages) && item.messages.length
        ? item.messages
        : [{
            question: item.question,
            answer: item.answer || item.ai_answer || '',
            citations: item.citations || ((item.quote || item.supporting_quote || item.source_reference || item.page_number)
              ? [{
                  quote: item.supporting_quote || item.quote || '',
                  source_reference: item.source_reference || '',
                  page_number: item.page_number ?? item.page ?? null
                }]
              : []),
            covered: item.covered !== false,
            message: item.message || '',
            language: item.language || API.getPreferredLanguage(),
            topic_id: topicId
          }];

      const continueAskUrl = buildUrl('ask.html', {
        materialId: matId,
        topicId,
        conversationId: convId,
        historyId: histId
      });

      const practiceFromAskUrl = buildUrl('quiz.html', {
        materialId: matId,
        topicId,
        conversationId: convId,
        autostart: '1'
      });

      detailEl.innerHTML = `
        <div style="display:grid; gap:14px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              ${typeBadge(item.type)}
              ${convId ? `<span class="badge badge-neutral" title="${escapeHtml(convId)}">ID: ${escapeHtml(convId.length > 14 ? `${convId.slice(0, 12)}…` : convId)}</span>` : ''}
            </div>
            <span class="text-xs muted">${formatDate(item.created_at)}</span>
          </div>

          ${(item.material_title || item.topic_name) ? `
            <div class="text-xs muted">
              ${item.material_title ? `📚 ${escapeHtml(item.material_title)}` : ''}
              ${item.topic_name ? ` • 🧠 ${escapeHtml(item.topic_name)}` : ''}
            </div>
          ` : ''}

          <div class="chat-thread" style="max-height:480px;">
            ${messages.map((msg) => {
              const cits = Array.isArray(msg.citations) ? msg.citations : [];
              return `
                ${msg.question ? `<div class="chat-msg-user">${escapeHtml(msg.question)}</div>` : ''}
                <div class="chat-msg-assistant">
                  ${msg.covered === false
                    ? `<span class="badge badge-orange" style="margin-bottom:6px;">${escapeHtml(t('ask_not_covered_badge'))}</span><p class="text-sm">${escapeHtml(msg.message || msg.answer || '')}</p>`
                    : `<p class="text-sm" style="white-space:pre-line;">${escapeHtml(msg.answer || '')}</p>`}
                  ${cits.length ? cits.map((c) => {
                    const qText = c.quote || c.supporting_quote || '';
                    const sRef = c.source_reference || c.document_title || '';
                    const pNum = c.page_number !== undefined && c.page_number !== null && c.page_number !== ''
                      ? c.page_number
                      : (c.page !== undefined && c.page !== null && c.page !== '' ? c.page : null);
                    return `
                      <blockquote class="citation-quote">
                        ${sRef ? `<div class="text-xs muted" style="font-weight:600; margin-bottom:4px;">${escapeHtml(sRef)}</div>` : ''}
                        ${qText ? `<p class="text-xs" style="font-style:italic; margin-bottom:4px;">"${escapeHtml(qText)}"</p>` : ''}
                        ${pNum !== null ? `<span class="badge badge-orange">${escapeHtml(t('label_page'))} ${escapeHtml(pNum)}</span>` : ''}
                      </blockquote>
                    `;
                  }).join('') : ''}
                </div>
              `;
            }).join('')}
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <a id="history-continue-ask-btn" href="${continueAskUrl}" class="btn btn-primary btn-sm">${escapeHtml(t('hist_continue_ask'))}</a>
            ${(matId || topicId) ? `<a href="${practiceFromAskUrl}" class="btn btn-secondary btn-sm">${escapeHtml(t('ask_practise_related'))}</a>` : ''}
          </div>
        </div>
      `;

      const continueBtn = document.getElementById('history-continue-ask-btn');
      if (continueBtn) {
        continueBtn.addEventListener('click', () => {
          cacheAskConversationForReopen(item, convId, messages);
        });
      }
      return;
    }

    // 2. Practice Lab Record (Answer, Score, Correct/Missing Points, Feedback, Misconception, Source Ref & Page, Practice Again)
    if (itemType === 'practice' || itemType === 'quiz') {
      const attemptId = String(item.attempt_id || item.id || '');
      const userAnswer = item.user_answer || item.student_answer || item.answer || '';
      const feedback = item.feedback || item.improvement_feedback || '';
      const misconception = item.misconception || item.misconception_detected || '';
      const correctPts = Array.isArray(item.correct_points) ? item.correct_points : [];
      const missingPts = Array.isArray(item.missing_points) ? item.missing_points : [];
      const sourceRef = item.source_reference || '';
      const supportingQuote = item.supporting_quote || item.source_quote || item.quote || '';
      const pageNum = item.page_number !== undefined && item.page_number !== null && item.page_number !== ''
        ? item.page_number
        : (item.source_page !== undefined && item.source_page !== null && item.source_page !== '' ? item.source_page : null);

      const practiceAgainUrl = buildUrl('quiz.html', {
        materialId: matId,
        topicId,
        attemptId,
        difficulty: item.difficulty ? String(item.difficulty).toLowerCase() : '',
        type: item.question_type ? String(item.question_type).toLowerCase() : '',
        autostart: '1'
      });

      const activeLang = API.getPreferredLanguage();
      const askConceptUrl = buildUrl('ask.html', {
        materialId: matId,
        topicId,
        q: item.topic_name
          ? (activeLang === 'hi' ? `मुझे समझने में मदद करें: ${item.topic_name}` : `Help me understand: ${item.topic_name}`)
          : ''
      });

      const conceptMapUrl = buildUrl('topics.html', {
        materialId: matId,
        topicId
      });

      detailEl.innerHTML = `
        <div style="display:grid; gap:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              ${typeBadge(item.type)}
              ${item.difficulty ? `<span class="badge badge-neutral">${escapeHtml(item.difficulty)}</span>` : ''}
              ${item.question_type ? `<span class="badge badge-neutral">${escapeHtml(item.question_type)}</span>` : ''}
            </div>
            ${typeof item.score === 'number' ? `<span class="badge ${item.score >= 70 ? 'badge-green' : 'badge-orange'}">🎯 ${Math.round(item.score)}%</span>` : ''}
          </div>

          <h3 style="font-size:16px;">${escapeHtml(item.topic_name || item.title || t('nav_quiz'))}</h3>
          <div class="text-xs muted">${formatDate(item.created_at)}${item.material_title ? ` • 📚 ${escapeHtml(item.material_title)}` : ''}</div>

          ${(item.question || item.prompt) ? `
            <div class="card" style="background:var(--bg); padding:12px; box-shadow:none;">
              <div class="eyebrow">${escapeHtml(t('hist_lbl_question'))}</div>
              <p class="text-sm">${escapeHtml(item.question || item.prompt)}</p>
            </div>
          ` : ''}

          ${userAnswer ? `
            <div class="card" style="background:var(--bg); padding:12px; box-shadow:none;">
              <div class="eyebrow">${escapeHtml(t('hist_lbl_answer'))}</div>
              <p class="text-sm" style="white-space:pre-line;">${escapeHtml(userAnswer)}</p>
            </div>
          ` : ''}

          ${correctPts.length ? `
            <div>
              <div style="font-weight:700; font-size:13px; color:var(--green); margin-bottom:4px;">${escapeHtml(t('prac_correct_pts'))}</div>
              <ul style="margin:0; padding-left:18px;" class="text-xs">${correctPts.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
            </div>
          ` : ''}

          ${missingPts.length ? `
            <div>
              <div style="font-weight:700; font-size:13px; color:#B45309; margin-bottom:4px;">${escapeHtml(t('prac_missing_pts'))}</div>
              <ul style="margin:0; padding-left:18px;" class="text-xs">${missingPts.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
            </div>
          ` : ''}

          ${feedback ? `
            <div class="card card-green-tint" style="padding:12px; box-shadow:none;">
              <div class="eyebrow">${escapeHtml(t('hist_lbl_feedback'))}</div>
              <p class="text-xs">${escapeHtml(feedback)}</p>
            </div>
          ` : ''}

          ${misconception ? `
            <div class="card card-orange-tint" style="padding:12px; box-shadow:none;">
              <div class="eyebrow" style="color:#9A3412;">${escapeHtml(t('hist_lbl_misconception'))}</div>
              <p class="text-xs" style="color:#7C2D12;">${escapeHtml(misconception)}</p>
            </div>
          ` : ''}

          ${(sourceRef || supportingQuote || pageNum !== null) ? `
            <div style="padding:11px 13px; border-radius:10px; background:var(--bg); border:1px solid var(--border);">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
                <span style="font-weight:700; font-size:12.5px;">${escapeHtml(t('hist_lbl_source_ref'))}</span>
                ${pageNum !== null ? `<span class="badge badge-orange">${escapeHtml(t('label_page'))} ${escapeHtml(pageNum)}</span>` : ''}
              </div>
              ${sourceRef ? `<div class="text-xs muted" style="margin-bottom:4px;">${escapeHtml(sourceRef)}</div>` : ''}
              ${supportingQuote ? `<blockquote class="citation-quote" style="margin:0; font-size:12px;">"${escapeHtml(supportingQuote)}"</blockquote>` : ''}
            </div>
          ` : ''}

          <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
            ${(matId || topicId) ? `<a href="${practiceAgainUrl}" class="btn btn-primary btn-sm">${escapeHtml(t('hist_practice_again'))}</a>` : ''}
            ${matId ? `<a href="${askConceptUrl}" class="btn btn-secondary btn-sm">💬 ${escapeHtml(t('nav_ask'))}</a>` : ''}
            ${(matId || topicId) ? `<a href="${conceptMapUrl}" class="btn btn-secondary btn-sm">🧠 ${escapeHtml(t('nav_topics'))}</a>` : ''}
          </div>
        </div>
      `;
      return;
    }

    // 3. Revision or Material Record
    const relatedTopicUrl = buildUrl('topics.html', { materialId: matId, topicId });
    const relatedPracticeUrl = buildUrl('quiz.html', { materialId: matId, topicId });

    detailEl.innerHTML = `
      <div style="display:grid; gap:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          ${typeBadge(item.type)}
          <span class="text-xs muted">${formatDate(item.created_at)}</span>
        </div>
        <h3 style="font-size:16px;">${escapeHtml(item.topic_name || item.title || '')}</h3>
        ${item.material_title ? `<div class="text-xs muted">📚 ${escapeHtml(item.material_title)}</div>` : ''}
        ${item.status ? `<div><span class="badge badge-green">${escapeHtml(item.status)}</span></div>` : ''}
        ${item.summary ? `<p class="text-sm muted">${escapeHtml(item.summary)}</p>` : ''}

        ${(matId || topicId) ? `
          <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
            <a href="${relatedTopicUrl}" class="btn btn-secondary btn-sm">${escapeHtml(t('hist_open_map'))}</a>
            ${topicId ? `<a href="${relatedPracticeUrl}" class="btn btn-soft btn-sm">${escapeHtml(t('hist_practice_topic'))}</a>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderTimeline() {
    if (historyUnavailable) {
      timelineEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🕘</span>
          <h4>${escapeHtml(t('err_service_unavailable'))}</h4>
          <p>${escapeHtml(t('err_check_back'))}</p>
        </div>
      `;
      renderDetail(null);
      return;
    }

    const query = searchInput.value.trim().toLowerCase();
    const filtered = historyItems.filter((item) => {
      if (activeTopicFilterId && item.topic_id && String(item.topic_id) !== String(activeTopicFilterId)) {
        return false;
      }
      if (!query) return true;
      const msgText = Array.isArray(item.messages)
        ? item.messages.map((m) => `${m.question || ''} ${m.answer || ''}`).join(' ')
        : '';
      const haystack = [
        item.title,
        item.topic_name,
        item.material_title,
        item.question,
        item.answer,
        item.user_answer,
        item.student_answer,
        item.feedback,
        item.misconception,
        item.source_reference,
        msgText
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    });

    if (!filtered.length) {
      timelineEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">🕘</span>
          <h4>${escapeHtml(t('hist_empty_none_title'))}</h4>
          <p>${escapeHtml(t('hist_empty_none_sub'))}</p>
        </div>
      `;
      renderDetail(null);
      return;
    }

    if (!selectedId) {
      const targetMatch = filtered.find((i) =>
        (targetAttemptId && (String(i.attempt_id) === String(targetAttemptId) || String(i.id) === String(targetAttemptId))) ||
        (targetConversationId && (String(i.conversation_id) === String(targetConversationId) || String(i.thread_id) === String(targetConversationId) || String(i.id) === String(targetConversationId)))
      );
      if (targetMatch) {
        selectedId = targetMatch.id;
      }
    }

    const groups = new Map();
    filtered.forEach((item) => {
      const label = dateGroupLabel(item.created_at);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(item);
    });

    let html = '';
    groups.forEach((items, dateLabel) => {
      html += `<div class="eyebrow" style="margin:12px 0 8px;">${escapeHtml(dateLabel)}</div>`;
      html += '<div style="display:grid; gap:10px; margin-bottom:14px;">';
      html += items.map((item) => {
        const isSelected = String(item.id) === String(selectedId);
        return `
          <article class="card" data-history-id="${escapeHtml(item.id)}" style="padding:13px 15px; cursor:pointer; box-shadow:none; ${isSelected ? 'border-color:var(--green); background:var(--green-light);' : 'background:var(--bg);'}">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
              <div>
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:5px;">
                  ${typeBadge(item.type)}
                  ${item.material_title ? `<span class="text-xs muted">${escapeHtml(item.material_title)}</span>` : ''}
                  ${item.topic_name ? `<span class="text-xs muted">• ${escapeHtml(item.topic_name)}</span>` : ''}
                </div>
                <div style="font-weight:700; font-size:14px;">${escapeHtml(item.question || item.topic_name || item.title || 'Learning activity')}</div>
              </div>
              ${typeof item.score === 'number' ? `<span class="badge ${item.score >= 70 ? 'badge-green' : 'badge-orange'}">${Math.round(item.score)}%</span>` : ''}
            </div>
          </article>
        `;
      }).join('');
      html += '</div>';
    });

    timelineEl.innerHTML = html;

    timelineEl.querySelectorAll('[data-history-id]').forEach((card) => {
      card.addEventListener('click', () => {
        selectedId = card.getAttribute('data-history-id');
        renderTimeline();
      });
    });

    const activeItem = filtered.find((i) => String(i.id) === String(selectedId));
    if (activeItem) {
      renderDetail(activeItem);
    } else {
      renderDetail(null);
    }
  }

  async function loadMaterialsFilter() {
    const res = await API.listMaterials();
    if (!res.ok) return;
    const materials = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    materialFilter.innerHTML = `<option value="all">${escapeHtml(t('label_all_materials_lower'))}</option>` +
      materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');

    if (activeMaterialId !== 'all' && materials.some((m) => String(m.id) === String(activeMaterialId))) {
      materialFilter.value = activeMaterialId;
    } else if (activeMaterialId !== 'all') {
      activeMaterialId = 'all';
      materialFilter.value = 'all';
    }
  }

  async function loadHistory() {
    timelineEl.innerHTML = '<div class="skeleton" style="height:200px;"></div>';
    const res = await API.listHistory({
      type: activeType,
      materialId: activeMaterialId,
      language: API.getPreferredLanguage()
    });

    if (!res.ok) {
      historyItems = [];
      historyUnavailable = true;
      renderTimeline();
      return;
    }

    historyUnavailable = false;
    historyItems = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    renderTimeline();
  }

  typeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeType = btn.getAttribute('data-history-type') || 'all';
      selectedId = null;
      typeTabs.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      syncUrlAndShortcuts(null);
      loadHistory();
    });
  });

  materialFilter.addEventListener('change', () => {
    activeMaterialId = materialFilter.value;
    activeTopicFilterId = '';
    selectedId = null;
    syncUrlAndShortcuts(null);
    loadHistory();
  });

  searchInput.addEventListener('input', renderTimeline);

  syncUrlAndShortcuts(null);
  loadMaterialsFilter().then(() => {
    loadHistory();
  });
});
