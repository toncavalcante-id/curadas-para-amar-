// Servidor do Curadas para Amar — zero dependências (só Node 20+).
// Site público + painel com login. Banco: SQLite (node:sqlite) com fallback JSON (db.mjs).
// Para rodar:  PORT=3000 node server.mjs
// Variáveis: PORT (padrão 3000), DB_PATH (opcional), COOKIE_SECURE=1 (quando atrás de HTTPS com proxy).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore, hashPassword, verifyPassword } from './db.mjs';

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
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY = 12 * 1024 * 1024; // 12 MB (uploads em base64)

const store = await createStore();
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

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

function requireAuth(req) {
  const user = store.getSessionUser(getToken(req));
  return user && user.active ? user : null;
}

function requireAdmin(req) {
  const user = requireAuth(req);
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
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

// ------------------------------ upload de foto ------------------------------
const IMAGE_SIGS = [
  { ext: '.jpg', sig: Buffer.from([0xff, 0xd8, 0xff]) },
  { ext: '.png', sig: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { ext: '.webp', sig: Buffer.from('RIFF') },
];
function detectImage(buf) {
  for (const { ext, sig } of IMAGE_SIGS) {
    if (buf.subarray(0, sig.length).equals(sig)) {
      if (ext === '.webp' && buf.subarray(8, 12).toString() !== 'WEBP') continue;
      return ext;
    }
  }
  return null;
}

// ------------------------------ rotas ------------------------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;
    const method = req.method;

    // ----- API pública -----
    if (pathname === '/api/site' && method === 'GET') {
      return send(res, 200, {
        settings: store.getSettings(),
        gallery: store.listGallery(),
        posts: store.listPosts(),
        products: store.listProducts().filter((p) => p.active),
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
      const it = store.createInterest({ name, whatsapp, email, notes });
      return send(res, 201, { ok: true, id: it.id });
    }

    // ----- Auth do painel -----
    if (pathname === '/api/auth/state' && method === 'GET') {
      const user = requireAuth(req);
      return send(res, 200, { hasUsers: store.countUsers() > 0, user: user || null });
    }

    if (pathname === '/api/auth/setup' && method === 'POST') {
      if (store.countUsers() > 0) return send(res, 403, { error: 'A conta administradora já foi criada. Peça acesso a quem administra.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const name = cleanStr(body.name, 120);
      const password = String(body.password || '');
      if (!/^[a-z0-9._-]{3,60}$/.test(username)) return send(res, 400, { error: 'Usuário inválido (use letras, números, ponto ou traço, mín. 3 caracteres).' });
      if (password.length < 8) return send(res, 400, { error: 'A senha precisa ter ao menos 8 caracteres.' });
      const user = store.createUser({ username, name: name || username, role: 'admin', passwordHash: hashPassword(password) });
      const sess = store.createSession(user.id);
      setSessionCookie(res, sess.token, req);
      return send(res, 201, { ok: true, token: sess.token, user });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!rateLimit(req, 'login', 10)) return send(res, 429, { error: 'Muitas tentativas. Aguarde um minuto.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const user = store.findUserByUsername(username);
      if (!user || !user.active || !verifyPassword(String(body.password || ''), user.passwordHash)) {
        return send(res, 401, { error: 'Usuário ou senha inválidos.' });
      }
      const sess = store.createSession(user.id);
      setSessionCookie(res, sess.token, req);
      return send(res, 200, { ok: true, token: sess.token, user: { id: user.id, username: user.username, name: user.name, role: user.role } });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = getToken(req);
      if (token) store.deleteSession(token);
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, { user });
    }

    if (pathname === '/api/auth/password' && method === 'POST') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const full = store.findUserById(user.id);
      if (!verifyPassword(String(body.currentPassword || ''), full.passwordHash)) return send(res, 400, { error: 'Senha atual incorreta.' });
      if (String(body.newPassword || '').length < 8) return send(res, 400, { error: 'A nova senha precisa ter ao menos 8 caracteres.' });
      store.updateUser(user.id, { passwordHash: hashPassword(String(body.newPassword)) });
      return send(res, 200, { ok: true });
    }

    // ----- Admin: resumo -----
    if (pathname === '/api/admin/summary' && method === 'GET') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, { counts: store.counts(), user });
    }

    // ----- Admin: interessadas -----
    if (pathname === '/api/admin/interests' && method === 'GET') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, store.listInterests());
    }
    if (pathname === '/api/admin/interests.csv' && method === 'GET') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const rows = store.listInterests();
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = ['nome,whatsapp,email,observacoes,criado_em', ...rows.map((r) => [r.name, r.whatsapp, r.email, r.notes, r.createdAt].map(esc).join(','))].join('\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="interessadas.csv"' });
      return res.end('\uFEFF' + csv);
    }
    if (pathname.startsWith('/api/admin/interests/') && method === 'DELETE') {
      const user = requireAuth(req);
      if (!user) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      store.deleteInterest(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: conteúdos -----
    if (pathname === '/api/admin/posts' && method === 'GET') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, store.listPosts());
    }
    if (pathname === '/api/admin/posts' && method === 'POST') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 201, store.createPost({
        title: cleanStr(body.title, 200), excerpt: cleanStr(body.excerpt, 500),
        body: cleanStr(body.body, 20000), category: cleanStr(body.category, 40) || 'noticia',
        dateLabel: cleanStr(body.dateLabel, 60),
      }));
    }
    if (pathname.startsWith('/api/admin/posts/') && method === 'PUT') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['title', 'excerpt', 'body', 'category', 'dateLabel']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], k === 'body' ? 20000 : 500);
      const it = store.updatePost(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Conteúdo não encontrado.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/posts/') && method === 'DELETE') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      store.deletePost(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: produtos -----
    if (pathname === '/api/admin/products' && method === 'GET') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, store.listProducts());
    }
    if (pathname === '/api/admin/products' && method === 'POST') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 201, store.createProduct({
        name: cleanStr(body.name, 200), description: cleanStr(body.description, 1000),
        emoji: cleanStr(body.emoji, 8) || '🛍️',
        priceCents: body.priceCents === null || body.priceCents === '' ? null : Math.round(Number(body.priceCents)),
        active: body.active !== false, sortOrder: Number(body.sortOrder) || 99,
      }));
    }
    if (pathname.startsWith('/api/admin/products/') && method === 'PUT') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['name', 'description', 'emoji']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], 1000);
      if (body.priceCents !== undefined) patch.priceCents = body.priceCents === null || body.priceCents === '' ? null : Math.round(Number(body.priceCents));
      if (body.active !== undefined) patch.active = !!body.active;
      if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder) || 0;
      const it = store.updateProduct(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Produto não encontrado.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/products/') && method === 'DELETE') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      store.deleteProduct(pathname.split('/').pop());
      return send(res, 200, { ok: true });
    }

    // ----- Admin: galeria -----
    if (pathname === '/api/admin/gallery' && method === 'GET') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, store.listGallery());
    }
    if (pathname === '/api/admin/gallery/upload' && method === 'POST') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const dataUrl = String(body.data || '');
      const m = dataUrl.match(/^data:image\/[a-z]+;base64,(.+)$/);
      if (!m) return send(res, 400, { error: 'Envie a foto em base64 (data URL).' });
      const buf = Buffer.from(m[1], 'base64');
      if (buf.length > 8 * 1024 * 1024) return send(res, 400, { error: 'Foto muito grande (máx. 8 MB).' });
      const ext = detectImage(buf);
      if (!ext) return send(res, 400, { error: 'Formato de imagem não reconhecido (use JPG, PNG ou WebP).' });
      const fname = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fname), buf);
      const it = store.createGallery({
        caption: cleanStr(body.caption, 200), category: cleanStr(body.category, 40) || 'galeria',
        image: `/uploads/${fname}`, isCarousel: !!body.isCarousel,
        carouselTag: cleanStr(body.carouselTag, 60), carouselTitle: cleanStr(body.carouselTitle, 200),
        carouselText: cleanStr(body.carouselText, 500), sortOrder: Number(body.sortOrder) || 99,
      });
      return send(res, 201, it);
    }
    if (pathname.startsWith('/api/admin/gallery/') && method === 'PUT') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      const patch = {};
      for (const k of ['caption', 'category', 'carouselTag', 'carouselTitle', 'carouselText', 'image']) if (body[k] !== undefined) patch[k] = cleanStr(body[k], 500);
      if (body.isCarousel !== undefined) patch.isCarousel = !!body.isCarousel;
      if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder) || 0;
      const it = store.updateGallery(pathname.split('/').pop(), patch);
      if (!it) return send(res, 404, { error: 'Foto não encontrada.' });
      return send(res, 200, it);
    }
    if (pathname.startsWith('/api/admin/gallery/') && method === 'DELETE') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const id = pathname.split('/').pop();
      const it = store.listGallery().find((g) => String(g.id) === String(id));
      store.deleteGallery(id);
      if (it?.image?.startsWith('/uploads/')) {
        const f = path.join(PUBLIC_DIR, it.image);
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
      return send(res, 200, { ok: true });
    }

    // ----- Admin: textos do site -----
    if (pathname === '/api/admin/settings' && method === 'GET') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      return send(res, 200, store.getSettings());
    }
    if (pathname === '/api/admin/settings' && method === 'PUT') {
      if (!requireAuth(req)) return send(res, 401, { error: 'Sessão expirada. Entre novamente.' });
      const body = await readBody(req);
      return send(res, 200, store.updateSettings(pickSettings(body)));
    }

    // ----- Admin: contas (só administrador) -----
    if (pathname === '/api/admin/users' && method === 'GET') {
      if (!requireAdmin(req)) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      return send(res, 200, store.listUsers());
    }
    if (pathname === '/api/admin/users' && method === 'POST') {
      if (!requireAdmin(req)) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      const body = await readBody(req);
      const username = cleanStr(body.username, 60).toLowerCase();
      const password = String(body.password || '');
      if (!/^[a-z0-9._-]{3,60}$/.test(username)) return send(res, 400, { error: 'Usuário inválido (letras, números, ponto ou traço, mín. 3 caracteres).' });
      if (password.length < 8) return send(res, 400, { error: 'A senha precisa ter ao menos 8 caracteres.' });
      if (store.findUserByUsername(username)) return send(res, 400, { error: 'Já existe uma conta com esse usuário.' });
      return send(res, 201, store.createUser({
        username, name: cleanStr(body.name, 120) || username,
        role: body.role === 'admin' ? 'admin' : 'editor', passwordHash: hashPassword(password),
      }));
    }
    if (pathname.startsWith('/api/admin/users/') && method === 'PUT') {
      const admin = requireAdmin(req);
      if (!admin) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      const id = pathname.split('/').pop();
      const body = await readBody(req);
      const target = store.findUserById(id);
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
      if (String(admin.id) === String(id) && patch.role === 'editor' && store.listUsers().filter((u) => u.role === 'admin' && u.active).length <= 1) {
        return send(res, 400, { error: 'Não é possível rebaixar o último administrador ativo.' });
      }
      return send(res, 200, store.updateUser(id, patch));
    }
    if (pathname.startsWith('/api/admin/users/') && method === 'DELETE') {
      const admin = requireAdmin(req);
      if (!admin) return send(res, 403, { error: 'Só administradores gerenciam contas.' });
      const id = pathname.split('/').pop();
      if (String(admin.id) === String(id)) return send(res, 400, { error: 'Você não pode excluir a própria conta.' });
      const target = store.findUserById(id);
      if (!target) return send(res, 404, { error: 'Conta não encontrada.' });
      if (target.role === 'admin' && store.listUsers().filter((u) => u.role === 'admin' && u.active).length <= 1) {
        return send(res, 400, { error: 'Não é possível excluir o último administrador.' });
      }
      store.deleteUser(id);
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
