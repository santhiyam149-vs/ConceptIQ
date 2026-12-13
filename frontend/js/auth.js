/**
 * ConceptIQ — Public Login & Registration Flow
 * Renders messages strictly with textContent (no unsafe innerHTML), handles password visibility,
 * validates form fields, and redirects safely within whitelisted workspace pages.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const ALLOWED_NEXT_PAGES = new Set([
    'dashboard.html',
    'upload.html',
    'topics.html',
    'quiz.html',
    'revision.html',
    'ask.html',
    'history.html'
  ]);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  await initShell({
    requireAuth: false,
    onLanguageChange: () => {
      syncToggleLabels();
    }
  });

  // If user already holds a valid session, go straight to dashboard.html
  if (API.getAuthToken()) {
    const meRes = await API.authMe();
    if (meRes.ok && meRes.data) {
      API.setAuthSession(API.getAuthToken(), meRes.data);
      window.location.replace('dashboard.html');
      return;
    }
    if (!meRes.networkError) {
      API.clearAuthSession();
    }
  }

  function resolveSafeNextUrl(rawNext) {
    if (!rawNext || typeof rawNext !== 'string') return 'dashboard.html';
    const trimmed = rawNext.trim();
    if (!trimmed || trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
      return 'dashboard.html';
    }
    const [pagePart, queryPart] = trimmed.split('?');
    const baseName = (pagePart || '').split('/').pop().toLowerCase();
    if (!ALLOWED_NEXT_PAGES.has(baseName)) {
      return 'dashboard.html';
    }
    return queryPart ? `${baseName}?${queryPart}` : baseName;
  }

  function syncToggleLabels() {
    document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
      const pressed = btn.getAttribute('aria-pressed') === 'true';
      btn.textContent = pressed ? t('auth_hide_pw') : t('auth_show_pw');
    });
  }

  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const inputEl = targetId ? document.getElementById(targetId) : null;
      if (!inputEl) return;
      const showPlain = inputEl.type === 'password';
      inputEl.type = showPlain ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(showPlain));
      syncToggleLabels();
    });
  });

  const errorBanner = document.getElementById('auth-error-banner');
  const noticeBanner = document.getElementById('auth-notice-banner');
  const successBanner = document.getElementById('auth-success-banner');

  function clearAlerts() {
    if (errorBanner) {
      errorBanner.textContent = '';
      errorBanner.classList.add('hidden');
    }
    if (successBanner) {
      successBanner.textContent = '';
      successBanner.classList.add('hidden');
    }
  }

  function showError(msg) {
    if (!errorBanner) return;
    errorBanner.textContent = msg;
    errorBanner.classList.remove('hidden');
  }

  const params = new URLSearchParams(window.location.search);
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');

  if (loginForm) {
    const emailInput = document.getElementById('login-email');
    const passwordInput = document.getElementById('login-password');
    const submitBtn = document.getElementById('login-submit-btn');

    if (params.get('registered') === '1' && noticeBanner) {
      noticeBanner.className = 'auth-alert auth-alert-success';
      noticeBanner.textContent = t('auth_reg_success');
      noticeBanner.classList.remove('hidden');
      const preEmail = params.get('email');
      if (preEmail && emailInput) emailInput.value = preEmail;
    } else if (params.get('reason') === 'expired' && noticeBanner) {
      noticeBanner.className = 'auth-alert auth-alert-info';
      noticeBanner.textContent = t('auth_session_expired');
      noticeBanner.classList.remove('hidden');
    } else if (params.get('reason') === 'logged_out' && noticeBanner) {
      noticeBanner.className = 'auth-alert auth-alert-success';
      noticeBanner.textContent = t('auth_signed_out_notice');
      noticeBanner.classList.remove('hidden');
    }

    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlerts();

      const email = (emailInput.value || '').trim().toLowerCase();
      const password = passwordInput.value || '';

      if (!EMAIL_RE.test(email)) {
        showError(t('auth_err_email'));
        emailInput.focus();
        return;
      }
      if (!password) {
        showError(t('auth_err_pw_required'));
        passwordInput.focus();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = t('auth_logging_in');

      const res = await API.authLogin({ email, password });

      submitBtn.disabled = false;
      submitBtn.textContent = t('auth_login_btn');

      if (!res.ok || !res.data || !res.data.access_token) {
        showError(res.error || 'Invalid email or password.');
        return;
      }

      API.setAuthSession(res.data.access_token, res.data.user);
      const nextUrl = resolveSafeNextUrl(params.get('next'));
      window.location.replace(nextUrl);
    });
  }

  if (registerForm) {
    const fullNameInput = document.getElementById('register-full-name');
    const emailInput = document.getElementById('register-email');
    const passwordInput = document.getElementById('register-password');
    const confirmInput = document.getElementById('register-confirm-password');
    const submitBtn = document.getElementById('register-submit-btn');

    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlerts();

      const fullName = (fullNameInput.value || '').replace(/\s+/g, ' ').trim();
      const email = (emailInput.value || '').trim().toLowerCase();
      const password = passwordInput.value || '';
      const confirmPassword = confirmInput.value || '';

      if (fullName.length < 2) {
        showError(t('auth_err_name'));
        fullNameInput.focus();
        return;
      }
      if (!EMAIL_RE.test(email)) {
        showError(t('auth_err_email'));
        emailInput.focus();
        return;
      }
      const hasLetter = /[A-Za-z\u00C0-\u024F\u0900-\u097F]/.test(password);
      const hasDigit = /\d/.test(password);
      if (password.length < 8 || !password.trim() || !hasLetter || !hasDigit) {
        showError(t('auth_err_pw_weak'));
        passwordInput.focus();
        return;
      }
      if (password !== confirmPassword) {
        showError(t('auth_err_pw_mismatch'));
        confirmInput.focus();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = t('auth_creating_acct');

      const res = await API.authRegister({
        full_name: fullName,
        email,
        password,
        confirm_password: confirmPassword
      });

      submitBtn.disabled = false;
      submitBtn.textContent = t('auth_register_btn');

      if (!res.ok || !res.data) {
        showError(res.error || 'Could not create account.');
        return;
      }

      registerForm.reset();
      if (successBanner) {
        successBanner.textContent = '';
        const msgSpan = document.createElement('span');
        msgSpan.textContent = `${t('auth_reg_success')} `;
        const loginLink = document.createElement('a');
        loginLink.href = `login.html?registered=1&email=${encodeURIComponent(email)}`;
        loginLink.textContent = t('auth_link_login');
        loginLink.style.fontWeight = '700';
        loginLink.style.textDecoration = 'underline';
        successBanner.appendChild(msgSpan);
        successBanner.appendChild(loginLink);
        successBanner.classList.remove('hidden');
      }
    });
  }
});
