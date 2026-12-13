'use strict';
require('dotenv').config();
const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');
const { CURRICULUM } = require('./lib/curriculum');
const ASSESSMENT = require('./content/assessment-bank.json');
const READING = require('./content/reading-bank.json');
const FEATURED = require('./content/featured-lessons.json');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const APP_BASE_URL = String(process.env.APP_BASE_URL || '').replace(/\/+$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const TELEGRAM_CLIENT_ID = process.env.TELEGRAM_CLIENT_ID || '';
const TELEGRAM_CLIENT_SECRET = process.env.TELEGRAM_CLIENT_SECRET || '';
const DB_READY = Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY);
const TELEGRAM_READY = Boolean(TELEGRAM_CLIENT_ID && TELEGRAM_CLIENT_SECRET && SESSION_SECRET);

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(function parseCookies(req, res, next) {
  req.cookies = Object.create(null);
  const rawCookies = req.headers.cookie || '';
  rawCookies.split(';').forEach(function (part) {
    const separator = part.indexOf('=');
    if (separator < 0) return;
    try {
      const key = decodeURIComponent(part.slice(0, separator).trim());
      const value = decodeURIComponent(part.slice(separator + 1).trim());
      if (key) req.cookies[key] = value;
    } catch (_) {}
  });
  next();
});
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 240, standardHeaders: 'draft-8', legacyHeaders: false }));
app.use(function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

function b64url(value) { return Buffer.from(value).toString('base64url'); }
function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function signObject(value) {
  const payload = b64url(JSON.stringify(value));
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + signature;
}
function verifyObject(token) {
  if (!SESSION_SECRET || !token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(parts[0]).digest('base64url');
  if (!safeEqual(expected, parts[1])) return null;
  try {
    const value = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!value || !value.exp || value.exp < Math.floor(Date.now() / 1000)) return null;
    return value;
  } catch (_) { return null; }
}
function cookieOptions(maxAge) {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: maxAge };
}
function getBaseUrl(req) { return APP_BASE_URL || (req.protocol + '://' + req.get('host')); }
function requireDatabase(res) {
  if (DB_READY) return true;
  res.status(503).json({ ok: false, error: 'database_not_configured' });
  return false;
}
function requireSession(req, res, next) {
  if (!SESSION_SECRET) return res.status(503).json({ ok: false, error: 'session_not_configured' });
  const data = verifyObject(req.cookies && req.cookies.session);
  if (!data || !data.sub) return res.status(401).json({ ok: false, error: 'not_authorized' });
  req.userId = String(data.sub);
  next();
}

async function dbRequest(resource, options) {
  if (!DB_READY) throw new Error('Supabase is not configured');
  const opts = options || {};
  const headers = {
    apikey: SUPABASE_SECRET_KEY,
    'Content-Type': 'application/json'
  };
  if (opts.prefer) headers.Prefer = opts.prefer;
  const response = await fetch(SUPABASE_URL + '/rest/v1/' + resource, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let result = null;
  if (raw) {
    try { result = JSON.parse(raw); } catch (_) { result = raw; }
  }
  if (!response.ok) {
    const message = result && (result.message || result.error || result.hint);
    throw new Error('Supabase ' + response.status + ': ' + (message || raw || 'request failed'));
  }
  return result;
}
async function getProfile(userId) {
  const rows = await dbRequest('profiles?id=eq.' + encodeURIComponent(userId) + '&select=*');
  return Array.isArray(rows) ? (rows[0] || null) : null;
}
async function updateProfile(userId, patch) {
  const rows = await dbRequest('profiles?id=eq.' + encodeURIComponent(userId), {
    method: 'PATCH', body: patch, prefer: 'return=representation'
  });
  return Array.isArray(rows) ? (rows[0] || null) : null;
}

function randomString(bytes) { return crypto.randomBytes(bytes || 32).toString('base64url'); }
function sha256Base64Url(value) { return crypto.createHash('sha256').update(value).digest('base64url'); }
let jwksCache = { expiresAt: 0, keys: [] };
async function getTelegramJwks() {
  if (jwksCache.expiresAt > Date.now() && jwksCache.keys.length) return jwksCache.keys;
  const response = await fetch('https://oauth.telegram.org/.well-known/jwks.json', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Telegram signing keys unavailable');
  const payload = await response.json();
  jwksCache = { keys: Array.isArray(payload.keys) ? payload.keys : [], expiresAt: Date.now() + 60 * 60 * 1000 };
  return jwksCache.keys;
}
async function verifyTelegramIdToken(idToken, expectedNonce) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Invalid Telegram ID token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Telegram signing algorithm');
  const keys = await getTelegramJwks();
  const jwk = keys.find(function (key) { return key.kid === header.kid && key.kty === 'RSA'; });
  if (!jwk) { jwksCache.expiresAt = 0; throw new Error('Telegram signing key not found'); }
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const valid = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, Buffer.from(parts[2], 'base64url'));
  if (!valid) throw new Error('Telegram ID token signature is invalid');
  const now = Math.floor(Date.now() / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud || '')];
  if (claims.iss !== 'https://oauth.telegram.org') throw new Error('Unexpected Telegram issuer');
  if (!audience.includes(String(TELEGRAM_CLIENT_ID))) throw new Error('Unexpected Telegram audience');
  if (!claims.exp || Number(claims.exp) <= now) throw new Error('Telegram ID token has expired');
  if (claims.iat && Number(claims.iat) > now + 60) throw new Error('Telegram ID token is not yet valid');
  if (!claims.nonce || !safeEqual(claims.nonce, expectedNonce)) throw new Error('Telegram nonce mismatch');
  if (!claims.sub && !claims.id) throw new Error('Telegram user identifier is missing');
  return claims;
}


function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}
function makePasswordHash(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return 'scrypt$16384$8$1
  res.json({ ok: true, databaseReady: DB_READY, authReady: DB_READY && Boolean(SESSION_SECRET), appName: 'English Study' });
});
app.get('/auth/telegram/start', function (req, res) {
  if (!TELEGRAM_READY) return res.status(503).send('Telegram login is not configured. Add Telegram Client ID, Client Secret and SESSION_SECRET in the service environment.');
  const state = randomString(24);
  const nonce = randomString(24);
  const verifier = randomString(48);
  res.cookie('telegram_flow', signObject({
    state: state, nonce: nonce, verifier: verifier,
    createdAt: Date.now(), exp: Math.floor(Date.now() / 1000) + 600
  }), cookieOptions(10 * 60 * 1000));
  const url = new URL('https://oauth.telegram.org/auth');
  url.searchParams.set('client_id', TELEGRAM_CLIENT_ID);
  url.searchParams.set('redirect_uri', getBaseUrl(req) + '/auth/telegram/callback');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', sha256Base64Url(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});
app.get('/auth/telegram/callback', async function (req, res) {
  try {
    if (!TELEGRAM_READY) return res.status(503).send('Telegram Login is not configured.');
    if (!requireDatabase(res)) return;
    const flow = verifyObject(req.cookies && req.cookies.telegram_flow);
    res.clearCookie('telegram_flow', cookieOptions(0));
    if (!flow || !safeEqual(flow.state, req.query.state || '') || !req.query.code) {
      return res.status(400).send('Telegram sign-in could not be verified. Please start again.');
    }
    const redirectUri = getBaseUrl(req) + '/auth/telegram/callback';
    const tokenResponse = await fetch('https://oauth.telegram.org/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(String(TELEGRAM_CLIENT_ID) + ':' + String(TELEGRAM_CLIENT_SECRET)).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: redirectUri,
        client_id: String(TELEGRAM_CLIENT_ID),
        code_verifier: flow.verifier
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.id_token) throw new Error('Telegram authorization code exchange failed');
    const claims = await verifyTelegramIdToken(tokens.id_token, flow.nonce);
    const telegramId = String(claims.sub || claims.id);
    const fullName = String(claims.name || '').trim();
    const firstName = String(claims.given_name || fullName.split(' ')[0] || '').trim();
    const lastName = String(claims.family_name || fullName.split(' ').slice(1).join(' ') || '').trim();
    if (flow.mode === 'link') {
      const session = verifyObject(req.cookies && req.cookies.session);
      if (!session || String(session.sub) !== String(flow.userId)) {
        return res.status(401).send('Сессия истекла. Войдите на сайт и повторите привязку.');
      }
      const linkedRows = await dbRequest('profiles?telegram_id=eq.' + encodeURIComponent(telegramId) + '&select=id');
      if (Array.isArray(linkedRows) && linkedRows.some(function (row) { return String(row.id) !== String(flow.userId); })) {
        return res.status(409).send('Этот Telegram уже привязан к другому аккаунту.');
      }
      await updateProfile(flow.userId, {
        telegram_id:telegramId, telegram_username:claims.preferred_username || null,
        telegram_name:fullName || null, updated_at:new Date().toISOString()
      });
      return res.redirect('/?telegram=linked');
    }
    return res.status(400).send('Telegram используется только для привязки к существующему аккаунту.');
    const profileRows = await dbRequest('profiles?on_conflict=telegram_id', {
      method: 'POST',
      body: {
        telegram_id: telegramId,
        telegram_username: claims.preferred_username || null,
        telegram_name: fullName || null,
        first_name: firstName || null,
        last_name: lastName || null,
        picture_url: claims.picture || null,
        last_login_at: new Date().toISOString()
      },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile || !profile.id) throw new Error('Could not create the learning profile');
    res.cookie('session', signObject({
      sub: profile.id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
    }), cookieOptions(30 * 24 * 60 * 60 * 1000));
    res.redirect('/');
  } catch (error) {
    console.error('[telegram-auth]', error.message);
    res.status(401).send('Telegram sign-in failed. Please return to the site and try again.');
  }
});

app.post('/api/auth/logout', function (req, res) {
  res.clearCookie('session', cookieOptions(0));
  res.json({ ok: true });
});
app.get('/api/me', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile) return res.status(404).json({ ok: false, error: 'profile_not_found' });
    res.json({ ok: true, profile: profile });
  } catch (error) {
    console.error('[profile]', error.message);
    res.status(503).json({ ok: false, error: 'profile_unavailable' });
  }
});
app.post('/api/profile', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const firstName = String(req.body.firstName || '').trim().slice(0, 80);
    const lastName = String(req.body.lastName || '').trim().slice(0, 80);
    const birthDate = String(req.body.birthDate || '').trim();
    if (!firstName || !lastName) return res.status(400).json({ ok: false, error: 'Введите имя и фамилию.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return res.status(400).json({ ok: false, error: 'Укажите дату рождения.' });
    const parsed = new Date(birthDate + 'T00:00:00Z');
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate ||
        parsed > new Date() || parsed < new Date('1900-01-01T00:00:00Z')) {
      return res.status(400).json({ ok: false, error: 'Проверьте дату рождения.' });
    }
    const updated = await updateProfile(req.userId, {
      first_name: firstName, last_name: lastName, date_of_birth: birthDate,
      profile_completed: true, updated_at: new Date().toISOString()
    });
    res.json({ ok: true, profile: updated });
  } catch (error) {
    console.error('[profile-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить профиль.' });
  }
});

