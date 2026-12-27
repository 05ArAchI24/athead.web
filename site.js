/* athead.web — интерфейс сайта: тема, меню, навигация, анимации появления,
   копирование, аккордеон и подтягивание данных релиза с GitHub. */

const CFG = Object.assign(
  {
    repo: '05ArAchI24/athead',
    version: '0.4.0',
    webAppUrl: './app/',
    siteUrl: 'https://05ArAchI24.github.io/athead.web/',
  },
  window.ATHEAD_SITE || {}
);

const root = document.documentElement;
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

/* ───────────── Тост и буфер обмена (общие помощники) ───────────── */
let toastTimer = 0;
function toast(message) {
  const el = $('#toast');
  if (!el || !message) return;
  el.textContent = message;
  el.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), 2400);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    /* переходим к запасному способу */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

window.ATHEAD_UI = { toast, copyText };
window.addEventListener('athead:toast', (event) => toast(event.detail));

/* ───────────── Ссылки из конфига ───────────── */
function applyConfig() {
  const repoUrl = `https://github.com/${CFG.repo}`;
  const releasesUrl = `${repoUrl}/releases/latest`;
  $$('[data-github-link]').forEach((a) => a.setAttribute('href', repoUrl));
  $$('[data-releases-link]').forEach((a) => a.setAttribute('href', releasesUrl));
  $$('[data-download-link]').forEach((a) => a.setAttribute('href', releasesUrl));
  $$('[data-webapp-link], a[href="./app/"]').forEach((a) => a.setAttribute('href', CFG.webAppUrl));
}

/* ───────────── Тема ───────────── */
const themeToggle = $('#theme-toggle');
const metaTheme = $('#meta-theme-color');

function syncThemeUI() {
  const light = root.dataset.theme === 'light';
  if (themeToggle) {
    themeToggle.setAttribute('aria-label', light ? 'Переключить на тёмную тему' : 'Переключить на светлую тему');
    themeToggle.setAttribute('title', light ? 'Тёмная тема' : 'Светлая тема');
  }
  if (metaTheme) metaTheme.setAttribute('content', light ? '#f2ece1' : '#05060a');
}

function applyTheme(next) {
  root.dataset.theme = next;
  try {
    localStorage.setItem('athead.site.theme', next);
  } catch (e) {
    /* приватный режим — тема просто не сохранится */
  }
  syncThemeUI();
}

function toggleTheme(event) {
  const next = root.dataset.theme === 'light' ? 'dark' : 'light';
  const btn = themeToggle;
  if (!document.startViewTransition || reduceMotion.matches) {
    root.classList.add('is-theme-instant');
    applyTheme(next);
    window.setTimeout(() => root.classList.remove('is-theme-instant'), 60);
    return;
  }

  let x = window.innerWidth - 48;
  let y = 48;
  if (btn) {
    const rect = btn.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  }
  if (event && typeof event.clientX === 'number' && (event.clientX || event.clientY)) {
    x = event.clientX;
    y = event.clientY;
  }

  root.classList.add('is-theme-instant');
  const transition = document.startViewTransition(() => applyTheme(next));
  // Страховка: даже если transition.finished не придёт (фоновая вкладка, сбой),
  // класс снимется и обычные transition-эффекты вернутся.
  const cleanup = () => root.classList.remove('is-theme-instant');
  const safety = window.setTimeout(cleanup, 1600);
  transition.ready
    .then(() => {
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        {
          duration: 620,
          easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
          pseudoElement: '::view-transition-new(root)',
        }
      );
    })
    .catch(() => {});
  transition.finished
    .catch(() => {})
    .finally(() => {
      window.clearTimeout(safety);
      cleanup();
    });
}

if (themeToggle) {
  syncThemeUI();
  themeToggle.addEventListener('click', toggleTheme);
}

/* ───────────── Мобильное меню ───────────── */
const menuToggle = $('#menu-toggle');
const mobileMenu = $('#mobile-menu');
const menuBackdrop = $('#menu-backdrop');
const header = $('.site-header');

function menuIsOpen() {
  return !!mobileMenu && !mobileMenu.hidden;
}

