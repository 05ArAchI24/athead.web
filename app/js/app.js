import { icon } from './icons.js';
import { esc, clamp, formatTime, coverMarkup } from './util.js';
import { Player } from './player.js';
import { createPages } from './pages.js';
import { queueRowMarkup, npUpcomingMarkup, avatarMarkup } from './markup.js';
import { createRhythmVisualizer } from './visualizer.js';
import { createLyricsView } from './lyrics.js';
import { createSleepTimer } from './sleep-timer.js';
import { initCoverFocus, resetCoverFocus, isCoverFocusClean, isCoverFocusOrb } from './cover-focus.js';

/* ─────────────────────────── Константы и утилиты ──────────── */

const LS_ROUTE = 'athead.route.v1';
const LS_PLAYER = 'athead.player.v1';
const LS_SETTINGS = 'athead.settings.v1';
const DEFAULT_PALETTE = { accent: [226, 230, 240], alt: [132, 142, 175] };
// Значения по умолчанию для подстройки волн и пульса (orbPulse — в процентах, 0–80).
const ORB_DEFAULTS = { orbPulse: 40, orbSensitivity: 1, orbAmplitude: 1, orbThickness: 1 };
const ORB_RANGES = {
  orbPulse: [0, 80],
  orbSensitivity: [0.4, 2],
  orbAmplitude: [0.4, 1.8],
  orbThickness: [0.5, 2],
};

const $ = (id) => document.getElementById(id);
const view = $('view');
const menuEl = $('menu');
const modalRoot = $('modal-root');
const toastRoot = $('toasts');
const MOBILE_QUERY = '(max-width: 820px), (max-height: 480px) and (hover: none) and (pointer: coarse)';
const isMobileLayout = () => {
  try {
    return window.matchMedia(MOBILE_QUERY).matches;
  } catch {
    return false;
  }
};

class AppError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

function cssEsc(value) {
  const str = String(value);
  if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(str);
  return str.replace(/["\\]/g, '\\$&');
}

function cssUrl(url) {
  return String(url || '').replace(/["\\]/g, '\\$&');
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function isAuthCode(code) {
  return code === 'AUTH_EXPIRED' || code === 'AUTH_REQUIRED';
}

/* ─────────────────────────── Состояние ────────────────────── */

const state = {
  connected: false,
  lost: false,
  account: null,
  tokenTail: '',
  hasRefresh: false,
  home: null,
  chartCache: null,
  likes: { loaded: false, promise: null, ids: new Set(), tracks: [] },
  playlists: { loaded: false, promise: null, items: [], failed: false },
  history: [],
  hIndex: -1,
  routeSeq: 0,
  pageCover: '',
  paletteSeq: 0,
  modalOpen: false,
  queueOpen: false,
  sleepOpen: false,
  npOpen: false,
  lyricsOpen: false,
  settings: { visualizer: true, orbWaves: true, closeToTray: true, ...ORB_DEFAULTS },
  menuTrack: null,
  menuKind: '',
  menuQueueIndex: -1,
};

/* ─────────────────────────── API ──────────────────────────── */

function unwrap(promise) {
  return promise.then((res) => {
    if (res && res.ok) return res.data;
    const e = (res && res.error) || {};
    throw new AppError(e.code || 'ERROR', e.message || 'Что-то пошло не так. Попробуйте ещё раз.', e.status || 0);
  });
}

async function call(promise) {
  try {
    return await unwrap(promise);
  } catch (err) {
    if (err && err.code === 'AUTH_EXPIRED') handleAuthLost(err.message);
    throw err;
  }
}

const api = {
  auth: {
    status: () => unwrap(window.athead.auth.status()),
    save: (payload) => unwrap(window.athead.auth.save(payload)),
    logout: () => unwrap(window.athead.auth.logout()),
  },
  home: (force) => call(window.athead.home(force)),
  chart: () => call(window.athead.chart()),
  search: (payload) => call(window.athead.search(payload)),
  album: (id) => call(window.athead.album(id)),
  playlist: (payload) => call(window.athead.playlist(payload)),
  playlistCreate: (payload) => call(window.athead.playlistCreate(payload)),
  playlistEdit: (payload) => call(window.athead.playlistEdit(payload)),
  playlistDelete: (payload) => call(window.athead.playlistDelete(payload)),
  playlistAddTrack: (payload) => call(window.athead.playlistAddTrack(payload)),
  playlistRemoveTrack: (payload) => call(window.athead.playlistRemoveTrack(payload)),
  playlistToggleLike: (payload) => call(window.athead.playlistToggleLike(payload)),
  playlists: (uid) => call(window.athead.playlists(uid)),
  likes: {
    list: (uid) => call(window.athead.likes.list(uid)),
    toggle: (payload) => call(window.athead.likes.toggle(payload)),
  },
  artist: (id) => call(window.athead.artist(id)),
  wave: {
    start: (payload) => call(window.athead.wave.start(payload)),
    next: (payload) => call(window.athead.wave.next(payload)),
    feedback: (payload) => call(window.athead.wave.feedback(payload)),
  },
  trackUrl: (payload) => call(window.athead.trackUrl(payload)),
  invalidateUrl: (payload) => {
    window.athead.invalidateUrl(payload).catch(() => {});
  },
  lyrics: (payload) => call(window.athead.lyrics(payload)),
  palette: (url) =>
    window.athead
      .palette(url)
      .then((res) => (res && res.ok ? res.data : null))
      .catch(() => null),
  appInfo: () => unwrap(window.athead.appInfo()),
  updater: {
    state: () => unwrap(window.athead.updater.state()),
    check: () => unwrap(window.athead.updater.check()),
    install: () => unwrap(window.athead.updater.install()),
    onStatus: (cb) => window.athead.updater.onStatus(cb),
  },
};

/* ─────────────────────────── DOM-хелперы ──────────────────── */

function toast(message, { type = 'info', title = '', duration = 0 } = {}) {
  if (!toastRoot) return;
  while (toastRoot.children.length >= 4) toastRoot.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'error' ? 'alert' : type === 'ok' ? 'check' : 'info';
  el.innerHTML = `<span class="toast-ico">${icon(ic, 16)}</span><div class="toast-meta">${
    title
      ? `<span class="toast-title">${esc(title)}</span><span class="toast-msg">${esc(message)}</span>`
      : `<span class="toast-title">${esc(message)}</span>`
  }</div>`;
  const remove = () => {
    if (!el.isConnected || el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  };
  el.addEventListener('click', remove);
  toastRoot.appendChild(el);
  const ms = duration || (type === 'error' ? 5600 : type === 'ok' ? 3000 : 3600);
  setTimeout(remove, ms);
}

/* ─────────────────────────── Плеер ────────────────────────── */

let player = null;
let sleepTimer = null;
let persistTimer = null;
let viz = null;
let lyricsView = null;
let lyricsAnimSeq = 0;
let lyricsCloseTimer = 0;
let upcomingCloseTimer = 0;
let lyricsLeaveAnim = null;
let lastTraySnapshotKey = '';
let lastUpdaterToastVersion = '';
let queueSuppressClickUntil = 0;
let queueRowsCache = [];
let queueDrag = null;
const lists = new Map();

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function clampSetting(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
}

/** Подстройка волн и пульса в формате визуализатора (pulse — доля 0–0.8). */
function orbOptions() {
  const s = state.settings;
  return {
    pulse: clampSetting(s.orbPulse, 0, 80, ORB_DEFAULTS.orbPulse) / 100,
    sensitivity: clampSetting(s.orbSensitivity, 0.4, 2, ORB_DEFAULTS.orbSensitivity),
    amplitude: clampSetting(s.orbAmplitude, 0.4, 1.8, ORB_DEFAULTS.orbAmplitude),
    thickness: clampSetting(s.orbThickness, 0.5, 2, ORB_DEFAULTS.orbThickness),
  };
}

/** Применяет настройки волн/пульса на лету: канвас + CSS-переменная для обложки. */
function applyOrbSettings() {
  const opts = orbOptions();
  viz?.setOrbOptions(opts);
  const np = $('np');
  if (np) np.style.setProperty('--orb-pulse', String(opts.pulse));
}

function loadSettings() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(LS_SETTINGS) || 'null');
  } catch {
    saved = null;
  }
  const base = saved && typeof saved === 'object' ? saved : {};
  const visualizer = typeof base.visualizer === 'boolean' ? base.visualizer : !prefersReducedMotion();
  const orbWaves = typeof base.orbWaves === 'boolean' ? base.orbWaves : true;
  const closeToTray = typeof base.closeToTray === 'boolean' ? base.closeToTray : true;
  const orbPulse = clampSetting(base.orbPulse, ...ORB_RANGES.orbPulse, ORB_DEFAULTS.orbPulse);
  const orbSensitivity = clampSetting(base.orbSensitivity, ...ORB_RANGES.orbSensitivity, ORB_DEFAULTS.orbSensitivity);
  const orbAmplitude = clampSetting(base.orbAmplitude, ...ORB_RANGES.orbAmplitude, ORB_DEFAULTS.orbAmplitude);
  const orbThickness = clampSetting(base.orbThickness, ...ORB_RANGES.orbThickness, ORB_DEFAULTS.orbThickness);
  state.settings = {
    ...base,
    visualizer,
    orbWaves,
    closeToTray,
    orbPulse,
    orbSensitivity,
    orbAmplitude,
    orbThickness,
  };
  applyOrbSettings();
}

function persistSettings() {
  try {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings));
  } catch {
    /* ignore */
  }
}

function setVisualizer(on) {
  state.settings.visualizer = Boolean(on);
  persistSettings();
  viz?.setActive(state.settings.visualizer && state.npOpen);
}

/** Круглая обложка с волнами: включаем/выключаем волновой режим визуализатора. */
function syncCoverOrbViz() {
  const art = $('np')?.querySelector('.np-art-wrap') || null;
  viz?.setOrb(isCoverFocusOrb(), art, state.settings.orbWaves !== false);
}

function setOrbWaves(on) {
  state.settings.orbWaves = Boolean(on);
  persistSettings();
  if (isCoverFocusOrb()) syncCoverOrbViz();
}

/** «Сворачивать в трей при закрытии» — настройка хранится в localStorage, main получает её синхронно. */
function setCloseToTray(on) {
  state.settings.closeToTray = Boolean(on);
  persistSettings();
  try {
    window.athead.window.setCloseToTray(state.settings.closeToTray);
  } catch {
    /* ignore */
  }
}

function applyMiniMode(on) {
  const mini = Boolean(on);
  document.body.classList.toggle('is-mini', mini);
  const miniEl = $('mini');
  if (miniEl) miniEl.setAttribute('aria-hidden', mini ? 'false' : 'true');
  const appEl = $('app');
  if (appEl) appEl.setAttribute('aria-hidden', mini ? 'true' : 'false');
  if (mini) {
    closeMenu();
    closeModal();
    closeQueue();
    closeNowPlaying();
    closeSleepPopover();
  }
}

/** Войти в мини-плеер (true) или вернуть полное окно (false). */
async function setMini(on) {
  const want = Boolean(on);
  try {
    const res = await window.athead.window.setMini(want);
    if (res && typeof res.mini === 'boolean') applyMiniMode(res.mini);
    else applyMiniMode(want);
  } catch {
    /* если IPC недоступен, хотя бы не оставляем интерфейс в подвешенном состоянии */
  }
}

function toggleMini() {
  setMini(!document.body.classList.contains('is-mini'));
}

/** Меняет один из параметров волн/пульса (ключ вида orbPulse) и сразу применяет его. */
function setOrbOption(key, value) {
  const range = ORB_RANGES[key];
  if (!range) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  state.settings[key] = clamp(n, range[0], range[1]);
  persistSettings();
  applyOrbSettings();
}

/** Сбрасывает силу пульса, чувствительность, амплитуду и толщину к значениям по умолчанию. */
function resetOrbOptions() {
  Object.assign(state.settings, ORB_DEFAULTS);
  persistSettings();
  applyOrbSettings();
}

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistPlayerNow, 400);
}

function persistPlayerNow() {
  try {
    localStorage.setItem(LS_PLAYER, JSON.stringify(player.serialize()));
  } catch {
    /* переполнение хранилища или приватный режим */
  }
}

function upcomingEntries(limit = 4) {
  if (!player) return [];
  let out = [];
  if (typeof player.getUpcomingEntries === 'function') {
    out = player.getUpcomingEntries(limit);
  }
  if (!out.length && player.current && player.queue.length > 1) {
    const idx = player.index;
    for (let i = 0; i < player.queue.length && out.length < limit; i++) {
      if (i === idx) continue;
      out.push({ track: player.queue[i], index: i });
    }
  }
  return out;
}

function isUpcomingHidden() {
  try {
    return localStorage.getItem('athead.upcomingHidden') === '1';
  } catch {
    return false;
  }
}

function setUpcomingHidden(hidden) {
  try {
    if (hidden) localStorage.setItem('athead.upcomingHidden', '1');
    else localStorage.removeItem('athead.upcomingHidden');
  } catch {}
  renderNpUpcoming();
}

function closeLyricsSilently() {
  const np = $('np');
  if (!np) return;
  if (!state.lyricsOpen) return;
  lyricsAnimSeq++;
  cancelLyricsLeave();
  state.lyricsOpen = false;
  np.classList.remove('has-lyrics');
  lyricsView?.setOpen(false);
  updateLyricsToggle();
}

function openUpcomingPanel() {
  const np = $('np');
  if (!np) return;

  const art = np.querySelector('.np-art-wrap');
  const info = np.querySelector('.np-info');
  const beforeLyrics = state.lyricsOpen && np.classList.contains('is-open')
    ? { art: art?.getBoundingClientRect(), info: info?.getBoundingClientRect() }
    : null;

  closeLyricsSilently();

  try {
    localStorage.removeItem('athead.upcomingHidden');
  } catch {}

  renderNpUpcoming(beforeLyrics);
  np.classList.add('has-upcoming');
}

function openQueueFromTop() {
  closeLyricsSilently();
  openQueue();
}

