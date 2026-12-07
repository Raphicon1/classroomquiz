const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const os = require('os');
const multer = require('multer');
const mammoth = require('mammoth');
const QRCode = require('qrcode');

function makeCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function startServer(port = 3000) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);

  app.use(express.json());
  app.use(express.static(path.join(__dirname, 'public')));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 } // 5MB
  });

  function parseQuestionsFromText(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = text.split('\n');
    const questions = [];
    let current = null;

    const pushCurrent = () => {
      if (!current) return;
      const textVal = (current.text || '').trim();
      const options = (current.options || []).map(o => String(o.text || '').trim()).filter(Boolean);
      const correctIndex = (current.options || []).findIndex(o => o.isCorrect && String(o.text || '').trim());
      if (textVal && options.length >= 2) {
        const q = { text: textVal, options };
        if (correctIndex >= 0 && correctIndex < options.length) q.correctIndex = correctIndex;
        questions.push(q);
      }
      current = null;
    };

    const isQuestionLine = (line) => /^(q(uestion)?\s*\d*[:.)-]\s+|q\s*\d+[:.)-]\s+)/i.test(line);
    const cleanQuestion = (line) => line.replace(/^(q(uestion)?\s*\d*[:.)-]\s+|q\s*\d+[:.)-]\s+)/i, '').trim();
    const isLetterOptionLine = (line) => /^[A-Ha-h][\).:-]\s+/.test(line);
    const isBulletOptionLine = (line) => /^[-•]\s+/.test(line);
    const isStarCorrectOptionLine = (line) => /^\*\s*[A-Ha-h][\).:-]\s+/.test(line) || /^\*\s+/.test(line);
    const isNumberedLine = (line) => /^\d+[\).:-]\s+/.test(line);
    const cleanOption = (line) => {
      let cleaned = line.replace(/^([A-Ha-h][\).:-]\s+|[-*•]\s+|\d+[\).:-]\s+)/, '').trim();
      let isCorrect = false;
      // Support markers: "* Paris", "Paris *", "Paris (correct)", "Paris [correct]", leading "✓"
      if (/^\*\s*/.test(cleaned)) { isCorrect = true; cleaned = cleaned.replace(/^\*\s*/, '').trim(); }
      if (/\s*\*\s*$/.test(cleaned)) { isCorrect = true; cleaned = cleaned.replace(/\s*\*\s*$/, '').trim(); }
      if (/\s*\((correct|answer)\)\s*$/i.test(cleaned)) { isCorrect = true; cleaned = cleaned.replace(/\s*\((correct|answer)\)\s*$/i, '').trim(); }
      if (/\s*\[(correct|answer)\]\s*$/i.test(cleaned)) { isCorrect = true; cleaned = cleaned.replace(/\s*\[(correct|answer)\]\s*$/i, '').trim(); }
      if (/^✅\s*/.test(cleaned)) { isCorrect = true; cleaned = cleaned.replace(/^✅\s*/, '').trim(); }
      return { text: cleaned, isCorrect };
    };
    const isMetaLine = (line) => /^(title|type|session|instructions?)\s*:/i.test(line);

    for (let rawLine of lines) {
      const line = rawLine.replace(/\t/g, ' ').trim();
      if (!line) {
        // blank line: if current already has options, consider it a separator
        if (current && current.text && current.options.length >= 2) {
          pushCurrent();
        }
        continue;
      }
      if (isMetaLine(line)) continue;

      if (isQuestionLine(line)) {
        pushCurrent();
        current = { text: cleanQuestion(line), options: [] };
        continue;
      }

      if (isStarCorrectOptionLine(line)) {
        if (!current) continue;
        // Remove leading star marker, keep the rest for normal option parsing
        const stripped = line.replace(/^\*\s*/, '');
        const opt = cleanOption(stripped);
        opt.isCorrect = true;
        if (opt.text) current.options.push(opt);
        continue;
      }

      if (isLetterOptionLine(line) || isBulletOptionLine(line)) {
        if (!current) continue;
        const opt = cleanOption(line);
        if (opt.text) current.options.push(opt);
        continue;
      }

      if (isNumberedLine(line)) {
        if (current && current.options.length > 0) {
          // Treat as another option (e.g., 1) 2) 3))
          const opt = cleanOption(line);
          if (opt.text) current.options.push(opt);
          continue;
        }
        if (current && current.options.length === 0) {
          // Ambiguous: could be numbered question or numbered option.
          // If current has no text yet, unlikely. Assume numbered option if it looks short-ish.
          // But safer: if line looks like "1) ..." and we have a question, treat as option.
          const opt = cleanOption(line);
          if (opt.text) current.options.push(opt);
          continue;
        }
        // No current question -> treat as a numbered question
        pushCurrent();
        current = { text: line.replace(/^\d+[\).:-]\s+/, '').trim(), options: [] };
        continue;
      }

      // Plain text line: either continuation of question or a question without prefix
      if (!current) {
        current = { text: line, options: [] };
      } else if (current.options.length === 0) {
        // continuation of question text
        current.text = (current.text + ' ' + line).trim();
      } else {
        // After options started, a plain line likely starts a new question (if no prefix format)
        pushCurrent();
        current = { text: line, options: [] };
      }
    }
    pushCurrent();
    return questions;
  }

  function extractTextFromTxt(buffer) {
    // Handle UTF-8 BOM
    let text = buffer.toString('utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return text;
  }

  // In-memory store (MVP)
  const sessions = new Map(); // code -> session

  function getSession(code) {
    return sessions.get((code || '').toUpperCase());
  }

  function publicSession(session, options = {}) {
    const includeAnswers = !!options.includeAnswers;
    return {
      code: session.code,
      title: session.title,
      type: session.type,
      status: session.status,
      currentQuestionIndex: session.currentQuestionIndex,
      questions: session.questions.map(q => {
        const out = {
          id: q.id,
          text: q.text,
          options: q.options,
          timeLimit: q.timeLimit
        };
        if (includeAnswers && typeof q.correctIndex === 'number') out.correctIndex = q.correctIndex;
        return out;
      }),
      createdAt: session.createdAt
    };
  }

  function computeResults(session) {
    return session.questions.map((q) => {
      const counts = q.options.map(() => 0);
      let correctCount = 0;
      for (const ans of Object.values(session.answers)) {
        const a = ans[q.id];
        if (a && typeof a.optionIndex === 'number' && counts[a.optionIndex] !== undefined) {
          counts[a.optionIndex] += 1;
          if (typeof q.correctIndex === 'number' && a.optionIndex === q.correctIndex) correctCount++;
        }
      }
      return {
        questionId: q.id,
        text: q.text,
        options: q.options,
        correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : null,
        counts,
        correctCount,
        total: counts.reduce((s, n) => s + n, 0)
      };
    });
  }

  function computeScoreboard(session) {
    const questionsWithAnswers = session.questions.filter(q => typeof q.correctIndex === 'number');
    const totalGradable = questionsWithAnswers.length;
    const entries = [];

    // Include current participants and anyone who answered
    const ids = new Set([...Object.keys(session.participants), ...Object.keys(session.answers)]);
    for (const id of ids) {
      const name = session.participants[id]?.name || session.answerNames?.[id] || 'Participant';
      let score = 0;
      let answered = 0;
      for (const q of session.questions) {
        const a = session.answers[id]?.[q.id];
        if (a && typeof a.optionIndex === 'number') {
          answered++;
          if (typeof q.correctIndex === 'number' && a.optionIndex === q.correctIndex) score++;
        }
      }
      entries.push({ id, name, score, answered, totalGradable, totalQuestions: session.questions.length });
    }
    entries.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return { totalGradable, entries };
  }

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/import-template.txt', (_req, res) => {
    const template = [
      'Title: Sample Classroom Quiz',
      'Type: quiz',
      '',
      'Q: What is the capital of France?',
      'A) Berlin',
      'B) Madrid',
      '*C) Paris',
      'D) Rome',
      '',
      'Q: Which planet is known as the Red Planet?',
      'A) Venus',
      '*B) Mars',
      'C) Jupiter',
      'D) Saturn',
      '',
      'Q: The Earth revolves around the Sun.',
      '*A) True',
      'B) False',
      '',
      'Instructions:',
      '- Start each question with "Q:"',
      '- Write each option on a new line using A), B), C) or "-"',
      '- Mark the correct answer with * before the option (example: *C) Paris)',
      '- Separate questions with a blank line',
      '- Save the file as .txt or .docx'
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="question-template.txt"');
    res.send(template);
  });

  app.post('/api/import-questions', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
      const name = (req.file.originalname || '').toLowerCase();
      const ext = path.extname(name);

      let text = '';
      if (ext === '.txt') {
        text = extractTextFromTxt(req.file.buffer);
      } else if (ext === '.docx') {
        const result = await mammoth.extractRawText({ buffer: req.file.buffer });
        text = result.value || '';
      } else {
        return res.status(400).json({ error: 'Unsupported file type. Please upload a .txt or .docx file.' });
      }

      const questions = parseQuestionsFromText(text);
      if (!questions.length) {
        return res.status(400).json({
          error: 'No valid questions were found. Use the template format (Q: ... and options like A) ...).',
          parsedTextPreview: text.slice(0, 300)
        });
      }

      // Normalize/limit
      const normalized = questions.slice(0, 50).map((q, idx) => {
        const out = {
          text: q.text.slice(0, 500),
          options: q.options.slice(0, 6).map(o => o.slice(0, 200)),
          timeLimit: 30
        };
        if (typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < out.options.length) {
          out.correctIndex = q.correctIndex;
        }
        return out;
      });

      res.json({
        questions: normalized,
        count: normalized.length,
        skipped: Math.max(0, questions.length - normalized.length)
      });
    } catch (err) {
      console.error('Import error:', err);
      res.status(500).json({ error: 'Failed to import questions. Please check the file format.' });
    }
  });

  app.get('/api/session/:code', (req, res) => {
    const session = getSession(req.params.code);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    res.json(publicSession(session));
  });

  app.post('/api/sessions', async (req, res) => {
    const { title, type, questions } = req.body || {};
    if (!title || !Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Title and at least one question are required.' });
    }
    const normalizedQuestions = questions.map((q, idx) => {
      const options = Array.isArray(q.options) ? q.options.map(o => String(o).trim()).filter(Boolean) : [];
      if (!q.text || options.length < 2) {
        throw new Error(`Question ${idx + 1} must have text and at least 2 options.`);
      }
      const qObj = {
        id: `q${idx + 1}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        text: String(q.text).trim(),
        options,
        timeLimit: Number(q.timeLimit) || 30
      };
      const ci = Number(q.correctIndex);
      if (Number.isInteger(ci) && ci >= 0 && ci < options.length) qObj.correctIndex = ci;
      return qObj;
    });

    let code = makeCode();
    while (sessions.has(code)) code = makeCode();

    const session = {
      code,
      title: String(title).trim(),
      type: type === 'poll' ? 'poll' : 'quiz',
      status: 'lobby', // lobby | live | ended
      currentQuestionIndex: 0,
      questions: normalizedQuestions,
      answers: {}, // participantId -> { questionId: { optionIndex, answeredAt } }
      participants: {}, // participantId -> { name, joinedAt }
      createdAt: new Date().toISOString()
    };
    sessions.set(code, session);

    const host = getLocalIp();
    const joinUrl = `http://${host}:${server.address()?.port || port}/student.html?code=${code}`;
    let qrCodeDataUrl = null;
    try {
      qrCodeDataUrl = await QRCode.toDataURL(joinUrl, { margin: 1, width: 260 });
    } catch (e) {
      console.error('QR generation failed:', e.message);
    }
    res.json({
      ...publicSession(session, { includeAnswers: true }),
      joinUrl,
      localJoinUrl: `/student.html?code=${code}`,
      qrCodeDataUrl
    });
  });

  app.get('/api/session/:code/results', (req, res) => {
    const session = getSession(req.params.code);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    res.json({
      code: session.code,
      status: session.status,
      currentQuestionIndex: session.currentQuestionIndex,
      participantCount: Object.keys(session.participants).length,
      results: computeResults(session),
      scoreboard: computeScoreboard(session)
    });
  });

  app.post('/api/session/:code/status', (req, res) => {
    const session = getSession(req.params.code);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    const { status, currentQuestionIndex } = req.body || {};
    if (status && ['lobby', 'live', 'ended'].includes(status)) session.status = status;
    if (typeof currentQuestionIndex === 'number' && session.questions[currentQuestionIndex]) {
      session.currentQuestionIndex = currentQuestionIndex;
    }
    io.to(session.code).emit('session:update', {
      session: publicSession(session, { includeAnswers: session.status === 'ended' }),
      participantCount: Object.keys(session.participants).length
    });
    res.json(publicSession(session, { includeAnswers: true }));
  });

  io.on('connection', (socket) => {
    socket.on('session:join', ({ code, name, role }) => {
      const session = getSession(code);
      if (!session) {
        socket.emit('session:error', { message: 'Session not found. Check the code.' });
        return;
      }
      socket.join(session.code);
      socket.data.code = session.code;
      socket.data.role = role || 'student';

      if (role === 'teacher') {
        socket.emit('session:state', {
          session: publicSession(session, { includeAnswers: true }),
          participantCount: Object.keys(session.participants).length,
          results: computeResults(session),
          participants: Object.values(session.participants),
          scoreboard: computeScoreboard(session)
        });
        return;
      }

      const participantId = socket.id;
      const safeName = String(name || 'Student').trim().slice(0, 40) || 'Student';
      session.participants[participantId] = { id: participantId, name: safeName, joinedAt: new Date().toISOString() };
      session.answerNames = session.answerNames || {};
      session.answerNames[participantId] = safeName;
      socket.data.participantId = participantId;
      socket.data.name = safeName;

      socket.emit('session:state', {
        session: publicSession(session, { includeAnswers: session.status === 'ended' }),
        participantId,
        name: safeName,
        scoreboard: session.status === 'ended' ? computeScoreboard(session) : null
      });
      io.to(session.code).emit('session:participants', {
        participantCount: Object.keys(session.participants).length,
        participants: Object.values(session.participants)
      });
      io.to(session.code).emit('session:results', {
        results: computeResults(session),
        participantCount: Object.keys(session.participants).length,
        scoreboard: computeScoreboard(session)
      });
    });

    socket.on('answer:submit', ({ code, questionId, optionIndex }) => {
      const session = getSession(code);
      if (!session) return socket.emit('session:error', { message: 'Session not found.' });
      if (session.status !== 'live') return socket.emit('session:error', { message: 'Session is not live yet.' });
      const participantId = socket.data.participantId;
      if (!participantId || !session.participants[participantId]) {
        return socket.emit('session:error', { message: 'Join the session first.' });
      }
      const question = session.questions.find(q => q.id === questionId);
      if (!question) return socket.emit('session:error', { message: 'Question not found.' });
      const idx = Number(optionIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= question.options.length) {
        return socket.emit('session:error', { message: 'Invalid answer.' });
      }

      session.answers[participantId] = session.answers[participantId] || {};
      // Allow changing answer (MVP) - last answer wins
      session.answers[participantId][questionId] = { optionIndex: idx, answeredAt: new Date().toISOString() };

      const hasCorrect = typeof question.correctIndex === 'number';
      socket.emit('answer:ack', {
        questionId,
        optionIndex: idx,
        correctIndex: hasCorrect ? question.correctIndex : null,
        isCorrect: hasCorrect ? idx === question.correctIndex : null
      });
      io.to(session.code).emit('session:results', {
        results: computeResults(session),
        participantCount: Object.keys(session.participants).length,
        scoreboard: computeScoreboard(session)
      });
    });

    socket.on('teacher:showQuestion', ({ code, index }) => {
      const session = getSession(code);
      if (!session) return;
      if (typeof index === 'number' && session.questions[index]) {
        session.currentQuestionIndex = index;
        session.status = 'live';
        io.to(session.code).emit('session:update', {
          session: publicSession(session, { includeAnswers: false }),
          participantCount: Object.keys(session.participants).length
        });
      }
    });

    socket.on('teacher:endSession', ({ code }) => {
      const session = getSession(code);
      if (!session) return;
      session.status = 'ended';
      io.to(session.code).emit('session:update', {
        session: publicSession(session, { includeAnswers: true }),
        participantCount: Object.keys(session.participants).length
      });
      io.to(session.code).emit('session:results', {
        results: computeResults(session),
        participantCount: Object.keys(session.participants).length,
        scoreboard: computeScoreboard(session)
      });
    });

    socket.on('disconnect', () => {
      const code = socket.data.code;
      const participantId = socket.data.participantId;
      if (!code || !participantId) return;
      const session = getSession(code);
      if (!session) return;
      // Keep answers but mark participant as left (simple: remove from participants list)
      delete session.participants[participantId];
      io.to(session.code).emit('session:participants', {
        participantCount: Object.keys(session.participants).length,
        participants: Object.values(session.participants)
      });
    });
  });

  return new Promise((resolve) => {
    server.listen(port, () => {
      const actualPort = server.address().port;
      const host = getLocalIp();
      resolve({
        server,
        port: actualPort,
        url: `http://localhost:${actualPort}`,
        lanUrl: `http://${host}:${actualPort}`
      });
    });
  });
}

if (require.main === module) {
  startServer(process.env.PORT ? Number(process.env.PORT) : 3000).then(({ url, lanUrl }) => {
    console.log(`Classroom Quiz & Poll App running:`);
    console.log(`  Local: ${url}/teacher.html`);
    console.log(`  LAN:   ${lanUrl}/teacher.html`);
  });
}

module.exports = { startServer, getLocalIp };