function shuffle(items) {
  const array = items.slice();
  for (let i = array.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const temp = array[i]; array[i] = array[j]; array[j] = temp;
  }
  return array;
}
function pick(pool, count) { return shuffle(pool || []).slice(0, count); }
function randomizeQuestion(question) {
  const indexed = question.options.map(function (option, index) { return { option: option, index: index }; });
  const shuffled = shuffle(indexed);
  return Object.assign({}, question, {
    options: shuffled.map(function (item) { return item.option; }),
    correctIndex: shuffled.findIndex(function (item) { return item.index === question.correctIndex; })
  });
}
function selectByLevel(pool, counts) {
  const selected = [];
  Object.keys(counts).forEach(function (level) {
    selected.push.apply(selected, pick((pool || []).filter(function (item) { return item.level === level; }), counts[level]));
  });
  return selected;
}
function makeAssessment() {
  const questions = [];
  questions.push.apply(questions, selectByLevel(ASSESSMENT.grammar, { A1: 4, A2: 4, B1: 4, B2: 4, C1: 4 }));
  questions.push.apply(questions, selectByLevel(ASSESSMENT.vocabulary, { A1: 3, A2: 3, B1: 3, B2: 3, C1: 3 }));
  const lower = pick(READING.passages.filter(function (p) { return p.level === 'A1' || p.level === 'A2'; }), 1);
  const upper = pick(READING.passages.filter(function (p) { return p.level === 'B1' || p.level === 'B2' || p.level === 'C1'; }), 1);
  lower.concat(upper).forEach(function (passage) {
    pick(passage.questions, 4).forEach(function (question) {
      questions.push(Object.assign({}, question, { level: passage.level, category: 'reading', passageTitle: passage.title, passage: passage.text }));
    });
  });
  return shuffle(questions).map(randomizeQuestion);
}
function publicQuestion(question) {
  return {
    id: question.id, category: question.category, level: question.level,
    topic: question.topic || '', prompt: question.prompt, options: question.options,
    passageTitle: question.passageTitle || null, passage: question.passage || null
  };
}
function scoreAssessment(questions, answers) {
  const categories = {
    grammar: { correct: 0, total: 0 },
    vocabulary: { correct: 0, total: 0 },
    reading: { correct: 0, total: 0 }
  };
  const levels = {};
  const wrongTopics = {};
  let correctTotal = 0;
  questions.forEach(function (question) {
    const category = categories[question.category];
    const correct = Number(answers[question.id]) === question.correctIndex;
    if (category) {
      category.total++;
      if (correct) { category.correct++; correctTotal++; }
      else { const topic = question.topic || 'Общая грамматика'; wrongTopics[topic] = (wrongTopics[topic] || 0) + 1; }
    }
    const level = question.level || 'A1';
    if (!levels[level]) levels[level] = { correct: 0, total: 0 };
    levels[level].total++;
    if (correct) levels[level].correct++;
  });
  const skillScores = {};
  Object.keys(categories).forEach(function (name) {
    const row = categories[name];
    skillScores[name] = row.total ? Math.round(row.correct / row.total * 100) : 0;
  });
  const byLevel = {};
  Object.keys(levels).forEach(function (name) {
    byLevel[name] = levels[name].total ? Math.round(levels[name].correct / levels[name].total * 100) : 0;
  });
  const ordered = ['A1', 'A2', 'B1', 'B2', 'C1'];
  let level = 'A1';
  for (let i = 0; i < ordered.length; i++) {
    const current = byLevel[ordered[i]];
    const previous = i === 0 ? 100 : byLevel[ordered[i - 1]];
    const threshold = i < 2 ? 60 : 55;
    if (current !== undefined && previous >= 55 && current >= threshold) level = ordered[i];
    else break;
  }
  const weakTopics = Object.keys(wrongTopics).sort(function (a, b) {
    return wrongTopics[b] - wrongTopics[a] || a.localeCompare(b);
  }).slice(0, 8);
  return {
    level: level, overall: Math.round(correctTotal / questions.length * 100),
    skillScores: skillScores, levelScores: byLevel, weakTopics: weakTopics,
    totalQuestions: questions.length, correctAnswers: correctTotal
  };
}

app.post('/api/assessment/start', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile || !profile.profile_completed) return res.status(409).json({ ok: false, error: 'profile_incomplete' });
    await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) + '&status=eq.in_progress', {
      method: 'PATCH', body: { status: 'abandoned' }, prefer: 'return=minimal'
    });
    const questions = makeAssessment();
    if (questions.length < 20) return res.status(503).json({ ok: false, error: 'assessment_bank_incomplete' });
    const attemptId = crypto.randomUUID();
    await dbRequest('assessment_attempts', {
      method: 'POST',
      body: { id: attemptId, user_id: req.userId, status: 'in_progress', question_set: questions, started_at: new Date().toISOString() },
      prefer: 'return=minimal'
    });
    res.json({ ok: true, attemptId: attemptId, total: questions.length, questions: questions.map(publicQuestion) });
  } catch (error) {
    console.error('[assessment-start]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось начать диагностику.' });
  }
});
app.post('/api/assessment/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    if (attempt.status === 'completed' && attempt.result) return res.json({ ok: true, result: attempt.result });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const questions = Array.isArray(attempt.question_set) ? attempt.question_set : [];
    const result = scoreAssessment(questions, answers);
    const completedAt = new Date().toISOString();
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: answers, result: result, status: 'completed', completed_at: completedAt },
      prefer: 'return=minimal'
    });
    await updateProfile(req.userId, {
      level: result.level, skill_scores: result.skillScores, level_scores: result.levelScores,
      weak_topics: result.weakTopics, last_assessment_at: completedAt, updated_at: completedAt
    });
    res.json({ ok: true, result: result });
  } catch (error) {
    console.error('[assessment-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результаты диагностики.' });
  }
});

app.get('/api/assessment/current', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.in_progress&select=id,question_set,answers,started_at&order=started_at.desc&limit=1');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.json({ ok: true, current: null });
    res.json({
      ok: true,
      current: {
        attemptId: attempt.id,
        questions: (attempt.question_set || []).map(publicQuestion),
        answers: attempt.answers || {},
        startedAt: attempt.started_at
      }
    });
  } catch (error) {
    console.error('[assessment-current]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось восстановить диагностику.' });
  }
});

app.post('/api/assessment/:id/save', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=id,status,question_set');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt || attempt.status !== 'in_progress') return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    const incoming = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const allowed = {};
    (attempt.question_set || []).forEach(function (question) {
      const value = incoming[question.id];
      if (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < question.options.length) {
        allowed[question.id] = Number(value);
      }
    });
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: allowed }, prefer: 'return=minimal'
    });
    res.json({ ok: true, saved: Object.keys(allowed).length });
  } catch (error) {
    console.error('[assessment-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить ответы.' });
  }
});

app.get('/api/assessment/latest', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.completed&select=id,result,completed_at&order=completed_at.desc&limit=1');
    res.json({ ok: true, latest: Array.isArray(rows) ? (rows[0] || null) : null });
  } catch (error) {
    console.error('[assessment-latest]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить результаты.' });
  }
});

const LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
function findUnit(unitId) {
  for (const level of LEVEL_ORDER) {
    const book = CURRICULUM[level];
    if (!book || !Array.isArray(book.units)) continue;
    const unit = book.units.find(function (item) { return item.id === unitId; });
    if (unit) return { unit: unit, level: level, book: book.book };
  }
  return null;
}
app.get('/api/curriculum', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    const level = String(req.query.level || (profile && profile.level) || 'A1').toUpperCase();
    if (!CURRICULUM[level]) return res.status(404).json({ ok: false, error: 'level_not_found' });
    const units = [];
    LEVEL_ORDER.forEach(function (code) {
      if (!CURRICULUM[code]) return;
      (CURRICULUM[code].units || []).forEach(function (unit) {
        units.push(Object.assign({ level: code, book: CURRICULUM[code].book }, unit));
      });
    });
    const progressRows = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) + '&select=lesson_id,status,best_score,attempts');
    res.json({ ok: true, level: level, units: units, progress: Array.isArray(progressRows) ? progressRows : [] });
  } catch (error) {
    console.error('[curriculum]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить программу.' });
  }
});
app.get('/api/lesson/:id', requireSession, function (req, res) {
  const found = findUnit(req.params.id);
  if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
  res.json({ ok: true, level: found.level, book: found.book, unit: found.unit, detail: FEATURED[req.params.id] || null });
});
app.post('/api/lesson/:id/complete', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const found = findUnit(req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
    const correct = Math.max(0, Number(req.body.correct) || 0);
    const total = Math.max(1, Number(req.body.total) || 1);
    const score = Math.min(100, Math.round(correct / total * 100));
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent(req.params.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId, lesson_id: req.params.id, level: found.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score, best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, status: score >= 80 ? 'mastered' : 'practicing' });
  } catch (error) {
    console.error('[lesson-complete]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить прогресс.' });
  }
});


app.get('/api/reading/:id', requireSession, function (req, res) {
  const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
  if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
  res.json({
    ok: true,
    passage: {
      id: passage.id,
      level: passage.level,
      title: passage.title,
      text: passage.text,
      vocabulary: passage.vocabulary || [],
      questions: (passage.questions || []).map(function (question) {
        return { id: question.id, topic: question.topic, prompt: question.prompt, options: question.options };
      })
    }
  });
});