function cleanupUpcomingClose() {
  if (upcomingCloseTimer) {
    clearTimeout(upcomingCloseTimer);
    upcomingCloseTimer = 0;
  }
  const np = $('np');
  const box = document.querySelector('[data-np-upcoming]');
  if (np) np.classList.remove('upcoming-closing');
  if (box) {
    box.style.removeProperty('position');
    box.style.removeProperty('left');
    box.style.removeProperty('top');
    box.style.removeProperty('width');
    box.style.removeProperty('height');
    box.style.removeProperty('margin');
    box.style.removeProperty('max-height');
    box.style.removeProperty('z-index');
    box.style.removeProperty('opacity');
    box.style.removeProperty('transform');
    box.style.removeProperty('animation');
    box.style.removeProperty('pointer-events');
  }
}

function renderNpUpcoming(beforeOverride = null) {
  const box = document.querySelector('[data-np-upcoming]');
  const np = $('np');
  if (!box || !np) return;

  const wasClosing = np.classList.contains('upcoming-closing');
  cleanupUpcomingClose();

  let entries = player.current ? upcomingEntries(4) : [];
  if (player.current && !entries.length && player.queue.length > 1) {
    const out = [];
    for (let i = 0; i < player.queue.length && out.length < 4; i++) {
      if (i !== player.index) out.push({ track: player.queue[i], index: i });
    }
    entries = out;
  }

  const hidden = isUpcomingHidden();
  const visible = Boolean(player.current) && !hidden && entries.length > 0;
  const wasVisible = np.classList.contains('has-upcoming') && !wasClosing;

  const canAnimateStage =
    np.classList.contains('is-open') &&
    !np.classList.contains('has-lyrics') &&
    !np.classList.contains('is-cover-clean');

  const art = np.querySelector('.np-art-wrap');
  const info = np.querySelector('.np-info');

  const before =
    beforeOverride ||
    (canAnimateStage && wasVisible !== visible
      ? {
          art: art?.getBoundingClientRect(),
          info: info?.getBoundingClientRect(),
          box: box.getBoundingClientRect(),
        }
      : null);

  // Перерисовываем блок «Далее» только когда действительно изменился состав/метаданные.
  const entriesSig = entries
    .map((e) => `${e.index}:${e.track?.id || ''}:${e.track?.title || ''}:${e.track?.cover || ''}`)
    .join('|');
  const entriesChanged = box.dataset.upSig !== entriesSig;
  if (entriesChanged) {
    box.dataset.upSig = entriesSig;
    box.innerHTML = npUpcomingMarkup(entries);

    if (entries.length > 0) {
      const closeBtn = document.createElement('button');
      closeBtn.className = 'np-up-close';
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Скрыть блок «Далее»');
      closeBtn.title = 'Скрыть «Далее»';
      closeBtn.innerHTML = '×';
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setUpcomingHidden(true);
      });
      box.appendChild(closeBtn);
    }
  }

  let topBtn = document.getElementById('np-upcoming-btn');
  if (!topBtn) {
    topBtn = document.createElement('button');
    topBtn.id = 'np-upcoming-btn';
    topBtn.className = 'np-lyrics-toggle np-upcoming-toggle';
    topBtn.type = 'button';
    topBtn.innerHTML = `${icon('queue', 16)}<span>Далее</span>`;
    const lyricsBtn = $('np-lyrics-btn');
    if (lyricsBtn && lyricsBtn.parentNode) {
      lyricsBtn.parentNode.insertBefore(topBtn, lyricsBtn);
    } else {
      const top = np.querySelector('.np-top');
      if (top) top.appendChild(topBtn);
    }
  }
  topBtn.removeAttribute('data-action');

  if (!topBtn.dataset.gestureBound) {
    topBtn.dataset.gestureBound = '1';
    let pulling = false;
    let pid = null;
    let sy = 0;
    let dy = 0;
    let suppressClickUntil = 0;

    const resetVisual = () => {
      topBtn.classList.remove('is-pulling');
      topBtn.style.setProperty('transition', 'transform 0.38s cubic-bezier(0.34, 1.45, 0.64, 1)', 'important');
      topBtn.style.setProperty('transform', 'translate3d(0, 0px, 0) scaleY(1)', 'important');
      setTimeout(() => {
        topBtn.style.removeProperty('transition');
        topBtn.style.removeProperty('transform');
      }, 400);
    };

    const finishGesture = (canceled) => {
      if (!pulling) return;
      pulling = false;
      const pulled = dy;
      const id = pid;
      pid = null;
      try {
        if (id != null && topBtn.hasPointerCapture && topBtn.hasPointerCapture(id)) {
          topBtn.releasePointerCapture(id);
        }
      } catch {}
      suppressClickUntil = performance.now() + 320;
      resetVisual();

      if (canceled) return;

      if (pulled >= 12) {
        openQueueFromTop();
      } else {
        if (np.classList.contains('has-upcoming') && !isUpcomingHidden()) {
          setUpcomingHidden(true);
        } else {
          openUpcomingPanel();
        }
      }
    };

    topBtn.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      pulling = true;
      pid = ev.pointerId;
      sy = ev.clientY;
      dy = 0;
      topBtn.classList.add('is-pulling');
      topBtn.style.setProperty('transition', 'none', 'important');
      topBtn.style.setProperty('transform', 'translate3d(0, 0px, 0) scaleY(1)', 'important');
      try {
        topBtn.setPointerCapture(ev.pointerId);
      } catch {}
      ev.preventDefault();
      ev.stopPropagation();
    });

    topBtn.addEventListener('pointermove', (ev) => {
      if (!pulling || ev.pointerId !== pid) return;
      dy = Math.max(0, ev.clientY - sy);
      const moveY = Math.min(dy * 0.45, 12);
      const stretch = Math.min(dy / 70, 1) * 0.9;
      topBtn.style.setProperty(
        'transform',
        `translate3d(0, ${moveY.toFixed(1)}px, 0) scaleY(${(1 + stretch).toFixed(3)})`,
        'important'
      );
      ev.preventDefault();
      ev.stopPropagation();
    });

    topBtn.addEventListener('pointerup', (ev) => {
      if (!pulling || ev.pointerId !== pid) return;
      finishGesture(false);
      ev.preventDefault();
      ev.stopPropagation();
    });

    topBtn.addEventListener('pointercancel', (ev) => {
      if (!pulling || ev.pointerId !== pid) return;
      finishGesture(true);
      ev.preventDefault();
      ev.stopPropagation();
    });

    topBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (performance.now() < suppressClickUntil) return;
      if (np.classList.contains('has-upcoming') && !isUpcomingHidden()) {
        setUpcomingHidden(true);
      } else {
        openUpcomingPanel();
      }
    });
  }

  topBtn.classList.toggle('is-on', visible);
  topBtn.setAttribute('aria-pressed', String(visible));
  topBtn.title = visible
    ? 'Скрыть «Далее» (потяните вниз для очереди)'
    : 'Показать «Далее» (потяните вниз для очереди)';

  if (visible) {
    np.classList.add('has-upcoming');
    if (before && !wasVisible) {
      flipAnimate(art, before.art, 520);
      flipAnimate(info, before.info, 480);
    }
  } else if (wasVisible && np.classList.contains('is-open') && canAnimateStage) {
    // 1. Сначала фиксируем окошко на старом месте, чтобы оно вышло из потока сетки
    if (before && before.box && before.box.width && before.box.height) {
      box.style.position = 'fixed';
      box.style.left = `${before.box.left}px`;
      box.style.top = `${before.box.top}px`;
      box.style.width = `${before.box.width}px`;
      box.style.height = `${before.box.height}px`;
      box.style.margin = '0';
      box.style.maxHeight = 'none';
      box.style.zIndex = '25';
      box.style.pointerEvents = 'none';
    }

    np.classList.add('upcoming-closing');
    np.classList.remove('has-upcoming');

    // 2. Принудительно пересчитываем layout уже без влияния окошка
    void np.offsetWidth;

    if (before) {
      flipAnimate(art, before.art, 520);
      flipAnimate(info, before.info, 480);
    }

    upcomingCloseTimer = setTimeout(() => {
      upcomingCloseTimer = 0;
      cleanupUpcomingClose();
    }, 250);
  } else {
    np.classList.remove('has-upcoming');
  }
}

let rowSyncRaf = 0;
let lastRowSyncKey = null;
const rowWaveTimers = new WeakMap();
const ROW_WAVE_MS = 620;

/** Тактильный отклик строки: по ней пробегает волна, затем включается подсветка текущего трека. */
function waveTrackRow(row) {
  if (!row) return;
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return;
  const prev = rowWaveTimers.get(row);
  if (prev) clearTimeout(prev);
  row.classList.remove('is-current', 'is-playing', 'is-row-waving');
  // Перезапуск CSS-анимации, если по строке кликнули повторно.
  void row.offsetWidth;
  row.classList.add('is-row-waving');
  const timer = setTimeout(() => {
    rowWaveTimers.delete(row);
    row.classList.remove('is-row-waving');
    syncRowStates(true);
  }, ROW_WAVE_MS);
  rowWaveTimers.set(row, timer);
}

function syncRowStates(force = false) {
  const cur = player.current;
  const id = cur ? String(cur.id) : '';
  const playing = Boolean(cur && player.isPlaying);
  const key = `${id}|${playing ? 1 : 0}`;
  if (!force && key === lastRowSyncKey) return;
  lastRowSyncKey = key;
  document.querySelectorAll('.track-row.is-current, .track-row.is-playing').forEach((row) => {
    row.classList.remove('is-current', 'is-playing');
  });
  if (!id) return;
  document.querySelectorAll(`.track-row[data-track-id="${cssEsc(id)}"]`).forEach((row) => {
    // Строка, по которой только что кликнули, подсветится после волны (waveTrackRow).
    if (row.classList.contains('is-row-waving')) return;
    row.classList.add('is-current');
    row.classList.toggle('is-playing', playing);
  });
}

function applyPalette(pal) {
  const a = pal && Array.isArray(pal.accent) ? pal.accent : DEFAULT_PALETTE.accent;
  const b = pal && Array.isArray(pal.alt) ? pal.alt : DEFAULT_PALETTE.alt;
  const root = document.documentElement;
  root.style.setProperty('--accent', `rgb(${a[0]}, ${a[1]}, ${a[2]})`);
  root.style.setProperty('--alt', `rgb(${b[0]}, ${b[1]}, ${b[2]})`);
  viz?.setColors(a, b);
}

async function setAccentFromCover(url, fallbackToDefault = true) {
  const my = ++state.paletteSeq;
  if (!url) {
    if (fallbackToDefault) applyPalette(null);
    return;
  }
  const pal = await api.palette(url);
  if (my !== state.paletteSeq) return;
  applyPalette(pal);
}

function setPageCover(url) {
  state.pageCover = url || '';
  if (!player.current) setAccentFromCover(state.pageCover, true);
}

function paintLikeButtons(id) {
  const liked = state.likes.ids.has(String(id));
  const label = liked ? 'Убрать из «Мне нравится»' : 'В «Мне нравится»';
  document.querySelectorAll(`[data-like-id="${cssEsc(id)}"]`).forEach((btn) => {
    btn.classList.toggle('is-liked', liked);
    btn.innerHTML = icon(liked ? 'heartFilled' : 'heart', 18);
    btn.setAttribute('aria-label', label);
    btn.title = label;
  });
  if (player.current && String(player.current.id) === String(id)) paintCurrentLike();
}

let lastCurrentLikeKey = '';

function paintCurrentLike() {
  const cur = player.current;
  const liked = Boolean(cur && state.likes.ids.has(String(cur.id)));
  const key = `${cur ? cur.id : ''}|${liked ? 1 : 0}`;
  if (key === lastCurrentLikeKey) return;
  lastCurrentLikeKey = key;
  const label = liked ? 'Убрать из «Мне нравится»' : 'В «Мне нравится»';
  document.querySelectorAll('[data-like-current]').forEach((btn) => {
    btn.classList.toggle('is-liked', liked);
    btn.innerHTML = icon(liked ? 'heartFilled' : 'heart', 19);
    btn.setAttribute('aria-label', label);
    btn.title = label;
  });
}

function syncAllLikes() {
  const ids = state.likes.ids instanceof Set ? state.likes.ids : new Set();
  document.querySelectorAll('[data-like-id]').forEach((btn) => {
    const liked = ids.has(String(btn.dataset.likeId));
    const label = liked ? 'Убрать из «Мне нравится»' : 'В «Мне нравится»';
    btn.classList.toggle('is-liked', liked);
    btn.innerHTML = icon(liked ? 'heartFilled' : 'heart', 18);
    btn.setAttribute('aria-label', label);
    btn.title = label;
  });
  paintCurrentLike();
}

function applyLike(id, liked, track) {
  id = String(id);
  const L = state.likes;
  if (liked) {
    L.ids.add(id);
    if (L.loaded && track && !L.tracks.some((t) => String(t.id) === id)) {
      L.tracks = [{ ...track }, ...L.tracks];
    }
  } else {
    L.ids.delete(id);
    if (L.loaded) L.tracks = L.tracks.filter((t) => String(t.id) !== id);
  }
  paintLikeButtons(id);
}

async function toggleLike(track) {
  if (!state.connected || !state.account?.uid || !track) return;
  const id = String(track.id);
  const wasLiked = state.likes.ids.has(id);
  const next = !wasLiked;
  applyLike(id, next, track);

  const animated = new Set();
  document.querySelectorAll(`[data-like-id="${cssEsc(id)}"], [data-like-current]`).forEach((btn) => {
    if (animated.has(btn)) return;
    animated.add(btn);
    btn.classList.remove('is-popping');
    void btn.offsetWidth;
    btn.classList.add('is-popping');
  });

  try {
    await api.likes.toggle({ uid: state.account.uid, trackId: id, like: next });
    if (player.context?.type === 'wave' && player.current && String(player.current.id) === id) {
      sendWaveFeedback(next ? 'like' : 'unlike', player.current);
    }
    if (!next && currentRoute()?.name === 'liked') {
      const top = view.scrollTop;
      pages.paintLiked();
      view.scrollTop = top;
      syncRowStates();
    }
  } catch (err) {
    applyLike(id, wasLiked, track);
    if (!isAuthCode(err.code)) {
      toast(err.message || 'Не удалось изменить «Мне нравится».', { type: 'error' });
    }
  }
}

