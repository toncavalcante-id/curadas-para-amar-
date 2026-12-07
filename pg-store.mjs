// Camada de dados Postgres (Neon, gratuito) do Curadas para Amar.
//
// Usada quando a variável DATABASE_URL está definida (string de conexão do
// Neon, copiada do painel do Neon — nunca vai para o repositório). Sem ela,
// o app usa o SQLite local / JSON (db.mjs), como antes.
//
// Mesma interface do store SQLite/JSON de db.mjs, só que todos os métodos
// são assíncronos (Postgres não tem chamada síncrona). O server.mjs já
// aguarda (await) todas as chamadas ao store, então a troca é transparente.
//
// No Postgres as colunas são snake_case (o Postgres dobra identificadores
// sem aspas para minúsculas); a função norm() converte cada linha para o
// camelCase que o resto do app já usa (createdAt, passwordHash, ...).
//
// Tabelas: settings (1 linha), gallery, posts, products, interests, users, sessions.
// Senhas: PBKDF2-SHA256 (100 mil iterações, funções em db.mjs). Sessões:
// token aleatório, hash SHA-256, 7 dias — também no Postgres, então a sessão
// sobrevive a reinícios do serviço (o que não sobrevive é a sessão em memória
// das contas PANEL_USERS, que é outro mecanismo, no server.mjs).
//
// Neon (plano gratuito): o compute "escala para zero" após 5 min sem uso e
// acorda sozinho na próxima consulta, em poucas centenas de milissegundos —
// por isso o connectionTimeoutMillis é de 10 s. O Neon NÃO pausa o projeto
// por inatividade (diferente do Supabase gratuito, que pausa após 7 dias).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { hashToken, newToken } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const SESSION_DAYS = 7;

function loadSeed() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'seed.json'), 'utf8'));
  } catch {
    console.log('[db] seed.json não encontrado, usando seed vazio');
    return {
      settings: { aboutBig: '', aboutText: '', encounterAudience: '', encounterDateText: '', encounterDesc: '', encounterLocationText: '', encounterPriceText: '', encounterTitle: 'Curadas para Amar', instagramUrl: '', verse: '', verseRef: '', welcomeText: '', whatsappText: '' },
      gallery: [], posts: [], products: [],
    };
  }
}

const CAMEL = {
  asset_key: 'assetKey', carousel_tag: 'carouselTag', carousel_text: 'carouselText',
  carousel_title: 'carouselTitle', is_carousel: 'isCarousel', sort_order: 'sortOrder',
  date_label: 'dateLabel', price_cents: 'priceCents', created_at: 'createdAt',
  password_hash: 'passwordHash', user_id: 'userId', token_hash: 'tokenHash',
  expires_at: 'expiresAt', about_big: 'aboutBig', about_text: 'aboutText',
  encounter_audience: 'encounterAudience', encounter_date_text: 'encounterDateText',
  encounter_desc: 'encounterDesc', encounter_location_text: 'encounterLocationText',
  encounter_price_text: 'encounterPriceText', encounter_title: 'encounterTitle',
  instagram_url: 'instagramUrl', verse_ref: 'verseRef', welcome_text: 'welcomeText',
  whatsapp_text: 'whatsappText',
};

