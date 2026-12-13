/**
 * ConceptIQ — Calendar-Based Revision Planner Logic
 * Loads revision entries from the backend API with clickable status filters,
 * reschedule support, completion confirmation, and clean empty/unavailable states.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  function statusLabel(status) {
    if (status === 'due_today') return t('rev_due_today');
    if (status === 'scheduled') return t('rev_scheduled');
    if (status === 'overdue') return t('rev_overdue');
    if (status === 'completed') return t('rev_completed');
    return status;
  }

  const countDueEl = document.getElementById('rev-count-due');
  const countUpcomingEl = document.getElementById('rev-count-upcoming');
  const countOverdueEl = document.getElementById('rev-count-overdue');
  const countCompletedEl = document.getElementById('rev-count-completed');
  const filterCards = document.querySelectorAll('[data-rev-filter]');
  const activeFilterBar = document.getElementById('rev-active-filter-bar');
  const activeFilterLabel = document.getElementById('rev-active-filter-label');
  const clearFilterBtn = document.getElementById('rev-clear-filter-btn');

  const materialFilter = document.getElementById('revision-material-filter');
  const practiceShortcut = document.getElementById('revision-practice-shortcut');
  const prevMonthBtn = document.getElementById('cal-prev-btn');
  const nextMonthBtn = document.getElementById('cal-next-btn');
  const todayBtn = document.getElementById('cal-today-btn');
  const monthLabelEl = document.getElementById('cal-month-label');
  const calGridEl = document.getElementById('cal-grid');

  const selectedDateTitleEl = document.getElementById('selected-date-title');
  const selectedDateCountEl = document.getElementById('selected-date-count');
  const confirmationBannerEl = document.getElementById('rev-confirmation-banner');
  const matchingDatesEl = document.getElementById('rev-matching-dates');
  const selectedDateListEl = document.getElementById('selected-date-list');

  const toggleSchedulerBtn = document.getElementById('rev-toggle-scheduler-btn');
  const schedulerCard = document.getElementById('rev-scheduler-card');
  const closeSchedulerBtn = document.getElementById('rev-close-scheduler-btn');
  const createCancelBtn = document.getElementById('rev-create-cancel-btn');
  const createForm = document.getElementById('rev-create-form');
  const createMatSelect = document.getElementById('rev-create-material');
  const createScopeSelect = document.getElementById('rev-create-scope');
  const noTopicsGuideEl = document.getElementById('rev-no-topics-guide');
  const openTopicsLinkEl = document.getElementById('rev-open-topics-link');
  const sectionSelectorsEl = document.getElementById('rev-section-selectors');
  const topicWrapEl = document.getElementById('rev-topic-wrap');
  const createTopicSelect = document.getElementById('rev-create-topic');
  const subtopicWrapEl = document.getElementById('rev-subtopic-wrap');
  const createSubtopicSelect = document.getElementById('rev-create-subtopic');
  const createDateInput = document.getElementById('rev-create-date-input');
  const addDateBtn = document.getElementById('rev-add-date-btn');
  const dateChipsEl = document.getElementById('rev-date-chips');
  const createErrorEl = document.getElementById('rev-create-error');
  const createPrioritySelect = document.getElementById('rev-create-priority');
  const createReasonInput = document.getElementById('rev-create-reason');
  const createSubmitBtn = document.getElementById('rev-create-submit-btn');

  const params = new URLSearchParams(window.location.search);
  const urlStatus = (params.get('status') || 'all').toLowerCase();
  const validStatuses = ['all', 'due_today', 'scheduled', 'overdue', 'completed'];
  const CELL_STATUS_PRIORITY = { overdue: 0, due_today: 1, scheduled: 2, completed: 3 };

  const today = new Date();
  const todayKey = toDateKey(today);

  let viewYear = today.getFullYear();
  let viewMonth = today.getMonth();
  let selectedDateKey = todayKey;
  let activeMaterialId = params.get('materialId') || 'all';
  let activeStatusFilter = validStatuses.includes(urlStatus) ? urlStatus : 'all';
  let revisions = [];
  let materialsList = [];
  const topicsByMatLang = new Map();
  let currentSchedulerTopics = [];
  let scheduledDatesDraft = [];
  let revisionsUnavailable = false;
  let openRescheduleId = null;
  let rescheduleErrorMsg = '';
  let openAddDateId = null;
  let cardAddDatesDraft = [];
  let cardAddErrorMsg = '';
  let confirmationNotice = null;
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function getTodayKey() {
    return toDateKey(new Date());
  }

  function isPastDateKey(dateKey) {
    const clean = String(dateKey || '').trim();
    if (!ISO_DATE_RE.test(clean)) return false;
    return clean < getTodayKey();
  }

  function setCreateError(msg) {
    if (!createErrorEl) return;
    const clean = String(msg || '').trim();
    createErrorEl.textContent = clean;
    createErrorEl.classList.toggle('hidden', !clean);
  }

  function syncCreateDatePickerMin() {
    if (createDateInput) {
      createDateInput.min = getTodayKey();
    }
  }

  syncCreateDatePickerMin();

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      if (authReady) loadData();
    }
  });
  if (!authUser) return;
  authReady = true;

  function toDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseDateKey(key) {
    const parts = String(key || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function formatDisplayDate(key) {
    const d = parseDateKey(key);
    if (!d) return escapeHtml(key);
    const lang = API.getPreferredLanguage();
    return d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function getRevisionDateKey(rev) {
    const raw = rev.recommended_date || rev.due_date || rev.scheduled_date || '';
    const match = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? '' : toDateKey(d);
  }

  function getEffectiveStatus(rev) {
    const raw = String(rev.status || '').toLowerCase();
    if (raw === 'completed' || raw === 'done') return 'completed';
    const dateKey = getRevisionDateKey(rev);
    if (!dateKey) return 'scheduled';
    if (dateKey < todayKey) return 'overdue';
    if (dateKey === todayKey) return 'due_today';
    return 'scheduled';
  }

  function resolveRevisionScope(rev) {
    const raw = String(rev.target_scope || '').toLowerCase();
    if (raw === 'material' || raw === 'topic' || raw === 'subtopic') return raw;
    if (rev.subtopic_id) return 'subtopic';
    if (rev.topic_id) return 'topic';
    return 'material';
  }

  function hasActiveSameTargetOnDate(baseRev, dateKey) {
    const baseScope = resolveRevisionScope(baseRev);
    return revisions.some((other) => {
      if (getEffectiveStatus(other) === 'completed') return false;
      if (getRevisionDateKey(other) !== dateKey) return false;
      if (String(other.material_id || '') !== String(baseRev.material_id || '')) return false;
      if (resolveRevisionScope(other) !== baseScope) return false;
      if (String(other.topic_id || '') !== String(baseRev.topic_id || '')) return false;
      if (String(other.subtopic_id || '') !== String(baseRev.subtopic_id || '')) return false;
      return true;
    });
  }

  function statusVisual(status) {
    switch (status) {
      case 'overdue':
        return { label: t('rev_overdue'), badgeCls: 'badge-rev-overdue', dotCls: 'cal-dot-overdue' };
      case 'due_today':
        return { label: t('rev_due_today'), badgeCls: 'badge-rev-due', dotCls: 'cal-dot-due' };
      case 'completed':
        return { label: t('rev_completed'), badgeCls: 'badge-rev-completed', dotCls: 'cal-dot-completed' };
      default:
        return { label: t('rev_scheduled_dot'), badgeCls: 'badge-rev-scheduled', dotCls: 'cal-dot-scheduled' };
    }
  }

  function buildUrl(path, queryObj) {
    const qs = new URLSearchParams();
    Object.entries(queryObj).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString();
    return suffix ? `${path}?${suffix}` : path;
  }

  function syncShortcuts() {
    if (practiceShortcut) {
      const matId = activeMaterialId !== 'all' ? activeMaterialId : API.getSelectedMaterialId();
      const topId = API.getSelectedTopicId();
      practiceShortcut.href = buildUrl('quiz.html', {
        materialId: matId || '',
        topicId: topId || ''
      });
    }
  }

  function getFilteredRevisions({ ignoreStatus = false } = {}) {
    return revisions.filter((rev) => {
      if (activeMaterialId !== 'all' && String(rev.material_id || '') !== String(activeMaterialId)) {
        return false;
      }
      if (!ignoreStatus && activeStatusFilter !== 'all' && getEffectiveStatus(rev) !== activeStatusFilter) {
        return false;
      }
      return true;
    });
  }

  function populateMaterialFilter(items) {
    const current = activeMaterialId;
    const seen = new Map();
    items.forEach((item) => {
      if (item.material_id && item.material_title && !seen.has(String(item.material_id))) {
        seen.set(String(item.material_id), item.material_title);
      }
    });
    materialFilter.innerHTML = `<option value="all">${escapeHtml(t('label_all_study_materials'))}</option>` +
      Array.from(seen.entries())
        .map(([id, title]) => `<option value="${escapeHtml(id)}">${escapeHtml(title)}</option>`)
        .join('');
    if (current && current !== 'all' && seen.has(current)) {
      materialFilter.value = current;
    } else if (current !== 'all' && !seen.has(current)) {
      activeMaterialId = 'all';
      materialFilter.value = 'all';
    }
  }

  function updateSummaryCounts() {
    const visibleByMaterial = getFilteredRevisions({ ignoreStatus: true });
    const counts = { due_today: 0, scheduled: 0, overdue: 0, completed: 0 };
    visibleByMaterial.forEach((rev) => {
      const st = getEffectiveStatus(rev);
      counts[st] += 1;
    });

    countDueEl.textContent = String(counts.due_today);
    countUpcomingEl.textContent = String(counts.scheduled);
    countOverdueEl.textContent = String(counts.overdue);
    countCompletedEl.textContent = String(counts.completed);

    filterCards.forEach((card) => {
      const cardStatus = card.getAttribute('data-rev-filter');
      const isActive = activeStatusFilter === cardStatus;
      card.classList.toggle('is-active', isActive);
      card.setAttribute('aria-pressed', String(isActive));
    });

    if (activeStatusFilter !== 'all') {
      activeFilterBar.classList.remove('hidden');
      activeFilterLabel.textContent = `${statusLabel(activeStatusFilter)} (${visibleByMaterial.filter((r) => getEffectiveStatus(r) === activeStatusFilter).length})`;
    } else {
      activeFilterBar.classList.add('hidden');
      activeFilterLabel.textContent = '';
    }
  }

  function groupRevisionsByDate() {
    const map = new Map();
    getFilteredRevisions().forEach((rev) => {
      const key = getRevisionDateKey(rev);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(rev);
    });
    return map;
  }

  function renderCalendar() {
    const monthDate = new Date(viewYear, viewMonth, 1);
    const lang = API.getPreferredLanguage();
    monthLabelEl.textContent = monthDate.toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, {
      month: 'long',
      year: 'numeric'
    });

    const byDate = groupRevisionsByDate();
    const startOffset = (monthDate.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthLastDay = new Date(viewYear, viewMonth, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    let html = '';
    for (let i = 0; i < totalCells; i += 1) {
      let cellDate;
      let outside = false;

      if (i < startOffset) {
        const dayNum = prevMonthLastDay - startOffset + i + 1;
        cellDate = new Date(viewYear, viewMonth - 1, dayNum);
        outside = true;
      } else if (i >= startOffset + daysInMonth) {
        const dayNum = i - (startOffset + daysInMonth) + 1;
        cellDate = new Date(viewYear, viewMonth + 1, dayNum);
        outside = true;
      } else {
        const dayNum = i - startOffset + 1;
        cellDate = new Date(viewYear, viewMonth, dayNum);
      }

      const key = toDateKey(cellDate);
      const dayItems = byDate.get(key) || [];
      const isToday = key === todayKey;
      const isSelected = key === selectedDateKey;

      let primaryCellStatus = '';
      if (dayItems.length) {
        primaryCellStatus = dayItems
          .map((item) => getEffectiveStatus(item))
          .sort((a, b) => (CELL_STATUS_PRIORITY[a] ?? 9) - (CELL_STATUS_PRIORITY[b] ?? 9))[0];
      }

      const maxDots = 4;
      const dotsHtml = dayItems.slice(0, maxDots).map((rev) => {
        const vis = statusVisual(getEffectiveStatus(rev));
        const matPrefix = rev.material_title ? `${rev.material_title} — ` : '';
        const pageSuffix = rev.source_pages ? ` (${rev.source_pages})` : '';
        return `<span class="cal-dot ${vis.dotCls}" title="${escapeHtml(`${matPrefix}${rev.topic_name}${pageSuffix} · ${vis.label}`)}"></span>`;
      }).join('');
      const extraHtml = dayItems.length > maxDots
        ? `<span class="cal-dot-more">+${dayItems.length - maxDots}</span>`
        : '';

      const classes = [
        'cal-day',
        primaryCellStatus ? `cal-status-${primaryCellStatus}` : '',
        outside ? 'is-outside' : '',
        isToday ? 'is-today' : '',
        isSelected ? 'is-selected' : ''
      ].filter(Boolean).join(' ');

      const statusTextForAria = primaryCellStatus ? `, ${statusVisual(primaryCellStatus).label}` : '';
      html += `
        <button type="button" class="${classes}" data-cal-date="${key}" aria-label="${formatDisplayDate(key)}${dayItems.length ? `, ${dayItems.length} ${dayItems.length === 1 ? t('rev_rev_single') : t('rev_rev_plural')}${statusTextForAria}` : ''}" aria-pressed="${isSelected}">
          <span class="cal-day-num">${cellDate.getDate()}</span>
          <span class="cal-dots">${dotsHtml}${extraHtml}</span>
        </button>
      `;
    }

    calGridEl.innerHTML = html;

    calGridEl.querySelectorAll('[data-cal-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clickedKey = btn.getAttribute('data-cal-date');
        const clickedDate = parseDateKey(clickedKey);
        selectedDateKey = clickedKey;
        if (clickedDate && (clickedDate.getFullYear() !== viewYear || clickedDate.getMonth() !== viewMonth)) {
          viewYear = clickedDate.getFullYear();
          viewMonth = clickedDate.getMonth();
        }
        renderAll();
      });
    });
  }

  function renderConfirmationBanner() {
    if (!confirmationNotice) {
      confirmationBannerEl.classList.add('hidden');
      confirmationBannerEl.innerHTML = '';
      return;
    }

    confirmationBannerEl.classList.remove('hidden');
    confirmationBannerEl.innerHTML = `
      <div class="status-banner status-banner-success" role="status" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div>${escapeHtml(confirmationNotice)}</div>
        <button type="button" id="rev-dismiss-notice" class="btn btn-secondary btn-sm">${escapeHtml(t('rev_dismiss'))}</button>
      </div>
    `;
    const dismissBtn = document.getElementById('rev-dismiss-notice');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        confirmationNotice = null;
        renderConfirmationBanner();
      });
    }
  }

  function renderMatchingDatePills(filtered) {
    if (revisionsUnavailable || !filtered.length || activeStatusFilter === 'all') {
      matchingDatesEl.classList.add('hidden');
      matchingDatesEl.innerHTML = '';
      return;
    }

    const uniqueDates = Array.from(new Set(filtered.map(getRevisionDateKey).filter(Boolean))).sort();
    if (!uniqueDates.length) {
      matchingDatesEl.classList.add('hidden');
      matchingDatesEl.innerHTML = '';
      return;
    }

    matchingDatesEl.classList.remove('hidden');
    matchingDatesEl.innerHTML = `
      <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
        <span class="text-xs muted" style="font-weight:600;">${escapeHtml(t('rev_matching_dates'))}</span>
        ${uniqueDates.map((dateKey) => `
          <button type="button" class="btn ${dateKey === selectedDateKey ? 'btn-primary' : 'btn-secondary'} btn-sm" data-jump-date="${escapeHtml(dateKey)}">
            ${dateKey === todayKey ? escapeHtml(t('btn_today')) : escapeHtml(formatDisplayDate(dateKey))}
          </button>
        `).join('')}
      </div>
    `;

    matchingDatesEl.querySelectorAll('[data-jump-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-jump-date');
        const dt = parseDateKey(key);
        selectedDateKey = key;
        if (dt) {
          viewYear = dt.getFullYear();
          viewMonth = dt.getMonth();
        }
        renderAll();
      });
    });
  }

  function renderSelectedDatePanel() {
    selectedDateTitleEl.textContent = selectedDateKey === todayKey
      ? `${t('btn_today')} · ${formatDisplayDate(selectedDateKey)}`
      : formatDisplayDate(selectedDateKey);

    renderConfirmationBanner();

    if (revisionsUnavailable) {
      selectedDateCountEl.textContent = `0 ${t('rev_rev_plural')}`;
      matchingDatesEl.classList.add('hidden');
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">📅</span>
          <h4>${escapeHtml(t('err_service_unavailable'))}</h4>
          <p>${escapeHtml(t('err_check_back'))}</p>
        </div>
      `;
      return;
    }

    const allForMaterial = getFilteredRevisions({ ignoreStatus: true });
    const statusFiltered = getFilteredRevisions();
    renderMatchingDatePills(statusFiltered);

    const dayItems = statusFiltered.filter((r) => getRevisionDateKey(r) === selectedDateKey);
    selectedDateCountEl.textContent = `${dayItems.length} ${dayItems.length === 1 ? t('rev_rev_single') : t('rev_rev_plural')}`;

    if (!allForMaterial.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>${escapeHtml(t('rev_none_date'))}</h4>
          <p>${escapeHtml(t('rev_none_date_sub'))}</p>
          ${materialsList.length ? `<button type="button" class="btn btn-primary btn-sm rev-open-sched-empty" style="margin-top:8px;">${escapeHtml(t('rev_sched_btn'))}</button>` : ''}
        </div>
      `;
      selectedDateListEl.querySelectorAll('.rev-open-sched-empty').forEach((b) => {
        b.addEventListener('click', () => setSchedulerOpen(true));
      });
      return;
    }

    if (activeStatusFilter !== 'all' && !statusFiltered.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>${escapeHtml(statusLabel(activeStatusFilter))} — 0</h4>
          <p>${escapeHtml(t('btn_show_all_statuses'))}</p>
        </div>
      `;
      return;
    }

    if (!dayItems.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>${escapeHtml(t('rev_none_date'))}</h4>
          <p>${escapeHtml(t('rev_none_date_sub'))}</p>
        </div>
      `;
      return;
    }

    const currentTodayKey = getTodayKey();
    selectedDateListEl.innerHTML = `
      <div style="display:grid; gap:12px;">
        ${dayItems.map((rev) => {
          const revId = String(rev.id);
          const st = getEffectiveStatus(rev);
          const vis = statusVisual(st);
          const isCompleted = st === 'completed';
          const scoreText = typeof rev.last_score === 'number' ? `${Math.round(rev.last_score)}%` : t('label_not_scored_yet');
          const rawDateVal = getRevisionDateKey(rev) || currentTodayKey;
          const dateVal = rawDateVal < currentTodayKey ? currentTodayKey : rawDateVal;
          const isRescheduling = openRescheduleId === revId;
          const isAddingDates = openAddDateId === revId;

          const quizHref = buildUrl('quiz.html', {
            materialId: rev.material_id || '',
            topicId: rev.topic_id || '',
            mode: 'revision',
            autostart: '1'
          });

          const sourceBadgeLabel = rev.source === 'manual' ? t('rev_source_manual') : t('rev_source_auto');
          const scopeLabel = rev.target_scope === 'subtopic'
            ? t('rev_scope_opt_subtopic')
            : (rev.target_scope === 'material'
              ? (rev.source_pages ? t('rev_scope_entire_pdf') : t('rev_scope_entire_mat'))
              : t('rev_scope_opt_topic'));
          const pagesDisplay = rev.source_pages
            ? `${String(rev.source_pages).includes('–') || String(rev.source_pages).includes('-') ? t('rev_scope_pages') : t('rev_scope_page')} ${rev.source_pages}`
            : '';

          return `
            <article class="card" style="padding:15px 16px; box-shadow:none; background:var(--bg);">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
                <div>
                  <h3 style="font-size:15px;">${escapeHtml(rev.topic_name)}</h3>
                  <span class="text-xs muted">${escapeHtml(scopeLabel)} · ${escapeHtml(sourceBadgeLabel)}</span>
                </div>
                <span class="badge ${vis.badgeCls}">${escapeHtml(vis.label)}</span>
              </div>

              <div style="display:grid; gap:4px; margin-bottom:12px;" class="text-xs muted">
                <div>${escapeHtml(t('rev_study_doc'))} <strong>${escapeHtml(rev.material_title || t('label_study_material'))}</strong></div>
                ${pagesDisplay ? `<div>${escapeHtml(t('rev_pages_lbl'))} <strong>${escapeHtml(pagesDisplay)}</strong></div>` : ''}
                <div>${escapeHtml(t('rev_sched_date'))} <strong>${formatDisplayDate(getRevisionDateKey(rev))}</strong></div>
                <div>${escapeHtml(t('rev_last_perf'))} <strong>${escapeHtml(scoreText)}</strong></div>
                ${rev.reason ? `<div>${escapeHtml(t('rev_reason_lbl'))} <strong>${escapeHtml(rev.reason)}</strong></div>` : ''}
              </div>

              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <a href="${quizHref}" class="btn btn-primary btn-sm rev-now-link" data-mat-id="${escapeHtml(rev.material_id || '')}" data-topic-id="${escapeHtml(rev.topic_id || '')}">${escapeHtml(t('rev_revise_now'))}</a>
                <button type="button" class="btn btn-orange-soft btn-sm" data-add-date-toggle="${escapeHtml(revId)}" aria-expanded="${isAddingDates}">${isAddingDates ? escapeHtml(t('btn_cancel')) : escapeHtml(t('rev_add_another_date_btn'))}</button>
                ${isCompleted
                  ? `<span class="badge badge-rev-completed">${escapeHtml(t('rev_reviewed'))}</span>`
                  : `<button type="button" class="btn btn-soft btn-sm" data-complete-rev="${escapeHtml(revId)}">${escapeHtml(t('rev_mark_completed'))}</button>`}
                <button type="button" class="btn btn-secondary btn-sm" data-reschedule-toggle="${escapeHtml(revId)}">${isRescheduling ? escapeHtml(t('btn_cancel')) : escapeHtml(t('rev_reschedule'))}</button>
                <button type="button" class="btn btn-secondary btn-sm" data-delete-rev="${escapeHtml(revId)}">${escapeHtml(t('rev_delete_btn'))}</button>
              </div>

              ${isAddingDates ? `
                <form class="rev-card-add-form" data-card-add-form="${escapeHtml(revId)}" novalidate style="margin-top:12px; padding-top:12px; border-top:1px solid var(--border); display:grid; gap:10px;">
                  <div class="text-xs muted">
                    <strong>${escapeHtml(t('rev_card_add_title'))}</strong>
                    ${escapeHtml(rev.material_title || t('label_study_material'))} • ${escapeHtml(rev.topic_name)}${pagesDisplay ? ` (${escapeHtml(pagesDisplay)})` : ''}
                  </div>
                  <div class="rev-date-picker-row">
                    <label class="sr-only" for="card-add-date-${escapeHtml(revId)}">${escapeHtml(t('rev_sched_dates_lbl'))}</label>
                    <input id="card-add-date-${escapeHtml(revId)}" type="date" min="${escapeHtml(currentTodayKey)}" class="input" style="flex:1; min-width:150px; padding:7px 10px;">
                    <button type="button" class="btn btn-secondary btn-sm" data-card-add-chip="${escapeHtml(revId)}">${escapeHtml(t('rev_sched_add_date'))}</button>
                  </div>
                  ${cardAddDatesDraft.length ? `
                    <div class="rev-date-chips">
                      ${[...cardAddDatesDraft].sort().map((dKey) => `
                        <span class="rev-date-chip">
                          <span>${formatDisplayDate(dKey)}</span>
                          <button type="button" class="rev-date-chip-remove" data-card-remove-chip="${escapeHtml(dKey)}" aria-label="Remove ${escapeHtml(dKey)}">×</button>
                        </span>
                      `).join('')}
                    </div>
                  ` : ''}
                  ${cardAddErrorMsg ? `<div class="form-error" role="alert">${escapeHtml(cardAddErrorMsg)}</div>` : ''}
                  <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('rev_card_save_dates'))}</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-add-date-toggle="${escapeHtml(revId)}">${escapeHtml(t('btn_cancel'))}</button>
                  </div>
                </form>
              ` : ''}

              ${isRescheduling ? `
                <form class="rev-reschedule-form" data-reschedule-form="${escapeHtml(revId)}" novalidate style="margin-top:12px; padding-top:12px; border-top:1px solid var(--border); display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                  <label class="sr-only" for="resched-date-${escapeHtml(revId)}">${escapeHtml(t('rev_new_date_label'))}</label>
                  <input id="resched-date-${escapeHtml(revId)}" type="date" min="${escapeHtml(currentTodayKey)}" class="input" value="${escapeHtml(dateVal)}" style="width:auto; min-width:155px; padding:7px 10px;">
                  <button type="submit" class="btn btn-orange btn-sm">${escapeHtml(t('btn_save_date'))}</button>
                  ${rescheduleErrorMsg ? `<div class="form-error" role="alert" style="flex-basis:100%;">${escapeHtml(rescheduleErrorMsg)}</div>` : ''}
                </form>
              ` : ''}
            </article>
          `;
        }).join('')}
      </div>
    `;

    selectedDateListEl.querySelectorAll('.rev-now-link').forEach((link) => {
      link.addEventListener('click', () => {
        const matId = link.getAttribute('data-mat-id') || '';
        const topId = link.getAttribute('data-topic-id') || '';
        if (matId) API.setSelectedMaterialId(matId);
        if (topId) API.setSelectedTopicId(topId);
      });
    });

    selectedDateListEl.querySelectorAll('[data-complete-rev]').forEach((btn) => {
      btn.addEventListener('click', () => handleCompleteRevision(btn.getAttribute('data-complete-rev'), btn));
    });

    selectedDateListEl.querySelectorAll('[data-delete-rev]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteRevision(btn.getAttribute('data-delete-rev'), btn));
    });

    selectedDateListEl.querySelectorAll('[data-add-date-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-add-date-toggle');
        if (openAddDateId === id) {
          openAddDateId = null;
          cardAddDatesDraft = [];
          cardAddErrorMsg = '';
        } else {
          openAddDateId = id;
          openRescheduleId = null;
          rescheduleErrorMsg = '';
          cardAddDatesDraft = [];
          cardAddErrorMsg = '';
        }
        renderSelectedDatePanel();
      });
    });

    selectedDateListEl.querySelectorAll('[data-card-add-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-card-add-chip');
        const target = revisions.find((r) => String(r.id) === String(id));
        const inputEl = document.getElementById(`card-add-date-${id}`);
        const val = inputEl ? String(inputEl.value || '').trim() : '';
        if (!target) return;
        if (!val) {
          cardAddErrorMsg = t('rev_err_pick_date');
          renderSelectedDatePanel();
          return;
        }
        if (isPastDateKey(val)) {
          cardAddErrorMsg = t('rev_err_past_date');
          renderSelectedDatePanel();
          showToast(cardAddErrorMsg, 'warning');
          return;
        }
        if (cardAddDatesDraft.includes(val)) {
          cardAddErrorMsg = t('rev_err_dup_date');
          renderSelectedDatePanel();
          return;
        }
        if (hasActiveSameTargetOnDate(target, val)) {
          cardAddErrorMsg = t('rev_err_date_exists');
          renderSelectedDatePanel();
          return;
        }
        cardAddErrorMsg = '';
        cardAddDatesDraft.push(val);
        renderSelectedDatePanel();
      });
    });

    selectedDateListEl.querySelectorAll('[data-card-remove-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-card-remove-chip');
        cardAddDatesDraft = cardAddDatesDraft.filter((d) => d !== key);
        cardAddErrorMsg = '';
        renderSelectedDatePanel();
      });
    });

    selectedDateListEl.querySelectorAll('[data-card-add-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = form.getAttribute('data-card-add-form');
        const inputEl = form.querySelector('input[type="date"]');
        const submitBtn = form.querySelector('button[type="submit"]');
        handleAddAnotherDate(id, inputEl ? inputEl.value : '', submitBtn);
      });
    });

    selectedDateListEl.querySelectorAll('[data-reschedule-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-reschedule-toggle');
        if (openRescheduleId !== id) {
          openAddDateId = null;
          cardAddDatesDraft = [];
          cardAddErrorMsg = '';
        }
        rescheduleErrorMsg = '';
        openRescheduleId = openRescheduleId === id ? null : id;
        renderSelectedDatePanel();
      });
    });

    selectedDateListEl.querySelectorAll('[data-reschedule-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = form.getAttribute('data-reschedule-form');
        const dateInput = form.querySelector('input[type="date"]');
        const submitBtn = form.querySelector('button[type="submit"]');
        const val = dateInput ? String(dateInput.value || '').trim() : '';
        if (!val) {
          rescheduleErrorMsg = t('rev_err_pick_date');
          renderSelectedDatePanel();
          showToast(rescheduleErrorMsg, 'warning');
          return;
        }
        handleRescheduleRevision(id, val, submitBtn);
      });
    });
  }

  async function handleCompleteRevision(revisionId, btn) {
    const target = revisions.find((r) => String(r.id) === String(revisionId));
    if (!target) return;

    btn.disabled = true;
    const res = await API.completeRevision(revisionId, API.getPreferredLanguage());
    if (!res.ok) {
      showToast(res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back')), 'error');
      btn.disabled = false;
      return;
    }

    target.status = (res.data && res.data.status) || 'completed';
    if (openRescheduleId === String(revisionId)) openRescheduleId = null;
    confirmationNotice = `✓ ${target.topic_name || ''} — ${t('rev_toast_completed')}`;
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast(t('rev_toast_completed'), 'success');
  }

  async function handleRescheduleRevision(revisionId, newDate, submitBtn) {
    const target = revisions.find((r) => String(r.id) === String(revisionId));
    if (!target || !newDate) return;

    if (isPastDateKey(newDate)) {
      rescheduleErrorMsg = t('rev_err_past_date');
      renderSelectedDatePanel();
      showToast(rescheduleErrorMsg, 'error');
      return;
    }

    rescheduleErrorMsg = '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '...';
    }

    const res = await API.rescheduleRevision(revisionId, newDate, API.getPreferredLanguage());
    if (!res.ok) {
      const errMsg = res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back'));
      rescheduleErrorMsg = errMsg;
      renderSelectedDatePanel();
      showToast(errMsg, 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = t('btn_save_date');
      }
      return;
    }

    const savedDate = (res.data && (res.data.recommended_date || res.data.due_date || res.data.scheduled_date)) || newDate;
    target.recommended_date = savedDate;
    if (res.data && res.data.status) {
      target.status = res.data.status;
    } else if (String(target.status || '').toLowerCase() === 'completed') {
      target.status = 'scheduled';
    }

    rescheduleErrorMsg = '';
    openRescheduleId = null;
    const nextDateKey = getRevisionDateKey(target) || newDate;
    selectedDateKey = nextDateKey;
    const parsed = parseDateKey(nextDateKey);
    if (parsed) {
      viewYear = parsed.getFullYear();
      viewMonth = parsed.getMonth();
    }

    confirmationNotice = `✓ ${target.topic_name || ''} → ${formatDisplayDate(nextDateKey)}`;
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast(t('rev_toast_resched'), 'success');
  }

  async function handleDeleteRevision(revisionId, btn) {
    if (!revisionId) return;
    if (btn) btn.disabled = true;
    const res = await API.deleteRevision(revisionId);
    if (!res.ok) {
      showToast(res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back')), 'error');
      if (btn) btn.disabled = false;
      return;
    }
    revisions = revisions.filter((r) => String(r.id) !== String(revisionId));
    if (openRescheduleId === String(revisionId)) openRescheduleId = null;
    if (openAddDateId === String(revisionId)) {
      openAddDateId = null;
      cardAddDatesDraft = [];
      cardAddErrorMsg = '';
    }
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast(t('rev_toast_deleted'), 'success');
  }

  async function handleAddAnotherDate(revisionId, pendingDateVal, submitBtn) {
    const target = revisions.find((r) => String(r.id) === String(revisionId));
    if (!target) return;

    const datesToSave = [...cardAddDatesDraft];
    const cleanPending = String(pendingDateVal || '').trim();
    if (cleanPending) {
      if (isPastDateKey(cleanPending)) {
        cardAddErrorMsg = t('rev_err_past_date');
        renderSelectedDatePanel();
        showToast(cardAddErrorMsg, 'error');
        return;
      }
      if (!datesToSave.includes(cleanPending)) {
        if (hasActiveSameTargetOnDate(target, cleanPending)) {
          cardAddErrorMsg = t('rev_err_date_exists');
          renderSelectedDatePanel();
          return;
        }
        datesToSave.push(cleanPending);
      }
    }

    if (!datesToSave.length) {
      cardAddErrorMsg = t('rev_err_pick_date');
      renderSelectedDatePanel();
      return;
    }

    if (datesToSave.some(isPastDateKey)) {
      cardAddErrorMsg = t('rev_err_past_date');
      renderSelectedDatePanel();
      showToast(cardAddErrorMsg, 'error');
      return;
    }

    for (const dKey of datesToSave) {
      if (hasActiveSameTargetOnDate(target, dKey)) {
        cardAddErrorMsg = t('rev_err_date_exists');
        renderSelectedDatePanel();
        return;
      }
    }

    cardAddErrorMsg = '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = t('rev_sched_saving');
    }

    const res = await API.createRevision({
      material_id: target.material_id,
      topic_id: target.topic_id || null,
      subtopic_id: target.subtopic_id || null,
      target_scope: resolveRevisionScope(target),
      dates: datesToSave,
      priority: target.priority || 'medium',
      reason: target.reason || null
    }, API.getPreferredLanguage());

    if (!res.ok || !res.data) {
      const errMsg = res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back'));
      cardAddErrorMsg = errMsg;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = t('rev_card_save_dates');
      }
      renderSelectedDatePanel();
      showToast(errMsg, 'error');
      return;
    }

    const createdItems = Array.isArray(res.data.items) ? res.data.items : [];
    revisions = revisions.concat(createdItems);
    openAddDateId = null;
    cardAddDatesDraft = [];
    cardAddErrorMsg = '';
    const firstNewDate = [...datesToSave].sort()[0];
    confirmationNotice = `✓ ${target.topic_name || ''} + ${formatDisplayDate(firstNewDate)}${createdItems.length > 1 ? ` (+${createdItems.length - 1})` : ''}`;
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast(t('rev_toast_created'), 'success');
  }

  function renderDateChips() {
    if (!dateChipsEl) return;
    if (!scheduledDatesDraft.length) {
      dateChipsEl.innerHTML = '';
      return;
    }
    const sorted = [...scheduledDatesDraft].sort();
    dateChipsEl.innerHTML = sorted.map((dKey) => `
      <span class="rev-date-chip">
        <span>${formatDisplayDate(dKey)}</span>
        <button type="button" class="rev-date-chip-remove" data-remove-chip="${escapeHtml(dKey)}" aria-label="Remove ${escapeHtml(dKey)}">×</button>
      </span>
    `).join('');
    dateChipsEl.querySelectorAll('[data-remove-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-remove-chip');
        scheduledDatesDraft = scheduledDatesDraft.filter((d) => d !== key);
        renderDateChips();
      });
    });
  }

  function addDraftDate(dateVal) {
    const clean = String(dateVal || '').trim();
    if (!clean) {
      const msg = t('rev_err_pick_date');
      setCreateError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (isPastDateKey(clean)) {
      const msg = t('rev_err_past_date');
      setCreateError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (scheduledDatesDraft.includes(clean)) {
      const msg = t('rev_err_dup_date');
      setCreateError(msg);
      showToast(msg, 'warning');
      return;
    }
    setCreateError('');
    scheduledDatesDraft.push(clean);
    if (createDateInput) createDateInput.value = '';
    renderDateChips();
  }

  function populateSubtopicsForSelectedTopic() {
    if (!createSubtopicSelect) return;
    const selectedTopicId = createTopicSelect ? createTopicSelect.value : '';
    const topicObj = currentSchedulerTopics.find((item) => String(item.id) === String(selectedTopicId));
    const subs = topicObj && Array.isArray(topicObj.subtopics)
      ? topicObj.subtopics.filter((s) => s && s.id && s.name)
      : [];

    if (!subs.length) {
      createSubtopicSelect.innerHTML = `<option value="">${escapeHtml(t('rev_no_subtopics_in_topic'))}</option>`;
      createSubtopicSelect.disabled = true;
      return;
    }

    createSubtopicSelect.disabled = false;
    createSubtopicSelect.innerHTML = subs.map((sub) => {
      const pStr = typeof sub.page_number === 'number' ? ` (${t('rev_scope_page')} ${sub.page_number})` : '';
      return `<option value="${escapeHtml(sub.id)}">${escapeHtml(sub.name)}${escapeHtml(pStr)}</option>`;
    }).join('');
  }

  function syncScopeUI() {
    if (!createScopeSelect) return;
    const scope = createScopeSelect.value || 'material';
    const showTopic = scope === 'topic' || scope === 'subtopic';
    const showSubtopic = scope === 'subtopic';

    if (sectionSelectorsEl) {
      sectionSelectorsEl.classList.toggle('hidden', !showTopic);
    }
    if (topicWrapEl) {
      topicWrapEl.classList.toggle('hidden', !showTopic);
    }
    if (subtopicWrapEl) {
      subtopicWrapEl.classList.toggle('hidden', !showSubtopic);
    }
    if (showSubtopic) {
      populateSubtopicsForSelectedTopic();
    }
  }

  async function loadTopicsForScheduler() {
    if (!createMatSelect || !createScopeSelect) return;
    const matId = createMatSelect.value;
    if (!matId) {
      currentSchedulerTopics = [];
      createScopeSelect.innerHTML = '';
      if (noTopicsGuideEl) noTopicsGuideEl.classList.add('hidden');
      syncScopeUI();
      return;
    }

    const mat = materialsList.find((m) => String(m.id) === String(matId));
    const isPdf = mat && mat.source_type === 'pdf' && mat.page_count;
    const wholeLabel = isPdf
      ? `${t('rev_scope_entire_pdf')} (${t('rev_scope_pages')} 1–${mat.page_count})`
      : t('rev_scope_entire_mat');

    const lang = API.getPreferredLanguage();
    const cacheKey = `${matId}:${lang}`;
    let topics = topicsByMatLang.get(cacheKey);
    if (!topics) {
      const topRes = await API.listTopics({ materialId: matId, language: lang });
      topics = topRes.ok && topRes.data
        ? (Array.isArray(topRes.data) ? topRes.data : (topRes.data.items || []))
        : [];
      topicsByMatLang.set(cacheKey, topics);
    }

    currentSchedulerTopics = topics;
    const hasTopics = topics.length > 0;
    const hasSubtopics = topics.some((top) => Array.isArray(top.subtopics) && top.subtopics.some((s) => s && s.id && s.name));

    const prevScope = createScopeSelect.value;
    createScopeSelect.innerHTML = `
      <option value="material">${escapeHtml(wholeLabel)}</option>
      <option value="topic" ${hasTopics ? '' : 'disabled'}>${escapeHtml(t('rev_scope_opt_topic'))}</option>
      <option value="subtopic" ${hasSubtopics ? '' : 'disabled'}>${escapeHtml(t('rev_scope_opt_subtopic'))}</option>
    `;

    if (prevScope === 'subtopic' && hasSubtopics) {
      createScopeSelect.value = 'subtopic';
    } else if (prevScope === 'topic' && hasTopics) {
      createScopeSelect.value = 'topic';
    } else {
      createScopeSelect.value = 'material';
    }

    if (noTopicsGuideEl) {
      noTopicsGuideEl.classList.toggle('hidden', hasTopics);
    }
    if (openTopicsLinkEl) {
      openTopicsLinkEl.href = buildUrl('topics.html', { materialId: matId });
    }

    if (createTopicSelect) {
      if (!hasTopics) {
        createTopicSelect.innerHTML = '';
        createTopicSelect.disabled = true;
      } else {
        createTopicSelect.disabled = false;
        createTopicSelect.innerHTML = topics.map((top) => {
          const pageStr = top.source_pages
            ? ` (${String(top.source_pages).includes('–') || String(top.source_pages).includes('-') ? t('rev_scope_pages') : t('rev_scope_page')} ${top.source_pages})`
            : '';
          return `<option value="${escapeHtml(top.id)}">${escapeHtml(top.name)}${escapeHtml(pageStr)}</option>`;
        }).join('');

        // Preselect a topic that has subtopics if subtopic mode is active
        if (createScopeSelect.value === 'subtopic') {
          const withSubs = topics.find((top) => Array.isArray(top.subtopics) && top.subtopics.length > 0);
          if (withSubs) createTopicSelect.value = withSubs.id;
        }
      }
    }

    populateSubtopicsForSelectedTopic();
    syncScopeUI();
  }

  function populateSchedulerMaterials() {
    if (!createMatSelect) return;
    if (!materialsList.length) {
      createMatSelect.innerHTML = `<option value="">${escapeHtml(t('rev_err_no_materials'))}</option>`;
      if (createScopeSelect) createScopeSelect.innerHTML = '';
      return;
    }
    const prev = createMatSelect.value;
    createMatSelect.innerHTML = materialsList
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`)
      .join('');
    if (activeMaterialId !== 'all' && materialsList.some((m) => String(m.id) === String(activeMaterialId))) {
      createMatSelect.value = activeMaterialId;
    } else if (prev && materialsList.some((m) => String(m.id) === String(prev))) {
      createMatSelect.value = prev;
    }
    loadTopicsForScheduler();
  }

  function setSchedulerOpen(open) {
    if (!schedulerCard) return;
    if (open && !materialsList.length) {
      showToast(t('rev_err_no_materials'), 'warning');
      return;
    }
    schedulerCard.classList.toggle('hidden', !open);
    setCreateError('');
    if (open) {
      populateSchedulerMaterials();
      syncCreateDatePickerMin();
      const minKey = getTodayKey();
      if (createDateInput) {
        if (!createDateInput.value && !scheduledDatesDraft.length) {
          createDateInput.value = selectedDateKey && selectedDateKey >= minKey ? selectedDateKey : minKey;
        } else if (createDateInput.value && isPastDateKey(createDateInput.value)) {
          createDateInput.value = minKey;
        }
      }
      if (createReasonInput) createReasonInput.placeholder = t('rev_sched_note_ph');
      renderDateChips();
    }
  }

  function applyStatusFilter(status) {
    activeStatusFilter = activeStatusFilter === status ? 'all' : status;
    openRescheduleId = null;
    rescheduleErrorMsg = '';
    openAddDateId = null;
    cardAddDatesDraft = [];
    cardAddErrorMsg = '';

    const matching = getFilteredRevisions();
    if (activeStatusFilter !== 'all' && matching.length) {
      const hasOnSelected = matching.some((r) => getRevisionDateKey(r) === selectedDateKey);
      if (!hasOnSelected) {
        const firstKey = matching.map(getRevisionDateKey).filter(Boolean).sort()[0];
        if (firstKey) {
          selectedDateKey = firstKey;
          const dt = parseDateKey(firstKey);
          if (dt) {
            viewYear = dt.getFullYear();
            viewMonth = dt.getMonth();
          }
        }
      }
    }
    renderAll();
  }

  function renderAll() {
    syncShortcuts();
    updateSummaryCounts();
    renderCalendar();
    renderSelectedDatePanel();
  }

  async function loadData() {
    selectedDateListEl.innerHTML = '<div class="skeleton" style="height:160px;"></div>';

    const [revRes, matRes] = await Promise.all([
      API.listRevisions({ language: API.getPreferredLanguage() }),
      API.listMaterials()
    ]);

    if (revRes.ok && revRes.data) {
      revisionsUnavailable = false;
      revisions = Array.isArray(revRes.data) ? revRes.data : (revRes.data.items || []);
    } else {
      revisionsUnavailable = true;
      revisions = [];
    }

    if (matRes.ok && matRes.data) {
      const materials = Array.isArray(matRes.data) ? matRes.data : (matRes.data.items || []);
      materialsList = materials;
      materialFilter.innerHTML = `<option value="all">${escapeHtml(t('label_all_study_materials'))}</option>` +
        materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');
      if (activeMaterialId !== 'all' && materials.some((m) => String(m.id) === String(activeMaterialId))) {
        materialFilter.value = activeMaterialId;
      } else if (activeMaterialId !== 'all') {
        activeMaterialId = 'all';
        materialFilter.value = 'all';
      }
      if (schedulerCard && !schedulerCard.classList.contains('hidden')) {
        populateSchedulerMaterials();
      }
    } else {
      materialsList = [];
      populateMaterialFilter(revisions);
    }

    renderAll();
  }

  filterCards.forEach((card) => {
    card.addEventListener('click', () => {
      const filterStatus = card.getAttribute('data-rev-filter');
      if (filterStatus) applyStatusFilter(filterStatus);
    });
  });

  if (clearFilterBtn) {
    clearFilterBtn.addEventListener('click', () => {
      activeStatusFilter = 'all';
      renderAll();
    });
  }

  prevMonthBtn.addEventListener('click', () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendar();
  });

  nextMonthBtn.addEventListener('click', () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendar();
  });

  todayBtn.addEventListener('click', () => {
    viewYear = today.getFullYear();
    viewMonth = today.getMonth();
    selectedDateKey = todayKey;
    renderAll();
  });

  if (toggleSchedulerBtn) {
    toggleSchedulerBtn.addEventListener('click', () => {
      const isHidden = schedulerCard ? schedulerCard.classList.contains('hidden') : true;
      setSchedulerOpen(isHidden);
    });
  }
  if (closeSchedulerBtn) {
    closeSchedulerBtn.addEventListener('click', () => setSchedulerOpen(false));
  }
  if (createCancelBtn) {
    createCancelBtn.addEventListener('click', () => setSchedulerOpen(false));
  }
  if (createMatSelect) {
    createMatSelect.addEventListener('change', () => loadTopicsForScheduler());
  }
  if (createScopeSelect) {
    createScopeSelect.addEventListener('change', () => syncScopeUI());
  }
  if (createTopicSelect) {
    createTopicSelect.addEventListener('change', () => {
      if (createScopeSelect && createScopeSelect.value === 'subtopic') {
        populateSubtopicsForSelectedTopic();
      }
    });
  }
  if (addDateBtn) {
    addDateBtn.addEventListener('click', () => addDraftDate(createDateInput ? createDateInput.value : ''));
  }
  if (createDateInput) {
    createDateInput.addEventListener('input', () => {
      syncCreateDatePickerMin();
      if (createDateInput.value && !isPastDateKey(createDateInput.value)) {
        setCreateError('');
      }
    });
  }
  if (createForm) {
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      setCreateError('');
      if (!createMatSelect || !createMatSelect.value) {
        const msg = t('rev_err_no_materials');
        setCreateError(msg);
        showToast(msg, 'warning');
        return;
      }
      const datesToSave = [...scheduledDatesDraft];
      const pendingDate = createDateInput ? String(createDateInput.value || '').trim() : '';
      if (pendingDate) {
        if (isPastDateKey(pendingDate)) {
          const msg = t('rev_err_past_date');
          setCreateError(msg);
          showToast(msg, 'error');
          return;
        }
        if (!datesToSave.includes(pendingDate)) {
          datesToSave.push(pendingDate);
        }
      }
      if (!datesToSave.length) {
        const msg = t('rev_err_pick_date');
        setCreateError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (datesToSave.some(isPastDateKey)) {
        const msg = t('rev_err_past_date');
        setCreateError(msg);
        showToast(msg, 'error');
        return;
      }

      const targetScope = (createScopeSelect ? createScopeSelect.value : 'material') || 'material';
      let topicId = null;
      let subtopicId = null;
      if (targetScope === 'topic') {
        topicId = createTopicSelect && createTopicSelect.value ? createTopicSelect.value : null;
        if (!topicId) {
          const msg = t('rev_err_pick_topic');
          setCreateError(msg);
          showToast(msg, 'warning');
          return;
        }
      } else if (targetScope === 'subtopic') {
        topicId = createTopicSelect && createTopicSelect.value ? createTopicSelect.value : null;
        subtopicId = createSubtopicSelect && createSubtopicSelect.value ? createSubtopicSelect.value : null;
        if (!topicId) {
          const msg = t('rev_err_pick_topic');
          setCreateError(msg);
          showToast(msg, 'warning');
          return;
        }
        if (!subtopicId) {
          const msg = t('rev_err_pick_subtopic');
          setCreateError(msg);
          showToast(msg, 'warning');
          return;
        }
      }

      if (createSubmitBtn) {
        createSubmitBtn.disabled = true;
        createSubmitBtn.textContent = t('rev_sched_saving');
      }

      const res = await API.createRevision({
        material_id: createMatSelect.value,
        topic_id: topicId,
        subtopic_id: subtopicId,
        target_scope: targetScope,
        dates: datesToSave,
        priority: createPrioritySelect ? createPrioritySelect.value : 'medium',
        reason: createReasonInput ? (createReasonInput.value.trim() || null) : null
      }, API.getPreferredLanguage());

      if (createSubmitBtn) {
        createSubmitBtn.disabled = false;
        createSubmitBtn.textContent = t('rev_sched_save');
      }

      if (!res.ok || !res.data) {
        const msg = res.networkError ? t('err_service_unavailable') : (res.error || t('err_check_back'));
        setCreateError(msg);
        showToast(msg, 'error');
        return;
      }

      const createdItems = Array.isArray(res.data.items) ? res.data.items : [];
      revisions = revisions.concat(createdItems);
      scheduledDatesDraft = [];
      if (createDateInput) createDateInput.value = '';
      if (createReasonInput) createReasonInput.value = '';
      renderDateChips();
      setSchedulerOpen(false);

      const sortedDates = [...datesToSave].sort();
      if (sortedDates[0]) {
        selectedDateKey = sortedDates[0];
        const dt = parseDateKey(sortedDates[0]);
        if (dt) {
          viewYear = dt.getFullYear();
          viewMonth = dt.getMonth();
        }
      }
      if (createdItems[0]) {
        confirmationNotice = `✓ ${createdItems[0].topic_name || ''} (${createdItems.length})`;
      }
      try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
      renderAll();
      showToast(t('rev_toast_created'), 'success');
    });
  }

  materialFilter.addEventListener('change', () => {
    activeMaterialId = materialFilter.value;
    openRescheduleId = null;
    rescheduleErrorMsg = '';
    openAddDateId = null;
    cardAddDatesDraft = [];
    cardAddErrorMsg = '';
    if (schedulerCard && !schedulerCard.classList.contains('hidden')) {
      populateSchedulerMaterials();
    }
    renderAll();
  });

  loadData();
});
