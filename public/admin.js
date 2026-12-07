// Painel do Curadas para Amar — login por contas (admin / editor), sessão de 7 dias.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let token = localStorage.getItem('cpa_token') || null;
let me = null;

function headers(json = true) {
  const h = {};
  if (json) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { ...headers(opts.json !== false), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro ao falar com o servidor.');
  return data;
}
function setMsg(el, text, ok = true) { el.textContent = text; el.className = 'msg ' + (ok ? 'ok' : 'err'); }
function setToken(t) { token = t; if (t) localStorage.setItem('cpa_token', t); else localStorage.removeItem('cpa_token'); }

// ------------------------------ auth ------------------------------
async function init() {
  try {
    const state = await api('/api/auth/state');
    if (state.user) { me = state.user; showPanel(); return; }
    showAuth(!state.hasUsers);
  } catch { showAuth(false); }
}
function showAuth(setup) {
  $('#authView').hidden = false;
  $('#panelView').hidden = true;
  $('#loginForm').hidden = setup;
  $('#setupForm').hidden = !setup;
  $('#authTitle').textContent = setup ? 'Criar a conta administradora' : 'Entrar no painel';
}
function showPanel() {
  $('#authView').hidden = true;
  $('#panelView').hidden = false;
  $('#logoutBtn').hidden = false;
  $('#whoami').textContent = `${me.name || me.username} · ${me.role === 'admin' ? 'administrador' : 'editor'}`;
  $('#usersTabBtn').style.display = me.role === 'admin' ? '' : 'none';
  loadConfig();
  loadOverview();
}
async function loadConfig() {
  try {
    const cfg = await api('/api/admin/config');
    if (cfg.sheetsEnabled) {
      $('#interestsSheetsNote').hidden = false;
      if (cfg.sheetsUrl) $('#interestsSheetsLink').href = cfg.sheetsUrl;
      else $('#interestsSheetsLink').textContent = 'Abrir a planilha no Google';
    }
    if (cfg.panelUsersManagedByEnv) {
      $('#usersEnvNote').hidden = false;
      const f = $('#userForm');
      f.querySelectorAll('input, select, button').forEach((el) => { el.disabled = true; });
    }
  } catch { /* sem config, o painel segue normal */ }
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') }) });
    setToken(data.token); me = data.user; showPanel();
  } catch (err) { setMsg($('#loginMsg'), err.message, false); }
});
$('#setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    const data = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), username: fd.get('username'), password: fd.get('password') }) });
    setToken(data.token); me = data.user; showPanel();
    alert('Conta administradora criada. Guarde bem o usuário e a senha — só você pode criar contas para a equipe.');
  } catch (err) { setMsg($('#setupMsg'), err.message, false); }
});
$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  setToken(null); me = null;
  $('#logoutBtn').hidden = true;
  location.reload();
});

// ------------------------------ abas ------------------------------
$('#tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  $$('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + btn.dataset.tab; });
  ({ interests: loadInterests, posts: loadPosts, gallery: loadGallery, products: loadProducts, settings: loadSettings, users: loadUsers, overview: loadOverview }[btn.dataset.tab] || (() => {}))();
});

// ------------------------------ visão geral ------------------------------
async function loadOverview() {
  try {
    const { counts } = await api('/api/admin/summary');
    $('#stats').innerHTML = [
      ['Interessadas', counts.interests], ['Conteúdos', counts.posts],
      ['Produtos', counts.products], ['Fotos', counts.gallery], ['Contas', counts.users],
    ].map(([k, v]) => `<div><b>${v}</b>${k}</div>`).join('');
  } catch (err) { if (err.message.includes('Sessão')) location.reload(); }
}

// ------------------------------ interessadas ------------------------------
async function loadInterests() {
  const list = await api('/api/admin/interests');
  const tbody = $('#interestsTable tbody');
  tbody.innerHTML = list.map((r) => `<tr>
    <td>${esc(r.name)}</td><td>${esc(r.whatsapp)}</td><td>${esc(r.email)}</td>
    <td>${esc(r.notes)}</td><td>${esc((r.createdAt || '').slice(0, 10))}</td>
    <td><button class="btn btn-ghost btn-sm" data-del-interest="${r.id}">Excluir</button></td></tr>`).join('');
  $('#interestsEmpty').hidden = list.length > 0;
  $$('[data-del-interest]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir este nome da lista?')) return;
    try {
      await api('/api/admin/interests/' + b.dataset.delInterest, { method: 'DELETE' });
      loadInterests();
    } catch (err) { alert(err.message); }
  }));
}
$('#reloadInterestsBtn').addEventListener('click', loadInterests);
$('#exportCsvBtn').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = '/api/admin/interests.csv';
  a.download = 'interessadas.csv';
  a.click();
});

