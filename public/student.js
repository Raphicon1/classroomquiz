(() => {
  const socket = io();

  const codeInput = document.getElementById('codeInput');
  const nameInput = document.getElementById('nameInput');
  const joinBtn = document.getElementById('joinBtn');
  const joinMsg = document.getElementById('joinMsg');
  const joinPanel = document.getElementById('joinPanel');
  const sessionPanel = document.getElementById('sessionPanel');
  const sessionTitle = document.getElementById('sessionTitle');
  const sessionCodeLabel = document.getElementById('sessionCodeLabel');
  const statusPill = document.getElementById('statusPill');
  const waitingBox = document.getElementById('waitingBox');
  const questionBox = document.getElementById('questionBox');
  const questionProgress = document.getElementById('questionProgress');
  const questionText = document.getElementById('questionText');
  const optionsContainer = document.getElementById('optionsContainer');
  const submitBtn = document.getElementById('submitBtn');
  const answerMsg = document.getElementById('answerMsg');
  const endedBox = document.getElementById('endedBox');
  const outcomeBox = document.getElementById('outcomeBox');

  let currentSession = null;
  let participantId = null;
  let selectedOptionIndex = null;
  let answeredQuestionIds = new Set();
  let myAnswers = {}; // questionId -> { optionIndex, isCorrect, correctIndex }

  function setJoinMsg(text, isError) {
    joinMsg.textContent = text || '';
    joinMsg.style.color = isError ? '#b91c1c' : '#6b7280';
  }
  function setAnswerMsg(text, isError) {
    answerMsg.textContent = text || '';
    answerMsg.style.color = isError ? '#b91c1c' : '#6b7280';
  }

  function getQueryCode() {
    const params = new URLSearchParams(window.location.search);
    return (params.get('code') || '').trim().toUpperCase();
  }

  function renderOutcome() {
    if (!currentSession) return;
    const questions = currentSession.questions || [];
    const gradable = questions.filter(q => typeof q.correctIndex === 'number');
    let score = 0;
    let answered = 0;

    const rows = questions.map((q, idx) => {
      const a = myAnswers[q.id];
      const userIdx = a ? a.optionIndex : null;
      const hasCorrect = typeof q.correctIndex === 'number';
      const isCorrect = hasCorrect && userIdx === q.correctIndex;
      if (userIdx !== null && userIdx !== undefined) answered++;
      if (isCorrect) score++;
      const userText = (userIdx !== null && userIdx !== undefined) ? q.options[userIdx] : 'No answer';
      const correctText = hasCorrect ? q.options[q.correctIndex] : 'Not set';
      const status = !hasCorrect ? '<span style="color:#667085;">Not graded</span>'
        : (userIdx === null || userIdx === undefined) ? '<span style="color:#b54708;">No answer</span>'
        : (isCorrect ? '<span style="color:#1e6b45; font-weight:700;">Correct</span>' : '<span style="color:#b42318; font-weight:700;">Incorrect</span>');
      return `
        <div style="padding:12px 0; border-bottom:1px solid #e7edf5;">
          <div style="font-weight:600; margin-bottom:6px;">Q${idx + 1}. ${escapeHtml(q.text)}</div>
          <div class="small">Your answer: ${escapeHtml(userText || '')}</div>
          <div class="small">Correct answer: ${escapeHtml(correctText || '')}</div>
          <div class="small" style="margin-top:4px;">${status}</div>
        </div>
      `;
    }).join('');

    const pct = gradable.length ? Math.round((score / gradable.length) * 100) : null;
    outcomeBox.innerHTML = `
      <div class="result-card">
        <h3 style="margin:0 0 8px;">Your Session Outcome</h3>
        <div class="notice ${pct !== null && pct >= 60 ? 'success' : ''}" style="margin-bottom:12px;">
          <strong>Score:</strong> ${gradable.length ? `${score} / ${gradable.length} (${pct}%)` : `${answered} / ${questions.length} answered (no graded questions)`}
        </div>
        ${rows || '<div class="small muted">No questions.</div>'}
      </div>
    `;
    outcomeBox.classList.remove('hidden');
  }

  function render() {
    if (!currentSession) return;
    sessionPanel.classList.remove('hidden');
    joinPanel.classList.add('hidden');
    sessionTitle.textContent = currentSession.title;
    sessionCodeLabel.textContent = currentSession.code;
    statusPill.textContent = currentSession.status.toUpperCase();
    statusPill.className = 'status ' + currentSession.status;

    if (currentSession.status === 'ended') {
      waitingBox.classList.add('hidden');
      questionBox.classList.add('hidden');
      endedBox.classList.remove('hidden');
      renderOutcome();
      return;
    }

    endedBox.classList.add('hidden');
    outcomeBox.classList.add('hidden');

    if (currentSession.status === 'lobby') {
      waitingBox.classList.remove('hidden');
      waitingBox.textContent = 'Waiting for the teacher to start the question...';
      questionBox.classList.add('hidden');
      return;
    }

    // live
    const q = currentSession.questions[currentSession.currentQuestionIndex || 0];
    if (!q) {
      waitingBox.classList.remove('hidden');
      questionBox.classList.add('hidden');
      return;
    }

    waitingBox.classList.add('hidden');
    questionBox.classList.remove('hidden');
    questionProgress.textContent = `Question ${(currentSession.currentQuestionIndex || 0) + 1} of ${currentSession.questions.length}`;
    questionText.textContent = q.text;

    const alreadyAnswered = answeredQuestionIds.has(q.id);
    optionsContainer.innerHTML = '';
    q.options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn' + (selectedOptionIndex === idx ? ' selected' : '');
      btn.textContent = opt;
      btn.disabled = alreadyAnswered;
      btn.addEventListener('click', () => {
        if (answeredQuestionIds.has(q.id)) return;
        selectedOptionIndex = idx;
        Array.from(optionsContainer.querySelectorAll('.option-btn')).forEach((b, i) => {
          b.classList.toggle('selected', i === idx);
        });
      });
      optionsContainer.appendChild(btn);
    });

    submitBtn.disabled = alreadyAnswered;
    if (alreadyAnswered) {
      const a = myAnswers[q.id];
      if (a && typeof a.isCorrect === 'boolean') {
        setAnswerMsg(a.isCorrect ? 'Correct answer submitted.' : `Answer submitted. Correct answer: ${q.options[a.correctIndex] ?? ''}`, !a.isCorrect);
      } else {
        setAnswerMsg('Answer submitted. You can wait for the next question.', false);
      }
    } else {
      setAnswerMsg('', false);
    }
  }

  function joinSession() {
    const code = codeInput.value.trim().toUpperCase();
    const name = nameInput.value.trim();
    if (!code) return setJoinMsg('Please enter a session code.', true);
    if (!name) return setJoinMsg('Please enter your name.', true);
    setJoinMsg('Joining...', false);
    socket.emit('session:join', { code, name, role: 'student' });
  }

  function submitAnswer() {
    if (!currentSession) return;
    const q = currentSession.questions[currentSession.currentQuestionIndex || 0];
    if (!q) return;
    if (selectedOptionIndex === null || selectedOptionIndex === undefined) {
      return setAnswerMsg('Please select an option first.', true);
    }
    submitBtn.disabled = true;
    socket.emit('answer:submit', {
      code: currentSession.code,
      questionId: q.id,
      optionIndex: selectedOptionIndex
    });
  }

  socket.on('session:state', (payload) => {
    if (payload.session) {
      const prevQ = currentSession && currentSession.questions[currentSession.currentQuestionIndex || 0];
      const nextQ = payload.session.questions[payload.session.currentQuestionIndex || 0];
      currentSession = payload.session;
      // Reset selection when question changes
      if (!prevQ || !nextQ || prevQ.id !== nextQ.id) {
        selectedOptionIndex = null;
      }
      if (payload.participantId) participantId = payload.participantId;
      setJoinMsg('');
      render();
    }
  });

  socket.on('session:update', (payload) => {
    if (payload.session) {
      const prevQ = currentSession && currentSession.questions[currentSession.currentQuestionIndex || 0];
      const nextQ = payload.session.questions[payload.session.currentQuestionIndex || 0];
      currentSession = payload.session;
      if (!prevQ || !nextQ || prevQ.id !== nextQ.id) {
        selectedOptionIndex = null;
        setAnswerMsg('', false);
      }
      render();
    }
  });

  socket.on('answer:ack', ({ questionId, optionIndex, isCorrect, correctIndex }) => {
    if (questionId) answeredQuestionIds.add(questionId);
    myAnswers[questionId] = { optionIndex, isCorrect, correctIndex };
    if (typeof isCorrect === 'boolean') {
      if (isCorrect) {
        setAnswerMsg('Correct! Your answer has been submitted.', false);
      } else {
        const q = currentSession?.questions?.find(x => x.id === questionId);
        const correctText = (q && typeof correctIndex === 'number') ? q.options[correctIndex] : '';
        setAnswerMsg(`Incorrect. ${correctText ? 'Correct answer: ' + correctText : 'Your answer has been submitted.'}`, true);
      }
    } else {
      setAnswerMsg('Answer submitted. You can wait for the next question.', false);
    }
    submitBtn.disabled = true;
    // lock options
    Array.from(optionsContainer.querySelectorAll('.option-btn')).forEach(btn => btn.disabled = true);
  });

  socket.on('session:error', ({ message }) => {
    // Show in whichever panel is visible
    if (sessionPanel.classList.contains('hidden')) {
      setJoinMsg(message || 'Something went wrong.', true);
    } else {
      setAnswerMsg(message || 'Something went wrong.', true);
      submitBtn.disabled = false;
    }
  });

  joinBtn.addEventListener('click', joinSession);
  submitBtn.addEventListener('click', submitAnswer);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinSession(); });
  codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinSession(); });

  // Prefill code from URL
  const codeFromUrl = getQueryCode();
  if (codeFromUrl) {
    codeInput.value = codeFromUrl;
    nameInput.focus();
  }
})();
