/**
 * ConceptIQ — Calendar-Based Revision Planner Logic
 * Loads revision entries from the backend API with clickable status filters,
 * reschedule support, completion confirmation, and clean empty/unavailable states.
 */

document.addEventListener('DOMContentLoaded', () => {
  const { escapeHtml, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const STATUS_LABELS = {
    due_today: 'Due Today',
    scheduled: 'Upcoming',
    overdue: 'Overdue',
    completed: 'Completed'
  };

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

  const params = new URLSearchParams(window.location.search);
  const urlStatus = (params.get('status') || 'all').toLowerCase();
  const validStatuses = ['all', 'due_today', 'scheduled', 'overdue', 'completed'];

  const today = new Date();
  const todayKey = toDateKey(today);

  let viewYear = today.getFullYear();
  let viewMonth = today.getMonth();
  let selectedDateKey = todayKey;
  let activeMaterialId = params.get('materialId') || 'all';
  let activeStatusFilter = validStatuses.includes(urlStatus) ? urlStatus : 'all';
  let revisions = [];
  let revisionsUnavailable = false;
  let openRescheduleId = null;
  let confirmationNotice = null;

  initShell({
    onLanguageChange: () => {
      renderAll();
    }
  });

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
    return d.toLocaleDateString(undefined, {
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

  function statusVisual(status) {
    switch (status) {
      case 'overdue':
        return { label: 'Overdue', badgeCls: 'badge-rev-overdue', dotCls: 'cal-dot-overdue' };
      case 'due_today':
        return { label: 'Due today', badgeCls: 'badge-rev-due', dotCls: 'cal-dot-due' };
      case 'completed':
        return { label: 'Completed', badgeCls: 'badge-rev-completed', dotCls: 'cal-dot-completed' };
      default:
        return { label: 'Scheduled', badgeCls: 'badge-rev-scheduled', dotCls: 'cal-dot-scheduled' };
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
    materialFilter.innerHTML = '<option value="all">All study materials</option>' +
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
      activeFilterLabel.textContent = `Showing: ${STATUS_LABELS[activeStatusFilter] || activeStatusFilter} revisions`;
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
    monthLabelEl.textContent = monthDate.toLocaleDateString(undefined, {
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

      const maxDots = 4;
      const dotsHtml = dayItems.slice(0, maxDots).map((rev) => {
        const vis = statusVisual(getEffectiveStatus(rev));
        return `<span class="cal-dot ${vis.dotCls}" title="${escapeHtml(rev.topic_name)} (${vis.label})"></span>`;
      }).join('');
      const extraHtml = dayItems.length > maxDots
        ? `<span class="cal-dot-more">+${dayItems.length - maxDots}</span>`
        : '';

      const classes = [
        'cal-day',
        outside ? 'is-outside' : '',
        isToday ? 'is-today' : '',
        isSelected ? 'is-selected' : ''
      ].filter(Boolean).join(' ');

      html += `
        <button type="button" class="${classes}" data-cal-date="${key}" aria-label="${formatDisplayDate(key)}${dayItems.length ? `, ${dayItems.length} revisions` : ''}" aria-pressed="${isSelected}">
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
        <button type="button" id="rev-dismiss-notice" class="btn btn-secondary btn-sm">Dismiss</button>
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
        <span class="text-xs muted" style="font-weight:600;">Matching dates:</span>
        ${uniqueDates.map((dateKey) => `
          <button type="button" class="btn ${dateKey === selectedDateKey ? 'btn-primary' : 'btn-secondary'} btn-sm" data-jump-date="${escapeHtml(dateKey)}">
            ${dateKey === todayKey ? 'Today' : escapeHtml(formatDisplayDate(dateKey))}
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
      ? `Today · ${formatDisplayDate(selectedDateKey)}`
      : formatDisplayDate(selectedDateKey);

    renderConfirmationBanner();

    if (revisionsUnavailable) {
      selectedDateCountEl.textContent = '0 revisions';
      matchingDatesEl.classList.add('hidden');
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">📅</span>
          <h4>Revision schedule is unavailable right now</h4>
          <p>Your scheduled topics and due dates will appear here once the learning service responds.</p>
        </div>
      `;
      return;
    }

    const allForMaterial = getFilteredRevisions({ ignoreStatus: true });
    const statusFiltered = getFilteredRevisions();
    renderMatchingDatePills(statusFiltered);

    const dayItems = statusFiltered.filter((r) => getRevisionDateKey(r) === selectedDateKey);
    selectedDateCountEl.textContent = `${dayItems.length} ${dayItems.length === 1 ? 'revision' : 'revisions'}`;

    if (!allForMaterial.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>No revisions scheduled yet</h4>
          <p>Upload study material, practise topics, and your revision schedule will appear here.</p>
        </div>
      `;
      return;
    }

    if (activeStatusFilter !== 'all' && !statusFiltered.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>No ${escapeHtml((STATUS_LABELS[activeStatusFilter] || activeStatusFilter).toLowerCase())} revisions</h4>
          <p>Choose another status filter above or click Show all statuses.</p>
        </div>
      `;
      return;
    }

    if (!dayItems.length) {
      selectedDateListEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📅</span>
          <h4>No revisions scheduled for this day.</h4>
          <p>Select another highlighted date on the calendar to review scheduled topics.</p>
        </div>
      `;
      return;
    }

    selectedDateListEl.innerHTML = `
      <div style="display:grid; gap:12px;">
        ${dayItems.map((rev) => {
          const revId = String(rev.id);
          const st = getEffectiveStatus(rev);
          const vis = statusVisual(st);
          const isCompleted = st === 'completed';
          const scoreText = typeof rev.last_score === 'number' ? `${Math.round(rev.last_score)}%` : 'Not scored yet';
          const dateVal = getRevisionDateKey(rev) || todayKey;
          const isRescheduling = openRescheduleId === revId;

          const quizHref = buildUrl('quiz.html', {
            materialId: rev.material_id || '',
            topicId: rev.topic_id || '',
            mode: 'revision',
            autostart: '1'
          });

          return `
            <article class="card" style="padding:15px 16px; box-shadow:none; background:var(--bg);">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
                <h3 style="font-size:15px;">${escapeHtml(rev.topic_name)}</h3>
                <span class="badge ${vis.badgeCls}">${vis.label}</span>
              </div>

              <div style="display:grid; gap:4px; margin-bottom:12px;" class="text-xs muted">
                <div>📚 Study document: <strong>${escapeHtml(rev.material_title || 'Study Material')}</strong></div>
                <div>📅 Scheduled date: <strong>${formatDisplayDate(getRevisionDateKey(rev))}</strong></div>
                <div>🎯 Last performance: <strong>${escapeHtml(scoreText)}</strong></div>
              </div>

              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <a href="${quizHref}" class="btn btn-primary btn-sm rev-now-link" data-mat-id="${escapeHtml(rev.material_id || '')}" data-topic-id="${escapeHtml(rev.topic_id || '')}">Revise Now</a>
                ${isCompleted
                  ? '<span class="badge badge-rev-completed">✓ Reviewed</span>'
                  : `<button type="button" class="btn btn-soft btn-sm" data-complete-rev="${escapeHtml(revId)}">Mark as Completed</button>`}
                <button type="button" class="btn btn-secondary btn-sm" data-reschedule-toggle="${escapeHtml(revId)}">${isRescheduling ? 'Cancel' : 'Reschedule'}</button>
              </div>

              ${isRescheduling ? `
                <form class="rev-reschedule-form" data-reschedule-form="${escapeHtml(revId)}" style="margin-top:12px; padding-top:12px; border-top:1px solid var(--border); display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                  <label class="sr-only" for="resched-date-${escapeHtml(revId)}">New revision date</label>
                  <input id="resched-date-${escapeHtml(revId)}" type="date" class="input" value="${escapeHtml(dateVal)}" style="width:auto; min-width:155px; padding:7px 10px;">
                  <button type="submit" class="btn btn-orange btn-sm">Save Date</button>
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

    selectedDateListEl.querySelectorAll('[data-reschedule-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-reschedule-toggle');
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
        if (dateInput && dateInput.value) {
          handleRescheduleRevision(id, dateInput.value, submitBtn);
        }
      });
    });
  }

  async function handleCompleteRevision(revisionId, btn) {
    const target = revisions.find((r) => String(r.id) === String(revisionId));
    if (!target) return;

    btn.disabled = true;
    const res = await API.completeRevision(revisionId);
    if (!res.ok) {
      showToast(res.networkError ? 'Unable to reach the learning service right now.' : (res.error || 'Could not update revision status.'), 'error');
      btn.disabled = false;
      return;
    }

    target.status = (res.data && res.data.status) || 'completed';
    if (openRescheduleId === String(revisionId)) openRescheduleId = null;
    confirmationNotice = `✓ Marked "${target.topic_name || 'Revision'}" as completed.`;
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast('Revision marked as completed.', 'success');
  }

  async function handleRescheduleRevision(revisionId, newDate, submitBtn) {
    const target = revisions.find((r) => String(r.id) === String(revisionId));
    if (!target || !newDate) return;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';
    }

    const res = await API.rescheduleRevision(revisionId, newDate);
    if (!res.ok) {
      showToast(res.networkError ? 'Unable to reschedule right now.' : (res.error || 'Could not update the revision date.'), 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save Date';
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

    openRescheduleId = null;
    const nextDateKey = getRevisionDateKey(target) || newDate;
    selectedDateKey = nextDateKey;
    const parsed = parseDateKey(nextDateKey);
    if (parsed) {
      viewYear = parsed.getFullYear();
      viewMonth = parsed.getMonth();
    }

    confirmationNotice = `✓ Rescheduled "${target.topic_name || 'Revision'}" to ${formatDisplayDate(nextDateKey)}.`;
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    renderAll();
    showToast('Revision date updated.', 'success');
  }

  function applyStatusFilter(status) {
    activeStatusFilter = activeStatusFilter === status ? 'all' : status;
    openRescheduleId = null;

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
      API.listRevisions(),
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
      materialFilter.innerHTML = '<option value="all">All study materials</option>' +
        materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');
      if (activeMaterialId !== 'all' && materials.some((m) => String(m.id) === String(activeMaterialId))) {
        materialFilter.value = activeMaterialId;
      } else if (activeMaterialId !== 'all') {
        activeMaterialId = 'all';
        materialFilter.value = 'all';
      }
    } else {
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

  materialFilter.addEventListener('change', () => {
    activeMaterialId = materialFilter.value;
    openRescheduleId = null;
    renderAll();
  });

  loadData();
});