function openMenu() {
  if (!mobileMenu || !menuToggle || !menuBackdrop) return;
  mobileMenu.hidden = false;
  menuBackdrop.hidden = false;
  menuToggle.setAttribute('aria-expanded', 'true');
  menuToggle.setAttribute('aria-label', 'Закрыть меню');
  document.body.classList.add('is-locked');
  const first = $('a, button', mobileMenu);
  if (first) first.focus({ preventScroll: true });
}

function closeMenu(returnFocus = false) {
  if (!mobileMenu || !menuToggle || !menuBackdrop) return;
  if (mobileMenu.hidden) return;
  mobileMenu.hidden = true;
  menuBackdrop.hidden = true;
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Открыть меню');
  document.body.classList.remove('is-locked');
  if (returnFocus) menuToggle.focus({ preventScroll: true });
}

if (menuToggle && mobileMenu && menuBackdrop) {
  menuToggle.addEventListener('click', () => (menuIsOpen() ? closeMenu(true) : openMenu()));
  menuBackdrop.addEventListener('click', () => closeMenu(true));
  $$('a', mobileMenu).forEach((link) => link.addEventListener('click', () => closeMenu(false)));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuIsOpen()) {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab' && menuIsOpen()) {
      const focusable = [menuToggle, ...$$('a, button', mobileMenu)].filter((el) => el && el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 1024 && menuIsOpen()) closeMenu(false);
  });
  // Если меню открыто и фокус ушёл наружу (например, клик по фону) — закрываем.
  document.addEventListener('focusin', (event) => {
    if (!menuIsOpen()) return;
    const target = event.target;
    if (mobileMenu.contains(target) || menuToggle.contains(target) || (header && header.contains(target))) return;
    closeMenu(false);
  });
}

/* ───────────── Прокрутка: шапка, кнопка «наверх», scrollspy ───────────── */
const toTop = $('.to-top');
const navLinks = $$('.main-nav [data-nav-link]');
const sections = navLinks
  .map((link) => {
    const id = link.getAttribute('href');
    if (!id || !id.startsWith('#')) return null;
    const el = document.getElementById(id.slice(1));
    return el ? { link, el } : null;
  })
  .filter(Boolean);

let scrollTicking = false;
function onScrollFrame() {
  scrollTicking = false;
  const y = window.scrollY || window.pageYOffset || 0;
  if (header) header.classList.toggle('is-scrolled', y > 16);
  if (toTop) toTop.classList.toggle('is-visible', y > 640);
}
function requestScrollFrame() {
  if (scrollTicking) return;
  scrollTicking = true;
  window.requestAnimationFrame(onScrollFrame);
}
window.addEventListener('scroll', requestScrollFrame, { passive: true });
onScrollFrame();

if (sections.length && 'IntersectionObserver' in window) {
  const spy = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const match = sections.find((s) => s.el === entry.target);
        if (!match) return;
        navLinks.forEach((link) => {
          const on = link === match.link;
          link.classList.toggle('is-active', on);
          if (on) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        });
      });
    },
    { rootMargin: '-42% 0px -52% 0px', threshold: 0 }
  );
  sections.forEach((s) => spy.observe(s.el));
}

if (toTop && !toTop.getAttribute('href')) toTop.setAttribute('href', '#top');

/* ───────────── Появление блоков при прокрутке ───────────── */
const revealEls = $$('[data-reveal]');
if (revealEls.length) {
  revealEls.forEach((el) => {
    const siblings = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c.hasAttribute && c.hasAttribute('data-reveal')) : [];
    const index = siblings.indexOf(el);
    if (index > 0) el.style.setProperty('--reveal-delay', `${Math.min(index, 6) * 0.07}s`);
  });

  if ('IntersectionObserver' in window && !reduceMotion.matches) {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -7% 0px', threshold: 0.06 }
    );
    revealEls.forEach((el) => revealObserver.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }
}

/* ───────────── Подсветка карточек под курсором ───────────── */
if (finePointer.matches) {
  $$('[data-spot]').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      card.style.setProperty('--my', `${event.clientY - rect.top}px`);
    });
  });
}

