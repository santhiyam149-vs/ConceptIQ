/**
 * ConceptIQ — Ask Your Notes (Multi-turn Source-Grounded Q&A with Conversation IDs)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { t, escapeHtml, showToast, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;
  const getContentLang = () => (typeof API.getContentLanguage === 'function' ? API.getContentLanguage() : 'en');
  const setContentLang = (lang) => (typeof API.setContentLanguage === 'function' ? API.setContentLanguage(lang) : (lang === 'hi' ? 'hi' : 'en'));

  const STARTER_PROMPTS = {
    en: [
      'Summarize the key concepts in this material',
      'Explain the main process step by step',
      'What are common misconceptions about this topic?',
      'Give a real-world example from the notes'
    ],
    hi: [
      'इस अध्ययन सामग्री के मुख्य बिंदुओं का सारांश दें',
      'मुख्य प्रक्रिया को चरण-दर-चरण समझाएं',
      'इस विषय से जुड़ी आम गलतफहमियाँ क्या हैं?',
      'नोट्स से एक व्यावहारिक उदाहरण समझाएं'
    ]
  };

  const ACTIVE_CONTEXT_KEY = 'conceptiq_ask_active_context';
  const THREAD_PREFIX = 'conceptiq_ask_thread_';
  const CONV_STORAGE_PREFIX = 'conceptiq_ask_conv_';

  const materialSelect = document.getElementById('ask-material-select');
  const topicSelect = document.getElementById('ask-topic-select');
  const languageSelect = document.getElementById('ask-language-select');
  const clearThreadBtn = document.getElementById('clear-thread-btn');
  const conversationBadge = document.getElementById('ask-conversation-badge');
  const contextNoteEl = document.getElementById('ask-context-note');
  const conversationEl = document.getElementById('ask-conversation-area');
  const starterPromptsEl = document.getElementById('ask-starter-prompts');
  const form = document.getElementById('ask-notes-form');
  const questionInput = document.getElementById('ask-question-input');
  const micBtn = document.getElementById('ask-mic-btn');
  const voiceStatusEl = document.getElementById('ask-voice-status');
  const materialError = document.getElementById('ask-material-error');
  const questionError = document.getElementById('ask-question-error');
  const submitBtn = document.getElementById('ask-submit-btn');

  const VOICE_UI = {
    en: {
      micAriaIdle: 'Speak your question',
      micAriaStop: 'Stop listening',
      micAriaUnsupported: 'Voice input unavailable in this browser',
      listening: (langLabel) => `Listening (${langLabel})… Speak clearly, or click stop when done.`,
      processing: 'Converting speech to text…',
      completed: 'Voice text added. You can review or edit it before clicking Ask.',
      stoppedEmpty: 'No speech detected. Please try speaking again.',
      errDenied: 'Microphone permission was denied. Please allow microphone access or type your question.',
      errNoSpeech: 'No speech was detected. Please try speaking again.',
      errNoMic: 'No microphone was found on your device.',
      errNetwork: 'Voice recognition encountered a network error. Please try again.',
      errUnsupported: 'Voice input is not supported in this browser. Try Chrome or Edge, or type your question.',
      errGeneric: 'Could not recognize speech right now. Please try again or type your question.'
    },
    hi: {
      micAriaIdle: 'बोलकर प्रश्न दर्ज करें',
      micAriaStop: 'सुनना बंद करें',
      micAriaUnsupported: 'इस ब्राउज़र में वॉइस इनपुट उपलब्ध नहीं है',
      listening: (langLabel) => `सुन रहा है (${langLabel})… स्पष्ट बोलें, या समाप्त होने पर स्टॉप दबाएं।`,
      processing: 'आवाज़ को टेक्स्ट में बदला जा रहा है…',
      completed: 'आपका बोला गया प्रश्न जुड़ गया है। पूछने से पहले आप इसे संपादित कर सकते हैं।',
      stoppedEmpty: 'कोई आवाज़ नहीं सुनाई दी। कृपया फिर से बोलें।',
      errDenied: 'माइक्रोफ़ोन की अनुमति अस्वीकार कर दी गई है। कृपया अनुमति दें या प्रश्न टाइप करें।',
      errNoSpeech: 'कोई आवाज़ नहीं मिली। कृपया फिर से बोलें।',
      errNoMic: 'आपके डिवाइस पर माइक्रोफ़ोन नहीं मिला।',
      errNetwork: 'वॉइस पहचान में नेटवर्क त्रुटि हुई। कृपया पुनः प्रयास करें।',
      errUnsupported: 'इस ब्राउज़र में वॉइस इनपुट समर्थित नहीं है। कृपया Chrome/Edge का उपयोग करें या प्रश्न टाइप करें।',
      errGeneric: 'अभी आवाज़ पहचानने में समस्या हुई। कृपया पुनः प्रयास करें या टाइप करें।'
    }
  };

  function getVoiceCopy() {
    const appLang = API.getPreferredLanguage() === 'hi' ? 'hi' : 'en';
    return VOICE_UI[appLang] || VOICE_UI.en;
  }

  function getSpeechLocale() {
    return languageSelect && languageSelect.value === 'hi' ? 'hi-IN' : 'en-IN';
  }

  function getContentLangDisplayName() {
    const isHiContent = languageSelect && languageSelect.value === 'hi';
    return isHiContent ? t('lang_hi') : t('lang_en');
  }

  let recognition = null;
  let voiceState = 'idle'; // 'idle' | 'listening' | 'processing' | 'unsupported' | 'error'
  let voiceStatusKey = '';
  let voiceStatusKind = '';
  let voiceBaseText = '';
  let voiceLatestTranscript = '';
  let userStoppedVoice = false;

  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  function renderVoiceUI() {
    if (!micBtn || !voiceStatusEl) return;
    const copy = getVoiceCopy();
    const micIcon = micBtn.querySelector('.ask-mic-icon');
    const stopIcon = micBtn.querySelector('.ask-stop-icon');

    const isListening = voiceState === 'listening';
    const isProcessing = voiceState === 'processing';
    const isUnsupported = !SpeechRecognitionCtor || voiceState === 'unsupported';

    micBtn.classList.toggle('is-listening', isListening);
    micBtn.classList.toggle('is-processing', isProcessing);
    micBtn.classList.toggle('is-unsupported', isUnsupported);
    micBtn.setAttribute('aria-pressed', String(isListening));

    const label = isUnsupported
      ? copy.micAriaUnsupported
      : (isListening ? copy.micAriaStop : copy.micAriaIdle);
    micBtn.setAttribute('aria-label', label);
    micBtn.setAttribute('title', label);

    if (micIcon) micIcon.classList.toggle('hidden', isListening);
    if (stopIcon) stopIcon.classList.toggle('hidden', !isListening);

    if (!voiceStatusKey) {
      voiceStatusEl.textContent = '';
      voiceStatusEl.className = 'ask-voice-status hidden';
      return;
    }

    const msg = voiceStatusKey === 'listening'
      ? copy.listening(getContentLangDisplayName())
      : (copy[voiceStatusKey] || '');
    voiceStatusEl.textContent = msg;
    voiceStatusEl.className = `ask-voice-status ${voiceStatusKind ? `is-${voiceStatusKind}` : ''}`.trim();
  }

  function combineVoiceText(baseText, spokenText) {
    const cleanSpoken = String(spokenText || '').trim();
    if (!cleanSpoken) return String(baseText || '');
    const cleanBase = String(baseText || '').replace(/\s+$/u, '');
    if (!cleanBase) return cleanSpoken;
    return `${cleanBase} ${cleanSpoken}`;
  }

  function teardownRecognitionHandlers(instance) {
    if (!instance) return;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
  }

  function cancelVoiceSession() {
    userStoppedVoice = true;
    voiceStatusKey = '';
    voiceStatusKind = '';
    voiceLatestTranscript = '';
    if (recognition) {
      teardownRecognitionHandlers(recognition);
      try {
        recognition.stop();
      } catch (_) {
        // Ignore stop errors
      }
      recognition = null;
    }
    voiceState = SpeechRecognitionCtor ? 'idle' : 'unsupported';
    renderVoiceUI();
  }

  const ASK_DRAFT_KEY = 'conceptiq_ask_draft';

  function syncAskDraft(value) {
    if (!window.sessionStorage) return;
    try {
      if (value) sessionStorage.setItem(ASK_DRAFT_KEY, String(value));
      else sessionStorage.removeItem(ASK_DRAFT_KEY);
    } catch (_) {
      // Ignore storage errors
    }
  }

  function stopVoiceRecognition() {
    if (!recognition || voiceState !== 'listening') return;
    userStoppedVoice = true;
    voiceState = 'processing';
    voiceStatusKey = 'processing';
    voiceStatusKind = 'processing';
    renderVoiceUI();
    try {
      recognition.stop();
    } catch (_) {
      voiceState = 'idle';
      if (voiceLatestTranscript.trim()) {
        questionInput.value = combineVoiceText(voiceBaseText, voiceLatestTranscript);
        voiceStatusKey = 'completed';
        voiceStatusKind = 'success';
      } else {
        voiceStatusKey = 'stoppedEmpty';
        voiceStatusKind = 'error';
      }
      syncAskDraft(questionInput.value);
      renderVoiceUI();
    }
  }

  function startVoiceRecognition() {
    if (!SpeechRecognitionCtor) {
      voiceState = 'unsupported';
      voiceStatusKey = 'errUnsupported';
      voiceStatusKind = 'error';
      renderVoiceUI();
      return;
    }

    if (voiceState === 'listening') {
      stopVoiceRecognition();
      return;
    }
    if (voiceState === 'processing') return;

    teardownRecognitionHandlers(recognition);
    try {
      recognition = new SpeechRecognitionCtor();
    } catch (_) {
      voiceState = 'error';
      voiceStatusKey = 'errUnsupported';
      voiceStatusKind = 'error';
      renderVoiceUI();
      return;
    }

    recognition.lang = getSpeechLocale();
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;

    voiceBaseText = questionInput.value || '';
    voiceLatestTranscript = '';
    userStoppedVoice = false;
    questionError.classList.add('hidden');

    voiceState = 'listening';
    voiceStatusKey = 'listening';
    voiceStatusKind = 'listening';
    renderVoiceUI();

    recognition.onresult = (event) => {
      if (!event || !event.results) return;
      const parts = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const resItem = event.results[i];
        const transcript = resItem && resItem[0] && resItem[0].transcript ? String(resItem[0].transcript).trim() : '';
        if (transcript) parts.push(transcript);
      }
      const joined = parts.join(' ').trim();
      if (joined) {
        voiceLatestTranscript = joined;
        questionInput.value = combineVoiceText(voiceBaseText, joined);
        syncAskDraft(questionInput.value);
        questionError.classList.add('hidden');
      }
    };

    recognition.onerror = (event) => {
      const code = String((event && event.error) || '').toLowerCase();
      if (code === 'aborted' && userStoppedVoice) return;

      teardownRecognitionHandlers(recognition);
      recognition = null;
      voiceState = 'error';
      if (voiceLatestTranscript.trim()) {
        questionInput.value = combineVoiceText(voiceBaseText, voiceLatestTranscript);
      } else {
        questionInput.value = voiceBaseText;
      }
      syncAskDraft(questionInput.value);

      if (code === 'not-allowed' || code === 'service-not-allowed') {
        voiceStatusKey = 'errDenied';
      } else if (code === 'no-speech') {
        voiceStatusKey = 'errNoSpeech';
      } else if (code === 'audio-capture') {
        voiceStatusKey = 'errNoMic';
      } else if (code === 'network') {
        voiceStatusKey = 'errNetwork';
      } else {
        voiceStatusKey = 'errGeneric';
      }
      voiceStatusKind = 'error';
      renderVoiceUI();
    };

    recognition.onend = () => {
      const hadError = voiceState === 'error';
      teardownRecognitionHandlers(recognition);
      recognition = null;
      if (hadError) return;

      voiceState = 'idle';
      if (voiceLatestTranscript.trim()) {
        questionInput.value = combineVoiceText(voiceBaseText, voiceLatestTranscript);
        voiceStatusKey = 'completed';
        voiceStatusKind = 'success';
        questionInput.focus();
      } else {
        questionInput.value = voiceBaseText;
        voiceStatusKey = 'stoppedEmpty';
        voiceStatusKind = 'error';
      }
      syncAskDraft(questionInput.value);
      renderVoiceUI();
    };

    try {
      recognition.start();
    } catch (_) {
      teardownRecognitionHandlers(recognition);
      recognition = null;
      voiceState = 'error';
      voiceStatusKey = 'errGeneric';
      voiceStatusKind = 'error';
      renderVoiceUI();
    }
  }

  if (micBtn) {
    if (!SpeechRecognitionCtor) {
      voiceState = 'unsupported';
    }
    renderVoiceUI();
    micBtn.addEventListener('click', startVoiceRecognition);
  }

  const practiceShortcut = document.getElementById('ask-practice-shortcut');
  const conceptMapLink = document.getElementById('ask-concept-map-link');
  const journeyLink = document.getElementById('ask-journey-link');

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function readActiveContext() {
    try {
      return safeParse(sessionStorage.getItem(ACTIVE_CONTEXT_KEY), {});
    } catch (_) {
      return {};
    }
  }

  function writeActiveContext(ctx) {
    try {
      sessionStorage.setItem(ACTIVE_CONTEXT_KEY, JSON.stringify(ctx));
    } catch (_) {
      // Ignore storage failures
    }
  }

  function getThreadStorageKey(materialId, conversationId) {
    if (conversationId) return `${CONV_STORAGE_PREFIX}${conversationId}`;
    return `${THREAD_PREFIX}${materialId || 'none'}`;
  }

  function loadStoredThread(materialId, conversationId) {
    if (!window.sessionStorage) return null;
    if (conversationId) {
      const byConv = safeParse(sessionStorage.getItem(getThreadStorageKey(materialId, conversationId)), null);
      return (byConv && Array.isArray(byConv.turns)) ? byConv : null;
    }
    if (materialId) {
      const byMat = safeParse(sessionStorage.getItem(getThreadStorageKey(materialId, '')), null);
      if (byMat && Array.isArray(byMat.turns)) return byMat;
    }
    return null;
  }

  function saveStoredThread(materialId, conversationId, payload) {
    if (!window.sessionStorage) return;
    try {
      const serialized = JSON.stringify(payload);
      if (conversationId) {
        sessionStorage.setItem(getThreadStorageKey(materialId, conversationId), serialized);
      }
      if (materialId) {
        sessionStorage.setItem(getThreadStorageKey(materialId, ''), serialized);
      }
    } catch (_) {
      // Ignore storage quota issues
    }
  }

  const params = new URLSearchParams(window.location.search);
  const urlMaterialId = params.get('materialId');
  const urlTopicId = params.get('topicId');
  const urlConversationId = params.get('conversationId') || params.get('conversation_id') || '';
  const urlHistoryId = params.get('historyId') || '';
  const urlLanguage = (params.get('lang') || '').toLowerCase();
  const initialQuery = params.get('q') || '';

  const savedContext = readActiveContext();
  let selectedMaterialId = urlMaterialId || API.getSelectedMaterialId() || savedContext.materialId || '';
  let selectedTopicId = urlTopicId || (
    (!urlMaterialId && API.getSelectedTopicId())
      ? API.getSelectedTopicId()
      : (savedContext.materialId === selectedMaterialId ? (savedContext.topicId || '') : '')
  );
  let activeConversationId = urlConversationId || (
    savedContext.materialId === selectedMaterialId ? (savedContext.conversationId || '') : ''
  );

  // Check if a stored thread for this material already carries a conversationId
  if (!activeConversationId && selectedMaterialId) {
    const existing = loadStoredThread(selectedMaterialId, '');
    if (existing && existing.conversationId) {
      activeConversationId = existing.conversationId;
    }
  }

  const initialContentLang = (urlLanguage === 'en' || urlLanguage === 'hi')
    ? setContentLang(urlLanguage)
    : getContentLang();
  if (languageSelect) languageSelect.value = initialContentLang;

  if (initialQuery) {
    questionInput.value = initialQuery;
  } else if (window.sessionStorage) {
    try {
      const savedDraft = sessionStorage.getItem(ASK_DRAFT_KEY);
      if (savedDraft) questionInput.value = savedDraft;
    } catch (_) {
      // Ignore storage errors
    }
  }

  let currentTurns = [];
  const cachedThread = loadStoredThread(selectedMaterialId, activeConversationId);
  if (cachedThread && (!selectedMaterialId || !cachedThread.materialId || String(cachedThread.materialId) === String(selectedMaterialId))) {
    currentTurns = cachedThread.turns || [];
    if (!selectedTopicId && cachedThread.topicId) {
      selectedTopicId = cachedThread.topicId;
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

  function syncNavigationAndUrl() {
    if (selectedMaterialId) {
      API.setSelectedMaterialId(selectedMaterialId);
    }
    API.setSelectedTopicId(selectedTopicId || '');

    writeActiveContext({
      materialId: selectedMaterialId || '',
      topicId: selectedTopicId || '',
      conversationId: activeConversationId || ''
    });

    if (practiceShortcut) {
      practiceShortcut.href = buildUrl('quiz.html', {
        materialId: selectedMaterialId,
        topicId: selectedTopicId,
        conversationId: activeConversationId
      });
    }
    if (conceptMapLink) {
      conceptMapLink.href = buildUrl('topics.html', {
        materialId: selectedMaterialId,
        topicId: selectedTopicId
      });
    }
    if (journeyLink) {
      journeyLink.href = buildUrl('history.html', {
        type: 'ask',
        materialId: selectedMaterialId,
        conversationId: activeConversationId
      });
    }

    try {
      const nextUrl = buildUrl('ask.html', {
        materialId: selectedMaterialId,
        topicId: selectedTopicId
      });
      window.history.replaceState({}, '', nextUrl);
    } catch (_) {
      // Ignore history API issues
    }

    // Never display internal conversation UUIDs in the student-facing UI; keep activeConversationId internally only.
    if (conversationBadge) {
      conversationBadge.textContent = '';
      conversationBadge.removeAttribute('title');
      conversationBadge.classList.add('hidden');
    }
  }

  function formatInlineMarkdown(text) {
    const escaped = escapeHtml(text || '');
    return escaped
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function isIllustrativeHeading(text) {
    const clean = String(text || '').toLowerCase();
    return clean.includes('illustrative example')
      || clean.includes('helpful analogy')
      || clean.includes('not from your notes')
      || clean.includes('not in your notes')
      || clean.includes('व्यावहारिक उदाहरण')
      || clean.includes('सहायक उपमा')
      || clean.includes('नोट्स से अलग');
  }

  function formatAnswerHtml(rawText) {
    const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
    const chunks = [];
    let listType = null; // 'ul' | 'ol'
    let listItems = [];
    let inIllustrativeBox = false;

    function flushList() {
      if (!listType || !listItems.length) return;
      const tag = listType;
      chunks.push(`<${tag} class="ask-answer-list">${listItems.join('')}</${tag}>`);
      listType = null;
      listItems = [];
    }

    function closeIllustrativeBox() {
      if (!inIllustrativeBox) return;
      flushList();
      chunks.push('</div>');
      inIllustrativeBox = false;
    }

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushList();
        continue;
      }

      const mdHeadingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      const boldHeadingMatch = !mdHeadingMatch && trimmed.match(/^\*\*([^*]{2,90})\*\*:?\s*$/);
      if (mdHeadingMatch || boldHeadingMatch) {
        flushList();
        const headingText = (mdHeadingMatch ? mdHeadingMatch[1] : boldHeadingMatch[1]).replace(/:$/, '').trim();
        closeIllustrativeBox();
        if (isIllustrativeHeading(headingText)) {
          chunks.push('<div class="ask-illustrative-box">');
          inIllustrativeBox = true;
        }
        chunks.push(`<h4 class="ask-answer-heading">${formatInlineMarkdown(headingText)}</h4>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
      if (olMatch) {
        if (listType && listType !== 'ol') flushList();
        listType = 'ol';
        listItems.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (listType && listType !== 'ul') flushList();
        listType = 'ul';
        listItems.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      flushList();
      if (!inIllustrativeBox && /^\*\*(?:illustrative example|helpful analogy|व्यावहारिक उदाहरण|सहायक उपमा)/i.test(trimmed)) {
        chunks.push('<div class="ask-illustrative-box">');
        inIllustrativeBox = true;
      }
      chunks.push(`<p class="ask-answer-para">${formatInlineMarkdown(trimmed)}</p>`);
    }

    flushList();
    closeIllustrativeBox();
    return `<div class="ask-answer-body text-sm">${chunks.join('') || `<p class="ask-answer-para">${formatInlineMarkdown(rawText || '')}</p>`}</div>`;
  }

  function renderStarterPrompts() {
    if (!starterPromptsEl) return;
    if (currentTurns.length > 0) {
      starterPromptsEl.innerHTML = '';
      starterPromptsEl.classList.add('hidden');
      return;
    }

    const lang = languageSelect.value === 'hi' ? 'hi' : 'en';
    const prompts = STARTER_PROMPTS[lang] || STARTER_PROMPTS.en;
    starterPromptsEl.classList.remove('hidden');
    starterPromptsEl.innerHTML = `
      <span class="text-xs muted" style="font-weight:600; margin-right:4px;">${escapeHtml(t('ask_try_asking'))}</span>
      ${prompts.map((p) => `
        <button type="button" class="btn btn-secondary btn-sm starter-prompt-chip" data-prompt="${escapeHtml(p)}" style="font-weight:500; max-width:100%; white-space:normal; text-align:left; line-height:1.35; height:auto;">${escapeHtml(p)}</button>
      `).join('')}
    `;

    starterPromptsEl.querySelectorAll('.starter-prompt-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        questionInput.value = chip.getAttribute('data-prompt') || '';
        syncAskDraft(questionInput.value);
        questionError.classList.add('hidden');
        questionInput.focus();
      });
    });
  }

  function renderThread() {
    clearThreadBtn.classList.toggle('hidden', currentTurns.length === 0 && !activeConversationId);
    syncNavigationAndUrl();
    renderStarterPrompts();

    if (!currentTurns.length) {
      if (activeConversationId) {
        conversationEl.classList.remove('hidden');
        conversationEl.innerHTML = `
          <div class="empty-state">
            <span class="icon-box icon-box-green">💬</span>
            <h4>${escapeHtml(t('ask_continue_title'))}</h4>
            <p>${escapeHtml(t('ask_continue_sub'))}</p>
          </div>
        `;
      } else {
        conversationEl.innerHTML = '';
        conversationEl.classList.add('hidden');
      }
      return;
    }

    conversationEl.classList.remove('hidden');

    conversationEl.innerHTML = currentTurns.map((turn, idx) => {
      const matParam = turn.materialId || selectedMaterialId || '';
      const topicParam = turn.topicId || selectedTopicId || '';
      const practiceHref = buildUrl('quiz.html', {
        materialId: matParam,
        topicId: topicParam,
        conversationId: activeConversationId,
        autostart: '1'
      });
      const topicMapHref = buildUrl('topics.html', {
        materialId: matParam,
        topicId: topicParam
      });

      // Distinct Network / Service / API Error State
      if (turn.networkError || turn.apiError) {
        const badgeKey = turn.apiError ? 'ask_err_api_badge' : 'err_service_unavailable';
        const fallbackErrKey = turn.apiError ? 'ask_err_request' : 'ask_err_service';
        return `
          <div class="chat-msg-user">${escapeHtml(turn.question)}</div>
          <div class="chat-msg-assistant" style="border-color:${turn.apiError ? '#FCA5A5' : '#CBD5E1'}; background:${turn.apiError ? '#FEF2F2' : '#F8FAFC'};">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <span class="badge ${turn.apiError ? 'badge-red' : 'badge-neutral'}">${escapeHtml(t(badgeKey))}</span>
            </div>
            <p class="text-sm ${turn.apiError ? '' : 'muted'}" style="${turn.apiError ? 'color:#991B1B;' : ''}">
              ${escapeHtml(turn.errorMessage || t(turn.errorKey || fallbackErrKey))}
            </p>
            <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-sm ask-retry-turn-btn" data-turn-idx="${idx}">${escapeHtml(t('ask_reuse_q'))}</button>
            </div>
          </div>
        `;
      }

      // Distinct Genuine Out-of-Material Response State
      if (turn.covered === false) {
        return `
          <div class="chat-msg-user">${escapeHtml(turn.question)}</div>
          <div class="chat-msg-assistant" style="border-color:var(--orange-border); background:var(--orange-light);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <span class="badge badge-orange">${escapeHtml(t('ask_not_covered_badge'))}</span>
              <span class="text-xs" style="color:#9A3412; font-weight:600;">${escapeHtml(t('ask_checked_notes'))}</span>
            </div>
            <p class="text-sm" style="color:#7C2D12;">
              ${escapeHtml(turn.message || '')}
            </p>
            <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
              <a href="upload.html" class="btn btn-secondary btn-sm">${escapeHtml(t('ask_check_lib'))}</a>
              ${topicParam ? `<button type="button" class="btn btn-secondary btn-sm ask-broaden-topic-btn">${escapeHtml(t('ask_broaden_btn'))}</button>` : ''}
            </div>
          </div>
        `;
      }

      // Source-Grounded Response State
      const citations = Array.isArray(turn.citations) ? turn.citations : [];
      return `
        <div class="chat-msg-user">${escapeHtml(turn.question)}</div>
        <div class="chat-msg-assistant">
          <div class="ask-turn-header">
            <div class="ask-turn-badges">
              <span class="badge badge-green">${escapeHtml(t('ask_grounded_badge'))}</span>${turn.topicName ? ` <span class="ask-turn-sep" aria-hidden="true">•</span> <span class="badge badge-neutral ask-topic-badge">${escapeHtml(turn.topicName)}</span>` : ''}
            </div>
            <span class="text-xs muted">${escapeHtml(turn.language === 'hi' ? t('lang_hi') : t('lang_en'))}</span>
          </div>

          ${formatAnswerHtml(turn.answer || '')}

          ${citations.length ? `
            <div style="margin-top:12px;">
              <div class="text-xs" style="font-weight:700; margin-bottom:6px;">${escapeHtml(t('ask_sources_hdr'))}</div>
              ${citations.map((cit) => {
                const quote = cit.quote || cit.supporting_quote || '';
                const sourceRef = cit.source_reference || cit.document_title || '';
                const pageNum = cit.page_number !== undefined && cit.page_number !== null && cit.page_number !== ''
                  ? cit.page_number
                  : (cit.page !== undefined && cit.page !== null && cit.page !== '' ? cit.page : null);
                return `
                  <blockquote class="citation-quote" style="margin-bottom:8px;">
                    ${sourceRef ? `<div class="text-xs muted" style="font-weight:600; margin-bottom:4px;">${escapeHtml(sourceRef)}</div>` : ''}
                    ${quote ? `<p class="text-xs" style="font-style:italic; margin-bottom:6px;">"${escapeHtml(quote)}"</p>` : ''}
                    ${pageNum !== null ? `<span class="badge badge-orange">${escapeHtml(t('label_page'))} ${escapeHtml(pageNum)}</span>` : ''}
                  </blockquote>
                `;
              }).join('')}
            </div>
          ` : ''}

          <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
            <a href="${practiceHref}" class="btn btn-soft btn-sm">${escapeHtml(t('ask_practise_related'))}</a>
            ${matParam ? `<a href="${topicMapHref}" class="btn btn-secondary btn-sm">${escapeHtml(t('prac_view_map'))}</a>` : ''}
          </div>
        </div>
      `;
    }).join('');

    conversationEl.querySelectorAll('.ask-retry-turn-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-turn-idx'));
        const item = currentTurns[idx];
        if (item && item.question) {
          questionInput.value = item.question;
          syncAskDraft(questionInput.value);
          questionInput.focus();
        }
      });
    });

    conversationEl.querySelectorAll('.ask-broaden-topic-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedTopicId = '';
        topicSelect.value = '';
        syncNavigationAndUrl();
        questionInput.focus();
        showToast(t('ask_toast_broaden'));
      });
    });

    conversationEl.scrollTop = conversationEl.scrollHeight;
  }

  async function loadTopicsForMaterial(materialId) {
    topicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics_in_mat'))}</option>`;
    if (!materialId) {
      selectedTopicId = '';
      syncNavigationAndUrl();
      return;
    }

    const res = await API.listTopics({ materialId, language: languageSelect.value });
    if (res.ok) {
      const topics = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
      topicSelect.innerHTML = `<option value="">${escapeHtml(t('label_all_topics_in_mat'))}</option>` +
        topics.map((tp) => `<option value="${escapeHtml(tp.id)}">${escapeHtml(tp.name)}</option>`).join('');

      if (selectedTopicId && topics.some((t) => String(t.id) === String(selectedTopicId))) {
        topicSelect.value = selectedTopicId;
      } else if (!topics.some((t) => String(t.id) === String(selectedTopicId))) {
        selectedTopicId = '';
      }
    } else if (!contextNoteEl.textContent) {
      contextNoteEl.textContent = t('prac_topics_unavailable');
    }
    syncNavigationAndUrl();
  }

  async function reopenConversationFromHistory(convId, histId) {
    if ((!convId && !histId) || currentTurns.length > 0) return;

    const res = await API.listHistory({
      type: 'ask',
      materialId: selectedMaterialId || 'all',
      language: languageSelect.value || getContentLang()
    });
    if (!res.ok || !res.data) return;

    const items = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    const match = items.find((item) =>
      (convId && (String(item.conversation_id) === String(convId) || String(item.thread_id) === String(convId) || String(item.id) === String(convId))) ||
      (histId && String(item.id) === String(histId))
    );
    if (!match) return;

    const messages = Array.isArray(match.messages) && match.messages.length
      ? match.messages
      : [{
          question: match.question,
          answer: match.answer || match.ai_answer || '',
          citations: match.citations || ((match.quote || match.supporting_quote || match.page_number)
            ? [{ quote: match.quote || match.supporting_quote, source_reference: match.source_reference, page_number: match.page_number }]
            : []),
          covered: match.covered !== false,
          message: match.message || '',
          language: match.language || languageSelect.value,
          topic_id: match.topic_id || ''
        }];

    if (!selectedMaterialId && match.material_id) {
      selectedMaterialId = String(match.material_id);
      materialSelect.value = selectedMaterialId;
    }
    if (!selectedTopicId && match.topic_id) {
      selectedTopicId = String(match.topic_id);
    }
    activeConversationId = match.conversation_id || match.thread_id || convId || activeConversationId;

    currentTurns = messages.map((m) => ({
      question: m.question || '',
      answer: m.answer || m.ai_answer || '',
      covered: m.covered !== false,
      message: m.message || '',
      citations: Array.isArray(m.citations) ? m.citations : [],
      language: m.language || match.language || languageSelect.value,
      materialId: match.material_id || selectedMaterialId,
      topicId: m.topic_id || match.topic_id || selectedTopicId,
      topicName: m.topic_name || match.topic_name || ''
    }));

    saveStoredThread(selectedMaterialId, activeConversationId, {
      conversationId: activeConversationId,
      materialId: selectedMaterialId,
      topicId: selectedTopicId,
      turns: currentTurns
    });
    contextNoteEl.textContent = t('ask_reopened');
    renderThread();
  }

  async function loadMaterials() {
    const res = await API.listMaterials();
    if (!res.ok) {
      contextNoteEl.textContent = t('prac_mats_unavailable');
      await reopenConversationFromHistory(activeConversationId, urlHistoryId);
      renderThread();
      return;
    }

    const materials = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    materialSelect.innerHTML = `<option value="">${escapeHtml(t('ask_select_mat'))}</option>` +
      materials.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`).join('');

    if (selectedMaterialId && materials.some((m) => String(m.id) === String(selectedMaterialId))) {
      materialSelect.value = selectedMaterialId;
      API.setSelectedMaterialId(selectedMaterialId);
      await loadTopicsForMaterial(selectedMaterialId);
    } else if (!materials.length) {
      contextNoteEl.textContent = t('ask_no_materials');
    }

    await reopenConversationFromHistory(activeConversationId, urlHistoryId);
    renderThread();
  }

  let authReady = false;
  const authUser = await initShell({
    onLanguageChange: () => {
      if (materialSelect && materialSelect.options.length > 0) {
        materialSelect.options[0].textContent = t('ask_select_mat');
      }
      if (topicSelect && topicSelect.options.length > 0) {
        topicSelect.options[0].textContent = t('label_all_topics_in_mat');
      }
      if (!authReady) return;
      if (materialSelect.options.length <= 1 && contextNoteEl.textContent) {
        contextNoteEl.textContent = t('ask_no_materials');
      } else if (selectedMaterialId) {
        loadTopicsForMaterial(selectedMaterialId);
      }
      renderThread();
      renderVoiceUI();
    }
  });
  if (!authUser) return;
  authReady = true;

  languageSelect.addEventListener('change', () => {
    setContentLang(languageSelect.value);
    if (voiceState === 'listening') {
      stopVoiceRecognition();
    } else {
      renderVoiceUI();
    }
    if (selectedMaterialId) {
      loadTopicsForMaterial(selectedMaterialId);
    }
    renderStarterPrompts();
  });

  materialSelect.addEventListener('change', () => {
    cancelVoiceSession();
    selectedMaterialId = materialSelect.value;
    selectedTopicId = '';
    materialError.classList.add('hidden');

    const stored = loadStoredThread(selectedMaterialId, '');
    if (stored && String(stored.materialId) === String(selectedMaterialId)) {
      activeConversationId = stored.conversationId || '';
      currentTurns = Array.isArray(stored.turns) ? stored.turns : [];
    } else {
      activeConversationId = '';
      currentTurns = [];
    }

    loadTopicsForMaterial(selectedMaterialId);
    renderThread();
  });

  topicSelect.addEventListener('change', () => {
    selectedTopicId = topicSelect.value;
    syncNavigationAndUrl();
  });

  if (questionInput) {
    questionInput.addEventListener('input', () => {
      syncAskDraft(questionInput.value);
    });
  }

  clearThreadBtn.addEventListener('click', () => {
    cancelVoiceSession();
    if (window.sessionStorage) {
      if (activeConversationId) {
        sessionStorage.removeItem(getThreadStorageKey(selectedMaterialId, activeConversationId));
      }
      if (selectedMaterialId) {
        sessionStorage.removeItem(getThreadStorageKey(selectedMaterialId, ''));
      }
    }
    activeConversationId = '';
    currentTurns = [];
    contextNoteEl.textContent = '';
    renderThread();
    showToast(t('ask_toast_new'));
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    cancelVoiceSession();
    materialError.classList.add('hidden');
    questionError.classList.add('hidden');

    const materialId = materialSelect.value;
    const topicId = topicSelect.value || '';
    const question = questionInput.value.trim();
    const language = languageSelect.value === 'hi' ? 'hi' : 'en';
    let valid = true;

    if (!materialId) {
      materialError.textContent = t('ask_err_select_mat');
      materialError.classList.remove('hidden');
      valid = false;
    }

    if (question.length < 4) {
      questionError.textContent = t('ask_err_min_q');
      questionError.classList.remove('hidden');
      valid = false;
    }

    if (!valid) return;

    const historyTurns = currentTurns
      .filter((tItem) => !tItem.networkError && !tItem.apiError)
      .map((tItem) => ({ question: tItem.question, answer: tItem.answer || '' }));

    submitBtn.disabled = true;
    submitBtn.textContent = t('ask_asking');

    const res = await API.askFromNotes({
      material_id: materialId,
      topic_id: topicId || null,
      conversation_id: activeConversationId || null,
      question,
      language,
      conversation_history: historyTurns
    });

    submitBtn.disabled = false;
    submitBtn.textContent = t('ask_submit');

    if (!res.ok || !res.data) {
      const isNetworkFailure = Boolean(res.networkError || !res.status);
      if (res.status === 404 && activeConversationId && String(res.error || '').toLowerCase().includes('conversation')) {
        activeConversationId = null;
      }
      currentTurns.push({
        question,
        language,
        materialId,
        topicId,
        networkError: isNetworkFailure,
        apiError: !isNetworkFailure,
        errorMessage: !isNetworkFailure ? (res.error || '') : '',
        errorKey: isNetworkFailure ? 'ask_err_service' : 'ask_err_request'
      });
      saveStoredThread(materialId, activeConversationId, {
        conversationId: activeConversationId,
        materialId,
        topicId,
        turns: currentTurns
      });
      renderThread();
      return;
    }

    const d = res.data;
    if (d.conversation_id || d.thread_id) {
      activeConversationId = String(d.conversation_id || d.thread_id);
    }

    const resolvedTopicId = d.topic_id || topicId || '';
    const resolvedTopicOption = topicSelect.options[topicSelect.selectedIndex];
    const resolvedTopicName = d.topic_name || (resolvedTopicId && resolvedTopicOption ? resolvedTopicOption.text : '');

    const rawCitations = Array.isArray(d.citations)
      ? d.citations
      : (d.quote || d.supporting_quote || d.source_reference || d.page_number
          ? [{
              quote: d.supporting_quote || d.quote || '',
              source_reference: d.source_reference || '',
              page_number: d.page_number ?? d.page ?? null
            }]
          : []);

    currentTurns.push({
      question,
      language,
      materialId,
      topicId: resolvedTopicId,
      topicName: resolvedTopicName,
      covered: d.covered !== false,
      message: d.message || '',
      answer: d.answer || '',
      citations: rawCitations
    });

    saveStoredThread(materialId, activeConversationId, {
      conversationId: activeConversationId,
      materialId,
      topicId: selectedTopicId,
      turns: currentTurns
    });

    try {
      localStorage.setItem('conceptiq_last_activity_at', String(Date.now()));
    } catch (_) {
      // Ignore storage failures
    }

    questionInput.value = '';
    syncAskDraft('');
    contextNoteEl.textContent = '';
    voiceStatusKey = '';
    voiceStatusKind = '';
    renderVoiceUI();
    renderThread();
  });

  renderThread();
  loadMaterials();
});
