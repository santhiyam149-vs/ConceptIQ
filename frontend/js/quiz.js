/**
 * ConceptIQ — Practice Lab & Evaluation Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t: uiTranslate, escapeHtml, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;
  const getContentLang = () => (typeof API.getContentLanguage === 'function' ? API.getContentLanguage() : 'en');
  const setContentLang = (lang) => (typeof API.setContentLanguage === 'function' ? API.setContentLanguage(lang) : (lang === 'hi' ? 'hi' : 'en'));

  const QUIZ_EN_FALLBACKS = {
    quiz_results_title: 'Quiz Results',
    quiz_score_lbl: 'Score',
    quiz_accuracy_lbl: 'Accuracy',
    quiz_status_lbl: 'Status',
    quiz_target_achieved_badge: 'Mastery target achieved',
    quiz_needs_focus_badge: 'Below 70% target',
    quiz_msg_below_70: 'You can improve these topics with another practice set.',
    quiz_msg_below_70_all_used: 'Review these topics using Question–Answer mode or your notes.',
    quiz_msg_above_70: "Great work! You've reached the mastery target.",
    quiz_next_action_prompt: 'Ready for another round?',
    quiz_weak_topics_hdr: 'Topics to Improve',
    quiz_no_weak_topics: 'No weak topics found in this set.',
    quiz_start_next_btn: 'Start Next Set',
    quiz_stop_now_btn: 'Finish for Now',
    quiz_review_hdr: 'Question-by-Question Review',
    quiz_your_choice: 'Your answer:',
    quiz_correct_choice: 'Correct answer:',
    quiz_explanation_lbl: 'Explanation:',
    quiz_sets_used_lbl: 'Quiz Sets Used:',
    quiz_best_score_lbl: 'Best score:',
    quiz_max_sets_msg: 'All 5 quiz sets completed for this material.',
    quiz_generate_btn: 'Generate Quiz Set',
    quiz_generating_btn: 'Generating 10 MCQs...',
    quiz_generating_sub: 'Building 10 unique source-grounded multiple-choice questions from your notes...',
    quiz_resume_btn: 'Resume Active Set',
    quiz_ready_title: 'Ready to start your MCQ quiz',
    quiz_ready_sub: 'Select a study material above and click Generate Quiz Set for 10 unique questions (up to 5 sets per material).',
    quiz_question_word: 'Question',
    quiz_of_word: 'of',
    quiz_set_word: 'Set',
    quiz_answered_lbl: 'answered',
    quiz_prev_btn: '← Previous',
    quiz_next_btn: 'Next →',
    quiz_submit_btn: 'Submit Quiz',
    quiz_submitting_btn: 'Grading Quiz...',
    quiz_answer_all_err: 'Please select an answer for all 10 questions before submitting.',
    quiz_gen_fail_msg: 'Could not generate a quiz set right now. Please try again.',
    quiz_submit_fail_msg: 'Could not submit quiz right now. Please try again.',
    quiz_toast_done: 'Quiz graded successfully.',
    quiz_history_empty: 'No quiz sets attempted yet for this material.',
    quiz_view_review: 'View Review',
    quiz_loading_review: 'Loading...',
    quiz_loading_review_title: 'Loading saved quiz review...',
    quiz_load_review_err: 'Could not load this saved quiz review right now.',
    quiz_in_progress_badge: 'In Progress',
  };

  function t(key, fallbackOverride) {
    const fallback = fallbackOverride || QUIZ_EN_FALLBACKS[key];
    const resolved = typeof uiTranslate === 'function' ? uiTranslate(key, fallback) : '';
    if (!resolved || resolved === key || /^(quiz|prac)_[a-z0-9_]+$/i.test(resolved)) {
      if (fallback) return fallback;
      const humanized = String(key || '').replace(/^(quiz|prac)_/, '').replace(/_(lbl|btn|hdr|title|sub|word|msg|opt|badge)$/g, '').replace(/_/g, ' ').trim();
      return humanized ? humanized.charAt(0).toUpperCase() + humanized.slice(1) : '';
    }
    return resolved;
  }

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

  const modeSelectorEl = document.getElementById('practice-mode-selector');
  const qaWorkspaceEl = document.getElementById('practice-qa-workspace');
  const quizWorkspaceEl = document.getElementById('practice-quiz-workspace');
  const changeModeBtn = document.getElementById('change-practice-mode-btn');
  const modeCardEls = document.querySelectorAll('[data-select-mode]');

  const setupForm = document.getElementById('practice-setup-form');
  const materialSelect = document.getElementById('practice-material-select');
  const topicSelect = document.getElementById('practice-topic-select');
  const difficultySelect = document.getElementById('practice-difficulty-select');
  const questionTypeSelect = document.getElementById('practice-type-select');
  const languageSelect = document.getElementById('practice-language-select');
  const getQuestionBtn = document.getElementById('get-question-btn');
  const contextStatusEl = document.getElementById('practice-context-status');

  // Quiz Mode elements
  const quizSetupForm = document.getElementById('quiz-setup-form');
  const quizMaterialSelect = document.getElementById('quiz-material-select');
  const quizTopicSelect = document.getElementById('quiz-topic-select');
  const quizLanguageSelect = document.getElementById('quiz-language-select');
  const quizGenerateBtn = document.getElementById('quiz-generate-btn');
  const quizBudgetBadgesEl = document.getElementById('quiz-budget-badges');
  const quizFocusRowEl = document.getElementById('quiz-focus-row');
  const quizFocusWeakCheckbox = document.getElementById('quiz-focus-weak-checkbox');
  const quizContextStatusEl = document.getElementById('quiz-context-status');
  const quizStageCardEl = document.getElementById('quiz-stage-card');
  const quizHistoryListEl = document.getElementById('quiz-history-list');

  const QUIZ_DRAFT_PREFIX = 'conceptiq_quiz_draft_';
  const QA_DRAFT_PREFIX = 'conceptiq_practice_draft_';

  function saveQuizDraft(quizSetId, answersMap, currentIndex) {
    if (!quizSetId || !window.sessionStorage) return;
    try {
      const answersObj = {};
      if (answersMap && typeof answersMap.forEach === 'function') {
        answersMap.forEach((optIdx, qid) => {
          answersObj[String(qid)] = Number(optIdx);
        });
      }
      sessionStorage.setItem(`${QUIZ_DRAFT_PREFIX}${quizSetId}`, JSON.stringify({
        currentIndex: Number(currentIndex) || 0,
        answers: answersObj
      }));
    } catch (_) {
      // Ignore storage errors
    }
  }

  function loadQuizDraft(quizSetId) {
    const answers = new Map();
    let currentIndex = 0;
    if (!quizSetId || !window.sessionStorage) return { answers, currentIndex };
    try {
      const raw = sessionStorage.getItem(`${QUIZ_DRAFT_PREFIX}${quizSetId}`);
      if (!raw) return { answers, currentIndex };
      const parsed = JSON.parse(raw);
      if (parsed && parsed.answers && typeof parsed.answers === 'object') {
        Object.entries(parsed.answers).forEach(([qid, optIdx]) => {
          if (Number.isInteger(Number(optIdx))) {
            answers.set(String(qid), Number(optIdx));
          }
        });
      }
      if (parsed && Number.isInteger(Number(parsed.currentIndex))) {
        currentIndex = Math.max(0, Number(parsed.currentIndex));
      }
    } catch (_) {
      // Ignore parse errors
    }
    return { answers, currentIndex };
  }

  function clearQuizDraft(quizSetId) {
    if (!quizSetId || !window.sessionStorage) return;
    try {
      sessionStorage.removeItem(`${QUIZ_DRAFT_PREFIX}${quizSetId}`);
    } catch (_) {
      // Ignore storage errors
    }
  }

  function saveQaAnswerDraft(questionId, text) {
    if (!questionId || !window.sessionStorage) return;
    try {
      if (text) {
        sessionStorage.setItem(`${QA_DRAFT_PREFIX}${questionId}`, String(text));
      } else {
        sessionStorage.removeItem(`${QA_DRAFT_PREFIX}${questionId}`);
      }
    } catch (_) {
      // Ignore storage errors
    }
  }

  function loadQaAnswerDraft(questionId) {
    if (!questionId || !window.sessionStorage) return '';
    try {
      return sessionStorage.getItem(`${QA_DRAFT_PREFIX}${questionId}`) || '';
    } catch (_) {
      return '';
    }
  }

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
        language: languageSelect.value || getContentLang()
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
  const urlMode = (params.get('mode') || '').toLowerCase();
  const shouldAutoStart = params.get('autostart') === '1';

  let activeMode = 'select'; // 'select' | 'qa' | 'quiz'
  if (urlMode === 'quiz') {
    activeMode = 'quiz';
  } else if (urlMode === 'qa' || shouldAutoStart) {
    activeMode = 'qa';
  }

  let materialsCache = [];
  let quizSummary = null;
  let activeQuizSet = null; // Unsubmitted QuizSetResponse
  let activeQuizResult = null; // Completed QuizAttemptResultResponse
  let quizCurrentIndex = 0;
  let quizAnswersByQid = new Map();
  let isGeneratingQuiz = false;
  let isSubmittingQuiz = false;
  let loadingQuizSetId = null;
  let quizLoadError = '';
  let quizValidationErr = '';

  function setPracticeMode(nextMode) {
    activeMode = nextMode === 'qa' || nextMode === 'quiz' ? nextMode : 'select';
    if (modeSelectorEl) modeSelectorEl.classList.toggle('hidden', activeMode !== 'select');
    if (qaWorkspaceEl) qaWorkspaceEl.classList.toggle('hidden', activeMode !== 'qa');
    if (quizWorkspaceEl) quizWorkspaceEl.classList.toggle('hidden', activeMode !== 'quiz');
    if (changeModeBtn) changeModeBtn.classList.toggle('hidden', activeMode === 'select');

    if (activeMode === 'quiz') {
      const matId = quizMaterialSelect ? quizMaterialSelect.value : '';
      if (matId) {
        loadQuizTopicsForMaterial(matId);
        loadQuizSummary(matId);
      } else {
        renderQuizStage();
        renderQuizHistory();
      }
    }
  }

  let preMaterialId = urlMaterialId || API.getSelectedMaterialId() || savedSession.materialId || '';
  let preTopicId = urlTopicId || API.getSelectedTopicId() || savedSession.topicId || '';

  const initialContentLang = (urlLanguage === 'en' || urlLanguage === 'hi')
    ? setContentLang(urlLanguage)
    : getContentLang();
  if (languageSelect) languageSelect.value = initialContentLang;
  if (quizLanguageSelect) quizLanguageSelect.value = initialContentLang;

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
    const uiLang = API.getPreferredLanguage();
    if (selectedLang !== entryLang) {
      contextStatusEl.innerHTML = uiLang === 'hi'
        ? `<span class="text-xs muted">आगामी प्रश्नों और उत्तर मूल्यांकन की भाषा <strong>${escapeHtml(formatLanguageName(selectedLang))}</strong> चुनी गई है।</span>`
        : `<span class="text-xs muted">Upcoming questions &amp; feedback language set to <strong>${escapeHtml(formatLanguageName(selectedLang))}</strong>.</span>`;
    } else if (contextStatusEl.textContent) {
      contextStatusEl.innerHTML = '';
    }
  }

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      saveSessionState();
      syncConceptMapLinks();
      syncSessionLanguageNotice(languageSelect.value || getContentLang());
      if (materialSelect && materialSelect.options.length > 0) {
        materialSelect.options[0].textContent = t('prac_select_mat');
      }
      if (quizMaterialSelect && quizMaterialSelect.options.length > 0) {
        quizMaterialSelect.options[0].textContent = t('prac_select_mat');
      }
      if (topicSelect && topicSelect.options.length > 0) {
        topicSelect.options[0].textContent = t('label_all_topics');
      }
      if (quizTopicSelect && quizTopicSelect.options.length > 0) {
        quizTopicSelect.options[0].textContent = t('label_all_topics');
      }
      if (!authReady) return;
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
      if (quizMaterialSelect && quizMaterialSelect.value) {
        loadQuizTopicsForMaterial(quizMaterialSelect.value);
        loadQuizSummary(quizMaterialSelect.value);
      }
      if (activeQuizResult && activeQuizResult.quiz_set_id) {
        loadQuizResultView(activeQuizResult.quiz_set_id);
      } else {
        renderQuizStage();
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
          const isEntryCorrect = entry.feedback
            ? (entry.feedback.is_correct !== undefined ? Boolean(entry.feedback.is_correct) : entry.feedback.score >= 70)
            : false;
          return `
            <button type="button" class="card" data-session-idx="${idx}" style="text-align:left; padding:12px 14px; box-shadow:none; ${isCurrent ? 'border-color:var(--green); background:var(--green-light);' : 'background:var(--bg);'}">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <span style="font-weight:700; font-size:13.5px;">Q${idx + 1}. ${escapeHtml(entry.question.prompt || entry.question.question || '')}</span>
                ${hasScore
                  ? `<span class="badge ${isEntryCorrect ? 'badge-green' : 'badge-red'}">${Math.round(entry.feedback.score)}%</span>`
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
    const isEvalCorrect = fb.is_correct !== undefined ? Boolean(fb.is_correct) : (score !== null && score >= 70);
    const correctPoints = Array.isArray(fb.correct_points) ? fb.correct_points : [];
    const missingPoints = Array.isArray(fb.missing_points) ? fb.missing_points : [];
    const misconception = fb.misconception || fb.misconception_detected || '';
    const improvement = fb.improvement_feedback || fb.feedback || '';
    const supportingQuote = fb.supporting_quote || fb.source_quote || fb.quote || fb.evidence_quote || fb.source_excerpt || fb.source_reference || '';
    const pageNumber = fb.page_number !== undefined && fb.page_number !== null && fb.page_number !== ''
      ? fb.page_number
      : (fb.source_page !== undefined && fb.source_page !== null && fb.source_page !== '' ? fb.source_page : null);

    const activeLang = (fb && fb.language) || (questionObj && questionObj.language) || languageSelect.value || getContentLang();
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
        <div class="card ${isEvalCorrect ? 'card-green-tint' : 'card-red-tint'}" style="padding:14px; box-shadow:none;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:${score !== null ? '8px' : '0'};">
            <span style="font-weight:700; font-size:14px; color:${isEvalCorrect ? 'var(--green-dark)' : 'var(--red-dark)'};">${escapeHtml(t('prac_score'))}</span>
            <span class="badge ${isEvalCorrect ? 'badge-green' : 'badge-red'}">${score !== null ? `${score}%` : escapeHtml(t('prac_evaluated'))}</span>
          </div>
          ${score !== null ? `
            <div class="progress-track">
              <div class="progress-fill ${isEvalCorrect ? '' : 'progress-fill-red'}" style="width:${Math.max(0, Math.min(100, score))}%"></div>
            </div>
          ` : ''}
        </div>

        <!-- 2. Correct Points -->
        <div style="padding:12px 14px; border-radius:10px; background:var(--green-light); border:1px solid var(--green-border); color:var(--green-dark);">
          <div style="font-weight:700; font-size:13px; color:var(--green-dark); margin-bottom:6px;">${escapeHtml(t('prac_correct_pts'))}</div>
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
        <div class="card ${misconception ? 'card-red-tint' : ''}" style="padding:12px 14px; box-shadow:none; ${misconception ? '' : 'background:var(--bg);'}">
          <div style="font-weight:700; font-size:13px; color:${misconception ? 'var(--red-dark)' : 'var(--text)'}; margin-bottom:4px;">${escapeHtml(t('prac_misconception'))}</div>
          ${misconception
            ? `<p class="text-xs" style="color:var(--red-dark);">${escapeHtml(misconception)}</p>`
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

    const restoredDraft = (!entry.userAnswer && !entry.feedback && q && q.id) ? loadQaAnswerDraft(q.id) : '';
    if (restoredDraft) entry.userAnswer = restoredDraft;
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
    materialsCache = materials;
    if (!materials.length) {
      contextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_no_materials'))}</span>`;
      if (quizContextStatusEl) {
        quizContextStatusEl.innerHTML = `<span class="text-xs muted">${escapeHtml(t('prac_no_materials'))}</span>`;
      }
      syncConceptMapLinks('', '');
      renderQuizStage();
      renderQuizHistory();
      return;
    }

    const optsHtml = `<option value="">${escapeHtml(t('prac_select_mat'))}</option>` +
      materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');
    materialSelect.innerHTML = optsHtml;
    if (quizMaterialSelect) {
      quizMaterialSelect.innerHTML = optsHtml;
    }

    if (preMaterialId && materials.some((m) => String(m.id) === String(preMaterialId))) {
      materialSelect.value = preMaterialId;
      if (quizMaterialSelect) quizMaterialSelect.value = preMaterialId;
      API.setSelectedMaterialId(preMaterialId);
      await loadTopicsForMaterial(preMaterialId);
      if (quizMaterialSelect) {
        await loadQuizTopicsForMaterial(preMaterialId);
        if (activeMode === 'quiz') {
          await loadQuizSummary(preMaterialId);
        }
      }
      if (shouldAutoStart && activeMode === 'qa') {
        await requestNewQuestion();
      }
    } else {
      syncConceptMapLinks('', '');
      renderQuizStage();
      renderQuizHistory();
    }
  }

  // --------------------------------------------------------------------------
  // Quiz Mode Logic (10 MCQs per set, max 5 sets per material, 70% threshold)
  // --------------------------------------------------------------------------

  async function loadQuizTopicsForMaterial(materialId) {
    if (!quizTopicSelect) return;
    quizTopicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics'))}</option>`;
    if (!materialId) return;

    const lang = quizLanguageSelect ? quizLanguageSelect.value : getContentLang();
    const res = await API.listTopics({ materialId, language: lang });
    if (res.ok) {
      const topics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
      quizTopicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics'))}</option>` +
        topics.map((tp) => `<option value="${escapeHtml(tp.id)}">${escapeHtml(tp.name)}</option>`).join('');
      if (preTopicId && topics.some((tp) => String(tp.id) === String(preTopicId))) {
        quizTopicSelect.value = preTopicId;
      }
    }
  }

  function syncQuizBudgetUI() {
    if (!quizBudgetBadgesEl || !quizGenerateBtn) return;
    if (!quizSummary) {
      quizBudgetBadgesEl.innerHTML = '';
      if (quizFocusRowEl) quizFocusRowEl.classList.add('hidden');
      quizGenerateBtn.disabled = isGeneratingQuiz || !quizMaterialSelect?.value;
      quizGenerateBtn.textContent = isGeneratingQuiz ? t('quiz_generating_btn') : t('quiz_generate_btn');
      return;
    }

    const badges = [
      `<span class="badge badge-neutral">${escapeHtml(t('quiz_sets_used_lbl'))} ${quizSummary.sets_used} / ${quizSummary.max_sets}</span>`,
    ];
    if (typeof quizSummary.best_score_percentage === 'number') {
      const pct = Math.round(quizSummary.best_score_percentage);
      badges.push(
        `<span class="badge ${pct >= 70 ? 'badge-green' : 'badge-orange'}">${escapeHtml(t('quiz_best_score_lbl'))} ${pct}%</span>`
      );
    }
    quizBudgetBadgesEl.innerHTML = badges.join('');

    const hasWeakFocus = Array.isArray(quizSummary.recommended_focus_topics) && quizSummary.recommended_focus_topics.length > 0;
    if (quizFocusRowEl) {
      quizFocusRowEl.classList.toggle('hidden', !hasWeakFocus || !quizSummary.can_create_new_set);
    }

    const limitReached = !quizSummary.can_create_new_set;
    quizGenerateBtn.disabled = isGeneratingQuiz || limitReached || !quizMaterialSelect?.value;
    quizGenerateBtn.textContent = isGeneratingQuiz ? t('quiz_generating_btn') : t('quiz_generate_btn');

    if (quizContextStatusEl) {
      if (limitReached) {
        quizContextStatusEl.innerHTML = `<span class="text-xs" style="color:#9A3412; font-weight:600;">${escapeHtml(t('quiz_max_sets_msg'))}</span>`;
      } else {
        quizContextStatusEl.innerHTML = '';
      }
    }
  }

  async function loadQuizSummary(materialId) {
    if (!materialId) {
      quizSummary = null;
      syncQuizBudgetUI();
      renderQuizHistory();
      renderQuizStage();
      return;
    }
    const lang = quizLanguageSelect ? quizLanguageSelect.value : getContentLang();
    const res = await API.getQuizSummary({ materialId, language: lang });
    if (!res.ok || !res.data) {
      quizSummary = null;
      syncQuizBudgetUI();
      renderQuizHistory();
      return;
    }
    quizSummary = res.data;
    syncQuizBudgetUI();
    renderQuizHistory();
    renderQuizStage();
  }

  function renderQuizHistory() {
    if (!quizHistoryListEl) return;
    const sets = quizSummary && Array.isArray(quizSummary.sets) ? quizSummary.sets : [];
    if (!sets.length) {
      quizHistoryListEl.innerHTML = `<p class="text-sm muted">${escapeHtml(t('quiz_history_empty'))}</p>`;
      return;
    }

    quizHistoryListEl.innerHTML = `
      <div style="display:grid; gap:8px;">
        ${sets.map((item) => {
          const itemId = String(item.id || '');
          const isCompleted = item.status === 'completed';
          const scorePct = typeof item.score_percentage === 'number' ? Math.round(item.score_percentage) : null;
          const achieved = Boolean(item.achieved_mastery_target);
          const isViewingThis = Boolean(activeQuizResult && String(activeQuizResult.quiz_set_id) === itemId);
          const isLoadingThis = Boolean(loadingQuizSetId && String(loadingQuizSetId) === itemId);
          return `
            <div class="card" style="padding:12px 15px; box-shadow:none; ${isViewingThis ? 'background:var(--green-light); border-color:var(--green-border);' : 'background:var(--bg);'} display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <strong>${escapeHtml(t('quiz_set_word'))} ${item.set_number} / ${quizSummary.max_sets}</strong>
                ${item.topic_name ? `<span class="badge badge-neutral">${escapeHtml(item.topic_name)}</span>` : ''}
                ${isCompleted
                  ? `<span class="badge ${achieved ? 'badge-green' : 'badge-red'}">${item.correct_count}/${item.question_count} · ${scorePct}%</span>`
                  : `<span class="badge badge-neutral">${escapeHtml(t('quiz_in_progress_badge'))}</span>`}
              </div>
              <div>
                ${isCompleted
                  ? `<button type="button" class="btn btn-secondary btn-sm js-quiz-view-result" data-quiz-set-id="${escapeHtml(itemId)}" ${isLoadingThis ? 'disabled' : ''}>${isLoadingThis ? escapeHtml(t('quiz_loading_review')) : escapeHtml(t('quiz_view_review'))}</button>`
                  : `<button type="button" class="btn btn-primary btn-sm js-quiz-resume" data-quiz-set-id="${escapeHtml(itemId)}" ${isLoadingThis ? 'disabled' : ''}>${isLoadingThis ? escapeHtml(t('quiz_loading_review')) : escapeHtml(t('quiz_resume_btn'))}</button>`}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderQuizStage() {
    if (!quizStageCardEl) return;

    if (isGeneratingQuiz) {
      quizStageCardEl.innerHTML = `
        <div class="empty-state" style="min-height:240px; justify-content:center;">
          <span class="icon-box icon-box-orange">⏳</span>
          <h4>${escapeHtml(t('quiz_generating_btn'))}</h4>
          <p>${escapeHtml(t('quiz_generating_sub'))}</p>
        </div>
      `;
      return;
    }

    if (loadingQuizSetId) {
      quizStageCardEl.innerHTML = `
        <div class="empty-state" style="min-height:220px; justify-content:center;">
          <span class="icon-box icon-box-green">⏳</span>
          <h4>${escapeHtml(t('quiz_loading_review_title'))}</h4>
        </div>
      `;
      return;
    }

    if (quizLoadError) {
      quizStageCardEl.innerHTML = `
        <div class="empty-state" style="min-height:220px; justify-content:center;">
          <span class="icon-box" style="background:var(--red-light); color:var(--red-dark); border:1px solid var(--red-border);">⚠️</span>
          <h4 style="color:var(--red-dark);">${escapeHtml(t('quiz_load_review_err'))}</h4>
          <p>${escapeHtml(quizLoadError)}</p>
        </div>
      `;
      return;
    }

    if (activeQuizResult) {
      renderQuizResultView(activeQuizResult);
      return;
    }

    if (activeQuizSet && Array.isArray(activeQuizSet.questions) && activeQuizSet.questions.length > 0) {
      renderActiveQuizRunner();
      return;
    }

    quizStageCardEl.innerHTML = `
      <div class="empty-state" style="min-height:240px; justify-content:center;">
        <span class="icon-box icon-box-orange">🎯</span>
        <h4>${escapeHtml(t('quiz_ready_title'))}</h4>
        <p>${escapeHtml(t('quiz_ready_sub'))}</p>
      </div>
    `;
  }

  function renderActiveQuizRunner() {
    const qs = activeQuizSet;
    const questions = qs.questions;
    if (quizCurrentIndex < 0) quizCurrentIndex = 0;
    if (quizCurrentIndex >= questions.length) quizCurrentIndex = questions.length - 1;
    const currentQ = questions[quizCurrentIndex];
    const selectedOpt = quizAnswersByQid.has(currentQ.id) ? quizAnswersByQid.get(currentQ.id) : null;
    const answeredCount = questions.filter((q) => quizAnswersByQid.has(q.id)).length;
    const progressPct = Math.round(((quizCurrentIndex + 1) / questions.length) * 100);
    const optionLetters = ['A', 'B', 'C', 'D'];

    quizStageCardEl.innerHTML = `
      <div class="quiz-runner-header">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge badge-orange">${escapeHtml(t('quiz_set_word'))} ${qs.set_number} / ${qs.max_sets}</span>
          <span class="badge badge-green">${escapeHtml(t('quiz_question_word'))} ${quizCurrentIndex + 1} ${escapeHtml(t('quiz_of_word'))} ${questions.length}</span>
          ${currentQ.topic_name ? `<span class="badge badge-neutral">${escapeHtml(currentQ.topic_name)}</span>` : ''}
          ${currentQ.page_number !== null && currentQ.page_number !== undefined ? `<span class="badge badge-neutral">${escapeHtml(t('label_page'))} ${escapeHtml(currentQ.page_number)}</span>` : ''}
        </div>
        <span class="text-xs muted" style="font-weight:700;">${answeredCount} / ${questions.length} ${escapeHtml(t('quiz_answered_lbl'))}</span>
      </div>

      <div class="progress-track" style="height:8px;">
        <div class="progress-fill" style="width:${progressPct}%;"></div>
      </div>

      <div class="quiz-dots-row" role="navigation" aria-label="Quiz questions navigation">
        ${questions.map((q, idx) => {
          const isCur = idx === quizCurrentIndex;
          const isAns = quizAnswersByQid.has(q.id);
          return `<button type="button" class="quiz-dot-btn ${isCur ? 'is-current' : (isAns ? 'is-answered' : '')}" data-quiz-jump="${idx}">${idx + 1}</button>`;
        }).join('')}
      </div>

      <h3 style="font-size:18.5px; line-height:1.45; color:#173D35; margin:0 0 8px;">${escapeHtml(currentQ.question_text)}</h3>

      <div class="quiz-options-list" role="radiogroup" aria-label="Answer choices">
        ${currentQ.options.map((optText, optIdx) => {
          const isSel = selectedOpt === optIdx;
          return `
            <button type="button" class="quiz-option-btn ${isSel ? 'is-selected' : ''}" data-quiz-opt="${optIdx}" role="radio" aria-checked="${isSel ? 'true' : 'false'}">
              <span class="quiz-option-letter">${optionLetters[optIdx] || optIdx + 1}</span>
              <span>${escapeHtml(optText)}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${quizValidationErr ? `<p class="form-error" style="margin-bottom:12px;">${escapeHtml(quizValidationErr)}</p>` : ''}

      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding-top:6px; border-top:1px solid var(--border);">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="quiz-prev-btn" class="btn btn-secondary btn-sm" ${quizCurrentIndex === 0 ? 'disabled' : ''}>${escapeHtml(t('quiz_prev_btn'))}</button>
          <button type="button" id="quiz-next-btn" class="btn btn-secondary btn-sm" ${quizCurrentIndex === questions.length - 1 ? 'disabled' : ''}>${escapeHtml(t('quiz_next_btn'))}</button>
        </div>
        <button type="button" id="quiz-submit-btn" class="btn btn-primary" ${isSubmittingQuiz ? 'disabled' : ''}>
          ${isSubmittingQuiz ? escapeHtml(t('quiz_submitting_btn')) : escapeHtml(t('quiz_submit_btn'))}
        </button>
      </div>
    `;

    quizStageCardEl.querySelectorAll('[data-quiz-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        quizValidationErr = '';
        quizCurrentIndex = Number(btn.getAttribute('data-quiz-jump'));
        saveQuizDraft(qs.id, quizAnswersByQid, quizCurrentIndex);
        renderActiveQuizRunner();
      });
    });

    quizStageCardEl.querySelectorAll('[data-quiz-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        quizValidationErr = '';
        quizAnswersByQid.set(currentQ.id, Number(btn.getAttribute('data-quiz-opt')));
        saveQuizDraft(qs.id, quizAnswersByQid, quizCurrentIndex);
        renderActiveQuizRunner();
      });
    });

    const prevBtn = document.getElementById('quiz-prev-btn');
    const nextBtn = document.getElementById('quiz-next-btn');
    const submitQuizBtn = document.getElementById('quiz-submit-btn');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (quizCurrentIndex > 0) {
          quizCurrentIndex -= 1;
          saveQuizDraft(qs.id, quizAnswersByQid, quizCurrentIndex);
          renderActiveQuizRunner();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (quizCurrentIndex < questions.length - 1) {
          quizCurrentIndex += 1;
          saveQuizDraft(qs.id, quizAnswersByQid, quizCurrentIndex);
          renderActiveQuizRunner();
        }
      });
    }
    if (submitQuizBtn) {
      submitQuizBtn.addEventListener('click', submitActiveQuiz);
    }
  }

  function renderQuizResultView(result) {
    const pct = Math.round(result.score_percentage);
    const achieved = Boolean(result.achieved_mastery_target);
    const inProgressSet = quizSummary && Array.isArray(quizSummary.sets)
      ? quizSummary.sets.find((s) => s.status === 'in_progress' && String(s.id) !== String(result.quiz_set_id))
      : null;
    const canStartOrOpenNext = Boolean(inProgressSet) || result.sets_remaining > 0;
    const optionLetters = ['A', 'B', 'C', 'D'];
    const weakTopics = Array.isArray(result.weak_topics) ? result.weak_topics : [];
    const summaryMessage = achieved
      ? t('quiz_msg_above_70')
      : (canStartOrOpenNext ? t('quiz_msg_below_70') : t('quiz_msg_below_70_all_used'));

    quizStageCardEl.innerHTML = `
      <div style="display:grid; gap:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <h3 style="font-size:19px; color:#173D35; margin:0;">${escapeHtml(t('quiz_results_title'))}</h3>
          <span class="badge badge-neutral">${escapeHtml(t('quiz_set_word'))} ${result.set_number} / ${result.max_sets}</span>
        </div>

        <div class="card ${achieved ? 'card-green-tint' : 'card-orange-tint'}" style="padding:16px; box-shadow:none;">
          <div class="quiz-summary-stats">
            <div class="quiz-stat-box">
              <div class="quiz-stat-label">${escapeHtml(t('quiz_score_lbl'))}</div>
              <div class="quiz-stat-value">${result.correct_count}/${result.total_questions}</div>
            </div>
            <div class="quiz-stat-box">
              <div class="quiz-stat-label">${escapeHtml(t('quiz_accuracy_lbl'))}</div>
              <div class="quiz-stat-value">${pct}%</div>
            </div>
            <div class="quiz-stat-box">
              <div class="quiz-stat-label">${escapeHtml(t('quiz_status_lbl'))}</div>
              <div style="margin-top:2px;">
                <span class="badge ${achieved ? 'badge-green' : 'badge-orange'}">
                  ${achieved ? escapeHtml(t('quiz_target_achieved_badge')) : escapeHtml(t('quiz_needs_focus_badge'))}
                </span>
              </div>
            </div>
          </div>

          <div class="progress-track" style="margin-bottom:10px;">
            <div class="progress-fill ${achieved ? '' : 'progress-fill-orange'}" style="width:${Math.max(0, Math.min(100, pct))}%;"></div>
          </div>
          <p class="text-sm" style="margin:0; font-weight:600; color:${achieved ? 'var(--green-dark)' : '#9A3412'};">${escapeHtml(summaryMessage)}</p>
        </div>

        ${weakTopics.length ? `
          <div style="padding:13px 15px; border-radius:12px; border:1px solid var(--border); background:var(--bg);">
            <h4 style="font-size:13.5px; color:#173D35; margin:0 0 8px;">${escapeHtml(t('quiz_weak_topics_hdr'))}</h4>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              ${weakTopics.map((wt) => `
                <span class="badge badge-orange">${escapeHtml(wt.topic_name)} · ${Math.round(wt.accuracy_percentage)}%</span>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="quiz-next-box">
          <span style="font-weight:700; font-size:14px; color:#173D35;">${escapeHtml(t('quiz_next_action_prompt'))}</span>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            ${canStartOrOpenNext ? `<button type="button" id="quiz-start-next-btn" class="btn ${achieved ? 'btn-orange' : 'btn-primary'}">${escapeHtml(t('quiz_start_next_btn'))}</button>` : ''}
            <button type="button" id="quiz-stop-now-btn" class="btn btn-secondary">${escapeHtml(t('quiz_stop_now_btn'))}</button>
          </div>
        </div>

        <div>
          <h4 style="font-size:15px; color:#173D35; margin:0 0 12px;">${escapeHtml(t('quiz_review_hdr'))}</h4>
          <div style="display:grid; gap:12px;">
            ${result.questions.map((q, idx) => `
              <article class="quiz-review-item ${q.is_correct ? 'is-correct' : 'is-incorrect'}">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                  <span class="quiz-review-question" style="font-weight:700; font-size:13.5px;">Q${idx + 1}. ${escapeHtml(q.question_text)}</span>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    ${q.topic_name ? `<span class="badge badge-neutral">${escapeHtml(q.topic_name)}</span>` : ''}
                    ${q.page_number !== null && q.page_number !== undefined ? `<span class="badge badge-neutral">${escapeHtml(t('label_page'))} ${escapeHtml(q.page_number)}</span>` : ''}
                    <span class="badge ${q.is_correct ? 'badge-green' : 'badge-red'}">${q.is_correct ? '✓' : '✕'}</span>
                  </div>
                </div>
                <div class="quiz-choice-indicator ${q.is_correct ? 'is-correct' : 'is-incorrect'}">
                  <span aria-hidden="true">${q.is_correct ? '✓' : '✕'}</span>
                  <span><strong>${escapeHtml(t('quiz_your_choice'))}</strong> ${optionLetters[q.selected_option_index]}. ${escapeHtml(q.options[q.selected_option_index] || '')}</span>
                </div>
                ${!q.is_correct ? `
                  <div class="quiz-choice-indicator is-correct">
                    <span aria-hidden="true">✓</span>
                    <span><strong>${escapeHtml(t('quiz_correct_choice'))}</strong> ${optionLetters[q.correct_option_index]}. ${escapeHtml(q.options[q.correct_option_index] || '')}</span>
                  </div>
                ` : ''}
                <div class="text-xs muted">
                  <strong>${escapeHtml(t('quiz_explanation_lbl'))}</strong> ${escapeHtml(q.explanation)}
                </div>
              </article>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    const startNextBtn = document.getElementById('quiz-start-next-btn');
    if (startNextBtn) {
      startNextBtn.addEventListener('click', () => {
        if (inProgressSet) {
          resumeQuizSet(inProgressSet.id);
        } else {
          generateNewQuizSet({ focusWeakTopics: true });
        }
      });
    }
    const stopNowBtn = document.getElementById('quiz-stop-now-btn');
    if (stopNowBtn) {
      stopNowBtn.addEventListener('click', () => {
        activeQuizResult = null;
        activeQuizSet = null;
        setPracticeMode('select');
      });
    }
  }

  async function generateNewQuizSet(opts = {}) {
    const materialId = quizMaterialSelect ? quizMaterialSelect.value : '';
    if (!materialId) {
      if (quizContextStatusEl) {
        quizContextStatusEl.innerHTML = `<span class="form-error">${escapeHtml(t('prac_err_select_mat'))}</span>`;
      }
      return;
    }
    if (isGeneratingQuiz) return;

    const lang = quizLanguageSelect ? (quizLanguageSelect.value === 'hi' ? 'hi' : 'en') : getContentLang();
    const focusWeak = opts.focusWeakTopics !== undefined
      ? Boolean(opts.focusWeakTopics)
      : Boolean(quizFocusWeakCheckbox ? quizFocusWeakCheckbox.checked : true);

    isGeneratingQuiz = true;
    activeQuizResult = null;
    quizLoadError = '';
    quizValidationErr = '';
    syncQuizBudgetUI();
    renderQuizStage();

    const res = await API.createQuizSet({
      material_id: materialId,
      topic_id: (quizTopicSelect && quizTopicSelect.value) || null,
      language: lang,
      focus_weak_topics: focusWeak
    });

    isGeneratingQuiz = false;

    if (!res.ok || !res.data) {
      syncQuizBudgetUI();
      const errMsg = res.networkError ? t('err_service_unavailable') : (res.error || t('quiz_gen_fail_msg'));
      if (quizStageCardEl) {
        quizStageCardEl.innerHTML = `
          <div class="empty-state" style="min-height:220px; justify-content:center;">
            <span class="icon-box icon-box-orange">🎯</span>
            <h4>${escapeHtml(t('quiz_ready_title'))}</h4>
            <p>${escapeHtml(errMsg)}</p>
          </div>
        `;
      }
      showToast(errMsg, 'error');
      return;
    }

    activeQuizSet = res.data;
    quizCurrentIndex = 0;
    quizAnswersByQid = new Map();
    await loadQuizSummary(materialId);
    renderQuizStage();
  }

  async function resumeQuizSet(quizSetId) {
    if (!quizSetId || loadingQuizSetId) return;
    const cleanId = String(quizSetId).trim();
    if (!cleanId) return;
    loadingQuizSetId = cleanId;
    quizLoadError = '';
    renderQuizHistory();
    renderQuizStage();
    if (quizStageCardEl && typeof quizStageCardEl.scrollIntoView === 'function') {
      try { quizStageCardEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
    }

    const lang = quizLanguageSelect ? quizLanguageSelect.value : getContentLang();
    const res = await API.getQuizSet(cleanId, lang);
    loadingQuizSetId = null;
    if (!res.ok || !res.data) {
      quizLoadError = res.networkError ? t('err_service_unavailable') : (res.error || t('quiz_gen_fail_msg'));
      renderQuizHistory();
      renderQuizStage();
      showToast(quizLoadError, 'error');
      return;
    }
    activeQuizResult = null;
    activeQuizSet = res.data;
    const restoredQuizDraft = loadQuizDraft(activeQuizSet.id);
    quizAnswersByQid = restoredQuizDraft.answers;
    quizCurrentIndex = restoredQuizDraft.currentIndex;
    quizValidationErr = '';
    renderQuizHistory();
    renderQuizStage();
  }

  async function loadQuizResultView(quizSetId) {
    if (!quizSetId || loadingQuizSetId) return;
    const cleanId = String(quizSetId).trim();
    if (!cleanId) return;
    loadingQuizSetId = cleanId;
    quizLoadError = '';
    renderQuizHistory();
    renderQuizStage();
    if (quizStageCardEl && typeof quizStageCardEl.scrollIntoView === 'function') {
      try { quizStageCardEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
    }

    const lang = quizLanguageSelect ? quizLanguageSelect.value : getContentLang();
    const res = await API.getQuizResult(cleanId, lang);
    loadingQuizSetId = null;

    if (!res.ok || !res.data) {
      quizLoadError = res.networkError ? t('err_service_unavailable') : (res.error || t('quiz_load_review_err'));
      renderQuizHistory();
      renderQuizStage();
      showToast(quizLoadError, 'error');
      return;
    }
    activeQuizSet = null;
    activeQuizResult = res.data;
    renderQuizHistory();
    renderQuizStage();
  }

  async function submitActiveQuiz() {
    if (!activeQuizSet || isSubmittingQuiz) return;
    const questions = activeQuizSet.questions || [];
    if (quizAnswersByQid.size < questions.length) {
      quizValidationErr = t('quiz_answer_all_err');
      renderActiveQuizRunner();
      return;
    }

    const lang = quizLanguageSelect ? (quizLanguageSelect.value === 'hi' ? 'hi' : 'en') : getContentLang();
    isSubmittingQuiz = true;
    quizValidationErr = '';
    renderActiveQuizRunner();

    const res = await API.submitQuizSet(activeQuizSet.id, {
      answers: questions.map((q) => ({
        question_id: q.id,
        selected_option_index: quizAnswersByQid.get(q.id)
      })),
      language: lang
    });

    isSubmittingQuiz = false;

    if (!res.ok || !res.data) {
      quizValidationErr = res.networkError ? t('err_service_unavailable') : (res.error || t('quiz_submit_fail_msg'));
      renderActiveQuizRunner();
      showToast(quizValidationErr, 'error');
      return;
    }

    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
    clearQuizDraft(activeQuizSet.id);
    activeQuizSet = null;
    activeQuizResult = res.data;
    await loadQuizSummary(res.data.material_id);
    showToast(t('quiz_toast_done'), 'success');
  }

  materialSelect.addEventListener('change', () => {
    preTopicId = '';
    API.setSelectedMaterialId(materialSelect.value);
    API.setSelectedTopicId('');
    if (quizMaterialSelect && quizMaterialSelect.value !== materialSelect.value) {
      quizMaterialSelect.value = materialSelect.value;
      activeQuizSet = null;
      activeQuizResult = null;
      quizAnswersByQid = new Map();
    }
    saveSessionState();
    loadTopicsForMaterial(materialSelect.value);
  });

  topicSelect.addEventListener('change', () => {
    preTopicId = topicSelect.value;
    API.setSelectedTopicId(topicSelect.value);
    if (quizTopicSelect) quizTopicSelect.value = topicSelect.value;
    saveSessionState();
    syncConceptMapLinks(materialSelect.value, topicSelect.value);
  });

  difficultySelect.addEventListener('change', saveSessionState);
  questionTypeSelect.addEventListener('change', saveSessionState);

  languageSelect.addEventListener('change', () => {
    const chosen = setContentLang(languageSelect.value);
    if (quizLanguageSelect) quizLanguageSelect.value = chosen;
    saveSessionState();
    syncSessionLanguageNotice(chosen);
    if (materialSelect.value) {
      loadTopicsForMaterial(materialSelect.value);
    }
    if (quizMaterialSelect && quizMaterialSelect.value) {
      loadQuizTopicsForMaterial(quizMaterialSelect.value);
      loadQuizSummary(quizMaterialSelect.value);
    }
    if (activeQuizResult && activeQuizResult.quiz_set_id) {
      loadQuizResultView(activeQuizResult.quiz_set_id);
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

    const answerTokens = answer.match(/[\p{L}\p{N}_]+/gu) || [];
    const uniqueAnswerChars = new Set(answerTokens.join('').toLowerCase());
    if (answerTokens.length < 2 || uniqueAnswerChars.size < 3) {
      answerError.textContent = t('prac_err_meaningful');
      answerError.classList.remove('hidden');
      return;
    }

    const entry = sessionEntries[activeSessionIndex];
    const evalLanguage = languageSelect.value === 'hi' ? 'hi' : 'en';
    const resolvedTopicId = entry.question && Object.prototype.hasOwnProperty.call(entry.question, 'topic_id')
      ? (entry.question.topic_id || null)
      : (topicSelect.value || null);
    submitAnswerBtn.disabled = true;
    submitAnswerBtn.textContent = t('prac_checking_btn');
    feedbackContainer.innerHTML = '<div class="skeleton" style="height:180px;"></div>';

    const res = await API.submitAnswer({
      question_id: entry.question.id,
      material_id: entry.question.material_id || materialSelect.value,
      topic_id: resolvedTopicId,
      answer,
      language: evalLanguage
    });

    submitAnswerBtn.disabled = false;
    submitAnswerBtn.textContent = t('prac_submit_btn');

    if (!res.ok || !res.data) {
      const safeServerError = typeof res.error === 'string' && res.error.trim() ? res.error.trim() : '';
      const evalErrMsg = res.networkError
        ? (safeServerError || t('err_service_unavailable'))
        : (safeServerError || t('prac_toast_eval_err'));
      if (res.status === 422 && safeServerError) {
        answerError.textContent = safeServerError;
        answerError.classList.remove('hidden');
      }
      feedbackContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🎯</span>
          <h4>${escapeHtml(res.networkError ? t('err_service_unavailable') : t('prac_toast_eval_err'))}</h4>
          <p>${escapeHtml(evalErrMsg)}</p>
        </div>
      `;
      showToast(evalErrMsg, 'error');
      return;
    }

    try {
      localStorage.setItem('conceptiq_last_activity_at', String(Date.now()));
    } catch (_) {
      // Ignore storage failures
    }

    entry.userAnswer = answer;
    entry.feedback = res.data;
    saveQaAnswerDraft(entry.question.id, '');
    selectSessionEntry(activeSessionIndex);
    showToast(t('prac_toast_eval'), 'success');
  });

  if (answerInput) {
    answerInput.addEventListener('input', () => {
      if (activeSessionIndex >= 0 && sessionEntries[activeSessionIndex]) {
        const cur = sessionEntries[activeSessionIndex];
        cur.userAnswer = answerInput.value;
        if (cur.question && cur.question.id && !cur.feedback) {
          saveQaAnswerDraft(cur.question.id, answerInput.value);
        }
      }
    });
  }

  modeCardEls.forEach((card) => {
    card.addEventListener('click', (e) => {
      const mode = card.getAttribute('data-select-mode');
      setPracticeMode(mode);
    });
  });

  if (changeModeBtn) {
    changeModeBtn.addEventListener('click', () => setPracticeMode('select'));
  }

  if (quizMaterialSelect) {
    quizMaterialSelect.addEventListener('change', () => {
      const matId = quizMaterialSelect.value;
      preTopicId = '';
      activeQuizSet = null;
      activeQuizResult = null;
      loadingQuizSetId = null;
      quizLoadError = '';
      quizAnswersByQid = new Map();
      quizValidationErr = '';
      API.setSelectedMaterialId(matId);
      API.setSelectedTopicId('');
      if (materialSelect) materialSelect.value = matId;
      saveSessionState();
      loadQuizTopicsForMaterial(matId);
      loadQuizSummary(matId);
    });
  }

  if (quizTopicSelect) {
    quizTopicSelect.addEventListener('change', () => {
      preTopicId = quizTopicSelect.value;
      API.setSelectedTopicId(quizTopicSelect.value);
      if (topicSelect) topicSelect.value = quizTopicSelect.value;
      saveSessionState();
    });
  }

  if (quizLanguageSelect) {
    quizLanguageSelect.addEventListener('change', () => {
      const chosen = setContentLang(quizLanguageSelect.value);
      if (languageSelect) languageSelect.value = chosen;
      saveSessionState();
      syncSessionLanguageNotice(chosen);
      if (materialSelect && materialSelect.value) {
        loadTopicsForMaterial(materialSelect.value);
      }
      if (quizMaterialSelect && quizMaterialSelect.value) {
        loadQuizTopicsForMaterial(quizMaterialSelect.value);
        loadQuizSummary(quizMaterialSelect.value);
      }
      if (activeQuizResult && activeQuizResult.quiz_set_id) {
        loadQuizResultView(activeQuizResult.quiz_set_id);
      }
    });
  }

  if (quizSetupForm) {
    quizSetupForm.addEventListener('submit', (e) => {
      e.preventDefault();
      generateNewQuizSet();
    });
  }

  if (quizHistoryListEl) {
    quizHistoryListEl.addEventListener('click', (e) => {
      const target = e && e.target;
      if (!target || typeof target.closest !== 'function') return;
      const reviewBtn = target.closest('.js-quiz-view-result');
      if (reviewBtn) {
        const setId = reviewBtn.getAttribute('data-quiz-set-id');
        if (setId) loadQuizResultView(setId);
        return;
      }
      const resumeBtn = target.closest('.js-quiz-resume');
      if (resumeBtn) {
        const setId = resumeBtn.getAttribute('data-quiz-set-id');
        if (setId) resumeQuizSet(setId);
      }
    });
  }

  setPracticeMode(activeMode);
  saveSessionState();
  loadMaterials();
});