// Normaliza uma linha do Postgres para o formato que o resto do app espera:
// snake_case -> camelCase; createdAt/expiresAt chegam como Date e viram
// string ISO, como no SQLite.
function norm(r) {
  if (!r) return null;
  const out = {};
  for (const [k, v] of Object.entries(r)) {
    const key = CAMEL[k] || k;
    out[key] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}
const normUser = (r) => {
  const u = norm(r);
  if (u) delete u.passwordHash; // listUsers nunca expõe hash
  return u;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (
    -- Sem CHECK (id = 1): a linha única é garantida pelo código, que sempre
    -- lê/grava id = 1 (e o seed insere só essa linha).
    id INTEGER PRIMARY KEY,
    about_big TEXT, about_text TEXT, encounter_audience TEXT, encounter_date_text TEXT,
    encounter_desc TEXT, encounter_location_text TEXT, encounter_price_text TEXT,
    encounter_title TEXT, instagram_url TEXT, verse TEXT, verse_ref TEXT,
    welcome_text TEXT, whatsapp_text TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS gallery (
    id SERIAL PRIMARY KEY, asset_key TEXT, caption TEXT,
    carousel_tag TEXT, carousel_text TEXT, carousel_title TEXT, category TEXT,
    image TEXT, is_carousel BOOLEAN DEFAULT false, sort_order INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS posts (
    id SERIAL PRIMARY KEY, body TEXT, category TEXT,
    date_label TEXT, excerpt TEXT, title TEXT, created_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY, active BOOLEAN DEFAULT true,
    description TEXT, emoji TEXT, name TEXT, price_cents INTEGER, sort_order INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS interests (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, whatsapp TEXT,
    email TEXT, notes TEXT, created_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL,
    name TEXT, role TEXT NOT NULL DEFAULT 'editor', active BOOLEAN DEFAULT true,
    password_hash TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ DEFAULT now()
  )`,
];

function buildPoolFromUrl(connectionString) {
  const url = new URL(connectionString);
  const params = url.searchParams;
  const sslmode = (params.get('sslmode') || '').toLowerCase();
  // O Neon exige SSL e a string de conexão dele já vem com sslmode=require.
  // O driver pg nem sempre honra o sslmode da URL, então definimos o SSL
  // explicitamente. rejectUnauthorized: false é o recomendado pelo Neon
  // para conexões de app (o certificado é validado pela cadeia do Neon).
  const needsSsl = url.hostname.endsWith('.neon.tech') || ['require', 'verify-ca', 'verify-full', 'prefer'].includes(sslmode);
  params.delete('sslmode');
  return new Pool({
    connectionString: url.toString(),
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 2, // Render Free + Neon Free: pouco tráfego, 2 conexões bastam
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000, // primeira consulta acorda o compute do Neon
  });
}

export async function createPgStore({ pool: injectedPool } = {}) {
  const pool = injectedPool || buildPoolFromUrl(process.env.DATABASE_URL);
  pool.on('error', (err) => console.error('[db] erro no pool Postgres:', err.message));
  const q = async (text, params = []) => (await pool.query(text, params)).rows;
  const one = async (text, params = []) => {
    const rows = await q(text, params);
    return rows[0] || null;
  };

  // Testa a conexão logo no startup: se o Neon estiver inacessível, o erro
  // é explícito no log (não cai em silêncio para o SQLite local, que teria
  // dados diferentes e faria as edições se perderem de novo).
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    await pool.end().catch(() => {});
    throw new Error(`[db] não consegui conectar no Postgres (DATABASE_URL). Confira a string de conexão do Neon no Render (host, usuário, senha e ?sslmode=require). Erro original: ${err.message}`);
  }
  // Cria só as tabelas que faltam: reexecutar CREATE TABLE IF NOT EXISTS a
  // cada startup é inofensivo no Postgres real, mas verificar antes deixa
  // o startup mais rápido e o log mais limpo.
  const existing = new Set((await q('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', ['public'])).map((r) => r.table_name));
  const tableOf = (stmt) => stmt.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1];
  for (const stmt of SCHEMA) {
    if (!existing.has(tableOf(stmt))) await pool.query(stmt);
  }
  console.log('[db] Postgres (Neon) conectado');

  // Seed: só quando o banco está vazio, igual ao SQLite.
  const settingsCount = Number((await one('SELECT COUNT(*)::int AS n FROM settings')).n);
  if (settingsCount === 0) {
    const seed = loadSeed();
    const s = seed.settings;
    await q(`INSERT INTO settings (id, about_big, about_text, encounter_audience, encounter_date_text,
      encounter_desc, encounter_location_text, encounter_price_text, encounter_title, instagram_url,
      verse, verse_ref, welcome_text, whatsapp_text) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (id) DO NOTHING`,
      [s.aboutBig, s.aboutText, s.encounterAudience, s.encounterDateText, s.encounterDesc,
        s.encounterLocationText, s.encounterPriceText, s.encounterTitle, s.instagramUrl,
        s.verse, s.verseRef, s.welcomeText, s.whatsappText]);
    for (const it of seed.gallery) {
      await q(`INSERT INTO gallery (asset_key, caption, carousel_tag, carousel_text, carousel_title,
        category, image, is_carousel, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [it.assetKey, it.caption, it.carouselTag, it.carouselText, it.carouselTitle, it.category, it.image, !!it.isCarousel, it.sortOrder]);
    }
    for (const it of seed.posts) {
      await q('INSERT INTO posts (body, category, date_label, excerpt, title) VALUES ($1, $2, $3, $4, $5)',
        [it.body, it.category, it.dateLabel, it.excerpt, it.title]);
    }
    for (const it of seed.products) {
      await q('INSERT INTO products (active, description, emoji, name, price_cents, sort_order) VALUES (true, $1, $2, $3, $4, $5)',
        [it.description, it.emoji, it.name, it.priceCents, it.sortOrder]);
    }
    console.log('[db] Postgres: seed inicial carregado');
  }

  // Sincronização deploy-only das imagens do carrossel.
  // O seed só alimenta o banco quando ele está vazio, então trocar a foto
  // de um slide no seed não mudava o site ao vivo — era preciso um segundo
  // passo no painel. Agora, a cada startup, só o campo `image` dos itens
  // do carrossel (identificados pelo assetKey, que não muda quando a foto
  // é trocada) é copiado do seed para o banco. Todo o resto — título,
  // texto, etiqueta, legenda e categoria, inclusive edições feitas no
  // painel — fica intocado. Se a foto foi excluída no painel (assetKey sem
  // linha no banco), nada é recriado.
  {
    const seed = loadSeed();
    const rows = await q('SELECT id, asset_key, image FROM gallery');
    let changed = 0;
    for (const it of seed.gallery || []) {
      if (!it.isCarousel || !it.assetKey || !it.image) continue;
      const row = rows.find((r) => r.asset_key === it.assetKey);
      if (row && row.image !== it.image) {
        await q('UPDATE gallery SET image=$1 WHERE id=$2', [it.image, row.id]);
        changed++;
      }
    }
    if (changed) console.log(`[db] carrossel: ${changed} imagem(ns) sincronizada(s) do seed (títulos/textos do painel preservados)`);
  }

  return {
    kind: 'postgres',
    pool, // exposto só para testes/fechamento; o app usa a interface abaixo

    async getSettings() { return norm(await one('SELECT * FROM settings WHERE id = 1')); },
    async updateSettings(patch) {
      const cur = await this.getSettings();
      const next = { ...cur, ...patch };
      await q(`UPDATE settings SET about_big=$1, about_text=$2, encounter_audience=$3, encounter_date_text=$4,
        encounter_desc=$5, encounter_location_text=$6, encounter_price_text=$7, encounter_title=$8, instagram_url=$9,
        verse=$10, verse_ref=$11, welcome_text=$12, whatsapp_text=$13 WHERE id=1`,
        [next.aboutBig, next.aboutText, next.encounterAudience, next.encounterDateText, next.encounterDesc,
          next.encounterLocationText, next.encounterPriceText, next.encounterTitle, next.instagramUrl,
          next.verse, next.verseRef, next.welcomeText, next.whatsappText]);
      return this.getSettings();
    },

    async listGallery() { return (await q('SELECT * FROM gallery ORDER BY sort_order, id')).map(norm); },
    async createGallery(d) {
      const row = await one(`INSERT INTO gallery (asset_key, caption, carousel_tag, carousel_text, carousel_title,
        category, image, is_carousel, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [d.assetKey || null, d.caption || '', d.carouselTag || '', d.carouselText || '', d.carouselTitle || '',
          d.category || 'galeria', d.image, !!d.isCarousel, d.sortOrder ?? 99]);
      return norm(row);
    },
    async updateGallery(id, patch) {
      const cur = norm(await one('SELECT * FROM gallery WHERE id=$1', [Number(id)]));
      if (!cur) return null;
      const n = { ...cur, ...patch };
      const row = await one(`UPDATE gallery SET asset_key=$1, caption=$2, carousel_tag=$3, carousel_text=$4, carousel_title=$5,
        category=$6, image=$7, is_carousel=$8, sort_order=$9 WHERE id=$10 RETURNING *`,
        [n.assetKey, n.caption, n.carouselTag, n.carouselText, n.carouselTitle, n.category, n.image, !!n.isCarousel, n.sortOrder, Number(id)]);
      return norm(row);
    },
    async deleteGallery(id) { await q('DELETE FROM gallery WHERE id=$1', [Number(id)]); },

    async listPosts() { return (await q('SELECT * FROM posts ORDER BY id DESC')).map(norm); },
    async createPost(d) {
      return norm(await one('INSERT INTO posts (body, category, date_label, excerpt, title) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [d.body || '', d.category || 'noticia', d.dateLabel || '', d.excerpt || '', d.title || '']));
    },
    async updatePost(id, patch) {
      const cur = norm(await one('SELECT * FROM posts WHERE id=$1', [Number(id)]));
      if (!cur) return null;
      const n = { ...cur, ...patch };
      return norm(await one('UPDATE posts SET body=$1, category=$2, date_label=$3, excerpt=$4, title=$5 WHERE id=$6 RETURNING *',
        [n.body, n.category, n.dateLabel, n.excerpt, n.title, Number(id)]));
    },
    async deletePost(id) { await q('DELETE FROM posts WHERE id=$1', [Number(id)]); },

    async listProducts() { return (await q('SELECT * FROM products ORDER BY sort_order, id')).map(norm); },
    async createProduct(d) {
      return norm(await one('INSERT INTO products (active, description, emoji, name, price_cents, sort_order) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
        [d.active !== false, d.description || '', d.emoji || '🛍️', d.name || '', d.priceCents ?? null, d.sortOrder ?? 99]));
    },
    async updateProduct(id, patch) {
      const cur = norm(await one('SELECT * FROM products WHERE id=$1', [Number(id)]));
      if (!cur) return null;
      const n = { ...cur, ...patch };
      return norm(await one('UPDATE products SET active=$1, description=$2, emoji=$3, name=$4, price_cents=$5, sort_order=$6 WHERE id=$7 RETURNING *',
        [n.active !== false, n.description, n.emoji, n.name, n.priceCents ?? null, n.sortOrder, Number(id)]));
    },
    async deleteProduct(id) { await q('DELETE FROM products WHERE id=$1', [Number(id)]); },

    async listInterests() { return (await q('SELECT * FROM interests ORDER BY id DESC')).map(norm); },
    async createInterest(d) {
      return norm(await one('INSERT INTO interests (name, whatsapp, email, notes) VALUES ($1, $2, $3, $4) RETURNING *',
        [d.name, d.whatsapp || '', d.email || '', d.notes || '']));
    },
    async deleteInterest(id) { await q('DELETE FROM interests WHERE id=$1', [Number(id)]); },

    async countUsers() { return Number((await one('SELECT COUNT(*)::int AS n FROM users')).n); },
    async listUsers() {
      return (await q('SELECT id, username, name, role, active, created_at FROM users ORDER BY id')).map(normUser);
    },
    async findUserByUsername(u) {
      return norm(await one('SELECT * FROM users WHERE username=$1', [u]));
    },
    async findUserById(id) {
      return norm(await one('SELECT * FROM users WHERE id=$1', [Number(id)]));
    },
    async createUser(d) {
      const row = await one('INSERT INTO users (username, name, role, active, password_hash) VALUES ($1, $2, $3, true, $4) RETURNING id, username, name, role, active, created_at',
        [d.username, d.name || '', d.role === 'admin' ? 'admin' : 'editor', d.passwordHash]);
      return normUser(row);
    },
    async updateUser(id, patch) {
      const cur = norm(await one('SELECT * FROM users WHERE id=$1', [Number(id)]));
      if (!cur) return null;
      const n = { ...cur, ...patch };
      const row = await one('UPDATE users SET username=$1, name=$2, role=$3, active=$4, password_hash=$5 WHERE id=$6 RETURNING id, username, name, role, active, created_at',
        [n.username, n.name, n.role === 'admin' ? 'admin' : 'editor', !!n.active, n.passwordHash, Number(id)]);
      return normUser(row);
    },
    async deleteUser(id) { await q('DELETE FROM users WHERE id=$1', [Number(id)]); },

    async createSession(userId) {
      const token = newToken();
      const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
      await q('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
        [Number(userId), hashToken(token), expiresAt]);
      return { token, expiresAt };
    },
    async getSessionUser(token) {
      if (!token) return null;
      const s = await one('SELECT * FROM sessions WHERE token_hash=$1 AND expires_at > now()', [hashToken(token)]);
      if (!s) return null;
      const u = await this.findUserById(norm(s).userId);
      return u && u.active ? u : null;
    },
    async deleteSession(token) { await q('DELETE FROM sessions WHERE token_hash=$1', [hashToken(token)]); },

    async counts() {
      const [i, p, pr, g] = await Promise.all([
        one('SELECT COUNT(*)::int AS n FROM interests'),
        one('SELECT COUNT(*)::int AS n FROM posts'),
        one('SELECT COUNT(*)::int AS n FROM products'),
        one('SELECT COUNT(*)::int AS n FROM gallery'),
      ]);
      return { interests: Number(i.n), posts: Number(p.n), products: Number(pr.n), gallery: Number(g.n), users: await this.countUsers() };
    },
  };
}
