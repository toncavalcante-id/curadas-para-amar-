// Servidor do Curadas para Amar.
// Site público + painel com login. Banco: Neon (Postgres gratuito) quando
// DATABASE_URL está definida (pg-store.mjs); senão SQLite (node:sqlite) com
// fallback JSON (db.mjs). Todas as chamadas ao store são assíncronas (await)
// porque o Postgres não tem chamada síncrona — o SQLite/JSON também funciona
// assim, já que await sobre um valor não-Promise não faz nada.
// Solução gratuita (sem disco pago): login do painel por variável de ambiente
// PANEL_USERS e lista de interessadas no Google Planilhas via Apps Script
// (SHEETS_WEBHOOK_URL). Sem essas variáveis, o comportamento antigo
// (contas e interessadas no banco local) continua valendo.
// Para rodar:  PORT=3000 node server.mjs
// Variáveis: PORT (padrão 3000), DB_PATH (opcional), COOKIE_SECURE=1 (quando atrás de HTTPS com proxy),
//   DATABASE_URL (string de conexão do Neon; sem ela, vale o SQLite local),
//   PANEL_USERS (JSON, ver README), SHEETS_WEBHOOK_URL, SHEETS_URL.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, hashPassword, verifyPassword, newToken, hashToken } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Carrega .env (opcional, sem dependências) — as variáveis da hospedagem têm prioridade.
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch { /* .env opcional */ }

const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY = 12 * 1024 * 1024; // 12 MB (textos do painel; sem upload de foto)

const store = await createStore();

// ------------------------------ usuários do painel por variável de ambiente ----
// PANEL_USERS: JSON com as contas do painel, ex.:
//   [{"username":"tom","password":"senha-forte-aqui","role":"admin","name":"Tom"},
//    {"username":"maria","password":"outra-senha-forte","role":"editor","name":"Maria"}]
// As senhas ficam SÓ na variável de ambiente do Render (segredo, nunca no
// repositório). No startup elas viram hash PBKDF2 em memória e o texto
// original é descartado — nunca é logado. Só quem tem acesso ao Render
// consegue criar, trocar ou remover contas: é o Tom.
// Sem PANEL_USERS, valem as contas do banco local (comportamento antigo).
const SHEETS_WEBHOOK_URL = (process.env.SHEETS_WEBHOOK_URL || '').trim();
const SHEETS_URL = (process.env.SHEETS_URL || '').trim();
const envUsers = [];
try {
  const raw = (process.env.PANEL_USERS || '').trim();
  if (raw) {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('PANEL_USERS precisa ser uma lista JSON');
    for (const u of parsed) {
      const username = String(u?.username || '').trim().toLowerCase();
      const password = String(u?.password || '');
      if (!/^[a-z0-9._-]{3,60}$/.test(username)) throw new Error(`PANEL_USERS: usuário inválido "${username}" (letras, números, ponto ou traço, mín. 3 caracteres)`);
      if (password.length < 8) throw new Error(`PANEL_USERS: a senha de "${username}" precisa ter ao menos 8 caracteres`);
      if (envUsers.some((x) => x.username === username)) throw new Error(`PANEL_USERS: usuário repetido "${username}"`);
      envUsers.push({
        id: `env:${username}`, username,
        name: String(u?.name || username).trim().slice(0, 120),
        role: u?.role === 'admin' ? 'admin' : 'editor', active: true,
        createdAt: '', passwordHash: hashPassword(password), fromEnv: true,
      });
    }
    console.log(`[auth] ${envUsers.length} conta(s) do painel carregada(s) da variável PANEL_USERS`);
  }
} catch (err) {
  console.error('[auth] PANEL_USERS inválido — o servidor vai subir sem as contas da variável:', err.message);
  envUsers.length = 0;
}
const findEnvUser = (username) => envUsers.find((u) => u.username === String(username || '').toLowerCase()) || null;
const publicEnvUser = (u) => u && { id: u.id, username: u.username, name: u.name, role: u.role, active: true, createdAt: '', fromEnv: true };
async function listAllUsers() {
  const dbUsers = await store.listUsers();
  const seen = new Set(envUsers.map((u) => u.username));
  return [...envUsers.map(publicEnvUser), ...dbUsers.filter((u) => !seen.has(u.username))];
}
async function countAllUsers() { return (await listAllUsers()).length; }

