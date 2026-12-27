import { icon } from './icons.js';
import { esc, coverMarkup, plural, totalTracksLabel, todayLabel, greetingByHour, formatTime } from './util.js';
import {
  trackListMarkup,
  cardMarkup,
  colHeadMarkup,
  skeletonHome,
  skeletonCollection,
  skeletonLiked,
  skeletonGrid,
  skeletonRows,
  skeletonCards,
  skeletonArtist,
  stateBox,
  welcomeMarkup,
  settingsMarkup,
  updaterStatusMarkup,
  tokenHelpMarkup,
} from './markup.js';

/* ─────────────────────────── Вспомогательное ───────────────── */

function plain(value) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTokenInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { accessToken: '', refreshToken: '' };
  if (/(?:^|[#?&\s])(access_token|refresh_token)=/.test(text)) {
    const hash = text.indexOf('#');
    const q = text.indexOf('?');
    let qs = text;
    if (hash >= 0) qs = text.slice(hash + 1);
    else if (q >= 0) qs = text.slice(q + 1);
    let accessToken = '';
    let refreshToken = '';
    try {
      const params = new URLSearchParams(qs);
      accessToken = params.get('access_token') || '';
      refreshToken = params.get('refresh_token') || '';
    } catch {
      /* попробуем регуляркой */
    }
    if (!accessToken) {
      const m = text.match(/access_token=([^&#\s]+)/);
      if (m) accessToken = m[1];
    }
    if (!refreshToken) {
      const m = text.match(/refresh_token=([^&#\s]+)/);
      if (m) refreshToken = m[1];
    }
    try {
      accessToken = decodeURIComponent(accessToken);
      refreshToken = decodeURIComponent(refreshToken);
    } catch {
      /* ignore */
    }
    return { accessToken: accessToken.trim(), refreshToken: refreshToken.trim() };
  }
  return { accessToken: text, refreshToken: '' };
}

function netIcon(err) {
  return err && (err.code === 'NETWORK' || err.code === 'TIMEOUT') ? 'wifiOff' : 'alert';
}

function isAuthErr(err) {
  return Boolean(err && (err.code === 'AUTH_EXPIRED' || err.code === 'AUTH_REQUIRED'));
}

function rowNavTools() {
  return `<button class="row-nav" type="button" data-scroll="prev" aria-label="Прокрутить назад">${icon('chevronLeft', 16)}</button>
    <button class="row-nav" type="button" data-scroll="next" aria-label="Прокрутить вперёд">${icon('chevronRight', 16)}</button>`;
}

function sectionMarkup(title, body, tools = '') {
  return `<section class="section">
    <div class="section-head">
      <h2 class="section-title">${esc(title)}</h2>
      ${tools ? `<div class="section-tools">${tools}</div>` : ''}
    </div>
    ${body}
  </section>`;
}

function bindRowScroll(root) {
  root.querySelectorAll('[data-scroll]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const row = btn.closest('.section')?.querySelector('.h-row');
      if (!row) return;
      const dir = btn.dataset.scroll === 'prev' ? -1 : 1;
      row.scrollBy({ left: dir * Math.round(row.clientWidth * 0.85), behavior: 'smooth' });
    });
  });
}

function formatCount(value) {
  const n = Number(value) || 0;
  if (!n) return '';
  try {
    return new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
}

function waveCardMarkup(active = false) {
  const heights = [26, 44, 32, 62, 38, 76, 52, 88, 60, 96, 68, 84, 54, 72, 42, 58, 34, 46, 28, 40];
  const bars = heights.map((h, i) => `<i style="--i:${i};--h:${h}px"></i>`).join('');
  const label = active ? 'Включить заново' : 'Включить волну';
  const status = active ? 'Волна в эфире — следующие треки подберутся сами' : 'Настроение и вкус — в одном потоке';
  return `<section class="wave-card${active ? ' is-active' : ''}" aria-label="Моя волна">
    <div class="wave-copy">
      <span class="chip wave-chip">${icon('wave', 14)}<span>Персональное радио</span></span>
      <h2 class="wave-title">Моя волна</h2>
      <p class="wave-desc">Бесконечный поток треков, подобранный под ваш вкус. Включите — и волна подхватит.</p>
      <div class="wave-actions">
        <button class="btn btn-primary btn-lg wave-play" type="button" data-wave-play>${icon(active ? 'wave' : 'play', 19)}<span>${label}</span></button>
        <span class="wave-status" data-wave-status role="status">${status}</span>
      </div>
    </div>
    <div class="wave-visual" aria-hidden="true">
      <div class="wave-bars">${bars}</div>
      <span class="wave-disc">${icon('wave', 44)}</span>
    </div>
  </section>`;
}

/* ─────────────────────────── Форма токена ─────────────────── */

function bindTokenForm(app, { formId, inputId, errorId, submitId, okId = null, onSuccess }) {
  const form = document.getElementById(formId);
  if (!form) return;
  const input = document.getElementById(inputId);
  const errEl = document.getElementById(errorId);
  const okEl = okId ? document.getElementById(okId) : null;
  const btn = document.getElementById(submitId);
  const btnHtml = btn ? btn.innerHTML : '';
  let busy = false;

  const showError = (message) => {
    if (!errEl) return;
    errEl.innerHTML = `${icon('alert', 16)}<span>${esc(message)}</span>`;
    errEl.classList.remove('hidden');
    if (okEl) okEl.classList.add('hidden');
    input?.focus();
  };
  const clearMessages = () => {
    errEl?.classList.add('hidden');
    okEl?.classList.add('hidden');
  };

  input?.addEventListener('input', clearMessages);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    clearMessages();
    const parsed = parseTokenInput(input.value);
    if (!parsed.accessToken) {
      showError('Вставьте access token или ссылку, на которую перенаправил Яндекс.');
      return;
    }
    const refreshField = form.querySelector('#settings-refresh');
    const refreshToken = parsed.refreshToken || (refreshField ? refreshField.value.trim() : '');
    busy = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.innerHTML = `${icon('loader', 18, 'spin')}<span>Проверяем…</span>`;
    }
    try {
      const res = await app.saveToken(parsed.accessToken, refreshToken);
      busy = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.innerHTML = btnHtml;
      }
      if (okEl) {
        okEl.innerHTML = `${icon('check', 16)}<span>Токен принят — аккаунт подключён.</span>`;
        okEl.classList.remove('hidden');
      }
      if (input) input.value = '';
      if (refreshField) refreshField.value = '';
      if (onSuccess) onSuccess(res);
    } catch (err) {
      busy = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.innerHTML = btnHtml;
      }
      const message =
        err && err.code === 'NETWORK'
          ? 'Нет связи с Яндекс Музыкой. Проверьте интернет и попробуйте ещё раз.'
          : (err && err.message) || 'Не удалось сохранить токен. Попробуйте ещё раз.';
      showError(message);
    }
  });
}