app.post('/api/reading/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
    if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    let correct = 0;
    const details = (passage.questions || []).map(function (question) {
      const isCorrect = Number(answers[question.id]) === question.correctIndex;
      if (isCorrect) correct++;
      return {
        id: question.id,
        correct: isCorrect,
        answer: question.options[question.correctIndex],
        explanation: question.explanation
      };
    });
    const total = (passage.questions || []).length || 1;
    const score = Math.round(correct / total * 100);
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent('reading:' + passage.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId,
        lesson_id: 'reading:' + passage.id,
        level: passage.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score,
        best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, correct: correct, total: total, items: details });
  } catch (error) {
    console.error('[reading-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результат чтения.' });
  }
});

app.get('/api/reading', requireSession, function (req, res) {
  res.json({ ok: true, passages: READING.passages.map(function (passage) {
    return { id: passage.id, level: passage.level, title: passage.title, text: passage.text, vocabulary: passage.vocabulary || [] };
  }) });
});
app.get('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('vocabulary_items?user_id=eq.' + encodeURIComponent(req.userId) +
      '&select=id,word,translation,example,due_at,interval_days,repetitions&order=due_at.asc');
    res.json({ ok: true, items: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error('[vocabulary]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить словарь.' });
  }
});
app.post('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const word = String(req.body.word || '').trim().slice(0, 100);
    const translation = String(req.body.translation || '').trim().slice(0, 200);
    const example = String(req.body.example || '').trim().slice(0, 500);
    if (!word || !translation) return res.status(400).json({ ok: false, error: 'Заполните слово и перевод.' });
    const rows = await dbRequest('vocabulary_items?on_conflict=user_id,word', {
      method: 'POST',
      body: { user_id: req.userId, word: word, translation: translation, example: example || null, due_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    res.json({ ok: true, item: Array.isArray(rows) ? rows[0] : null });
  } catch (error) {
    console.error('[vocabulary-add]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось добавить слово.' });
  }
});
app.post('/api/vocabulary/:id/review', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const quality = Math.max(0, Math.min(5, Number(req.body.quality) || 0));
    const rows = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const card = Array.isArray(rows) ? rows[0] : null;
    if (!card) return res.status(404).json({ ok: false, error: 'word_not_found' });
    let repetitions = Number(card.repetitions) || 0;
    let interval = Number(card.interval_days) || 0;
    let ease = Number(card.ease_factor) || 2.5;
    if (quality < 3) { repetitions = 0; interval = 1; }
    else {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 6;
      else interval = Math.max(1, Math.round(interval * ease));
      repetitions++;
    }
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
    const dueAt = new Date(Date.now() + interval * 86400000).toISOString();
    const updated = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId), {
      method: 'PATCH',
      body: { repetitions: repetitions, interval_days: interval, ease_factor: ease, due_at: dueAt, last_reviewed_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    res.json({ ok: true, item: Array.isArray(updated) ? updated[0] : null });
  } catch (error) {
    console.error('[vocabulary-review]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить повторение.' });
  }
});

app.get('/health', function (req, res) {
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY });
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use(function (req, res) { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.use(function errorHandler(error, req, res, next) {
  console.error('[server]', error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ ok: false, error: 'internal_error' });
});

app.listen(PORT, '0.0.0.0', function () {
  console.log('[english] server listening on ' + PORT);
  console.log('[english] Supabase: ' + (DB_READY ? 'configured' : 'not configured'));
  console.log('[english] Telegram OIDC: ' + (TELEGRAM_READY ? 'configured' : 'not configured'));
});
 + salt.toString('base64url') + '
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY, appName: 'English Study' });
});
app.get('/auth/telegram/start', function (req, res) {
  if (!TELEGRAM_READY) return res.status(503).send('Telegram login is not configured. Add Telegram Client ID, Client Secret and SESSION_SECRET in the service environment.');
  const state = randomString(24);
  const nonce = randomString(24);
  const verifier = randomString(48);
  res.cookie('telegram_flow', signObject({
    state: state, nonce: nonce, verifier: verifier,
    createdAt: Date.now(), exp: Math.floor(Date.now() / 1000) + 600
  }), cookieOptions(10 * 60 * 1000));
  const url = new URL('https://oauth.telegram.org/auth');
  url.searchParams.set('client_id', TELEGRAM_CLIENT_ID);
  url.searchParams.set('redirect_uri', getBaseUrl(req) + '/auth/telegram/callback');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', sha256Base64Url(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});
app.get('/auth/telegram/callback', async function (req, res) {
  try {
    if (!TELEGRAM_READY) return res.status(503).send('Telegram Login is not configured.');
    if (!requireDatabase(res)) return;
    const flow = verifyObject(req.cookies && req.cookies.telegram_flow);
    res.clearCookie('telegram_flow', cookieOptions(0));
    if (!flow || !safeEqual(flow.state, req.query.state || '') || !req.query.code) {
      return res.status(400).send('Telegram sign-in could not be verified. Please start again.');
    }
    const redirectUri = getBaseUrl(req) + '/auth/telegram/callback';
    const tokenResponse = await fetch('https://oauth.telegram.org/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(String(TELEGRAM_CLIENT_ID) + ':' + String(TELEGRAM_CLIENT_SECRET)).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: redirectUri,
        client_id: String(TELEGRAM_CLIENT_ID),
        code_verifier: flow.verifier
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.id_token) throw new Error('Telegram authorization code exchange failed');
    const claims = await verifyTelegramIdToken(tokens.id_token, flow.nonce);
    const telegramId = String(claims.sub || claims.id);
    const fullName = String(claims.name || '').trim();
    const firstName = String(claims.given_name || fullName.split(' ')[0] || '').trim();
    const lastName = String(claims.family_name || fullName.split(' ').slice(1).join(' ') || '').trim();
    const profileRows = await dbRequest('profiles?on_conflict=telegram_id', {
      method: 'POST',
      body: {
        telegram_id: telegramId,
        telegram_username: claims.preferred_username || null,
        telegram_name: fullName || null,
        first_name: firstName || null,
        last_name: lastName || null,
        picture_url: claims.picture || null,
        last_login_at: new Date().toISOString()
      },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile || !profile.id) throw new Error('Could not create the learning profile');
    res.cookie('session', signObject({
      sub: profile.id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
    }), cookieOptions(30 * 24 * 60 * 60 * 1000));
    res.redirect('/');
  } catch (error) {
    console.error('[telegram-auth]', error.message);
    res.status(401).send('Telegram sign-in failed. Please return to the site and try again.');
  }
});

app.post('/api/auth/logout', function (req, res) {
  res.clearCookie('session', cookieOptions(0));
  res.json({ ok: true });
});
app.get('/api/me', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile) return res.status(404).json({ ok: false, error: 'profile_not_found' });
    res.json({ ok: true, profile: profile });
  } catch (error) {
    console.error('[profile]', error.message);
    res.status(503).json({ ok: false, error: 'profile_unavailable' });
  }
});
app.post('/api/profile', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const firstName = String(req.body.firstName || '').trim().slice(0, 80);
    const lastName = String(req.body.lastName || '').trim().slice(0, 80);
    const birthDate = String(req.body.birthDate || '').trim();
    if (!firstName || !lastName) return res.status(400).json({ ok: false, error: 'Введите имя и фамилию.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return res.status(400).json({ ok: false, error: 'Укажите дату рождения.' });
    const parsed = new Date(birthDate + 'T00:00:00Z');
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate ||
        parsed > new Date() || parsed < new Date('1900-01-01T00:00:00Z')) {
      return res.status(400).json({ ok: false, error: 'Проверьте дату рождения.' });
    }
    const updated = await updateProfile(req.userId, {
      first_name: firstName, last_name: lastName, date_of_birth: birthDate,
      profile_completed: true, updated_at: new Date().toISOString()
    });
    res.json({ ok: true, profile: updated });
  } catch (error) {
    console.error('[profile-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить профиль.' });
  }
});

function shuffle(items) {
  const array = items.slice();
  for (let i = array.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const temp = array[i]; array[i] = array[j]; array[j] = temp;
  }
  return array;
}
function pick(pool, count) { return shuffle(pool || []).slice(0, count); }
function randomizeQuestion(question) {
  const indexed = question.options.map(function (option, index) { return { option: option, index: index }; });
  const shuffled = shuffle(indexed);
  return Object.assign({}, question, {
    options: shuffled.map(function (item) { return item.option; }),
    correctIndex: shuffled.findIndex(function (item) { return item.index === question.correctIndex; })
  });
}
function selectByLevel(pool, counts) {
  const selected = [];
  Object.keys(counts).forEach(function (level) {
    selected.push.apply(selected, pick((pool || []).filter(function (item) { return item.level === level; }), counts[level]));
  });
  return selected;
}
function makeAssessment() {
  const questions = [];
  questions.push.apply(questions, selectByLevel(ASSESSMENT.grammar, { A1: 4, A2: 4, B1: 4, B2: 4, C1: 4 }));
  questions.push.apply(questions, selectByLevel(ASSESSMENT.vocabulary, { A1: 3, A2: 3, B1: 3, B2: 3, C1: 3 }));
  const lower = pick(READING.passages.filter(function (p) { return p.level === 'A1' || p.level === 'A2'; }), 1);
  const upper = pick(READING.passages.filter(function (p) { return p.level === 'B1' || p.level === 'B2' || p.level === 'C1'; }), 1);
  lower.concat(upper).forEach(function (passage) {
    pick(passage.questions, 4).forEach(function (question) {
      questions.push(Object.assign({}, question, { level: passage.level, category: 'reading', passageTitle: passage.title, passage: passage.text }));
    });
  });
  return shuffle(questions).map(randomizeQuestion);
}
function publicQuestion(question) {
  return {
    id: question.id, category: question.category, level: question.level,
    topic: question.topic || '', prompt: question.prompt, options: question.options,
    passageTitle: question.passageTitle || null, passage: question.passage || null
  };
}
function scoreAssessment(questions, answers) {
  const categories = {
    grammar: { correct: 0, total: 0 },
    vocabulary: { correct: 0, total: 0 },
    reading: { correct: 0, total: 0 }
  };
  const levels = {};
  const wrongTopics = {};
  let correctTotal = 0;
  questions.forEach(function (question) {
    const category = categories[question.category];
    const correct = Number(answers[question.id]) === question.correctIndex;
    if (category) {
      category.total++;
      if (correct) { category.correct++; correctTotal++; }
      else { const topic = question.topic || 'Общая грамматика'; wrongTopics[topic] = (wrongTopics[topic] || 0) + 1; }
    }
    const level = question.level || 'A1';
    if (!levels[level]) levels[level] = { correct: 0, total: 0 };
    levels[level].total++;
    if (correct) levels[level].correct++;
  });
  const skillScores = {};
  Object.keys(categories).forEach(function (name) {
    const row = categories[name];
    skillScores[name] = row.total ? Math.round(row.correct / row.total * 100) : 0;
  });
  const byLevel = {};
  Object.keys(levels).forEach(function (name) {
    byLevel[name] = levels[name].total ? Math.round(levels[name].correct / levels[name].total * 100) : 0;
  });
  const ordered = ['A1', 'A2', 'B1', 'B2', 'C1'];
  let level = 'A1';
  for (let i = 0; i < ordered.length; i++) {
    const current = byLevel[ordered[i]];
    const previous = i === 0 ? 100 : byLevel[ordered[i - 1]];
    const threshold = i < 2 ? 60 : 55;
    if (current !== undefined && previous >= 55 && current >= threshold) level = ordered[i];
    else break;
  }
  const weakTopics = Object.keys(wrongTopics).sort(function (a, b) {
    return wrongTopics[b] - wrongTopics[a] || a.localeCompare(b);
  }).slice(0, 8);
  return {
    level: level, overall: Math.round(correctTotal / questions.length * 100),
    skillScores: skillScores, levelScores: byLevel, weakTopics: weakTopics,
    totalQuestions: questions.length, correctAnswers: correctTotal
  };
}

