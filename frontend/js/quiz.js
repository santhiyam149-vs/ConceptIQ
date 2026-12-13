/**
 * ConceptIQ — Practice Lab & Evaluation Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  const SESSION_STATE_KEY = 'conceptiq_practice_session';
  const DIFFICULTIES = ['adaptive', 'easy', 'medium', 'hard'];
  const QUESTION_TYPES = ['concept_explanation', 'application', 'comparison', 'scenario_based'];

  const DIFFICULTY_LABELS = {
    adaptive: 'Adaptive',
    easy: 'Easy',
    medium: 'Medium',
    hard: 'Hard',
    foundational: 'Easy',
    intermediate: 'Medium',
    advanced: 'Hard'
  };

  const QUESTION_TYPE_LABELS = {
    concept_explanation: 'Concept Explanation',
    application: 'Application',
    comparison: 'Comparison',
    scenario_based: 'Scenario-Based'
  };

  const setupForm = document.getElementById('practice-setup-form');
  const materialSelect = document.getElementById('practice-material-select');
  const topicSelect = document.getElementById('practice-topic-select');
  const difficultySelect = document.getElementById('practice-difficulty-select');
  const questionTypeSelect = document.getElementById('practice-type-select');
  const languageSelect = document.getElementById('practice-language-select');
  const getQuestionBtn = document.getElementById('get-question-btn');
  const contextStatusEl = document.getElementById('practice-context-status');

  const topbarConceptMapLink = document.getElementById('topbar-concept-map-link');
  const pageConceptMapLink = document.getElementById('practice-concept-map-link');

  const metaBadgesEl = document.getElementById('question-meta-badges');
  const questionAreaEl = document.getElementById('question-area');
  const answerForm = document.getElementById('practice-answer-form');
  const answerInput = document.getElementById('practice-answer-input');
  const answerError = document.getElementById('answer-error');
  const submitAnswerBtn = document.getElementById('submit-answer-btn');
  const nextQuestionBtn = document.getElementById('next-question-btn');
  const practiseAgainBtn = document.getElementById('practise-again-btn');
  const feedbackContainer = document.getElementById('practice-feedback-container');
  const sessionListEl = document.getElementById('session-questions-list');
  const sessionCountBadge = document.getElementById('session-count-badge');

  function readSessionState() {
    try {
      const raw = sessionStorage.getItem(SESSION_STATE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveSessionState() {
    try {
      sessionStorage.setItem(SESSION_STATE_KEY, JSON.stringify({
        materialId: materialSelect.value || '',
        topicId: topicSelect.value || '',
        difficulty: difficultySelect.value || 'adaptive',
        questionType: questionTypeSelect.value || 'concept_explanation',
        language: languageSelect.value || API.getPreferredLanguage()
      }));
    } catch (_) {
      // Ignore storage failures
    }
  }

  function formatDifficultyLabel(value) {
    const key = String(value || 'adaptive').trim().toLowerCase().replace(/[\s-]+/g, '_');
    const map = {
      adaptive: 'diff_adaptive',
      easy: 'diff_easy',
      foundational: 'diff_easy',
      medium: 'diff_medium',
      intermediate: 'diff_medium',
      hard: 'diff_hard',
      advanced: 'diff_hard'
    };
    return map[key] ? t(map[key]) : formatLabel(value, DIFFICULTY_LABELS, t('diff_adaptive'));
  }

  function formatQuestionTypeLabel(value) {
    const key = String(value || 'concept_explanation').trim().toLowerCase().replace(/[\s-]+/g, '_');
    const map = {
      concept_explanation: 'qtype_concept_explanation',
      application: 'qtype_application',
      comparison: 'qtype_comparison',
      scenario_based: 'qtype_scenario_based'
    };
    return map[key] ? t(map[key]) : formatLabel(value, QUESTION_TYPE_LABELS, t('qtype_concept_explanation'));
  }

  function formatLabel(value, labelMap, fallback) {
    if (!value) return fallback;
    const key = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (labelMap[key]) return labelMap[key];
    return String(value)
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function buildConceptMapUrl(materialId, topicId) {
    const query = new URLSearchParams();
    if (materialId) query.set('materialId', materialId);
    if (topicId) query.set('topicId', topicId);
    const qs = query.toString();
    return qs ? `topics.html?${qs}` : 'topics.html';
  }

  function syncConceptMapLinks(overrideMaterialId, overrideTopicId) {
    const matId = overrideMaterialId !== undefined ? overrideMaterialId : materialSelect.value;
    const topId = overrideTopicId !== undefined ? overrideTopicId : topicSelect.value;
    const url = buildConceptMapUrl(matId, topId);
    if (topbarConceptMapLink) topbarConceptMapLink.href = url;
    if (pageConceptMapLink) {
      pageConceptMapLink.href = url;
      pageConceptMapLink.textContent = topId ? t('prac_back_topic') : t('prac_back_map');
    }
  }

  const params = new URLSearchParams(window.location.search);
  const savedSession = readSessionState();

  const urlMaterialId = params.get('materialId');
  const urlTopicId = params.get('topicId');
  const urlDifficulty = (params.get('difficulty') || '').toLowerCase();
  const urlQuestionType = (params.get('type') || params.get('questionType') || '').toLowerCase();
  const urlLanguage = (params.get('lang') || '').toLowerCase();
  const shouldAutoStart = params.get('autostart') === '1';

  let preMaterialId = urlMaterialId || API.getSelectedMaterialId() || savedSession.materialId || '';
  let preTopicId = urlTopicId || API.getSelectedTopicId() || savedSession.topicId || '';

  if (urlLanguage === 'en' || urlLanguage === 'hi') {
    API.setPreferredLanguage(urlLanguage);
  }

  if (DIFFICULTIES.includes(urlDifficulty)) {
    difficultySelect.value = urlDifficulty;
  } else if (DIFFICULTIES.includes(savedSession.difficulty)) {
    difficultySelect.value = savedSession.difficulty;
  }

  if (QUESTION_TYPES.includes(urlQuestionType)) {
    questionTypeSelect.value = urlQuestionType;
  } else if (QUESTION_TYPES.includes(savedSession.questionType)) {
    questionTypeSelect.value = savedSession.questionType;
  }

  const sessionEntries = [];
  let activeSessionIndex = -1;

  function formatLanguageName(lang) {
    return lang === 'hi' ? t('lang_hi') : t('lang_en');
  }

  function syncSessionLanguageNotice(selectedLang) {
    if (activeSessionIndex < 0 || !sessionEntries[activeSessionIndex]) return;
    const entryLang = sessionEntries[activeSessionIndex].language || 'en';
    if (selectedLang !== entryLang) {
      contextStatusEl.innerHTML = selectedLang === 'hi'
        ? `<span class="text-xs muted">आगामी प्रश्नों और उत्तर मूल्यांकन की भाषा <strong>${escapeHtml(formatLanguageName(selectedLang))}</strong> चुनी गई है।</span>`
        : `<span class="text-xs muted">Upcoming questions &amp; feedback language set to <strong>${escapeHtml(formatLanguageName(selectedLang))}</strong>.</span>`;
    } else if (contextStatusEl.textContent) {
      contextStatusEl.innerHTML = '';
    }
  }

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: (lang) => {
      if (!authReady) return;
      languageSelect.value = lang;
      saveSessionState();
      syncConceptMapLinks();
      syncSessionLanguageNotice(lang);
      if (materialSelect && materialSelect.options.length > 0) {
        materialSelect.options[0].textContent = t('prac_select_mat');
      }
      if (topicSelect && topicSelect.options.length > 0) {
        topicSelect.options[0].textContent = t('label_all_topics');
      }
      if (materialSelect.value) {
        loadTopicsForMaterial(materialSelect.value);
      } else if (materialSelect.options.length <= 1 && contextStatusEl.textContent) {
        contextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_no_materials'))}</span>`;
      }
      if (activeSessionIndex >= 0) {
        selectSessionEntry(activeSessionIndex);
      } else {
        renderSessionList();
      }
    }
  });
  if (!authUser) return;
  authReady = true;

  syncConceptMapLinks(preMaterialId, preTopicId);

  function renderSessionList() {
    sessionCountBadge.textContent = `${sessionEntries.length} ${t('prac_in_session')}`;
    if (!sessionEntries.length) {
      sessionListEl.innerHTML = `<p class="text-sm muted">${escapeHtml(t('prac_session_empty'))}</p>`;
      return;
    }

    sessionListEl.innerHTML = `
      <div style="display:grid; gap:8px;">
        ${sessionEntries.map((entry, idx) => {
          const isCurrent = idx === activeSessionIndex;
          const hasScore = entry.feedback && typeof entry.feedback.score === 'number';
          return `
            <button type="button" class="card" data-session-idx="${idx}" style="text-align:left; padding:12px 14px; box-shadow:none; ${isCurrent ? 'border-color:var(--green); background:var(--green-light);' : 'background:var(--bg);'}">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <span style="font-weight:700; font-size:13.5px;">Q${idx + 1}. ${escapeHtml(entry.question.prompt || entry.question.question || '')}</span>
                ${hasScore
                  ? `<span class="badge ${entry.feedback.score >= 70 ? 'badge-green' : 'badge-orange'}">${Math.round(entry.feedback.score)}%</span>`
                  : `<span class="badge badge-neutral">${escapeHtml(t('prac_unanswered'))}</span>`}
              </div>
            </button>
          `;
        }).join('')}
      </div>
    `;

    sessionListEl.querySelectorAll('[data-session-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-session-idx'));
        selectSessionEntry(idx);
      });
    });
  }

  function renderFeedback(fb, questionObj) {
    if (!fb) {
      feedbackContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🎯</span>
          <h4>${escapeHtml(t('prac_awaiting_title'))}</h4>
          <p>${escapeHtml(t('prac_awaiting_sub'))}</p>
        </div>
      `;
      return;
    }

    const score = typeof fb.score === 'number' ? Math.round(fb.score) : null;
    const correctPoints = Array.isArray(fb.correct_points) ? fb.correct_points : [];
    const missingPoints = Array.isArray(fb.missing_points) ? fb.missing_points : [];
    const misconception = fb.misconception || fb.misconception_detected || '';
    const improvement = fb.improvement_feedback || fb.feedback || '';
    const supportingQuote = fb.supporting_quote || fb.source_quote || fb.quote || fb.evidence_quote || fb.source_excerpt || fb.source_reference || '';
    const pageNumber = fb.page_number !== undefined && fb.page_number !== null && fb.page_number !== ''
      ? fb.page_number
      : (fb.source_page !== undefined && fb.source_page !== null && fb.source_page !== '' ? fb.source_page : null);

    const activeLang = API.getPreferredLanguage();
    const matId = materialSelect.value || (questionObj && questionObj.material_id) || '';
    const topId = topicSelect.value || (questionObj && questionObj.topic_id) || '';
    const askSubject = (questionObj && (questionObj.topic_name || questionObj.prompt || questionObj.question)) || '';
    const askConceptQuery = encodeURIComponent(
      activeLang === 'hi'
        ? `मेरे नोट्स से इसे समझने में मदद करें: ${askSubject}`
        : `Help me understand: ${askSubject}`
    );

    feedbackContainer.innerHTML = `
      <div style="display:grid; gap:12px;">
        <!-- 1. Score -->
        <div class="card ${score !== null && score >= 70 ? 'card-green-tint' : 'card-orange-tint'}" style="padding:14px; box-shadow:none;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:${score !== null ? '8px' : '0'};">
            <span style="font-weight:700; font-size:14px;">${escapeHtml(t('prac_score'))}</span>
            <span class="badge ${score !== null && score >= 70 ? 'badge-green' : 'badge-orange'}">${score !== null ? `${score}%` : escapeHtml(t('prac_evaluated'))}</span>
          </div>
          ${score !== null ? `
            <div class="progress-track">
              <div class="progress-fill ${score < 70 ? 'progress-fill-orange' : ''}" style="width:${Math.max(0, Math.min(100, score))}%"></div>
            </div>
          ` : ''}
        </div>

        <!-- 2. Correct Points -->
        <div style="padding:12px 14px; border-radius:10px; background:#F3FAF6; border:1px solid #D5EBDD;">
          <div style="font-weight:700; font-size:13px; color:var(--green); margin-bottom:6px;">${escapeHtml(t('prac_correct_pts'))}</div>
          ${correctPoints.length ? `
            <ul style="margin:0; padding-left:18px; display:grid; gap:4px;" class="text-xs">
              ${correctPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          ` : `<p class="text-xs muted">${escapeHtml(t('prac_no_correct_pts'))}</p>`}
        </div>

        <!-- 3. Missing Points -->
        <div style="padding:12px 14px; border-radius:10px; background:#FFF8EE; border:1px solid #F7DFBE;">
          <div style="font-weight:700; font-size:13px; color:#B45309; margin-bottom:6px;">${escapeHtml(t('prac_missing_pts'))}</div>
          ${missingPoints.length ? `
            <ul style="margin:0; padding-left:18px; display:grid; gap:4px;" class="text-xs">
              ${missingPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          ` : `<p class="text-xs muted">${escapeHtml(t('prac_no_missing_pts'))}</p>`}
        </div>

        <!-- 4. Misconception Detected -->
        <div class="card ${misconception ? 'card-orange-tint' : ''}" style="padding:12px 14px; box-shadow:none; ${misconception ? '' : 'background:var(--bg);'}">
          <div style="font-weight:700; font-size:13px; color:${misconception ? '#9A3412' : 'var(--text)'}; margin-bottom:4px;">${escapeHtml(t('prac_misconception'))}</div>
          ${misconception
            ? `<p class="text-xs" style="color:#7C2D12;">${escapeHtml(misconception)}</p>`
            : `<p class="text-xs muted">${escapeHtml(t('prac_no_misconception'))}</p>`}
        </div>

        <!-- 5. Improvement Feedback -->
        <div style="padding:12px 14px; border-radius:10px; background:#FFFFFF; border:1px solid var(--border);">
          <div style="font-weight:700; font-size:13px; margin-bottom:4px;">${escapeHtml(t('prac_feedback'))}</div>
          ${improvement
            ? `<p class="text-xs muted">${escapeHtml(improvement)}</p>`
            : `<p class="text-xs muted">${escapeHtml(t('prac_no_feedback'))}</p>`}
        </div>

        <!-- 6. Supporting Source Quote -->
        <div style="padding:12px 14px; border-radius:10px; background:var(--bg); border:1px solid var(--border);">
          <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;">${escapeHtml(t('prac_quote'))}</div>
          ${supportingQuote
            ? `<blockquote class="citation-quote" style="margin:0; font-size:12.5px;">${escapeHtml(supportingQuote)}</blockquote>`
            : `<p class="text-xs muted">${escapeHtml(t('prac_no_quote'))}</p>`}
        </div>

        <!-- 7. Source Page Number -->
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:10px 14px; border-radius:10px; background:var(--bg); border:1px solid var(--border);">
          <span style="font-weight:700; font-size:12.5px;">${escapeHtml(t('prac_source_page'))}</span>
          <span class="badge badge-neutral">${pageNumber !== null ? `${escapeHtml(t('label_page'))} ${escapeHtml(pageNumber)}` : escapeHtml(t('label_not_specified'))}</span>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
          <a href="${buildConceptMapUrl(matId, topId)}" class="btn btn-secondary btn-sm">${escapeHtml(t('prac_view_map'))}</a>
          <a href="ask.html?materialId=${encodeURIComponent(matId)}&q=${askConceptQuery}" class="btn btn-secondary btn-sm">💬 ${escapeHtml(t('nav_ask'))}</a>
          <a href="revision.html" class="btn btn-orange-soft btn-sm">📅 ${escapeHtml(t('nav_revision'))}</a>
        </div>
      </div>
    `;
  }

  function selectSessionEntry(idx) {
    if (idx < 0 || idx >= sessionEntries.length) return;
    activeSessionIndex = idx;
    const entry = sessionEntries[idx];
    const q = entry.question;

    const qTypeLabel = formatQuestionTypeLabel(q.question_type || questionTypeSelect.value);
    const diffLabel = formatDifficultyLabel(q.difficulty || difficultySelect.value);
    const qLangLabel = formatLanguageName(entry.language || q.language || languageSelect.value);
    metaBadgesEl.innerHTML = `
      <span class="badge badge-green">${escapeHtml(diffLabel)}</span>
      <span class="badge badge-orange">${escapeHtml(qTypeLabel)}</span>
      <span class="badge badge-neutral">${escapeHtml(qLangLabel)}</span>
      ${q.topic_name ? `<span class="badge badge-neutral">${escapeHtml(q.topic_name)}</span>` : ''}
    `;

    questionAreaEl.innerHTML = `
      <h2 style="font-size:19px; line-height:1.4;">${escapeHtml(q.prompt || q.question || '')}</h2>
    `;

    answerInput.value = entry.userAnswer || '';
    answerError.classList.add('hidden');
    submitAnswerBtn.disabled = false;

    const hasFeedback = Boolean(entry.feedback);
    nextQuestionBtn.classList.toggle('hidden', !hasFeedback);
    practiseAgainBtn.classList.toggle('hidden', !hasFeedback);
    syncConceptMapLinks(materialSelect.value || q.material_id, topicSelect.value || q.topic_id);
    renderFeedback(entry.feedback, q);
    renderSessionList();
  }

  async function loadTopicsForMaterial(materialId) {
    topicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics'))}</option>`;
    if (!materialId) {
      syncConceptMapLinks('', '');
      return;
    }

    const res = await API.listTopics({ materialId, language: languageSelect.value });
    if (res.ok) {
      const topics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
      topicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics'))}</option>` +
        topics.map((tp) => `<option value="${escapeHtml(tp.id)}">${escapeHtml(tp.name)}</option>`).join('');
      if (preTopicId && topics.some((t) => String(t.id) === String(preTopicId))) {
        topicSelect.value = preTopicId;
        API.setSelectedTopicId(preTopicId);
      } else {
        preTopicId = '';
        API.setSelectedTopicId('');
      }
    } else {
      contextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_topics_unavailable'))}</span>`;
    }
    saveSessionState();
    syncConceptMapLinks(materialId, topicSelect.value);
  }

  async function requestNewQuestion() {
    const materialId = materialSelect.value;
    if (!materialId) {
      contextStatusEl.innerHTML = `<span class="form-error">${escapeHtml(t('prac_err_select_mat'))}</span>`;
      return;
    }
    const requestLang = languageSelect.value === 'hi' ? 'hi' : 'en';
    contextStatusEl.innerHTML = '';
    saveSessionState();

    getQuestionBtn.disabled = true;
    getQuestionBtn.textContent = '...';
    questionAreaEl.innerHTML = '<div class="skeleton" style="height:84px;"></div>';

    const res = await API.generateQuestion({
      material_id: materialId,
      topic_id: topicSelect.value || null,
      difficulty: difficultySelect.value,
      question_type: questionTypeSelect.value,
      language: requestLang
    });

    getQuestionBtn.disabled = false;
    getQuestionBtn.textContent = t('prac_get_q');

    if (!res.ok || !res.data) {
      const unavailableMsg = res.networkError
        ? t('prac_gen_unavail_msg')
        : (res.error || t('prac_gen_fail_msg'));
      questionAreaEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">✍️</span>
          <h4>${escapeHtml(res.networkError ? t('prac_gen_unavail_title') : t('prac_gen_fail_title'))}</h4>
          <p>${escapeHtml(unavailableMsg)}</p>
        </div>
      `;
      submitAnswerBtn.disabled = true;
      return;
    }

    sessionEntries.push({
      question: res.data,
      language: (res.data && res.data.language) || requestLang,
      userAnswer: '',
      feedback: null
    });
    selectSessionEntry(sessionEntries.length - 1);
  }

  async function loadMaterials() {
    const res = await API.listMaterials();
    if (!res.ok) {
      contextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_mats_unavailable'))}</span>`;
      return;
    }

    const materials = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    if (!materials.length) {
      contextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_no_materials'))}</span>`;
      syncConceptMapLinks('', '');
      return;
    }

    materialSelect.innerHTML = `<option value="">${escapeHtml(t('prac_select_mat'))}</option>` +
      materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');

    if (preMaterialId && materials.some((m) => String(m.id) === String(preMaterialId))) {
      materialSelect.value = preMaterialId;
      API.setSelectedMaterialId(preMaterialId);
      await loadTopicsForMaterial(preMaterialId);
      if (shouldAutoStart) {
        await requestNewQuestion();
      }
    } else {
      syncConceptMapLinks('', '');
    }
  }

  materialSelect.addEventListener('change', () => {
    preTopicId = '';
    API.setSelectedMaterialId(materialSelect.value);
    API.setSelectedTopicId('');
    saveSessionState();
    loadTopicsForMaterial(materialSelect.value);
  });

  topicSelect.addEventListener('change', () => {
    preTopicId = topicSelect.value;
    API.setSelectedTopicId(topicSelect.value);
    saveSessionState();
    syncConceptMapLinks(materialSelect.value, topicSelect.value);
  });

  difficultySelect.addEventListener('change', saveSessionState);
  questionTypeSelect.addEventListener('change', saveSessionState);

  languageSelect.addEventListener('change', () => {
    saveSessionState();
    if (materialSelect.value) {
      loadTopicsForMaterial(materialSelect.value);
    }
  });

  setupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    requestNewQuestion();
  });

  nextQuestionBtn.addEventListener('click', requestNewQuestion);

  practiseAgainBtn.addEventListener('click', () => {
    if (activeSessionIndex < 0) return;
    sessionEntries[activeSessionIndex].userAnswer = '';
    sessionEntries[activeSessionIndex].feedback = null;
    selectSessionEntry(activeSessionIndex);
    answerInput.focus();
  });

  answerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    answerError.classList.add('hidden');

    if (activeSessionIndex < 0 || !sessionEntries[activeSessionIndex]) {
      answerError.textContent = t('prac_err_get_q_first');
      answerError.classList.remove('hidden');
      return;
    }

    const answer = answerInput.value.trim();
    if (answer.length < 10) {
      answerError.textContent = t('prac_err_min_chars');
      answerError.classList.remove('hidden');
      return;
    }

    const entry = sessionEntries[activeSessionIndex];
    const evalLanguage = languageSelect.value === 'hi' ? 'hi' : 'en';
    submitAnswerBtn.disabled = true;
    submitAnswerBtn.textContent = t('prac_checking_btn');
    feedbackContainer.innerHTML = '<div class="skeleton" style="height:180px;"></div>';

    const res = await API.submitAnswer({
      question_id: entry.question.id,
      material_id: materialSelect.value || entry.question.material_id,
      topic_id: entry.question.topic_id || topicSelect.value || null,
      answer,
      language: evalLanguage
    });

    submitAnswerBtn.disabled = false;
    submitAnswerBtn.textContent = t('prac_submit_btn');

    if (!res.ok || !res.data) {
      const evalErrMsg = res.networkError
        ? t('err_service_unavailable')
        : (res.error || t('prac_toast_eval_err'));
      feedbackContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🎯</span>
          <h4>${escapeHtml(res.networkError ? t('err_service_unavailable') : t('prac_toast_eval_err'))}</h4>
          <p>${escapeHtml(evalErrMsg)}</p>
        </div>
      `;
      showToast(t('prac_toast_eval_err'), 'error');
      return;
    }

    try {
      localStorage.setItem('conceptiq_last_activity_at', String(Date.now()));
    } catch (_) {
      // Ignore storage failures
    }

    entry.userAnswer = answer;
    entry.feedback = res.data;
    selectSessionEntry(activeSessionIndex);
    showToast(t('prac_toast_eval'), 'success');
  });

  saveSessionState();
  loadMaterials();
});
