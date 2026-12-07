// Camada de dados do Curadas para Amar.
// Banco principal quando DATABASE_URL está definida: Neon (Postgres gratuito),
// em pg-store.mjs — as edições do painel passam a sobreviver a reinícios do
// Render Free. Sem DATABASE_URL: SQLite (node:sqlite, embutido no Node 22+),
// arquivo único em data/curadas.db. Fallback automático: se o Node não tiver
// node:sqlite (Node < 22.5), usa um arquivo JSON (data/curadas.json) com a
// mesma interface — o restante do app não percebe a troca.
//
// Tabelas: settings (1 linha), gallery, posts, products, interests, users, sessions.
// Senhas: PBKDF2-SHA256 (100 mil iterações). Sessões: token aleatório, hash SHA-256, 7 dias.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'curadas.db');
const JSON_PATH = path.join(DATA_DIR, 'curadas.json');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  return `pbkdf2$100000$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  try {
    const [, iters, salt, hash] = stored.split('$');
    const calc = crypto.pbkdf2Sync(password, salt, Number(iters), 32, 'sha256').toString('hex');
    return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const SESSION_DAYS = 7;

function loadSeed() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'seed.json'), 'utf8'));
  } catch {
    // Se o seed.json não foi enviado ao repositório, sobe com conteúdo vazio
    // em vez de derrubar o deploy — o painel pode cadastrar tudo depois.
    console.log('[db] seed.json não encontrado, usando seed vazio');
    return {
      settings: { aboutBig: '', aboutText: '', encounterAudience: '', encounterDateText: '', encounterDesc: '', encounterLocationText: '', encounterPriceText: '', encounterTitle: 'Curadas para Amar', instagramUrl: '', verse: '', verseRef: '', welcomeText: '', whatsappText: '' },
      gallery: [], posts: [], products: [],
    };
  }
}

// ---------------------------------------------------------------- SQLite ----
async function createSqliteStore() {
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      aboutBig TEXT, aboutText TEXT, encounterAudience TEXT, encounterDateText TEXT,
      encounterDesc TEXT, encounterLocationText TEXT, encounterPriceText TEXT,
      encounterTitle TEXT, instagramUrl TEXT, verse TEXT, verseRef TEXT,
      welcomeText TEXT, whatsappText TEXT
    );
    CREATE TABLE IF NOT EXISTS gallery (
      id INTEGER PRIMARY KEY AUTOINCREMENT, assetKey TEXT, caption TEXT,
      carouselTag TEXT, carouselText TEXT, carouselTitle TEXT, category TEXT,
      image TEXT, isCarousel INTEGER DEFAULT 0, sortOrder INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, category TEXT,
      dateLabel TEXT, excerpt TEXT, title TEXT, createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT, active INTEGER DEFAULT 1,
      description TEXT, emoji TEXT, name TEXT, priceCents INTEGER, sortOrder INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS interests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, whatsapp TEXT,
      email TEXT, notes TEXT, createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
      name TEXT, role TEXT NOT NULL DEFAULT 'editor', active INTEGER DEFAULT 1,
      passwordHash TEXT NOT NULL, createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tokenHash TEXT NOT NULL, expiresAt TEXT NOT NULL, createdAt TEXT DEFAULT (datetime('now'))
    );
  `);

  const seedIfEmpty = () => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM settings').get().n;
    if (n > 0) return;
    const seed = loadSeed();
    const s = seed.settings;
    db.prepare(`INSERT INTO settings (id, aboutBig, aboutText, encounterAudience, encounterDateText,
      encounterDesc, encounterLocationText, encounterPriceText, encounterTitle, instagramUrl,
      verse, verseRef, welcomeText, whatsappText) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      s.aboutBig, s.aboutText, s.encounterAudience, s.encounterDateText, s.encounterDesc,
      s.encounterLocationText, s.encounterPriceText, s.encounterTitle, s.instagramUrl,
      s.verse, s.verseRef, s.welcomeText, s.whatsappText);
    const g = db.prepare(`INSERT INTO gallery (assetKey, caption, carouselTag, carouselText, carouselTitle,
      category, image, isCarousel, sortOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of seed.gallery) g.run(it.assetKey, it.caption, it.carouselTag, it.carouselText, it.carouselTitle, it.category, it.image, it.isCarousel ? 1 : 0, it.sortOrder);
    const p = db.prepare('INSERT INTO posts (body, category, dateLabel, excerpt, title) VALUES (?, ?, ?, ?, ?)');
    for (const it of seed.posts) p.run(it.body, it.category, it.dateLabel, it.excerpt, it.title);
    const pr = db.prepare('INSERT INTO products (active, description, emoji, name, priceCents, sortOrder) VALUES (1, ?, ?, ?, ?, ?)');
    for (const it of seed.products) pr.run(it.description, it.emoji, it.name, it.priceCents, it.sortOrder);
  };
  seedIfEmpty();

  // Sincronização deploy-only das imagens do carrossel.
  // O seed.json só alimenta o banco quando ele está vazio, então trocar a
  // foto de um slide no seed não mudava o site ao vivo — era preciso um
  // segundo passo no painel. Agora, a cada startup, só o campo `image` dos
  // itens do carrossel (identificados pelo assetKey, que não muda quando a
  // foto é trocada) é copiado do seed para o banco. Todo o resto — título,
  // texto, etiqueta, legenda e categoria, inclusive edições feitas no
  // painel — fica intocado. Se a foto foi excluída no painel (assetKey sem
  // linha no banco), nada é recriado. Fotos novas (assetKey novo) continuam
  // entrando só no seed inicial, como antes.
  const syncCarouselImages = () => {
    const seed = loadSeed();
    const rows = db.prepare('SELECT id, assetKey, image FROM gallery').all();
    const upd = db.prepare('UPDATE gallery SET image=? WHERE id=?');
    let changed = 0;
    for (const it of seed.gallery || []) {
      if (!it.isCarousel || !it.assetKey || !it.image) continue;
      const row = rows.find((r) => r.assetKey === it.assetKey);
      if (row && row.image !== it.image) { upd.run(it.image, row.id); changed++; }
    }
    if (changed) console.log(`[db] carrossel: ${changed} imagem(ns) sincronizada(s) do seed (títulos/textos do painel preservados)`);
  };
  syncCarouselImages();

  const row = (stmt, ...a) => stmt.get(...a) || null;
  const all = (stmt, ...a) => stmt.all(...a);
  const normGallery = (r) => r && { ...r, isCarousel: !!r.isCarousel };
  const normProduct = (r) => r && { ...r, active: !!r.active };
  const normUser = (r) => r && { ...r, active: !!r.active };

  return {
    kind: 'sqlite',
    getSettings() { return row(db.prepare('SELECT * FROM settings WHERE id = 1')); },
    updateSettings(patch) {
      const cur = this.getSettings();
      const next = { ...cur, ...patch };
      db.prepare(`UPDATE settings SET aboutBig=?, aboutText=?, encounterAudience=?, encounterDateText=?,
        encounterDesc=?, encounterLocationText=?, encounterPriceText=?, encounterTitle=?, instagramUrl=?,
        verse=?, verseRef=?, welcomeText=?, whatsappText=? WHERE id=1`).run(
        next.aboutBig, next.aboutText, next.encounterAudience, next.encounterDateText, next.encounterDesc,
        next.encounterLocationText, next.encounterPriceText, next.encounterTitle, next.instagramUrl,
        next.verse, next.verseRef, next.welcomeText, next.whatsappText);
      return this.getSettings();
    },
    listGallery() { return all(db.prepare('SELECT * FROM gallery ORDER BY sortOrder, id')).map(normGallery); },
    createGallery(d) {
      const r = db.prepare(`INSERT INTO gallery (assetKey, caption, carouselTag, carouselText, carouselTitle,
        category, image, isCarousel, sortOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        d.assetKey || null, d.caption || '', d.carouselTag || '', d.carouselText || '', d.carouselTitle || '',
        d.category || 'galeria', d.image, d.isCarousel ? 1 : 0, d.sortOrder ?? 99);
      return normGallery(row(db.prepare('SELECT * FROM gallery WHERE id=?'), r.lastInsertRowid));
    },
    updateGallery(id, patch) {
      const cur = row(db.prepare('SELECT * FROM gallery WHERE id=?'), id);
      if (!cur) return null;
      const n = { ...cur, ...patch, isCarousel: patch.isCarousel !== undefined ? (patch.isCarousel ? 1 : 0) : cur.isCarousel };
      db.prepare(`UPDATE gallery SET assetKey=?, caption=?, carouselTag=?, carouselText=?, carouselTitle=?,
        category=?, image=?, isCarousel=?, sortOrder=? WHERE id=?`).run(
        n.assetKey, n.caption, n.carouselTag, n.carouselText, n.carouselTitle, n.category, n.image, n.isCarousel, n.sortOrder, id);
      return normGallery(row(db.prepare('SELECT * FROM gallery WHERE id=?'), id));
    },
    deleteGallery(id) { db.prepare('DELETE FROM gallery WHERE id=?').run(id); },
    listPosts() { return all(db.prepare('SELECT * FROM posts ORDER BY id DESC')); },
    createPost(d) {
      const r = db.prepare('INSERT INTO posts (body, category, dateLabel, excerpt, title) VALUES (?, ?, ?, ?, ?)').run(
        d.body || '', d.category || 'noticia', d.dateLabel || '', d.excerpt || '', d.title || '');
      return row(db.prepare('SELECT * FROM posts WHERE id=?'), r.lastInsertRowid);
    },
    updatePost(id, patch) {
      const cur = row(db.prepare('SELECT * FROM posts WHERE id=?'), id);
      if (!cur) return null;
      const n = { ...cur, ...patch };
      db.prepare('UPDATE posts SET body=?, category=?, dateLabel=?, excerpt=?, title=? WHERE id=?').run(
        n.body, n.category, n.dateLabel, n.excerpt, n.title, id);
      return row(db.prepare('SELECT * FROM posts WHERE id=?'), id);
    },
    deletePost(id) { db.prepare('DELETE FROM posts WHERE id=?').run(id); },
    listProducts() { return all(db.prepare('SELECT * FROM products ORDER BY sortOrder, id')).map(normProduct); },
    createProduct(d) {
      const r = db.prepare('INSERT INTO products (active, description, emoji, name, priceCents, sortOrder) VALUES (?, ?, ?, ?, ?, ?)').run(
        d.active === false ? 0 : 1, d.description || '', d.emoji || '🛍️', d.name || '', d.priceCents ?? null, d.sortOrder ?? 99);
      return normProduct(row(db.prepare('SELECT * FROM products WHERE id=?'), r.lastInsertRowid));
    },
    updateProduct(id, patch) {
      const cur = row(db.prepare('SELECT * FROM products WHERE id=?'), id);
      if (!cur) return null;
      const n = { ...cur, ...patch, active: patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active };
      db.prepare('UPDATE products SET active=?, description=?, emoji=?, name=?, priceCents=?, sortOrder=? WHERE id=?').run(
        n.active, n.description, n.emoji, n.name, n.priceCents ?? null, n.sortOrder, id);
      return normProduct(row(db.prepare('SELECT * FROM products WHERE id=?'), id));
    },
    deleteProduct(id) { db.prepare('DELETE FROM products WHERE id=?').run(id); },
    listInterests() { return all(db.prepare('SELECT * FROM interests ORDER BY id DESC')); },
    createInterest(d) {
      const r = db.prepare('INSERT INTO interests (name, whatsapp, email, notes) VALUES (?, ?, ?, ?)').run(
        d.name, d.whatsapp || '', d.email || '', d.notes || '');
      return row(db.prepare('SELECT * FROM interests WHERE id=?'), r.lastInsertRowid);
    },
    deleteInterest(id) { db.prepare('DELETE FROM interests WHERE id=?').run(id); },
    countUsers() { return db.prepare('SELECT COUNT(*) AS n FROM users').get().n; },
    listUsers() { return all(db.prepare('SELECT id, username, name, role, active, createdAt FROM users ORDER BY id')).map(normUser); },
    findUserByUsername(u) { return normUser(row(db.prepare('SELECT * FROM users WHERE username=?'), u)); },
    findUserById(id) { return normUser(row(db.prepare('SELECT * FROM users WHERE id=?'), id)); },
    createUser(d) {
      const r = db.prepare('INSERT INTO users (username, name, role, active, passwordHash) VALUES (?, ?, ?, 1, ?)').run(
        d.username, d.name || '', d.role === 'admin' ? 'admin' : 'editor', d.passwordHash);
      return normUser(row(db.prepare('SELECT id, username, name, role, active, createdAt FROM users WHERE id=?'), r.lastInsertRowid));
    },
    updateUser(id, patch) {
      const cur = row(db.prepare('SELECT * FROM users WHERE id=?'), id);
      if (!cur) return null;
      const n = { ...cur, ...patch, active: patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active };
      db.prepare('UPDATE users SET username=?, name=?, role=?, active=?, passwordHash=? WHERE id=?').run(
        n.username, n.name, n.role === 'admin' ? 'admin' : 'editor', n.active, n.passwordHash, id);
      return normUser(row(db.prepare('SELECT id, username, name, role, active, createdAt FROM users WHERE id=?'), id));
    },
    deleteUser(id) { db.prepare('DELETE FROM users WHERE id=?').run(id); },
    createSession(userId) {
      const token = newToken();
      const exp = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
      db.prepare('INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)').run(userId, hashToken(token), exp);
      return { token, expiresAt: exp };
    },
    getSessionUser(token) {
      if (!token) return null;
      const s = row(db.prepare("SELECT * FROM sessions WHERE tokenHash=? AND expiresAt > datetime('now')"), hashToken(token));
      if (!s) return null;
      return this.findUserById(s.userId);
    },
    deleteSession(token) { db.prepare('DELETE FROM sessions WHERE tokenHash=?').run(hashToken(token)); },
    counts() {
      return {
        interests: db.prepare('SELECT COUNT(*) AS n FROM interests').get().n,
        posts: db.prepare('SELECT COUNT(*) AS n FROM posts').get().n,
        products: db.prepare('SELECT COUNT(*) AS n FROM products').get().n,
        gallery: db.prepare('SELECT COUNT(*) AS n FROM gallery').get().n,
        users: this.countUsers(),
      };
    },
  };
}

// ------------------------------------------------------------------ JSON ----
function createJsonStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let data;
  if (fs.existsSync(JSON_PATH)) {
    data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  } else {
    const seed = loadSeed();
    data = {
      settings: { id: 1, ...seed.settings },
      gallery: seed.gallery.map((g, i) => ({ id: i + 1, ...g })),
      posts: seed.posts.map((p, i) => ({ id: i + 1, ...p, createdAt: new Date().toISOString() })),
      products: seed.products.map((p, i) => ({ id: i + 1, active: true, ...p })),
      interests: [], users: [], sessions: [],
      seq: { gallery: 12, posts: 4, products: 5, interests: 1, users: 1, sessions: 1 },
    };
    save();
  }
  function save() {
    const tmp = JSON_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, JSON_PATH);
  }
  // Sincronização deploy-only das imagens do carrossel: igual à do SQLite
  // (ver createSqliteStore) — só o campo `image`, por assetKey, do seed
  // para o banco; títulos, textos, legendas e categorias do painel ficam.
  {
    const seed = loadSeed();
    let changed = 0;
    for (const it of seed.gallery || []) {
      if (!it.isCarousel || !it.assetKey || !it.image) continue;
      const row = data.gallery.find((g) => g.assetKey === it.assetKey);
      if (row && row.image !== it.image) { row.image = it.image; changed++; }
    }
    if (changed) { save(); console.log(`[db] carrossel: ${changed} imagem(ns) sincronizada(s) do seed (títulos/textos do painel preservados)`); }
  }
  const byId = (arr, id) => arr.find((x) => x.id === Number(id)) || null;
  const pub = (u) => u && { id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active, createdAt: u.createdAt };
  return {
    kind: 'json',
    getSettings() { return data.settings; },
    updateSettings(patch) { data.settings = { ...data.settings, ...patch }; save(); return data.settings; },
    listGallery() { return [...data.gallery].sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id)); },
    createGallery(d) { const it = { id: data.seq.gallery++, assetKey: d.assetKey || null, caption: d.caption || '', carouselTag: d.carouselTag || '', carouselText: d.carouselText || '', carouselTitle: d.carouselTitle || '', category: d.category || 'galeria', image: d.image, isCarousel: !!d.isCarousel, sortOrder: d.sortOrder ?? 99 }; data.gallery.push(it); save(); return it; },
    updateGallery(id, patch) { const it = byId(data.gallery, id); if (!it) return null; Object.assign(it, patch); save(); return it; },
    deleteGallery(id) { data.gallery = data.gallery.filter((x) => x.id !== Number(id)); save(); },
    listPosts() { return [...data.posts].sort((a, b) => b.id - a.id); },
    createPost(d) { const it = { id: data.seq.posts++, body: d.body || '', category: d.category || 'noticia', dateLabel: d.dateLabel || '', excerpt: d.excerpt || '', title: d.title || '', createdAt: new Date().toISOString() }; data.posts.push(it); save(); return it; },
    updatePost(id, patch) { const it = byId(data.posts, id); if (!it) return null; Object.assign(it, patch); save(); return it; },
    deletePost(id) { data.posts = data.posts.filter((x) => x.id !== Number(id)); save(); },
    listProducts() { return [...data.products].sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id)); },
    createProduct(d) { const it = { id: data.seq.products++, active: d.active !== false, description: d.description || '', emoji: d.emoji || '🛍️', name: d.name || '', priceCents: d.priceCents ?? null, sortOrder: d.sortOrder ?? 99 }; data.products.push(it); save(); return it; },
    updateProduct(id, patch) { const it = byId(data.products, id); if (!it) return null; Object.assign(it, patch); save(); return it; },
    deleteProduct(id) { data.products = data.products.filter((x) => x.id !== Number(id)); save(); },
    listInterests() { return [...data.interests].sort((a, b) => b.id - a.id); },
    createInterest(d) { const it = { id: data.seq.interests++, name: d.name, whatsapp: d.whatsapp || '', email: d.email || '', notes: d.notes || '', createdAt: new Date().toISOString() }; data.interests.push(it); save(); return it; },
    deleteInterest(id) { data.interests = data.interests.filter((x) => x.id !== Number(id)); save(); },
    countUsers() { return data.users.length; },
    listUsers() { return data.users.map(pub); },
    findUserByUsername(u) { return data.users.find((x) => x.username === u) || null; },
    findUserById(id) { return data.users.find((x) => x.id === Number(id)) || null; },
    createUser(d) { const it = { id: data.seq.users++, username: d.username, name: d.name || '', role: d.role === 'admin' ? 'admin' : 'editor', active: true, passwordHash: d.passwordHash, createdAt: new Date().toISOString() }; data.users.push(it); save(); return pub(it); },
    updateUser(id, patch) { const it = byId(data.users, id); if (!it) return null; Object.assign(it, patch); save(); return pub(it); },
    deleteUser(id) { data.users = data.users.filter((x) => x.id !== Number(id)); data.sessions = data.sessions.filter((s) => s.userId !== Number(id)); save(); },
    createSession(userId) {
      const token = newToken();
      const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
      data.sessions.push({ id: data.seq.sessions++, userId, tokenHash: hashToken(token), expiresAt, createdAt: new Date().toISOString() });
      save();
      return { token, expiresAt };
    },
    getSessionUser(token) {
      if (!token) return null;
      const s = data.sessions.find((x) => x.tokenHash === hashToken(token) && x.expiresAt > new Date().toISOString());
      if (!s) return null;
      const u = this.findUserById(s.userId);
      return u && u.active ? pub(u) : null;
    },
    deleteSession(token) { data.sessions = data.sessions.filter((x) => x.tokenHash !== hashToken(token)); save(); },
    counts() { return { interests: data.interests.length, posts: data.posts.length, products: data.products.length, gallery: data.gallery.length, users: data.users.length }; },
  };
}

export async function createStore() {
  // Neon (Postgres gratuito): se DATABASE_URL estiver definida, o banco
  // principal é o Neon — edições do painel, contas e interessadas passam a
  // sobreviver a reinícios/deploys do Render Free. Se a conexão falhar, o
  // erro é explícito e o servidor não sobe (cair em silêncio para o SQLite
  // local faria as edições se perderem de novo, sem ninguém perceber).
  if ((process.env.DATABASE_URL || '').trim()) {
    const { createPgStore } = await import('./pg-store.mjs');
    return createPgStore();
  }
  try {
    const store = await createSqliteStore();
    console.log('[db] SQLite em', DB_PATH);
    return store;
  } catch (err) {
    console.log('[db] node:sqlite indisponível, usando arquivo JSON:', err.message);
    return createJsonStore();
  }
}
