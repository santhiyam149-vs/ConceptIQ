/**
 * ConceptIQ — Practice Lab & Evaluation Logic
 */

document.addEventListener('DOMContentLoaded', () => {
  const { escapeHtml, showToast, initShell } = window.ConceptIQUI;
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
      pageConceptMapLink.textContent = topId ? '← Back to Topic in Concept Map' : '← Back to Concept Map';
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
    return lang === 'hi' ? 'Hindi (हिन्दी)' : 'English';
  }

  function syncSessionLanguageNotice(selectedLang) {
    if (activeSessionIndex < 0 || !sessionEntries[activeSessionIndex]) return;
    const entryLang = sessionEntries[activeSessionIndex].language || 'en';
    if (selectedLang !== entryLang) {
      contextStatusEl.innerHTML = `<span class="text-xs muted">Learning content language set to <strong>${escapeHtml(formatLanguageName(selectedLang))}</strong> for upcoming questions. Active question remains in <strong>${escapeHtml(formatLanguageName(entryLang))}</strong>.</span>`;
    } else if (contextStatusEl.textContent.includes('Learning content language set to')) {
      contextStatusEl.innerHTML = '';
    }
  }

  initShell({
    onLanguageChange: (lang) => {
      languageSelect.value = lang;
      saveSessionState();
      syncSessionLanguageNotice(lang);
      if (materialSelect.value) {
        loadTopicsForMaterial(materialSelect.value);
      }
    }
  });

  syncConceptMapLinks(preMaterialId, preTopicId);

  function renderSessionList() {
    sessionCountBadge.textContent = `${sessionEntries.length} in session`;
    if (!sessionEntries.length) {
      sessionListEl.innerHTML = '<p class="text-sm muted">Questions you generate in this session stay listed here so you can review them anytime.</p>';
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
                  : '<span class="badge badge-neutral">Unanswered</span>'}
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
          <h4>Awaiting your answer</h4>
          <p>Submit an answer to inspect your score, correct points, missing points, misconception check, feedback, and source citation.</p>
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

    const matId = materialSelect.value || (questionObj && questionObj.material_id) || '';
    const topId = topicSelect.value || (questionObj && questionObj.topic_id) || '';
    const askConceptQuery = encodeURIComponent(`Help me understand: ${(questionObj && (questionObj.topic_name || questionObj.prompt || questionObj.question)) || ''}`);

    feedbackContainer.innerHTML = `
      <div style="display:grid; gap:12px;">
        <!-- 1. Score -->
        <div class="card ${score !== null && score >= 70 ? 'card-green-tint' : 'card-orange-tint'}" style="padding:14px; box-shadow:none;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:${score !== null ? '8px' : '0'};">
            <span style="font-weight:700; font-size:14px;">🎯 Score</span>
            <span class="badge ${score !== null && score >= 70 ? 'badge-green' : 'badge-orange'}">${score !== null ? `${score}%` : 'Evaluated'}</span>
          </div>
          ${score !== null ? `
            <div class="progress-track">
              <div class="progress-fill ${score < 70 ? 'progress-fill-orange' : ''}" style="width:${Math.max(0, Math.min(100, score))}%"></div>
            </div>
          ` : ''}
        </div>

        <!-- 2. Correct Points -->
        <div style="padding:12px 14px; border-radius:10px; background:#F3FAF6; border:1px solid #D5EBDD;">
          <div style="font-weight:700; font-size:13px; color:var(--green); margin-bottom:6px;">✅ Correct Points</div>
          ${correctPoints.length ? `
            <ul style="margin:0; padding-left:18px; display:grid; gap:4px;" class="text-xs">
              ${correctPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          ` : '<p class="text-xs muted">No correct points recorded for this answer.</p>'}
        </div>

        <!-- 3. Missing Points -->
        <div style="padding:12px 14px; border-radius:10px; background:#FFF8EE; border:1px solid #F7DFBE;">
          <div style="font-weight:700; font-size:13px; color:#B45309; margin-bottom:6px;">❗ Missing Points</div>
          ${missingPoints.length ? `
            <ul style="margin:0; padding-left:18px; display:grid; gap:4px;" class="text-xs">
              ${missingPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
            </ul>
          ` : '<p class="text-xs muted">No missing key points noted.</p>'}
        </div>

        <!-- 4. Misconception Detected -->
        <div class="card ${misconception ? 'card-orange-tint' : ''}" style="padding:12px 14px; box-shadow:none; ${misconception ? '' : 'background:var(--bg);'}">
          <div style="font-weight:700; font-size:13px; color:${misconception ? '#9A3412' : 'var(--text)'}; margin-bottom:4px;">🔍 Misconception Detected</div>
          ${misconception
            ? `<p class="text-xs" style="color:#7C2D12;">${escapeHtml(misconception)}</p>`
            : '<p class="text-xs muted">No specific misconception detected in this answer.</p>'}
        </div>

        <!-- 5. Improvement Feedback -->
        <div style="padding:12px 14px; border-radius:10px; background:#FFFFFF; border:1px solid var(--border);">
          <div style="font-weight:700; font-size:13px; margin-bottom:4px;">💡 Improvement Feedback</div>
          ${improvement
            ? `<p class="text-xs muted">${escapeHtml(improvement)}</p>`
            : '<p class="text-xs muted">No additional improvement note provided.</p>'}
        </div>

        <!-- 6. Supporting Source Quote -->
        <div style="padding:12px 14px; border-radius:10px; background:var(--bg); border:1px solid var(--border);">
          <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;">💬 Supporting Source Quote</div>
          ${supportingQuote
            ? `<blockquote class="citation-quote" style="margin:0; font-size:12.5px;">${escapeHtml(supportingQuote)}</blockquote>`
            : '<p class="text-xs muted">No supporting quote returned for this evaluation.</p>'}
        </div>

        <!-- 7. Source Page Number -->
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:10px 14px; border-radius:10px; background:var(--bg); border:1px solid var(--border);">
          <span style="font-weight:700; font-size:12.5px;">📖 Source Page Number</span>
          <span class="badge badge-neutral">${pageNumber !== null ? `Page ${escapeHtml(pageNumber)}` : 'Not specified'}</span>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:4px;">
          <a href="${buildConceptMapUrl(matId, topId)}" class="btn btn-secondary btn-sm">🧠 View in Concept Map</a>
          <a href="ask.html?materialId=${encodeURIComponent(matId)}&q=${askConceptQuery}" class="btn btn-secondary btn-sm">💬 Ask Your Notes</a>
          <a href="revision.html" class="btn btn-orange-soft btn-sm">📅 Revision Planner</a>
        </div>
      </div>
    `;
  }

  function selectSessionEntry(idx) {
    if (idx < 0 || idx >= sessionEntries.length) return;
    activeSessionIndex = idx;
    const entry = sessionEntries[idx];
    const q = entry.question;

    const qTypeLabel = formatLabel(q.question_type || questionTypeSelect.value, QUESTION_TYPE_LABELS, 'Concept Explanation');
    const diffLabel = formatLabel(q.difficulty || difficultySelect.value, DIFFICULTY_LABELS, 'Adaptive');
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
    topicSelect.innerHTML = '<option value="">All topics</option>';
    if (!materialId) {
      syncConceptMapLinks('', '');
      return;
    }

    const res = await API.listTopics({ materialId, language: languageSelect.value });
    if (res.ok) {
      const topics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
      topicSelect.innerHTML = '<option value="">All topics</option>' +
        topics.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
      if (preTopicId && topics.some((t) => String(t.id) === String(preTopicId))) {
        topicSelect.value = preTopicId;
        API.setSelectedTopicId(preTopicId);
      } else {
        preTopicId = '';
        API.setSelectedTopicId('');
      }
    } else {
      contextStatusEl.innerHTML = '<span class="text-xs muted">Topics could not be loaded right now.</span>';
    }
    saveSessionState();
    syncConceptMapLinks(materialId, topicSelect.value);
  }

  async function requestNewQuestion() {
    const materialId = materialSelect.value;
    if (!materialId) {
      contextStatusEl.innerHTML = '<span class="form-error">Please select a study material first.</span>';
      return;
    }
    const requestLang = languageSelect.value === 'hi' ? 'hi' : 'en';
    contextStatusEl.innerHTML = '';
    saveSessionState();

    getQuestionBtn.disabled = true;
    getQuestionBtn.textContent = 'Loading...';
    questionAreaEl.innerHTML = '<div class="skeleton" style="height:84px;"></div>';

    const res = await API.generateQuestion({
      material_id: materialId,
      topic_id: topicSelect.value || null,
      difficulty: difficultySelect.value,
      question_type: questionTypeSelect.value,
      language: requestLang
    });

    getQuestionBtn.disabled = false;
    getQuestionBtn.textContent = 'Get Question';

    if (!res.ok || !res.data) {
      const unavailableMsg = res.networkError
        ? 'Unable to reach the question generator right now. Please check back in a moment.'
        : (res.error || 'Could not generate a practice question for this selection.');
      questionAreaEl.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">✍️</span>
          <h4>${res.networkError ? 'Practice service unavailable right now' : 'Could not generate a question'}</h4>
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
      contextStatusEl.innerHTML = '<span class="text-xs muted">Study materials are currently unavailable.</span>';
      return;
    }

    const materials = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    if (!materials.length) {
      contextStatusEl.innerHTML = '<span class="text-xs muted">No study materials found yet. Add one in My Library to begin practising.</span>';
      syncConceptMapLinks('', '');
      return;
    }

    materialSelect.innerHTML = '<option value="">Select material</option>' +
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
      answerError.textContent = 'Get a question first before submitting an answer.';
      answerError.classList.remove('hidden');
      return;
    }

    const answer = answerInput.value.trim();
    if (answer.length < 10) {
      answerError.textContent = 'Write at least 10 characters explaining your understanding.';
      answerError.classList.remove('hidden');
      return;
    }

    const entry = sessionEntries[activeSessionIndex];
    const evalLanguage = entry.language || (entry.question && entry.question.language) || languageSelect.value;
    submitAnswerBtn.disabled = true;
    submitAnswerBtn.textContent = 'Checking...';
    feedbackContainer.innerHTML = '<div class="skeleton" style="height:180px;"></div>';

    const res = await API.submitAnswer({
      question_id: entry.question.id,
      material_id: materialSelect.value || entry.question.material_id,
      topic_id: entry.question.topic_id || topicSelect.value || null,
      answer,
      language: evalLanguage
    });

    submitAnswerBtn.disabled = false;
    submitAnswerBtn.textContent = 'Submit Answer';

    if (!res.ok || !res.data) {
      const evalErrMsg = res.networkError
        ? 'Unable to reach the evaluation service right now. Your answer is still preserved on the left.'
        : (res.error || 'Could not evaluate this answer right now. Your answer is still preserved.');
      feedbackContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🎯</span>
          <h4>${res.networkError ? 'Evaluation service unavailable right now' : 'Could not check answer'}</h4>
          <p>${escapeHtml(evalErrMsg)}</p>
        </div>
      `;
      showToast('Unable to check answer right now.', 'error');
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
    showToast('Answer evaluated.', 'success');
  });

  saveSessionState();
  loadMaterials();
});
