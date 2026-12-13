/**
 * ConceptIQ — My Learning Journey Archive Logic
 * Material-wise + local-date grouped history, persistent pinned activities,
 * three-dot card actions (Pin, Share, Copy, Delete), and complete record viewer.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, formatDate, showToast, confirmDialog, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const CONV_STORAGE_PREFIX = 'conceptiq_ask_conv_';

  const searchInput = document.getElementById('history-search');
  const materialFilter = document.getElementById('history-material-filter');
  const typeTabs = document.querySelectorAll('[data-history-type]');
  const pinnedSection = document.getElementById('history-pinned-section');
  const pinnedCountEl = document.getElementById('history-pinned-count');
  const pinnedToggleBtn = document.getElementById('history-pinned-toggle');
  const pinnedBodyEl = document.getElementById('history-pinned-body');
  const timelineEl = document.getElementById('history-timeline-container');
  const detailEl = document.getElementById('history-detail-panel');
  const askShortcut = document.getElementById('history-ask-shortcut');

  const params = new URLSearchParams(window.location.search);
  const urlType = (params.get('type') || 'all').toLowerCase();
  const validTypes = ['all', 'ask', 'practice', 'revision'];

  let activeType = validTypes.includes(urlType) ? urlType : 'all';
  let activeMaterialId = params.get('materialId') || 'all';
  let activeTopicFilterId = params.get('topicId') || '';
  let targetAttemptId = params.get('attemptId') || '';
  let targetConversationId = params.get('conversationId') || '';

  let historyItems = [];
  const knownActivityMaterials = new Map();
  let historyUnavailable = false;
  let selectedKey = null;
  let openMenuKey = null;
  let pinnedCollapsed = false;

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      if (materialFilter && materialFilter.options.length > 0) {
        materialFilter.options[0].textContent = t('label_all_materials_lower');
      }
      if (authReady) loadHistory();
    }
  });
  if (!authUser) return;
  authReady = true;

  function itemKey(item) {
    return `${String(item.type || '').toLowerCase()}:${String(item.id || '')}`;
  }

  function findItemByKey(key) {
    if (!key) return null;
    return historyItems.find((it) => itemKey(it) === key) || null;
  }

  // Sync initial active type tab button from URL query param
  typeTabs.forEach((btn) => {
    const typeVal = btn.getAttribute('data-history-type') || 'all';
    const isActive = typeVal === activeType;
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

    if (askShortcut) {
      askShortcut.href = buildUrl('ask.html', {
        materialId: matId,
        topicId,
        conversationId: convId
      });
    }

    // Keep clean filter params in URL without exposing conversation/attempt UUIDs
    try {
      const nextUrl = buildUrl('history.html', {
        type: activeType !== 'all' ? activeType : '',
        materialId: activeMaterialId !== 'all' ? activeMaterialId : '',
        topicId: activeTopicFilterId || ''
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

  function localDateKey(isoString) {
    if (!isoString) return '0000-00-00';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '0000-00-00';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function dateGroupLabel(isoString) {
    if (!isoString) return t('hist_earlier');
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return t('hist_earlier');
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - targetStart) / 86400000);
    if (diffDays === 0) return t('hist_today');
    if (diffDays === 1) return t('hist_yesterday');
    const lang = API.getPreferredLanguage();
    return d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  function formatActivityTime(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    const lang = API.getPreferredLanguage();
    return d.toLocaleTimeString(lang === 'hi' ? 'hi-IN' : undefined, {
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function itemTimestampMs(item) {
    const ms = item && item.created_at ? new Date(item.created_at).getTime() : 0;
    return Number.isNaN(ms) ? 0 : ms;
  }

  function typeBadge(type) {
    const typeKey = String(type || '').toLowerCase();
    if (typeKey === 'ask') return `<span class="badge badge-green">💬 ${escapeHtml(t('nav_ask'))}</span>`;
    if (typeKey === 'practice' || typeKey === 'quiz') return `<span class="badge badge-orange">✍️ ${escapeHtml(t('nav_quiz'))}</span>`;
    if (typeKey === 'revision') return `<span class="badge badge-orange">📅 ${escapeHtml(t('nav_revision'))}</span>`;
    if (typeKey === 'upload' || typeKey === 'material') return `<span class="badge badge-neutral">📚 ${escapeHtml(t('nav_upload'))}</span>`;
    return `<span class="badge badge-neutral">${escapeHtml(type || '')}</span>`;
  }

  function activitySummaryTitle(item) {
    const typeKey = String(item.type || '').toLowerCase();
    if (typeKey === 'ask') return item.question || item.title || t('nav_ask');
    if (typeKey === 'practice' || typeKey === 'quiz') {
      return item.question || item.topic_name || item.title || t('nav_quiz');
    }
    if (typeKey === 'revision') return item.topic_name || item.title || t('nav_revision');
    return item.title || item.material_title || t('nav_upload');
  }

  function localizedRevisionStatus(status) {
    const st = String(status || '').toLowerCase();
    if (st === 'due_today') return t('rev_due_today');
    if (st === 'scheduled') return t('rev_scheduled');
    if (st === 'overdue') return t('rev_overdue');
    if (st === 'completed') return t('rev_completed');
    return status || '';
  }

  function localizedRevisionPriority(priority) {
    const pr = String(priority || '').toLowerCase();
    if (pr === 'high') return t('rev_prio_high');
    if (pr === 'medium') return t('rev_prio_medium');
    if (pr === 'low') return t('rev_prio_low');
    return priority || '';
  }

  function hasCopyableActivityContent(item) {
    if (!item) return false;
    const typeKey = String(item.type || '').toLowerCase();
    if (typeKey === 'ask') {
      const hasTurnText = Array.isArray(item.messages) && item.messages.some(
        (m) => (m && ((m.question || '').trim() || (m.answer || m.message || '').trim()))
      );
      return Boolean(hasTurnText || (item.question || '').trim() || (item.answer || '').trim());
    }
    if (typeKey === 'practice' || typeKey === 'quiz') {
      return Boolean(
        (item.question || item.prompt || '').trim()
        || (item.user_answer || item.student_answer || item.answer || '').trim()
        || (item.feedback || item.improvement_feedback || '').trim()
        || typeof item.score === 'number'
      );
    }
    if (typeKey === 'revision') {
      const hasSectionOrDate = Boolean(
        (item.section_label || item.topic_name || '').trim()
        && (item.recommended_date || item.status || item.summary || item.priority)
      );
      return hasSectionOrDate;
    }
    return false;
  }

  function formatCopyText(item) {
    const typeKey = String(item.type || '').toLowerCase();
    const matLine = item.material_title ? `${t('label_study_material')}: ${item.material_title}` : '';

    if (typeKey === 'ask') {
      const turns = Array.isArray(item.messages) && item.messages.length
        ? item.messages
        : [{
            question: item.question || '',
            answer: item.answer || item.ai_answer || item.message || '',
            citations: item.citations || ((item.source_reference || item.page_number)
              ? [{ source_reference: item.source_reference || '', page_number: item.page_number ?? null, quote: item.supporting_quote || '' }]
              : [])
          }];

      const headerLines = [];
      if (matLine) headerLines.push(matLine);
      if (item.topic_name) headerLines.push(`${t('hist_copy_topic_lbl')}: ${item.topic_name}`);

      const body = turns
        .map((m) => {
          const turnLines = [];
          if (m.question) turnLines.push(`${t('hist_lbl_question')}: ${m.question}`);
          const ansText = m.covered === false ? (m.message || m.answer || '') : (m.answer || m.message || '');
          if (ansText) turnLines.push(`${t('hist_copy_ai_ans_lbl')}: ${ansText}`);
          const cits = Array.isArray(m.citations) ? m.citations : [];
          const srcList = cits.map((c) => {
            const ref = c.source_reference || '';
            const pg = c.page_number !== undefined && c.page_number !== null && c.page_number !== ''
              ? `${t('label_page')} ${c.page_number}`
              : '';
            if (ref && pg && !ref.includes(String(c.page_number))) return `${ref} (${pg})`;
            return ref || pg;
          }).filter(Boolean);
          if (srcList.length) {
            turnLines.push(`${t('hist_lbl_source_ref')}: ${Array.from(new Set(srcList)).join('; ')}`);
          }
          return turnLines.join('\n');
        })
        .filter(Boolean)
        .join('\n\n');

      return [...headerLines, body].filter(Boolean).join('\n\n').trim();
    }

    if (typeKey === 'practice' || typeKey === 'quiz') {
      const lines = [];
      if (matLine) lines.push(matLine);
      if (item.topic_name) lines.push(`${t('hist_copy_topic_lbl')}: ${item.topic_name}`);
      if (item.question || item.prompt) lines.push(`${t('hist_lbl_question')}: ${item.question || item.prompt}`);
      const userAns = item.user_answer || item.student_answer || item.answer || '';
      if (userAns) lines.push(`${t('hist_lbl_answer')}: ${userAns}`);
      if (typeof item.score === 'number') lines.push(`${t('prac_score')}: ${Math.round(item.score)}%`);
      const correctPts = Array.isArray(item.correct_points) ? item.correct_points.filter(Boolean) : [];
      if (correctPts.length) {
        lines.push(`${t('prac_correct_pts')}:\n${correctPts.map((pt) => `- ${pt}`).join('\n')}`);
      }
      const missingPts = Array.isArray(item.missing_points) ? item.missing_points.filter(Boolean) : [];
      if (missingPts.length) {
        lines.push(`${t('prac_missing_pts')}:\n${missingPts.map((pt) => `- ${pt}`).join('\n')}`);
      }
      const fb = item.feedback || item.improvement_feedback || '';
      if (fb) lines.push(`${t('hist_lbl_feedback')}: ${fb}`);
      const misc = item.misconception || item.misconception_detected || '';
      if (misc) lines.push(`${t('hist_lbl_misconception')}: ${misc}`);
      const ref = item.source_reference || '';
      const pg = item.page_number !== undefined && item.page_number !== null && item.page_number !== ''
        ? `${t('label_page')} ${item.page_number}`
        : '';
      const srcCombined = ref && pg && !ref.includes(String(item.page_number)) ? `${ref} (${pg})` : (ref || pg);
      if (srcCombined) lines.push(`${t('hist_lbl_source_ref')}: ${srcCombined}`);
      return lines.filter(Boolean).join('\n').trim();
    }

    if (typeKey === 'revision') {
      const lines = [];
      if (matLine) lines.push(matLine);
      const sectionName = item.section_label || item.topic_name || item.title || '';
      if (sectionName) lines.push(`${t('hist_copy_topic_lbl')}: ${sectionName}`);
      if (item.source_pages) lines.push(`${t('hist_pages_lbl')} ${item.source_pages}`);
      if (item.recommended_date) lines.push(`${t('hist_sched_date_lbl')} ${formatDate(item.recommended_date)}`);
      if (item.priority) lines.push(`${t('hist_copy_prio_lbl')}: ${localizedRevisionPriority(item.priority)}`);
      if (item.summary || item.reason) lines.push(`${t('hist_copy_focus_lbl')}: ${item.summary || item.reason}`);
      if (item.status) lines.push(`${t('hist_status_lbl')} ${localizedRevisionStatus(item.status)}`);
      return lines.filter(Boolean).join('\n').trim();
    }

    return '';
  }

  async function fetchFreshActivityForCopy(item) {
    const typeKey = String(item.type || '').toLowerCase();
    const lang = API.getPreferredLanguage();
    if (typeKey === 'revision') {
      const revRes = await API.listRevisions({
        materialId: item.material_id || 'all',
        language: lang
      });
      if (revRes.ok && revRes.data) {
        const rows = Array.isArray(revRes.data) ? revRes.data : (revRes.data.items || []);
        const match = rows.find((r) => String(r.id) === String(item.id));
        if (match) {
          return Object.assign({}, item, match, {
            summary: match.reason || item.summary,
            section_label: match.section_label || match.topic_name || item.section_label
          });
        }
      }
    }
    const histRes = await API.listHistory({
      type: typeKey === 'quiz' ? 'practice' : typeKey,
      materialId: item.material_id || 'all',
      language: lang
    });
    if (histRes.ok && histRes.data) {
      const rows = Array.isArray(histRes.data) ? histRes.data : (histRes.data.items || []);
      const match = rows.find((r) => String(r.id) === String(item.id));
      if (match) return match;
    }
    return item;
  }

  async function writeTextToClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // Fall through to execCommand fallback
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  async function handleCopyItem(item) {
    let targetItem = item;
    if (!hasCopyableActivityContent(targetItem)) {
      targetItem = await fetchFreshActivityForCopy(item);
    }
    if (!hasCopyableActivityContent(targetItem)) {
      showToast(t('hist_toast_copy_no_content'), 'error');
      return;
    }
    const text = formatCopyText(targetItem);
    if (!text || text === `${t('label_study_material')}: ${targetItem.material_title || ''}`.trim()) {
      showToast(t('hist_toast_copy_no_content'), 'error');
      return;
    }
    const ok = await writeTextToClipboard(text);
    showToast(ok ? t('hist_toast_copied') : t('hist_toast_copy_fail'), ok ? 'success' : 'error');
  }

  async function handleShareItem(item) {
    const shareTitle = `${item.material_title || 'ConceptIQ'} — ${activitySummaryTitle(item)}`.slice(0, 140);
    const shareText = formatCopyText(item);

    if (navigator && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: shareTitle, text: shareText });
        showToast(t('hist_toast_shared'), 'success');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const copied = await writeTextToClipboard(`${shareTitle}\n\n${shareText}`);
    showToast(copied ? t('hist_toast_shared_copied') : t('hist_toast_copy_fail'), copied ? 'success' : 'error');
  }

  async function handleTogglePin(item) {
    const typeKey = String(item.type || '').toLowerCase();
    const id = String(item.id || '');
    const nextPin = !item.is_pinned;

    const res = nextPin
      ? await API.pinHistoryItem(typeKey, id)
      : await API.unpinHistoryItem(typeKey, id);

    if (!res.ok || !res.data) {
      showToast(res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back')), 'error');
      return;
    }

    item.is_pinned = Boolean(res.data.is_pinned);
    item.pinned_at = res.data.pinned_at || null;
    openMenuKey = null;
    renderPinnedSection();
    renderTimeline();
    showToast(item.is_pinned ? t('hist_toast_pinned') : t('hist_toast_unpinned'), 'success');
  }

  async function handleDeleteItem(item) {
    const typeKey = String(item.type || '').toLowerCase();
    const id = String(item.id || '');
    openMenuKey = null;

    if (typeKey === 'upload') {
      await confirmDialog({
        title: t('hist_del_upload_title'),
        message: t('hist_del_upload_msg'),
        confirmLabel: t('btn_close'),
        danger: false
      });
      renderTimeline();
      return;
    }

    let confirmMsg = t('hist_del_msg_practice');
    if (typeKey === 'ask') confirmMsg = t('hist_del_msg_ask');
    else if (typeKey === 'revision') confirmMsg = t('hist_del_msg_revision');

    const confirmed = await confirmDialog({
      title: t('hist_del_title'),
      message: confirmMsg,
      confirmLabel: t('hist_del_confirm'),
      danger: true
    });
    if (!confirmed) {
      renderTimeline();
      return;
    }

    const res = await API.deleteHistoryItem(typeKey, id);
    if (!res.ok) {
      showToast(res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back')), 'error');
      return;
    }

    const removedKey = itemKey(item);
    historyItems = historyItems.filter((it) => itemKey(it) !== removedKey);
    if (selectedKey === removedKey) {
      selectedKey = null;
    }
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderPinnedSection();
    renderTimeline();
    showToast(t('hist_toast_deleted'), 'success');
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
    const dateTimeLabel = [dateGroupLabel(item.created_at), formatActivityTime(item.created_at)].filter(Boolean).join(' • ');

    // 1. Ask Your Notes Record (Full conversation, answer, quotes, page citations; no visible IDs)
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
              ${item.is_pinned ? `<span class="badge badge-orange">${escapeHtml(t('hist_pinned_badge'))}</span>` : ''}
            </div>
            <span class="text-xs muted">${escapeHtml(dateTimeLabel)}</span>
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

    // 2. Practice Lab Record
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
              ${item.is_pinned ? `<span class="badge badge-orange">${escapeHtml(t('hist_pinned_badge'))}</span>` : ''}
            </div>
            ${typeof item.score === 'number' ? `<span class="badge ${item.score >= 70 ? 'badge-green' : 'badge-red'}">🎯 ${Math.round(item.score)}%</span>` : ''}
          </div>

          <h3 style="font-size:16px;">${escapeHtml(item.topic_name || item.title || t('nav_quiz'))}</h3>
          <div class="text-xs muted">${escapeHtml(dateTimeLabel)}${item.material_title ? ` • 📚 ${escapeHtml(item.material_title)}` : ''}</div>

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
            <div class="card card-red-tint" style="padding:12px; box-shadow:none;">
              <div class="eyebrow" style="color:var(--red-dark);">${escapeHtml(t('hist_lbl_misconception'))}</div>
              <p class="text-xs" style="color:var(--red-dark);">${escapeHtml(misconception)}</p>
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

    // 3. Revision or My Library Upload Record
    const relatedTopicUrl = buildUrl('topics.html', { materialId: matId, topicId });
    const relatedPracticeUrl = buildUrl('quiz.html', { materialId: matId, topicId });
    const revisionPlannerUrl = buildUrl('revision.html', { materialId: matId });

    detailEl.innerHTML = `
      <div style="display:grid; gap:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${typeBadge(item.type)}
            ${item.is_pinned ? `<span class="badge badge-orange">${escapeHtml(t('hist_pinned_badge'))}</span>` : ''}
          </div>
          <span class="text-xs muted">${escapeHtml(dateTimeLabel)}</span>
        </div>
        <h3 style="font-size:16px;">${escapeHtml(item.section_label || item.topic_name || item.title || '')}</h3>
        ${item.material_title ? `<div class="text-xs muted">📚 ${escapeHtml(item.material_title)}</div>` : ''}
        ${item.source_pages ? `<div class="text-xs muted">${escapeHtml(t('hist_pages_lbl'))} <strong>${escapeHtml(item.source_pages)}</strong></div>` : ''}
        ${item.recommended_date ? `<div class="text-xs muted">${escapeHtml(t('hist_sched_date_lbl'))} <strong>${escapeHtml(formatDate(item.recommended_date))}</strong></div>` : ''}
        ${item.status ? `<div><span class="badge badge-green">${escapeHtml(item.status)}</span></div>` : ''}
        ${item.summary ? `<p class="text-sm muted">${escapeHtml(item.summary)}</p>` : ''}

        ${(matId || topicId) ? `
          <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
            <a href="${relatedTopicUrl}" class="btn btn-secondary btn-sm">${escapeHtml(t('hist_open_map'))}</a>
            ${topicId ? `<a href="${relatedPracticeUrl}" class="btn btn-soft btn-sm">${escapeHtml(t('hist_practice_topic'))}</a>` : ''}
            ${itemType === 'revision' ? `<a href="${revisionPlannerUrl}" class="btn btn-orange-soft btn-sm">${escapeHtml(t('hist_open_revision'))}</a>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderPinnedSection() {
    if (!pinnedSection || !pinnedBodyEl || !pinnedCountEl || !pinnedToggleBtn) return;
    if (historyUnavailable) {
      pinnedSection.classList.add('hidden');
      return;
    }

    const pinnedItems = historyItems
      .filter((it) => Boolean(it.is_pinned))
      .sort((a, b) => {
        const pa = a.pinned_at ? new Date(a.pinned_at).getTime() : itemTimestampMs(a);
        const pb = b.pinned_at ? new Date(b.pinned_at).getTime() : itemTimestampMs(b);
        return pb - pa;
      });

    pinnedCountEl.textContent = String(pinnedItems.length);
    if (!pinnedItems.length) {
      pinnedSection.classList.add('hidden');
      pinnedBodyEl.innerHTML = '';
      return;
    }

    pinnedSection.classList.remove('hidden');
    pinnedToggleBtn.textContent = pinnedCollapsed ? t('hist_expand') : t('hist_collapse');
    pinnedToggleBtn.setAttribute('aria-expanded', String(!pinnedCollapsed));
    pinnedBodyEl.classList.toggle('hidden', pinnedCollapsed);

    if (pinnedCollapsed) {
      pinnedBodyEl.innerHTML = '';
      return;
    }

    pinnedBodyEl.innerHTML = pinnedItems.map((item) => {
      const key = itemKey(item);
      const isSelected = key === selectedKey;
      const dateStr = [dateGroupLabel(item.created_at), formatActivityTime(item.created_at)].filter(Boolean).join(' • ');
      return `
        <article class="hist-pinned-item ${isSelected ? 'is-selected' : ''}" data-pinned-key="${escapeHtml(key)}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            ${typeBadge(item.type)}
            <button type="button" class="btn btn-secondary btn-sm" data-pinned-unpin="${escapeHtml(key)}" style="padding:3px 8px; font-size:11.5px;">${escapeHtml(t('hist_unpin_btn'))}</button>
          </div>
          <div style="font-weight:700; font-size:13.5px; line-height:1.35;">${escapeHtml(activitySummaryTitle(item))}</div>
          <div class="text-xs muted">
            ${item.material_title ? `📚 ${escapeHtml(item.material_title)}<br>` : ''}
            <span>${escapeHtml(dateStr)}</span>
          </div>
        </article>
      `;
    }).join('');

    pinnedBodyEl.querySelectorAll('[data-pinned-key]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('[data-pinned-unpin]')) return;
        selectedKey = card.getAttribute('data-pinned-key');
        openMenuKey = null;
        renderPinnedSection();
        renderTimeline();
      });
    });

    pinnedBodyEl.querySelectorAll('[data-pinned-unpin]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = findItemByKey(btn.getAttribute('data-pinned-unpin'));
        if (item) handleTogglePin(item);
      });
    });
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
        item.section_label,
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

    if (!selectedKey) {
      const targetMatch = filtered.find((i) =>
        (targetAttemptId && (String(i.attempt_id) === String(targetAttemptId) || String(i.id) === String(targetAttemptId))) ||
        (targetConversationId && (String(i.conversation_id) === String(targetConversationId) || String(i.thread_id) === String(targetConversationId) || String(i.id) === String(targetConversationId)))
      );
      if (targetMatch) {
        selectedKey = itemKey(targetMatch);
      }
    }

    // 1. Organise strictly by study material, sorted newest activity first per material
    const materialGroupsMap = new Map();
    filtered.forEach((item) => {
      const matKey = item.material_id ? String(item.material_id) : '__general__';
      const matTitle = item.material_title || t('hist_general_mat');
      if (!materialGroupsMap.has(matKey)) {
        materialGroupsMap.set(matKey, {
          matKey,
          matTitle,
          latestTs: itemTimestampMs(item),
          items: []
        });
      }
      const grp = materialGroupsMap.get(matKey);
      grp.items.push(item);
      grp.latestTs = Math.max(grp.latestTs, itemTimestampMs(item));
    });

    const materialGroups = Array.from(materialGroupsMap.values()).sort((a, b) => b.latestTs - a.latestTs);

    let html = '';
    materialGroups.forEach((matGroup) => {
      const countLabel = `${matGroup.items.length} ${matGroup.items.length === 1 ? t('hist_act_single') : t('hist_act_plural')}`;

      // 2. Group items inside each material by local calendar date, newest date first
      const dateMap = new Map();
      matGroup.items.forEach((item) => {
        const dKey = localDateKey(item.created_at);
        if (!dateMap.has(dKey)) {
          dateMap.set(dKey, {
            dKey,
            label: dateGroupLabel(item.created_at),
            items: []
          });
        }
        dateMap.get(dKey).items.push(item);
      });

      const dateGroups = Array.from(dateMap.values()).sort((a, b) => b.dKey.localeCompare(a.dKey));

      html += `
        <section class="hist-material-group" data-material-group="${escapeHtml(matGroup.matKey)}">
          <div class="hist-material-header">
            <h3 class="hist-material-title">📚 ${escapeHtml(matGroup.matTitle)}</h3>
            <span class="badge badge-neutral">${escapeHtml(countLabel)}</span>
          </div>
      `;

      dateGroups.forEach((dateGroup) => {
        const sortedDayItems = [...dateGroup.items].sort((a, b) => itemTimestampMs(b) - itemTimestampMs(a));
        html += `
          <div class="hist-date-group">
            <h4 class="hist-date-heading">${escapeHtml(dateGroup.label)}</h4>
            <div class="hist-activity-list">
        `;

        sortedDayItems.forEach((item) => {
          const key = itemKey(item);
          const isSelected = key === selectedKey;
          const isMenuOpen = key === openMenuKey;
          const timeText = formatActivityTime(item.created_at);
          const subMeta = [];
          if (item.section_label || item.topic_name) subMeta.push(item.section_label || item.topic_name);
          if (item.source_pages) subMeta.push(`${t('label_page')} ${item.source_pages}`);
          if (timeText) subMeta.push(timeText);

          html += `
            <article class="hist-activity-card ${isSelected ? 'is-selected' : ''}" data-history-key="${escapeHtml(key)}">
              <div class="hist-card-top">
                <div style="min-width:0; flex:1;">
                  <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:5px;">
                    ${typeBadge(item.type)}
                    ${item.is_pinned ? `<span class="badge badge-orange">${escapeHtml(t('hist_pinned_badge'))}</span>` : ''}
                    ${subMeta.length ? `<span class="text-xs muted">${escapeHtml(subMeta.join(' • '))}</span>` : ''}
                  </div>
                  <div style="font-weight:700; font-size:14px; overflow-wrap:anywhere;">${escapeHtml(activitySummaryTitle(item))}</div>
                </div>

                <div class="hist-card-actions">
                  ${typeof item.score === 'number' ? `<span class="badge ${item.score >= 70 ? 'badge-green' : 'badge-red'}">${Math.round(item.score)}%</span>` : ''}
                  <div class="hist-menu-wrap">
                    <button type="button" class="hist-menu-btn" data-menu-toggle="${escapeHtml(key)}" aria-haspopup="menu" aria-expanded="${isMenuOpen}" aria-label="${escapeHtml(t('hist_menu_aria'))}">⋮</button>
                    ${isMenuOpen ? `
                      <div class="hist-menu-dropdown" role="menu">
                        <button type="button" class="hist-menu-item" role="menuitem" data-menu-action="pin" data-item-key="${escapeHtml(key)}">${escapeHtml(item.is_pinned ? t('hist_action_unpin') : t('hist_action_pin'))}</button>
                        <button type="button" class="hist-menu-item" role="menuitem" data-menu-action="share" data-item-key="${escapeHtml(key)}">${escapeHtml(t('hist_action_share'))}</button>
                        <button type="button" class="hist-menu-item" role="menuitem" data-menu-action="copy" data-item-key="${escapeHtml(key)}">${escapeHtml(t('hist_action_copy'))}</button>
                        <button type="button" class="hist-menu-item hist-menu-item-danger" role="menuitem" data-menu-action="delete" data-item-key="${escapeHtml(key)}">${escapeHtml(t('hist_action_delete'))}</button>
                      </div>
                    ` : ''}
                  </div>
                </div>
              </div>
            </article>
          `;
        });

        html += '</div></div>';
      });

      html += '</section>';
    });

    timelineEl.innerHTML = html;

    timelineEl.querySelectorAll('[data-history-key]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('.hist-menu-wrap')) return;
        selectedKey = card.getAttribute('data-history-key');
        openMenuKey = null;
        renderPinnedSection();
        renderTimeline();
      });
    });

    timelineEl.querySelectorAll('[data-menu-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = btn.getAttribute('data-menu-toggle');
        openMenuKey = openMenuKey === key ? null : key;
        renderTimeline();
      });
    });

    timelineEl.querySelectorAll('[data-menu-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.getAttribute('data-menu-action');
        const key = btn.getAttribute('data-item-key');
        const item = findItemByKey(key);
        if (!item) return;

        if (action === 'pin') handleTogglePin(item);
        else if (action === 'share') {
          openMenuKey = null;
          handleShareItem(item);
          renderTimeline();
        } else if (action === 'copy') {
          openMenuKey = null;
          handleCopyItem(item);
          renderTimeline();
        } else if (action === 'delete') {
          handleDeleteItem(item);
        }
      });
    });

    const activeItem = filtered.find((i) => itemKey(i) === selectedKey);
    if (activeItem) {
      renderDetail(activeItem);
    } else {
      renderDetail(null);
    }
  }

  function updateMaterialsFilterOptions(items) {
    if (activeType === 'all' && activeMaterialId === 'all') {
      knownActivityMaterials.clear();
    }
    items.forEach((it) => {
      if (it.material_id && it.material_title) {
        knownActivityMaterials.set(String(it.material_id), it.material_title);
      }
    });

    const entries = Array.from(knownActivityMaterials.entries()).sort((a, b) => a[1].localeCompare(b[1]));
    materialFilter.innerHTML = `<option value="all">${escapeHtml(t('label_all_materials_lower'))}</option>` +
      entries.map(([id, title]) => `<option value="${escapeHtml(id)}">${escapeHtml(title)}</option>`).join('');

    if (activeMaterialId !== 'all' && knownActivityMaterials.has(String(activeMaterialId))) {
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
      renderPinnedSection();
      renderTimeline();
      return;
    }

    historyUnavailable = false;
    historyItems = (Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [])
      .filter((it) => String(it.type || '').toLowerCase() !== 'upload');
    updateMaterialsFilterOptions(historyItems);
    renderPinnedSection();
    renderTimeline();
  }

  if (pinnedToggleBtn) {
    pinnedToggleBtn.addEventListener('click', () => {
      pinnedCollapsed = !pinnedCollapsed;
      renderPinnedSection();
    });
  }

  document.addEventListener('click', (e) => {
    if (openMenuKey && (!e.target || !e.target.closest || !e.target.closest('.hist-menu-wrap'))) {
      openMenuKey = null;
      renderTimeline();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openMenuKey) {
      openMenuKey = null;
      renderTimeline();
    }
  });

  typeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeType = btn.getAttribute('data-history-type') || 'all';
      selectedKey = null;
      openMenuKey = null;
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
    selectedKey = null;
    openMenuKey = null;
    syncUrlAndShortcuts(null);
    loadHistory();
  });

  searchInput.addEventListener('input', () => {
    openMenuKey = null;
    renderTimeline();
  });

  syncUrlAndShortcuts(null);
  loadHistory();
});