// ------------------------------ conteúdos ------------------------------
async function loadPosts() {
  const list = await api('/api/admin/posts');
  $('#postList').innerHTML = list.map((p) => `<div class="list-item">
    <h3>${esc(p.title)}</h3>
    <p><span class="badge">${esc(p.category)}</span> ${esc(p.dateLabel || '')} · ${esc(p.excerpt || '')}</p>
    <div class="row">
      <button class="btn btn-outline btn-sm" data-edit-post="${p.id}">Editar</button>
      <button class="btn btn-ghost btn-sm" data-del-post="${p.id}">Excluir</button>
    </div></div>`).join('') || '<p class="empty">Nenhum conteúdo ainda.</p>';
  $$('[data-edit-post]').forEach((b) => b.addEventListener('click', async () => {
    const p = (await api('/api/admin/posts')).find((x) => String(x.id) === b.dataset.editPost);
    const f = $('#postForm');
    f.id.value = p.id; f.title.value = p.title; f.category.value = p.category;
    f.dateLabel.value = p.dateLabel || ''; f.excerpt.value = p.excerpt || ''; f.body.value = p.body;
    f.scrollIntoView({ behavior: 'smooth' });
  }));
  $$('[data-del-post]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir este conteúdo?')) return;
    await api('/api/admin/posts/' + b.dataset.delPost, { method: 'DELETE' });
    loadPosts();
  }));
}
$('#postForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = { title: fd.get('title'), excerpt: fd.get('excerpt'), body: fd.get('body'), category: fd.get('category'), dateLabel: fd.get('dateLabel') };
  try {
    if (fd.get('id')) await api('/api/admin/posts/' + fd.get('id'), { method: 'PUT', body: JSON.stringify(body) });
    else await api('/api/admin/posts', { method: 'POST', body: JSON.stringify(body) });
    setMsg($('#postMsg'), 'Conteúdo salvo.');
    e.target.reset(); loadPosts();
  } catch (err) { setMsg($('#postMsg'), err.message, false); }
});
$('#postCancelBtn').addEventListener('click', () => $('#postForm').reset());

// ------------------------------ galeria ------------------------------
async function loadGallery() {
  const list = await api('/api/admin/gallery');
  $('#galleryList').innerHTML = list.map((g) => `<div class="grid-item">
    <img src="${esc(g.image)}" alt="${esc(g.caption || '')}" loading="lazy">
    <div class="body">
      <p><strong>${esc(g.caption || '(sem legenda)')}</strong></p>
      <p><span class="badge ${g.isCarousel ? 'green' : ''}">${g.isCarousel ? 'No carrossel' : esc(g.category)}</span></p>
      <div class="row">
        <button class="btn btn-outline btn-sm" data-edit-gallery="${g.id}">Editar</button>
        <button class="btn btn-outline btn-sm" data-toggle-carousel="${g.id}">${g.isCarousel ? 'Tirar do carrossel' : 'Pôr no carrossel'}</button>
        <button class="btn btn-ghost btn-sm" data-del-gallery="${g.id}">Excluir</button>
      </div>
    </div></div>`).join('');
  $$('[data-edit-gallery]').forEach((b) => b.addEventListener('click', () => {
    const g = list.find((x) => String(x.id) === b.dataset.editGallery);
    const f = $('#galleryEditForm');
    f.hidden = false;
    f.id.value = g.id; f.caption.value = g.caption || ''; f.category.value = g.category || 'galeria';
    f.isCarousel.checked = !!g.isCarousel; f.carouselTitle.value = g.carouselTitle || '';
    f.carouselText.value = g.carouselText || ''; f.carouselTag.value = g.carouselTag || '';
    setMsg($('#galleryMsg'), '');
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $$('[data-toggle-carousel]').forEach((b) => b.addEventListener('click', async () => {
    const g = list.find((x) => String(x.id) === b.dataset.toggleCarousel);
    await api('/api/admin/gallery/' + g.id, { method: 'PUT', body: JSON.stringify({ isCarousel: !g.isCarousel }) });
    loadGallery();
  }));
  $$('[data-del-gallery]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir esta foto?')) return;
    await api('/api/admin/gallery/' + b.dataset.delGallery, { method: 'DELETE' });
    loadGallery();
  }));
}
// Editar legenda/categoria/textos do carrossel de uma foto que já existe.
// (Upload de foto nova pelo painel foi desativado: o arquivo se perderia no
// reinício do plano gratuito — fotos novas entram pelo GitHub/Muse.)
$('#galleryEditForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/admin/gallery/' + fd.get('id'), { method: 'PUT', body: JSON.stringify({
      caption: fd.get('caption'), category: fd.get('category'),
      isCarousel: fd.get('isCarousel') === 'on', carouselTitle: fd.get('carouselTitle'),
      carouselText: fd.get('carouselText'), carouselTag: fd.get('carouselTag'),
    }) });
    setMsg($('#galleryMsg'), 'Edição salva.');
    e.target.reset(); e.target.hidden = true; loadGallery();
  } catch (err) { setMsg($('#galleryMsg'), err.message, false); }
});
$('#galleryCancelBtn').addEventListener('click', () => {
  const f = $('#galleryEditForm');
  f.reset(); f.hidden = true; setMsg($('#galleryMsg'), '');
});

