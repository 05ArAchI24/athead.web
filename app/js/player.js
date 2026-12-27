import { clamp } from './util.js';

const REPEAT_MODES = ['off', 'all', 'one'];
const URL_TTL = 7 * 60 * 1000;

// В веб-версии аудио идёт через прокси (<proxyUrl>/audio?src=...), который
// отдаёт поток с CORS-заголовками. Это нужно, чтобы Web Audio API мог читать
// звук для визуализатора (crossOrigin="anonymous").
function audioProxyUrl(url) {
  if (typeof url !== 'string' || !url) return url;
  if (url.includes('/audio?src=')) return url;
  if (window.athead && typeof window.athead.audioProxyUrl === 'function') {
    return window.athead.audioProxyUrl(url);
  }
  return `/audio?src=${encodeURIComponent(url)}`;
}

function sameTrack(a, b) {
  return Boolean(a && b && a.id === b.id && (a.albumId || '') === (b.albumId || ''));
}

export class Player {
  constructor(options) {
    this.resolveUrl = options.resolveUrl;
    this.invalidateUrl = options.invalidateUrl;
    this.onEvent = options.onEvent || (() => {});
    this.onTime = options.onTime || (() => {});
    this.onTrackChanged = options.onTrackChanged || (() => {});
    this.onError = options.onError || (() => {});
    this.onNeedMore = options.onNeedMore || null;
    this.onExtendError = options.onExtendError || null;
    // Хук «до конца трека» для таймера сна: если вернёт true, переход к следующему не выполняется.
    this.onBeforeTrackEnd = options.onBeforeTrackEnd || null;

    this.queue = [];
    this.index = -1;
    this.context = null;
    this.history = [];

    this.isPlaying = false;
    this.loading = false;
    this.buffering = false;
    this.error = null;
    this.preview = false;

    this.volume = 0.85;
    this.muted = false;
    this.shuffle = false;
    this.repeat = 'off';

    // Перемешанный порядок индексов очереди и позиция в нём.
    this._shuffleOrder = null;
    this._shufflePos = -1;

    this.currentTimeMs = 0;
    this.durationMs = 0;

    this._wantPlay = false;
    this._loadToken = 0;
    this._retried = false;
    this._failureToken = null;
    this._pendingSeekMs = null;
    this._prefetchTimer = null;
    this._extending = null;
    this._extendTerminated = false;
    this._waitingMore = false;

    this._urlCache = new Map();
    this._inFlight = new Map();

    this.audio = new Audio();
    // Прокси отдаёт аудио с CORS-заголовками, поэтому включаем анонимный CORS:
    // без него createMediaElementSource() для визуализатора получит «тишину».
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    this.audio.volume = this.volume;

    this._bindAudio();
    this._bindMediaSession();
  }

  /* ----------------------------- getters ----------------------------- */

  get current() {
    return this.queue[this.index] || null;
  }

  get hasTrack() {
    return Boolean(this.current);
  }

  /* ----------------------------- events ------------------------------ */