/* ─────────────────────────── «Моя волна» ─────────────────── */

const WAVE_SEED = 'user:onyourwave';
const WAVE_TITLE = 'Моя волна';
let waveStartPromise = null;
let waveOpenErrorAt = 0;

function waveKey(track) {
  return `${track.id}:${track.albumId || ''}`;
}

function onWaveExtendError(err) {
  if (isAuthCode(err?.code)) return;
  const now = Date.now();
  if (now - waveOpenErrorAt < 20000) return;
  waveOpenErrorAt = now;
  toast('Не удалось продолжить волну. Проверьте подключение к интернету.', { type: 'error', title: WAVE_TITLE });
}

/** Догружает следующую партию треков для контекста волны. */
async function extendWave(ctx) {
  const w = ctx && ctx.wave;
  if (!w || !w.sessionId) return { added: 0, terminated: true };
  let added = 0;
  let terminated = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (player.context !== ctx) return { added: 0, terminated: false };
    if (ctx.wave?.terminated) break;
    const queue = player.queue.map(waveKey);
    const res = await api.wave.next({ sessionId: w.sessionId, queue });
    if (player.context !== ctx) return { added: 0, terminated: false };
    w.batchId = res?.batchId || w.batchId || '';
    if (res?.unknownSession) {
      terminated = true;
      break;
    }
    added += player.appendTracks(res?.tracks || []);
    if (res?.terminated) {
      terminated = true;
      break;
    }
    if (added > 0) break;
  }
  if (terminated) w.terminated = true;
  return { added, terminated };
}

function startWave({ seed = WAVE_SEED, title = WAVE_TITLE } = {}) {
  if (!state.connected) return Promise.reject(new AppError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы продолжить.'));
  if (waveStartPromise) return waveStartPromise;
  waveStartPromise = (async () => {
    const res = await api.wave.start({ seed });
    const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
    if (!tracks.length) throw new AppError('UNAVAILABLE', 'Волна не вернула ни одного трека. Попробуйте ещё раз.');
    const ctx = {
      type: 'wave',
      id: `wave:${seed}`,
      title,
      cover: '',
      seed,
      wave: {
        sessionId: res.sessionId,
        batchId: res.batchId || '',
        terminated: Boolean(res.terminated),
      },
    };
    // Волна — это уже готовый поток рекомендаций: перемешивание и повтор
    // ему не нужны и мешали бы догрузке следующих партий треков.
    player.shuffle = false;
    player.repeat = 'off';
    player.playCollection(tracks, 0, ctx);
    return res;
  })();
  return waveStartPromise.finally(() => {
    waveStartPromise = null;
  });
}

function sendWaveFeedback(type, track, extra = {}) {
  const ctx = player.context;
  const w = ctx && ctx.type === 'wave' ? ctx.wave : null;
  if (!w || !w.sessionId || !track || track.id == null) return;
  api.wave
    .feedback({
      sessionId: w.sessionId,
      batchId: track.waveBatchId || w.batchId || '',
      feedback: { type, trackId: waveKey(track), timestamp: new Date().toISOString(), ...extra },
    })
    .catch(() => {});
}

/* ─────────────────────────── Синхронизация UI плеера ──────── */

let lastPlayButtonsKey = '';

function syncPlayButtons() {
  const loading = Boolean(player.loading);
  const playing = Boolean(player.isPlaying);
  const key = `${loading ? 1 : 0}|${playing ? 1 : 0}`;
  if (key === lastPlayButtonsKey) return;
  lastPlayButtonsKey = key;
  document.querySelectorAll('[data-play-btn]').forEach((btn) => {
    const size = btn.classList.contains('np-play') ? 27 : btn.classList.contains('mini-play') ? 15 : 22;
    btn.classList.toggle('is-loading', loading);
    btn.innerHTML = icon(loading ? 'loader' : playing ? 'pause' : 'play', size, loading ? 'spin' : '');
    btn.setAttribute('aria-label', playing ? 'Пауза' : 'Играть');
    btn.title = playing ? 'Пауза (Пробел)' : 'Играть (Пробел)';
  });
}

let lastModesKey = '';

function syncModesUI() {
  const key = `${player.shuffle ? 1 : 0}|${player.repeat}`;
  if (key === lastModesKey) return;
  lastModesKey = key;
  const repeatLabel =
    player.repeat === 'one' ? 'Повтор одного трека (R)' : player.repeat === 'all' ? 'Повтор очереди (R)' : 'Повтор выключен (R)';
  document.querySelectorAll('[data-action="shuffle"]').forEach((btn) => {
    const big = btn.classList.contains('np-mode');
    btn.classList.toggle('is-active', player.shuffle);
    btn.innerHTML = icon('shuffle', big ? 22 : 19);
    btn.setAttribute('aria-pressed', String(player.shuffle));
    btn.title = player.shuffle ? 'Перемешивание включено (S)' : 'Перемешивание (S)';
  });
  document.querySelectorAll('[data-action="repeat"]').forEach((btn) => {
    const big = btn.classList.contains('np-mode');
    btn.classList.toggle('is-active', player.repeat !== 'off');
    btn.innerHTML = icon(player.repeat === 'one' ? 'repeatOne' : 'repeat', big ? 22 : 19);
    btn.setAttribute('aria-pressed', String(player.repeat !== 'off'));
    btn.title = repeatLabel;
    btn.setAttribute('aria-label', repeatLabel);
  });
}

let lastVolumeKey = '';

function syncVolumeUI() {
  const vol = clamp(player.volume, 0, 1);
  const level = player.muted ? 0 : vol;
  const key = `${Math.round(vol * 100)}|${player.muted ? 1 : 0}`;
  if (key === lastVolumeKey) return;
  lastVolumeKey = key;
  document.querySelectorAll('[data-vol]').forEach((inp) => {
    inp.value = String(Math.round(vol * 100));
    inp.style.setProperty('--vol', String(Math.round(level * 100)));
    inp.setAttribute('aria-valuetext', `${Math.round(level * 100)}%`);
  });
  document.querySelectorAll('[data-mute-btn]').forEach((btn) => {
    const name = level <= 0.001 ? 'volumeMute' : level < 0.5 ? 'volumeLow' : 'volumeHigh';
    btn.innerHTML = icon(name, 20);
    const label = player.muted ? 'Включить звук (M)' : 'Без звука (M)';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  });
}

let lastProgressKey = '';

function syncProgressUI(curMs, durMs) {
  const d = Math.max(0, Number(durMs) || 0);
  const c = clamp(Number(curMs) || 0, 0, d || 0);
  const key = `${c}|${d}`;
  if (key === lastProgressKey) return;
  lastProgressKey = key;
  const ratio = d > 0 ? clamp(c / d, 0, 1) : 0;
  const curLabel = formatTime(c);
  const durLabel = formatTime(d);
  document.querySelectorAll('[data-progress]').forEach((p) => {
    if (p.classList.contains('is-dragging')) return;
    p.style.setProperty('--p', ratio.toFixed(4));
    p.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    const box = p.closest('.dock-timeline') || p.closest('.np-progress') || p.closest('.mini-progress');
    if (!box) return;
    box.querySelectorAll('[data-time-current]').forEach((n) => {
      if (n.textContent !== curLabel) n.textContent = curLabel;
    });
    box.querySelectorAll('[data-time-duration]').forEach((n) => {
      if (n.textContent !== durLabel) n.textContent = durLabel;
    });
  });
}

let lastMetaKey = '';
let lastDocTitle = '';

function syncTraySnapshot(cur) {
  const snap = cur
    ? { title: cur.title || '', artist: cur.artistNames || '', isPlaying: Boolean(player.isPlaying), hasTrack: true }
    : { title: '', artist: '', isPlaying: false, hasTrack: false };
  const key = `${snap.hasTrack ? 1 : 0}|${snap.isPlaying ? 1 : 0}|${snap.title}|${snap.artist}`;
  if (key === lastTraySnapshotKey) return;
  lastTraySnapshotKey = key;
  try {
    window.athead.window.updateTraySnapshot(snap);
  } catch {
    /* трей недоступен — плеер продолжает работать */
  }
}

function syncPlayerUI() {
  const cur = player.current;
  document.body.classList.toggle('has-track', Boolean(cur));
  document.body.classList.toggle('is-playing', Boolean(cur && player.isPlaying));

  const metaKey = cur
    ? `${cur.id}|${cur.albumId || ''}|${cur.title || ''}|${cur.artistNames || ''}|${cur.coverLarge || cur.cover || ''}`
    : '';
  if (metaKey !== lastMetaKey) {
    lastMetaKey = metaKey;
    document.querySelectorAll('[data-title-current]').forEach((n) => {
      n.textContent = cur ? cur.title : 'Ничего не играет';
    });
    document.querySelectorAll('[data-artists-current]').forEach((n) => {
      n.textContent = cur ? cur.artistNames : 'Выберите трек из подборок';
    });

    const cover = cur
      ? coverMarkup(cur.coverLarge || cur.cover, { alt: cur.title, fallback: cur.title, eager: true })
      : coverMarkup('', { alt: '', fallback: '♪', eager: true });
    document.querySelectorAll('[data-cover-current]').forEach((n) => {
      n.innerHTML = cover;
    });
  }

  const winTitle = cur ? String(cur.title || '').replace(/\s+/g, ' ').trim() : '';
  if (winTitle !== lastDocTitle) {
    lastDocTitle = winTitle;
    document.title = winTitle ? `athead - ${winTitle}` : 'athead';
  }

  syncPlayButtons();
  syncModesUI();
  syncVolumeUI();
  paintCurrentLike();
  syncProgressUI(player.currentTimeMs, player.durationMs);
  syncTraySnapshot(cur);
}

/* ─────────────────────────── События плеера ───────────────── */

function onPlayerEvent(type) {
  switch (type) {
    case 'tick':
      syncProgressUI(player.currentTimeMs, player.durationMs);
      lyricsView?.refresh();
      break;
    case 'playing':
    case 'paused':
    case 'buffering':
    case 'duration':
      syncPlayerUI();
      syncRowStates();
      lyricsView?.refresh();
      break;
    case 'volume':
      syncVolumeUI();
      schedulePersist();
      break;
    case 'queue':
      renderQueue();
      renderNpUpcoming();
      syncRowStates();
      schedulePersist();
      break;
    case 'change':
      syncPlayerUI();
      syncRowStates();
      renderNpUpcoming();
      schedulePersist();
      break;
    default:
      break;
  }
}

function onTrackChanged(track, _reason) {
  sleepTimer?.handleTrackChanged(track);
  // Открытая очередь должна следовать за текущим треком (в т.ч. после запуска
  // новой волны/подборки из меню очереди): перерисовываем строки и закрываем
  // меню строки, привязанное к старому индексу.
  if (state.queueOpen) {
    if (state.menuKind === 'queue') closeMenu();
    renderQueue();
  }
  const npBg = $('np-bg');
  if (npBg) {
    const large = track ? track.cover || track.coverLarge || '' : '';
    npBg.style.backgroundImage = large ? `url("${cssUrl(large)}")` : 'none';
  }
  if (track) {
    setAccentFromCover(track.coverLarge || track.cover, true);
    if (_reason === 'load') sendWaveFeedback('trackStarted', track);
  } else {
    setAccentFromCover(state.pageCover || '', true);
  }
  syncPlayerUI();
  syncRowStates();
  renderNpUpcoming();
  lyricsView?.setTrack(track || null);
  schedulePersist();
}

/* ─────────────────────────── Списки и воспроизведение ─────── */

function registerList(key, tracks, context) {
  const entry = { tracks: Array.isArray(tracks) ? tracks : [], context: context || null };
  lists.set(key, entry);
  return entry;
}

function patchList({ key, tracks, context } = {}) {
  if (!key || !Array.isArray(tracks)) return null;
  return registerList(key, tracks, context);
}

function playRegistered(key, shuffle = false) {
  const entry = lists.get(key);
  if (!entry || !entry.tracks.length) return;
  if (shuffle) {
    player.shuffle = true;
    player.playCollection(entry.tracks, 0, entry.context, { shuffleStart: true });
  } else {
    player.playCollection(entry.tracks, 0, entry.context);
  }
}

function findTrack(id) {
  id = String(id);
  if (player.current && String(player.current.id) === id) return player.current;
  for (const t of player.queue) if (String(t.id) === id && t.title) return t;
  for (const entry of lists.values()) {
    const t = entry.tracks.find((x) => String(x.id) === id);
    if (t) return t;
  }
  return state.likes.tracks.find((t) => String(t.id) === id) || null;
}

function playRow(row) {
  const listEl = row.closest('[data-list-key]');
  if (!listEl) return;
  const entry = lists.get(listEl.dataset.listKey);
  if (!entry) return;
  const idx = Number(row.dataset.trackIndex) || 0;
  if (idx < 0 || idx >= entry.tracks.length) return;
  waveTrackRow(row);
  player.playCollection(entry.tracks, idx, entry.context);
}

async function playCardAction(el) {
  if (el.dataset.busy || !state.connected) return;
  const type = el.dataset.playType;
  el.dataset.busy = '1';
  const old = el.innerHTML;
  el.classList.add('is-loading');
  el.innerHTML = icon('loader', 20, 'spin');
  try {
    let col;
    if (type === 'album') col = await api.album(el.dataset.id);
    else col = await api.playlist({ uid: el.dataset.uid, kind: el.dataset.kind });
    const tracks = Array.isArray(col?.tracks) ? col.tracks : [];
    if (!tracks.length) {
      toast('В этой коллекции пока нет треков.', { type: 'info' });
      return;
    }
    player.playCollection(tracks, 0, {
      type,
      id: type === 'playlist' ? `${col.uid}:${col.kind}` : col.id,
      uid: col.uid,
      kind: col.kind,
      title: col.title,
      cover: col.coverLarge || col.cover || '',
    });
  } catch (err) {
    if (!isAuthCode(err.code)) toast(err.message || 'Не удалось включить коллекцию.', { type: 'error' });
  } finally {
    delete el.dataset.busy;
    el.classList.remove('is-loading');
    el.innerHTML = old;
  }
}

/* ─────────────────────────── Меню трека ───────────────────── */

/** Позиционирует открытое меню рядом с якорем, не выпуская за края окна. */
function positionMenu(anchor) {
  if (isMobileLayout()) {
    menuEl.style.left = '';
    menuEl.style.top = '';
    return;
  }
  const r = anchor.getBoundingClientRect();
  const mw = menuEl.offsetWidth || 236;
  const mh = menuEl.offsetHeight || 180;
  const left = Math.min(window.innerWidth - mw - 12, Math.max(12, r.right - mw));
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 12) top = Math.max(12, r.top - mh - 6);
  menuEl.style.left = `${Math.round(left)}px`;
  menuEl.style.top = `${Math.round(top)}px`;
}