app.post('/api/assessment/start', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile || !profile.profile_completed) return res.status(409).json({ ok: false, error: 'profile_incomplete' });
    await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) + '&status=eq.in_progress', {
      method: 'PATCH', body: { status: 'abandoned' }, prefer: 'return=minimal'
    });
    const questions = makeAssessment();
    if (questions.length < 20) return res.status(503).json({ ok: false, error: 'assessment_bank_incomplete' });
    const attemptId = crypto.randomUUID();
    await dbRequest('assessment_attempts', {
      method: 'POST',
      body: { id: attemptId, user_id: req.userId, status: 'in_progress', question_set: questions, started_at: new Date().toISOString() },
      prefer: 'return=minimal'
    });
    res.json({ ok: true, attemptId: attemptId, total: questions.length, questions: questions.map(publicQuestion) });
  } catch (error) {
    console.error('[assessment-start]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось начать диагностику.' });
  }
});
app.post('/api/assessment/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    if (attempt.status === 'completed' && attempt.result) return res.json({ ok: true, result: attempt.result });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const questions = Array.isArray(attempt.question_set) ? attempt.question_set : [];
    const result = scoreAssessment(questions, answers);
    const completedAt = new Date().toISOString();
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: answers, result: result, status: 'completed', completed_at: completedAt },
      prefer: 'return=minimal'
    });
    await updateProfile(req.userId, {
      level: result.level, skill_scores: result.skillScores, level_scores: result.levelScores,
      weak_topics: result.weakTopics, last_assessment_at: completedAt, updated_at: completedAt
    });
    res.json({ ok: true, result: result });
  } catch (error) {
    console.error('[assessment-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результаты диагностики.' });
  }
});

app.get('/api/assessment/current', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.in_progress&select=id,question_set,answers,started_at&order=started_at.desc&limit=1');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.json({ ok: true, current: null });
    res.json({
      ok: true,
      current: {
        attemptId: attempt.id,
        questions: (attempt.question_set || []).map(publicQuestion),
        answers: attempt.answers || {},
        startedAt: attempt.started_at
      }
    });
  } catch (error) {
    console.error('[assessment-current]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось восстановить диагностику.' });
  }
});

app.post('/api/assessment/:id/save', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=id,status,question_set');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt || attempt.status !== 'in_progress') return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    const incoming = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const allowed = {};
    (attempt.question_set || []).forEach(function (question) {
      const value = incoming[question.id];
      if (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < question.options.length) {
        allowed[question.id] = Number(value);
      }
    });
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: allowed }, prefer: 'return=minimal'
    });
    res.json({ ok: true, saved: Object.keys(allowed).length });
  } catch (error) {
    console.error('[assessment-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить ответы.' });
  }
});

app.get('/api/assessment/latest', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.completed&select=id,result,completed_at&order=completed_at.desc&limit=1');
    res.json({ ok: true, latest: Array.isArray(rows) ? (rows[0] || null) : null });
  } catch (error) {
    console.error('[assessment-latest]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить результаты.' });
  }
});

const LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
function findUnit(unitId) {
  for (const level of LEVEL_ORDER) {
    const book = CURRICULUM[level];
    if (!book || !Array.isArray(book.units)) continue;
    const unit = book.units.find(function (item) { return item.id === unitId; });
    if (unit) return { unit: unit, level: level, book: book.book };
  }
  return null;
}
app.get('/api/curriculum', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    const level = String(req.query.level || (profile && profile.level) || 'A1').toUpperCase();
    if (!CURRICULUM[level]) return res.status(404).json({ ok: false, error: 'level_not_found' });
    const units = [];
    LEVEL_ORDER.forEach(function (code) {
      if (!CURRICULUM[code]) return;
      (CURRICULUM[code].units || []).forEach(function (unit) {
        units.push(Object.assign({ level: code, book: CURRICULUM[code].book }, unit));
      });
    });
    const progressRows = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) + '&select=lesson_id,status,best_score,attempts');
    res.json({ ok: true, level: level, units: units, progress: Array.isArray(progressRows) ? progressRows : [] });
  } catch (error) {
    console.error('[curriculum]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить программу.' });
  }
});
app.get('/api/lesson/:id', requireSession, function (req, res) {
  const found = findUnit(req.params.id);
  if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
  res.json({ ok: true, level: found.level, book: found.book, unit: found.unit, detail: FEATURED[req.params.id] || null });
});
app.post('/api/lesson/:id/complete', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const found = findUnit(req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
    const correct = Math.max(0, Number(req.body.correct) || 0);
    const total = Math.max(1, Number(req.body.total) || 1);
    const score = Math.min(100, Math.round(correct / total * 100));
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent(req.params.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId, lesson_id: req.params.id, level: found.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score, best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, status: score >= 80 ? 'mastered' : 'practicing' });
  } catch (error) {
    console.error('[lesson-complete]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить прогресс.' });
  }
});


app.get('/api/reading/:id', requireSession, function (req, res) {
  const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
  if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
  res.json({
    ok: true,
    passage: {
      id: passage.id,
      level: passage.level,
      title: passage.title,
      text: passage.text,
      vocabulary: passage.vocabulary || [],
      questions: (passage.questions || []).map(function (question) {
        return { id: question.id, topic: question.topic, prompt: question.prompt, options: question.options };
      })
    }
  });
});

app.post('/api/reading/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
    if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    let correct = 0;
    const details = (passage.questions || []).map(function (question) {
      const isCorrect = Number(answers[question.id]) === question.correctIndex;
      if (isCorrect) correct++;
      return {
        id: question.id,
        correct: isCorrect,
        answer: question.options[question.correctIndex],
        explanation: question.explanation
      };
    });
    const total = (passage.questions || []).length || 1;
    const score = Math.round(correct / total * 100);
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent('reading:' + passage.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId,
        lesson_id: 'reading:' + passage.id,
        level: passage.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score,
        best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, correct: correct, total: total, items: details });
  } catch (error) {
    console.error('[reading-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результат чтения.' });
  }
});

app.get('/api/reading', requireSession, function (req, res) {
  res.json({ ok: true, passages: READING.passages.map(function (passage) {
    return { id: passage.id, level: passage.level, title: passage.title, text: passage.text, vocabulary: passage.vocabulary || [] };
  }) });
});
app.get('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('vocabulary_items?user_id=eq.' + encodeURIComponent(req.userId) +
      '&select=id,word,translation,example,due_at,interval_days,repetitions&order=due_at.asc');
    res.json({ ok: true, items: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error('[vocabulary]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить словарь.' });
  }
});
app.post('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const word = String(req.body.word || '').trim().slice(0, 100);
    const translation = String(req.body.translation || '').trim().slice(0, 200);
    const example = String(req.body.example || '').trim().slice(0, 500);
    if (!word || !translation) return res.status(400).json({ ok: false, error: 'Заполните слово и перевод.' });
    const rows = await dbRequest('vocabulary_items?on_conflict=user_id,word', {
      method: 'POST',
      body: { user_id: req.userId, word: word, translation: translation, example: example || null, due_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    res.json({ ok: true, item: Array.isArray(rows) ? rows[0] : null });
  } catch (error) {
    console.error('[vocabulary-add]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось добавить слово.' });
  }
});
app.post('/api/vocabulary/:id/review', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const quality = Math.max(0, Math.min(5, Number(req.body.quality) || 0));
    const rows = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const card = Array.isArray(rows) ? rows[0] : null;
    if (!card) return res.status(404).json({ ok: false, error: 'word_not_found' });
    let repetitions = Number(card.repetitions) || 0;
    let interval = Number(card.interval_days) || 0;
    let ease = Number(card.ease_factor) || 2.5;
    if (quality < 3) { repetitions = 0; interval = 1; }
    else {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 6;
      else interval = Math.max(1, Math.round(interval * ease));
      repetitions++;
    }
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
    const dueAt = new Date(Date.now() + interval * 86400000).toISOString();
    const updated = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId), {
      method: 'PATCH',
      body: { repetitions: repetitions, interval_days: interval, ease_factor: ease, due_at: dueAt, last_reviewed_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    res.json({ ok: true, item: Array.isArray(updated) ? updated[0] : null });
  } catch (error) {
    console.error('[vocabulary-review]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить повторение.' });
  }
});

