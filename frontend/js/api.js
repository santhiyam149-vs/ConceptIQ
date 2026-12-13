/**
 * ConceptIQ — Reusable FastAPI Service Layer
 * Internal API configuration, clean separation from UI, zero fake data, no API keys.
 */

(function (global) {
  const DEFAULT_API_BASE = 'http://127.0.0.1:8000/api/v1';
  const STORAGE_KEY_LANG = 'conceptiq_preferred_language';
  const STORAGE_KEY_CONTENT_LANG = 'conceptiq_content_language';
  const STORAGE_KEY_MATERIAL = 'conceptiq_selected_material_id';
  const STORAGE_KEY_TOPIC = 'conceptiq_selected_topic_id';
  const STORAGE_KEY_TOKEN = 'conceptiq_auth_token';
  const STORAGE_KEY_USER = 'conceptiq_auth_user';

  function getApiBaseUrl() {
    if (global.CONCEPTIQ_CONFIG && global.CONCEPTIQ_CONFIG.apiBaseUrl) {
      return String(global.CONCEPTIQ_CONFIG.apiBaseUrl).replace(/\/+$/, '');
    }
    return DEFAULT_API_BASE;
  }

  function getPreferredLanguage() {
    const saved = global.localStorage ? global.localStorage.getItem(STORAGE_KEY_LANG) : null;
    return saved === 'hi' ? 'hi' : 'en';
  }

  function setPreferredLanguage(lang) {
    const normalized = lang === 'hi' ? 'hi' : 'en';
    if (global.localStorage) {
      global.localStorage.setItem(STORAGE_KEY_LANG, normalized);
    }
    return normalized;
  }

  function getContentLanguage() {
    const saved = global.localStorage ? global.localStorage.getItem(STORAGE_KEY_CONTENT_LANG) : null;
    return saved === 'hi' ? 'hi' : 'en';
  }

  function setContentLanguage(lang) {
    const normalized = lang === 'hi' ? 'hi' : 'en';
    if (global.localStorage) {
      global.localStorage.setItem(STORAGE_KEY_CONTENT_LANG, normalized);
    }
    return normalized;
  }

  function getSelectedMaterialId() {
    return global.localStorage ? (global.localStorage.getItem(STORAGE_KEY_MATERIAL) || '') : '';
  }

  function setSelectedMaterialId(id) {
    if (!global.localStorage) return;
    if (id) global.localStorage.setItem(STORAGE_KEY_MATERIAL, String(id));
    else global.localStorage.removeItem(STORAGE_KEY_MATERIAL);
  }

  function getSelectedTopicId() {
    return global.localStorage ? (global.localStorage.getItem(STORAGE_KEY_TOPIC) || '') : '';
  }

  function clearWorkspaceStorage() {
    if (global.localStorage) {
      global.localStorage.removeItem(STORAGE_KEY_MATERIAL);
      global.localStorage.removeItem(STORAGE_KEY_TOPIC);
      global.localStorage.removeItem(STORAGE_KEY_CONTENT_LANG);
      global.localStorage.removeItem('conceptiq_last_activity_at');
    }
    if (global.sessionStorage) {
      const keysToDelete = [];
      for (let i = 0; i < global.sessionStorage.length; i += 1) {
        const key = global.sessionStorage.key(i);
        if (key && (key.startsWith('conceptiq_ask_') || key.startsWith('conceptiq_quiz_') || key.startsWith('conceptiq_practice_'))) {
          keysToDelete.push(key);
        }
      }
      keysToDelete.forEach((key) => global.sessionStorage.removeItem(key));
    }
  }

  function getAuthToken() {
    return global.localStorage ? (global.localStorage.getItem(STORAGE_KEY_TOKEN) || '') : '';
  }

  function getStoredUser() {
    if (!global.localStorage) return null;
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY_USER);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function clearAuthSession() {
    if (global.localStorage) {
      global.localStorage.removeItem(STORAGE_KEY_TOKEN);
      global.localStorage.removeItem(STORAGE_KEY_USER);
    }
    clearWorkspaceStorage();
  }

  function setAuthSession(token, user) {
    if (!global.localStorage) return;
    const prevUser = getStoredUser();
    if (prevUser && prevUser.id && user && user.id && String(prevUser.id) !== String(user.id)) {
      clearWorkspaceStorage();
    }
    if (token) {
      global.localStorage.setItem(STORAGE_KEY_TOKEN, String(token));
    }
    if (user && typeof user === 'object') {
      const safeUser = {
        id: user.id ? String(user.id) : '',
        full_name: user.full_name ? String(user.full_name) : '',
        email: user.email ? String(user.email) : '',
        created_at: user.created_at || null
      };
      global.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(safeUser));
    }
  }

  function setSelectedTopicId(id) {
    if (!global.localStorage) return;
    if (id) global.localStorage.setItem(STORAGE_KEY_TOPIC, String(id));
    else global.localStorage.removeItem(STORAGE_KEY_TOPIC);
  }

  function extractErrorMessage(payload) {
    const fallback = 'Something went wrong. Please try again.';
    if (!payload) return fallback;
    if (typeof payload === 'string') return payload.trim() || fallback;

    const raw = payload.detail !== undefined ? payload.detail : (payload.message !== undefined ? payload.message : payload.error);
    if (!raw) return fallback;
    if (typeof raw === 'string') return raw.replace(/^Value error,\s*/i, '').trim() || fallback;

    if (Array.isArray(raw)) {
      const parts = raw
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            const txt = item.msg || item.message || item.detail;
            if (typeof txt === 'string') return txt.replace(/^Value error,\s*/i, '').trim();
          }
          return '';
        })
        .filter(Boolean);
      if (parts.length) return parts.join('; ');
      return fallback;
    }

    if (typeof raw === 'object') {
      const nested = raw.msg || raw.message || raw.detail;
      if (typeof nested === 'string') return nested.replace(/^Value error,\s*/i, '').trim() || fallback;
      return fallback;
    }

    return String(raw);
  }

  async function request(path, options = {}) {
    const base = getApiBaseUrl();
    const url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const token = options.skipAuth ? '' : getAuthToken();

    const headers = Object.assign(
      {},
      isFormData ? {} : { 'Content-Type': 'application/json' },
      token ? { Authorization: `Bearer ${token}` } : {},
      options.headers || {}
    );

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = options.timeoutMs || 15000;
    const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const response = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        signal: controller ? controller.signal : undefined
      });

      if (timerId) clearTimeout(timerId);

      const contentType = response.headers.get('content-type') || '';
      let payload = null;
      if (contentType.includes('application/json')) {
        payload = await response.json();
      } else {
        const text = await response.text();
        payload = text ? { message: text } : null;
      }

      if (!response.ok) {
        if (response.status === 401 && !options.skipAuthRedirect) {
          clearAuthSession();
          if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            global.dispatchEvent(new CustomEvent('conceptiq:auth-expired'));
          }
        }
        return {
          ok: false,
          networkError: false,
          status: response.status,
          data: null,
          error: extractErrorMessage(payload)
        };
      }

      return {
        ok: true,
        networkError: false,
        status: response.status,
        data: payload,
        error: null
      };
    } catch (err) {
      if (timerId) clearTimeout(timerId);
      return {
        ok: false,
        networkError: true,
        status: 0,
        data: null,
        error: err && err.name === 'AbortError'
          ? 'The request took too long. Please try again.'
          : 'Unable to reach the learning service right now.'
      };
    }
  }

  const ConceptIQAPI = {
    getPreferredLanguage,
    setPreferredLanguage,
    getContentLanguage,
    setContentLanguage,
    getSelectedMaterialId,
    setSelectedMaterialId,
    getSelectedTopicId,
    setSelectedTopicId,
    getAuthToken,
    getStoredUser,
    setAuthSession,
    clearAuthSession,
    clearWorkspaceStorage,

    // Authentication
    authRegister({ full_name, email, password, confirm_password }) {
      return request('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ full_name, email, password, confirm_password }),
        skipAuth: true,
        skipAuthRedirect: true
      });
    },

    authLogin({ email, password }) {
      return request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
        skipAuth: true,
        skipAuthRedirect: true
      });
    },

    authMe() {
      return request('/auth/me', {
        skipAuthRedirect: true
      });
    },

    async authLogout() {
      const token = getAuthToken();
      try {
        if (token) {
          await request('/auth/logout', {
            method: 'POST',
            skipAuthRedirect: true
          });
        }
      } finally {
        clearAuthSession();
      }
    },

    // Materials
    listMaterials(params = {}) {
      const qs = new URLSearchParams();
      if (params.search) qs.set('search', params.search);
      if (params.language && params.language !== 'all') qs.set('language', params.language);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/materials${suffix}`);
    },

    getMaterialDetail(materialId) {
      return request(`/materials/${encodeURIComponent(materialId)}`);
    },

    uploadPdfMaterial({ file, title, language }) {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('title', title);
      formData.append('language', language);
      return request('/materials/upload', {
        method: 'POST',
        body: formData,
        timeoutMs: 60000
      });
    },

    uploadTextMaterial({ title, content, language }) {
      return request('/materials/text', {
        method: 'POST',
        body: JSON.stringify({ title, content, language }),
        timeoutMs: 45000
      });
    },

    deleteMaterial(materialId) {
      return request(`/materials/${encodeURIComponent(materialId)}`, {
        method: 'DELETE'
      });
    },

    // Dashboard
    getDashboard(language) {
      const qs = new URLSearchParams();
      const lang = language || getPreferredLanguage();
      if (lang) qs.set('language', lang);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/dashboard${suffix}`);
    },

    // Topics & Concept Mastery Map
    listTopics(params = {}) {
      const qs = new URLSearchParams();
      if (params.materialId) qs.set('material_id', params.materialId);
      if (params.search) qs.set('search', params.search);
      if (params.status && params.status !== 'all') qs.set('status', params.status);
      if (params.language) qs.set('language', params.language);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/topics${suffix}`);
    },

    getTopicDetail(topicId, language) {
      const qs = language ? `?language=${encodeURIComponent(language)}` : '';
      return request(`/topics/${encodeURIComponent(topicId)}${qs}`);
    },

    extractTopics({ materialId, language, force = false }) {
      return request('/topics/extract', {
        method: 'POST',
        body: JSON.stringify({
          material_id: materialId,
          language: language || getContentLanguage(),
          force: Boolean(force)
        }),
        timeoutMs: 180000
      });
    },

    analyzeTopicMap({ materialId, language, force = false }) {
      return request('/topics/analyze-map', {
        method: 'POST',
        body: JSON.stringify({
          material_id: materialId,
          language: language || getContentLanguage(),
          force: Boolean(force)
        }),
        timeoutMs: 90000
      });
    },

    // Practice / Quiz
    generateQuestion(payload) {
      return request('/practice/question', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 60000
      });
    },

    submitAnswer(payload) {
      return request('/practice/evaluate', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 60000
      });
    },

    getQuizSummary({ materialId, language } = {}) {
      const qs = new URLSearchParams();
      if (materialId) qs.set('material_id', materialId);
      const lang = language || getContentLanguage();
      if (lang) qs.set('language', lang);
      return request(`/practice/quiz/summary?${qs.toString()}`);
    },

    createQuizSet(payload) {
      return request('/practice/quiz/sets', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 90000
      });
    },

    getQuizSet(quizSetId, language) {
      const lang = language || getContentLanguage();
      const qs = lang ? `?language=${encodeURIComponent(lang)}` : '';
      return request(`/practice/quiz/sets/${encodeURIComponent(quizSetId)}${qs}`);
    },

    submitQuizSet(quizSetId, payload) {
      return request(`/practice/quiz/sets/${encodeURIComponent(quizSetId)}/submit`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    },

    getQuizResult(quizSetId, language) {
      const lang = language || getContentLanguage();
      const qs = lang ? `?language=${encodeURIComponent(lang)}` : '';
      return request(`/practice/quiz/sets/${encodeURIComponent(quizSetId)}/result${qs}`);
    },

    // Revision Planner
    listRevisions(params = {}) {
      const qs = new URLSearchParams();
      if (params.status && params.status !== 'all') qs.set('status', params.status);
      if (params.materialId && params.materialId !== 'all') qs.set('material_id', params.materialId);
      const lang = params.language || getPreferredLanguage();
      if (lang) qs.set('language', lang);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/revisions${suffix}`);
    },

    createRevision(payload, language) {
      const lang = language || getPreferredLanguage();
      const qs = lang ? `?language=${encodeURIComponent(lang)}` : '';
      return request(`/revisions${qs}`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    },

    completeRevision(revisionId, language) {
      const lang = language || getPreferredLanguage();
      const qs = lang ? `?language=${encodeURIComponent(lang)}` : '';
      return request(`/revisions/${encodeURIComponent(revisionId)}/complete${qs}`, {
        method: 'POST'
      });
    },

    rescheduleRevision(revisionId, recommendedDate, language) {
      const lang = language || getPreferredLanguage();
      const qs = lang ? `?language=${encodeURIComponent(lang)}` : '';
      return request(`/revisions/${encodeURIComponent(revisionId)}/reschedule${qs}`, {
        method: 'POST',
        body: JSON.stringify({ recommended_date: recommendedDate })
      });
    },

    deleteRevision(revisionId) {
      return request(`/revisions/${encodeURIComponent(revisionId)}`, {
        method: 'DELETE'
      });
    },

    // Ask from Notes
    askFromNotes(payload) {
      return request('/ask', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 60000
      });
    },

    // Learning History
    listHistory(params = {}) {
      const qs = new URLSearchParams();
      if (params.type && params.type !== 'all') qs.set('type', params.type);
      if (params.materialId && params.materialId !== 'all') qs.set('material_id', params.materialId);
      if (params.search) qs.set('search', params.search);
      const lang = params.language || getPreferredLanguage();
      if (lang) qs.set('language', lang);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/history${suffix}`);
    },

    pinHistoryItem(activityType, itemId) {
      return request(`/history/${encodeURIComponent(activityType)}/${encodeURIComponent(itemId)}/pin`, {
        method: 'POST'
      });
    },

    unpinHistoryItem(activityType, itemId) {
      return request(`/history/${encodeURIComponent(activityType)}/${encodeURIComponent(itemId)}/pin`, {
        method: 'DELETE'
      });
    },

    deleteHistoryItem(activityType, itemId) {
      return request(`/history/${encodeURIComponent(activityType)}/${encodeURIComponent(itemId)}`, {
        method: 'DELETE'
      });
    }
  };

  global.ConceptIQAPI = ConceptIQAPI;
})(window);