  _bindAudio() {
    const a = this.audio;
    a.addEventListener('playing', () => {
      this.loading = false;
      this.buffering = false;
      this.isPlaying = true;
      this.error = null;
      this._updateMediaSessionState();
      this._schedulePrefetch();
      this.onEvent('playing');
    });
    a.addEventListener('play', () => {
      this.isPlaying = true;
      this._updateMediaSessionState();
      this.onEvent('playing');
    });
    a.addEventListener('pause', () => {
      if (!this._wantPlay && !this.isPlaying) return;
      this.isPlaying = false;
      this._updateMediaSessionState();
      this.onEvent('paused');
    });
    a.addEventListener('waiting', () => {
      if (!this._wantPlay) return;
      this.buffering = true;
      this.onEvent('buffering');
    });
    a.addEventListener('canplay', () => {
      if (!this.buffering) return;
      this.buffering = false;
      this.onEvent('playing');
    });
    a.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        this.durationMs = Math.round(a.duration * 1000);
      }
      if (this._pendingSeekMs != null) {
        const target = Math.min(this._pendingSeekMs, Math.max(0, this.durationMs - 800));
        try {
          a.currentTime = Math.max(0, target) / 1000;
        } catch {
          /* ignore */
        }
        this.currentTimeMs = Math.max(0, target);
        this._pendingSeekMs = null;
      }
      this._emitTime();
      this.onEvent('duration');
    });
    a.addEventListener('timeupdate', () => {
      if (this._pendingSeekMs != null) return;
      this.currentTimeMs = Math.round((a.currentTime || 0) * 1000);
      this._emitTime();
      this.onEvent('tick');
    });
    a.addEventListener('ended', () => this._handleEnded());
    a.addEventListener('error', () => {
      if (!a.getAttribute('src')) return;
      this._handleAudioFailure(this._loadToken);
    });
  }

  _bindMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safe = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* некоторые действия не поддерживаются */
      }
    };
    safe('play', () => this.play());
    safe('pause', () => this.pause());
    safe('previoustrack', () => this.prev());
    safe('nexttrack', () => this.next(true));
    safe('stop', () => this.stop());
    safe('seekbackward', () => this.seekBy(-10000));
    safe('seekforward', () => this.seekBy(10000));
    safe('seekto', (details) => {
      if (details && typeof details.seekTime === 'number') this.seek(details.seekTime * 1000);
    });
  }

  _updateMediaSessionMetadata(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
      const artwork = [];
      if (track.cover) artwork.push({ src: track.cover, sizes: '400x400', type: 'image/jpeg' });
      if (track.coverLarge) artwork.push({ src: track.coverLarge, sizes: '800x800', type: 'image/jpeg' });
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artistNames || '',
        album: track.album || '',
        artwork,
      });
    } catch {
      /* ignore */
    }
    this._updateMediaSessionState();
  }

  _updateMediaSessionState() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = this.isPlaying ? 'playing' : 'paused';
      if (this.durationMs > 0 && this.durationMs > this.currentTimeMs) {
        navigator.mediaSession.setPositionState({
          duration: this.durationMs / 1000,
          playbackRate: 1,
          position: clamp(this.currentTimeMs / 1000, 0, this.durationMs / 1000),
        });
      }
    } catch {
      /* ignore */
    }
  }

  _emit() {
    this.onEvent('change');
  }

  _emitTime() {
    this.onTime({ currentTimeMs: this.currentTimeMs, durationMs: this.durationMs });
  }

  /* ------------------------------ URL -------------------------------- */

  _cacheKey(track) {
    return `${track.id}:${track.albumId || ''}`;
  }

  _pruneUrlCache(now = Date.now()) {
    for (const [key, entry] of this._urlCache) {
      if (!entry || now - entry.at >= URL_TTL) this._urlCache.delete(key);
    }
    while (this._urlCache.size > 60) {
      this._urlCache.delete(this._urlCache.keys().next().value);
    }
  }

  async _getUrl(track, force = false) {
    const key = this._cacheKey(track);
    if (!force) {
      const cached = this._urlCache.get(key);
      if (cached && Date.now() - cached.at < URL_TTL) return cached.data;
      if (cached) this._urlCache.delete(key);
      if (this._inFlight.has(key)) return this._inFlight.get(key);
    }
    const job = (async () => {
      if (force) {
        this._urlCache.delete(key);
        try {
          await this.invalidateUrl(track);
        } catch {
          /* ignore */
        }
      }
      const data = await this.resolveUrl(track);
      if (!data || !data.url) throw new Error('Сервис не вернул ссылку на аудио.');
      this._urlCache.set(key, { data, at: Date.now() });
      this._pruneUrlCache();
      return data;
    })();
    if (!force) {
      this._inFlight.set(key, job);
      job
        .finally(() => {
          if (this._inFlight.get(key) === job) this._inFlight.delete(key);
        })
        .catch(() => {});
    }
    return job;
  }

  /* --------------------------- load / play ---------------------------- */

  _clearPrefetch() {
    if (this._prefetchTimer) {
      clearTimeout(this._prefetchTimer);
      this._prefetchTimer = null;
    }
  }

  _schedulePrefetch() {
    this._clearPrefetch();
    this._prefetchTimer = setTimeout(() => {
      const upcoming = this.getUpcoming(1);
      if (upcoming[0]) this._getUrl(upcoming[0]).catch(() => {});
    }, 1200);
  }

  /* --------------------------- shuffle deck -------------------------- */

  _resetShuffleOrder(currentIndex = this.index) {
    const len = this.queue.length;
    this._shuffleOrder = [];
    this._shufflePos = -1;
    if (!len) return;
    const rest = [];
    for (let i = 0; i < len; i++) {
      if (i === currentIndex) continue;
      rest.push(i);
    }
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    if (currentIndex >= 0 && currentIndex < len) {
      this._shuffleOrder = [currentIndex, ...rest];
      this._shufflePos = 0;
    } else {
      this._shuffleOrder = rest;
      this._shufflePos = -1;
    }
  }

  _nextShuffleCycle(lastIndex) {
    const len = this.queue.length;
    if (!len) return -1;
    if (len === 1) return 0;
    const order = Array.from({ length: len }, (_, i) => i);
    for (let i = len - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (order[0] === lastIndex) {
      const j = 1 + Math.floor(Math.random() * (len - 1));
      [order[0], order[j]] = [order[j], order[0]];
    }
    this._shuffleOrder = order;
    this._shufflePos = 0;
    return order[0];
  }

  _ensureShuffleOrder() {
    const len = this.queue.length;
    if (!len) {
      this._shuffleOrder = null;
      this._shufflePos = -1;
      return null;
    }
    if (!Array.isArray(this._shuffleOrder) || this._shuffleOrder.length !== len) {
      this._resetShuffleOrder(this.index);
      return this._shuffleOrder;
    }
    if (this.index >= 0) {
      const pos = this._shuffleOrder.indexOf(this.index);
      if (pos >= 0) {
        this._shufflePos = pos;
      } else {
        this._resetShuffleOrder(this.index);
      }
    }
    if (this._shufflePos < 0 || this._shufflePos >= this._shuffleOrder.length) {
      this._shufflePos = 0;
    }
    return this._shuffleOrder;
  }

  _removeFromShuffleOrder(removedIndex) {
    if (!Array.isArray(this._shuffleOrder)) return;
    const oldPos = this._shufflePos;
    const removedPos = this._shuffleOrder.indexOf(removedIndex);
    this._shuffleOrder = this._shuffleOrder
      .filter((x) => x !== removedIndex)
      .map((x) => (x > removedIndex ? x - 1 : x));
    if (removedPos < 0) return;
    if (removedPos < oldPos) {
      this._shufflePos = Math.max(0, oldPos - 1);
    } else if (removedPos === oldPos) {
      this._shufflePos = Math.min(this._shufflePos, this._shuffleOrder.length - 1);
    }
    if (this._shufflePos < 0) this._shufflePos = 0;
  }

  _insertIntoShuffleOrder(insertedIndex, placeAfterCurrent = true) {
    if (!Array.isArray(this._shuffleOrder)) return;
    this._shuffleOrder = this._shuffleOrder.map((x) => (x >= insertedIndex ? x + 1 : x));
    if (placeAfterCurrent && this._shufflePos >= 0 && this._shufflePos < this._shuffleOrder.length) {
      const at = Math.min(this._shuffleOrder.length, this._shufflePos + 1);
      this._shuffleOrder.splice(at, 0, insertedIndex);
    } else {
      this._shuffleOrder.push(insertedIndex);
    }
  }

  /* --------------------- бесконечная очередь (волна) ------------------- */

  canExtend() {
    const ctx = this.context;
    return Boolean(this.onNeedMore && ctx && ctx.type === 'wave' && !ctx.wave?.terminated && !this._extendTerminated);
  }

  appendTracks(tracks) {
    const list = Array.isArray(tracks) ? tracks.filter((t) => t && t.id && t.title) : [];
    const before = this.queue.length;
    for (const t of list) {
      if (this.queue.some((x) => sameTrack(x, t))) continue;
      this.queue.push(t);
    }
    const added = this.queue.length - before;
    if (added > 0) {
      if (this.shuffle && Array.isArray(this._shuffleOrder)) {
        for (let i = before; i < this.queue.length; i++) this._shuffleOrder.push(i);
      }
      this.onEvent('queue');
    }
    return added;
  }

  requestMore() {
    if (!this.canExtend()) return Promise.resolve(0);
    if (this._extending) return this._extending.promise;
    const ctx = this.context;
    const before = this.queue.length;
    const token = {};
    const job = (async () => {
      try {
        const res = await Promise.resolve().then(() => this.onNeedMore(ctx));
        if (this.context !== ctx) return 0;
        if (res && res.terminated) {
          this._extendTerminated = true;
          if (ctx.wave) ctx.wave.terminated = true;
        }
        const added = Math.max(0, this.queue.length - before);
        if (added > 0) this.onEvent('queue');
        return added;
      } catch (err) {
        if (this.context === ctx && typeof this.onExtendError === 'function') {
          try {
            this.onExtendError(err);
          } catch {
            /* ignore */
          }
        }
        return 0;
      } finally {
        if (this._extending && this._extending.token === token) this._extending = null;
      }
    })();
    this._extending = { token, promise: job };
    return job;
  }

  _maybePrefetchMore() {
    if (!this.canExtend()) return;
    const remaining = this.queue.length - 1 - this.index;
    const loopingModes = this.shuffle || this.repeat === 'all';
    if (remaining <= 2 || (loopingModes && this.queue.length < 30)) this.requestMore().catch(() => {});
  }

  _setCurrent(index, { autoplay = true, seekMs = 0, pushHistory = true } = {}) {
    if (pushHistory && this.index >= 0) {
      this.history.push(this.index);
      if (this.history.length > 100) this.history.shift();
    }
    this.index = index;
    if (this.shuffle) {
      const order = this._ensureShuffleOrder();
      if (order) {
        const pos = order.indexOf(this.index);
        if (pos >= 0) this._shufflePos = pos;
      }
    }
    this.currentTimeMs = seekMs || 0;
    this.durationMs = this.current?.durationMs || 0;
    this._loadCurrent({ autoplay, seekMs });
    this._maybePrefetchMore();
  }

  async _loadCurrent({ autoplay = true, seekMs = 0 } = {}) {
    const token = ++this._loadToken;
    const track = this.current;
    this._clearPrefetch();
    this._retried = false;
    this._failureToken = null;
    this.error = null;
    this.preview = false;
    this.buffering = false;
    this.currentTimeMs = seekMs || 0;
    this.durationMs = track?.durationMs || 0;
    this._pendingSeekMs = seekMs > 0 ? seekMs : null;

    if (!track) {
      this._wantPlay = false;
      this.loading = false;
      this.isPlaying = false;
      this._detachAudio();
      this._updateMediaSessionMetadata(null);
      this.onTrackChanged(null, 'cleared');
      this._emit();
      return;
    }

    this._updateMediaSessionMetadata(track);
    this.onTrackChanged(track, 'load');

    if (!autoplay) {
      this._wantPlay = false;
      this.loading = false;
      this.isPlaying = false;
      this._emit();
      return;
    }

    this._wantPlay = true;
    this.loading = true;
    this.isPlaying = false;
    this._emit();

    try {
      const data = await this._getUrl(track);
      if (token !== this._loadToken) return;
      this.preview = Boolean(data.preview);
      this._attachSource(data.url, token);
    } catch (err) {
      if (token !== this._loadToken) return;
      this.loading = false;
      this.isPlaying = false;
      this.error = { code: err.code || 'ERROR', message: err.message || 'Не удалось получить ссылку на трек.' };
      this._emit();
      this.onError(this.error, track);
    }
  }

  _attachSource(url, token) {
    const a = this.audio;
    a.src = audioProxyUrl(url);
    try {
      a.load();
    } catch {
      /* ignore */
    }
    if (!this._wantPlay) {
      this.loading = false;
      this.isPlaying = false;
      this._emit();
      return;
    }
    const p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (token !== this._loadToken) return;
        if (err && err.name === 'AbortError') return;
        this._handleAudioFailure(token);
      });
    }
  }

  _detachAudio() {
    const a = this.audio;
    a.pause();
    if (a.getAttribute('src')) {
      a.removeAttribute('src');
      try {
        a.load();
      } catch {
        /* ignore */
      }
    }
  }

  async _handleAudioFailure(token) {
    if (token !== this._loadToken) return;
    const track = this.current;
    if (!track) return;
    if (this._failureToken === token) return;
    this._failureToken = token;

    if (!this._retried) {
      this._retried = true;
      this.loading = Boolean(this._wantPlay);
      this.error = null;
      this._emit();
      try {
        const data = await this._getUrl(track, true);
        if (token !== this._loadToken) return;
        this.preview = Boolean(data.preview);
        this._failureToken = null;
        this._attachSource(data.url, token);
        return;
      } catch (err) {
        if (token !== this._loadToken) return;
        this.loading = false;
        this.isPlaying = false;
        this._wantPlay = false;
        this.error = { code: err.code || 'PLAYBACK', message: err.message || 'Не удалось воспроизвести трек.' };
        this._emit();
        this.onError(this.error, track);
        return;
      }
    }

    this.loading = false;
    this.isPlaying = false;
    this._wantPlay = false;
    this.error = {
      code: 'PLAYBACK',
      message: 'Не удалось воспроизвести трек. Возможно, он недоступен или нужна подписка Плюс.',
    };
    this._emit();
    this.onError(this.error, track);
  }

  playCollection(tracks, index = 0, context = null, options = {}) {
    const list = Array.isArray(tracks) ? tracks.filter(Boolean) : [];
    if (!list.length) return;
    this.queue = list.slice();
    this.index = clamp(index, 0, list.length - 1);
    if (options.shuffleStart && list.length > 1) {
      this.index = Math.floor(Math.random() * list.length);
    }
    this.context = context || null;
    this.history = [];
    this.error = null;
    this._extendTerminated = false;
    this._waitingMore = false;
    this._extending = null;
    if (this.shuffle) {
      this._resetShuffleOrder(this.index);
    } else {
      this._shuffleOrder = null;
      this._shufflePos = -1;
    }
    this._setCurrent(this.index, { autoplay: true, seekMs: 0, pushHistory: false });
  }

  play() {
    const track = this.current;
    if (!track) return;
    const failed = Boolean(this.error);
    this.error = null;
    if (!this.audio.getAttribute('src') || failed) {
      this._loadCurrent({ autoplay: true, seekMs: this.currentTimeMs > 500 ? this.currentTimeMs : 0 });
      return;
    }
    this._wantPlay = true;
    this.loading = true;
    this._emit();
    const p = this.audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (err && err.name === 'AbortError') return;
        this._handleAudioFailure(this._loadToken);
      });
    }
  }

  pause() {
    this._wantPlay = false;
    this.audio.pause();
    this.loading = false;
    this.buffering = false;
    this.isPlaying = false;
    this._clearPrefetch();
    this._updateMediaSessionState();
    this._emit();
  }

  toggle() {
    if (!this.current) return;
    if (this.isPlaying || this.loading || this._wantPlay) this.pause();
    else this.play();
  }

  _pickNext(manual) {
    const len = this.queue.length;
    if (len <= 1) return manual ? 0 : -1;
    if (this.shuffle) {
      const order = this._ensureShuffleOrder();
      if (!order || !order.length) return -1;
      if (this._shufflePos + 1 < order.length) {
        this._shufflePos++;
        return order[this._shufflePos];
      }
      return this._nextShuffleCycle(this.index);
    }
    if (this.index + 1 < len) return this.index + 1;
    if (this.repeat === 'all') return 0;
    return manual ? 0 : -1;
  }

  _advance(manual) {
    const nextIndex = this._pickNext(manual);
    if (nextIndex < 0) {
      this.pause();
      return;
    }
    if (nextIndex === this.index) {
      this.seek(0);
      if (!this.isPlaying) this.play();
      return;
    }
    this._setCurrent(nextIndex, { autoplay: true, seekMs: 0, pushHistory: true });
  }

  next(manual = true) {
    if (!this.current) return;
    if (this.index + 1 >= this.queue.length && this.canExtend()) {
      this._nextWhenMore(manual);
      return;
    }
    this._advance(manual);
  }

  async _nextWhenMore(manual) {
    if (this._waitingMore) return;
    this._waitingMore = true;
    const startIndex = this.index;
    this.buffering = true;
    this._emit();
    let added = 0;
    try {
      added = await this.requestMore();
    } finally {
      this._waitingMore = false;
      this.buffering = false;
    }
    if (!this.current || this.index !== startIndex) {
      this._emit();
      return;
    }
    if (added > 0 && this.index + 1 < this.queue.length) {
      this._advance(manual);
    } else {
      this._emit();
      this._advance(manual);
    }
  }

  prev() {
    if (!this.current) return;
    const elapsed = this.audio.getAttribute('src') ? (this.audio.currentTime || 0) * 1000 : this.currentTimeMs;
    if (elapsed > 3500) {
      this.seek(0);
      return;
    }
    let prevIndex;
    if (this.shuffle && this.history.length) {
      prevIndex = this.history[this.history.length - 1];
      this.history.pop();
    } else if (this.index > 0) {
      prevIndex = this.index - 1;
    } else if (this.repeat === 'all') {
      prevIndex = this.queue.length - 1;
    } else {
      prevIndex = 0;
    }
    if (prevIndex === this.index) {
      this.seek(0);
      return;
    }
    this._setCurrent(prevIndex, { autoplay: true, seekMs: 0, pushHistory: false });
  }

  _handleEnded() {
    if (!this.current) return;
    if (typeof this.onBeforeTrackEnd === 'function') {
      try {
        if (this.onBeforeTrackEnd()) return;
      } catch {
        /* хук не должен ломать переход трека */
      }
    }
    if (this.repeat === 'one') {
      try {
        this.audio.currentTime = 0;
      } catch {
        /* ignore */
      }
      this.currentTimeMs = 0;
      this.audio.play().catch(() => {});
      return;
    }
    this.next(false);
  }

  jumpTo(index) {
    if (index < 0 || index >= this.queue.length) return;
    if (index === this.index) {
      if (!this.isPlaying) this.play();
      return;
    }
    this._setCurrent(index, { autoplay: true, seekMs: 0, pushHistory: true });
  }

  /* ----------------------------- modes ------------------------------- */

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.shuffle) {
      this._resetShuffleOrder(this.index);
    } else {
      this._shuffleOrder = null;
      this._shufflePos = -1;
    }
    this._emit();
  }

  cycleRepeat() {
    const i = REPEAT_MODES.indexOf(this.repeat);
    this.repeat = REPEAT_MODES[(i + 1) % REPEAT_MODES.length];
    this._emit();
  }

  setVolume(value) {
    const v = clamp(Number(value) || 0, 0, 1);
    this.volume = v;
    if (v > 0) this.muted = false;
    this.audio.volume = v;
    this.audio.muted = this.muted;
    this.onEvent('volume');
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audio.muted = this.muted;
    this.onEvent('volume');
  }

  seek(ms) {
    const max = this.durationMs > 0 ? this.durationMs : this.current?.durationMs || 0;
    const target = clamp(Number(ms) || 0, 0, max);
    this.currentTimeMs = target;
    if (this.audio.getAttribute('src')) {
      try {
        this.audio.currentTime = target / 1000;
      } catch {
        this._pendingSeekMs = target;
      }
    } else {
      this._pendingSeekMs = target;
    }
    this._updateMediaSessionState();
    this._emitTime();
  }

  seekBy(deltaMs) {
    const current = this.audio.getAttribute('src') ? (this.audio.currentTime || 0) * 1000 : this.currentTimeMs;
    this.seek(current + deltaMs);
  }

  stop() {
    this.pause();
    this.seek(0);
  }

  /* ----------------------------- queue ------------------------------- */

  getUpcomingEntries(limit = 6) {
    const len = this.queue.length;
    if (!len || this.index < 0) return [];
    if (this.shuffle) {
      const order = this._ensureShuffleOrder();
      if (!order) return [];
      const out = [];
      for (let p = this._shufflePos + 1; p < order.length && out.length < limit; p++) {
        const idx = order[p];
        const track = this.queue[idx];
        if (track) out.push({ track, index: idx });
      }
      if (out.length < limit) {
        for (let p = 0; p < this._shufflePos && out.length < limit; p++) {
          const idx = order[p];
          const track = this.queue[idx];
          if (track && !sameTrack(track, this.current)) out.push({ track, index: idx });
        }
      }
      return out;
    }
    const out = [];
    for (let i = this.index + 1; i < len && out.length < limit; i++) {
      out.push({ track: this.queue[i], index: i });
    }
    if (this.repeat === 'all') {
      for (let i = 0; i <= this.index && out.length < limit; i++) {
        out.push({ track: this.queue[i], index: i });
      }
    }
    return out;
  }

  getUpcoming(limit = 6) {
    return this.getUpcomingEntries(limit).map((x) => x.track);
  }

  addNext(track) {
    if (!track) return;
    if (!this.queue.length) {
      this.playCollection([track], 0, { type: 'queue', title: 'Очередь' });
      return;
    }
    const existing = this.queue.findIndex((t, i) => i !== this.index && sameTrack(t, track));
    if (existing >= 0) {
      this.queue.splice(existing, 1);
      if (existing < this.index) this.index--;
      if (this.shuffle) this._removeFromShuffleOrder(existing);
      else if (Array.isArray(this._shuffleOrder)) this._removeFromShuffleOrder(existing);
    }
    const at = Math.min(this.queue.length, Math.max(0, this.index + 1));
    this.queue.splice(at, 0, track);
    if (this.shuffle) this._insertIntoShuffleOrder(at, true);
    this.onEvent('queue');
  }

  addToQueue(track) {
    if (!track) return;
    if (!this.queue.length) {
      this.playCollection([track], 0, { type: 'queue', title: 'Очередь' });
      return;
    }
    const existing = this.queue.findIndex((t, i) => i !== this.index && sameTrack(t, track));
    if (existing >= 0) {
      this.queue.splice(existing, 1);
      if (existing < this.index) this.index--;
      if (Array.isArray(this._shuffleOrder)) this._removeFromShuffleOrder(existing);
    }
    this.queue.push(track);
    if (this.shuffle) this._insertIntoShuffleOrder(this.queue.length - 1, false);
    this.onEvent('queue');
  }

  removeAt(index) {
    if (index < 0 || index >= this.queue.length || index === this.index) return;
    this.queue.splice(index, 1);
    if (index < this.index) this.index--;
    if (Array.isArray(this._shuffleOrder)) this._removeFromShuffleOrder(index);
    this.onEvent('queue');
  }

  /**
   * Перемещает трек в очереди (from → to, итоговый индекс to).
   * Текущий трек закреплён: его нельзя сдвинуть, поэтому переносить можно только
   * внутри своей стороны от текущего (до или после него). Порядок shuffle-колоды
   * сохраняется: индексы в ней перенумеровываются по той же перестановке.
   */
  moveQueueItem(from, to) {
    const len = this.queue.length;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return false;
    if (from < 0 || from >= len || to < 0 || to >= len) return false;
    if (from === to || from === this.index || to === this.index) return false;
    if (from < this.index && to > this.index) return false;
    if (from > this.index && to < this.index) return false;

    // Старый индекс → новый индекс после удаления и вставки.
    const order = Array.from({ length: len }, (_, i) => i);
    const [moved] = order.splice(from, 1);
    order.splice(to, 0, moved);
    const map = new Map();
    order.forEach((oldIdx, newIdx) => map.set(oldIdx, newIdx));
    if (this.index >= 0 && map.get(this.index) !== this.index) return false;

    const [track] = this.queue.splice(from, 1);
    this.queue.splice(to, 0, track);
    if (this.index >= 0) this.index = map.get(this.index);

    if (Array.isArray(this._shuffleOrder) && this._shuffleOrder.length === len) {
      const remapped = this._shuffleOrder.map((idx) => map.get(idx));
      const valid =
        remapped.every((v) => Number.isInteger(v) && v >= 0 && v < len) &&
        new Set(remapped).size === len;
      if (valid) {
        this._shuffleOrder = remapped;
        const pos = this.index >= 0 ? remapped.indexOf(this.index) : -1;
        this._shufflePos = pos >= 0 ? pos : 0;
      } else {
        this._resetShuffleOrder(this.index);
      }
    }
    if (Array.isArray(this.history)) {
      this.history = this.history.map((idx) => map.get(idx)).filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < len);
    }
    this.onEvent('queue');
    return true;
  }

  clearUpcoming() {
    if (!this.current) {
      this.clearQueue();
      return;
    }
    const current = this.current;
    this.queue = [current];
    this.index = 0;
    this.history = [];
    if (this.shuffle) {
      this._shuffleOrder = [0];
      this._shufflePos = 0;
    }
    this.onEvent('queue');
  }

  clearQueue() {
    this._loadToken++;
    this._clearPrefetch();
    this.queue = [];
    this.index = -1;
    this.context = null;
    this.history = [];
    this._shuffleOrder = null;
    this._shufflePos = -1;
    this._extending = null;
    this._extendTerminated = false;
    this._waitingMore = false;
    this._wantPlay = false;
    this.loading = false;
    this.buffering = false;
    this.isPlaying = false;
    this.error = null;
    this.currentTimeMs = 0;
    this.durationMs = 0;
    this._pruneUrlCache();
    this._detachAudio();
    this._updateMediaSessionMetadata(null);
    this.onTrackChanged(null, 'cleared');
    this._emit();
    this._emitTime();
  }

  /* --------------------------- persistence --------------------------- */

  serialize() {
    const currentTimeMs = this.audio.getAttribute('src') ? (this.audio.currentTime || 0) * 1000 : this.currentTimeMs;
    return {
      queue: this.queue.slice(0, 300),
      index: this.index,
      context: this.context,
      currentTimeMs: Math.round(currentTimeMs),
      volume: this.volume,
      muted: this.muted,
      shuffle: this.shuffle,
      repeat: this.repeat,
      shuffleOrder: this.shuffle && Array.isArray(this._shuffleOrder) ? this._shuffleOrder.slice() : null,
      shufflePos: this.shuffle ? this._shufflePos : -1,
    };
  }

  restore(data) {
    if (!data || !Array.isArray(data.queue)) return false;
    const queue = data.queue.filter((t) => t && t.id && t.title).slice(0, 300);
    if (!queue.length) return false;
    this.queue = queue;
    this.index = clamp(Number(data.index) || 0, 0, queue.length - 1);
    this.context = data.context || null;
    this._extending = null;
    this._extendTerminated = false;
    this._waitingMore = false;
    this.volume = clamp(Number(data.volume ?? 0.85), 0, 1);
    this.muted = Boolean(data.muted);
    this.shuffle = Boolean(data.shuffle);
    this.repeat = REPEAT_MODES.includes(data.repeat) ? data.repeat : 'off';

    if (this.shuffle) {
      const order = Array.isArray(data.shuffleOrder) ? data.shuffleOrder : null;
      const validOrder =
        order &&
        order.length === this.queue.length &&
        order.every((v) => Number.isInteger(v) && v >= 0 && v < this.queue.length) &&
        new Set(order).size === this.queue.length;
      if (validOrder) {
        this._shuffleOrder = order.slice();
        const pos = this._shuffleOrder.indexOf(this.index);
        this._shufflePos = pos >= 0 ? pos : 0;
      } else {
        this._resetShuffleOrder(this.index);
      }
    } else {
      this._shuffleOrder = null;
      this._shufflePos = -1;
    }

    const track = this.current;
    this.durationMs = track.durationMs || 0;
    this.currentTimeMs = clamp(Number(data.currentTimeMs) || 0, 0, Math.max(0, this.durationMs - 500));
    this.audio.volume = this.volume;
    this.audio.muted = this.muted;
    this._pendingSeekMs = this.currentTimeMs > 500 ? this.currentTimeMs : null;
    this._updateMediaSessionMetadata(track);
    this.onTrackChanged(track, 'restore');
    this._emit();
    this._emitTime();
    this._maybePrefetchMore();
    return true;
  }
}