app.get('/health', function (req, res) {
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY });
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use(function (req, res) { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.use(function errorHandler(error, req, res, next) {
  console.error('[server]', error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ ok: false, error: 'internal_error' });
});

app.listen(PORT, '0.0.0.0', function () {
  console.log('[english] server listening on ' + PORT);
  console.log('[english] Supabase: ' + (DB_READY ? 'configured' : 'not configured'));
  console.log('[english] Telegram OIDC: ' + (TELEGRAM_READY ? 'configured' : 'not configured'));
});
 + derived.toString('base64url');
}
function verifyPassword(password, encoded) {
  try {
    const parts = String(encoded || '').split('
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY, appName: 'English Study' });
});
app.get('/auth/telegram/start', function (req, res) {
  if (!TELEGRAM_READY) return res.status(503).send('Telegram login is not configured. Add Telegram Client ID, Client Secret and SESSION_SECRET in the service environment.');
  const state = randomString(24);
  const nonce = randomString(24);
  const verifier = randomString(48);
  res.cookie('telegram_flow', signObject({
    state: state, nonce: nonce, verifier: verifier,
    createdAt: Date.now(), exp: Math.floor(Date.now() / 1000) + 600
  }), cookieOptions(10 * 60 * 1000));
  const url = new URL('https://oauth.telegram.org/auth');
  url.searchParams.set('client_id', TELEGRAM_CLIENT_ID);
  url.searchParams.set('redirect_uri', getBaseUrl(req) + '/auth/telegram/callback');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', sha256Base64Url(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});
app.get('/auth/telegram/callback', async function (req, res) {
  try {
    if (!TELEGRAM_READY) return res.status(503).send('Telegram Login is not configured.');
    if (!requireDatabase(res)) return;
    const flow = verifyObject(req.cookies && req.cookies.telegram_flow);
    res.clearCookie('telegram_flow', cookieOptions(0));
    if (!flow || !safeEqual(flow.state, req.query.state || '') || !req.query.code) {
      return res.status(400).send('Telegram sign-in could not be verified. Please start again.');
    }
    const redirectUri = getBaseUrl(req) + '/auth/telegram/callback';
    const tokenResponse = await fetch('https://oauth.telegram.org/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(String(TELEGRAM_CLIENT_ID) + ':' + String(TELEGRAM_CLIENT_SECRET)).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: redirectUri,
        client_id: String(TELEGRAM_CLIENT_ID),
        code_verifier: flow.verifier
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.id_token) throw new Error('Telegram authorization code exchange failed');
    const claims = await verifyTelegramIdToken(tokens.id_token, flow.nonce);
    const telegramId = String(claims.sub || claims.id);
    const fullName = String(claims.name || '').trim();
    const firstName = String(claims.given_name || fullName.split(' ')[0] || '').trim();
    const lastName = String(claims.family_name || fullName.split(' ').slice(1).join(' ') || '').trim();
    const profileRows = await dbRequest('profiles?on_conflict=telegram_id', {
      method: 'POST',
      body: {
        telegram_id: telegramId,
        telegram_username: claims.preferred_username || null,
        telegram_name: fullName || null,
        first_name: firstName || null,
        last_name: lastName || null,
        picture_url: claims.picture || null,
        last_login_at: new Date().toISOString()
      },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile || !profile.id) throw new Error('Could not create the learning profile');
    res.cookie('session', signObject({
      sub: profile.id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
    }), cookieOptions(30 * 24 * 60 * 60 * 1000));
    res.redirect('/');
  } catch (error) {
    console.error('[telegram-auth]', error.message);
    res.status(401).send('Telegram sign-in failed. Please return to the site and try again.');
  }
});

app.post('/api/auth/logout', function (req, res) {
  res.clearCookie('session', cookieOptions(0));
  res.json({ ok: true });
});
app.get('/api/me', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile) return res.status(404).json({ ok: false, error: 'profile_not_found' });
    res.json({ ok: true, profile: profile });
  } catch (error) {
    console.error('[profile]', error.message);
    res.status(503).json({ ok: false, error: 'profile_unavailable' });
  }
});
app.post('/api/profile', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const firstName = String(req.body.firstName || '').trim().slice(0, 80);
    const lastName = String(req.body.lastName || '').trim().slice(0, 80);
    const birthDate = String(req.body.birthDate || '').trim();
    if (!firstName || !lastName) return res.status(400).json({ ok: false, error: 'Введите имя и фамилию.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return res.status(400).json({ ok: false, error: 'Укажите дату рождения.' });
    const parsed = new Date(birthDate + 'T00:00:00Z');
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate ||
        parsed > new Date() || parsed < new Date('1900-01-01T00:00:00Z')) {
      return res.status(400).json({ ok: false, error: 'Проверьте дату рождения.' });
    }
    const updated = await updateProfile(req.userId, {
      first_name: firstName, last_name: lastName, date_of_birth: birthDate,
      profile_completed: true, updated_at: new Date().toISOString()
    });
    res.json({ ok: true, profile: updated });
  } catch (error) {
    console.error('[profile-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить профиль.' });
  }
});

function shuffle(items) {
  const array = items.slice();
  for (let i = array.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const temp = array[i]; array[i] = array[j]; array[j] = temp;
  }
  return array;
}
function pick(pool, count) { return shuffle(pool || []).slice(0, count); }
function randomizeQuestion(question) {
  const indexed = question.options.map(function (option, index) { return { option: option, index: index }; });
  const shuffled = shuffle(indexed);
  return Object.assign({}, question, {
    options: shuffled.map(function (item) { return item.option; }),
    correctIndex: shuffled.findIndex(function (item) { return item.index === question.correctIndex; })
  });
}
function selectByLevel(pool, counts) {
  const selected = [];
  Object.keys(counts).forEach(function (level) {
    selected.push.apply(selected, pick((pool || []).filter(function (item) { return item.level === level; }), counts[level]));
  });
  return selected;
}
function makeAssessment() {
  const questions = [];
  questions.push.apply(questions, selectByLevel(ASSESSMENT.grammar, { A1: 4, A2: 4, B1: 4, B2: 4, C1: 4 }));
  questions.push.apply(questions, selectByLevel(ASSESSMENT.vocabulary, { A1: 3, A2: 3, B1: 3, B2: 3, C1: 3 }));
  const lower = pick(READING.passages.filter(function (p) { return p.level === 'A1' || p.level === 'A2'; }), 1);
  const upper = pick(READING.passages.filter(function (p) { return p.level === 'B1' || p.level === 'B2' || p.level === 'C1'; }), 1);
  lower.concat(upper).forEach(function (passage) {
    pick(passage.questions, 4).forEach(function (question) {
      questions.push(Object.assign({}, question, { level: passage.level, category: 'reading', passageTitle: passage.title, passage: passage.text }));
    });
  });
  return shuffle(questions).map(randomizeQuestion);
}
function publicQuestion(question) {
  return {
    id: question.id, category: question.category, level: question.level,
    topic: question.topic || '', prompt: question.prompt, options: question.options,
    passageTitle: question.passageTitle || null, passage: question.passage || null
  };
}
function scoreAssessment(questions, answers) {
  const categories = {
    grammar: { correct: 0, total: 0 },
    vocabulary: { correct: 0, total: 0 },
    reading: { correct: 0, total: 0 }
  };
  const levels = {};
  const wrongTopics = {};
  let correctTotal = 0;
  questions.forEach(function (question) {
    const category = categories[question.category];
    const correct = Number(answers[question.id]) === question.correctIndex;
    if (category) {
      category.total++;
      if (correct) { category.correct++; correctTotal++; }
      else { const topic = question.topic || 'Общая грамматика'; wrongTopics[topic] = (wrongTopics[topic] || 0) + 1; }
    }
    const level = question.level || 'A1';
    if (!levels[level]) levels[level] = { correct: 0, total: 0 };
    levels[level].total++;
    if (correct) levels[level].correct++;
  });
  const skillScores = {};
  Object.keys(categories).forEach(function (name) {
    const row = categories[name];
    skillScores[name] = row.total ? Math.round(row.correct / row.total * 100) : 0;
  });
  const byLevel = {};
  Object.keys(levels).forEach(function (name) {
    byLevel[name] = levels[name].total ? Math.round(levels[name].correct / levels[name].total * 100) : 0;
  });
  const ordered = ['A1', 'A2', 'B1', 'B2', 'C1'];
  let level = 'A1';
  for (let i = 0; i < ordered.length; i++) {
    const current = byLevel[ordered[i]];
    const previous = i === 0 ? 100 : byLevel[ordered[i - 1]];
    const threshold = i < 2 ? 60 : 55;
    if (current !== undefined && previous >= 55 && current >= threshold) level = ordered[i];
    else break;
  }
  const weakTopics = Object.keys(wrongTopics).sort(function (a, b) {
    return wrongTopics[b] - wrongTopics[a] || a.localeCompare(b);
  }).slice(0, 8);
  return {
    level: level, overall: Math.round(correctTotal / questions.length * 100),
    skillScores: skillScores, levelScores: byLevel, weakTopics: weakTopics,
    totalQuestions: questions.length, correctAnswers: correctTotal
  };
}

app.post('/api/assessment/start', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile || !profile.profile_completed) return res.status(409).json({ ok: false, error: 'profile_incomplete' });
    await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) + '&status=eq.in_progress', {
      method: 'PATCH', body: { status: 'abandoned' }, prefer: 'return=minimal'
    });
    const questions = makeAssessment();
    if (questions.length < 20) return res.status(503).json({ ok: false, error: 'assessment_bank_incomplete' });
    const attemptId = crypto.randomUUID();
    await dbRequest('assessment_attempts', {
      method: 'POST',
      body: { id: attemptId, user_id: req.userId, status: 'in_progress', question_set: questions, started_at: new Date().toISOString() },
      prefer: 'return=minimal'
    });
    res.json({ ok: true, attemptId: attemptId, total: questions.length, questions: questions.map(publicQuestion) });
  } catch (error) {
    console.error('[assessment-start]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось начать диагностику.' });
  }
});
app.post('/api/assessment/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    if (attempt.status === 'completed' && attempt.result) return res.json({ ok: true, result: attempt.result });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const questions = Array.isArray(attempt.question_set) ? attempt.question_set : [];
    const result = scoreAssessment(questions, answers);
    const completedAt = new Date().toISOString();
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: answers, result: result, status: 'completed', completed_at: completedAt },
      prefer: 'return=minimal'
    });
    await updateProfile(req.userId, {
      level: result.level, skill_scores: result.skillScores, level_scores: result.levelScores,
      weak_topics: result.weakTopics, last_assessment_at: completedAt, updated_at: completedAt
    });
    res.json({ ok: true, result: result });
  } catch (error) {
    console.error('[assessment-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результаты диагностики.' });
  }
});

app.get('/api/assessment/current', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.in_progress&select=id,question_set,answers,started_at&order=started_at.desc&limit=1');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.json({ ok: true, current: null });
    res.json({
      ok: true,
      current: {
        attemptId: attempt.id,
        questions: (attempt.question_set || []).map(publicQuestion),
        answers: attempt.answers || {},
        startedAt: attempt.started_at
      }
    });
  } catch (error) {
    console.error('[assessment-current]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось восстановить диагностику.' });
  }
});