// Sessões das contas da variável de ambiente: só em memória (Map), 7 dias.
// Se o serviço reiniciar, a pessoa só precisa entrar de novo — a conta não se perde.
const envSessions = new Map(); // hash do token -> { user, expiresAt }
function createEnvSession(user) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
  envSessions.set(hashToken(token), { user: publicEnvUser(user), expiresAt });
  return { token, expiresAt };
}
function getEnvSessionUser(token) {
  if (!token) return null;
  const s = envSessions.get(hashToken(token));
  if (!s || s.expiresAt <= new Date().toISOString()) { if (s) envSessions.delete(hashToken(token)); return null; }
  return s.user;
}
function deleteEnvSession(token) { if (token) envSessions.delete(hashToken(token)); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.csv': 'text/csv; charset=utf-8',
};

// ------------------------------ utilidades ------------------------------
function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body muito grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('='));
  }
  return out;
}

function getToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return parseCookies(req).cpa_session || null;
}

function setSessionCookie(res, token, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  res.setHeader('Set-Cookie', `cpa_session=${token}; HttpOnly; Path=/; Max-Age=${7 * 86400}; SameSite=Lax${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'cpa_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
}

async function requireAuth(req) {
  // Contas da variável de ambiente têm prioridade sobre as do banco.
  const envUser = getEnvSessionUser(getToken(req));
  if (envUser) return envUser;
  const user = await store.getSessionUser(getToken(req));
  return user && user.active ? user : null;
}

async function requireAdmin(req) {
  const user = await requireAuth(req);
  return user && user.role === 'admin' ? user : null;
}

// Limite simples por IP para os endpoints públicos (evita spam no formulário).
const hits = new Map();
function rateLimit(req, key, max = 30, windowMs = 60000) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'x';
  const k = `${key}:${ip}`;
  const now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(k, arr);
  return arr.length <= max;
}

function validEmail(e) { return !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

// ------------------------------ interessadas no Google Planilhas ----------
// Se SHEETS_WEBHOOK_URL estiver definido, a lista vive na Planilha Google
// (Apps Script, ver apps-script/Code.gs) e sobrevive a reinícios no plano
// gratuito. Sem ele, tudo continua salvo no banco local como antes.
async function sendInterestToSheets(interest) {
  if (!SHEETS_WEBHOOK_URL) return false;
  const res = await fetch(SHEETS_WEBHOOK_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(interest), signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Planilha respondeu HTTP ${res.status}`);
  return true;
}
async function listInterestsFromSheets() {
  const url = SHEETS_WEBHOOK_URL + (SHEETS_WEBHOOK_URL.includes('?') ? '&' : '?') + 'action=list';
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Planilha respondeu HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('Planilha devolveu um formato inesperado');
  return data.map((r, i) => ({
    id: r.id ?? `sheets-${i + 1}`, name: String(r.name || ''), whatsapp: String(r.whatsapp || ''),
    email: String(r.email || ''), notes: String(r.notes || ''), createdAt: String(r.createdAt || ''),
  }));
}
// Devolve a lista de onde ela estiver: Planilha primeiro, banco local se falhar.
async function getInterestsList() {
  if (SHEETS_WEBHOOK_URL) {
    try { return await listInterestsFromSheets(); }
    catch (err) { console.log('[interests] não consegui ler a Planilha, usando a lista local:', err.message); }
  }
  return await store.listInterests();
}
function cleanStr(v, max = 500) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
function pickSettings(body) {
  const allowed = ['aboutBig', 'aboutText', 'encounterAudience', 'encounterDateText', 'encounterDesc',
    'encounterLocationText', 'encounterPriceText', 'encounterTitle', 'instagramUrl', 'verse', 'verseRef',
    'welcomeText', 'whatsappText'];
  const out = {};
  for (const k of allowed) if (body[k] !== undefined) out[k] = cleanStr(body[k], 4000);
  return out;
}

// ------------------------------ arquivos estáticos ------------------------------
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (rel === 'admin' || rel === 'painel') rel = 'admin.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'proibido' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (pathname === '/' || pathname === '/admin') return serveStatic(req, res, pathname === '/' ? '/' : '/admin.html');
    return send(res, 404, { error: 'não encontrado' });
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : (ext === '.css' || ext === '.js' ? 'no-cache' : 'public, max-age=86400'),
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

// Upload de foto pelo painel: removido. Arquivos enviados iriam para
// public/uploads, no disco efêmero do Render Free, e se perderiam no
// reinício. Fotos novas entram pelo GitHub/Muse (ver README). A edição de
// legenda/categoria das fotos existentes (PUT /api/admin/gallery/:id)
// continua, porque é dado no banco e persiste.

