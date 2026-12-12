/**
 * ConceptIQ — Study Materials Page Logic
 */

document.addEventListener('DOMContentLoaded', () => {
  const { escapeHtml, formatDate, showToast, confirmDialog, initShell } = window.ConceptIQUI;
  const API = window.ConceptIQAPI;

  initShell();

  const form = document.getElementById('material-upload-form');
  const titleInput = document.getElementById('material-title');
  const langSelect = document.getElementById('material-language');
  const modePdfTab = document.getElementById('mode-pdf-tab');
  const modeTextTab = document.getElementById('mode-text-tab');
  const modePdfPill = document.getElementById('mode-pdf-pill');
  const modeTextPill = document.getElementById('mode-text-pill');
  const choosePdfBtn = document.getElementById('choose-pdf-btn');
  const pdfPanel = document.getElementById('pdf-input-panel');
  const textPanel = document.getElementById('text-input-panel');
  const dropzone = document.getElementById('pdf-dropzone');
  const fileInput = document.getElementById('pdf-file-input');
  const selectedFilePill = document.getElementById('selected-file-pill');
  const selectedFileName = document.getElementById('selected-file-name');
  const clearPdfBtn = document.getElementById('clear-pdf-btn');
  const notesTextarea = document.getElementById('material-notes-text');
  const charCountEl = document.getElementById('notes-char-count');
  const submitBtn = document.getElementById('upload-submit-btn');
  const progressBox = document.getElementById('upload-progress-box');
  const progressLabel = document.getElementById('upload-progress-label');
  const progressPct = document.getElementById('upload-progress-pct');
  const progressBar = document.getElementById('upload-progress-bar');
  const feedbackBanner = document.getElementById('upload-feedback-banner');

  const titleError = document.getElementById('title-error');
  const pdfError = document.getElementById('pdf-error');
  const textError = document.getElementById('text-error');

  const searchInput = document.getElementById('materials-search');
  const typeFilterBtns = document.querySelectorAll('[data-type-filter]');
  const langFilter = document.getElementById('materials-lang-filter');
  const countBadge = document.getElementById('materials-count-badge');
  const listContainer = document.getElementById('materials-list-container');

  const drawer = document.getElementById('material-drawer');
  const drawerTitle = document.getElementById('drawer-material-title');
  const drawerBody = document.getElementById('drawer-material-body');
  const closeDrawerBtn = document.getElementById('close-material-drawer');

  let currentMode = 'pdf';
  let activeTypeFilter = 'all';
  let selectedFile = null;
  let allMaterials = [];
  let backendAvailable = false;

  function setMode(mode) {
    currentMode = mode === 'text' ? 'text' : 'pdf';
    const isPdf = currentMode === 'pdf';

    modePdfTab.classList.toggle('is-selected', isPdf);
    modePdfTab.setAttribute('aria-selected', String(isPdf));
    modePdfPill.textContent = isPdf ? 'Selected' : 'Choose';

    modeTextTab.classList.toggle('is-selected', !isPdf);
    modeTextTab.setAttribute('aria-selected', String(!isPdf));
    modeTextPill.textContent = !isPdf ? 'Selected' : 'Choose';

    pdfPanel.classList.toggle('hidden', !isPdf);
    textPanel.classList.toggle('hidden', isPdf);

    submitBtn.classList.toggle('btn-primary', isPdf);
    submitBtn.classList.toggle('btn-orange', !isPdf);
    clearErrors();
  }

  function clearErrors() {
    [titleError, pdfError, textError].forEach((el) => {
      el.textContent = '';
      el.classList.add('hidden');
    });
    feedbackBanner.innerHTML = '';
  }

  function setSelectedFile(file) {
    clearErrors();
    if (!file) {
      selectedFile = null;
      selectedFilePill.classList.add('hidden');
      selectedFileName.textContent = '';
      fileInput.value = '';
      return;
    }

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      pdfError.textContent = 'Please choose a valid PDF (.pdf) file.';
      pdfError.classList.remove('hidden');
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      pdfError.textContent = 'PDF file must be 25 MB or smaller.';
      pdfError.classList.remove('hidden');
      return;
    }

    selectedFile = file;
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    selectedFileName.textContent = `${file.name} (${sizeKb} KB)`;
    selectedFilePill.classList.remove('hidden');

    if (!titleInput.value.trim()) {
      titleInput.value = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
    }
  }

  modePdfTab.addEventListener('click', () => setMode('pdf'));
  modeTextTab.addEventListener('click', () => {
    setMode('text');
    notesTextarea.focus();
  });

  choosePdfBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  dropzone.addEventListener('click', (e) => {
    if (e.target === clearPdfBtn || clearPdfBtn.contains(e.target) || e.target === choosePdfBtn) return;
    fileInput.click();
  });

  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      setMode('pdf');
      setSelectedFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) setSelectedFile(fileInput.files[0]);
  });

  clearPdfBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setSelectedFile(null);
  });

  notesTextarea.addEventListener('input', () => {
    charCountEl.textContent = `${notesTextarea.value.trim().length} characters`;
  });

  function openMaterialDrawer(mat) {
    API.setSelectedMaterialId(mat.id);
    const id = encodeURIComponent(mat.id);
    const isPdf = mat.source_type === 'pdf';
    const fileType = isPdf ? '📄 PDF' : '📝 Pasted Notes';
    const langLabel = mat.language === 'hi' ? 'Hindi (हिन्दी)' : 'English';
    const status = mat.status || 'Ready';

    drawerTitle.textContent = mat.title || 'Study Material';
    drawerBody.innerHTML = `
      <div style="display:grid; gap:16px;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <span class="badge ${isPdf ? 'badge-pdf-blue' : 'badge-orange'}">${escapeHtml(fileType)}</span>
          <span class="badge badge-green">${escapeHtml(langLabel)}</span>
          <span class="badge badge-neutral">${escapeHtml(status)}</span>
        </div>

        <div class="card" style="background:var(--bg); padding:14px; box-shadow:none;">
          <div class="text-xs muted" style="margin-bottom:4px;">Uploaded ${formatDate(mat.created_at)}</div>
          <div class="text-sm">${escapeHtml(mat.summary || 'Open this material in Concept Map, Practice Lab, or Ask Your Notes.')}</div>
        </div>

        <div>
          <div class="form-label" style="margin-bottom:8px;">Open In Workspace</div>
          <div style="display:grid; gap:10px;">
            <a href="topics.html?materialId=${id}" class="btn btn-primary">🧠 Concept Map</a>
            <a href="quiz.html?materialId=${id}&autostart=1" class="btn btn-orange">✍️ Practice Lab</a>
            <a href="ask.html?materialId=${id}" class="btn btn-secondary">💬 Ask Your Notes</a>
          </div>
        </div>
      </div>
    `;

    drawer.classList.remove('hidden');
    drawer.setAttribute('aria-hidden', 'false');
  }

  function closeMaterialDrawer() {
    drawer.classList.add('hidden');
    drawer.setAttribute('aria-hidden', 'true');
  }

  closeDrawerBtn.addEventListener('click', closeMaterialDrawer);
  drawer.addEventListener('click', (e) => {
    if (e.target === drawer) closeMaterialDrawer();
  });

  function startProcessingProgress() {
    progressBox.classList.remove('hidden');
    progressLabel.textContent = currentMode === 'pdf'
      ? 'Uploading PDF & extracting concepts...'
      : 'Processing pasted notes & extracting concepts...';
    let pct = 25;
    progressBar.style.width = `${pct}%`;
    progressPct.textContent = `${pct}%`;

    return setInterval(() => {
      pct = Math.min(90, pct + 15);
      progressBar.style.width = `${pct}%`;
      progressPct.textContent = `${pct}%`;
    }, 450);
  }

  function stopProcessingProgress(timerId, succeeded) {
    clearInterval(timerId);
    if (succeeded) {
      progressBar.style.width = '100%';
      progressPct.textContent = '100%';
      setTimeout(() => progressBox.classList.add('hidden'), 600);
    } else {
      progressBox.classList.add('hidden');
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();

    const title = titleInput.value.trim();
    const language = langSelect.value === 'hi' ? 'hi' : 'en';
    let valid = true;

    if (title.length < 3) {
      titleError.textContent = 'Enter a document title (at least 3 characters).';
      titleError.classList.remove('hidden');
      valid = false;
    }

    if (currentMode === 'pdf' && !selectedFile) {
      pdfError.textContent = 'Select or drop a PDF file first.';
      pdfError.classList.remove('hidden');
      valid = false;
    }

    const content = notesTextarea.value.trim();
    if (currentMode === 'text' && content.length < 30) {
      textError.textContent = 'Paste at least 30 characters of notes.';
      textError.classList.remove('hidden');
      valid = false;
    }

    if (!valid) return;

    submitBtn.disabled = true;
    submitBtn.textContent = 'Processing...';
    const progressTimer = startProcessingProgress();

    const res = currentMode === 'pdf'
      ? await API.uploadPdfMaterial({ file: selectedFile, title, language })
      : await API.uploadTextMaterial({ title, content, language });

    stopProcessingProgress(progressTimer, res.ok);
    submitBtn.disabled = false;
    submitBtn.textContent = 'Process Material';

    if (!res.ok) {
      feedbackBanner.innerHTML = `
        <div class="status-banner status-banner-error" role="alert">
          <div>${res.networkError
            ? 'Material processing is unavailable right now. Please try again later.'
            : escapeHtml(res.error || 'Could not process this material. Please check your input and try again.')}</div>
        </div>
      `;
      showToast('Could not process material.', 'error');
      return;
    }

    form.reset();
    langSelect.value = API.getPreferredLanguage();
    setSelectedFile(null);
    charCountEl.textContent = '0 characters';
    if (res.data && res.data.id) {
      API.setSelectedMaterialId(res.data.id);
    }
    try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}

    feedbackBanner.innerHTML = `
      <div class="status-banner status-banner-success" role="status">
        <div><strong>Material added!</strong> Topics are ready to explore in your library.</div>
      </div>
    `;
    showToast('Material processed successfully.', 'success');
    await loadMaterials();
  });

  function statusBadge(status) {
    const s = String(status || 'ready').toLowerCase();
    if (s === 'processing' || s === 'pending') return '<span class="badge badge-orange">Processing</span>';
    if (s === 'failed' || s === 'error') return '<span class="badge badge-red">Needs retry</span>';
    return '<span class="badge badge-green">Ready</span>';
  }

  function renderMaterials() {
    if (!backendAvailable) {
      countBadge.textContent = '—';
      listContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📚</span>
          <h4>Your material library</h4>
          <p>Your uploaded PDFs and pasted notes will appear here.</p>
        </div>
      `;
      return;
    }

    const query = searchInput.value.trim().toLowerCase();
    const langVal = langFilter.value;

    const filtered = allMaterials.filter((item) => {
      const matchesSearch = !query || String(item.title || '').toLowerCase().includes(query);
      const itemType = item.source_type === 'pdf' ? 'pdf' : 'text';
      const matchesType = activeTypeFilter === 'all' || itemType === activeTypeFilter;
      const matchesLang = langVal === 'all' || item.language === langVal;
      return matchesSearch && matchesType && matchesLang;
    });

    countBadge.textContent = String(allMaterials.length);

    if (!allMaterials.length) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-green">📚</span>
          <h4>No materials yet.</h4>
          <p>Upload your first PDF or paste your notes.</p>
        </div>
      `;
      return;
    }

    if (!filtered.length) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <span class="icon-box icon-box-orange">🔍</span>
          <h4>No matching materials</h4>
          <p>Try a different search term or filter.</p>
        </div>
      `;
      return;
    }

    listContainer.innerHTML = `
      <div class="materials-library-grid">
        ${filtered.map((mat) => {
          const isPdf = mat.source_type === 'pdf';
          const cardCls = isPdf ? 'material-card material-card-pdf' : 'material-card material-card-notes';
          const typeBadgeCls = isPdf ? 'badge-pdf-blue' : 'badge-orange';
          const typeLabel = isPdf ? '📄 PDF' : '📝 Pasted Notes';
          const langLabel = mat.language === 'hi' ? 'Hindi' : 'English';
          const id = encodeURIComponent(mat.id);

          return `
            <article class="${cardCls}" data-card-material="${escapeHtml(mat.id)}" tabindex="0">
              <div>
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
                  <span class="badge ${typeBadgeCls}">${typeLabel}</span>
                  ${statusBadge(mat.status)}
                </div>
                <h3 style="font-size:16px; color:#173D35; margin-bottom:6px;">${escapeHtml(mat.title)}</h3>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;" class="text-xs muted">
                  <span class="badge badge-neutral" style="background:#FFFFFF;">${langLabel}</span>
                  <span>Added ${formatDate(mat.created_at)}</span>
                </div>
              </div>

              <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:10px; border-top:1px solid rgba(23, 37, 28, 0.08);">
                <button type="button" class="btn btn-primary btn-sm" data-open-material="${escapeHtml(mat.id)}">Open</button>
                <a href="topics.html?materialId=${id}" class="btn btn-secondary btn-sm" data-topics-link="${escapeHtml(mat.id)}">Concept Map</a>
                <button type="button" class="btn btn-danger-soft btn-sm" data-delete-material="${escapeHtml(mat.id)}">Delete</button>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;

    listContainer.querySelectorAll('[data-card-material]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('a, button')) return;
        const id = card.getAttribute('data-card-material');
        const mat = allMaterials.find((m) => String(m.id) === String(id));
        if (mat) openMaterialDrawer(mat);
      });
      card.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === card) {
          e.preventDefault();
          const id = card.getAttribute('data-card-material');
          const mat = allMaterials.find((m) => String(m.id) === String(id));
          if (mat) openMaterialDrawer(mat);
        }
      });
    });

    listContainer.querySelectorAll('[data-open-material]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-open-material');
        const mat = allMaterials.find((m) => String(m.id) === String(id));
        if (mat) openMaterialDrawer(mat);
      });
    });

    listContainer.querySelectorAll('[data-topics-link]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.stopPropagation();
        API.setSelectedMaterialId(link.getAttribute('data-topics-link'));
      });
    });

    listContainer.querySelectorAll('[data-delete-material]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-delete-material');
        const mat = allMaterials.find((m) => String(m.id) === String(id));
        const confirmed = await confirmDialog({
          title: 'Delete study material?',
          message: `Remove "${mat ? mat.title : 'this material'}" and its extracted topics from your library?`,
          confirmLabel: 'Delete',
          danger: true
        });
        if (!confirmed) return;

        btn.disabled = true;
        const delRes = await API.deleteMaterial(id);
        if (!delRes.ok) {
          showToast('Could not delete material right now.', 'error');
          btn.disabled = false;
          return;
        }
        if (API.getSelectedMaterialId() === String(id)) {
          API.setSelectedMaterialId('');
        }
        try { localStorage.setItem('conceptiq_last_activity_at', String(Date.now())); } catch (_) {}
        showToast('Material removed.', 'success');
        await loadMaterials();
      });
    });
  }

  async function loadMaterials() {
    listContainer.innerHTML = '<div class="skeleton" style="height:110px;"></div>';
    const res = await API.listMaterials();

    if (!res.ok) {
      backendAvailable = false;
      allMaterials = [];
      renderMaterials();
      return;
    }

    backendAvailable = true;
    allMaterials = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
    renderMaterials();

    const openId = new URLSearchParams(window.location.search).get('openMaterialId');
    if (openId) {
      const target = allMaterials.find((m) => String(m.id) === String(openId));
      if (target) openMaterialDrawer(target);
    }
  }

  searchInput.addEventListener('input', renderMaterials);

  typeFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTypeFilter = btn.getAttribute('data-type-filter') || 'all';
      typeFilterBtns.forEach((b) => b.classList.toggle('active', b === btn));
      renderMaterials();
    });
  });

  langFilter.addEventListener('change', renderMaterials);

  setMode('pdf');
  loadMaterials();
});