// ------------------------------ lojinha ------------------------------
const fmtBRL = (c) => (c === null || c === undefined) ? 'em definição' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
async function loadProducts() {
  const list = await api('/api/admin/products');
  $('#productList').innerHTML = list.map((p) => `<div class="list-item">
    <h3>${esc(p.emoji || '')} ${esc(p.name)}</h3>
    <p>${esc(p.description || '')}</p>
    <p><span class="badge ${p.active ? 'green' : ''}">${p.active ? 'Ativo' : 'Oculto'}</span> ${fmtBRL(p.priceCents)}</p>
    <div class="row">
      <button class="btn btn-outline btn-sm" data-edit-product="${p.id}">Editar</button>
      <button class="btn btn-ghost btn-sm" data-del-product="${p.id}">Excluir</button>
    </div></div>`).join('') || '<p class="empty">Nenhum produto ainda.</p>';
  $$('[data-edit-product]').forEach((b) => b.addEventListener('click', async () => {
    const p = (await api('/api/admin/products')).find((x) => String(x.id) === b.dataset.editProduct);
    const f = $('#productForm');
    f.id.value = p.id; f.name.value = p.name; f.emoji.value = p.emoji || '';
    f.description.value = p.description || '';
    f.price.value = p.priceCents === null ? '' : (p.priceCents / 100).toFixed(2);
    f.active.checked = p.active;
    f.scrollIntoView({ behavior: 'smooth' });
  }));
  $$('[data-del-product]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir este produto?')) return;
    await api('/api/admin/products/' + b.dataset.delProduct, { method: 'DELETE' });
    loadProducts();
  }));
}
$('#productForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const price = fd.get('price') === '' ? null : Math.round(Number(fd.get('price')) * 100);
  const body = { name: fd.get('name'), emoji: fd.get('emoji'), description: fd.get('description'), priceCents: price, active: fd.get('active') === 'on' };
  try {
    if (fd.get('id')) await api('/api/admin/products/' + fd.get('id'), { method: 'PUT', body: JSON.stringify(body) });
    else await api('/api/admin/products', { method: 'POST', body: JSON.stringify(body) });
    setMsg($('#productMsg'), 'Produto salvo.');
    e.target.reset(); loadProducts();
  } catch (err) { setMsg($('#productMsg'), err.message, false); }
});
$('#productCancelBtn').addEventListener('click', () => $('#productForm').reset());

// ------------------------------ textos ------------------------------
async function loadSettings() {
  const s = await api('/api/admin/settings');
  const f = $('#settingsForm');
  for (const k of Object.keys(s)) if (f[k] !== undefined) f[k].value = s[k] || '';
}
$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = {};
  for (const [k, v] of fd.entries()) body[k] = v;
  try {
    await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) });
    setMsg($('#settingsMsg'), 'Textos salvos. O site público já mostra a nova versão.');
  } catch (err) { setMsg($('#settingsMsg'), err.message, false); }
});

// ------------------------------ contas ------------------------------
async function loadUsers() {
  if (me?.role !== 'admin') return;
  const list = await api('/api/admin/users');
  $('#userList').innerHTML = list.map((u) => `<div class="list-item">
    <h3>${esc(u.name || u.username)} <span class="badge ${u.role === 'admin' ? '' : 'green'}">${u.role === 'admin' ? 'Administrador' : 'Editor'}</span> ${u.active ? '' : '<span class="badge">Desativada</span>'}</h3>
    <p>@${esc(u.username)} · criada em ${esc((u.createdAt || '').slice(0, 10))}</p>
    <div class="row">
      <button class="btn btn-outline btn-sm" data-toggle-user="${u.id}">${u.active ? 'Desativar' : 'Reativar'}</button>
      <button class="btn btn-ghost btn-sm" data-del-user="${u.id}">Excluir</button>
    </div></div>`).join('');
  $$('[data-toggle-user]').forEach((b) => b.addEventListener('click', async () => {
    const u = list.find((x) => String(x.id) === b.dataset.toggleUser);
    try {
      await api('/api/admin/users/' + u.id, { method: 'PUT', body: JSON.stringify({ active: !u.active }) });
      loadUsers();
    } catch (err) { alert(err.message); }
  }));
  $$('[data-del-user]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir esta conta? A pessoa perde o acesso imediatamente.')) return;
    try { await api('/api/admin/users/' + b.dataset.delUser, { method: 'DELETE' }); loadUsers(); }
    catch (err) { alert(err.message); }
  }));
}
$('#userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), username: fd.get('username'), password: fd.get('password'), role: fd.get('role') }) });
    setMsg($('#userMsg'), 'Conta criada. Compartilhe usuário e senha com a pessoa por um canal seguro.');
    e.target.reset(); loadUsers();
  } catch (err) { setMsg($('#userMsg'), err.message, false); }
});

// ------------------------------ minha conta ------------------------------
$('#passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword') }) });
    setMsg($('#passwordMsg'), 'Senha trocada.');
    e.target.reset();
  } catch (err) { setMsg($('#passwordMsg'), err.message, false); }
});

init();