// ------------------------------ rotas ------------------------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;
    const method = req.method;

    // ----- API pública -----
    if (pathname === '/api/site' && method === 'GET') {
      return send(res, 200, {
        settings: await store.getSettings(),
        gallery: await store.listGallery(),
        posts: await store.listPosts(),
        products: (await store.listProducts()).filter((p) => p.active),
      });
    }

    if (pathname === '/api/interests' && method === 'POST') {
      if (!rateLimit(req, 'interest', 10)) return send(res, 429, { error: 'Muitas tentativas. Tente novamente em instantes.' });
      const body = await readBody(req);
      const name = cleanStr(body.name, 120);
      const whatsapp = cleanStr(body.whatsapp, 40);
      const email = cleanStr(body.email, 120);
      const notes = cleanStr(body.notes, 1000);
      if (name.length < 2) return send(res, 400, { error: 'Informe seu nome.' });
      if (!whatsapp && !email) return send(res, 400, { error: 'Informe WhatsApp ou e-mail para avisarmos você.' });
      if (!validEmail(email)) return send(res, 400, { error: 'E-mail inválido.' });
      const interest = { name, whatsapp, email, notes };
      if (SHEETS_WEBHOOK_URL) {
        try {
          await sendInterestToSheets(interest);
          // Salvo na Planilha: não salva localmente para não duplicar a lista.
          return send(res, 201, { ok: true, id: 'sheets', savedTo: 'sheets' });
        } catch (err) {
          // Planilha fora do ar: salva localmente para não perder a inscrição.
          console.log('[interests] Planilha indisponível, salvando localmente:', err.message);
        }
      }
      const it = await store.createInterest(interest);
      return send(res, 201, { ok: true, id: it.id, savedTo: 'local' });
    }

    // ----- Auth do painel -----
    if (pathname === '/api/auth/state' && method === 'GET') {
      const user = await requireAuth(req);
      return send(res, 200, { hasUsers: await countAllUsers() > 0, user: user || null, panelUsersManagedByEnv: envUsers.length > 0 });
    }

    if (pathname === '/api/auth/setup' && method === 'POST') {
      if (envUsers.length > 0) return send(res, 403, { error: 'As contas do painel são gerenciadas pela variável PANEL_USERS no Render. Peça acesso a quem administra.' });
      if (await store.countUsers() > 0) return send(res, 403, { error: 'A conta administradora já foi criada. Peça acesso a quem administra.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const name = cleanStr(body.name, 120);
      const password = String(body.password || '');
      if (!/^[a-z0-9._-]{3,60}$/.test(username)) return send(res, 400, { error: 'Usuário inválido (use letras, números, ponto ou traço, mín. 3 caracteres).' });
      if (password.length < 8) return send(res, 400, { error: 'A senha precisa ter ao menos 8 caracteres.' });
      const user = await store.createUser({ username, name: name || username, role: 'admin', passwordHash: hashPassword(password) });
      const sess = await store.createSession(user.id);
      setSessionCookie(res, sess.token, req);
      return send(res, 201, { ok: true, token: sess.token, user });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!rateLimit(req, 'login', 10)) return send(res, 429, { error: 'Muitas tentativas. Aguarde um minuto.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const envUser = findEnvUser(username);
      if (envUser) {
        if (!verifyPassword(String(body.password || ''), envUser.passwordHash)) {
          return send(res, 401, { error: 'Usuário ou senha inválidos.' });
        }
        const sess = createEnvSession(envUser);
        setSessionCookie(res, sess.token, req);
        return send(res, 200, { ok: true, token: sess.token, user: publicEnvUser(envUser) });
      }
      const user = await store.findUserByUsername(username);
      if (!user || !user.active || !verifyPassword(String(body.password || ''), user.passwordHash)) {
        return send(res, 401, { error: 'Usuário ou senha inválidos.' });
      }
      const sess = await store.createSession(user.id);
      setSessionCookie(res, sess.token, req);
      return send(res, 200, { ok: true, token: sess.token, user: { id: user.id, username: user.username, name: user.name, role: user.role } });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = getToken(req);
      if (token) { await store.deleteSession(token); deleteEnvSession(token); }
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, { user });
    }

    if (pathname === '/api/auth/password' && method === 'POST') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      if (user.fromEnv) return send(res, 400, { error: 'A senha desta conta só pode ser trocada na variável PANEL_USERS no Render.' });
      const body = await readBody(req);
      const full = await store.findUserById(user.id);
      if (!verifyPassword(String(body.currentPassword || ''), full.passwordHash)) return send(res, 400, { error: 'Senha atual incorreta.' });
      if (String(body.newPassword || '').length < 8) return send(res, 400, { error: 'A nova senha precisa ter ao menos 8 caracteres.' });
      await store.updateUser(user.id, { passwordHash: hashPassword(String(body.newPassword)) });
      return send(res, 200, { ok: true });
    }

    // ----- Admin: configuração (para o painel mostrar onde estão os dados) -----
    if (pathname === '/api/admin/config' && method === 'GET') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, { sheetsUrl: SHEETS_URL || null, sheetsEnabled: !!SHEETS_WEBHOOK_URL, panelUsersManagedByEnv: envUsers.length > 0 });
    }

    // ----- Admin: resumo -----
    if (pathname === '/api/admin/summary' && method === 'GET') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const counts = await store.counts();
      counts.users = await countAllUsers();
      if (SHEETS_WEBHOOK_URL) {
        try { counts.interests = (await listInterestsFromSheets()).length; } catch { /* mantém a contagem local */ }
      }
      return send(res, 200, { counts, user });
    }

    // ----- Admin: interessadas -----
    if (pathname === '/api/admin/interests' && method === 'GET') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, await getInterestsList());
    }
    if (pathname === '/api/admin/interests.csv' && method === 'GET') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const rows = await getInterestsList();
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = ['nome,whatsapp,email,observacoes,criado_em', ...rows.map((r) => [r.name, r.whatsapp, r.email, r.notes, r.createdAt].map(esc).join(','))].join('\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="interessadas.csv"' });
      return res.end('\uFEFF' + csv);
    }
    if (pathname.startsWith('/api/admin/interests/') && method === 'DELETE') {
      const user = await requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      if (SHEETS_WEBHOOK_URL) return send(res, 400, { error: 'A lista está no Google Planilhas — apague a linha direto na planilha.' });
      await store.deleteInterest(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: conteúdos -----
    if (pathname === '/api/admin/posts' && method === 'GET') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, await store.listPosts());
    }
    if (pathname === '/api/admin/posts' && method === 'POST') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 201, await store.createPost({
        title: cleanStr(body.title, 200), excerpt: cleanStr(body.excerpt, 500),
        body: cleanStr(body.body, 20000), category: cleanStr(body.category, 40) || 'noticia',
        dateLabel: cleanStr(body.dateLabel, 60),
      }));
    }
    if (pathname.startsWith('/api/admin/posts/') && method === 'PUT') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['title', 'excerpt', 'body', 'category', 'dateLabel']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], k === 'body' ? 20000 : 500);
      const it = await store.updatePost(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Conteúdo não encontrado.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/posts/') && method === 'DELETE') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      await store.deletePost(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: produtos -----
    if (pathname === '/api/admin/products' && method === 'GET') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, await store.listProducts());
    }
    if (pathname === '/api/admin/products' && method === 'POST') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 201, await store.createProduct({
        name: cleanStr(body.name, 200), description: cleanStr(body.description, 1000),
        emoji: cleanStr(body.emoji, 8) || '🛍️',
        priceCents: body.priceCents === null || body.priceCents === '' ? null : Math.round(Number(body.priceCents)),
        active: body.active !== false, sortOrder: Number(body.sortOrder) || 99,
      }));
    }
    if (pathname.startsWith('/api/admin/products/') && method === 'PUT') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['name', 'description', 'emoji']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], 1000);
      if (body.priceCents !== undefined) patch.priceCents = body.priceCents === null || body.priceCents === '' ? null : Math.round(Number(body.priceCents));
      if (body.active !== undefined) patch.active = !!body.active;
      if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder) || 0;
      const it = await store.updateProduct(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Produto não encontrado.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/products/') && method === 'DELETE') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      await store.deleteProduct(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: galeria -----
    if (pathname === '/api/admin/gallery' && method === 'GET') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, await store.listGallery());
    }
    // Upload de foto pelo painel: DESATIVADO de propósito. No plano gratuito
    // o arquivo iria para public/uploads, no disco efêmero do Render, e se
    // perderia no reinício — então o botão não existe mais no painel e esta
    // rota devolve 410. Fotos novas entram pelo GitHub/Muse (ver README).
    // Editar legenda/categoria das fotos que já existem continua funcionando
    // (PUT /api/admin/gallery/:id), porque isso é dado no banco Neon e persiste.
    if (pathname === '/api/admin/gallery/upload' && method === 'POST') {
      return send(res, 410, { error: 'Upload de foto pelo painel está desativado. Envie a foto pelo GitHub/Muse — veja o README.' });
    }
    if (pathname.startsWith('/api/admin/gallery/') && method === 'PUT') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['caption', 'category', 'carouselTag', 'carouselTitle', 'carouselText', 'image']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], 500);
      if (body.isCarousel !== undefined) patch.isCarousel = !!body.isCarousel;
      if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder) || 0;
      const it = await store.updateGallery(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Foto não encontrada.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/gallery/') && method === 'DELETE') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const id = pathname.split('/').pop();
      const it = (await store.listGallery()).find((g) => String(g.id) === String(id));
      await store.deleteGallery(id);
      if (it?.image?.startsWith('/uploads/')) {
        const f = path.join(PUBLIC_DIR, it.image);
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
      return send(res, 200, { ok: true });
    }

    // ----- Admin: textos do site -----
    if (pathname === '/api/admin/settings' && method === 'GET') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, await store.getSettings());
    }
    if (pathname === '/api/admin/settings' && method === 'PUT') {
      if (!await requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 200, await store.updateSettings(pickSettings(body)));
    }

    // ----- Admin: contas (só administrador) -----
    if (pathname === '/api/admin/users' && method === 'GET') {
      if (!await requireAdmin(req)) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      return send(res, 200, await listAllUsers());
    }
    if (pathname === '/api/admin/users' && method === 'POST') {
      if (!await requireAdmin(req)) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      if (envUsers.length > 0) return send(res, 403, { error: 'As contas são gerenciadas pela variável PANEL_USERS no Render. Edite a variável para criar, trocar ou remover contas.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const password = String(body.password || '');
      if (!/^[a-z0-9._-]{3,60}$/.test(username)) return send(res, 400, { error: 'Usuário inválido (letras, números, ponto ou traço, mín. 3 caracteres).' });
      if (password.length < 8) return send(res, 400, { error: 'A senha precisa ter ao menos 8 caracteres.' });
      if (await store.findUserByUsername(username)) return send(res, 400, { error: 'Já existe uma conta com esse usuário.' });
      return send(res, 201, await store.createUser({
        username, name: cleanStr(body.name, 120) || username,
        role: body.role === 'admin' ? 'admin' : 'editor', passwordHash: hashPassword(password),
      }));
    }
    if (pathname.startsWith('/api/admin/users/') && method === 'PUT') {
      const admin = await requireAdmin(req);
      if (!admin) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      const id = pathname.split('/').pop();
      if (String(id).startsWith('env:')) return send(res, 403, { error: 'Esta conta é gerenciada pela variável PANEL_USERS no Render.' });
      const body = await readBody(req);
      const target = await store.findUserById(id);
      if (!target) return send(res, 404, { error: 'Conta não encontrada.' });
      if (String(admin.id) === String(id) && body.active === false) return send(res, 400, { error: 'Você não pode desativar a própria conta.' });
      const patch = {};
      if (body.name !== undefined) patch.name = cleanStr(body.name, 120);
      if (body.role !== undefined) patch.role = body.role === 'admin' ? 'admin' : 'editor';
      if (body.active !== undefined) patch.active = !!body.active;
      if (body.password) {
        if (String(body.password).length < 8) return send(res, 400, { error: 'A nova senha precisa ter ao menos 8 caracteres.' });
        patch.passwordHash = hashPassword(String(body.password));
      }
      if (String(admin.id) === String(id) && patch.role === 'editor' && (await listAllUsers()).filter((u) => u.role === "admin" && u.active).length <= 1) {
        return send(res, 400, { error: 'Não é possível rebaixar o último administrador ativo.' });
      }
      return send(res, 200, await store.updateUser(id, patch));
    }
    if (pathname.startsWith('/api/admin/users/') && method === 'DELETE') {
      const admin = await requireAdmin(req);
      if (!admin) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      const id = pathname.split('/').pop();
      if (String(id).startsWith('env:')) return send(res, 403, { error: 'Esta conta é gerenciada pela variável PANEL_USERS no Render.' });
      if (String(admin.id) === String(id)) return send(res, 400, { error: 'Você não pode excluir a própria conta.' });
      const target = await store.findUserById(id);
      if (!target) return send(res, 404, { error: 'Conta não encontrada.' });
      if (target.role === 'admin' && (await listAllUsers()).filter((u) => u.role === "admin" && u.active).length <= 1) {
        return send(res, 400, { error: 'Não é possível excluir o último administrador.' });
      }
      await store.deleteUser(id);
      return send(res, 200, { ok: true });
    }

    // ----- Saúde / estáticos -----
    if (pathname === '/api/health' && method === 'GET') {
      return send(res, 200, { ok: true, db: store.kind, time: new Date().toISOString() });
    }
    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'rota não encontrada' });

    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[erro]', err);
    if (!res.headersSent) send(res, 500, { error: 'Erro interno. Tente novamente.' });
  }
});

server.listen(PORT, () => {
  console.log(`Curadas para Amar no ar em http://localhost:${PORT} (banco: ${store.kind})`);
  console.log(`Painel: http://localhost:${PORT}/admin.html`);
});