function openQueueRowMenu(index, anchor) {
  const q = player.queue;
  const track = q[index];
  if (!track || !anchor) return;
  const isCurrent = index === player.index;
  const hasArtist = Array.isArray(track.artists) && track.artists[0]?.id;
  state.menuTrack = track;
  state.menuKind = 'queue';
  state.menuQueueIndex = index;
  menuEl.innerHTML = `
    ${
      isCurrent
        ? ''
        : `<button class="menu-item" type="button" data-menu="queue-play">${icon('play', 18)}<span>Играть сейчас</span></button>
    <button class="menu-item" type="button" data-menu="queue-next">${icon('playNext', 18)}<span>Играть следующим</span></button>
    <div class="menu-sep" role="separator"></div>`
    }
    <button class="menu-item" type="button" data-menu="wave-track">${icon('wave', 18)}<span>Волна от трека</span></button>
    ${hasArtist ? `<button class="menu-item" type="button" data-menu="wave-artist">${icon('wave', 18)}<span>Волна от исполнителя</span></button>` : ''}
    ${
      isCurrent
        ? ''
        : `<div class="menu-sep" role="separator"></div>
    <button class="menu-item is-danger" type="button" data-menu="queue-remove">${icon('trash', 18)}<span>Убрать из очереди</span></button>`
    }`;
  menuEl.classList.add('is-open');
  positionMenu(anchor);
}

function openTrackMenu(track, anchor) {
  state.menuTrack = track;
  const route = currentRoute();
  const ownPlaylist =
    route?.name === 'collection' &&
    route.type === 'playlist' &&
    state.account?.uid &&
    String(route.uid) === String(state.account.uid);

  menuEl.innerHTML = `
    <button class="menu-item" type="button" data-menu="next">${icon('playNext', 18)}<span>Играть следующим</span></button>
    <button class="menu-item" type="button" data-menu="queue">${icon('queue', 18)}<span>В конец очереди</span></button>
    <div class="menu-sep" role="separator"></div>
    ${track.id != null ? `<button class="menu-item" type="button" data-menu="wave-track">${icon('wave', 18)}<span>Волна от трека</span></button>` : ''}
    ${
      Array.isArray(track.artists) && track.artists[0]?.id
        ? `<button class="menu-item" type="button" data-menu="wave-artist">${icon('wave', 18)}<span>Волна от исполнителя</span></button>`
        : ''
    }
    <div class="menu-sep" role="separator"></div>
    <button class="menu-item" type="button" data-menu="add-to-playlist"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg><span>Добавить в плейлист</span></button>
    ${
      ownPlaylist
        ? `<button class="menu-item" type="button" data-menu="remove-from-playlist"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/></svg><span>Убрать из плейлиста</span></button>`
        : ''
    }
    <button class="menu-item" type="button" data-menu="artist">${icon('search', 18)}<span>Найти исполнителя</span></button>`;
  state.menuKind = 'track';
  state.menuQueueIndex = -1;
  menuEl.classList.add('is-open');
  positionMenu(anchor);
}

function closeMenu() {
  if (!menuEl.classList.contains('is-open') && !state.menuKind) return;
  menuEl.classList.remove('is-open');
  state.menuTrack = null;
  state.menuKind = '';
  state.menuQueueIndex = -1;
}

/** Запускает персональную волну от трека или исполнителя и показывает результат тостом. */
function launchSeedWave({ seed, title }) {
  return startWave({ seed, title }).then(
    () => {
      toast(title, { type: 'ok' });
      return true;
    },
    (err) => {
      if (isAuthCode(err?.code)) return false;
      if (err?.code === 'UNAVAILABLE') {
        toast('По этому треку или исполнителю не удалось собрать волну. Попробуйте другой.', { type: 'error', title: 'Волна' });
        return false;
      }
      toast(err?.message || 'Не удалось запустить волну. Попробуйте ещё раз.', { type: 'error', title: 'Волна' });
      return false;
    }
  );
}

/* ─────────────────────────── Очередь ──────────────────────── */

function renderQueue() {
  const list = $('queue-list');
  const count = $('queue-count');
  const clearBtn = $('queue-clear');
  if (!list) return;
  if (queueDrag) cancelQueueDrag(false);
  const q = player.queue;
  if (count) count.textContent = q.length ? `${q.length} ${pluralCount(q.length)}` : 'Пусто';
  if (clearBtn) clearBtn.disabled = q.length <= 1;
  if (!q.length) {
    list.dataset.queueSig = '';
    list.innerHTML = `<div class="queue-empty">
      <div class="state-icon">${icon('queue', 26)}</div>
      <h3>Очередь пуста</h3>
      <p>Включите альбом, плейлист или чарт — треки появятся здесь.</p>
    </div>`;
    return;
  }
  // Если набор треков в очереди не изменился (сменился текущий трек или порядок
  // drag & drop), сохраняем прокрутку списка; при новой очереди — возвращаемся наверх.
  const sig = q.map((t) => `${t.id}:${t.albumId || ''}`).sort().join('|');
  const sameList = list.dataset.queueSig === sig;
  const keepScroll = sameList ? list.scrollTop : 0;
  list.innerHTML = q.map((t, i) => queueRowMarkup(t, i, i === player.index)).join('');
  list.dataset.queueSig = sig;
  list.scrollTop = keepScroll;
}

function pluralCount(n) {
  const abs = Math.abs(n) % 100;
  const d = abs % 10;
  if (abs > 10 && abs < 20) return 'треков';
  if (d === 1) return 'трек';
  if (d >= 2 && d <= 4) return 'трека';
  return 'треков';
}

function openQueue() {
  closeSleepPopover();
  state.queueOpen = true;
  $('queue-panel')?.classList.add('is-open');
  $('queue-panel')?.setAttribute('aria-hidden', 'false');
  $('queue-backdrop')?.classList.add('is-open');
  renderQueue();
}

function closeQueue() {
  if (queueDrag) cancelQueueDrag(false);
  if (!state.queueOpen) return;
  state.queueOpen = false;
  $('queue-panel')?.classList.remove('is-open');
  $('queue-panel')?.setAttribute('aria-hidden', 'true');
  $('queue-backdrop')?.classList.remove('is-open');
}

/* ─────────────────────────── Очередь: drag & drop ─────────── */

function cleanupQueueDrag() {
  const d = queueDrag;
  queueDrag = null;
  if (!d) return;
  if (d.raf) cancelAnimationFrame(d.raf);
  try {
    d.ghost?.remove();
  } catch {
    /* ignore */
  }
  try {
    d.indicator?.remove();
  } catch {
    /* ignore */
  }
  d.row?.classList.remove('is-dragging');
  document.body.classList.remove('is-queue-dragging');
  window.removeEventListener('pointermove', onQueueDragMove, true);
  window.removeEventListener('pointerup', onQueueDragEnd, true);
  window.removeEventListener('pointercancel', onQueueDragCancel, true);
  window.removeEventListener('keydown', onQueueDragKey, true);
  window.removeEventListener('blur', onQueueDragCancel, true);
  try {
    if (d.handle?.hasPointerCapture?.(d.pointerId)) d.handle.releasePointerCapture(d.pointerId);
  } catch {
    /* ignore */
  }
  queueRowsCache = [];
}

function cancelQueueDrag(suppressClick = true) {
  if (!queueDrag) return;
  if (suppressClick) queueSuppressClickUntil = performance.now() + 260;
  cleanupQueueDrag();
}

function queueDragSlotAllowed(d, slot) {
  const current = player.index;
  const len = player.queue.length;
  if (d.from < current) return Math.max(0, Math.min(slot, current - 1));
  // from > current (текущий трек нельзя перетаскивать)
  return Math.max(current + 1, Math.min(slot, len - 1));
}

function updateQueueDropPosition(d) {
  if (!d || !d.active || !queueDrag) return;
  const rows = queueRowsCache.filter((r) => r.isConnected);
  let slot = rows.length;
  for (let i = 0; i < rows.length; i++) {
    const rect = rows[i].getBoundingClientRect();
    if (d.pointerY < rect.top + rect.height / 2) {
      slot = i;
      break;
    }
  }
  const to = queueDragSlotAllowed(d, slot);
  d.to = to;

  const listRect = d.list.getBoundingClientRect();
  let indicatorTop = 0;
  if (to < rows.length) {
    const rect = rows[to].getBoundingClientRect();
    indicatorTop = rect.top - listRect.top + d.list.scrollTop - 2;
  } else {
    const last = rows[rows.length - 1];
    const rect = last ? last.getBoundingClientRect() : null;
    const contentBottom = rect ? rect.bottom - listRect.top + d.list.scrollTop : 0;
    indicatorTop = Math.max(0, contentBottom + 2);
  }
  if (d.indicator) {
    d.indicator.style.top = `${Math.round(indicatorTop)}px`;
    d.indicator.classList.add('is-visible');
    d.indicator.classList.toggle('is-noop', to === d.from);
  }
  if (d.ghost) {
    const y = d.pointerY - d.offsetY;
    d.ghost.style.transform = `translate3d(${Math.round(d.ghostX)}px, ${Math.round(y)}px, 0)`;
  }
}

function startQueueAutoScroll(d) {
  const step = () => {
    if (queueDrag !== d || !d.active) return;
    const listRect = d.list.getBoundingClientRect();
    const edge = 46;
    const maxScroll = Math.max(0, d.list.scrollHeight - d.list.clientHeight);
    let delta = 0;
    if (d.pointerY < listRect.top + edge && d.list.scrollTop > 0) {
      const k = Math.min(1, (listRect.top + edge - d.pointerY) / edge);
      delta = -Math.max(2, Math.round(k * 15));
    } else if (d.pointerY > listRect.bottom - edge && d.list.scrollTop < maxScroll) {
      const k = Math.min(1, (d.pointerY - (listRect.bottom - edge)) / edge);
      delta = Math.max(2, Math.round(k * 15));
    }
    if (delta) {
      const before = d.list.scrollTop;
      d.list.scrollTop = Math.max(0, Math.min(maxScroll, before + delta));
      if (d.list.scrollTop !== before) updateQueueDropPosition(d);
    }
    d.raf = requestAnimationFrame(step);
  };
  d.raf = requestAnimationFrame(step);
}

function activateQueueDrag(d) {
  const rowRect = d.row.getBoundingClientRect();
  d.active = true;
  d.ghostX = rowRect.left;
  d.ghost = d.row.cloneNode(true);
  d.ghost.className = 'queue-row queue-ghost';
  d.ghost.setAttribute('aria-hidden', 'true');
  d.ghost.removeAttribute('data-queue-row');
  d.ghost.removeAttribute('data-queue-index');
  d.ghost.style.width = `${Math.round(rowRect.width)}px`;
  d.ghost.style.transform = `translate3d(${Math.round(rowRect.left)}px, ${Math.round(rowRect.top)}px, 0)`;
  document.body.appendChild(d.ghost);

  d.indicator = document.createElement('div');
  d.indicator.className = 'queue-drop-indicator';
  d.indicator.innerHTML = '<span></span>';
  d.list.appendChild(d.indicator);

  d.row.classList.add('is-dragging');
  document.body.classList.add('is-queue-dragging');
  queueRowsCache = Array.from(d.list.querySelectorAll('[data-queue-row]')).filter((el) => el !== d.row);
  startQueueAutoScroll(d);
  updateQueueDropPosition(d);
}

function beginQueueDrag(e) {
  if (e.button !== 0 || queueDrag) return;
  const handle = e.target.closest('[data-queue-drag]');
  if (!handle) return;
  const list = $('queue-list');
  if (!list) return;
  const from = Number(handle.dataset.queueDrag);
  if (!Number.isInteger(from) || from === player.index || !player.queue[from]) return;
  const row = handle.closest('[data-queue-row]');
  if (!row) return;
  e.preventDefault();
  const rect = row.getBoundingClientRect();
  try {
    // Захватываем указатель, чтобы перетаскивание не прерывалось за границей ручки.
    handle.setPointerCapture?.(e.pointerId);
  } catch {
    /* ignore */
  }
  queueDrag = {
    pointerId: e.pointerId,
    from,
    to: from,
    startX: e.clientX,
    startY: e.clientY,
    pointerX: e.clientX,
    pointerY: e.clientY,
    offsetY: e.clientY - rect.top,
    active: false,
    list,
    row,
    handle,
    ghost: null,
    indicator: null,
    raf: 0,
    ghostX: rect.left,
  };
  window.addEventListener('pointermove', onQueueDragMove, true);
  window.addEventListener('pointerup', onQueueDragEnd, true);
  window.addEventListener('pointercancel', onQueueDragCancel, true);
  window.addEventListener('keydown', onQueueDragKey, true);
  window.addEventListener('blur', onQueueDragCancel, true);
}

function onQueueDragMove(e) {
  const d = queueDrag;
  if (!d || e.pointerId !== d.pointerId) return;
  d.pointerX = e.clientX;
  d.pointerY = e.clientY;
  if (!d.active) {
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
    activateQueueDrag(d);
  }
  e.preventDefault();
  updateQueueDropPosition(d);
}

