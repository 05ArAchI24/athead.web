import { esc } from './util.js';
import { icon } from './icons.js';

const SKELETON_WIDTHS = [74, 58, 88, 66, 82, 52, 78, 61];
const SCROLL_HOLD_MS = 3600;

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function createLyricsView({ root, fetchLyrics, getTime, getDuration, isPlaying }) {
  if (!root) {
    return {
      setOpen() {},
      setTrack() {},
      refresh() {},
      isReady: () => false,
    };
  }
  const scrollEl = root.querySelector('[data-lyr-scroll]');

  const cache = new Map();
  let open = false;
  let trackId = null;
  let seq = 0;
  let status = 'idle'; // idle | loading | ready | plain | empty | error
  let lines = [];
  let lineEls = [];
  let times = [];
  let active = -1;
  let firstScrollPending = true;
  let scrollHoldUntil = 0;
  let errorText = '';

  function setBusy(busy) {
    if (busy) root.setAttribute('aria-busy', 'true');
    else root.removeAttribute('aria-busy');
  }

  function resetDynamic() {
    lines = [];
    lineEls = [];
    times = [];
    active = -1;
  }

  function renderSkeleton() {
    resetDynamic();
    scrollEl.classList.remove('is-state');
    scrollEl.scrollTop = 0;
    scrollEl.innerHTML = `<div class="lyr-skel" aria-hidden="true">${SKELETON_WIDTHS.map(
      (w) => `<i style="width:${w}%"></i>`
    ).join('')}</div>`;
    setBusy(true);
  }

  function renderEmpty() {
    resetDynamic();
    setBusy(false);
    scrollEl.classList.add('is-state');
    scrollEl.scrollTop = 0;
    scrollEl.innerHTML = `<div class="lyr-state">
      <span class="lyr-state-ico">${icon('music', 22)}</span>
      <div class="lyr-state-title">Текста нет</div>
      <div class="lyr-state-text">Для этого трека текст не добавлен — возможно, он инструментальный.</div>
    </div>`;
  }

  function renderError() {
    resetDynamic();
    setBusy(false);
    scrollEl.classList.add('is-state');
    scrollEl.scrollTop = 0;
    scrollEl.innerHTML = `<div class="lyr-state">
      <span class="lyr-state-ico">${icon('alert', 22)}</span>
      <div class="lyr-state-title">Не удалось загрузить текст</div>
      <div class="lyr-state-text">${esc(errorText || 'Проверьте подключение к интернету и попробуйте ещё раз.')}</div>
      <button class="lyr-retry" type="button" data-lyr-retry>${icon('refresh', 15)}<span>Повторить</span></button>
    </div>`;
  }

  function renderPlain(list) {
    setBusy(false);
    resetDynamic();
    lines = list;
    scrollEl.classList.remove('is-state');
    scrollEl.scrollTop = 0;
    scrollEl.innerHTML = `<div class="np-lyr-lines is-plain-mode">
      <span class="lyr-note">Без синхронизации</span>
      ${lines.map((l) => `<p class="lyr-line is-plain">${esc(l.text)}</p>`).join('')}
    </div>`;
  }

  function renderSynced(list) {
    setBusy(false);
    resetDynamic();
    lines = list.map((l) => ({ timeMs: Math.max(0, Number(l.timeMs)), text: l.text }));
    times = lines.map((l) => l.timeMs);
    scrollEl.classList.remove('is-state');
    scrollEl.scrollTop = 0;
    scrollEl.innerHTML = `<div class="np-lyr-lines">${lines
      .map((l, i) => `<p class="lyr-line" data-i="${i}">${esc(l.text)}</p>`)
      .join('')}</div>`;
    lineEls = Array.from(scrollEl.querySelectorAll('.lyr-line'));
    firstScrollPending = true;
    update(true);
  }

  function applyResult(data) {
    const list = Array.isArray(data?.lines)
      ? data.lines.filter((l) => l && typeof l.text === 'string' && l.text.trim())
      : [];
    if (!data?.available || !list.length) {
      status = 'empty';
      renderEmpty();
      return;
    }
    const allTimed = list.every((l) => Number.isFinite(Number(l.timeMs)));
    if (data.synced && allTimed) {
      status = 'ready';
      renderSynced(list);
    } else {
      status = 'plain';
      renderPlain(list);
    }
  }

  function ensureLoaded(force = false) {
    const id = trackId;
    if (!id) return;
    if (!force && cache.has(id)) {
      applyResult(cache.get(id));
      return;
    }
    const my = ++seq;
    status = 'loading';
    renderSkeleton();
    Promise.resolve()
      .then(() => fetchLyrics(id))
      .then((res) => {
        if (my !== seq) return;
        cache.set(id, res);
        if (cache.size > 40) cache.delete(cache.keys().next().value);
        if (id !== trackId) return;
        applyResult(res);
      })
      .catch((err) => {
        if (my !== seq || id !== trackId) return;
        status = 'error';
        errorText = err?.message || '';
        renderError();
      });
  }

  function scrollToLine(index, smooth) {
    const el = lineEls[index];
    if (!el) return;
    const sr = scrollEl.getBoundingClientRect();
    const lr = el.getBoundingClientRect();
    if (!sr.height) return;
    const target = Math.max(
      0,
      scrollEl.scrollTop + (lr.top - sr.top) - scrollEl.clientHeight * 0.42 + lr.height * 0.5
    );
    if (smooth && !prefersReducedMotion()) {
      scrollEl.scrollTo({ top: target, behavior: 'smooth' });
    } else {
      scrollEl.scrollTop = target;
    }
  }

  function applyLineClasses(idx) {
    for (let i = 0; i < lineEls.length; i++) {
      const el = lineEls[i];
      const isActive = i === idx;
      const dist = idx >= 0 ? Math.abs(i - idx) : 99;
      el.classList.toggle('is-active', isActive);
      el.classList.toggle('is-past', idx >= 0 && i < idx);
      el.classList.toggle('is-near', !isActive && dist === 1);
      el.classList.toggle('is-far', !isActive && dist >= 2 && dist < 4);
      el.classList.toggle('is-very-far', !isActive && dist >= 4);
      el.style.removeProperty('--fill');
    }
  }

  function update(force = false) {
    if (!open || status !== 'ready' || !times.length) return;
    const t = Number(getTime()) || 0;
    const tt = t + 60;

    let idx = -1;
    let lo = 0;
    let hi = times.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= tt) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx !== active) {
      applyLineClasses(idx);
      active = idx;
      if (idx >= 0) {
        const now = performance.now();
        if (now >= scrollHoldUntil) {
          scrollToLine(idx, !(force && firstScrollPending));
        }
        firstScrollPending = false;
      }
    }
  }

  function refresh() {
    if (!open) return;
    if (status !== 'ready') return;
    update(false);
  }

  function setTrack(track) {
    const id = track && track.id != null ? String(track.id) : null;
    if (id === trackId) return;
    trackId = id;
    seq++;
    firstScrollPending = true;
    scrollHoldUntil = 0;
    setBusy(false);
    if (!id) {
      status = 'idle';
      resetDynamic();
      return;
    }
    if (open) ensureLoaded(false);
    else status = 'idle';
  }

  function setOpen(next) {
    open = Boolean(next);
    if (!open) return;
    scrollHoldUntil = 0;
    if (!trackId) return;
    ensureLoaded(false);
  }

  const holdScroll = () => {
    scrollHoldUntil = performance.now() + SCROLL_HOLD_MS;
  };

  scrollEl.addEventListener('wheel', holdScroll, { passive: true });
  scrollEl.addEventListener('pointerdown', holdScroll, { passive: true });
  scrollEl.addEventListener('touchstart', holdScroll, { passive: true });
  scrollEl.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) holdScroll();
  });
  scrollEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-lyr-retry]')) ensureLoaded(true);
  });

  return {
    setOpen,
    setTrack,
    refresh,
    isReady: () => status === 'ready' || status === 'plain',
  };
}