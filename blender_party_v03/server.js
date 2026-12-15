'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 30 * 1024 * 1024, cors: { origin: true, credentials: true } });
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const rooms = new Map();
const uploadDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
app.use(express.json({ limit: '36mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/host-info', (req, res) => {
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const base = PUBLIC_URL || `${protocol}://${req.get('host')}`;
  res.json({ ok: true, publicUrl: base, hosting: 'Blender Party Cloud' });
});
app.use('/uploads', express.static(uploadDir, { fallthrough: false, maxAge: '1h' }));

const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const token = () => crypto.randomBytes(24).toString('hex');
const clean = (s, n = 32) => String(s || '').trim().slice(0, n);
const normalize = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ');
const publicRoom = r => ({
  code: r.code,
  hostId: r.hostId,
  settings: r.settings,
  players: [...r.players.values()].map(p => ({ id: p.id, name: p.name, score: p.score, connected: p.connected || p.addonConnected, solved: !!p.solved })),
  phase: r.phase, round: r.round, totalRounds: r.settings.rounds,
  currentModelIndex: r.currentModelIndex,
  models: r.models.map(m => ({ id: m.id, playerName: m.playerName, fileName: m.fileName, url: m.url })),
  currentModel: r.models[r.currentModelIndex] ? { id: r.models[r.currentModelIndex].id, playerName: r.models[r.currentModelIndex].playerName, url: r.models[r.currentModelIndex].url } : null,
  deadlines: r.deadlines
});
function emitRoom(r) { io.to(r.code).emit('room:update', publicRoom(r)); }
function playerFor(r, socket) { return r && r.players.get(socket.id); }
function clearRoomTimers(r) { clearTimeout(r.modelTimer); clearTimeout(r.guessTimer); clearTimeout(r.nextTimer); }
function deleteRoom(r, reason = 'O dono encerrou a sala.') {
  if (!r || !rooms.has(r.code)) return;
  clearRoomTimers(r);
  io.to(r.code).emit('room:closed', { reason });
  for (const m of r.models || []) {
    if (m.url && m.url.startsWith('/uploads/')) {
      try { fs.unlinkSync(path.join(uploadDir, path.basename(m.url))); } catch (_) {}
    }
  }
  for (const p of r.players.values()) {
    if (p.upload?.url) { try { fs.unlinkSync(path.join(uploadDir, path.basename(p.upload.url))); } catch (_) {} }
  }
  rooms.delete(r.code);
}
function broadcastPrompt(r, p) {
  // Private: the prompt is never included in room:update or sent to other players.
  io.to(p.id).emit('prompt', { prompt: p.prompt, round: r.round, modelingSeconds: r.settings.modelingSeconds });
}
function pickWords(r) {
  const players = [...r.players.values()].filter(p => p.connected || p.addonConnected);
  const submittedWords = [...new Set(r.words)].sort(() => Math.random() - 0.5);
  const fallback = ['dragão', 'espada', 'castelo', 'cachorro', 'foguete', 'robô', 'árvore', 'coroa', 'barco', 'fantasma', 'computador', 'vulcão'];
  const fallbackWords = [...fallback].sort(() => Math.random() - 0.5);
  const assigned = new Set();
  players.forEach(p => {
    // Prefer a submitted theme, but avoid assigning a player's own suggestion when another word exists.
    let word = submittedWords.find(w => w !== p.word && !assigned.has(w));
    if (!word) word = fallbackWords.find(w => w !== p.word && !assigned.has(w));
    if (!word) word = submittedWords.find(w => !assigned.has(w));
    if (!word) word = fallbackWords.find(w => !assigned.has(w)) || fallback[0];
    p.prompt = word; assigned.add(word); p.submitted = false; p.solved = false; p.lastGuessAt = 0; p.upload = null;
  });
}
function startModeling(r) {
  // Remove previous-round model files before replacing the model list.
  for (const oldModel of r.models || []) {
    if (oldModel.url && oldModel.url.startsWith('/uploads/')) {
      try { fs.unlinkSync(path.join(uploadDir, path.basename(oldModel.url))); } catch (_) {}
    }
  }
  r.phase = 'modeling'; r.round += 1; r.models = []; r.currentModelIndex = -1; r.endingModeling = false;
  pickWords(r);
  r.deadlines = { modeling: Date.now() + r.settings.modelingSeconds * 1000, guessing: null };
  for (const p of r.players.values()) if (p.connected) broadcastPrompt(r, p);
  emitRoom(r);
  clearTimeout(r.modelTimer);
  // Keep a short upload grace window after the visible deadline so one-second addon polling can finish its GLB POST.
  r.modelTimer = setTimeout(() => finishModeling(r), r.settings.modelingSeconds * 1000 + 5000);
}
function finishModeling(r) {
  if (r.phase !== 'modeling') return;
  clearTimeout(r.modelTimer);
  r.phase = 'guessing'; r.deadlines.modeling = null; r.endingModeling = false;
  r.models = [...r.players.values()].filter(p => p.upload).map(p => ({
    id: crypto.randomUUID(), playerId: p.id, playerName: p.name, prompt: p.prompt,
    fileName: p.upload.fileName, url: p.upload.url, solvedPlayers: [], wrongCount: 0
  }));
  r.currentModelIndex = 0;
  if (!r.models.length) return finishRound(r);
  showCurrentModel(r);
}
function showCurrentModel(r) {
  if (r.currentModelIndex >= r.models.length) return finishRound(r);
  const m = r.models[r.currentModelIndex];
  r.phase = 'guessing'; r.deadlines.guessing = Date.now() + r.settings.guessingSeconds * 1000;
  // Correct prompt is deliberately withheld until reveal.
  emitRoom(r);
  io.to(r.code).emit('model:show', { id: m.id, playerId: m.playerId, playerName: m.playerName, url: m.url, seconds: r.settings.guessingSeconds });
  clearTimeout(r.guessTimer);
  r.guessTimer = setTimeout(() => revealAndNext(r), r.settings.guessingSeconds * 1000);
}
function revealAndNext(r) {
  const m = r.models[r.currentModelIndex];
  if (!m) return;
  io.to(r.code).emit('model:reveal', { id: m.id, prompt: m.prompt, playerName: m.playerName });
  r.currentModelIndex++;
  r.nextTimer = setTimeout(() => showCurrentModel(r), 1800);
}
function finishRound(r) {
  r.phase = 'round-end'; r.deadlines.guessing = null;
  io.to(r.code).emit('round:end', { round: r.round, scores: [...r.players.values()].map(p => ({ name: p.name, score: p.score })) });
  emitRoom(r);
}
function safeFileName(name) { return clean(name, 100).replace(/[^a-zA-Z0-9._-]/g, '_') || 'model.glb'; }
function saveUpload(r, p, fileName, data) {
  if (r.phase !== 'modeling' || p.submitted) return { ok: false, error: 'Envio não permitido nesta fase.' };
  const prefix = 'data:model/gltf-binary;base64,';
  if (typeof data !== 'string' || !data.startsWith(prefix)) return { ok: false, error: 'Arquivo GLB inválido.' };
  const raw = data.slice(prefix.length);
  if (raw.length > 35 * 1024 * 1024) return { ok: false, error: 'Arquivo maior que 25 MB.' };
  const bytes = Buffer.from(raw, 'base64');
  if (!bytes.length || bytes.length > 25 * 1024 * 1024 || bytes.toString('ascii', 0, 4) !== 'glTF') return { ok: false, error: 'GLB inválido ou maior que 25 MB.' };
  const file = safeFileName(fileName).replace(/\.glb$/i, '') + '-' + crypto.randomBytes(4).toString('hex') + '.glb';
  fs.writeFileSync(path.join(uploadDir, file), bytes);
  p.upload = { fileName: file, url: '/uploads/' + file };
  p.submitted = true;
  return { ok: true };
}
function maybeFinishUploads(r) {
  const active = [...r.players.values()].filter(p => p.connected || p.addonConnected);
  if (active.length && active.every(p => p.submitted)) { clearTimeout(r.modelTimer); finishModeling(r); }
}
function playerByToken(r, secret) {
  if (!r || typeof secret !== 'string' || secret.length < 20) return null;
  return [...r.players.values()].find(p => p.addonToken === secret) || null;
}

io.on('connection', socket => {
  socket.on('room:create', ({ name, settings }, cb) => {
    let c = code(); while (rooms.has(c)) c = code();
    const r = {
      code: c, hostId: socket.id,
      settings: {
        modelingSeconds: Math.max(60, Math.min(600, Number(settings?.modelingSeconds) || 300)),
        guessingSeconds: Math.max(15, Math.min(600, Number(settings?.guessingSeconds) || 180)),
        rounds: Math.max(1, Math.min(20, Number(settings?.rounds) || 5)),
        allowPlayerWords: settings?.allowPlayerWords !== false,
        allowWireframe: settings?.allowWireframe !== false,
        themeList: Array.isArray(settings?.themeList) ? settings.themeList.map(x => clean(x, 40)).filter(Boolean).slice(0, 200) : []
      }, players: new Map(), words: [], phase: 'lobby', round: 0, models: [], currentModelIndex: -1,
      deadlines: { modeling: null, guessing: null }, endingModeling: false
    };
    rooms.set(c, r); socket.join(c);
    const p = { id: socket.id, name: clean(name) || 'Host', score: 0, connected: true, addonConnected: false, addonToken: token(), word: null, prompt: null, upload: null, submitted: false, solved: false, lastGuessAt: 0 };
    r.players.set(socket.id, p);
    cb?.({ ok: true, code: c, room: publicRoom(r), addonToken: p.addonToken });
    emitRoom(r);
  });
  socket.on('room:join', ({ code: c, name }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r) return cb?.({ ok: false, error: 'Sala não encontrada.' });
    if (r.phase !== 'lobby' && r.phase !== 'round-end') return cb?.({ ok: false, error: 'A partida já começou.' });
    const p = { id: socket.id, name: clean(name) || 'Player', score: 0, connected: true, addonConnected: false, addonToken: token(), word: null, prompt: null, upload: null, submitted: false, solved: false, lastGuessAt: 0 };
    r.players.set(socket.id, p); socket.join(r.code);
    cb?.({ ok: true, room: publicRoom(r), addonToken: p.addonToken }); emitRoom(r);
  });
  socket.on('word:add', ({ code: c, word }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase()); const p = playerFor(r, socket); const w = clean(word, 40);
    if (!p || !r.settings.allowPlayerWords || !w || r.phase !== 'lobby') return cb?.({ ok: false, error: 'Não foi possível adicionar o tema.' });
    p.word = w; if (!r.words.includes(w)) r.words.push(w); cb?.({ ok: true }); emitRoom(r);
  });
  socket.on('host:settings', ({ code: c, settings = {} }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r || r.hostId !== socket.id || r.phase !== 'lobby') return cb?.({ ok: false, error: 'Somente o dono pode alterar as configurações no lobby.' });
    for (const k of ['modelingSeconds', 'guessingSeconds', 'rounds']) if (settings[k] !== undefined) r.settings[k] = Math.max(k === 'rounds' ? 1 : (k === 'guessingSeconds' ? 15 : 60), Math.min(k === 'rounds' ? 20 : 600, Number(settings[k]) || r.settings[k]));
    if (settings.allowPlayerWords !== undefined) r.settings.allowPlayerWords = !!settings.allowPlayerWords;
    if (settings.allowWireframe !== undefined) r.settings.allowWireframe = !!settings.allowWireframe;
    if (Array.isArray(settings.themeList)) r.settings.themeList = settings.themeList.map(x => clean(x, 40)).filter(Boolean).slice(0, 200);
    cb?.({ ok: true }); emitRoom(r);
  });
  socket.on('host:start', ({ code: c }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r || r.hostId !== socket.id || !['lobby', 'round-end'].includes(r.phase)) return cb?.({ ok: false, error: 'Não é possível iniciar agora.' });
    if (r.round >= r.settings.rounds) return cb?.({ ok: false, error: 'Todas as rodadas terminaram.' });
    r.words = [...new Set([...(r.settings.themeList || []), ...[...r.players.values()].map(p => p.word).filter(Boolean)])];
    startModeling(r); cb?.({ ok: true });
  });
  socket.on('host:finish-modeling', ({ code: c }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r || r.hostId !== socket.id || r.phase !== 'modeling') return cb?.({ ok: false, error: 'Não é possível encerrar a modelagem agora.' });
    r.endingModeling = true; r.deadlines.modeling = Date.now();
    io.to(r.code).emit('modeling:finish-request');
    // Add-ons poll the state and upload automatically. Do not discard pending submissions.
    clearTimeout(r.modelTimer);
    r.modelTimer = setTimeout(() => finishModeling(r), 20000);
    cb?.({ ok: true }); emitRoom(r);
  });
  socket.on('host:next', ({ code: c }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r || r.hostId !== socket.id || r.phase !== 'round-end') return cb?.({ ok: false, error: 'Apenas o dono pode avançar.' });
    if (r.round >= r.settings.rounds) return cb?.({ ok: false, error: 'Partida concluída.' });
    startModeling(r); cb?.({ ok: true });
  });
  socket.on('room:close', ({ code: c }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase());
    if (!r || r.hostId !== socket.id) return cb?.({ ok: false, error: 'Somente o dono pode encerrar a sala.' });
    cb?.({ ok: true }); deleteRoom(r, 'O dono encerrou a sala.');
  });
  socket.on('model:upload', ({ code: c, fileName, data }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase()); const p = playerFor(r, socket);
    if (!r || !p) return cb?.({ ok: false, error: 'Jogador não encontrado.' });
    const result = saveUpload(r, p, fileName, data); cb?.(result);
    if (result.ok) { emitRoom(r); maybeFinishUploads(r); }
  });
  socket.on('guess:submit', ({ code: c, guess }, cb) => {
    const r = rooms.get(clean(c, 8).toUpperCase()); const p = playerFor(r, socket); const m = r?.models[r.currentModelIndex];
    if (!r || !p || r.phase !== 'guessing' || !m || m.playerId === p.id || m.solvedPlayers.includes(p.id)) return cb?.({ ok: false, error: 'Você não pode responder este modelo.' });
    if (Date.now() - (p.lastGuessAt || 0) < 900) return cb?.({ ok: false, error: 'Espere um instante antes de tentar novamente.' });
    const text = clean(guess, 60); if (!text) return cb?.({ ok: false, error: 'Digite uma resposta.' });
    p.lastGuessAt = Date.now();
    const correct = normalize(text) === normalize(m.prompt);
    if (correct) {
      m.solvedPlayers.push(p.id); p.score += 10; p.solved = true;
      // Only the solver receives their own correct text. Other players only learn who solved it.
      socket.emit('guess:private-result', { text, correct: true, score: p.score });
      io.to(r.code).except(socket.id).emit('guess:solved', { playerName: p.name });
    } else {
      p.score -= 2; m.wrongCount += 1;
      io.to(r.code).emit('guess:chat', { playerName: p.name, text, correct: false });
      cb?.({ ok: true, correct: false, score: p.score });
    }
    if (correct) cb?.({ ok: true, correct: true, score: p.score });
    emitRoom(r);
  });
  socket.on('disconnect', () => {
    for (const r of rooms.values()) {
      const p = r.players.get(socket.id);
      if (!p) continue;
      if (r.hostId === socket.id) { deleteRoom(r, 'O dono saiu. A sala foi encerrada.'); break; }
      p.connected = false; emitRoom(r);
    }
  });
});

