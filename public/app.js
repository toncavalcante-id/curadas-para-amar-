// Site público do Curadas para Amar — carrega os dados de /api/site e renderiza tudo.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let site = null;
let carousel = [];
let currentSlide = 0;
let autoplay = null;
let paused = false;

async function loadSite() {
  const res = await fetch('/api/site');
  if (!res.ok) throw new Error('Não foi possível carregar o site.');
  site = await res.json();
  renderAll();
}

function renderAll() {
  const s = site.settings;
  $('#welcomeText').textContent = s.welcomeText || '';
  $('#verseText').textContent = '“' + (s.verse || '') + '”';
  $('#verseRef').textContent = s.verseRef || '';
  $('#aboutBig').textContent = s.aboutBig || '';
  $('#aboutText').textContent = s.aboutText || '';
  $('#encounterTitle').textContent = s.encounterTitle || 'Encontro Curadas para Amar';
  $('#encounterDesc').textContent = s.encounterDesc || '';
  const meta = $('#encounterMeta');
  const items = [];
  if (s.encounterDateText) items.push(['Edição', s.encounterDateText]);
  if (s.encounterAudience) items.push(['Para quem', s.encounterAudience]);
  if (s.encounterLocationText) items.push(['Local', s.encounterLocationText]);
  if (s.encounterPriceText) items.push(['Investimento', s.encounterPriceText]);
  meta.innerHTML = items.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  if (s.instagramUrl) $('#instagramBtn').href = s.instagramUrl;

  carousel = site.gallery.filter((g) => g.isCarousel).sort((a, b) => a.sortOrder - b.sortOrder);
  if (!carousel.length) carousel = site.gallery.slice(0, 4);
  buildCarousel();
  renderPosts('todos');
  renderGallery();
  renderProducts();
}

// ------------------------------ carrossel ------------------------------
// ------------------------------ carrossel ------------------------------
// Recorte vertical só para o celular (o slide 16:9 corta demais no
// retrato): slide 2 mostra o crucifixo sem o texto do telão, que ficava
// por baixo do texto do slide; slide 3 centra a pregadora, que fica na
// borda direita da foto 16:9. Desktop usa a foto 16:9 de sempre.
const MOBILE_IMAGES = {
  2: '/images/carrossel-2-telao-crucifixo-mobile.jpg',
  3: '/images/carrossel-3-pregadora-costas-mobile.jpg',
};
function buildCarousel() {
  const track = $('#carouselTrack');
  track.innerHTML = carousel.map((g, i) => `
    <div class="carousel-slide slide-${i + 1}" role="group" aria-roledescription="slide" aria-label="${i + 1} de ${carousel.length}">
      <picture>
        ${MOBILE_IMAGES[i + 1] ? `<source media="(max-width: 820px)" srcset="${MOBILE_IMAGES[i + 1]}">` : ''}
        <img src="${esc(g.image)}" alt="${esc(g.caption || '')}" loading="${i === 0 ? 'eager' : 'lazy'}">
      </picture>
      <div class="carousel-caption">
        ${g.carouselTag ? `<span class="carousel-tag">${esc(g.carouselTag)}</span>` : ''}
        <h2>${esc(g.carouselTitle || g.caption || '')}</h2>
        ${g.carouselText ? `<p>${esc(g.carouselText)}</p>` : ''}
        <a class="btn" href="#interesse">Tenho interesse</a>
      </div>
    </div>`).join('');
  $('#carouselThumbs').innerHTML = carousel.map((g, i) => `
    <button class="carousel-thumb" role="tab" data-i="${i}" aria-label="Ir para: ${esc(g.carouselTitle || g.caption || '')}">
      <b>${esc(g.carouselTag || 'Destaque')}</b>${esc((g.carouselTitle || g.caption || '').slice(0, 42))}
    </button>`).join('');
  $$('.carousel-thumb').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.i), true)));
  // Bolinhas de navegação (só aparecem no celular; no computador os
  // cartões continuam). Os cartões repetem etiqueta + título do slide,
  // então no celular nada se perde ao trocá-los pelas bolinhas.
  $('#carouselDots').innerHTML = carousel.map((g, i) => `
    <button class="carousel-dot" role="tab" data-i="${i}" aria-label="Ir para o slide ${i + 1}: ${esc(g.carouselTitle || g.caption || '')}"></button>`).join('');
  $$('.carousel-dot').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.i), true)));
  goTo(0, false);
  startAutoplay();
  updateHeader();
}