/* ───────────── Кнопки «Копировать» и FAQ ───────────── */
$$('[data-copy-text]').forEach((button) => {
  const original = button.querySelector('span');
  const defaultLabel = original ? original.textContent : '';
  let resetTimer = 0;
  button.addEventListener('click', async () => {
    const text = button.getAttribute('data-copy-text') || '';
    const ok = await copyText(text);
    if (!ok) {
      toast('Не удалось скопировать — выделите текст вручную');
      return;
    }
    button.classList.add('is-copied');
    if (original) original.textContent = 'Готово';
    toast('Команда скопирована');
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      button.classList.remove('is-copied');
      if (original) original.textContent = defaultLabel;
    }, 1800);
  });
});

const faqItems = $$('.faq-item');
faqItems.forEach((item) => {
  item.addEventListener('toggle', () => {
    const summary = item.querySelector('summary');
    if (summary) summary.setAttribute('aria-expanded', item.open ? 'true' : 'false');
  });
  const summary = item.querySelector('summary');
  if (summary) summary.setAttribute('aria-expanded', item.open ? 'true' : 'false');
});

/* ───────────── Релиз с GitHub API (с кэшем и фолбэком) ───────────── */
const RELEASE_CACHE_KEY = 'athead.site.release.v1';
const RELEASE_TTL = 30 * 60 * 1000;
const RELEASE_STALE_TTL = 7 * 24 * 60 * 60 * 1000;

function readReleaseCache() {
  try {
    const raw = sessionStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.v) return null;
    return data;
  } catch (e) {
    return null;
  }
}

function writeReleaseCache(data) {
  try {
    sessionStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify(data));
  } catch (e) {
    /* кэш недоступен — не страшно */
  }
}

function formatMegabytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = Math.round(bytes / (1024 * 1024));
  return `${mb} МБ`;
}

function formatReleaseDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
  } catch (e) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  }
}

function applyRelease(info) {
  if (!info) return;
  const version = info.v || CFG.version;
  $$('[data-release-version]').forEach((el) => (el.textContent = version));
  if (info.size) $$('[data-release-size]').forEach((el) => (el.textContent = info.size));
  if (info.date) $$('[data-release-date]').forEach((el) => (el.textContent = info.date));
  $$('[data-download-link]').forEach((el) => el.setAttribute('title', `Скачать athead ${version} для Windows`));
  if (typeof info.url === 'string' && /^https:\/\/github\.com\//.test(info.url)) {
    $$('[data-download-link]').forEach((el) => el.setAttribute('href', info.url));
  }
}

function getReleaseInfo(release) {
  const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
  const v = tag.replace(/^v/i, '').trim();
  if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$/.test(v)) return null;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const installer =
    assets.find((a) => a && typeof a.name === 'string' && /setup/i.test(a.name) && /\.exe$/i.test(a.name)) ||
    assets.find((a) => a && typeof a.name === 'string' && /\.exe$/i.test(a.name));
  const info = { v, ts: Date.now() };
  if (installer && Number.isFinite(installer.size)) {
    const size = formatMegabytes(installer.size);
    if (size) info.size = size;
  }
  if (installer && typeof installer.browser_download_url === 'string' && /^https:\/\/github\.com\//.test(installer.browser_download_url)) {
    info.url = installer.browser_download_url;
  }
  const date = formatReleaseDate(release.published_at);
  if (date) info.date = date;
  return info;
}

async function loadRelease() {
  const cached = readReleaseCache();
  if (cached && Date.now() - cached.ts < RELEASE_TTL) {
    applyRelease(cached);
    return;
  }
  if (cached && cached.v) applyRelease(cached);

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(`https://api.github.com/repos/${encodeURIComponent(CFG.repo.split('/')[0])}/${encodeURIComponent(CFG.repo.split('/')[1] || '')}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`GitHub API: ${response.status}`);
    const data = await response.json();
    const info = getReleaseInfo(data);
    if (!info) throw new Error('Некорректный ответ GitHub API');
    writeReleaseCache(info);
    applyRelease(info);
  } catch (e) {
    if (cached && cached.v && Date.now() - cached.ts < RELEASE_STALE_TTL) applyRelease(cached);
    // Иначе остаются значения из config.js и статичная разметка.
  } finally {
    /* запрос завершён — таймер уже не нужен */
  }
}

applyConfig();
syncThemeUI();
applyRelease({ v: CFG.version });
loadRelease();