function onQueueDragEnd(e) {
  const d = queueDrag;
  if (!d || e.pointerId !== d.pointerId) return;
  if (!d.active) {
    cleanupQueueDrag();
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  updateQueueDropPosition(d);
  const from = d.from;
  const to = d.to;
  queueSuppressClickUntil = performance.now() + 320;
  cleanupQueueDrag();
  if (from !== to) {
    const moved = player.moveQueueItem(from, to);
    if (!moved) renderQueue();
  }
}

function onQueueDragCancel(e) {
  const d = queueDrag;
  if (!d) return;
  if (e && e.pointerId != null && e.pointerId !== d.pointerId) return;
  cancelQueueDrag(true);
}

function onQueueDragKey(e) {
  if (e.key !== 'Escape' || !queueDrag) return;
  e.preventDefault();
  e.stopPropagation();
  cancelQueueDrag(true);
}

/* ─────────────────────────── Now Playing overlay ──────────── */

function updateLyricsToggle() {
  const btn = $('np-lyrics-btn');
  const panel = $('np-lyrics');
  const on = Boolean(state.lyricsOpen);
  if (btn) {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Скрыть текст песни (T)' : 'Текст песни (T)';
  }
  if (panel) panel.setAttribute('aria-hidden', on ? 'false' : 'true');
}

/** FLIP-анимация: элемент «переезжает» из старого прямоугольника в новый. */
function flipAnimate(el, oldRect, duration, fade = false) {
  if (!el || !oldRect) return;
  const now = el.getBoundingClientRect();
  if (!now.width || !now.height || !oldRect.width || !oldRect.height) return;
  const dx = oldRect.left - now.left;
  const dy = oldRect.top - now.top;
  const sx = oldRect.width / now.width;
  const sy = oldRect.height / now.height;
  const from = { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: '0 0' };
  const to = { transform: 'none', transformOrigin: '0 0' };
  if (fade) {
    from.opacity = 0.2;
    to.opacity = 1;
  }
  try {
    el.animate([from, to], { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  } catch {
    /* анимации не критичны */
  }
}

function cancelLyricsLeave() {
  clearTimeout(lyricsCloseTimer);
  lyricsCloseTimer = 0;
  if (lyricsLeaveAnim) {
    const anim = lyricsLeaveAnim;
    lyricsLeaveAnim = null;
    try {
      anim.cancel();
    } catch {
      /* ignore */
    }
  }
  const panel = $('np-lyrics');
  if (panel) {
    panel.getAnimations().forEach((a) => {
      try {
        a.cancel();
      } catch {
        /* ignore */
      }
    });
  }
}

/**
 * Режим текста песни на экране «Сейчас играет»:
 *  - обложка и информация о треке перестраиваются (информация уезжает под обложку);
 *  - панель «Далее» плавно скрывается;
 *  - справа появляется панель текста с синхронной подсветкой.
 */
function setNpLyrics(open) {
  const np = $('np');
  if (!np || !state.npOpen) return;
  const want = Boolean(open);
  if (want && !player.current) return;
  if (want === state.lyricsOpen) return;

  const art = np.querySelector('.np-art-wrap');
  const info = np.querySelector('.np-info');
  const panel = $('np-lyrics');
  const reduced = prefersReducedMotion();
  const seq = ++lyricsAnimSeq;
  state.lyricsOpen = want;
  updateLyricsToggle();

  if (want) {
    cancelLyricsLeave();
    const before = reduced ? null : { art: art?.getBoundingClientRect(), info: info?.getBoundingClientRect() };
    np.classList.add('has-lyrics');
    lyricsView?.setOpen(true);
    if (before) {
      flipAnimate(art, before.art, 680);
      flipAnimate(info, before.info, 600, true);
    }
    return;
  }

  lyricsView?.setOpen(false);
  if (!np.classList.contains('has-lyrics')) return;
  const before = reduced ? null : { art: art?.getBoundingClientRect(), info: info?.getBoundingClientRect() };
  const finish = () => {
    if (seq !== lyricsAnimSeq) return;
    lyricsLeaveAnim = null;
    lyricsCloseTimer = 0;
    if (!np.classList.contains('has-lyrics')) return;
    np.classList.remove('has-lyrics');
    if (before) {
      flipAnimate(art, before.art, 640);
      flipAnimate(info, before.info, 580, true);
    }
  };
  if (reduced || !panel) {
    finish();
    return;
  }
  try {
    lyricsLeaveAnim = panel.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateX(30px) scale(0.98)' },
      ],
      { duration: 200, easing: 'cubic-bezier(0.4, 0, 0.7, 1)', fill: 'forwards' }
    );
    lyricsLeaveAnim.onfinish = finish;
    lyricsCloseTimer = setTimeout(finish, 280);
  } catch {
    finish();
  }
}

function resetNpLyrics() {
  const np = $('np');
  lyricsAnimSeq++;
  cancelLyricsLeave();
  state.lyricsOpen = false;
  np?.classList.remove('has-lyrics');
  lyricsView?.setOpen(false);
  updateLyricsToggle();
}

function openNowPlaying() {
  if (!player.current) return;
  closeSleepPopover();
  state.npOpen = true;
  $('np')?.classList.add('is-open');
  $('np')?.setAttribute('aria-hidden', 'false');
  renderNpUpcoming();
  lyricsView?.setTrack(player.current);
  updateLyricsToggle();
  viz?.setActive(Boolean(state.settings.visualizer));
}

function closeNowPlaying() {
  if (!state.npOpen) {
    resetCoverFocus();
    return;
  }
  state.npOpen = false;
  resetNpLyrics();
  resetCoverFocus();
  $('np')?.classList.remove('is-open');
  $('np')?.setAttribute('aria-hidden', 'true');
  viz?.setActive(false);
}

/* ─────────────────────────── Модальные окна ───────────────── */

let modalCleanup = null;

function runModalCleanup() {
  const fn = modalCleanup;
  modalCleanup = null;
  if (typeof fn === 'function') {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function showModal(html, cleanup = null) {
  runModalCleanup();
  modalCleanup = typeof cleanup === 'function' ? cleanup : null;
  modalRoot.innerHTML = html;
  modalRoot.classList.add('is-open');
  state.modalOpen = true;
  closeMenu();
  closeSleepPopover();
}

function closeModal() {
  if (!state.modalOpen) return;
  state.modalOpen = false;
  runModalCleanup();
  modalRoot.classList.remove('is-open');
  setTimeout(() => {
    if (!state.modalOpen) modalRoot.innerHTML = '';
  }, 320);
}

/* ─────────────────────────── Маршрутизация ────────────────── */

function validRoute(r) {
  if (!r || typeof r !== 'object' || typeof r.name !== 'string') return false;
  switch (r.name) {
    case 'home':
    case 'liked':
    case 'playlists':
      return true;
    case 'search':
      r.query = typeof r.query === 'string' ? r.query : '';
      return true;
    case 'collection':
      if (r.type === 'chart') return true;
      if (r.type === 'album') return r.id != null && r.id !== '';
      if (r.type === 'playlist') return r.uid != null && r.kind != null;
      return false;
    case 'artist':
      if (r.id == null || r.id === '') return false;
      r.id = String(r.id);
      return true;
    default:
      return false;
  }
}

function loadSavedRoute() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_ROUTE) || 'null');
    const route = raw && raw.route ? raw.route : raw;
    if (validRoute(route)) {
      const clean = { ...route };
      delete clean.title;
      return clean;
    }
  } catch {
    /* повреждённые данные */
  }
  return null;
}

function persistRoute() {
  if (!state.connected) return;
  const route = currentRoute();
  if (!route) return;
  try {
    localStorage.setItem(LS_ROUTE, JSON.stringify({ route }));
  } catch {
    /* ignore */
  }
}

function currentRoute() {
  return state.history[state.hIndex] || null;
}

function sameRoute(a, b) {
  if (!a || !b || a.name !== b.name) return false;
  if (a.name === 'search') return String(a.query || '') === String(b.query || '');
  if (a.name === 'artist') return String(a.id ?? '') === String(b.id ?? '');
  if (a.name === 'collection') {
    return (
      a.type === b.type &&
      String(a.id ?? '') === String(b.id ?? '') &&
      String(a.uid ?? '') === String(b.uid ?? '') &&
      String(a.kind ?? '') === String(b.kind ?? '')
    );
  }
  return true;
}

function navigate(route) {
  if (!state.connected) return;
  if (sameRoute(currentRoute(), route)) {
    if (route.name === 'search') $('search-input')?.focus();
    return;
  }
  state.history = state.history.slice(0, state.hIndex + 1);
  state.history.push(route);
  if (state.history.length > 60) state.history.shift();
  state.hIndex = state.history.length - 1;
  renderRoute();
}

function goBack() {
  if (!state.connected || state.hIndex <= 0) return;
  state.hIndex--;
  renderRoute();
}

function goForward() {
  if (!state.connected || state.hIndex >= state.history.length - 1) return;
  state.hIndex++;
  renderRoute();
}

const ROUTE_TITLES = {
  home: 'Главная',
  search: 'Поиск',
  liked: 'Мне нравится',
  playlists: 'Мои плейлисты',
  chart: 'Чарт недели',
  album: 'Альбом',
  playlist: 'Плейлист',
  artist: 'Исполнитель',
};

function routeLabel(route) {
  if (!route) return '';
  if (route.name === 'search') return route.query ? `Поиск · ${route.query}` : 'Поиск';
  if (route.name === 'artist') return route.title ? `Исполнитель · ${route.title}` : 'Исполнитель';
  if (route.name === 'collection') return ROUTE_TITLES[route.type] || 'Коллекция';
  return ROUTE_TITLES[route.name] || 'athead';
}

function updateTopbarRoute(route = currentRoute()) {
  const el = $('topbar-route');
  if (!el) return;
  el.textContent = routeLabel(route);
}

function updateNavButtons() {
  const back = document.querySelector('[data-nav="back"]');
  const fwd = document.querySelector('[data-nav="forward"]');
  if (back) back.disabled = !state.connected || state.hIndex <= 0;
  if (fwd) fwd.disabled = !state.connected || state.hIndex >= state.history.length - 1;
}

function updateSidebar() {
  const route = currentRoute();
  const activeName = route?.name || '';
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.navRoute === activeName);
  });
  document.querySelectorAll('.side-pl-item').forEach((b) => {
    const on =
      route?.name === 'collection' &&
      route.type === 'playlist' &&
      String(route.uid) === String(b.dataset.uid) &&
      String(route.kind) === String(b.dataset.kind);
    b.classList.toggle('is-active', on);
  });
}

function renderRoute() {
  if (!state.connected) return;
  const route = currentRoute();
  if (!route) return;
  const seq = ++state.routeSeq;
  lists.clear();
  closeMenu();
  updateSidebar();
  updateNavButtons();
  updateTopbarRoute(route);
  persistRoute();
  view.scrollTop = 0;

  switch (route.name) {
    case 'home':
      pages.renderHome(route, seq);
      break;
    case 'search':
      pages.renderSearch(route, seq);
      break;
    case 'liked':
      pages.renderLiked(route, seq);
      break;
    case 'playlists':
      pages.renderPlaylists(route, seq);
      break;
    case 'collection':
      pages.renderCollection(route, seq);
      break;
    case 'artist':
      pages.renderArtist(route, seq);
      break;
    default:
      state.history = [{ name: 'home' }];
      state.hIndex = 0;
      renderRoute();
  }
}

/* ─────────────────────────── Загрузка данных ──────────────── */

async function ensureHome(force = false) {
  if (!force && state.home && Date.now() - state.home.at < 5 * 60 * 1000) return state.home.data;
  const data = await api.home(force);
  state.home = { data, at: Date.now() };
  if (data && data.chart) state.chartCache = { data: data.chart, at: Date.now() };
  return data;
}

async function ensureChart() {
  if (state.chartCache && Date.now() - state.chartCache.at < 5 * 60 * 1000) return state.chartCache.data;
  const data = await api.chart();
  state.chartCache = { data, at: Date.now() };
  return data;
}