function goTo(i, user = false) {
  currentSlide = (i + carousel.length) % carousel.length;
  $('#carouselTrack').style.transform = `translateX(-${currentSlide * 100}%)`;
  $('#carouselCounter').textContent = `${currentSlide + 1} / ${carousel.length}`;
  $$('.carousel-thumb').forEach((b, j) => b.classList.toggle('active', j === currentSlide));
  $$('.carousel-dot').forEach((b, j) => b.classList.toggle('active', j === currentSlide));
  const bar = $('#carouselProgress');
  bar.style.transition = 'none'; bar.style.width = '0';
  requestAnimationFrame(() => {
    if (!paused) { bar.style.transition = 'width 6.5s linear'; bar.style.width = '100%'; }
  });
  if (user) restartAutoplay();
}

function startAutoplay() {
  stopAutoplay();
  autoplay = setInterval(() => { if (!paused) goTo(currentSlide + 1); }, 6500);
}
function stopAutoplay() { if (autoplay) clearInterval(autoplay); }
function restartAutoplay() { startAutoplay(); }

$('#carouselPrev').addEventListener('click', () => goTo(currentSlide - 1, true));
$('#carouselNext').addEventListener('click', () => goTo(currentSlide + 1, true));
$('#carouselToggle').addEventListener('click', () => {
  paused = !paused;
  $('#carouselToggle').textContent = paused ? '▶ Retomar' : '⏸ Pausar';
  $('#carouselProgress').style.width = paused ? $('#carouselProgress').style.width : '0';
  if (!paused) { restartAutoplay(); goTo(currentSlide); }
});
$('#carousel').addEventListener('mouseenter', () => { paused = true; });
$('#carousel').addEventListener('mouseleave', () => { paused = false; goTo(currentSlide); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') goTo(currentSlide - 1, true);
  if (e.key === 'ArrowRight') goTo(currentSlide + 1, true);
});
let touchX = null;
$('#carouselViewport').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$('#carouselViewport').addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 40) goTo(currentSlide + (dx < 0 ? 1 : -1), true);
  touchX = null;
}, { passive: true });

// ------------------------------ conteúdos ------------------------------
const CAT_LABEL = { reflexao: 'Reflexão', formacao: 'Formação', noticia: 'Notícia' };
function renderPosts(filter) {
  const list = site.posts.filter((p) => filter === 'todos' || p.category === filter);
  $('#postCards').innerHTML = list.length ? list.map((p) => `
    <article class="card">
      <span class="tag">${esc(CAT_LABEL[p.category] || p.dateLabel || p.category)}</span>
      <h3>${esc(p.title)}</h3>
      <p>${esc(p.excerpt || '')}</p>
      <button data-post="${p.id}">Ler completo →</button>
    </article>`).join('') : '<p>Nenhum conteúdo nessa categoria por enquanto.</p>';
  $$('#postCards [data-post]').forEach((b) => b.addEventListener('click', () => openPost(Number(b.dataset.post))));
}
$('#postFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-filter]');
  if (!btn) return;
  $$('#postFilters button').forEach((b) => b.classList.toggle('active', b === btn));
  renderPosts(btn.dataset.filter);
});

function openPost(id) {
  const p = site.posts.find((x) => x.id === id);
  if (!p) return;
  $('#postModalTag').textContent = CAT_LABEL[p.category] || p.dateLabel || '';
  $('#postModalTitle').textContent = p.title;
  $('#postModalBody').textContent = p.body;
  $('#postModal').hidden = false;
  document.body.style.overflow = 'hidden';
}

// ------------------------------ galeria ------------------------------
function renderGallery() {
  const items = site.gallery.filter((g) => !g.isCarousel);
  $('#galleryGrid').innerHTML = items.map((g) => `
    <figure data-img="${esc(g.image)}" data-cap="${esc(g.caption || '')}">
      <img src="${esc(g.image)}" alt="${esc(g.caption || '')}" loading="lazy">
      <figcaption>${esc(g.caption || '')}</figcaption>
    </figure>`).join('');
  $$('#galleryGrid figure').forEach((f) => f.addEventListener('click', () => {
    $('#lightboxImg').src = f.dataset.img;
    $('#lightboxImg').alt = f.dataset.cap;
    $('#lightboxCap').textContent = f.dataset.cap;
    $('#lightbox').hidden = false;
    document.body.style.overflow = 'hidden';
  }));
}