// Blender add-on API: each browser player receives a private token. Nicknames are not used as identity.
app.post('/api/addon/connect', (req, res) => {
  const c = clean(req.body.code, 8).toUpperCase(); const r = rooms.get(c); const p = playerByToken(r, req.body.token);
  if (!r || !p) return res.status(401).json({ ok: false, error: 'Código ou chave do addon inválidos.' });
  p.addonConnected = true; res.json({ ok: true, playerId: p.id }); emitRoom(r);
});
app.get('/api/addon/state', (req, res) => {
  const c = clean(req.query.code, 8).toUpperCase(); const r = rooms.get(c); const p = playerByToken(r, req.query.token);
  if (!r || !p) return res.status(401).json({ ok: false, error: 'Sessão do addon não encontrada.' });
  const modeling = r.phase === 'modeling' && p.prompt && !p.submitted;
  res.json({ ok: true, phase: r.phase, prompt: modeling ? p.prompt : '', deadline: r.deadlines?.modeling || null, submitNow: !!(modeling && r.endingModeling) });
});
app.post('/api/addon/upload', (req, res) => {
  const c = clean(req.body.code, 8).toUpperCase(); const r = rooms.get(c); const p = playerByToken(r, req.body.token);
  if (!r || !p) return res.status(401).json({ ok: false, error: 'Sessão do addon não encontrada.' });
  const result = saveUpload(r, p, req.body.fileName, req.body.data);
  if (!result.ok) return res.status(400).json(result);
  res.json(result); emitRoom(r); maybeFinishUploads(r);
});

server.listen(PORT, '0.0.0.0', () => console.log(`Blender Party online na porta ${PORT}`));