function ensureLikes(force = false) {
  const L = state.likes;
  if (L.loaded && !force) return Promise.resolve(L.tracks);
  if (L.promise) return L.promise;
  if (!state.connected || !state.account?.uid) {
    return Promise.reject(new AppError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы продолжить.'));
  }
  L.promise = api
    .likes
    .list(state.account.uid)
    .then((res) => {
      const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      L.tracks = tracks;
      L.ids = new Set(tracks.map((t) => String(t.id)));
      L.loaded = true;
      L.promise = null;
      syncAllLikes();
      return L.tracks;
    })
    .catch((err) => {
      L.promise = null;
      throw err;
    });
  return L.promise;
}

function ensurePlaylists(force = false) {
  const P = state.playlists;
  if (P.loaded && !force) return Promise.resolve(P.items);
  if (P.promise) return P.promise;
  if (!state.connected || !state.account?.uid) {
    return Promise.reject(new AppError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы продолжить.'));
  }
  P.failed = false;
  P.promise = api
    .playlists(state.account.uid)
    .then((items) => {
      P.items = Array.isArray(items) ? items : [];
      P.loaded = true;
      P.promise = null;
      P.failed = false;
      renderSidePlaylists();
      return P.items;
    })
    .catch((err) => {
      P.promise = null;
      P.failed = true;
      renderSidePlaylists();
      throw err;
    });
  renderSidePlaylists();
  return P.promise;
}

function renderSidePlaylists() {
  ensureSidebarPlaylistCreateButton();
  const listEl = $('side-playlists');
  const countEl = $('side-pl-count');
  if (!listEl) return;
  if (!state.connected || !state.account) {
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = '';
    return;
  }
  const P = state.playlists;
  if (!P.loaded) {
    if (P.failed && !P.promise) {
      if (countEl) countEl.textContent = '';
      listEl.innerHTML = `<div class="side-pl-empty">Не удалось загрузить плейлисты.<br><button class="text-btn" type="button" data-side-retry style="margin:4px 0 0 -10px">Повторить</button></div>`;
      return;
    }
    if (!P.promise) ensurePlaylists().catch(() => {});
    if (countEl) countEl.textContent = '';
    listEl.innerHTML = Array.from({ length: 4 })
      .map(() => `<div class="side-pl-skeleton"><span class="sk"></span><span class="sk"></span></div>`)
      .join('');
    return;
  }
  const items = P.items;
  if (countEl) countEl.textContent = items.length ? String(items.length) : '';
  if (!items.length) {
    listEl.innerHTML = `<div class="side-pl-empty">Плейлисты из Яндекс Музыки появятся здесь.</div>`;
    return;
  }
  const route = currentRoute();
  listEl.innerHTML = items
    .slice(0, 40)
    .map((p) => {
      const active =
        route?.name === 'collection' &&
        route.type === 'playlist' &&
        String(route.uid) === String(p.uid) &&
        String(route.kind) === String(p.kind);
      return `<button class="side-pl-item${active ? ' is-active' : ''}" type="button" data-side-pl data-uid="${esc(p.uid)}" data-kind="${esc(p.kind)}" title="${esc(p.title)}">${coverMarkup(p.cover, { alt: '', fallback: p.title })}<span>${esc(p.title)}</span></button>`;
    })
    .join('');
}

function updateUserCard() {
  const el = $('user-card');
  const acc = state.account || {};
  if (el) {
    el.innerHTML = `${avatarMarkup(acc)}<span class="uc-meta"><span class="uc-name">${esc(acc.name || 'Слушатель')}</span><span class="uc-sub">${
      acc.hasPlus ? `${icon('sparkle', 12)}<span>Яндекс Плюс</span>` : '<span>Яндекс Музыка</span>'
    }</span></span>${icon('settings', 18, 'gear')}`;
  }
  const tb = document.querySelector('.tb-avatar');
  if (tb) {
    tb.innerHTML = avatarMarkup(acc);
    const label = acc.name ? `Настройки — ${acc.name}` : 'Настройки';
    tb.setAttribute('aria-label', label);
    tb.title = label;
  }
}

function resetCaches() {
  state.home = null;
  state.chartCache = null;
  state.likes = { loaded: false, promise: null, ids: new Set(), tracks: [] };
  state.playlists = { loaded: false, promise: null, items: [], failed: false };
  lists.clear();
}

/* ─────────────────────────── Авторизация ──────────────────── */

async function saveToken(accessToken, refreshToken) {
  return api.auth.save({ accessToken, refreshToken });
}

function afterLogin(res, { source = 'welcome' } = {}) {
  const account = res?.account || null;
  const newUid = account?.uid != null ? String(account.uid) : '';
  const oldUid = state.account?.uid != null ? String(state.account.uid) : '';
  const hadConnection = state.connected && Boolean(oldUid);

  state.connected = true;
  state.lost = false;
  state.account = account;
  state.tokenTail = res?.tokenTail || '';
  state.hasRefresh = Boolean(res?.hasRefresh);

  resetCaches();
  if (oldUid && newUid && oldUid !== newUid) {
    player.clearQueue();
  }

  document.body.classList.remove('is-locked');
  closeModal();
  closeNowPlaying();
  closeQueue();
  closeMenu();

  updateUserCard();
  if (source === 'welcome' || !state.history.length) {
    const saved = source === 'welcome' && hadConnection ? null : loadSavedRoute();
    state.history = [saved || { name: 'home' }];
    state.hIndex = 0;
  }
  updateNavButtons();
  renderRoute();
  ensureLikes().catch(() => {});
  if (!state.playlists.loaded) ensurePlaylists().catch(() => {});
  view.scrollTop = 0;

  toast(source === 'settings' ? 'Токен обновлён, данные перезагружены.' : 'Чарты, новинки и ваши плейлисты уже загружаются.', {
    type: 'ok',
    title: account?.name ? `Привет, ${account.name}!` : 'Яндекс Музыка подключена',
  });
}

function handleAuthLost(message) {
  if (!state.connected && state.lost) return;
  state.lost = true;
  state.connected = false;
  try {
    if (player.loading || player.isPlaying) player.pause();
  } catch {
    /* ignore */
  }
  closeNowPlaying();
  closeQueue();
  closeMenu();
  closeModal();
  state.history = [];
  state.hIndex = -1;
  document.body.classList.add('is-locked');
  updateNavButtons();
  pages.renderWelcome({
    message: message || 'Сессия истекла. Вставьте свежий access token, чтобы продолжить.',
    expired: true,
  });
}

function afterLogout() {
  state.connected = false;
  state.lost = false;
  state.account = null;
  state.tokenTail = '';
  state.hasRefresh = false;
  state.history = [];
  state.hIndex = -1;
  resetCaches();
  try {
    player.clearQueue();
  } catch {
    /* ignore */
  }
  // Выход из аккаунта — это и сброс плеера: закрываем «Сейчас играет» вместе
  // с текстом песни и режимом фокуса на обложке.
  closeNowPlaying();
  closeQueue();
  closeMenu();
  state.pageCover = '';
  applyPalette(null);
  document.body.classList.add('is-locked');
  updateNavButtons();
  try {
    localStorage.removeItem(LS_PLAYER);
    localStorage.removeItem(LS_ROUTE);
  } catch {
    /* ignore */
  }
  const sp = $('side-playlists');
  if (sp) sp.innerHTML = '';
  const uc = $('user-card');
  if (uc) uc.innerHTML = '';
  const tb = document.querySelector('.tb-avatar');
  if (tb) {
    tb.innerHTML = '';
    tb.setAttribute('aria-label', 'Настройки');
    tb.title = 'Настройки';
  }
  pages.renderWelcome({ message: 'Аккаунт отключён. Войдите снова или вставьте токен, чтобы продолжить.' });
}

/* ─────────────────────────── Таймер сна ───────────────────── */

function updateSleepUI(st = sleepTimer?.getState?.()) {
  const pop = $('sleep-popover');
  const active = Boolean(st && st.mode !== 'off');
  document.querySelectorAll('[data-action="sleep-open"]').forEach((btn) => {
    btn.classList.toggle('is-active', active);
    btn.classList.toggle('is-soon', Boolean(st && st.mode === 'time' && st.remainingMs <= 6000));
    const label = active ? `Таймер сна · ${st.label}` : 'Таймер сна';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', state.sleepOpen ? 'true' : 'false');
  });
  if (!pop) return;
  pop.classList.toggle('is-active', active);
  if (st) pop.dataset.sleepMode = st.mode || 'off';
  const stateEl = pop.querySelector('[data-sleep-state]');
  if (stateEl) stateEl.textContent = active ? st.label : 'Выключен';
  pop.querySelectorAll('[data-sleep-min]').forEach((btn) => {
    const on = Boolean(st && st.mode === 'time' && Math.round((Number(st.totalMs) || 0) / 60000) === Number(btn.dataset.sleepMin));
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const trackBtn = pop.querySelector('[data-action="sleep-track"]');
  if (trackBtn) {
    const on = Boolean(st && st.mode === 'track');
    trackBtn.classList.toggle('is-active', on);
    trackBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const cancelBtn = pop.querySelector('[data-action="sleep-cancel"]');
  if (cancelBtn) cancelBtn.hidden = !active;
}

function positionSleepPopover(anchor) {
  const pop = $('sleep-popover');
  if (!pop || !anchor) return;
  if (isMobileLayout()) {
    pop.style.left = '';
    pop.style.top = '';
    return;
  }
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth || 316;
  const ph = pop.offsetHeight || 268;
  const margin = 12;
  let left = Math.min(window.innerWidth - pw - margin, Math.max(margin, r.right - pw));
  left = Math.max(margin, left);
  let top = r.top - ph - 12;
  if (top < margin) top = Math.min(window.innerHeight - ph - margin, r.bottom + 12);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function openSleepPopover(anchor) {
  const pop = $('sleep-popover');
  if (!pop || !anchor) return;
  closeMenu();
  state.sleepOpen = true;
  pop.classList.add('is-open');
  pop.setAttribute('aria-hidden', 'false');
  updateSleepUI();
  positionSleepPopover(anchor);
}

function closeSleepPopover() {
  if (!state.sleepOpen) return;
  state.sleepOpen = false;
  const pop = $('sleep-popover');
  if (pop) {
    pop.classList.remove('is-open');
    pop.setAttribute('aria-hidden', 'true');
  }
  updateSleepUI();
}

/* ─────────────────────────── Действия (data-action) ───────── */

const actions = {
  toggle: () => player.toggle(),
  prev: () => player.prev(),
  next: () => player.next(true),
  shuffle: () => player.toggleShuffle(),
  repeat: () => player.cycleRepeat(),
  mute: () => player.toggleMute(),
  'like-current': () => {
    if (player.current) toggleLike(player.current);
  },
  'np-open': () => openNowPlaying(),
  'np-close': () => closeNowPlaying(),
  'np-lyrics': () => setNpLyrics(!state.lyricsOpen),
  'np-upcoming-toggle': () => setUpcomingHidden(!isUpcomingHidden()),
  'np-upcoming-close': () => setUpcomingHidden(true),
  'queue-open': () => openQueue(),
  'queue-close': () => closeQueue(),
  'queue-clear': () => {
    player.clearUpcoming();
  },
  'sleep-open': (el) => {
    if (!el) return;
    if (state.sleepOpen) closeSleepPopover();
    else openSleepPopover(el);
  },
  'sleep-start': (el) => {
    const minutes = Number(el?.dataset.sleepMin);
    if (!(minutes > 0) || !sleepTimer) return;
    sleepTimer.startMinutes(minutes);
    closeSleepPopover();
    toast(`Таймер сна: ${minutes} мин.`, { type: 'ok' });
  },
  'sleep-track': () => {
    if (!sleepTimer) return;
    if (!player.current) {
      toast('Включите трек — таймер сработает, когда он закончится.', { type: 'info' });
      return;
    }
    sleepTimer.startEndOfTrack();
    closeSleepPopover();
    toast('Таймер сна: пауза после текущего трека', { type: 'ok' });
  },
  'sleep-cancel': () => {
    const had = sleepTimer?.cancel();
    closeSleepPopover();
    if (had) toast('Таймер сна выключен', { type: 'info' });
  },
  'mini-enter': () => setMini(true),
  'mini-exit': () => setMini(false),
  'modal-close': () => closeModal(),
  'settings-open': () => {
    pages.openSettings().catch((err) => toast(err.message || 'Не удалось открыть настройки.', { type: 'error' }));
  },
};

/* ─────────────────────────── Обработчики ──────────────────── */

function bindProgress(el) {
  let dragging = false;
  let activePointerId = null;
  let lastRatio = 0;

  const ratioFromEvent = (ev) => {
    const r = el.getBoundingClientRect();
    return clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1);
  };
  const duration = () => Math.max(0, player.durationMs || player.current?.durationMs || 0);
  const paintPreview = (ratio) => {
    el.style.setProperty('--p', ratio.toFixed(4));
    const box = el.closest('.dock-timeline') || el.closest('.np-progress') || el.closest('.mini-progress');
    if (!box) return;
    box.querySelectorAll('[data-time-current]').forEach((n) => {
      n.textContent = formatTime(ratio * duration());
    });
  };

  const onMove = (ev) => {
    if (!dragging) return;
    if (activePointerId != null && ev.pointerId !== activePointerId) return;
    lastRatio = ratioFromEvent(ev);
    paintPreview(lastRatio);
  };

  const finish = (ev) => {
    if (!dragging) return;
    if (ev && activePointerId != null && ev.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    el.classList.remove('is-dragging');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    window.removeEventListener('blur', onBlur);

    const dur = duration();
    if ((!ev || ev.type === 'pointerup') && player.current && dur > 0) {
      player.seek(lastRatio * dur);
    } else {
      syncProgressUI(player.currentTimeMs, player.durationMs);
    }
  };

  const onBlur = () => finish();

  el.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || !player.current) return;
    dragging = true;
    activePointerId = ev.pointerId;
    el.classList.add('is-dragging');
    lastRatio = ratioFromEvent(ev);
    paintPreview(lastRatio);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', onBlur);
    ev.preventDefault();
  });
}

function openPlaylistPicker(track) {
  if (!state.connected || !state.account?.uid || !track) return;
  Promise.resolve(ensurePlaylists())
    .catch(() => state.playlists.items || [])
    .then((items) => {
      const list = Array.isArray(items) ? items : state.playlists.items || [];
      const rows = list.length
        ? list
            .map(
              (p) => `<button class="pl-pick-item" type="button" data-pl-pick-uid="${esc(p.uid)}" data-pl-pick-kind="${esc(p.kind)}">
                ${coverMarkup(p.cover, { alt: '', fallback: p.title })}
                <span class="pl-pick-meta"><b>${esc(p.title)}</b><small>${p.trackCount ? `${p.trackCount} трек(ов)` : 'Плейлист'}</small></span>
              </button>`
            )
            .join('')
        : '<div class="pl-pick-empty">Плейлистов пока нет — создайте первый ниже.</div>';

      showModal(`
        <div class="modal-backdrop" data-action="modal-close"></div>
        <div class="modal pl-pick-modal" role="dialog" aria-label="Добавить в плейлист">
          <div class="modal-head">
            <h2>В какой плейлист?</h2>
            <button class="icon-btn" type="button" data-action="modal-close" aria-label="Закрыть">✕</button>
          </div>
          <div class="modal-sec">
            <div class="pl-pick-track">${esc(track.title)} — ${esc(track.artistNames || '')}</div>
            <div class="pl-pick-list">${rows}</div>
          </div>
          <div class="modal-sec">
            <div class="modal-sec-title">Новый плейлист</div>
            <div class="pl-new-row">
              <input class="input no-btn" id="pl-new-title" type="text" placeholder="Название плейлиста" maxlength="80">
              <button class="btn btn-primary btn-sm" type="button" id="pl-new-create">Создать и добавить</button>
            </div>
          </div>
        </div>
      `);

      const root = modalRoot;
      root.querySelectorAll('[data-pl-pick-uid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.plPickUid;
          const kind = btn.dataset.plPickKind;
          try {
            await api.playlistAddTrack({
              uid,
              kind,
              trackId: track.id,
              albumId: track.albumId || null,
            });
            closeModal();
            toast(`«${track.title}» добавлен в плейлист`, { type: 'ok' });
            ensurePlaylists(true).catch(() => {});
          } catch (err) {
            toast(err.message || 'Не удалось добавить трек в плейлист.', { type: 'error' });
          }
        });
      });

      const createBtn = root.querySelector('#pl-new-create');
      const titleInput = root.querySelector('#pl-new-title');
      if (createBtn && titleInput) {
        createBtn.addEventListener('click', async () => {
          const title = titleInput.value.trim();
          if (!title) {
            toast('Введите название плейлиста.', { type: 'info' });
            titleInput.focus();
            return;
          }
          createBtn.disabled = true;
          try {
            const created = await api.playlistCreate({ uid: state.account.uid, title });
            await api.playlistAddTrack({
              uid: state.account.uid,
              kind: created.kind,
              trackId: track.id,
              albumId: track.albumId || null,
            });
            closeModal();
            toast(`Плейлист «${title}» создан, трек добавлен`, { type: 'ok' });
            ensurePlaylists(true).catch(() => {});
          } catch (err) {
            toast(err.message || 'Не удалось создать плейлист.', { type: 'error' });
          } finally {
            createBtn.disabled = false;
          }
        });
      }
    });
}