// ------------------------------ lojinha ------------------------------
function fmtPrice(cents) {
  if (cents === null || cents === undefined) return 'Preço em definição';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function renderProducts() {
  $('#productCards').innerHTML = site.products.map((p) => `
    <article class="card">
      <span class="product-emoji">${esc(p.emoji || '🛍️')}</span>
      <h3>${esc(p.name)}</h3>
      <p>${esc(p.description || '')}</p>
      <span class="price">${esc(fmtPrice(p.priceCents))}</span>
    </article>`).join('');
}

// ------------------------------ interesse ------------------------------
$('#interestForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#interestMsg');
  const fd = new FormData(e.target);
  const payload = {
    name: (fd.get('name') || '').trim(),
    whatsapp: (fd.get('whatsapp') || '').trim(),
    email: (fd.get('email') || '').trim(),
    notes: (fd.get('notes') || '').trim(),
  };
  if (payload.name.length < 2) { msg.textContent = 'Informe seu nome.'; msg.className = 'form-msg err'; return; }
  if (!payload.whatsapp && !payload.email) { msg.textContent = 'Informe WhatsApp ou e-mail para avisarmos você.'; msg.className = 'form-msg err'; return; }
  msg.textContent = 'Enviando...'; msg.className = 'form-msg';
  try {
    const res = await fetch('/api/interests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível registrar.');
    msg.textContent = 'Recebemos seu interesse! Avisamos você pelo WhatsApp ou pelo e-mail quando surgirem as informações da próxima edição. 💛';
    msg.className = 'form-msg ok';
    e.target.reset();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'form-msg err';
  }
});

// ------------------------------ modais / menu ------------------------------
$$('.modal [data-close]').forEach((el) => el.addEventListener('click', () => {
  el.closest('.modal').hidden = true;
  document.body.style.overflow = '';
}));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $$('.modal').forEach((m) => { m.hidden = true; }); document.body.style.overflow = ''; }
});
$('#menuBtn').addEventListener('click', () => {
  const nav = $('#mainNav');
  nav.classList.toggle('open');
  $('#menuBtn').setAttribute('aria-expanded', nav.classList.contains('open'));
  // Com o menu móvel aberto o topo fica sólido, para o painel claro não
  // ficar solto sobre a foto.
  $('.site-header').classList.toggle('menu-open', nav.classList.contains('open'));
});
$$('#mainNav a').forEach((a) => a.addEventListener('click', () => {
  $('#mainNav').classList.remove('open');
  $('.site-header').classList.remove('menu-open');
}));

// ------------------------------ topo transparente ------------------------------
// No topo o header é transparente sobre o carrossel; ao rolar para além do
// carrossel ele volta ao fundo claro. O limiar é a altura do carrossel
// menos a altura do header, recalculado no resize.
const headerEl = $('.site-header');
const carouselEl = $('#carousel');
const carouselViewportEl = $('#carouselViewport');
function updateHeader() {
  if (!headerEl || !carouselEl) return;
  // Limiar = altura da foto do carrossel (só a viewport, sem a barra de
  // navegação) menos a altura do header. Antes usava a altura da seção
  // inteira, que incluía a barra alta dos cartões no celular.
  const viewportH = carouselViewportEl ? carouselViewportEl.offsetHeight : carouselEl.offsetHeight;
  const threshold = Math.max(0, viewportH - headerEl.offsetHeight - 8);
  headerEl.classList.toggle('scrolled', window.scrollY > threshold);
}
window.addEventListener('scroll', updateHeader, { passive: true });
window.addEventListener('resize', updateHeader);
updateHeader();

loadSite().catch((err) => {
  $('#welcomeText').textContent = 'Não foi possível carregar o conteúdo agora. Atualize a página — se o problema continuar, fale com a equipe pelo Instagram @curadasparaamar_sn.';
  console.error(err);
});