app.post('/api/assessment/:id/save', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=id,status,question_set');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt || attempt.status !== 'in_progress') return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    const incoming = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const allowed = {};
    (attempt.question_set || []).forEach(function (question) {
      const value = incoming[question.id];
      if (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < question.options.length) {
        allowed[question.id] = Number(value);
      }
    });
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: allowed }, prefer: 'return=minimal'
    });
    res.json({ ok: true, saved: Object.keys(allowed).length });
  } catch (error) {
    console.error('[assessment-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить ответы.' });
  }
});

app.get('/api/assessment/latest', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.completed&select=id,result,completed_at&order=completed_at.desc&limit=1');
    res.json({ ok: true, latest: Array.isArray(rows) ? (rows[0] || null) : null });
  } catch (error) {
    console.error('[assessment-latest]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить результаты.' });
  }
});

const LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
function findUnit(unitId) {
  for (const level of LEVEL_ORDER) {
    const book = CURRICULUM[level];
    if (!book || !Array.isArray(book.units)) continue;
    const unit = book.units.find(function (item) { return item.id === unitId; });
    if (unit) return { unit: unit, level: level, book: book.book };
  }
  return null;
}
app.get('/api/curriculum', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    const level = String(req.query.level || (profile && profile.level) || 'A1').toUpperCase();
    if (!CURRICULUM[level]) return res.status(404).json({ ok: false, error: 'level_not_found' });
    const units = [];
    LEVEL_ORDER.forEach(function (code) {
      if (!CURRICULUM[code]) return;
      (CURRICULUM[code].units || []).forEach(function (unit) {
        units.push(Object.assign({ level: code, book: CURRICULUM[code].book }, unit));
      });
    });
    const progressRows = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) + '&select=lesson_id,status,best_score,attempts');
    res.json({ ok: true, level: level, units: units, progress: Array.isArray(progressRows) ? progressRows : [] });
  } catch (error) {
    console.error('[curriculum]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить программу.' });
  }
});
app.get('/api/lesson/:id', requireSession, function (req, res) {
  const found = findUnit(req.params.id);
  if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
  res.json({ ok: true, level: found.level, book: found.book, unit: found.unit, detail: FEATURED[req.params.id] || null });
});
app.post('/api/lesson/:id/complete', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const found = findUnit(req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
    const correct = Math.max(0, Number(req.body.correct) || 0);
    const total = Math.max(1, Number(req.body.total) || 1);
    const score = Math.min(100, Math.round(correct / total * 100));
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent(req.params.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId, lesson_id: req.params.id, level: found.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score, best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, status: score >= 80 ? 'mastered' : 'practicing' });
  } catch (error) {
    console.error('[lesson-complete]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить прогресс.' });
  }
});


app.get('/api/reading/:id', requireSession, function (req, res) {
  const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
  if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
  res.json({
    ok: true,
    passage: {
      id: passage.id,
      level: passage.level,
      title: passage.title,
      text: passage.text,
      vocabulary: passage.vocabulary || [],
      questions: (passage.questions || []).map(function (question) {
        return { id: question.id, topic: question.topic, prompt: question.prompt, options: question.options };
      })
    }
  });
});

app.post('/api/reading/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
    if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    let correct = 0;
    const details = (passage.questions || []).map(function (question) {
      const isCorrect = Number(answers[question.id]) === question.correctIndex;
      if (isCorrect) correct++;
      return {
        id: question.id,
        correct: isCorrect,
        answer: question.options[question.correctIndex],
        explanation: question.explanation
      };
    });
    const total = (passage.questions || []).length || 1;
    const score = Math.round(correct / total * 100);
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent('reading:' + passage.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId,
        lesson_id: 'reading:' + passage.id,
        level: passage.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score,
        best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, correct: correct, total: total, items: details });
  } catch (error) {
    console.error('[reading-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результат чтения.' });
  }
});

app.get('/api/reading', requireSession, function (req, res) {
  res.json({ ok: true, passages: READING.passages.map(function (passage) {
    return { id: passage.id, level: passage.level, title: passage.title, text: passage.text, vocabulary: passage.vocabulary || [] };
  }) });
});
app.get('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('vocabulary_items?user_id=eq.' + encodeURIComponent(req.userId) +
      '&select=id,word,translation,example,due_at,interval_days,repetitions&order=due_at.asc');
    res.json({ ok: true, items: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error('[vocabulary]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить словарь.' });
  }
});
app.post('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const word = String(req.body.word || '').trim().slice(0, 100);
    const translation = String(req.body.translation || '').trim().slice(0, 200);
    const example = String(req.body.example || '').trim().slice(0, 500);
    if (!word || !translation) return res.status(400).json({ ok: false, error: 'Заполните слово и перевод.' });
    const rows = await dbRequest('vocabulary_items?on_conflict=user_id,word', {
      method: 'POST',
      body: { user_id: req.userId, word: word, translation: translation, example: example || null, due_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    res.json({ ok: true, item: Array.isArray(rows) ? rows[0] : null });
  } catch (error) {
    console.error('[vocabulary-add]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось добавить слово.' });
  }
});
app.post('/api/vocabulary/:id/review', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const quality = Math.max(0, Math.min(5, Number(req.body.quality) || 0));
    const rows = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const card = Array.isArray(rows) ? rows[0] : null;
    if (!card) return res.status(404).json({ ok: false, error: 'word_not_found' });
    let repetitions = Number(card.repetitions) || 0;
    let interval = Number(card.interval_days) || 0;
    let ease = Number(card.ease_factor) || 2.5;
    if (quality < 3) { repetitions = 0; interval = 1; }
    else {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 6;
      else interval = Math.max(1, Math.round(interval * ease));
      repetitions++;
    }
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
    const dueAt = new Date(Date.now() + interval * 86400000).toISOString();
    const updated = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId), {
      method: 'PATCH',
      body: { repetitions: repetitions, interval_days: interval, ease_factor: ease, due_at: dueAt, last_reviewed_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    res.json({ ok: true, item: Array.isArray(updated) ? updated[0] : null });
  } catch (error) {
    console.error('[vocabulary-review]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить повторение.' });
  }
});

app.get('/health', function (req, res) {
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY });
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use(function (req, res) { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.use(function errorHandler(error, req, res, next) {
  console.error('[server]', error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ ok: false, error: 'internal_error' });
});

app.listen(PORT, '0.0.0.0', function () {
  console.log('[english] server listening on ' + PORT);
  console.log('[english] Supabase: ' + (DB_READY ? 'configured' : 'not configured'));
  console.log('[english] Telegram OIDC: ' + (TELEGRAM_READY ? 'configured' : 'not configured'));
});
);
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]), maxmem: 64 * 1024 * 1024
    });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch (_) { return false; }
}
function setUserSession(res, userId) {
  res.cookie('session', signObject({
    sub: String(userId), exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
  }), cookieOptions(30 * 24 * 60 * 60 * 1000));
}
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8',
  legacyHeaders: false, message: { ok: false, error: 'Слишком много попыток. Попробуйте через 15 минут.' }
});
app.post('/api/auth/register', authLimiter, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    if (!SESSION_SECRET) return res.status(503).json({ ok:false, error:'Авторизация временно недоступна.' });
    const username = normalizeUsername(req.body.username);
    const password = String(req.body.password || '');
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      return res.status(400).json({ ok:false, error:'Логин: от 3 до 24 символов — латинские буквы, цифры, точка, дефис или подчёркивание.' });
    }
    if (password.length < 10 || password.length > 128) {
      return res.status(400).json({ ok:false, error:'Пароль должен содержать от 10 до 128 символов.' });
    }
    const profileRows = await dbRequest('profiles', {
      method:'POST',
      body:{ telegram_id:null, profile_completed:false },
      prefer:'return=representation'
    });
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile || !profile.id) throw new Error('profile_create_failed');
    try {
      await dbRequest('auth_credentials', {
        method:'POST',
        body:{ user_id:profile.id, username:username, password_hash:makePasswordHash(password) },
        prefer:'return=minimal'
      });
    } catch (error) {
      await dbRequest('profiles?id=eq.' + encodeURIComponent(profile.id), { method:'DELETE', prefer:'return=minimal' }).catch(function(){});
      if (/duplicate|unique/i.test(error.message)) return res.status(409).json({ ok:false, error:'Этот логин уже занят.' });
      throw error;
    }
    await dbRequest('profiles?id=eq.' + encodeURIComponent(profile.id), {
      method:'PATCH', body:{ last_login_at:new Date().toISOString() }, prefer:'return=minimal'
    });
    setUserSession(res, profile.id);
    res.status(201).json({ ok:true });
  } catch (error) {
    console.error('[auth-register]', error.message);
    res.status(503).json({ ok:false, error:'Не удалось создать аккаунт. Попробуйте ещё раз.' });
  }
});
app.post('/api/auth/login', authLimiter, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    if (!SESSION_SECRET) return res.status(503).json({ ok:false, error:'Авторизация временно недоступна.' });
    const username = normalizeUsername(req.body.username);
    const password = String(req.body.password || '');
    if (!username || !password || username.length > 24 || password.length > 128) {
      return res.status(401).json({ ok:false, error:'Неверный логин или пароль.' });
    }
    const rows = await dbRequest('auth_credentials?username=eq.' + encodeURIComponent(username) + '&select=user_id,password_hash');
    const credential = Array.isArray(rows) ? rows[0] : null;
    if (!credential || !verifyPassword(password, credential.password_hash)) {
      return res.status(401).json({ ok:false, error:'Неверный логин или пароль.' });
    }
    await dbRequest('profiles?id=eq.' + encodeURIComponent(credential.user_id), {
      method:'PATCH', body:{ last_login_at:new Date().toISOString() }, prefer:'return=minimal'
    });
    setUserSession(res, credential.user_id);
    res.json({ ok:true });
  } catch (error) {
    console.error('[auth-login]', error.message);
    res.status(503).json({ ok:false, error:'Не удалось выполнить вход. Попробуйте позже.' });
  }
});

app.get('/api/config', function (req, res) {
  res.json({ ok: true, databaseReady: DB_READY, authReady: DB_READY && Boolean(SESSION_SECRET), telegramReady: TELEGRAM_READY, appName: 'English Study' });
});

