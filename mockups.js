/* athead.web — живые макеты: «Сейчас играет», волны, спектр, текст,
   очередь с перетаскиванием, палитра, горячая клавиша и таймер сна.
   Всё нарисовано кодом: без картинок, без внешних библиотек. */

const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const UI = window.ATHEAD_UI || { toast() {}, copyText: async () => false };

/* ───────────── Мелкие помощники ───────────── */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function fmtTime(sec) {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parseTriplet(value) {
  const m = String(value || '').match(/(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [255, 207, 92];
}

function rgba(rgb, alpha) {
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha})`;
}

function mixRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function hexToRgb(hex) {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((ch) => ch + ch).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [255, 207, 92];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/* Скруглённый прямоугольник (только путь, без заливки). */
function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/* Canvas с учётом DPR и ResizeObserver. */
function makeCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const state = { ctx, w: 0, h: 0, dpr: 1, onResize: null };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (w < 2 || h < 2) return false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    state.w = w;
    state.h = h;
    state.dpr = dpr;
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  resize();
  const onResize = () => {
    if (resize() && typeof state.onResize === 'function') state.onResize();
  };
  if ('ResizeObserver' in window) new ResizeObserver(onResize).observe(canvas);
  else window.addEventListener('resize', onResize);
  return state;
}

/* Цикл отрисовки, который спит, когда элемент вне экрана,
   вкладка скрыта или пользователь просит меньше движения. */
function createAnimator(element, draw, staticTime = 2.4) {
  const state = { visible: false, running: false, raf: 0, last: 0, t: 0 };

  function frame(now) {
    if (!state.running) return;
    if (!state.last) state.last = now;
    const dt = Math.min(0.1, (now - state.last) / 1000);
    state.last = now;
    state.t += dt;
    draw(state.t, dt, false);
    state.raf = window.requestAnimationFrame(frame);
  }

  function sync() {
    const should = state.visible && !document.hidden && !reduceMotion.matches;
    if (should && !state.running) {
      state.running = true;
      state.last = 0;
      state.raf = window.requestAnimationFrame(frame);
    } else if (!should) {
      if (state.running) {
        state.running = false;
        window.cancelAnimationFrame(state.raf);
      }
      if (reduceMotion.matches) draw(staticTime, 0, true);
    }
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          state.visible = entry.isIntersecting;
          sync();
        });
      },
      { threshold: 0.05 }
    );
    observer.observe(element);
  } else {
    state.visible = true;
    sync();
  }

  document.addEventListener('visibilitychange', sync);
  if (reduceMotion.addEventListener) {
    reduceMotion.addEventListener('change', () => {
      state.last = 0;
      sync();
    });
  }
  state.sync = sync;
  state.drawStatic = () => draw(staticTime, 0, true);
  return state;
}

function popElement(el, className = 'is-switching') {
  if (!el || reduceMotion.matches) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  el.addEventListener('animationend', () => el.classList.remove(className), { once: true });
}

/* ══════════════════════════════════════════════════════════════════════
   1. Hero: живой макет окна «Сейчас играет»
   ══════════════════════════════════════════════════════════════════════ */
const DEMO_TRACKS = [
  {
    title: 'Тихий свет',
    artist: 'Северный контур',
    art: 'ember',
    palette: 'ember',
    dur: 222,
    start: 42,
    accent: [255, 207, 92],
    alt: [138, 124, 255],
  },
  {
    title: 'Неон в дожде',
    artist: 'Кассета',
    art: 'rain',
    palette: 'rain',
    dur: 197,
    start: 18,
    accent: [90, 215, 255],
    alt: [91, 124, 255],
  },
  {
    title: 'После полуночи',
    artist: 'Медленный старт',
    art: 'rose',
    palette: 'rose',
    dur: 245,
    start: 64,
    accent: [255, 138, 122],
    alt: [255, 184, 107],
  },
  {
    title: 'Стеклянный берег',
    artist: 'Полярный',
    art: 'mint',
    palette: 'mint',
    dur: 208,
    start: 27,
    accent: [124, 242, 212],
    alt: [90, 215, 255],
  },
];

function initHero() {
  const stage = $('[data-hero-stage]');
  const win = $('[data-app-window]', stage || document);
  if (!stage || !win) return;

  const cards = {
    cover: $('[data-demo-cover]', stage),
    coverMini: $('[data-demo-cover-mini]', stage),
    title: $('[data-demo-title]', stage),
    artist: $('[data-demo-artist]', stage),
    titleMini: $('[data-demo-title-mini]', stage),
    artistMini: $('[data-demo-artist-mini]', stage),
    cur: $('[data-demo-cur]', stage),
    dur: $('[data-demo-dur]', stage),
    bar: $('[data-demo-bar]', stage),
    barMini: $('[data-demo-bar-mini]', stage),
    progress: $('.aw-progress', stage),
    queue: $('[data-demo-queue]', stage),
    toggle: $('[data-demo-toggle]', stage),
    prev: $('[data-demo-prev]', stage),
    next: $('[data-demo-next]', stage),
  };

  const state = {
    index: 0,
    time: DEMO_TRACKS[0].start,
    playing: true,
    amp: 0.25,
    shownSec: -1,
    shownPct: -1,
  };

  let vizAccent = DEMO_TRACKS[0].accent.slice();
  let vizAlt = DEMO_TRACKS[0].alt.slice();
  let heroAnimator = null;

  const vizEl = $('[data-viz="hero"]', stage);
  const canvas = vizEl ? makeCanvas(vizEl) : null;

  function setArt(el, art, animate) {
    if (!el) return;
    if (el.getAttribute('data-art') === art) return;
    el.setAttribute('data-art', art);
    if (animate) popElement(el);
  }

  function buildQueue(animate) {
    const queue = cards.queue;
    if (!queue) return;
    queue.replaceChildren();
    const count = DEMO_TRACKS.length;
    const upcoming = [0, 1, 2].map((step) => DEMO_TRACKS[(state.index + step) % count]);
    upcoming.forEach((track, i) => {
      const li = document.createElement('li');
      li.className = `aw-q-item${i === 0 ? ' is-current' : ''}`;
      const art = document.createElement('span');
      art.className = 'aw-q-art';
      art.setAttribute('data-art', track.art);
      const text = document.createElement('span');
      text.className = 'aw-q-text';
      const strong = document.createElement('strong');
      strong.textContent = track.title;
      const small = document.createElement('small');
      small.textContent = track.artist;
      text.append(strong, small);
      li.append(art, text);
      queue.append(li);
      if (animate && !reduceMotion.matches && typeof li.animate === 'function') {
        li.animate(
          [
            { opacity: 0, transform: 'translateX(-10px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 360, delay: i * 55, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)', fill: 'backwards' }
        );
      }
    });
  }

  function updateProgress(force) {
    const track = DEMO_TRACKS[state.index];
    const ratio = clamp(state.time / track.dur, 0, 1);
    const pct = Math.round(ratio * 1000) / 10;
    if (force || pct !== state.shownPct) {
      state.shownPct = pct;
      if (cards.bar) cards.bar.style.width = `${pct}%`;
      if (cards.barMini) cards.barMini.style.width = `${pct}%`;
    }
    const sec = Math.floor(state.time);
    if (force || sec !== state.shownSec) {
      state.shownSec = sec;
      if (cards.cur) cards.cur.textContent = fmtTime(sec);
    }
  }

  function renderTrack(animate) {
    const track = DEMO_TRACKS[state.index];
    stage.setAttribute('data-palette', track.palette);
    setArt(cards.cover, track.art, animate);
    setArt(cards.coverMini, track.art, false);
    if (cards.title) cards.title.textContent = track.title;
    if (cards.artist) cards.artist.textContent = track.artist;
    if (cards.titleMini) cards.titleMini.textContent = track.title;
    if (cards.artistMini) cards.artistMini.textContent = track.artist;
    if (cards.dur) cards.dur.textContent = fmtTime(track.dur);
    state.shownSec = -1;
    state.shownPct = -1;
    updateProgress(true);
    buildQueue(animate);
    // При reduced-motion цикл не крутится — перерисовываем статичный кадр под новый трек.
    if (heroAnimator && !heroAnimator.running) heroAnimator.drawStatic();
  }

  function setPlaying(next) {
    state.playing = next;
    win.classList.toggle('is-paused', !next);
    if (cards.toggle) cards.toggle.setAttribute('aria-label', next ? 'Пауза' : 'Воспроизвести');
  }

  function goTo(delta) {
    const count = DEMO_TRACKS.length;
    state.index = (state.index + delta + count) % count;
    state.time = 0;
    renderTrack(true);
  }

  if (cards.prev) cards.prev.addEventListener('click', () => goTo(-1));
  if (cards.next) cards.next.addEventListener('click', () => goTo(1));
  if (cards.toggle) cards.toggle.addEventListener('click', () => setPlaying(!state.playing));

  if (cards.progress) {
    cards.progress.style.cursor = 'pointer';
    cards.progress.addEventListener('click', (event) => {
      const rect = cards.progress.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      state.time = ratio * DEMO_TRACKS[state.index].dur;
      state.shownPct = -1;
      state.shownSec = -1;
      updateProgress(true);
      // при переходе на новую позицию полоса плавно «догоняет» цель
      if (cards.bar && !reduceMotion.matches) {
        cards.bar.classList.add('is-jump');
        window.setTimeout(() => cards.bar.classList.remove('is-jump'), 400);
      }
    });
  }

  renderTrack(false);
  setPlaying(true);

  function drawHero(t, dt, staticMode) {
    if (!canvas || !canvas.w) return;
    const track = DEMO_TRACKS[state.index];
    const { ctx, w, h } = canvas;

    if (!staticMode && state.playing) {
      state.time += dt;
      if (state.time >= track.dur) {
        state.time = 0;
        goTo(1);
      }
      updateProgress(false);
    }

    const k = staticMode ? 1 : Math.min(1, dt * 3.4);
    vizAccent = mixRgb(vizAccent, track.accent, k);
    vizAlt = mixRgb(vizAlt, track.alt, k);
    const ampTarget = state.playing || staticMode ? 1 : 0.22;
    state.amp = staticMode ? 1 : lerp(state.amp, ampTarget, Math.min(1, dt * 4.5));
    const amp = state.amp;
    const tSec = staticMode ? 3.2 : t;
    const beat = Math.pow(0.5 + 0.5 * Math.sin(tSec * 3.3), 3);
    const unit = Math.min(w, h) / 360;

    ctx.clearRect(0, 0, w, h);

    // Спектр у нижнего края — едва заметные полосы
    const bars = 54;
    const bw = w / bars;
    const maxBar = h * 0.2;
    for (let i = 0; i < bars; i++) {
      const u = i / (bars - 1);
      const shape = Math.pow(Math.sin(u * Math.PI), 0.75);
      const wave = 0.5 + 0.5 * Math.sin(tSec * (1.9 + (i % 6) * 0.33) + i * 0.77);
      const swell = 0.55 + 0.45 * Math.sin(tSec * 1.35 + i * 0.19);
      const val = clamp(0.3 + 0.7 * wave, 0, 1) * (0.42 + 0.58 * swell) * shape;
      const bh = Math.max(2, val * amp * maxBar);
      const x = i * bw + bw * 0.5;
      const col = mixRgb(vizAccent, vizAlt, u);
      ctx.fillStyle = rgba(col, 0.1 + 0.2 * (bh / maxBar));
      roundRectPath(ctx, x - bw * 0.24, h - bh, bw * 0.48, bh, Math.min(bw * 0.24, 3));
      ctx.fill();
    }

    // Три плавные волны за содержимым окна
    for (let layer = 0; layer < 3; layer++) {
      const col = layer === 1 ? vizAlt : vizAccent;
      const baseY = h * (0.58 + layer * 0.07);
      const A = (17 + layer * 9) * amp * unit * (0.72 + 0.28 * beat);
      const f = 0.0075 + layer * 0.0026;
      ctx.beginPath();
      for (let x = -12; x <= w + 12; x += 8) {
        const y =
          baseY +
          Math.sin(x * f + tSec * (1.05 + layer * 0.32) + layer * 1.7) * A +
          Math.sin(x * f * 2.35 - tSec * 0.85 + layer) * A * 0.36;
        if (x === -12) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgba(col, layer === 0 ? 0.34 : 0.24);
      ctx.lineWidth = layer === 0 ? 1.7 : 1.2;
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (layer === 0) {
        ctx.lineTo(w + 12, h);
        ctx.lineTo(-12, h);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, baseY - A, 0, h);
        g.addColorStop(0, rgba(col, 0.15));
        g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g;
        ctx.fill();
      }
    }

    // Дыхание на бит
    ctx.fillStyle = rgba(vizAccent, 0.035 + 0.06 * beat * amp);
    ctx.fillRect(0, 0, w, h);
  }

  if (canvas) {
    const animator = createAnimator(vizEl, drawHero, 3.2);
    heroAnimator = animator;
    canvas.onResize = () => {
      if (!animator.running) animator.drawStatic();
    };
    window.addEventListener('athead:hotkey', () => {
      win.classList.remove('is-hotkey');
      void win.offsetWidth;
      win.classList.add('is-hotkey');
      window.setTimeout(() => win.classList.remove('is-hotkey'), 1100);
    });
  }
}

/* ══════════════════════════════════════════════════════════════════════
   2. Волны и пульс вокруг обложки
   ══════════════════════════════════════════════════════════════════════ */
function initOrb() {
  const card = $('.card-waves');
  if (!card) return;
  const stage = $('.orb-stage', card);
  const canvasEl = $('[data-canvas="orb"]', card);
  const art = $('[data-orb-art]', card);
  const pulseInput = $('[data-orb-pulse]', card);
  const ampInput = $('[data-orb-amp]', card);
  const pulseOut = $('[data-orb-pulse-out]', card);
  const ampOut = $('[data-orb-amp-out]', card);
  if (!stage || !canvasEl || !pulseInput || !ampInput) return;

  const accent = parseTriplet(getComputedStyle(card).getPropertyValue('--accent-rgb'));
  const alt = parseTriplet(getComputedStyle(card).getPropertyValue('--alt-rgb') || '138 124 255');
  const canvas = makeCanvas(canvasEl);

  let pulse = Number(pulseInput.value) / 100;
  let ampK = Number(ampInput.value);

  function syncRange(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    input.style.setProperty('--pct', `${((val - min) / (max - min)) * 100}%`);
  }

  // Плавная «органическая» волна: крупные лепестки + мягкие гармоники
  function spectrumSample(i, n, t, layer) {
    const a = ((i % n) / n) * Math.PI * 2;
    const low = 0.5 + 0.5 * Math.sin(a * 3 + t * 1.05 + layer * 1.7);
    const mid = 0.5 + 0.5 * Math.sin(a * 5 - t * 0.8 + 1.3 + layer * 0.6);
    const hi = 0.5 + 0.5 * Math.sin(a * 9 + t * 2.1 - layer * 0.9);
    const env = 0.55 + 0.45 * Math.sin(a * 2 - t * 0.6 + layer * 0.9);
    return clamp((0.44 * low + 0.33 * mid + 0.23 * hi) * (0.55 + 0.45 * env), 0.05, 0.96);
  }

  function draw(t, dt, staticMode) {
    if (!canvas.w) return;
    const { ctx, w, h } = canvas;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2 - 8;
    const baseR = Math.min(64, Math.min(w, h) * 0.27);
    const ampFactor = 0.35 + 0.65 * (ampK / 1.8) * 1.6;
    const tSec = staticMode ? 2.6 : t;
    const beat = Math.pow(0.5 + 0.5 * Math.sin(tSec * 3.2), 4);
    const bass = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(tSec * 1.6 + 0.7), 2);

    // Мягкое гало, дышащее на бит
    const glowR = baseR + 52 + beat * 12 * pulse;
    const glow = ctx.createRadialGradient(cx, cy, baseR * 0.55, cx, cy, glowR);
    glow.addColorStop(0, rgba(accent, 0.22 + 0.16 * beat * pulse));
    glow.addColorStop(0.58, rgba(alt, 0.1 + 0.08 * beat));
    glow.addColorStop(1, rgba(alt, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Два кольца-спектра вокруг обложки
    const N = 120;
    for (let layer = 0; layer < 2; layer++) {
      const R = baseR + 9 + layer * 12 + beat * 3 * pulse;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2 - Math.PI / 2;
        const sample = spectrumSample(i, N, tSec, layer);
        const len = (layer === 0 ? 23 : 14) * ampFactor * sample * (0.5 + 0.5 * bass);
        const r = R + len;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (layer === 0) {
        ctx.strokeStyle = rgba(accent, 0.92);
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.shadowColor = rgba(accent, 0.6);
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        ctx.strokeStyle = rgba(alt, 0.55);
        ctx.lineWidth = 1.4;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }

    // Тонкая направляющая окружность
    ctx.beginPath();
    ctx.arc(cx, cy, baseR + 2, 0, Math.PI * 2);
    ctx.strokeStyle = rgba([255, 255, 255], 0.11);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Пульс самой обложки
    if (art) art.style.transform = `scale(${(1 + (0.03 + pulse * 0.08) * beat).toFixed(4)})`;
  }

  function syncOutputs() {
    syncRange(pulseInput);
    syncRange(ampInput);
    if (pulseOut) pulseOut.textContent = `${Math.round(pulse * 100)}%`;
    if (ampOut) ampOut.textContent = ampK.toFixed(1);
  }

  const animator = createAnimator(stage, draw, 2.6);
  canvas.onResize = () => {
    if (!animator.running) animator.drawStatic();
  };

  pulseInput.addEventListener('input', () => {
    pulse = Number(pulseInput.value) / 100;
    syncOutputs();
    if (!animator.running) animator.drawStatic();
  });
  ampInput.addEventListener('input', () => {
    ampK = Number(ampInput.value);
    syncOutputs();
    if (!animator.running) animator.drawStatic();
  });
  syncOutputs();
}

/* ══════════════════════════════════════════════════════════════════════
   3. Спектр в реальном времени
   ══════════════════════════════════════════════════════════════════════ */
function initSpectrum() {
  const canvasEl = $('[data-canvas="spectrum"]');
  if (!canvasEl) return;
  const card = canvasEl.closest('.card') || document.documentElement;
  const accent = parseTriplet(getComputedStyle(card).getPropertyValue('--accent-rgb'));
  const alt = parseTriplet(getComputedStyle(card).getPropertyValue('--alt-rgb') || '91 124 255');
  const canvas = makeCanvas(canvasEl);

  function draw(t, dt, staticMode) {
    if (!canvas.w) return;
    const { ctx, w, h } = canvas;
    ctx.clearRect(0, 0, w, h);
    const tSec = staticMode ? 3.4 : t;

    const n = clamp(Math.round(w / 11), 22, 48);
    const gap = Math.max(2, w * 0.0055);
    const bw = (w - gap * (n + 1)) / n;
    const padTop = 58;
    const padBottom = 18;
    const usable = h - padTop - padBottom;
    const swell = 0.72 + 0.28 * Math.sin(tSec * 0.52);
    const beat = Math.pow(0.5 + 0.5 * Math.sin(tSec * 3.1), 4);

    // Мягкая подложка под столбиками
    const floor = ctx.createLinearGradient(0, h - padBottom - usable * 0.5, 0, h);
    floor.addColorStop(0, rgba(accent, 0));
    floor.addColorStop(1, rgba(accent, 0.08 + 0.05 * beat));
    ctx.fillStyle = floor;
    ctx.fillRect(0, padTop, w, usable + padBottom);

    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      // Низкие частоты — слева и выше, высокие — справа и тише
      const shape = 0.4 + 0.6 * Math.pow(1 - u, 0.55) * (0.74 + 0.26 * Math.sin(u * Math.PI * 2.2 + 0.4));
      const wob = 0.5 + 0.5 * Math.sin(tSec * (2.1 + u * 3.3) + i * 0.83);
      const wob2 = 0.5 + 0.5 * Math.sin(tSec * (5.0 - u * 1.7) + i * 1.71 + 1);
      const val = clamp(shape * (0.32 + 0.44 * wob + 0.24 * wob2) * swell, 0.04, 1);
      const bh = Math.max(3, val * usable);
      const x = gap + i * (bw + gap);
      const y = h - padBottom - bh;
      const col = mixRgb(accent, alt, u);

      const grad = ctx.createLinearGradient(0, y, 0, h - padBottom);
      grad.addColorStop(0, rgba(col, 0.96));
      grad.addColorStop(0.5, rgba(col, 0.55));
      grad.addColorStop(1, rgba(col, 0.14));
      ctx.fillStyle = grad;
      roundRectPath(ctx, x, y, bw, bh, Math.min(bw / 2, 4));
      ctx.fill();

      // Блик на вершине столбика
      ctx.fillStyle = rgba([255, 255, 255], 0.72);
      ctx.beginPath();
      ctx.arc(x + bw / 2, y + 2.4, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Светящаяся линия-основание
    const base = ctx.createLinearGradient(0, 0, w, 0);
    base.addColorStop(0, rgba(accent, 0));
    base.addColorStop(0.5, rgba(accent, 0.6));
    base.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = base;
    ctx.fillRect(gap, h - padBottom + 1.5, w - gap * 2, 1);
  }

  const animator = createAnimator(canvasEl, draw, 3.4);
  canvas.onResize = () => {
    if (!animator.running) animator.drawStatic();
  };
}

/* ══════════════════════════════════════════════════════════════════════
   4. Текст в такт (LRC-подсветка строк)
   ══════════════════════════════════════════════════════════════════════ */
function initLyrics() {
  const stage = $('[data-lyrics]');
  if (!stage) return;
  const lines = $$('.lyrics-line', stage);
  if (!lines.length) return;
  const foot = stage.parentElement ? $('.lyrics-foot', stage.parentElement) : null;
  const timeEl = foot ? $('.lyrics-time', foot) : $('.lyrics-time');

  const stamps = ['0:12', '0:19', '0:26', '0:33', '0:40', '0:47', '0:54', '1:01'];
  let index = Math.min(3, lines.length - 1);
  let timer = 0;
  let visible = false;

  function focusLine(nextIndex, mode) {
    index = ((nextIndex % lines.length) + lines.length) % lines.length;
    lines.forEach((line, i) => {
      line.classList.toggle('is-active', i === index);
      line.classList.toggle('is-past', i < index);
    });
    if (timeEl) timeEl.textContent = stamps[index] || `0:${String(12 + index * 7).padStart(2, '0')}`;
    if (!mode) return;
    const target = Math.max(0, lines[index].offsetTop - (stage.clientHeight - lines[index].offsetHeight) / 2);
    try {
      stage.scrollTo({ top: target, behavior: mode === 'smooth' && !reduceMotion.matches ? 'smooth' : 'instant' });
    } catch (e) {
      stage.scrollTop = target;
    }
  }

  function stop() {
    window.clearInterval(timer);
    timer = 0;
  }

  function start() {
    stop();
    if (!visible || document.hidden || reduceMotion.matches) return;
    timer = window.setInterval(() => focusLine(index + 1, 'smooth'), 2900);
  }

  focusLine(index, 'instant');
  // После загрузки шрифтов и на ресайзе центрируем строку заново
  window.addEventListener('load', () => focusLine(index, 'instant'));
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => focusLine(index, 'instant'), 120);
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visible = entry.isIntersecting;
          if (visible) focusLine(index, 'instant');
          start();
        });
      },
      { threshold: 0.15 }
    ).observe(stage);
  } else {
    visible = true;
    start();
  }
  document.addEventListener('visibilitychange', start);
  if (reduceMotion.addEventListener) {
    reduceMotion.addEventListener('change', () => {
      start();
      if (reduceMotion.matches) focusLine(index, 'instant');
    });
  }
}

/* ══════════════════════════════════════════════════════════════════════
   4b. Фокус на обложке: мягкая смена настроений
   ══════════════════════════════════════════════════════════════════════ */
function initFocus() {
  const card = $('.card-focus');
  if (!card) return;
  const cover = $('.focus-cover', card);
  const core = $('.focus-core', card);
  if (!cover) return;
  const arts = ['ember', 'rain', 'rose', 'mint'];
  let index = Math.max(0, arts.indexOf(cover.getAttribute('data-art')));
  let timer = 0;
  let visible = false;

  function show(next, animate) {
    index = ((next % arts.length) + arts.length) % arts.length;
    const art = arts[index];
    if (cover.getAttribute('data-art') === art) return;
    cover.setAttribute('data-art', art);
    if (animate) popElement(cover);
  }

  function stop() {
    window.clearInterval(timer);
    timer = 0;
  }

  function start() {
    stop();
    if (!visible || document.hidden || reduceMotion.matches) return;
    timer = window.setInterval(() => show(index + 1, true), 3600);
  }

  if (core) {
    core.style.cursor = 'pointer';
    core.addEventListener('click', () => {
      show(index + 1, true);
      if (timer) start();
    });
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visible = entry.isIntersecting;
          start();
        });
      },
      { threshold: 0.3 }
    ).observe(card);
  } else {
    visible = true;
    start();
  }
  document.addEventListener('visibilitychange', start);
  if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', start);
}

/* ══════════════════════════════════════════════════════════════════════
   5. Моя волна: ленты и «seed»-переключатели
   ══════════════════════════════════════════════════════════════════════ */
function initWave() {
  const stage = $('.wave-stage');
  if (!stage) return;
  const canvasEl = $('[data-canvas="wave"]', stage);
  const chips = $$('[data-seed]', stage);
  const codeEl = $('[data-seed-code]', stage);
  if (!canvasEl) return;

  const card = stage.closest('.card') || document.documentElement;
  const accent = parseTriplet(getComputedStyle(card).getPropertyValue('--accent-rgb'));
  const alt = parseTriplet(getComputedStyle(card).getPropertyValue('--alt-rgb') || '90 215 255');
  const canvas = makeCanvas(canvasEl);

  const seeds = [
    { code: 'user:onyourwave', amp: 1, freq: 1, speed: 1 },
    { code: 'track:1048231', amp: 1.3, freq: 1.42, speed: 1.32 },
    { code: 'artist:41201', amp: 0.82, freq: 0.72, speed: 0.78 },
  ];
  let seedIndex = 0;
  const cur = { amp: seeds[0].amp, freq: seeds[0].freq, speed: seeds[0].speed };

  function ribbonY(u, x, baseY, amp, freq, speed, t, layer, h) {
    const A = (11 + layer * 5) * amp * (h / 226);
    return (
      baseY +
      Math.sin(u * 6.4 * freq + t * speed * (0.9 + layer * 0.22) + layer * 1.6) * A +
      Math.sin(u * 13.8 * freq - t * speed * 0.72 + layer * 0.9) * A * 0.34
    );
  }

  function draw(t, dt, staticMode) {
    if (!canvas.w) return;
    const { ctx, w, h } = canvas;
    ctx.clearRect(0, 0, w, h);

    const conf = seeds[seedIndex];
    const k = staticMode ? 1 : Math.min(1, dt * 2.6);
    cur.amp = lerp(cur.amp, conf.amp, k);
    cur.freq = lerp(cur.freq, conf.freq, k);
    cur.speed = lerp(cur.speed, conf.speed, k);
    const tSec = staticMode ? 2.2 : t;

    // Мягкое свечение сверху
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.22, 4, w * 0.5, h * 0.22, w * 0.55);
    glow.addColorStop(0, rgba(accent, 0.16));
    glow.addColorStop(0.6, rgba(alt, 0.07));
    glow.addColorStop(1, rgba(alt, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    for (let layer = 0; layer < 4; layer++) {
      const baseY = h * (0.2 + layer * 0.085);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, rgba(accent, 0.62 - layer * 0.11));
      grad.addColorStop(1, rgba(alt, 0.5 - layer * 0.09));
      ctx.beginPath();
      for (let x = -10; x <= w + 10; x += 7) {
        const u = x / w;
        const y = ribbonY(u, x, baseY, cur.amp, cur.freq, cur.speed, tSec, layer, h);
        if (x === -10) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = layer === 0 ? 2 : 1.25;
      ctx.lineJoin = 'round';
      ctx.stroke();

      if (layer === 0) {
        ctx.lineTo(w + 10, h);
        ctx.lineTo(-10, h);
        ctx.closePath();
        const fill = ctx.createLinearGradient(0, h * 0.16, 0, h * 0.72);
        fill.addColorStop(0, rgba(accent, 0.16));
        fill.addColorStop(1, rgba(alt, 0));
        ctx.fillStyle = fill;
        ctx.fill();
      }
    }

    // Бегущие по первой ленте светящиеся точки
    for (let i = 0; i < 8; i++) {
      const u = ((tSec * 0.045 * cur.speed + i / 8) % 1 + 1) % 1;
      const x = -10 + u * (w + 20);
      const y = ribbonY(u, x, h * 0.2, cur.amp, cur.freq, cur.speed, tSec, 0, h);
      const alpha = 0.7 * Math.sin(u * Math.PI);
      ctx.fillStyle = rgba([255, 255, 255], alpha);
      ctx.beginPath();
      ctx.arc(x, y, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(accent, alpha * 0.35);
      ctx.beginPath();
      ctx.arc(x, y, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const animator = createAnimator(canvasEl, draw, 2.2);
  canvas.onResize = () => {
    if (!animator.running) animator.drawStatic();
  };

  chips.forEach((chip, i) => {
    chip.addEventListener('click', () => {
      seedIndex = clamp(i, 0, seeds.length - 1);
      chips.forEach((other, k) => {
        const on = k === seedIndex;
        other.classList.toggle('is-active', on);
        other.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (codeEl) codeEl.textContent = seeds[seedIndex].code;
      if (!animator.running) animator.drawStatic();
    });
  });
}

/* ══════════════════════════════════════════════════════════════════════
   6. Очередь: перетаскивание за ручку и стрелки клавиатуры
   ══════════════════════════════════════════════════════════════════════ */
function initQueue() {
  const queue = $('[data-queue]');
  if (!queue) return;
  const movable = () => $$('[data-q-row]', queue);
  const titleOf = (row) => {
    const strong = row ? row.querySelector('strong') : null;
    return strong ? strong.textContent : '';
  };

  /* FLIP-анимация: запоминаем позиции, меняем DOM, плавно возвращаем на место. */
  function flip(mutate) {
    const before = new Map(movable().map((el) => [el, el.getBoundingClientRect().top]));
    mutate();
    if (reduceMotion.matches) return;
    movable().forEach((el) => {
      const prev = before.get(el);
      if (prev == null) return;
      const dy = prev - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 1 || typeof el.animate !== 'function') return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
        duration: 250,
        easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
      });
    });
  }

  function announce(row) {
    const index = movable().indexOf(row);
    if (index < 0) return;
    UI.toast(`«${titleOf(row)}» — теперь ${index + 1}-й в очереди`);
  }

  let drag = null;

  queue.addEventListener('pointerdown', (event) => {
    const grip = event.target && event.target.closest ? event.target.closest('[data-q-grip]') : null;
    if (!grip || !queue.contains(grip)) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const row = grip.closest('[data-q-row]');
    if (!row) return;
    const items = movable();
    if (items.length < 2) return;

    event.preventDefault();
    const rects = items.map((el) => el.getBoundingClientRect());
    const rowRect = row.getBoundingClientRect();
    const minTop = Math.min(...rects.map((r) => r.top));
    const maxBottom = Math.max(...rects.map((r) => r.bottom));

    drag = {
      pointerId: event.pointerId,
      row,
      grip,
      startY: event.clientY,
      lastY: event.clientY,
      dy: 0,
      moved: false,
      minDy: minTop - rowRect.top,
      maxDy: maxBottom - rowRect.bottom,
    };
    row.classList.add('is-dragging');
    try {
      grip.setPointerCapture(event.pointerId);
    } catch (e) {
      /* без захвата указателя тоже работает, пока курсор над очередью */
    }
  });

  queue.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    drag.lastY = event.clientY;
    drag.dy = clamp(event.clientY - drag.startY, drag.minDy, drag.maxDy);
    if (Math.abs(drag.dy) > 4) drag.moved = true;
    drag.row.style.transform = `translateY(${drag.dy.toFixed(1)}px)`;
  });

  function endDrag(event, cancelled) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    drag = null;

    current.row.style.transform = '';
    current.row.classList.remove('is-dragging');
    try {
      if (current.grip.hasPointerCapture(current.pointerId)) current.grip.releasePointerCapture(current.pointerId);
    } catch (e) {
      /* уже отпущен */
    }

    if (cancelled || !current.moved) return;

    // Остальные строки не двигались — считаем, между какими из них отпустили курсор.
    const pointerY = event.type === 'pointercancel' ? current.lastY : event.clientY;
    const others = movable().filter((el) => el !== current.row);
    const centers = others.map((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    let insertAt = 0;
    centers.forEach((center) => {
      if (pointerY > center) insertAt += 1;
    });

    const currentOrder = movable();
    const nextOrder = others.slice();
    nextOrder.splice(insertAt, 0, current.row);
    if (nextOrder.every((el, i) => el === currentOrder[i])) return;

    flip(() => {
      const before = nextOrder[insertAt + 1] || null;
      queue.insertBefore(current.row, before);
    });
    announce(current.row);
  }

  queue.addEventListener('pointerup', (event) => endDrag(event, false));
  queue.addEventListener('pointercancel', (event) => endDrag(event, true));

  queue.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const grip = event.target && event.target.closest ? event.target.closest('[data-q-grip]') : null;
    if (!grip || !queue.contains(grip)) return;
    const row = grip.closest('[data-q-row]');
    if (!row) return;

    const items = movable();
    const index = items.indexOf(row);
    const other = event.key === 'ArrowUp' ? items[index - 1] : items[index + 1];
    if (!other) return;

    event.preventDefault();
    flip(() => {
      if (event.key === 'ArrowUp') queue.insertBefore(row, other);
      else queue.insertBefore(other, row);
    });
    if (!reduceMotion.matches) {
      row.classList.remove('is-key-move');
      void row.offsetWidth;
      row.classList.add('is-key-move');
      row.addEventListener('animationend', () => row.classList.remove('is-key-move'), { once: true });
    }
    grip.focus({ preventScroll: true });
    announce(row);
  });
}

/* ══════════════════════════════════════════════════════════════════════
   7. Палитра из обложки: перебор и копирование цветов
   ══════════════════════════════════════════════════════════════════════ */
function initPalette() {
  const card = $('.card-palette');
  if (!card) return;
  const stage = $('.palette-stage', card);
  const art = $('[data-palette-art]', card);
  if (!stage || !art) return;

  const palettes = [
    { title: 'Тихий свет', art: 'ember', accent: [255, 207, 92], alt: [138, 124, 255], hexA: '#FFCF5C', hexB: '#8A7CFF' },
    { title: 'Неон в дожде', art: 'rain', accent: [90, 215, 255], alt: [91, 124, 255], hexA: '#5AD7FF', hexB: '#5B7CFF' },
    { title: 'После полуночи', art: 'rose', accent: [255, 138, 122], alt: [255, 184, 107], hexA: '#FF8A7A', hexB: '#FFB86B' },
    { title: 'Стеклянный берег', art: 'mint', accent: [124, 242, 212], alt: [90, 215, 255], hexA: '#7CF2D4', hexB: '#5AD7FF' },
  ];

  let index = 0;
  let timer = 0;
  let visible = false;
  let pausedUntil = 0;
  const labelTimers = new Map();

  const swatches = {
    accent: { button: $('[data-swatch="accent"]', card), label: $('[data-swatch-hex="accent"]', card) },
    alt: { button: $('[data-swatch="alt"]', card), label: $('[data-swatch-hex="alt"]', card) },
  };

  function palette() {
    return palettes[index];
  }

  function restoreLabel(kind) {
    const item = swatches[kind];
    if (!item || !item.label) return;
    item.label.textContent = kind === 'accent' ? palette().hexA : palette().hexB;
    if (item.button) item.button.classList.remove('is-copied');
  }

  function applyPalette(nextIndex, animate) {
    index = ((nextIndex % palettes.length) + palettes.length) % palettes.length;
    const p = palette();
    card.style.setProperty('--accent-rgb', p.accent.join(' '));
    card.style.setProperty('--alt-rgb', p.alt.join(' '));
    card.style.setProperty('--accent-strong', `color-mix(in srgb, rgb(${p.accent.join(' ')}) var(--accent-keep), var(--accent-deepen))`);
    if (art.getAttribute('data-art') !== p.art) {
      art.setAttribute('data-art', p.art);
      if (animate) popElement(art);
    }
    ['accent', 'alt'].forEach((kind) => {
      const item = swatches[kind];
      if (!item) return;
      window.clearTimeout(labelTimers.get(kind));
      if (item.label) item.label.textContent = kind === 'accent' ? p.hexA : p.hexB;
      if (item.button) {
        item.button.classList.remove('is-copied');
        item.button.setAttribute('aria-label', `Скопировать цвет ${kind === 'accent' ? p.hexA : p.hexB}`);
      }
    });
  }

  function stop() {
    window.clearInterval(timer);
    timer = 0;
  }

  function start() {
    stop();
    if (!visible || document.hidden || reduceMotion.matches) return;
    timer = window.setInterval(() => {
      if (Date.now() < pausedUntil) return;
      applyPalette(index + 1, true);
    }, 3400);
  }

  Object.keys(swatches).forEach((kind) => {
    const item = swatches[kind];
    if (!item || !item.button) return;
    item.button.addEventListener('click', async (event) => {
      event.stopPropagation();
      const keep = index;
      const hex = kind === 'accent' ? palette().hexA : palette().hexB;
      const ok = await UI.copyText(hex);
      if (!ok) {
        UI.toast('Не удалось скопировать цвет');
        return;
      }
      pausedUntil = Date.now() + 8000;
      if (item.button) item.button.classList.add('is-copied');
      if (item.label) item.label.textContent = 'Скопировано';
      UI.toast(`Цвет ${hex} скопирован`);
      window.clearTimeout(labelTimers.get(kind));
      labelTimers.set(
        kind,
        window.setTimeout(() => {
          if (index === keep) restoreLabel(kind);
          else restoreLabel(kind);
        }, 1500)
      );
    });
  });

  // Клик по самой сцене (не по кнопкам) переключает палитру вручную
  stage.addEventListener('click', (event) => {
    if (event.target && event.target.closest && event.target.closest('button')) return;
    applyPalette(index + 1, true);
    pausedUntil = Date.now() + 8000;
  });
  stage.style.cursor = 'pointer';

  applyPalette(0, false);

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visible = entry.isIntersecting;
          start();
        });
      },
      { threshold: 0.25 }
    ).observe(stage);
  } else {
    visible = true;
    start();
  }
  document.addEventListener('visibilitychange', start);
  if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', start);
}

/* ══════════════════════════════════════════════════════════════════════
   8. Мини-плеер и горячая клавиша Ctrl+Alt+A
   ══════════════════════════════════════════════════════════════════════ */
function initMini() {
  const card = $('.card-mini');
  if (!card) return;
  const caps = $$('.keycaps kbd', card);
  if (!caps.length) return;

  let visible = false;
  let cycleTimer = 0;
  let phaseTimers = [];
  let userTimer = 0;

  function clearPressed() {
    caps.forEach((cap) => cap.classList.remove('is-pressed'));
  }

  function cycle() {
    phaseTimers.forEach((id) => window.clearTimeout(id));
    phaseTimers = [];
    if (!visible || document.hidden || reduceMotion.matches) return;
    clearPressed();
    caps.forEach((cap, i) => {
      phaseTimers.push(window.setTimeout(() => cap.classList.add('is-pressed'), i * 170));
    });
    const releaseAt = (caps.length - 1) * 170 + 560;
    phaseTimers.push(window.setTimeout(clearPressed, releaseAt));
    cycleTimer = window.setTimeout(cycle, releaseAt + 1500);
  }

  function stop() {
    window.clearTimeout(cycleTimer);
    cycleTimer = 0;
    phaseTimers.forEach((id) => window.clearTimeout(id));
    phaseTimers = [];
    clearPressed();
  }

  function start() {
    stop();
    if (!visible || document.hidden || reduceMotion.matches) return;
    cycle();
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visible = entry.isIntersecting;
          if (visible) start();
          else stop();
        });
      },
      { threshold: 0.3 }
    ).observe(card);
  } else {
    visible = true;
    start();
  }
  document.addEventListener('visibilitychange', start);
  if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', start);

  // Настоящее нажатие Ctrl+Alt+A на странице: подсвечиваем клавиши и окно плеера
  document.addEventListener('keydown', (event) => {
    if (event.repeat || !event.ctrlKey || !event.altKey || event.code !== 'KeyA') return;
    const target = event.target;
    const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || (target && target.isContentEditable)) return;
    event.preventDefault();

    window.clearTimeout(userTimer);
    caps.forEach((cap, i) => {
      window.setTimeout(() => {
        cap.classList.add('is-pressed');
        window.setTimeout(() => cap.classList.remove('is-pressed'), 480);
      }, i * 90);
    });
    window.dispatchEvent(new CustomEvent('athead:hotkey'));
    UI.toast('Ctrl+Alt+A — athead всегда под рукой');
  });
}

/* ══════════════════════════════════════════════════════════════════════
   9. Таймер сна
   ══════════════════════════════════════════════════════════════════════ */
function initSleep() {
  const rootEl = $('[data-sleep]');
  if (!rootEl) return;
  const options = $$('[data-sleep-min]', rootEl);
  const stopButton = $('[data-sleep-stop]', rootEl);
  const timeEl = $('[data-sleep-time]', rootEl);
  const labelEl = $('[data-sleep-label]', rootEl);
  const ring = $('[data-sleep-ring]', rootEl);
  if (!options.length || !timeEl || !ring) return;

  const CIRCUMFERENCE = 2 * Math.PI * 52;
  const TRACK_SECONDS = 222;
  const state = { key: '30', total: 30 * 60, remaining: 30 * 60, active: true };

  ring.style.strokeDasharray = CIRCUMFERENCE.toFixed(2);

  function durationFor(key) {
    return key === 'track' ? TRACK_SECONDS : Number(key) * 60;
  }

  function render() {
    timeEl.textContent = fmtTime(state.remaining);
    if (labelEl) {
      if (!state.active) labelEl.textContent = 'выключен';
      else labelEl.textContent = state.key === 'track' ? 'до конца трека' : 'до паузы';
    }
    const progress = state.active ? 1 - state.remaining / state.total : 1;
    ring.style.strokeDashoffset = (CIRCUMFERENCE * progress).toFixed(2);
    options.forEach((option) => {
      const on = state.active && option.getAttribute('data-sleep-min') === state.key;
      option.classList.toggle('is-active', on);
      option.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (stopButton) stopButton.disabled = !state.active;
  }

  function tick() {
    if (!state.active) return;
    state.remaining = Math.max(0, state.remaining - 1);
    if (state.remaining === 0) {
      state.active = false;
      render();
      UI.toast('Таймер сна: музыка остановлена');
      return;
    }
    render();
  }

  options.forEach((option) => {
    option.addEventListener('click', () => {
      state.key = option.getAttribute('data-sleep-min') || '30';
      state.total = durationFor(state.key);
      state.remaining = state.total;
      state.active = true;
      render();
    });
  });

  if (stopButton) {
    stopButton.addEventListener('click', () => {
      state.active = false;
      state.remaining = state.total;
      render();
    });
  }

  window.setInterval(tick, 1000);
  render();
}

/* ───────────── Запуск ───────────── */
function initMockups() {
  initHero();
  initOrb();
  initSpectrum();
  initLyrics();
  initFocus();
  initWave();
  initQueue();
  initPalette();
  initMini();
  initSleep();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initMockups);
else initMockups();

