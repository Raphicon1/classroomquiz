(() => {
  const socket = io();
  let currentSession = null;
  let latestResults = [];
  let latestScoreboard = null;

  const questionsContainer = document.getElementById('questionsContainer');
  const addQuestionBtn = document.getElementById('addQuestionBtn');
  const createSessionBtn = document.getElementById('createSessionBtn');
  const createMsg = document.getElementById('createMsg');
  const importFileInput = document.getElementById('importFile');
  const importBtn = document.getElementById('importBtn');
  const importMsg = document.getElementById('importMsg');
  const sessionPanel = document.getElementById('sessionPanel');
  const noSession = document.getElementById('noSession');
  const sessionCodeEl = document.getElementById('sessionCode');
  const participantCountEl = document.getElementById('participantCount');
  const sessionStatusEl = document.getElementById('sessionStatus');
  const sessionStateText = document.getElementById('sessionStateText');
  const joinUrlEl = document.getElementById('joinUrl');
  const joinQr = document.getElementById('joinQr');
  const joinQrEmpty = document.getElementById('joinQrEmpty');
  const activeQuestionSelect = document.getElementById('activeQuestionSelect');
  const showQuestionBtn = document.getElementById('showQuestionBtn');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const endSessionBtn = document.getElementById('endSessionBtn');
  const resultsContainer = document.getElementById('resultsContainer');
  const scoreboardContainer = document.getElementById('scoreboardContainer');
  const serverInfo = document.getElementById('serverInfo');

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function setCreateMsg(text, type) {
    createMsg.textContent = text || '';
    createMsg.className = 'small mt-8';
    createMsg.style.color = type === 'error' ? '#b42318' : (type === 'success' ? '#1e6b45' : '#667085');
  }

  function setImportMsg(text, type) {
    importMsg.textContent = text || '';
    importMsg.className = 'small mt-8';
    importMsg.style.color = type === 'error' ? '#b42318' : (type === 'success' ? '#1e6b45' : '#667085');
  }

  function makeQuestionCard(index, data = {}) {
    const card = document.createElement('div');
    card.className = 'question-card';
    card.dataset.index = index;
    const cardId = `qcard_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;

    const options = (data.options && data.options.length ? data.options : ['', '']).slice(0, 6);
    const correctIndex = (typeof data.correctIndex === 'number') ? data.correctIndex : null;

    card.innerHTML = `
      <div class="qhead">
        <div class="qtitle-wrap">
          <span class="qindex">${index + 1}</span>
          <div class="qtitle">Question ${index + 1}</div>
        </div>
        <button type="button" class="ghost remove-question" aria-label="Remove question">Remove</button>
      </div>
      <div class="field-group">
        <label>Question text</label>
        <input type="text" class="q-text" placeholder="Enter your question" value="${escapeHtml(data.text || '')}" />
      </div>
      <div class="option-label">Answer options (select the correct answer for quiz scoring)</div>
      <div class="q-options"></div>
      <div class="actions" style="margin-top:10px;">
        <button type="button" class="add-option">+ Add Option</button>
        <button type="button" class="ghost clear-correct">Clear correct answer</button>
      </div>
    `;

    const optionsWrap = card.querySelector('.q-options');
    function renderOptions(vals, selectedCorrect = null) {
      optionsWrap.innerHTML = '';
      vals.forEach((val, i) => {
        const row = document.createElement('div');
        row.className = 'option-row';
        row.innerHTML = `
          <input type="radio" class="q-correct" name="correct_${cardId}" value="${i}" ${selectedCorrect === i ? 'checked' : ''} title="Mark as correct answer" style="width:18px; height:18px; flex:0 0 auto;" />
          <input type="text" class="q-option" placeholder="Option ${i + 1}" value="${escapeHtml(val || '')}" />
          <button type="button" class="remove-option" title="Remove option">X</button>
        `;
        row.querySelector('.remove-option').addEventListener('click', () => {
          const current = getOptionValues();
          const currentCorrect = getCorrectIndex();
          if (current.length <= 2) return;
          current.splice(i, 1);
          let nextCorrect = currentCorrect;
          if (currentCorrect === i) nextCorrect = null;
          else if (typeof currentCorrect === 'number' && currentCorrect > i) nextCorrect = currentCorrect - 1;
          renderOptions(current, nextCorrect);
        });
        optionsWrap.appendChild(row);
      });
    }
    function getOptionValues() {
      return Array.from(optionsWrap.querySelectorAll('.q-option')).map(i => i.value);
    }
    function getCorrectIndex() {
      const checked = optionsWrap.querySelector('.q-correct:checked');
      return checked ? Number(checked.value) : null;
    }
    card.getCorrectIndex = getCorrectIndex;

    renderOptions(options, correctIndex);

    card.querySelector('.add-option').addEventListener('click', () => {
      const current = getOptionValues();
      const currentCorrect = getCorrectIndex();
      if (current.length >= 6) return;
      current.push('');
      renderOptions(current, currentCorrect);
    });
    card.querySelector('.clear-correct').addEventListener('click', () => {
      const checked = optionsWrap.querySelector('.q-correct:checked');
      if (checked) checked.checked = false;
    });
    card.querySelector('.remove-question').addEventListener('click', () => {
      card.remove();
      renumberQuestions();
    });

    return card;
  }

  function renumberQuestions() {
    Array.from(questionsContainer.querySelectorAll('.question-card')).forEach((card, i) => {
      card.dataset.index = i;
      const title = card.querySelector('.qtitle');
      const idx = card.querySelector('.qindex');
      if (title) title.textContent = `Question ${i + 1}`;
      if (idx) idx.textContent = String(i + 1);
    });
  }

  function collectQuestions() {
    const cards = Array.from(questionsContainer.querySelectorAll('.question-card'));
    return cards.map((card) => {
      const text = card.querySelector('.q-text').value.trim();
      const optionInputs = Array.from(card.querySelectorAll('.q-option'));
      const options = optionInputs.map(o => o.value.trim()).filter(Boolean);
      // Map correct index based on original positions, then adjust for filtered empties
      let correctIndex = null;
      const checked = card.querySelector('.q-correct:checked');
      if (checked) {
        const rawIndex = Number(checked.value);
        const rawValue = optionInputs[rawIndex]?.value.trim();
        if (rawValue) {
          // find index in filtered options (first match at same relative position)
          let count = -1;
          for (let i = 0; i < optionInputs.length; i++) {
            if (optionInputs[i].value.trim()) count++;
            if (i === rawIndex) { correctIndex = count; break; }
          }
        }
      }
      const q = { text, options, timeLimit: 30 };
      if (typeof correctIndex === 'number' && correctIndex >= 0 && correctIndex < options.length) q.correctIndex = correctIndex;
      return q;
    });
  }

  function renderSession() {
    if (!currentSession) {
      sessionPanel.classList.add('hidden');
      noSession.classList.remove('hidden');
      return;
    }
    noSession.classList.add('hidden');
    sessionPanel.classList.remove('hidden');
    sessionCodeEl.textContent = currentSession.code;
    sessionStatusEl.textContent = currentSession.status.toUpperCase();
    sessionStatusEl.className = 'status ' + currentSession.status;
    if (sessionStateText) {
      const labels = { lobby: 'Waiting to launch', live: 'Session is live', ended: 'Session ended' };
      sessionStateText.textContent = labels[currentSession.status] || 'Active';
    }

    activeQuestionSelect.innerHTML = '';
    currentSession.questions.forEach((q, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `Q${i + 1}: ${q.text.slice(0, 60)}${q.text.length > 60 ? '...' : ''}`;
      activeQuestionSelect.appendChild(opt);
    });
    activeQuestionSelect.value = String(currentSession.currentQuestionIndex || 0);
    renderResults();
    renderScoreboard();
  }

  function renderResults() {
    if (!currentSession) return;
    if (!latestResults.length) {
      resultsContainer.innerHTML = '<div class="empty-state">Results will appear here once students submit answers.</div>';
      return;
    }
    resultsContainer.innerHTML = latestResults.map((r, idx) => {
      const total = r.total || 0;
      const isActive = idx === currentSession.currentQuestionIndex;
      const hasCorrect = typeof r.correctIndex === 'number' && r.correctIndex >= 0;
      const bars = r.options.map((opt, i) => {
        const count = r.counts[i] || 0;
        const pct = total ? Math.round((count / total) * 100) : 0;
        const isCorrect = hasCorrect && i === r.correctIndex;
        return `
          <div class="bar-row">
            <div class="bar-label">
              <span>${isCorrect ? '<strong style="color:#1e6b45;">&#10003; ' + escapeHtml(opt) + ' (Correct)</strong>' : escapeHtml(opt)}</span>
              <span class="bar-count">${count} (${pct}%)</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%; ${isCorrect ? 'background: linear-gradient(90deg,#34a56a,#1f8a57);' : ''}"></div></div>
          </div>
        `;
      }).join('');
      const correctLine = hasCorrect ? `<div class="small" style="margin-top:8px; color:#1e6b45; font-weight:600;">Correct responses: ${r.correctCount || 0} / ${total}</div>` : '';
      return `
        <div class="result-card ${isActive ? 'active' : ''}">
          <div class="result-meta">
            <h4 style="margin:0;">Q${idx + 1}. ${escapeHtml(r.text)}</h4>
            ${isActive ? '<span class="pill">Current</span>' : ''}
          </div>
          ${bars}
          <div class="result-total">Total responses: ${total}</div>
          ${correctLine}
        </div>
      `;
    }).join('');
  }

  function renderScoreboard() {
    if (!latestScoreboard || !latestScoreboard.entries || !latestScoreboard.entries.length) {
      scoreboardContainer.innerHTML = '<div class="empty-state">Outcome/scoreboard will appear when answers are submitted.</div>';
      return;
    }
    const { totalGradable, entries } = latestScoreboard;
    const rows = entries.map((e, i) => {
      const pct = totalGradable ? Math.round((e.score / totalGradable) * 100) : 0;
      return `
        <tr>
          <td style="padding:10px 8px; border-bottom:1px solid #e7edf5;">${i + 1}</td>
          <td style="padding:10px 8px; border-bottom:1px solid #e7edf5; font-weight:600;">${escapeHtml(e.name)}</td>
          <td style="padding:10px 8px; border-bottom:1px solid #e7edf5;">${e.score} / ${totalGradable || e.totalQuestions}</td>
          <td style="padding:10px 8px; border-bottom:1px solid #e7edf5;">${pct}%</td>
          <td style="padding:10px 8px; border-bottom:1px solid #e7edf5;">${e.answered} / ${e.totalQuestions}</td>
        </tr>
      `;
    }).join('');

    scoreboardContainer.innerHTML = `
      <div class="result-card">
        <div style="display:flex; justify-content:space-between; gap:10px; align-items:center; margin-bottom:10px;">
          <h4 style="margin:0;">Participant Outcome</h4>
          <span class="small">${totalGradable ? `${totalGradable} graded question${totalGradable === 1 ? '' : 's'}` : 'No correct answers set (poll mode)'}</span>
        </div>
        <div style="overflow:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:14px;">
            <thead>
              <tr style="text-align:left; color:#667085; font-size:12px; text-transform:uppercase; letter-spacing:0.04em;">
                <th style="padding:8px; border-bottom:1px solid #d9e3ef;">#</th>
                <th style="padding:8px; border-bottom:1px solid #d9e3ef;">Name</th>
                <th style="padding:8px; border-bottom:1px solid #d9e3ef;">Score</th>
                <th style="padding:8px; border-bottom:1px solid #d9e3ef;">Percent</th>
                <th style="padding:8px; border-bottom:1px solid #d9e3ef;">Answered</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function clearQuestions() {
    questionsContainer.innerHTML = '';
  }

  function hasOnlyEmptyQuestions() {
    const qs = collectQuestions();
    return qs.length === 0 || qs.every(q => !q.text && q.options.length === 0);
  }

  async function importQuestionsFromFile() {
    setImportMsg('');
    const file = importFileInput.files && importFileInput.files[0];
    if (!file) {
      setImportMsg('Please select a .txt or .docx file to import.', 'error');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    importBtn.disabled = true;
    importBtn.textContent = 'Importing...';
    try {
      const res = await fetch('/api/import-questions', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to import questions.');

      const imported = Array.isArray(data.questions) ? data.questions : [];
      if (!imported.length) throw new Error('No questions were found in the file.');

      const replace = hasOnlyEmptyQuestions();
      if (replace) clearQuestions();

      imported.forEach((q) => {
        const card = makeQuestionCard(questionsContainer.children.length, {
          text: q.text,
          options: q.options,
          correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : null
        });
        questionsContainer.appendChild(card);
      });
      renumberQuestions();

      setImportMsg(`Imported ${imported.length} question${imported.length === 1 ? '' : 's'}${replace ? ' (replaced empty questions).' : ' (added to the list).'}`, 'success');
      importFileInput.value = '';
    } catch (err) {
      setImportMsg(err.message || 'Failed to import questions.', 'error');
    } finally {
      importBtn.disabled = false;
      importBtn.textContent = 'Import Questions';
    }
  }

  async function createSession() {
    setCreateMsg('');
    const title = document.getElementById('sessionTitle').value.trim();
    const type = document.getElementById('sessionType').value;
    const questions = collectQuestions();

    if (!title) return setCreateMsg('Please enter a session title.', 'error');
    if (!questions.length) return setCreateMsg('Add at least one question.', 'error');
    for (let i = 0; i < questions.length; i++) {
      if (!questions[i].text) return setCreateMsg(`Question ${i + 1} is missing text.`, 'error');
      if (questions[i].options.length < 2) return setCreateMsg(`Question ${i + 1} needs at least 2 options.`, 'error');
    }

    createSessionBtn.disabled = true;
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, type, questions })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create session');

      currentSession = data;
      latestResults = currentSession.questions.map(q => ({
        questionId: q.id,
        text: q.text,
        options: q.options,
        correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : null,
        counts: q.options.map(() => 0),
        correctCount: 0,
        total: 0
      }));
      latestScoreboard = { totalGradable: currentSession.questions.filter(q => typeof q.correctIndex === 'number').length, entries: [] };

      // Prefer LAN URL if provided so students on other devices can join
      const lan = data.joinUrl || (window.location.origin + data.localJoinUrl);
      joinUrlEl.textContent = lan;
      serverInfo.textContent = 'Server: ' + window.location.origin;
      if (data.qrCodeDataUrl) {
        joinQr.src = data.qrCodeDataUrl;
        joinQr.style.display = 'block';
        joinQrEmpty.style.display = 'none';
      } else {
        joinQr.style.display = 'none';
        joinQrEmpty.style.display = 'block';
      }

      renderSession();
      socket.emit('session:join', { code: currentSession.code, role: 'teacher' });
      setCreateMsg('Session created. Share the code, link, or QR code with students.', 'success');
    } catch (err) {
      setCreateMsg(err.message || 'Error creating session.', 'error');
    } finally {
      createSessionBtn.disabled = false;
    }
  }

  function showCurrentQuestion() {
    if (!currentSession) return;
    const index = Number(activeQuestionSelect.value || 0);
    socket.emit('teacher:showQuestion', { code: currentSession.code, index });
  }

  // Socket handlers
  socket.on('session:state', (payload) => {
    if (payload.session) currentSession = payload.session;
    if (typeof payload.participantCount === 'number') participantCountEl.textContent = String(payload.participantCount);
    if (payload.results) latestResults = payload.results;
    if (payload.scoreboard) latestScoreboard = payload.scoreboard;
    renderSession();
    renderScoreboard();
  });

  socket.on('session:update', (payload) => {
    if (payload.session) currentSession = payload.session;
    if (typeof payload.participantCount === 'number') participantCountEl.textContent = String(payload.participantCount);
    if (payload.scoreboard) latestScoreboard = payload.scoreboard;
    renderSession();
    renderScoreboard();
  });

  socket.on('session:participants', (payload) => {
    if (typeof payload.participantCount === 'number') participantCountEl.textContent = String(payload.participantCount);
  });

  socket.on('session:results', (payload) => {
    if (payload.results) latestResults = payload.results;
    if (payload.scoreboard) latestScoreboard = payload.scoreboard;
    if (typeof payload.participantCount === 'number') participantCountEl.textContent = String(payload.participantCount);
    renderResults();
    renderScoreboard();
  });

  // UI events
  addQuestionBtn.addEventListener('click', () => {
    questionsContainer.appendChild(makeQuestionCard(questionsContainer.children.length));
  });
  createSessionBtn.addEventListener('click', createSession);
  importBtn.addEventListener('click', importQuestionsFromFile);
  showQuestionBtn.addEventListener('click', showCurrentQuestion);
  prevBtn.addEventListener('click', () => {
    if (!currentSession) return;
    const next = Math.max(0, (currentSession.currentQuestionIndex || 0) - 1);
    activeQuestionSelect.value = String(next);
    socket.emit('teacher:showQuestion', { code: currentSession.code, index: next });
  });
  nextBtn.addEventListener('click', () => {
    if (!currentSession) return;
    const next = Math.min(currentSession.questions.length - 1, (currentSession.currentQuestionIndex || 0) + 1);
    activeQuestionSelect.value = String(next);
    socket.emit('teacher:showQuestion', { code: currentSession.code, index: next });
  });
  endSessionBtn.addEventListener('click', () => {
    if (!currentSession) return;
    if (!confirm('End this session for everyone?')) return;
    socket.emit('teacher:endSession', { code: currentSession.code });
  });

  // Seed with two starter questions
  questionsContainer.appendChild(makeQuestionCard(0, {
    text: 'How well do you understand today\'s topic?',
    options: ['Very well', 'Somewhat', 'Need more help']
  }));
  questionsContainer.appendChild(makeQuestionCard(1, {
    text: 'Which area should we review next?',
    options: ['Examples', 'Key concepts', 'Practice problems']
  }));
})();