async function removeTrackFromCurrentPlaylist(track) {
  const route = currentRoute();
  if (
    !route ||
    route.name !== 'collection' ||
    route.type !== 'playlist' ||
    !state.account?.uid ||
    String(route.uid) !== String(state.account.uid)
  ) {
    return;
  }
  try {
    await api.playlistRemoveTrack({
      uid: route.uid,
      kind: route.kind,
      trackId: track.id,
      albumId: track.albumId || null,
    });
    toast(`«${track.title}» убран из плейлиста`, { type: 'ok' });
    renderRoute();
    ensurePlaylists(true).catch(() => {});
  } catch (err) {
    toast(err.message || 'Не удалось убрать трек из плейлиста.', { type: 'error' });
  }
}

function promptCreatePlaylist() {
  if (!state.connected || !state.account?.uid) return;
  showModal(`
    <div class="modal-backdrop" data-action="modal-close"></div>
    <div class="modal" role="dialog" aria-label="Новый плейлист">
      <div class="modal-head">
        <h2>Новый плейлист</h2>
        <button class="icon-btn" type="button" data-action="modal-close" aria-label="Закрыть">✕</button>
      </div>
      <div class="modal-sec">
        <div class="field">
          <label for="pl-create-title">Название</label>
          <input class="input no-btn" id="pl-create-title" type="text" placeholder="Например, Вечерний драйв" maxlength="80">
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" id="pl-create-submit">Создать</button>
        </div>
      </div>
    </div>
  `);
  const input = modalRoot.querySelector('#pl-create-title');
  const btn = modalRoot.querySelector('#pl-create-submit');
  input?.focus();
  const submit = async () => {
    const title = input?.value.trim() || '';
    if (!title) {
      toast('Введите название плейлиста.', { type: 'info' });
      input?.focus();
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const created = await api.playlistCreate({ uid: state.account.uid, title });
      closeModal();
      toast(`Плейлист «${created.title || title}» создан`, { type: 'ok' });
      await ensurePlaylists(true).catch(() => {});
      if (created && created.kind != null) {
        navigate({ name: 'collection', type: 'playlist', uid: state.account.uid, kind: created.kind });
      }
    } catch (err) {
      toast(err.message || 'Не удалось создать плейлист.', { type: 'error' });
    } finally {
      if (btn) btn.disabled = false;
    }
  };
  btn?.addEventListener('click', submit);
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
}

function ensureSidebarPlaylistCreateButton() {
  const label = document.querySelector('.side-label');
  if (!label || label.querySelector('[data-side-pl-create]')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'side-pl-add';
  btn.dataset.sidePlCreate = '1';
  btn.title = 'Новый плейлист';
  btn.setAttribute('aria-label', 'Новый плейлист');
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    promptCreatePlaylist();
  });
  label.appendChild(btn);
}

function bindEvents() {
  /* ── окно ── */
  document.querySelectorAll('[data-win]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.win;
      if (a === 'minimize') window.athead.window.minimize();
      else if (a === 'maximize') window.athead.window.toggleMaximize();
      else if (a === 'close') {
        persistPlayerNow();
        window.athead.window.close();
      }
    });
  });
  window.athead.window.onMaximizedChange((max) => {
    const b = document.querySelector('[data-win-max]');
    if (!b) return;
    b.innerHTML = icon(max ? 'restore' : 'maximize', 15);
    b.title = max ? 'Свернуть в окно' : 'Развернуть';
    b.setAttribute('aria-label', b.title);
  });
  try {
    window.athead.window.onMiniChange((mini) => applyMiniMode(mini));
  } catch {
    /* ignore */
  }

  /* ── история ── */
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.nav === 'back') goBack();
      else goForward();
    });
  });

  /* ── навигация (сайдбар и нижние вкладки) ── */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('nav [data-nav-route], .m-tabs [data-nav-route]');
    if (!btn || !state.connected) return;
    const name = btn.dataset.navRoute;
    const route = { name };
    if (sameRoute(currentRoute(), route)) {
      if (name === 'search') $('search-input')?.focus();
      return;
    }
    navigate(route);
  });

  /* ── мини-плеер: тап по названию открывает «Сейчас играет» ── */
  document.querySelector('.dock-meta')?.addEventListener('click', () => {
    if (player.current) openNowPlaying();
  });

  /* ── свайп вниз по «Сейчас играет» и шапке очереди на мобильном ── */
  let npSwipe = null;
  document.querySelector('.dock-meta')?.setAttribute('aria-label', 'Открыть «Сейчас играет»');
  $('np')?.addEventListener(
    'touchstart',
    (e) => {
      npSwipe = null;
      if (!isMobileLayout() || !state.npOpen || document.body.classList.contains('is-mini')) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const target = e.target;
      if (state.lyricsOpen) {
        if (!target.closest('.np-lyr-head')) return;
      } else if (
        target.closest('button, a, input, textarea, select, [role="slider"], .progress, .np-art-wrap, .np-lyrics, .np-lyr-scroll, .queue-panel, .modal-layer, .menu, .sleep-popover')
      ) {
        return;
      }
      const stage = target.closest('.np-stage');
      if (stage && stage.scrollTop > 4) return;
      npSwipe = { x: t.clientX, y: t.clientY, target };
    },
    { passive: true }
  );
  $('np')?.addEventListener(
    'touchmove',
    (e) => {
      if (!npSwipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - npSwipe.y;
      const dx = t.clientX - npSwipe.x;
      if (dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.2) npSwipe.dragging = true;
    },
    { passive: true }
  );
  $('np')?.addEventListener('touchend', (e) => {
    const s = npSwipe;
    npSwipe = null;
    if (!s) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - s.y;
    const dx = t.clientX - s.x;
    if (dy < 64 || Math.abs(dx) > dy * 0.8) return;
    const stage = s.target.closest('.np-stage');
    if (stage && stage.scrollTop > 4) return;
    if (state.lyricsOpen) setNpLyrics(false);
    else closeNowPlaying();
  });

  let queueSwipe = null;
  document.querySelector('.queue-head')?.addEventListener(
    'touchstart',
    (e) => {
      queueSwipe = null;
      if (!isMobileLayout() || !state.queueOpen || e.touches.length !== 1) return;
      if (e.target.closest('button, a, input, [role="button"]')) return;
      const t = e.touches[0];
      queueSwipe = { x: t.clientX, y: t.clientY };
    },
    { passive: true }
  );
  document.querySelector('.queue-head')?.addEventListener(
    'touchmove',
    (e) => {
      if (!queueSwipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - queueSwipe.y;
      const dx = t.clientX - queueSwipe.x;
      if (dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.2) queueSwipe.dragging = true;
    },
    { passive: true }
  );
  document.querySelector('.queue-head')?.addEventListener('touchend', (e) => {
    const s = queueSwipe;
    queueSwipe = null;
    if (!s) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - s.y;
    const dx = t.clientX - s.x;
    if (dy < 56 || Math.abs(dx) > dy * 0.8) return;
    closeQueue();
  });

  $('side-playlists')?.addEventListener('click', (e) => {
    const retry = e.target.closest('[data-side-retry]');
    if (retry) {
      ensurePlaylists(true).catch(() => {});
      return;
    }
    const item = e.target.closest('[data-side-pl]');
    if (!item) return;
    navigate({
      name: 'collection',
      type: 'playlist',
      uid: item.dataset.uid,
      kind: item.dataset.kind,
    });
  });

  /* ── глобальные data-action ── */
  document.addEventListener('click', (e) => {
    // Клик вне поповера таймера сна закрывает его (клик по кнопке-якорю обрабатывается ниже).
    if (state.sleepOpen && !e.target.closest('#sleep-popover') && !e.target.closest('[data-action="sleep-open"]')) {
      closeSleepPopover();
    }
    const reveal = e.target.closest('[data-reveal]');
    if (reveal) {
      const input = document.getElementById(reveal.dataset.reveal);
      if (input) {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        reveal.innerHTML = icon(show ? 'eyeOff' : 'eye', 18);
        reveal.setAttribute('aria-label', show ? 'Скрыть токен' : 'Показать токен');
        reveal.title = show ? 'Скрыть' : 'Показать';
      }
      return;
    }
    const t = e.target.closest('[data-action]');
    if (t) {
      const fn = actions[t.dataset.action];
      if (fn) {
        fn(t, e);
        return;
      }
    }
    const jump = e.target.closest('[data-np-jump]');
    if (jump) {
      player.jumpTo(Number(jump.dataset.npJump));
      return;
    }
    if (menuEl.classList.contains('is-open') && !e.target.closest('#menu')) closeMenu();
  });

  /* ── делегирование внутри view ── */
  view.addEventListener('click', (e) => {
    const target = e.target;
    
    const plAction = target.closest('[data-pl-action]');
    if (plAction) {
      e.preventDefault();
      e.stopPropagation();
      const route = currentRoute();
      if (!route || route.name !== 'collection' || route.type !== 'playlist') return;
      if (!state.account?.uid || String(route.uid) !== String(state.account.uid)) return;
      const act = plAction.dataset.plAction;
      if (act === 'rename') {
        showModal(`
          <div class="modal-backdrop" data-action="modal-close"></div>
          <div class="modal" role="dialog" aria-label="Переименовать плейлист">
            <div class="modal-head">
              <h2>Переименовать плейлист</h2>
              <button class="icon-btn" type="button" data-action="modal-close" aria-label="Закрыть">✕</button>
            </div>
            <div class="modal-sec">
              <div class="field">
                <label for="pl-edit-title">Новое название</label>
                <input class="input no-btn" id="pl-edit-title" type="text" maxlength="80" placeholder="Название">
              </div>
              <div class="form-actions">
                <button class="btn btn-primary" type="button" id="pl-edit-submit">Сохранить</button>
              </div>
            </div>
          </div>
        `);
        const input = modalRoot.querySelector('#pl-edit-title');
        const btn = modalRoot.querySelector('#pl-edit-submit');
        if (input) input.value = plAction.dataset.plTitle || route.title || '';
        input?.focus();
        btn?.addEventListener('click', async () => {
          const title = input?.value.trim() || '';
          if (!title) {
            toast('Введите название плейлиста.', { type: 'info' });
            return;
          }
          btn.disabled = true;
          try {
            await api.playlistEdit({ uid: route.uid, kind: route.kind, title });
            route.title = title;
            persistRoute();
            closeModal();
            toast('Плейлист переименован', { type: 'ok' });
            await ensurePlaylists(true).catch(() => {});
            renderRoute();
          } catch (err) {
            toast(err.message || 'Не удалось переименовать плейлист.', { type: 'error' });
          } finally {
            btn.disabled = false;
          }
        });
      } else if (act === 'delete') {
        showModal(`
          <div class="modal-backdrop" data-action="modal-close"></div>
          <div class="modal" role="dialog" aria-label="Удалить плейлист">
            <div class="modal-head">
              <h2>Удалить плейлист?</h2>
              <button class="icon-btn" type="button" data-action="modal-close" aria-label="Закрыть">✕</button>
            </div>
            <div class="modal-sec">
              <p class="muted">Плейлист будет удалён из Яндекс Музыки. Это действие нельзя отменить.</p>
              <div class="form-actions">
                <button class="btn btn-danger" type="button" id="pl-delete-confirm">Удалить</button>
                <button class="btn btn-ghost" type="button" data-action="modal-close">Отмена</button>
              </div>
            </div>
          </div>
        `);
        const confirmBtn = modalRoot.querySelector('#pl-delete-confirm');
        confirmBtn?.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          try {
            await api.playlistDelete({ uid: route.uid, kind: route.kind });
            closeModal();
            toast('Плейлист удалён', { type: 'ok' });
            await ensurePlaylists(true).catch(() => {});
            navigate({ name: 'playlists' });
          } catch (err) {
            toast(err.message || 'Не удалось удалить плейлист.', { type: 'error' });
          } finally {
            confirmBtn.disabled = false;
          }
        });
      }
      return;
    }

    const like = target.closest('[data-like-id]');
    if (like) {
      e.stopPropagation();
      const tr = findTrack(like.dataset.likeId);
      if (tr) toggleLike(tr);
      return;
    }
    const more = target.closest('[data-more-id]');
    if (more) {
      e.stopPropagation();
      const tr = findTrack(more.dataset.moreId);
      if (tr) openTrackMenu(tr, more);
      return;
    }
    const playCard = target.closest('[data-play-type]');
    if (playCard) {
      e.stopPropagation();
      playCardAction(playCard);
      return;
    }
    const colPlay = target.closest('[data-col-play]');
    if (colPlay) {
      playRegistered(colPlay.dataset.colPlay, false);
      return;
    }
    const colShuffle = target.closest('[data-col-shuffle]');
    if (colShuffle) {
      playRegistered(colShuffle.dataset.colShuffle, true);
      return;
    }
    const artist = target.closest('[data-artist-id], [data-artist-name]');
    if (artist) {
      e.stopPropagation();
      if (artist.dataset.artistId) {
        navigate({ name: 'artist', id: artist.dataset.artistId, title: artist.dataset.artistName || '' });
      } else {
        navigate({ name: 'search', query: artist.dataset.artistName || '' });
      }
      return;
    }
    const open = target.closest('[data-open]');
    if (open) {
      const kind = open.dataset.open;
      if (kind === 'album') {
        navigate({ name: 'collection', type: 'album', id: open.dataset.id });
      } else if (kind === 'playlist') {
        navigate({ name: 'collection', type: 'playlist', uid: open.dataset.uid, kind: open.dataset.kind });
      } else if (kind === 'artist') {
        if (open.dataset.id) navigate({ name: 'artist', id: open.dataset.id, title: open.dataset.name || '' });
        else navigate({ name: 'search', query: open.dataset.name || '' });
      }
      return;
    }
    const row = target.closest('.track-row');
    if (row) {
      playRow(row);
      return;
    }
    if (target.closest('[data-retry]')) {
      renderRoute();
    }
  });

  view.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target;
    if (!t || !t.classList) return;
    if (!t.classList.contains('track-row') && !t.classList.contains('card')) return;
    e.preventDefault();
    t.click();
  });

  // При перерисовке страниц заново подсвечиваем текущий трек в списке.
  const rowObserver = new MutationObserver(() => {
    if (rowSyncRaf) return;
    rowSyncRaf = requestAnimationFrame(() => {
      rowSyncRaf = 0;
      lastRowSyncKey = null;
      syncRowStates();
    });
  });
  rowObserver.observe(view, { childList: true });

  view.addEventListener('scroll', closeMenu, { passive: true });
  window.addEventListener('resize', () => {
    closeMenu();
    closeSleepPopover();
  });

  /* ── меню трека ── */
  menuEl.addEventListener('click', (e) => {
    const item = e.target.closest('[data-menu]');
    if (!item) return;
    const track = state.menuTrack;
    const menuKind = state.menuKind;
    const queueIndex = state.menuQueueIndex;
    const kind = item.dataset.menu;
    closeMenu();
    if (!track) return;
    if (kind === 'queue-remove') {
      if (queueIndex >= 0 && queueIndex !== player.index) player.removeAt(queueIndex);
      return;
    }
    if (kind === 'queue-play') {
      if (queueIndex >= 0) player.jumpTo(queueIndex);
      return;
    }
    if (kind === 'queue-next') {
      const had = player.queue.length > 0;
      player.addNext(track);
      toast(had ? `«${track.title}» зазвучит следующим` : `Включаю «${track.title}»`, { type: 'ok' });
      return;
    }
    if (kind === 'next') {
      const had = player.queue.length > 0;
      player.addNext(track);
      toast(had ? `«${track.title}» зазвучит следующим` : `Включаю «${track.title}»`, { type: 'ok' });
    } else if (kind === 'queue') {
      const had = player.queue.length > 0;
      player.addToQueue(track);
      toast(had ? `«${track.title}» добавлен в конец очереди` : `Включаю «${track.title}»`, { type: 'ok' });
    } else if (kind === 'add-to-playlist') {
      openPlaylistPicker(track);
    } else if (kind === 'remove-from-playlist') {
      removeTrackFromCurrentPlaylist(track);
    } else if (kind === 'wave-track') {
      if (track.id != null) {
        launchSeedWave({ seed: `track:${track.id}`, title: `Волна от трека «${track.title}»` });
      }
    } else if (kind === 'wave-artist') {
      const first = Array.isArray(track.artists) ? track.artists[0] : null;
      if (first && first.id) {
        launchSeedWave({ seed: `artist:${first.id}`, title: `Волна от исполнителя ${first.name || track.artistNames || ''}`.trim() });
      }
    } else if (kind === 'artist') {
      const first = Array.isArray(track.artists) ? track.artists[0] : null;
      if (first && first.id) {
        navigate({ name: 'artist', id: first.id, title: first.name || '' });
      } else {
        const name = first?.name || track.artists?.[0]?.name || track.artistNames;
        if (name) navigate({ name: 'search', query: name });
      }
    }
    void menuKind;
  });

  /* ── очередь ── */
  const queueList = $('queue-list');
  queueList?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('[data-queue-drag]')) beginQueueDrag(e);
  });
  queueList?.addEventListener('click', (e) => {
    if (performance.now() < queueSuppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const more = e.target.closest('[data-queue-menu]');
    if (more) {
      e.stopPropagation();
      openQueueRowMenu(Number(more.dataset.queueMenu), more);
      return;
    }
    if (e.target.closest('[data-queue-drag]')) return;
    const rm = e.target.closest('[data-queue-remove]');
    if (rm) {
      e.stopPropagation();
      player.removeAt(Number(rm.dataset.queueRemove));
      return;
    }
    const row = e.target.closest('[data-queue-index]');
    if (row) {
      const idx = Number(row.dataset.queueIndex);
      if (Number.isInteger(idx) && idx !== player.index) player.jumpTo(idx);
    }
  });
  queueList?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('[data-queue-menu], [data-queue-drag]')) return;
    const row = e.target.closest('[data-queue-row]');
    if (!row) return;
    e.preventDefault();
    const idx = Number(row.dataset.queueIndex);
    if (Number.isInteger(idx) && idx !== player.index) player.jumpTo(idx);
  });

  /* ── громкость ── */
  document.querySelectorAll('[data-vol]').forEach((inp) => {
    inp.addEventListener('input', () => {
      player.setVolume(Number(inp.value) / 100);
    });
  });

  /* ── прогресс ── */
  document.querySelectorAll('[data-progress]').forEach(bindProgress);

  /* ── медиа-клавиши ── */
  window.athead.onMediaKey((action) => {
    if (!state.connected) return;
    if (action === 'playpause') player.toggle();
    else if (action === 'next') player.next(true);
    else if (action === 'prev') player.prev();
    else if (action === 'stop') {
      player.pause();
      player.seek(0);
    }
  });

  /* ── горячие клавиши ── */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (menuEl.classList.contains('is-open')) {
        closeMenu();
        return;
      }
      if (state.modalOpen) {
        closeModal();
        return;
      }
      if (state.sleepOpen) {
        closeSleepPopover();
        return;
      }
      if (state.queueOpen) {
        closeQueue();
        return;
      }
      if (state.npOpen) {
        if (state.lyricsOpen) setNpLyrics(false);
        else closeNowPlaying();
      }
      return;
    }
    if (state.modalOpen) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!state.connected) return;

    const onControl = t && t.closest && t.closest('button, a, [role="button"]');
    switch (e.key) {
      case ' ':
        if (onControl) return;
        if (!player.current) return;
        e.preventDefault();
        player.toggle();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        player.seekBy(-5000);
        break;
      case 'ArrowRight':
        e.preventDefault();
        player.seekBy(5000);
        break;
      case 'ArrowUp':
        e.preventDefault();
        player.setVolume(player.volume + 0.05);
        break;
      case 'ArrowDown':
        e.preventDefault();
        player.setVolume(player.volume - 0.05);
        break;
      case 'm':
      case 'M':
      case 'ь':
      case 'Ь':
        player.toggleMute();
        break;
      case 's':
      case 'S':
      case 'ы':
      case 'Ы':
        player.toggleShuffle();
        break;
      case 'r':
      case 'R':
      case 'к':
      case 'К':
        player.cycleRepeat();
        break;
      case 't':
      case 'T':
      case 'е':
      case 'Е':
        if (!state.npOpen) break;
        e.preventDefault();
        if (isCoverFocusClean()) resetCoverFocus();
        setNpLyrics(!state.lyricsOpen);
        break;
      default:
        break;
    }
  });

  /* ── загрузка / ошибки обложек ── */
  document.addEventListener(
    'load',
    (e) => {
      const img = e.target;
      if (img && img.tagName === 'IMG' && img.classList.contains('cover-img')) img.classList.add('is-loaded');
    },
    true
  );
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!img || img.tagName !== 'IMG') return;
      if (img.classList.contains('cover-img') || img.classList.contains('avatar-img')) img.classList.add('is-broken');
    },
    true
  );

  window.addEventListener('beforeunload', persistPlayerNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistPlayerNow();
  });
}