/* ─────────────────────────── Страницы ─────────────────────── */

export function createPages(app) {
  /* ── Главная ─────────────────────────────────────────────── */
  async function renderHome(route, seq) {
    if (app.state.home && app.state.home.data) {
      paintHome(app.state.home.data);
      return;
    }
    app.view.innerHTML = skeletonHome();
    try {
      const data = await app.ensureHome();
      if (!app.isActive(seq)) return;
      paintHome(data);
    } catch (err) {
      if (!app.isActive(seq) || isAuthErr(err)) return;
      app.view.innerHTML = `<div class="page">${stateBox({
        iconName: netIcon(err),
        title: 'Не удалось загрузить главную',
        text: err.message,
        retry: true,
      })}</div>`;
    }
  }

  function paintHome(data) {
    const chart = data.chart;
    const albums = Array.isArray(data.albums) ? data.albums : [];
    const playlists = Array.isArray(data.playlists) ? data.playlists : [];
    const chartTracks = chart && Array.isArray(chart.tracks) ? chart.tracks : [];
    const top = chartTracks.slice(0, 8);
    const heroCover = (chart && chart.cover) || top[0]?.coverLarge || top[0]?.cover || '';
    const acc = app.state.account || {};
    const name = acc.firstName || acc.name || 'друг';

    app.setPageCover(heroCover);

    const hero = chart
      ? `<section class="chart-hero" style="--hero-cover:url('${esc(heroCover)}')">
          <div class="chart-hero-copy">
            <span class="chip"><span class="chip-accent">${icon('flame', 14)}</span>Яндекс Музыка · Чарт</span>
            <h2 class="chart-hero-title">Чарт недели</h2>
            <p class="chart-hero-desc">Самые прослушиваемые треки прямо сейчас. Слушайте, пока они на вершине.</p>
            <div class="hero-actions">
              <button class="btn btn-primary btn-lg" type="button" id="hero-play">${icon('play', 19)}<span>Слушать чарт</span></button>
              <button class="btn btn-glass btn-lg" type="button" data-go-chart><span>Весь чарт</span>${icon('arrowRight', 17)}</button>
            </div>
          </div>
          <div class="chart-hero-art" aria-hidden="true">
            <span class="hero-art-disc"></span>
            <div class="hero-art">${coverMarkup(heroCover, { alt: '', fallback: 'Чарт недели', eager: true })}</div>
          </div>
        </section>`
      : '';

    const albumsSection = albums.length
      ? sectionMarkup('Новые релизы', `<div class="h-row">${albums.map(cardMarkup).join('')}</div>`, rowNavTools())
      : '';
    const playlistsSection = playlists.length
      ? sectionMarkup('Новые плейлисты', `<div class="h-row">${playlists.map(cardMarkup).join('')}</div>`, rowNavTools())
      : '';
    const chartSection = top.length
      ? sectionMarkup(
          'Чарт недели',
          `<div class="list-card">${trackListMarkup('home-chart', top, { chart: true, showAlbum: true, likedIds: app.state.likes.ids })}</div>`,
          `<button class="link-btn" type="button" data-go-chart><span>Весь чарт</span>${icon('arrowRight', 15)}</button>`
        )
      : '';

    app.view.innerHTML = `<div class="page home-page">
      <div class="home-head">
        <div>
          <div class="eyebrow">${esc(todayLabel())}</div>
          <h1 class="display">${esc(greetingByHour())}, <span class="grad">${esc(name)}</span></h1>
        </div>
        <button class="btn btn-glass btn-sm" type="button" id="home-refresh" title="Обновить подборки">${icon('refresh', 15)}<span>Обновить</span></button>
      </div>
      ${waveCardMarkup(Boolean(app.isWaveActive()))}
      ${hero}
      ${albumsSection}
      ${playlistsSection}
      ${chartSection}
    </div>`;

    if (chartTracks.length) {
      // в списке отрисованы только 8 треков, но контекст воспроизведения — весь чарт
      app.patchList({
        key: 'home-chart',
        tracks: chartTracks,
        context: { type: 'chart', id: 'chart', title: 'Чарт недели', cover: heroCover },
      });
    }

    bindRowScroll(app.view);

    const refreshBtn = document.getElementById('home-refresh');
    refreshBtn?.addEventListener('click', async () => {
      if (refreshBtn.disabled) return;
      refreshBtn.disabled = true;
      refreshBtn.classList.add('is-loading');
      const old = refreshBtn.innerHTML;
      refreshBtn.innerHTML = `${icon('loader', 15, 'spin')}<span>Обновляем…</span>`;
      try {
        const fresh = await app.ensureHome(true);
        if (app.currentRoute()?.name !== 'home') return;
        paintHome(fresh);
        app.toast('Подборки обновлены', { type: 'ok' });
      } catch (err) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('is-loading');
        refreshBtn.innerHTML = old;
        app.toast(err.message || 'Не удалось обновить подборки', { type: 'error' });
      }
    });

    app.view.querySelectorAll('[data-go-chart]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        app.navigate({ name: 'collection', type: 'chart' });
      });
    });

    document.getElementById('hero-play')?.addEventListener('click', () => {
      if (!chartTracks.length) return;
      app.player.playCollection(chartTracks, 0, { type: 'chart', id: 'chart', title: 'Чарт недели', cover: heroCover });
    });

    const waveBtn = app.view.querySelector('[data-wave-play]');
    const waveStatus = app.view.querySelector('[data-wave-status]');
    waveBtn?.addEventListener('click', async () => {
      if (waveBtn.disabled) return;
      waveBtn.disabled = true;
      waveBtn.classList.add('is-loading');
      const old = waveBtn.innerHTML;
      waveBtn.innerHTML = `${icon('loader', 19, 'spin')}<span>Настраиваем волну…</span>`;
      if (waveStatus) {
        waveStatus.classList.remove('is-error');
        waveStatus.textContent = 'Ищем треки под ваш вкус…';
      }
      try {
        const res = await app.startWave();
        if (app.currentRoute()?.name !== 'home') return;
        waveBtn.disabled = false;
        waveBtn.classList.remove('is-loading');
        waveBtn.innerHTML = `${icon('wave', 19)}<span>Включить заново</span>`;
        waveBtn.closest('.wave-card')?.classList.add('is-active');
        if (waveStatus) {
          waveStatus.classList.remove('is-error');
          waveStatus.textContent = 'Волна в эфире — следующие треки подберутся сами';
        }
      } catch (err) {
        if (app.currentRoute()?.name !== 'home') {
          app.toast(err.message || 'Не удалось запустить волну. Попробуйте ещё раз.', { type: 'error', title: 'Моя волна' });
          return;
        }
        waveBtn.disabled = false;
        waveBtn.classList.remove('is-loading');
        waveBtn.innerHTML = old;
        waveBtn.closest('.wave-card')?.classList.remove('is-active');
        if (waveStatus) {
          waveStatus.textContent = err.message || 'Не удалось запустить волну. Попробуйте ещё раз.';
          waveStatus.classList.add('is-error');
        }
      }
    });
  }

  /* ── Поиск ───────────────────────────────────────────────── */
  async function renderSearch(route, seq) {
    app.setPageCover('');

    const initialQuery = String(route.query || '');
    app.view.innerHTML = `<div class="page search-page">
      <div class="search-head">
        <div class="eyebrow">${icon('search', 14)} Поиск</div>
        <h1 class="display">Что послушаем?</h1>
        <div class="search-box">
          ${icon('search', 22, 'search-ico')}
          <input class="search-input" id="search-input" type="text" placeholder="Треки, альбомы, плейлисты, исполнители" value="${esc(initialQuery)}" autocomplete="off" spellcheck="false" autocapitalize="off" aria-label="Поиск">
          <button class="icon-btn search-clear" id="search-clear" type="button" aria-label="Очистить" title="Очистить">${icon('x', 18)}</button>
        </div>
      </div>
      <div id="search-results"></div>
    </div>`;

    const input = document.getElementById('search-input');
    const clearBtn = document.getElementById('search-clear');
    const results = document.getElementById('search-results');
    const s = {
      seq: 0,
      page: 0,
      total: 0,
      tracks: [],
      albums: [],
      playlists: [],
      artists: [],
      busy: false,
      failed: null,
      debounce: null,
    };

    const CHIPS = ['Скриптонит', 'Молчат Дома', 'Ленинград', 'Billie Eilish', 'Macan', 'Земфира'];

    const updateClear = () => clearBtn.classList.toggle('is-visible', input.value.length > 0);

    const renderIdle = () => {
      results.innerHTML = `<div class="search-empty">
        <h2>Найдите что-нибудь по вкусу</h2>
        <p>Введите название трека, альбома, плейлиста или имя исполнителя. Например:</p>
        <div class="search-chips">${CHIPS.map((c) => `<button class="search-chip" type="button" data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </div>`;
    };

    const opts = () => ({ showCover: true, showAlbum: false, showChart: false });

    const renderResults = () => {
      const q = input.value.trim();
      const parts = [];
      if (!s.tracks.length && !s.albums.length && !s.playlists.length && !s.artists.length) {
        results.innerHTML = stateBox({
          iconName: 'search',
          title: 'Ничего не нашлось',
          text: `По запросу «${q}» ничего нет. Проверьте раскладку клавиатуры или попробуйте другие слова.`,
          retry: false,
        });
        return;
      }
      if (s.artists.length) {
        parts.push(`<section class="search-section">
          <div class="section-head"><h2 class="section-title">Исполнители</h2></div>
          <div class="h-row artists-row">${s.artists.map(cardMarkup).join('')}</div>
        </section>`);
      }
      if (s.albums.length) {
        parts.push(`<section class="search-section">
          <div class="section-head"><h2 class="section-title">Альбомы</h2></div>
          <div class="h-row">${s.albums.map(cardMarkup).join('')}</div>
        </section>`);
      }
      if (s.playlists.length) {
        parts.push(`<section class="search-section">
          <div class="section-head"><h2 class="section-title">Плейлисты</h2></div>
          <div class="h-row">${s.playlists.map(cardMarkup).join('')}</div>
        </section>`);
      }
      if (s.tracks.length) {
        const more = s.tracks.length < s.total;
        parts.push(`<section class="search-section">
          <div class="section-head"><h2 class="section-title">Треки <span class="muted" style="font-family:var(--font);font-size:13px;font-weight:650;margin-left:6px">${s.total}</span></h2></div>
          <div class="list-card">
            ${trackListMarkup('search-tracks', s.tracks, { showCover: true, showAlbum: false, likedIds: app.state.likes.ids })}
            ${more ? `<div class="track-list-foot"><button class="btn btn-glass btn-sm" type="button" id="search-more">${icon('plus', 15)}<span>Показать ещё</span></button></div>` : ''}
          </div>
        </section>`);
      }
      results.innerHTML = parts.join('');
      app.patchList({
        key: 'search-tracks',
        tracks: s.tracks,
        context: { type: 'search', title: `Поиск: ${q}` },
      });
    };

    const run = async (rawQuery, { more = false } = {}) => {
      const query = String(rawQuery || '').trim();
      route.query = query;
      app.persistRoute();
      const my = ++s.seq;
      s.failed = null;

      if (!query) {
        s.page = 0;
        s.total = 0;
        s.tracks = [];
        s.albums = [];
        s.playlists = [];
        s.artists = [];
        renderIdle();
        return;
      }

      const nextPage = more ? s.page + 1 : 0;
      if (!more) {
        s.page = 0;
        s.total = 0;
        s.tracks = [];
        s.albums = [];
        s.playlists = [];
        s.artists = [];
        results.innerHTML = `<div class="search-loading">${skeletonRows(6, true)}</div>`;
      } else {
        const moreBtn = document.getElementById('search-more');
        if (moreBtn) {
          moreBtn.disabled = true;
          moreBtn.classList.add('is-loading');
          moreBtn.innerHTML = `${icon('loader', 15, 'spin')}<span>Загружаем…</span>`;
        }
      }
      s.busy = true;
      try {
        const res = await app.api.search({ query, page: nextPage });
        if (my !== s.seq || !app.isActive(seq)) return;
        s.busy = false;
        if (more) {
          s.page = nextPage;
          const seen = new Set(s.tracks.map((t) => t.id));
          for (const t of res.tracks || []) {
            if (!seen.has(t.id)) {
              seen.add(t.id);
              s.tracks.push(t);
            }
          }
          s.total = Number(res.total) || s.total;
        } else {
          s.page = 0;
          s.tracks = res.tracks || [];
          s.albums = res.albums || [];
          s.playlists = res.playlists || [];
          s.artists = res.artists || [];
          s.total = Number(res.total) || s.tracks.length;
        }
        renderResults();
      } catch (err) {
        if (my !== s.seq || !app.isActive(seq)) return;
        s.busy = false;
        if (isAuthErr(err)) return;
        s.failed = { more };
        results.innerHTML = stateBox({
          iconName: netIcon(err),
          title: 'Поиск не удался',
          text: err.message,
          retry: true,
        });
      }
    };

    const schedule = () => {
      clearTimeout(s.debounce);
      s.debounce = setTimeout(() => run(input.value), 360);
    };

    input.addEventListener('input', () => {
      updateClear();
      schedule();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(s.debounce);
        run(input.value);
      }
    });
    clearBtn.addEventListener('click', () => {
      input.value = '';
      updateClear();
      clearTimeout(s.debounce);
      run('');
      input.focus();
    });

    results.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-chip]');
      if (chip) {
        clearTimeout(s.debounce);
        app.navigate({ name: 'search', query: chip.dataset.chip });
        return;
      }
      const moreBtn = e.target.closest('#search-more');
      if (moreBtn) {
        if (!moreBtn.disabled) run(input.value, { more: true });
        return;
      }
      const retry = e.target.closest('[data-retry]');
      if (retry) {
        const more = Boolean(s.failed && s.failed.more);
        run(input.value, { more });
      }
    });

    updateClear();
    if (initialQuery.trim()) {
      run(initialQuery);
    } else {
      renderIdle();
      input.focus({ preventScroll: true });
    }
  }

  /* ── Мне нравится ────────────────────────────────────────── */
  async function renderLiked(route, seq) {
    if (!app.state.likes.loaded) {
      app.view.innerHTML = skeletonLiked();
      try {
        await app.ensureLikes();
      } catch (err) {
        if (!app.isActive(seq) || isAuthErr(err)) return;
        app.view.innerHTML = `<div class="page">${stateBox({
          iconName: netIcon(err),
          title: 'Не удалось загрузить любимые треки',
          text: err.message,
          retry: true,
        })}</div>`;
        return;
      }
    }
    if (!app.isActive(seq)) return;
    paintLiked();
  }

  function paintLiked() {
    const tracks = app.state.likes.tracks || [];
    app.setPageCover('');
    const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);
    const head = (withActions) => `<header class="liked-head">
      <div class="liked-art">${icon('heartFilled', 96)}</div>
      <div class="liked-info">
        <div class="eyebrow col-type" style="color:var(--text-3)">Коллекция</div>
        <h1 class="col-title">Мне нравится</h1>
        <div class="col-meta">${tracks.length ? totalTracksLabel(tracks.length, totalMs) : 'Пока без треков'}</div>
        ${withActions ? `<div class="col-actions">
          <button class="btn btn-primary btn-lg" type="button" data-col-play="liked">${icon('play', 19)}<span>Слушать</span></button>
          <button class="btn btn-glass btn-lg" type="button" data-col-shuffle="liked">${icon('shuffle', 18)}<span>Перемешать</span></button>
        </div>` : ''}
      </div>
    </header>`;

    if (!tracks.length) {
      app.view.innerHTML = `<div class="page">${head(false)}${stateBox({
        iconName: 'heart',
        title: 'Здесь пока пусто',
        text: 'Ставьте сердца трекам — они появятся в этой коллекции и синхронизируются с Яндекс Музыкой.',
        retry: false,
      })}</div>`;
      return;
    }

    app.view.innerHTML = `<div class="page">
      ${head(true)}
      <div class="list-card">${trackListMarkup('liked', tracks, { showCover: true, showAlbum: false, likedIds: app.state.likes.ids })}</div>
    </div>`;
    app.registerList('liked', tracks, { type: 'likes', id: 'liked', title: 'Мне нравится' });
  }

  /* ── Мои плейлисты ───────────────────────────────────────── */
  async function renderPlaylists(route, seq) {
    app.setPageCover('');
    let items;
    if (!app.state.playlists.loaded) {
      app.view.innerHTML = skeletonGrid();
      try {
        items = await app.ensurePlaylists();
      } catch (err) {
        if (!app.isActive(seq) || isAuthErr(err)) return;
        app.view.innerHTML = `<div class="page">${stateBox({
          iconName: netIcon(err),
          title: 'Не удалось загрузить плейлисты',
          text: err.message,
          retry: true,
        })}</div>`;
        return;
      }
    } else {
      items = app.state.playlists.items;
    }
    if (!app.isActive(seq)) return;

    const head = `<div class="home-head">
      <div>
        <div class="eyebrow">${icon('listMusic', 14)} Коллекция</div>
        <h1 class="display" style="margin-top:10px">Мои плейлисты</h1>
        <p class="home-date">${items.length ? `${items.length} ${plural(items.length, 'плейлист', 'плейлиста', 'плейлистов')} из вашего аккаунта` : 'Плейлисты из Яндекс Музыки'}</p>
      </div>
      <div class="home-actions">
        <button class="btn btn-primary btn-sm" type="button" id="pl-create-open" title="Создать новый плейлист">${icon('plus', 15)}<span>Создать плейлист</span></button>
        <button class="btn btn-glass btn-sm" type="button" id="pl-refresh" title="Обновить список">${icon('refresh', 15)}<span>Обновить</span></button>
      </div>
    </div>`;

    if (!items.length) {
      app.view.innerHTML = `<div class="page">${head}${stateBox({
        iconName: 'listMusic',
        title: 'Плейлистов пока нет',
        text: 'Создайте плейлист в Яндекс Музыке — он появится здесь автоматически.',
        retry: false,
      })}</div>`;
    } else {
      app.view.innerHTML = `<div class="page">${head}<div class="cards-grid">${items.map(cardMarkup).join('')}</div></div>`;
    }

    document.getElementById('pl-create-open')?.addEventListener('click', () => app.createPlaylist());
    document.getElementById('pl-refresh')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.innerHTML = `${icon('loader', 15, 'spin')}<span>Обновляем…</span>`;
      try {
        await app.ensurePlaylists(true);
        if (app.currentRoute()?.name !== 'playlists') return;
        app.rerender();
      } catch (err) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.innerHTML = `${icon('refresh', 15)}<span>Обновить</span>`;
        app.toast(err.message || 'Не удалось обновить плейлисты', { type: 'error' });
      }
    });
  }

  /* ── Плейлист / альбом / чарт ────────────────────────────── */
  async function renderCollection(route, seq) {
    app.view.innerHTML = skeletonCollection();
    let col;
    try {
      if (route.type === 'chart') {
        col = await app.ensureChart();
      } else if (route.type === 'album') {
        col = await app.api.album(route.id);
      } else if (route.type === 'playlist') {
        col = await app.api.playlist({ uid: route.uid, kind: route.kind });
      } else {
        throw new Error('Неизвестный тип коллекции.');
      }
    } catch (err) {
      if (!app.isActive(seq) || isAuthErr(err)) return;
      app.view.innerHTML = `<div class="page">${stateBox({
        iconName: netIcon(err),
        title: 'Не удалось открыть',
        text: err.message,
        retry: true,
      })}</div>`;
      return;
    }
    if (!app.isActive(seq)) return;
    paintCollection(route, col);
  }

  function paintCollection(route, col) {
    const tracks = Array.isArray(col.tracks) ? col.tracks : [];
    const cover = col.coverLarge || col.cover || '';
    const type = col.type || route.type;
    const key = `col:${type}:${type === 'playlist' ? `${col.uid}:${col.kind}` : col.id || 'chart'}`;
    app.setPageCover(cover);

    let eyebrow = 'Коллекция';
    let subHtml = '';
    let meta = '';
    let desc = plain(col.description || '');

    if (type === 'album') {
      eyebrow = col.year ? `Альбом · ${col.year}` : 'Альбом';
      const artists = Array.isArray(col.artists) ? col.artists : [];
      if (artists.length) {
        subHtml = artists
          .map(
            (a) =>
              `<button class="col-artist-link" type="button"${a.id ? ` data-artist-id="${esc(a.id)}"` : ''} data-artist-name="${esc(a.name)}">${esc(a.name)}</button>`
          )
          .join('<span class="dot"></span>');
      } else {
        subHtml = `<span>${esc(col.subtitle || 'Альбом')}</span>`;
      }
      const bits = [];
      if (col.genre) bits.push(col.genre);
      bits.push(totalTracksLabel(tracks.length, col.durationMs || tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0)));
      meta = bits.join(' · ');
      desc = '';
    } else if (type === 'playlist') {
      eyebrow = 'Плейлист';
      if (col.ownerName) subHtml = `<span>${esc(col.ownerName)}</span>`;
      meta = totalTracksLabel(
        tracks.length,
        col.durationMs || tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0)
      );
    } else {
      eyebrow = 'Чарт недели';
      meta = totalTracksLabel(tracks.length, col.durationMs || tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0));
      desc = 'Самые прослушиваемые треки прямо сейчас. Обновляется каждый день.';
    }

    const listKey = tracks.length ? key : '';
    const ownPlaylist =
      type === 'playlist' &&
      Boolean(app.state.account?.uid) &&
      String(col.uid ?? route.uid) === String(app.state.account.uid);

    app.view.innerHTML = `<div class="page collection-page">
      ${colHeadMarkup({
        eyebrow,
        title: col.title || 'Без названия',
        coverUrl: cover,
        subHtml,
        description: desc,
        meta,
        empty: !tracks.length,
        listKey,
        manage: ownPlaylist,
      })}
      ${
        tracks.length
          ? `<div class="list-card">${trackListMarkup(key, tracks, {
              chart: type === 'chart',
              showAlbum: type !== 'chart',
              likedIds: app.state.likes.ids,
            })}</div>`
          : stateBox({
              iconName: 'music',
              title: 'Здесь пока нет треков',
              text: 'В этой коллекции пока нечего слушать. Загляните в другие разделы.',
              retry: false,
            })
      }
    </div>`;

    if (tracks.length) {
      app.registerList(key, tracks, {
        type,
        id: type === 'playlist' ? `${col.uid}:${col.kind}` : col.id || 'chart',
        uid: col.uid,
        kind: col.kind,
        title: col.title || 'Коллекция',
        cover,
      });
    }
  }

  /* ── Исполнитель ─────────────────────────────────────────── */
  async function renderArtist(route, seq) {
    app.view.innerHTML = skeletonArtist();
    let artist;
    try {
      artist = await app.api.artist(route.id);
    } catch (err) {
      if (!app.isActive(seq) || isAuthErr(err)) return;
      app.view.innerHTML = `<div class="page">${stateBox({
        iconName: netIcon(err),
        title: 'Не удалось открыть исполнителя',
        text: err.message,
        retry: true,
      })}</div>`;
      return;
    }
    if (!app.isActive(seq)) return;
    if (artist && artist.name) app.syncRouteTitle?.(artist.name);
    paintArtist(artist);
  }

  function paintArtist(artist) {
    const popular = Array.isArray(artist.popularTracks) ? artist.popularTracks : [];
    const albums = Array.isArray(artist.albums) ? artist.albums : [];
    const playlists = Array.isArray(artist.playlists) ? artist.playlists : [];
    const similar = Array.isArray(artist.similar) ? artist.similar : [];
    const genres = Array.isArray(artist.genres) ? artist.genres : [];
    const cover = artist.coverLarge || artist.cover || '';
    app.setPageCover(cover);

    const metaBits = [];
    if (artist.listeners) metaBits.push(`${formatCount(artist.listeners)} слушателей в месяц`);
    if (artist.listenersDelta > 0) metaBits.push(`+${formatCount(artist.listenersDelta)} за месяц`);
    if (artist.counts?.tracks) metaBits.push(`${artist.counts.tracks} ${plural(artist.counts.tracks, 'трек', 'трека', 'треков')}`);
    if (artist.counts?.albums) metaBits.push(`${artist.counts.albums} ${plural(artist.counts.albums, 'альбом', 'альбома', 'альбомов')}`);

    const ctx = { type: 'artist', id: artist.id, title: artist.name, cover };
    const head = `<header class="artist-head">
      <div class="artist-art-wrap">
        <div class="artist-art">${coverMarkup(cover, { alt: artist.name, fallback: artist.name, eager: true })}</div>
      </div>
      <div class="artist-info">
        <div class="eyebrow col-type">${icon('user', 13)} Исполнитель</div>
        <h1 class="col-title artist-title">${esc(artist.name)}</h1>
        ${genres.length ? `<div class="artist-genres">${genres.map((g) => `<span class="chip artist-genre">${esc(g)}</span>`).join('')}</div>` : ''}
        ${metaBits.length ? `<div class="col-meta artist-meta">${esc(metaBits.join(' · '))}</div>` : ''}
        ${artist.description ? `<p class="artist-desc">${esc(artist.description)}</p>` : ''}
        <div class="col-actions">
          <button class="btn btn-primary btn-lg" type="button" data-artist-play ${popular.length ? '' : 'disabled'}>${icon('play', 19)}<span>Слушать</span></button>
          <button class="btn btn-glass btn-lg" type="button" data-artist-shuffle ${popular.length ? '' : 'disabled'}>${icon('shuffle', 18)}<span>Перемешать</span></button>
          <button class="btn btn-glass btn-lg" type="button" data-artist-wave>${icon('wave', 19)}<span>Волна</span></button>
        </div>
      </div>
    </header>`;

    const sections = [];
    if (popular.length) {
      sections.push(
        sectionMarkup(
          'Популярные треки',
          `<div class="list-card">${trackListMarkup('artist-popular', popular, {
            showCover: true,
            showAlbum: false,
            likedIds: app.state.likes.ids,
          })}</div>`
        )
      );
    }
    if (albums.length) {
      sections.push(sectionMarkup('Альбомы и синглы', `<div class="h-row">${albums.map(cardMarkup).join('')}</div>`, rowNavTools()));
    }
    if (playlists.length) {
      sections.push(sectionMarkup('Плейлисты исполнителя', `<div class="h-row">${playlists.map(cardMarkup).join('')}</div>`, rowNavTools()));
    }
    if (similar.length) {
      sections.push(sectionMarkup('Похожие исполнители', `<div class="h-row artists-row">${similar.map(cardMarkup).join('')}</div>`, rowNavTools()));
    }

    app.view.innerHTML = `<div class="page artist-page">
      ${head}
      ${sections.length ? sections.join('') : stateBox({
        iconName: 'music',
        title: 'Пока ничего нет',
        text: 'У этого исполнителя пока нет треков и релизов в Яндекс Музыке.',
        retry: false,
      })}
    </div>`;

    if (popular.length) app.registerList('artist-popular', popular, ctx);
    bindRowScroll(app.view);

    const playPopular = (shuffle) => {
      if (!popular.length) return;
      if (shuffle) {
        app.player.shuffle = true;
        app.player.playCollection(popular, 0, ctx, { shuffleStart: true });
      } else {
        app.player.playCollection(popular, 0, ctx);
      }
    };
    app.view.querySelector('[data-artist-play]')?.addEventListener('click', () => playPopular(false));
    app.view.querySelector('[data-artist-shuffle]')?.addEventListener('click', () => playPopular(true));
    const waveBtn = app.view.querySelector('[data-artist-wave]');
    waveBtn?.addEventListener('click', async () => {
      if (waveBtn.disabled) return;
      const old = waveBtn.innerHTML;
      waveBtn.disabled = true;
      waveBtn.classList.add('is-loading');
      waveBtn.innerHTML = `${icon('loader', 18, 'spin')}<span>Настраиваем волну…</span>`;
      try {
        await app.startWave({ seed: `artist:${artist.id}`, title: `Волна от исполнителя ${artist.name}`.trim() });
        app.toast(`Волна от исполнителя ${artist.name} запущена`, { type: 'ok' });
      } catch (err) {
        if (err?.code !== 'AUTH_EXPIRED' && err?.code !== 'AUTH_REQUIRED') {
          const msg =
            err?.code === 'UNAVAILABLE'
              ? 'По этому исполнителю не удалось собрать волну. Попробуйте другого.'
              : err?.message || 'Не удалось запустить волну по исполнителю.';
          app.toast(msg, { type: 'error', title: 'Волна' });
        }
      } finally {
        waveBtn.disabled = false;
        waveBtn.classList.remove('is-loading');
        waveBtn.innerHTML = old;
      }
    });
  }

  /* ── Экран подключения ───────────────────────────────────── */
  function renderWelcome({ message = '', expired = false } = {}) {
    app.setPageCover('');
    app.view.innerHTML = welcomeMarkup({ message, expired });
    bindTokenForm(app, {
      formId: 'welcome-form',
      inputId: 'welcome-token',
      errorId: 'welcome-error',
      submitId: 'welcome-submit',
      onSuccess: (res) => app.afterLogin(res, { source: 'welcome' }),
    });
    if (expired) {
      const el = document.getElementById('welcome-token');
      el?.focus({ preventScroll: true });
    }
  }

  /* ── Настройки ───────────────────────────────────────────── */
  async function openSettings() {
    let info = {};
    try {
      info = await app.api.appInfo();
    } catch {
      /* не критично */
    }
    let updater = null;
    try {
      updater = await app.api.updater.state();
    } catch {
      /* карточка обновлений просто останется в исходном состоянии */
    }
    const st = app.state;
    const s = st.settings || {};
    const orbNow = app.orbOptions ? app.orbOptions() : { pulse: 0.4, sensitivity: 1, amplitude: 1, thickness: 1 };
    let offUpdater = () => {};
    const html = `<div class="modal-backdrop" data-action="modal-close"></div>${settingsMarkup({
      connected: st.connected,
      account: st.account,
      tokenTail: st.tokenTail || '',
      hasRefresh: st.hasRefresh,
      info: info || {},
      visualizer: s.visualizer !== false,
      orbWaves: s.orbWaves !== false,
      orb: {
        pulse: s.orbPulse != null ? s.orbPulse : 40,
        sensitivity: s.orbSensitivity != null ? s.orbSensitivity : 1,
        amplitude: s.orbAmplitude != null ? s.orbAmplitude : 1,
        thickness: s.orbThickness != null ? s.orbThickness : 1,
      },
      closeToTray: s.closeToTray !== false,
      updater,
    })}`;
    app.showModal(html, () => offUpdater());

    const optViz = document.getElementById('opt-visualizer');
    optViz?.addEventListener('change', () => {
      app.setVisualizer(Boolean(optViz.checked));
    });

    const optOrbWaves = document.getElementById('opt-orb-waves');
    optOrbWaves?.addEventListener('change', () => {
      app.setOrbWaves(Boolean(optOrbWaves.checked));
    });

    /* ── волны и пульс: ползунки применяются сразу ── */
    const orbInputs = Array.from(document.querySelectorAll('[data-orb-opt]'));
    const orbKey = (opt) => `orb${opt.charAt(0).toUpperCase()}${opt.slice(1)}`;
    const orbFormat = (opt, val) => {
      const n = Number(val);
      return opt === 'pulse' ? `×${(1 + n / 100).toFixed(2)}` : `×${n.toFixed(2)}`;
    };
    const paintOrbInput = (inp) => {
      const opt = inp.dataset.orbOpt;
      const min = Number(inp.min);
      const max = Number(inp.max);
      const val = Number(inp.value);
      const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
      inp.style.setProperty('--fill', `${pct.toFixed(1)}%`);
      inp.setAttribute('aria-valuetext', orbFormat(opt, val));
      const out = document.querySelector(`[data-orb-val="${opt}"]`);
      if (out) out.textContent = orbFormat(opt, val);
      if (opt === 'pulse') {
        const hint = document.querySelector('[data-orb-hint="pulse"]');
        if (hint) hint.textContent = `0–80% · обложка до ${orbFormat('pulse', val)}`;
      }
    };
    orbInputs.forEach((inp) => {
      paintOrbInput(inp);
      inp.addEventListener('input', () => {
        paintOrbInput(inp);
        app.setOrbOption(orbKey(inp.dataset.orbOpt), Number(inp.value));
      });
    });
    document.getElementById('orb-reset')?.addEventListener('click', () => {
      const defaults = { pulse: 40, sensitivity: 1, amplitude: 1, thickness: 1 };
      orbInputs.forEach((inp) => {
        const opt = inp.dataset.orbOpt;
        if (opt in defaults) inp.value = String(defaults[opt]);
        paintOrbInput(inp);
      });
      app.resetOrbOptions();
    });

    /* ── окно и трей ── */
    const optCloseTray = document.getElementById('opt-close-to-tray');
    optCloseTray?.addEventListener('change', () => {
      app.setCloseToTray(Boolean(optCloseTray.checked));
    });
    document.getElementById('opt-mini')?.addEventListener('click', () => {
      app.closeModal();
      app.setMini(true);
    });

    /* ── обновления ── */
    const updaterSec = document.getElementById('updater-sec');
    let liveUpdater = updater || {};
    const paintUpdater = (state) => {
      if (!updaterSec || !document.body.contains(updaterSec)) return;
      if (state) liveUpdater = state;
      updaterSec.querySelector('[data-updater-card]')?.remove();
      updaterSec.insertAdjacentHTML('beforeend', updaterStatusMarkup(liveUpdater, info || {}));
      bindUpdaterButtons();
    };
    const onUpdaterCheck = async () => {
      const btn = document.getElementById('updater-check');
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
      }
      try {
        const next = await app.api.updater.check();
        const cur = liveUpdater && liveUpdater.status;
        if (next && cur !== 'downloading' && cur !== 'downloaded') paintUpdater(next);
      } catch (err) {
        paintUpdater({ ...(liveUpdater || {}), enabled: true, status: 'error', message: err?.message || 'Не удалось проверить обновления.' });
      }
    };
    const onUpdaterInstall = async () => {
      const btn = document.getElementById('updater-install');
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
      }
      try {
        await app.api.updater.install();
      } catch (err) {
        if (btn) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
        }
        app.toast?.(err?.message || 'Не удалось запустить установку обновления.', { type: 'error' });
      }
    };
    const bindUpdaterButtons = () => {
      document.getElementById('updater-check')?.addEventListener('click', onUpdaterCheck);
      document.getElementById('updater-install')?.addEventListener('click', onUpdaterInstall);
    };
    bindUpdaterButtons();
    try {
      offUpdater = app.api.updater.onStatus((state) => {
        if (!updaterSec || !document.body.contains(updaterSec)) {
          try {
            offUpdater();
          } catch {}
          return;
        }
        paintUpdater(state);
      });
    } catch {
      offUpdater = () => {};
    }

    const btnLogout = document.getElementById('btn-logout');
    const confirmBox = document.getElementById('confirm-logout');
    btnLogout?.addEventListener('click', () => {
      btnLogout.classList.add('hidden');
      confirmBox?.classList.remove('hidden');
    });
    document.getElementById('confirm-logout-no')?.addEventListener('click', () => {
      confirmBox?.classList.add('hidden');
      btnLogout?.classList.remove('hidden');
    });
    document.getElementById('confirm-logout-yes')?.addEventListener('click', async () => {
      try {
        await app.api.auth.logout();
      } catch {
        /* даже если основной процесс не ответил — сбрасываем локальное состояние */
      }
      app.closeModal();
      app.afterLogout();
    });

    bindTokenForm(app, {
      formId: 'settings-form',
      inputId: 'settings-token',
      errorId: 'settings-error',
      okId: 'settings-ok',
      submitId: 'settings-submit',
      onSuccess: (res) => {
        setTimeout(() => app.afterLogin(res, { source: 'settings' }), 550);
      },
    });

    if (!st.connected) {
      document.getElementById('settings-token')?.focus({ preventScroll: true });
    }
  }

  return {
    renderHome,
    renderSearch,
    renderLiked,
    renderPlaylists,
    renderCollection,
    renderArtist,
    renderWelcome,
    openSettings,
    paintLiked,
  };
}
