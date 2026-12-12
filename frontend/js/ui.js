/**
 * ConceptIQ — Shared Student UI Components & Helpers
 * Sidebar navigation, mobile drawer, two-way EN/HI language sync,
 * confirmation dialogs, friendly error/empty helpers, and escaping.
 */

(function (global) {
  function t(key) {
    if (global.ConceptIQI18n && typeof global.ConceptIQI18n.t === 'function') {
      return global.ConceptIQI18n.t(key);
    }
    return key;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return escapeHtml(isoString);
    const lang = global.ConceptIQAPI ? global.ConceptIQAPI.getPreferredLanguage() : 'en';
    return d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
    toast.setAttribute('role', 'status');
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => toast.remove(), 3400);
  }

  function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      const existing = document.getElementById('conceptiq-confirm-modal');
      if (existing) existing.remove();

      const backdrop = document.createElement('div');
      backdrop.id = 'conceptiq-confirm-modal';
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div class="modal-header">
            <h3 id="confirm-title">${escapeHtml(title)}</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-confirm-cancel>${escapeHtml(t('btn_close'))}</button>
          </div>
          <p class="text-sm muted" style="margin-bottom:20px;">${escapeHtml(message)}</p>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-secondary" data-confirm-cancel>${escapeHtml(t('btn_cancel'))}</button>
            <button type="button" class="btn ${danger ? 'btn-danger-soft' : 'btn-primary'}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);

      function cleanup(result) {
        backdrop.remove();
        resolve(result);
      }

      backdrop.querySelectorAll('[data-confirm-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => cleanup(false));
      });
      backdrop.querySelector('[data-confirm-ok]').addEventListener('click', () => cleanup(true));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) cleanup(false);
      });
    });
  }

  function renderErrorState(container, message) {
    if (!container) return;
    container.innerHTML = `
      <div class="empty-state" style="border-color:var(--orange-border); background:var(--orange-light);">
        <span class="icon-box icon-box-orange">⚠️</span>
        <h4>${escapeHtml(t('err_service_unavailable'))}</h4>
        <p>${escapeHtml(message || t('err_check_back'))}</p>
      </div>
    `;
  }

  function initSidebarDrawer() {
    const sidebar = document.querySelector('.sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('menu-toggle');
    if (!sidebar || !toggleBtn) return;

    function closeDrawer() {
      sidebar.classList.remove('open');
      if (backdrop) backdrop.classList.remove('open');
      toggleBtn.setAttribute('aria-expanded', 'false');
    }

    function openDrawer() {
      sidebar.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
      toggleBtn.setAttribute('aria-expanded', 'true');
    }

    toggleBtn.addEventListener('click', () => {
      if (sidebar.classList.contains('open')) closeDrawer();
      else openDrawer();
    });

    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    sidebar.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('click', () => {
        if (window.innerWidth <= 900) closeDrawer();
      });
    });
  }

  function initLanguageSync(onChange) {
    const API = global.ConceptIQAPI;
    if (!API) return;

    const buttons = document.querySelectorAll('[data-lang-choice]');
    const syncedSelects = document.querySelectorAll('select[data-sync-language="true"]');

    function applyLanguage(lang, notify = false) {
      const normalized = API.setPreferredLanguage(lang);
      buttons.forEach((btn) => {
        const active = btn.getAttribute('data-lang-choice') === normalized;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      syncedSelects.forEach((sel) => {
        if (sel.value !== normalized) sel.value = normalized;
      });
      if (global.ConceptIQI18n && typeof global.ConceptIQI18n.applyTranslations === 'function') {
        global.ConceptIQI18n.applyTranslations(normalized);
      }
      if (notify) {
        showToast(normalized === 'hi' ? t('toast_lang_hi') : t('toast_lang_en'));
      }
      if (typeof onChange === 'function') onChange(normalized);
    }

    applyLanguage(API.getPreferredLanguage(), false);

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyLanguage(btn.getAttribute('data-lang-choice'), true);
      });
    });

    syncedSelects.forEach((sel) => {
      sel.addEventListener('change', () => {
        applyLanguage(sel.value, true);
      });
    });
  }

  function initShell(options = {}) {
    initSidebarDrawer();
    initLanguageSync(options.onLanguageChange);
  }

  global.ConceptIQUI = {
    t,
    escapeHtml,
    formatDate,
    showToast,
    confirmDialog,
    renderErrorState,
    initShell
  };
})(window);