app.post('/api/profile/password', requireSession, authLimiter, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 10 || newPassword.length > 128) {
      return res.status(400).json({ ok:false, error:'Новый пароль должен содержать от 10 до 128 символов.' });
    }
    const rows = await dbRequest('auth_credentials?user_id=eq.' + encodeURIComponent(req.userId) + '&select=password_hash');
    const credential = Array.isArray(rows) ? rows[0] : null;
    if (!credential || !verifyPassword(currentPassword, credential.password_hash)) {
      return res.status(401).json({ ok:false, error:'Текущий пароль указан неверно.' });
    }
    await dbRequest('auth_credentials?user_id=eq.' + encodeURIComponent(req.userId), {
      method:'PATCH',
      body:{ password_hash:makePasswordHash(newPassword), updated_at:new Date().toISOString() },
      prefer:'return=minimal'
    });
    res.json({ ok:true });
  } catch (error) {
    console.error('[password-change]', error.message);
    res.status(503).json({ ok:false, error:'Не удалось изменить пароль. Попробуйте позже.' });
  }
});

app.get('/auth/telegram/link', requireSession, function (req, res) {
  if (!TELEGRAM_READY) return res.status(503).send('Привязка Telegram временно недоступна.');
  const state = randomString(24);
  const nonce = randomString(24);
  const verifier = randomString(48);
  res.cookie('telegram_flow', signObject({
    mode:'link', userId:req.userId, state:state, nonce:nonce, verifier:verifier,
    exp:Math.floor(Date.now() / 1000) + 600
  }), cookieOptions(10 * 60 * 1000));
  const url = new URL('https://oauth.telegram.org/auth');
  url.searchParams.set('client_id', TELEGRAM_CLIENT_ID);
  url.searchParams.set('redirect_uri', getBaseUrl(req) + '/auth/telegram/callback');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', sha256Base64Url(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});
app.get('/auth/telegram/start', function (req, res) {
  if (!TELEGRAM_READY) return res.status(503).send('Telegram login is not configured. Add Telegram Client ID, Client Secret and SESSION_SECRET in the service environment.');
  const state = randomString(24);
  const nonce = randomString(24);
  const verifier = randomString(48);
  res.cookie('telegram_flow', signObject({
    state: state, nonce: nonce, verifier: verifier,
    createdAt: Date.now(), exp: Math.floor(Date.now() / 1000) + 600
  }), cookieOptions(10 * 60 * 1000));
  const url = new URL('https://oauth.telegram.org/auth');
  url.searchParams.set('client_id', TELEGRAM_CLIENT_ID);
  url.searchParams.set('redirect_uri', getBaseUrl(req) + '/auth/telegram/callback');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', sha256Base64Url(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});
app.get('/auth/telegram/callback', async function (req, res) {
  try {
    if (!TELEGRAM_READY) return res.status(503).send('Telegram Login is not configured.');
    if (!requireDatabase(res)) return;
    const flow = verifyObject(req.cookies && req.cookies.telegram_flow);
    res.clearCookie('telegram_flow', cookieOptions(0));
    if (!flow || !safeEqual(flow.state, req.query.state || '') || !req.query.code) {
      return res.status(400).send('Telegram sign-in could not be verified. Please start again.');
    }
    const redirectUri = getBaseUrl(req) + '/auth/telegram/callback';
    const tokenResponse = await fetch('https://oauth.telegram.org/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(String(TELEGRAM_CLIENT_ID) + ':' + String(TELEGRAM_CLIENT_SECRET)).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: redirectUri,
        client_id: String(TELEGRAM_CLIENT_ID),
        code_verifier: flow.verifier
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.id_token) throw new Error('Telegram authorization code exchange failed');
    const claims = await verifyTelegramIdToken(tokens.id_token, flow.nonce);
    const telegramId = String(claims.sub || claims.id);
    const fullName = String(claims.name || '').trim();
    const firstName = String(claims.given_name || fullName.split(' ')[0] || '').trim();
    const lastName = String(claims.family_name || fullName.split(' ').slice(1).join(' ') || '').trim();
    const profileRows = await dbRequest('profiles?on_conflict=telegram_id', {
      method: 'POST',
      body: {
        telegram_id: telegramId,
        telegram_username: claims.preferred_username || null,
        telegram_name: fullName || null,
        first_name: firstName || null,
        last_name: lastName || null,
        picture_url: claims.picture || null,
        last_login_at: new Date().toISOString()
      },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile || !profile.id) throw new Error('Could not create the learning profile');
    res.cookie('session', signObject({
      sub: profile.id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
    }), cookieOptions(30 * 24 * 60 * 60 * 1000));
    res.redirect('/');
  } catch (error) {
    console.error('[telegram-auth]', error.message);
    res.status(401).send('Telegram sign-in failed. Please return to the site and try again.');
  }
});

app.post('/api/auth/logout', function (req, res) {
  res.clearCookie('session', cookieOptions(0));
  res.json({ ok: true });
});
app.get('/api/me', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile) return res.status(404).json({ ok: false, error: 'profile_not_found' });
    res.json({ ok: true, profile: profile });
  } catch (error) {
    console.error('[profile]', error.message);
    res.status(503).json({ ok: false, error: 'profile_unavailable' });
  }
});
app.post('/api/profile', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const firstName = String(req.body.firstName || '').trim().slice(0, 80);
    const lastName = String(req.body.lastName || '').trim().slice(0, 80);
    const birthDate = String(req.body.birthDate || '').trim();
    if (!firstName || !lastName) return res.status(400).json({ ok: false, error: 'Введите имя и фамилию.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return res.status(400).json({ ok: false, error: 'Укажите дату рождения.' });
    const parsed = new Date(birthDate + 'T00:00:00Z');
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate ||
        parsed > new Date() || parsed < new Date('1900-01-01T00:00:00Z')) {
      return res.status(400).json({ ok: false, error: 'Проверьте дату рождения.' });
    }
    const updated = await updateProfile(req.userId, {
      first_name: firstName, last_name: lastName, date_of_birth: birthDate,
      profile_completed: true, updated_at: new Date().toISOString()
    });
    res.json({ ok: true, profile: updated });
  } catch (error) {
    console.error('[profile-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить профиль.' });
  }
});

function shuffle(items) {
  const array = items.slice();
  for (let i = array.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const temp = array[i]; array[i] = array[j]; array[j] = temp;
  }
  return array;
}
function pick(pool, count) { return shuffle(pool || []).slice(0, count); }
function randomizeQuestion(question) {
  const indexed = question.options.map(function (option, index) { return { option: option, index: index }; });
  const shuffled = shuffle(indexed);
  return Object.assign({}, question, {
    options: shuffled.map(function (item) { return item.option; }),
    correctIndex: shuffled.findIndex(function (item) { return item.index === question.correctIndex; })
  });
}
function selectByLevel(pool, counts) {
  const selected = [];
  Object.keys(counts).forEach(function (level) {
    selected.push.apply(selected, pick((pool || []).filter(function (item) { return item.level === level; }), counts[level]));
  });
  return selected;
}
function makeAssessment() {
  const questions = [];
  questions.push.apply(questions, selectByLevel(ASSESSMENT.grammar, { A1: 4, A2: 4, B1: 4, B2: 4, C1: 4 }));
  questions.push.apply(questions, selectByLevel(ASSESSMENT.vocabulary, { A1: 3, A2: 3, B1: 3, B2: 3, C1: 3 }));
  const lower = pick(READING.passages.filter(function (p) { return p.level === 'A1' || p.level === 'A2'; }), 1);
  const upper = pick(READING.passages.filter(function (p) { return p.level === 'B1' || p.level === 'B2' || p.level === 'C1'; }), 1);
  lower.concat(upper).forEach(function (passage) {
    pick(passage.questions, 4).forEach(function (question) {
      questions.push(Object.assign({}, question, { level: passage.level, category: 'reading', passageTitle: passage.title, passage: passage.text }));
    });
  });
  return shuffle(questions).map(randomizeQuestion);
}
function publicQuestion(question) {
  return {
    id: question.id, category: question.category, level: question.level,
    topic: question.topic || '', prompt: question.prompt, options: question.options,
    passageTitle: question.passageTitle || null, passage: question.passage || null
  };
}
function scoreAssessment(questions, answers) {
  const categories = {
    grammar: { correct: 0, total: 0 },
    vocabulary: { correct: 0, total: 0 },
    reading: { correct: 0, total: 0 }
  };
  const levels = {};
  const wrongTopics = {};
  let correctTotal = 0;
  questions.forEach(function (question) {
    const category = categories[question.category];
    const correct = Number(answers[question.id]) === question.correctIndex;
    if (category) {
      category.total++;
      if (correct) { category.correct++; correctTotal++; }
      else { const topic = question.topic || 'Общая грамматика'; wrongTopics[topic] = (wrongTopics[topic] || 0) + 1; }
    }
    const level = question.level || 'A1';
    if (!levels[level]) levels[level] = { correct: 0, total: 0 };
    levels[level].total++;
    if (correct) levels[level].correct++;
  });
  const skillScores = {};
  Object.keys(categories).forEach(function (name) {
    const row = categories[name];
    skillScores[name] = row.total ? Math.round(row.correct / row.total * 100) : 0;
  });
  const byLevel = {};
  Object.keys(levels).forEach(function (name) {
    byLevel[name] = levels[name].total ? Math.round(levels[name].correct / levels[name].total * 100) : 0;
  });
  const ordered = ['A1', 'A2', 'B1', 'B2', 'C1'];
  let level = 'A1';
  for (let i = 0; i < ordered.length; i++) {
    const current = byLevel[ordered[i]];
    const previous = i === 0 ? 100 : byLevel[ordered[i - 1]];
    const threshold = i < 2 ? 60 : 55;
    if (current !== undefined && previous >= 55 && current >= threshold) level = ordered[i];
    else break;
  }
  const weakTopics = Object.keys(wrongTopics).sort(function (a, b) {
    return wrongTopics[b] - wrongTopics[a] || a.localeCompare(b);
  }).slice(0, 8);
  return {
    level: level, overall: Math.round(correctTotal / questions.length * 100),
    skillScores: skillScores, levelScores: byLevel, weakTopics: weakTopics,
    totalQuestions: questions.length, correctAnswers: correctTotal
  };
}

