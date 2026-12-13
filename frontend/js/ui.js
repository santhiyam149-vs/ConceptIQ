/**
 * ConceptIQ — Shared Student UI Components & Helpers
 * Sidebar navigation, mobile drawer, two-way EN/HI language sync,
 * confirmation dialogs, friendly error/empty helpers, and escaping.
 */

(function (global) {
  function t(key, fallbackText) {
    if (global.ConceptIQI18n && typeof global.ConceptIQI18n.t === 'function') {
      const translated = global.ConceptIQI18n.t(key, undefined, fallbackText);
      if (translated && translated !== key) return translated;
    }
    if (fallbackText) return fallbackText;
    const cleaned = String(key || '')
      .replace(/^(quiz|prac|top|rev|dash|ask|hist|up|auth|btn|label|status|nav|err)_/, '')
      .replace(/_(lbl|btn|hdr|title|sub|word|msg|opt|badge|ph|aria)$/g, '')
      .replace(/_/g, ' ')
      .trim();
    return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : '';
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

  const PROTECTED_PAGES = new Set([
    'dashboard.html',
    'upload.html',
    'topics.html',
    'quiz.html',
    'revision.html',
    'ask.html',
    'history.html'
  ]);

  function getCurrentPageName() {
    const raw = (window.location.pathname || '').split('/').pop() || 'index.html';
    return raw.toLowerCase() || 'index.html';
  }

  function isProtectedPage() {
    return PROTECTED_PAGES.has(getCurrentPageName());
  }

  function buildLoginRedirectUrl(reason = '') {
    const page = getCurrentPageName();
    const qs = new URLSearchParams();
    if (PROTECTED_PAGES.has(page)) {
      const target = `${page}${window.location.search || ''}`;
      qs.set('next', target);
    }
    if (reason) qs.set('reason', reason);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return `login.html${suffix}`;
  }

  function getUserInitials(fullName) {
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function renderUserMenu(user) {
    const actionsEl = document.querySelector('.topbar-actions') || document.getElementById('landing-nav-actions');
    if (!actionsEl || !user) return;

    const prevWrap = actionsEl.querySelector('.user-menu-wrap');
    if (prevWrap) prevWrap.remove();

    const wrap = document.createElement('div');
    wrap.className = 'user-menu-wrap';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'user-menu-trigger';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', t('auth_menu_aria'));

    const avatar = document.createElement('span');
    avatar.className = 'user-avatar-badge';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = getUserInitials(user.full_name);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'user-trigger-name';
    nameSpan.textContent = user.full_name || 'Learner';

    const caret = document.createElement('span');
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▾';
    caret.style.fontSize = '11px';

    trigger.appendChild(avatar);
    trigger.appendChild(nameSpan);
    trigger.appendChild(caret);

    const dropdown = document.createElement('div');
    dropdown.className = 'user-dropdown hidden';
    dropdown.setAttribute('role', 'menu');

    const infoBox = document.createElement('div');
    infoBox.className = 'user-dropdown-info';

    const fullNameEl = document.createElement('div');
    fullNameEl.className = 'user-dropdown-name';
    fullNameEl.textContent = user.full_name || '';

    const emailEl = document.createElement('div');
    emailEl.className = 'user-dropdown-email';
    emailEl.textContent = user.email || '';

    infoBox.appendChild(fullNameEl);
    infoBox.appendChild(emailEl);

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'btn btn-sm user-dropdown-logout';
    logoutBtn.setAttribute('role', 'menuitem');
    logoutBtn.textContent = `↪ ${t('auth_logout_btn')}`;

    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      if (global.ConceptIQAPI && typeof global.ConceptIQAPI.authLogout === 'function') {
        await global.ConceptIQAPI.authLogout();
      }
      window.location.replace('index.html');
    });

    dropdown.appendChild(infoBox);
    dropdown.appendChild(logoutBtn);
    wrap.appendChild(trigger);
    wrap.appendChild(dropdown);
    actionsEl.appendChild(wrap);

    function closeDropdown() {
      dropdown.classList.add('hidden');
      trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = dropdown.classList.contains('hidden');
      dropdown.classList.toggle('hidden', !willOpen);
      trigger.setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) closeDropdown();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDropdown();
    });
  }

  async function initShell(options = {}) {
    const API = global.ConceptIQAPI;
    const requireAuth = options.requireAuth !== undefined ? Boolean(options.requireAuth) : isProtectedPage();
    let activeUser = null;

    if (requireAuth) {
      document.body.classList.add('auth-checking');
      const token = API ? API.getAuthToken() : '';
      if (!token) {
        if (API) API.clearAuthSession();
        window.location.replace(buildLoginRedirectUrl());
        return null;
      }

      const meRes = await API.authMe();
      if (!meRes.ok || !meRes.data) {
        if (meRes.networkError) {
          document.body.classList.remove('auth-checking');
          const mainEl = document.querySelector('.page-content');
          if (mainEl) renderErrorState(mainEl, meRes.error);
          initSidebarDrawer();
          initLanguageSync(options.onLanguageChange);
          return null;
        }
        API.clearAuthSession();
        window.location.replace(buildLoginRedirectUrl('expired'));
        return null;
      }

      activeUser = meRes.data;
      API.setAuthSession(token, activeUser);
      document.body.classList.remove('auth-checking');
      renderUserMenu(activeUser);

      global.addEventListener('conceptiq:auth-expired', () => {
        window.location.replace(buildLoginRedirectUrl('expired'));
      });
    }

    initSidebarDrawer();
    initLanguageSync((nextLang) => {
      if (activeUser) renderUserMenu(activeUser);
      if (typeof options.onLanguageChange === 'function') {
        options.onLanguageChange(nextLang);
      }
    });

    return activeUser || { guest: true };
  }

  global.ConceptIQUI = {
    t,
    escapeHtml,
    formatDate,
    showToast,
    confirmDialog,
    renderErrorState,
    renderUserMenu,
    initShell
  };
})(window);