/* ─────────────────────────── Объект app для страниц ───────── */

const app = {
  state,
  api,
  view,
  get player() {
    return player;
  },
  toast,
  navigate,
  rerender: renderRoute,
  currentRoute,
  persistRoute,
  isActive: (seq) => seq === state.routeSeq,
  ensureHome,
  ensureChart,
  ensureLikes,
  ensurePlaylists,
  createPlaylist: promptCreatePlaylist,
  openPlaylistPicker,
  startWave,
  isWaveActive() {
    const ctx = player.context;
    return Boolean(ctx && ctx.type === 'wave' && !ctx.wave?.terminated);
  },
  syncRouteTitle(title) {
    const r = currentRoute();
    if (!r || r.name !== 'artist' || !title || r.title === title) return;
    r.title = title;
    updateTopbarRoute(r);
    persistRoute();
  },
  registerList,
  patchList,
  setPageCover,
  setVisualizer,
  setOrbWaves,
  setOrbOption,
  resetOrbOptions,
  orbOptions,
  setCloseToTray,
  setMini,
  toggleMini,
  saveToken,
  afterLogin,
  afterLogout,
  showModal,
  closeModal,
  get pages() {
    return pages;
  },
  openSettings: () => pages.openSettings(),
};

let pages = null;

/* ─────────────────────────── Запуск ───────────────────────── */

/* ─────────────────────────── Автообновление (UI) ─────────── */

function notifyUpdaterState(st) {
  if (!st || st.status !== 'downloaded' || !st.version) return;
  if (st.version === lastUpdaterToastVersion) return;
  lastUpdaterToastVersion = st.version;
  toast(`Версия ${st.version} загружена. Установите её из настроек.`, {
    type: 'ok',
    title: 'Обновление готово',
    duration: 6500,
  });
}

function initUpdaterUi() {
  try {
    api.updater.onStatus((st) => notifyUpdaterState(st));
    api.updater
      .state()
      .then((st) => notifyUpdaterState(st))
      .catch(() => {});
  } catch {
    /* мост обновлений недоступен — приложение работает как обычно */
  }
}

async function init() {
  loadSettings();
  try {
    window.athead.window.setCloseToTray(state.settings.closeToTray !== false);
    window.athead.window
      .getState?.()
      .then((st) => {
        if (st && st.mini === true) applyMiniMode(true);
      })
      .catch(() => {});
  } catch {
    /* ignore */
  }
  initCoverFocus({
    onNext: () => {
      if (player?.current) player.next(true);
    },
    onPrev: () => {
      if (player?.current) player.prev();
    },
    getVolume: () => (player ? player.volume : 0),
    setVolume: (v) => {
      player?.setVolume(v);
    },
    onOrbChange: () => syncCoverOrbViz(),
  });
  pages = createPages(app);

  player = new Player({
    resolveUrl: (track) => api.trackUrl({ id: track.id, albumId: track.albumId || null }),
    invalidateUrl: (track) => api.invalidateUrl({ id: track.id, albumId: track.albumId || null }),
    onEvent: onPlayerEvent,
    onTime: ({ currentTimeMs, durationMs }) => syncProgressUI(currentTimeMs, durationMs),
    onTrackChanged,
    onNeedMore: (ctx) => extendWave(ctx),
    onExtendError: (err) => onWaveExtendError(err),
    onError: (error, track) => {
      if (isAuthCode(error.code)) return;
      toast(error.message, { type: 'error', title: `Не играет: ${track.title}` });
    },
  });

  sleepTimer = createSleepTimer({
    player,
    onChange: (st) => updateSleepUI(st),
    onFinish: ({ message, state: st }) => {
      updateSleepUI(st);
      toast(message || 'Таймер сна выключил музыку.', { type: 'ok', title: 'Таймер сна' });
    },
  });
  player.onBeforeTrackEnd = () => Boolean(sleepTimer && sleepTimer.onBeforeTrackEnd());
  updateSleepUI();
  initUpdaterUi();

  viz = createRhythmVisualizer({ audio: player.audio, canvas: $('np-viz'), np: $('np') });
  applyOrbSettings();
  lyricsView = createLyricsView({
    root: $('np-lyrics'),
    fetchLyrics: (id) => api.lyrics({ id }),
    getTime: () => {
      const a = player.audio;
      return a && a.getAttribute('src') && Number.isFinite(a.currentTime) ? a.currentTime * 1000 : player.currentTimeMs;
    },
    getDuration: () => player.durationMs || player.current?.durationMs || 0,
    isPlaying: () => Boolean(player.isPlaying && player.audio && !player.audio.paused && !player.audio.ended),
  });

  bindEvents();
  ensureSidebarPlaylistCreateButton();

  // восстанавливаем сохранённую сессию плеера (без автозапуска)
  try {
    const saved = JSON.parse(localStorage.getItem(LS_PLAYER) || 'null');
    if (saved) player.restore(saved);
  } catch {
    /* повреждённое состояние — начинаем с чистого листа */
  }

  let status;
  try {
    status = await api.auth.status();
  } catch (err) {
    status = { connected: false, offline: true, message: err.message };
  }

  if (status.connected) {
    state.connected = true;
    state.lost = false;
    state.account = status.account;
    state.tokenTail = status.tokenTail || '';
    state.hasRefresh = Boolean(status.hasRefresh);
    resetCaches();
    document.body.classList.remove('is-locked');
    updateUserCard();
    const saved = loadSavedRoute();
    state.history = [saved || { name: 'home' }];
    state.hIndex = 0;
    updateNavButtons();
    renderRoute();
    ensureLikes().catch(() => {});
    ensurePlaylists().catch(() => {});
  } else {
    state.connected = false;
    state.history = [];
    state.hIndex = -1;
    document.body.classList.add('is-locked');
    let message = '';
    if (status.expired) {
      message = 'Сохранённый токен больше не действует. Войдите заново или вставьте свежий access token, чтобы продолжить.';
    } else if (status.offline) {
      message = status.message || 'Нет связи с Яндекс Музыкой. Проверьте подключение к интернету и попробуйте снова.';
    }
    // Сообщение после возврата с oauth.yandex.ru (например, пользователь отменил вход).
    const oauthFlash = window.atheadWeb?.oauth?.takeFlash?.();
    if (oauthFlash) message = message ? `${oauthFlash} ${message}` : oauthFlash;
    updateNavButtons();
    pages.renderWelcome({ message, expired: Boolean(status.expired || status.offline) });
  }
}

init().catch((err) => {
  console.error(err);
  try {
    pages.renderWelcome({
      message: 'Не удалось запустить приложение. Перезапустите athead или проверьте подключение к интернету.',
      expired: true,
    });
  } catch {
    /* ignore */
  }
});