app.post('/api/assessment/start', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    if (!profile || !profile.profile_completed) return res.status(409).json({ ok: false, error: 'profile_incomplete' });
    await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) + '&status=eq.in_progress', {
      method: 'PATCH', body: { status: 'abandoned' }, prefer: 'return=minimal'
    });
    const questions = makeAssessment();
    if (questions.length < 20) return res.status(503).json({ ok: false, error: 'assessment_bank_incomplete' });
    const attemptId = crypto.randomUUID();
    await dbRequest('assessment_attempts', {
      method: 'POST',
      body: { id: attemptId, user_id: req.userId, status: 'in_progress', question_set: questions, started_at: new Date().toISOString() },
      prefer: 'return=minimal'
    });
    res.json({ ok: true, attemptId: attemptId, total: questions.length, questions: questions.map(publicQuestion) });
  } catch (error) {
    console.error('[assessment-start]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось начать диагностику.' });
  }
});
app.post('/api/assessment/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    if (attempt.status === 'completed' && attempt.result) return res.json({ ok: true, result: attempt.result });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const questions = Array.isArray(attempt.question_set) ? attempt.question_set : [];
    const result = scoreAssessment(questions, answers);
    const completedAt = new Date().toISOString();
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: answers, result: result, status: 'completed', completed_at: completedAt },
      prefer: 'return=minimal'
    });
    await updateProfile(req.userId, {
      level: result.level, skill_scores: result.skillScores, level_scores: result.levelScores,
      weak_topics: result.weakTopics, last_assessment_at: completedAt, updated_at: completedAt
    });
    res.json({ ok: true, result: result });
  } catch (error) {
    console.error('[assessment-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результаты диагностики.' });
  }
});

app.get('/api/assessment/current', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.in_progress&select=id,question_set,answers,started_at&order=started_at.desc&limit=1');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt) return res.json({ ok: true, current: null });
    res.json({
      ok: true,
      current: {
        attemptId: attempt.id,
        questions: (attempt.question_set || []).map(publicQuestion),
        answers: attempt.answers || {},
        startedAt: attempt.started_at
      }
    });
  } catch (error) {
    console.error('[assessment-current]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось восстановить диагностику.' });
  }
});

app.post('/api/assessment/:id/save', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=id,status,question_set');
    const attempt = Array.isArray(rows) ? rows[0] : null;
    if (!attempt || attempt.status !== 'in_progress') return res.status(404).json({ ok: false, error: 'attempt_not_found' });
    const incoming = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const allowed = {};
    (attempt.question_set || []).forEach(function (question) {
      const value = incoming[question.id];
      if (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < question.options.length) {
        allowed[question.id] = Number(value);
      }
    });
    await dbRequest('assessment_attempts?id=eq.' + encodeURIComponent(attempt.id), {
      method: 'PATCH', body: { answers: allowed }, prefer: 'return=minimal'
    });
    res.json({ ok: true, saved: Object.keys(allowed).length });
  } catch (error) {
    console.error('[assessment-save]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить ответы.' });
  }
});

app.get('/api/assessment/latest', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('assessment_attempts?user_id=eq.' + encodeURIComponent(req.userId) +
      '&status=eq.completed&select=id,result,completed_at&order=completed_at.desc&limit=1');
    res.json({ ok: true, latest: Array.isArray(rows) ? (rows[0] || null) : null });
  } catch (error) {
    console.error('[assessment-latest]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить результаты.' });
  }
});

const LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
function findUnit(unitId) {
  for (const level of LEVEL_ORDER) {
    const book = CURRICULUM[level];
    if (!book || !Array.isArray(book.units)) continue;
    const unit = book.units.find(function (item) { return item.id === unitId; });
    if (unit) return { unit: unit, level: level, book: book.book };
  }
  return null;
}
app.get('/api/curriculum', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const profile = await getProfile(req.userId);
    const level = String(req.query.level || (profile && profile.level) || 'A1').toUpperCase();
    if (!CURRICULUM[level]) return res.status(404).json({ ok: false, error: 'level_not_found' });
    const units = [];
    LEVEL_ORDER.forEach(function (code) {
      if (!CURRICULUM[code]) return;
      (CURRICULUM[code].units || []).forEach(function (unit) {
        units.push(Object.assign({ level: code, book: CURRICULUM[code].book }, unit));
      });
    });
    const progressRows = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) + '&select=lesson_id,status,best_score,attempts');
    res.json({ ok: true, level: level, units: units, progress: Array.isArray(progressRows) ? progressRows : [] });
  } catch (error) {
    console.error('[curriculum]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить программу.' });
  }
});
app.get('/api/lesson/:id', requireSession, function (req, res) {
  const found = findUnit(req.params.id);
  if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
  res.json({ ok: true, level: found.level, book: found.book, unit: found.unit, detail: FEATURED[req.params.id] || null });
});
app.post('/api/lesson/:id/complete', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const found = findUnit(req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: 'lesson_not_found' });
    const correct = Math.max(0, Number(req.body.correct) || 0);
    const total = Math.max(1, Number(req.body.total) || 1);
    const score = Math.min(100, Math.round(correct / total * 100));
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent(req.params.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId, lesson_id: req.params.id, level: found.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score, best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, status: score >= 80 ? 'mastered' : 'practicing' });
  } catch (error) {
    console.error('[lesson-complete]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить прогресс.' });
  }
});


app.get('/api/reading/:id', requireSession, function (req, res) {
  const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
  if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
  res.json({
    ok: true,
    passage: {
      id: passage.id,
      level: passage.level,
      title: passage.title,
      text: passage.text,
      vocabulary: passage.vocabulary || [],
      questions: (passage.questions || []).map(function (question) {
        return { id: question.id, topic: question.topic, prompt: question.prompt, options: question.options };
      })
    }
  });
});

app.post('/api/reading/:id/submit', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const passage = READING.passages.find(function (item) { return item.id === req.params.id; });
    if (!passage) return res.status(404).json({ ok: false, error: 'reading_not_found' });
    const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    let correct = 0;
    const details = (passage.questions || []).map(function (question) {
      const isCorrect = Number(answers[question.id]) === question.correctIndex;
      if (isCorrect) correct++;
      return {
        id: question.id,
        correct: isCorrect,
        answer: question.options[question.correctIndex],
        explanation: question.explanation
      };
    });
    const total = (passage.questions || []).length || 1;
    const score = Math.round(correct / total * 100);
    const existing = await dbRequest('lesson_progress?user_id=eq.' + encodeURIComponent(req.userId) +
      '&lesson_id=eq.' + encodeURIComponent('reading:' + passage.id) + '&select=attempts,best_score');
    const previous = Array.isArray(existing) && existing[0] ? existing[0] : { attempts: 0, best_score: 0 };
    await dbRequest('lesson_progress?on_conflict=user_id,lesson_id', {
      method: 'POST',
      body: {
        user_id: req.userId,
        lesson_id: 'reading:' + passage.id,
        level: passage.level,
        status: score >= 80 ? 'mastered' : 'practicing',
        last_score: score,
        best_score: Math.max(Number(previous.best_score) || 0, score),
        attempts: (Number(previous.attempts) || 0) + 1,
        last_attempt_at: new Date().toISOString(),
        completed_at: score >= 80 ? new Date().toISOString() : null
      },
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    res.json({ ok: true, score: score, correct: correct, total: total, items: details });
  } catch (error) {
    console.error('[reading-submit]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить результат чтения.' });
  }
});

app.get('/api/reading', requireSession, function (req, res) {
  res.json({ ok: true, passages: READING.passages.map(function (passage) {
    return { id: passage.id, level: passage.level, title: passage.title, text: passage.text, vocabulary: passage.vocabulary || [] };
  }) });
});
app.get('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const rows = await dbRequest('vocabulary_items?user_id=eq.' + encodeURIComponent(req.userId) +
      '&select=id,word,translation,example,due_at,interval_days,repetitions&order=due_at.asc');
    res.json({ ok: true, items: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error('[vocabulary]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось загрузить словарь.' });
  }
});
app.post('/api/vocabulary', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const word = String(req.body.word || '').trim().slice(0, 100);
    const translation = String(req.body.translation || '').trim().slice(0, 200);
    const example = String(req.body.example || '').trim().slice(0, 500);
    if (!word || !translation) return res.status(400).json({ ok: false, error: 'Заполните слово и перевод.' });
    const rows = await dbRequest('vocabulary_items?on_conflict=user_id,word', {
      method: 'POST',
      body: { user_id: req.userId, word: word, translation: translation, example: example || null, due_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    res.json({ ok: true, item: Array.isArray(rows) ? rows[0] : null });
  } catch (error) {
    console.error('[vocabulary-add]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось добавить слово.' });
  }
});
app.post('/api/vocabulary/:id/review', requireSession, async function (req, res) {
  try {
    if (!requireDatabase(res)) return;
    const quality = Math.max(0, Math.min(5, Number(req.body.quality) || 0));
    const rows = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId) + '&select=*');
    const card = Array.isArray(rows) ? rows[0] : null;
    if (!card) return res.status(404).json({ ok: false, error: 'word_not_found' });
    let repetitions = Number(card.repetitions) || 0;
    let interval = Number(card.interval_days) || 0;
    let ease = Number(card.ease_factor) || 2.5;
    if (quality < 3) { repetitions = 0; interval = 1; }
    else {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 6;
      else interval = Math.max(1, Math.round(interval * ease));
      repetitions++;
    }
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
    const dueAt = new Date(Date.now() + interval * 86400000).toISOString();
    const updated = await dbRequest('vocabulary_items?id=eq.' + encodeURIComponent(req.params.id) +
      '&user_id=eq.' + encodeURIComponent(req.userId), {
      method: 'PATCH',
      body: { repetitions: repetitions, interval_days: interval, ease_factor: ease, due_at: dueAt, last_reviewed_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    res.json({ ok: true, item: Array.isArray(updated) ? updated[0] : null });
  } catch (error) {
    console.error('[vocabulary-review]', error.message);
    res.status(503).json({ ok: false, error: 'Не удалось сохранить повторение.' });
  }
});

app.get('/health', function (req, res) {
  res.json({ ok: true, databaseReady: DB_READY, telegramReady: TELEGRAM_READY });
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use(function (req, res) { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.use(function errorHandler(error, req, res, next) {
  console.error('[server]', error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ ok: false, error: 'internal_error' });
});

app.listen(PORT, '0.0.0.0', function () {
  console.log('[english] server listening on ' + PORT);
  console.log('[english] Supabase: ' + (DB_READY ? 'configured' : 'not configured'));
  console.log('[english] Telegram OIDC: ' + (TELEGRAM_READY ? 'configured' : 'not configured'));
});
