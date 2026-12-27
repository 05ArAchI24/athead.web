import { icon, logoMark } from './icons.js';
import { esc, coverMarkup, formatTime, hashHue, plural } from './util.js';

/* ─────────────────────────── Треки ─────────────────────────── */

function trendMarkup(t) {
  if (!t.progress) return '';
  const shift = t.shift != null ? Number(t.shift) : null;
  let ic = 'minus';
  let cls = 'same';
  let title = 'Без изменений';
  if (t.progress === 'up') {
    ic = 'trendUp';
    cls = 'up';
    title = shift ? `Выше на ${shift} ${plural(shift, 'позицию', 'позиции', 'позиций')}` : 'Растёт';
  } else if (t.progress === 'down') {
    ic = 'trendDown';
    cls = 'down';
    title = shift ? `Ниже на ${shift} ${plural(shift, 'позицию', 'позиции', 'позиций')}` : 'Падает';
  } else if (t.progress === 'new') {
    ic = 'sparkle';
    cls = 'new';
    title = 'Новинка чарта';
  }
  return `<span class="trend ${cls}" title="${esc(title)}">${icon(ic, 13)}</span>`;
}

export function likeBtnMarkup(id, liked, extra = '') {
  const on = Boolean(liked);
  const label = on ? 'Убрать из «Мне нравится»' : 'В «Мне нравится»';
  return `<button class="icon-btn like-btn ${extra} ${on ? 'is-liked' : ''}" type="button" data-like-id="${esc(id)}" aria-label="${label}" title="${label}">${icon(on ? 'heartFilled' : 'heart', 18)}</button>`;
}

function trackArtistMarkup(t) {
  const artists = Array.isArray(t.artists) ? t.artists.filter((a) => a && a.name) : [];
  if (!artists.length) return esc(t.artistNames || 'Неизвестный исполнитель');
  return artists
    .map((a) => {
      if (a.id) {
        return `<button class="track-artist-link" type="button" data-artist-id="${esc(a.id)}" data-artist-name="${esc(a.name)}" title="Открыть страницу исполнителя">${esc(a.name)}</button>`;
      }
      return `<span>${esc(a.name)}</span>`;
    })
    .join(', ');
}

function trackRowMarkup(t, i, o) {
  const liked = o.likedIds instanceof Set && o.likedIds.has(String(t.id));
  const cols = ['track-row'];
  if (!o.showAlbum) cols.push('no-album');
  if (o.showCover) cols.push('has-cover');
  const num = o.rank != null ? o.rank : i + 1;
  const trend = o.chart ? trendMarkup(t) : '';
  const explicit = t.explicit ? '<span class="explicit" title="Ненормативная лексика">E</span>' : '';
  const dur = formatTime(o.chart ? t.durationMs : t.durationMs);
  return `<div class="${cols.join(' ')}" data-track-index="${i}" data-track-id="${esc(t.id)}" role="button" tabindex="0" aria-label="${esc(t.title)} — ${esc(t.artistNames)}">
    <div class="track-index">
      <span class="t-num">${o.chart ? num : i + 1}</span>
      <span class="t-play">${icon('play', 15)}</span>
      <span class="t-eq" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>
    ${o.showCover ? `<div class="track-cover">${coverMarkup(t.cover, { alt: '', fallback: t.title, eager: i < 6 })}</div>` : ''}
    <div class="track-main">
      <div class="track-title"><span class="track-title-text">${esc(t.title)}</span>${explicit}${trend}</div>
      <div class="track-artist">${trackArtistMarkup(t)}</div>
    </div>
    ${o.showAlbum ? `<div class="track-album">${esc(t.album || '')}</div>` : ''}
    <div class="track-dur">${dur}</div>
    ${likeBtnMarkup(t.id, liked, 'row-act row-like')}
    <button class="icon-btn row-act row-more" type="button" data-more-id="${esc(t.id)}" aria-label="Ещё" title="Ещё">${icon('more', 18)}</button>
  </div>`;
}

export function trackListMarkup(key, tracks, opts = {}) {
  const o = {
    likedIds: new Set(),
    showAlbum: true,
    showCover: false,
    chart: false,
    ...opts,
  };
  const rows = tracks
    .map((t, i) => trackRowMarkup(t, i, { ...o, rank: o.chart ? t.rank ?? i + 1 : null }))
    .join('');
  return `<div class="track-list" data-list-key="${esc(key)}">${rows}</div>`;
}

/* ─────────────────────────── Карточки ──────────────────────── */

export function cardMarkup(item) {
  if (item.type === 'artist') {
    return `<article class="card is-artist" data-open="artist" data-id="${esc(item.id)}" data-name="${esc(item.name)}" tabindex="0" role="button" aria-label="Исполнитель ${esc(item.name)}">
      <div class="card-art">${coverMarkup(item.cover, { alt: item.name, fallback: item.name })}</div>
      <div class="card-title">${esc(item.name)}</div>
      <div class="card-sub">Исполнитель</div>
    </article>`;
  }
  const isAlbum = item.type === 'album';
  const open = isAlbum
    ? `data-open="album" data-id="${esc(item.id)}"`
    : `data-open="playlist" data-uid="${esc(item.uid)}" data-kind="${esc(item.kind)}"`;
  const play = isAlbum
    ? `data-play-type="album" data-id="${esc(item.id)}"`
    : `data-play-type="playlist" data-uid="${esc(item.uid)}" data-kind="${esc(item.kind)}"`;
  const sub = item.subtitle || (isAlbum ? 'Альбом' : 'Плейлист');
  return `<article class="card" ${open} tabindex="0" role="button" aria-label="${esc(item.title)} — ${esc(sub)}">
    <div class="card-art">
      ${coverMarkup(item.cover, { alt: item.title, fallback: item.title })}
      <button class="card-play" type="button" ${play} aria-label="Слушать: ${esc(item.title)}" title="Слушать">${icon('play', 20)}</button>
    </div>
    <div class="card-title">${esc(item.title)}</div>
    <div class="card-sub">${esc(sub)}</div>
  </article>`;
}

/* ─────────────────────────── Шапка коллекции ──────────────── */

export function colHeadMarkup({ eyebrow, title, coverUrl, subHtml = '', description = '', meta = '', empty = false, manage = false }) {
  return `<header class="col-head">
    <div class="col-art-wrap">
      <div class="col-art">${coverMarkup(coverUrl, { alt: title, fallback: title, eager: true })}</div>
    </div>
    <div class="col-info">
      <div class="eyebrow col-type">${esc(eyebrow)}</div>
      <h1 class="col-title">${esc(title)}</h1>
      ${subHtml ? `<div class="col-sub">${subHtml}</div>` : ''}
      ${description ? `<p class="col-desc">${esc(description)}</p>` : ''}
      ${meta ? `<div class="col-meta">${esc(meta)}</div>` : ''}
      <div class="col-actions">
        <button class="btn btn-primary btn-lg" type="button" data-col-play ${empty ? 'disabled' : ''}>${icon('play', 19)}<span>Слушать</span></button>
        <button class="btn btn-glass btn-lg" type="button" data-col-shuffle ${empty ? 'disabled' : ''}>${icon('shuffle', 18)}<span>Перемешать</span></button>
        ${
          manage
            ? `<button class="btn btn-ghost btn-sm" type="button" data-pl-action="rename" data-pl-title="${esc(title)}">Переименовать</button>
        <button class="btn btn-danger btn-sm" type="button" data-pl-action="delete">Удалить</button>`
            : ''
        }
      </div>
    </div>
  </header>`;
}

/* ─────────────────────────── Скелетоны ────────────────────── */

export function skeletonRows(n = 8, cover = false) {
  let html = '';
  for (let i = 0; i < n; i++) {
    const w1 = 46 + ((i * 17) % 34);
    const w2 = 24 + ((i * 11) % 22);
    html += `<div class="sk-row">
      ${cover ? '<div class="sk sk-thumb"></div>' : '<div class="sk sk-num"></div>'}
      <div class="sk-lines">
        <div class="sk sk-line" style="width:${w1}%"></div>
        <div class="sk sk-line sk-line-sm" style="width:${w2}%"></div>
      </div>
      <div class="sk sk-dur"></div>
    </div>`;
  }
  return `<div class="sk-rows">${html}</div>`;
}

export function skeletonCards(n = 6) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="sk-card">
      <div class="sk sk-art"></div>
      <div class="sk sk-line" style="width:${58 + ((i * 9) % 28)}%"></div>
      <div class="sk sk-line sk-line-sm" style="width:${32 + ((i * 7) % 20)}%"></div>
    </div>`;
  }
  return html;
}

export function skeletonHome() {
  return `<div class="page" aria-busy="true">
    <div class="home-head">
      <div>
        <div class="sk sk-line sk-line-sm" style="width:150px;margin-bottom:14px"></div>
        <div class="sk sk-title" style="width:min(420px,70vw)"></div>
      </div>
    </div>
    <div class="sk wave-skeleton"></div>
    <div class="chart-hero-skeleton">
      <div class="hs-left">
        <div class="sk sk-line sk-line-sm" style="width:130px;height:28px;border-radius:99px"></div>
        <div class="sk sk-title" style="width:78%;height:42px"></div>
        <div class="sk sk-line" style="width:92%"></div>
        <div class="sk sk-line" style="width:64%"></div>
        <div style="display:flex;gap:12px;margin-top:10px">
          <div class="sk" style="width:150px;height:48px;border-radius:99px"></div>
          <div class="sk" style="width:140px;height:48px;border-radius:99px"></div>
        </div>
      </div>
      <div class="sk hs-art"></div>
    </div>
    <div class="section">
      <div class="sk sk-title" style="width:200px;height:22px;margin-bottom:18px"></div>
      <div class="h-row">${skeletonCards(6)}</div>
    </div>
    <div class="section">
      <div class="sk sk-title" style="width:240px;height:22px;margin-bottom:18px"></div>
      <div class="h-row">${skeletonCards(6)}</div>
    </div>
  </div>`;
}

export function skeletonCollection() {
  return `<div class="page" aria-busy="true">
    <div class="col-head">
      <div class="sk" style="width:clamp(168px,19vw,222px);aspect-ratio:1;border-radius:26px;flex-shrink:0"></div>
      <div class="col-info" style="display:flex;flex-direction:column;gap:12px">
        <div class="sk sk-line sk-line-sm" style="width:110px"></div>
        <div class="sk sk-title" style="width:min(480px,80%);height:44px"></div>
        <div class="sk sk-line" style="width:220px"></div>
        <div class="sk sk-line" style="width:160px"></div>
        <div style="display:flex;gap:12px;margin-top:10px">
          <div class="sk" style="width:160px;height:48px;border-radius:99px"></div>
          <div class="sk" style="width:170px;height:48px;border-radius:99px"></div>
        </div>
      </div>
    </div>
    ${skeletonRows(8)}
  </div>`;
}

export function skeletonLiked() {
  return `<div class="page" aria-busy="true">
    <div class="liked-head">
      <div class="sk" style="width:clamp(168px,19vw,222px);aspect-ratio:1;border-radius:26px;flex-shrink:0"></div>
      <div style="flex:1;display:flex;flex-direction:column;gap:12px">
        <div class="sk sk-line sk-line-sm" style="width:110px"></div>
        <div class="sk sk-title" style="width:min(360px,70%);height:44px"></div>
        <div class="sk sk-line" style="width:200px"></div>
        <div style="display:flex;gap:12px;margin-top:10px">
          <div class="sk" style="width:160px;height:48px;border-radius:99px"></div>
          <div class="sk" style="width:170px;height:48px;border-radius:99px"></div>
        </div>
      </div>
    </div>
    ${skeletonRows(8, true)}
  </div>`;
}

export function skeletonArtist() {
  return `<div class="page" aria-busy="true">
    <div class="artist-head">
      <div class="sk artist-skel-art"></div>
      <div class="col-info" style="display:flex;flex-direction:column;gap:12px">
        <div class="sk sk-line sk-line-sm" style="width:120px"></div>
        <div class="sk sk-title" style="width:min(420px,75%);height:46px"></div>
        <div class="sk sk-line" style="width:min(330px,65%)"></div>
        <div class="sk sk-line" style="width:min(460px,85%)"></div>
        <div class="sk sk-line" style="width:min(380px,72%)"></div>
        <div style="display:flex;gap:12px;margin-top:10px">
          <div class="sk" style="width:150px;height:48px;border-radius:99px"></div>
          <div class="sk" style="width:170px;height:48px;border-radius:99px"></div>
        </div>
      </div>
    </div>
    ${skeletonRows(7, true)}
  </div>`;
}

export function skeletonGrid() {
  return `<div class="page" aria-busy="true">
    <div style="margin-bottom:26px">
      <div class="sk sk-line sk-line-sm" style="width:130px;margin-bottom:12px"></div>
      <div class="sk sk-title" style="width:320px"></div>
    </div>
    <div class="cards-grid">${skeletonCards(10)}</div>
  </div>`;
}

/* ─────────────────────────── Состояния ────────────────────── */

export function stateBox({ iconName = 'alert', title, text = '', retry = true }) {
  return `<div class="state-box" role="status">
    <div class="state-icon">${icon(iconName, 28)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${retry ? `<button class="btn btn-glass" type="button" data-retry>${icon('refresh', 17)}<span>Повторить</span></button>` : ''}
  </div>`;
}

/* ─────────────────────────── Аватар ───────────────────────── */

export function avatarMarkup(account, large = false) {
  const name = (account && (account.name || account.login)) || 'V';
  const initial = esc(String(name).trim().charAt(0).toUpperCase() || 'V');
  const img = account && account.avatar ? `<img class="avatar-img" src="${esc(account.avatar)}" alt="" draggable="false">` : '';
  return `<span class="avatar${large ? ' avatar-lg' : ''}" style="--h:${hashHue(name)}"><span class="avatar-letter">${initial}</span>${img}</span>`;
}

/* ─────────────────────────── Веб-хелперы ──────────────────── */

function webInfo() {
  return (typeof window !== 'undefined' && window.atheadWeb) || null;
}

/** Кнопка «Войти с Яндексом» (показывается, если в config.js задан yandexClientId). */
function oauthButtonMarkup(id) {
  const web = webInfo();
  const oauth = web && web.oauth;
  if (!oauth || typeof oauth.available !== 'function' || !oauth.available()) return '';
  const url = typeof oauth.url === 'function' ? oauth.url() : '';
  if (!url) return '';
  return `<a class="btn btn-primary btn-lg w-full btn-oauth" id="${esc(id)}" href="${esc(url)}" rel="noopener">
    <span class="oauth-ya" aria-hidden="true">Я</span><span>Войти с Яндексом</span>
  </a>`;
}

function oauthHintMarkup() {
  const web = webInfo();
  if (!web) return '';
  const oauthOn = Boolean(web.oauth && typeof web.oauth.available === 'function' && web.oauth.available());
  if (oauthOn) {
    return `<p class="oauth-hint">Откроется страница Яндекс ID. Разрешите доступ к Яндекс Музыке — и вы вернётесь на сайт с подключённым аккаунтом.</p>`;
  }
  return `<p class="oauth-hint">Вход по кнопке появится, когда владелец сайта укажет <code>yandexClientId</code> в <code>config.js</code>. Пока можно вставить токен вручную.</p>`;
}

function proxyWarningMarkup() {
  const web = webInfo();
  if (!web || web.proxyConfigured !== false) return '';
  return `<div class="web-warn" role="alert">${icon('alert', 16)}<span>Прокси не настроен: укажите <code>proxyUrl</code> (адрес Cloudflare Worker) в <code>public/config.js</code> — без него запросы к Яндекс Музыке не пройдут. Инструкция в <code>web/athead/README.md</code>.</span></div>`;
}

/* ─────────────────────────── Токен: подсказка ─────────────── */

export function tokenHelpMarkup() {
  const web = webInfo();
  let redirect = 'https://music.yandex.ru/';
  if (web && web.oauth && typeof web.oauth.redirectUri === 'function') {
    try {
      redirect = web.oauth.redirectUri();
    } catch {
      /* оставляем вариант по умолчанию */
    }
  }
  return `<details class="help">
    <summary><span>Как получить токен вручную?</span>${icon('chevronDown', 16)}</summary>
    <div class="help-body">
      <ol>
        <li>Откройте <b>oauth.yandex.ru</b> → «Создать приложение» → платформа «Веб-сервисы».</li>
        <li>В поле <b>Redirect URI</b> укажите адрес этого сайта: <code>${esc(redirect)}</code> и сохраните приложение.</li>
        <li>Скопируйте <b>Client ID</b> и откройте в браузере:<br><code>https://oauth.yandex.ru/authorize?response_type=token&amp;client_id=ВАШ_CLIENT_ID&amp;redirect_uri=${esc(encodeURIComponent(redirect))}</code></li>
        <li>Разрешите доступ. Браузер вернёт вас на сайт — athead сам найдёт токен в адресе и подключит аккаунт. Если Яндекс открыл другую страницу — скопируйте <b>весь адрес</b> из адресной строки и вставьте его сюда.</li>
      </ol>
      <p class="help-note">athead сам найдёт в ссылке access_token. Если токен уже есть — просто вставьте его. Никому не отправляйте токен в чат и не публикуйте его.</p>
    </div>
  </details>`;
}

/* ─────────────────────────── Экран подключения ────────────── */

export function welcomeMarkup({ message = '', expired = false } = {}) {
  const web = webInfo();
  const oauthOn = Boolean(web && web.oauth && typeof web.oauth.available === 'function' && web.oauth.available());
  const oauthBtn = oauthButtonMarkup('welcome-oauth');
  return `<div class="welcome">
    <div class="welcome-inner">
      <div class="welcome-art">
        <div class="welcome-orb"></div>
        <div class="welcome-logo">${logoMark(38)}<span>athead</span><em>music</em></div>
        <h1 class="welcome-title">Ваша музыка.<br><span class="grad">Без лишнего.</span></h1>
        <p class="welcome-lead">athead — тихий минималистичный плеер для Яндекс Музыки. Чарты, новые релизы, ваши плейлисты и любимые треки в одном месте.</p>
        <div class="welcome-feats">
          <div class="wf"><span class="wf-ico">${icon('sparkle', 17)}</span><span>Чарт недели, новинки и личные плейлисты</span></div>
          <div class="wf"><span class="wf-ico">${icon('heart', 17)}</span><span>Лайки синхронизируются с Яндекс Музыкой</span></div>
          <div class="wf"><span class="wf-ico">${icon('key', 17)}</span><span>Токен хранится только в вашем браузере</span></div>
        </div>
      </div>

      <div class="glass-card">
        <h2>Подключите Яндекс Музыку</h2>
        <p>${oauthOn ? 'Войдите через Яндекс ID — или вставьте access token вручную, если он у вас уже есть.' : 'Вставьте access token — или адрес страницы, на которую Яндекс перенаправил вас после разрешения доступа.'}</p>
        ${proxyWarningMarkup()}
        ${message ? `<div class="form-note" role="status">${icon('info', 16)}<span>${esc(message)}</span></div>` : ''}
        ${oauthBtn ? `<div class="oauth-block">${oauthBtn}${oauthHintMarkup()}</div><div class="oauth-divider"><span>или вручную</span></div>` : ''}
        <form id="welcome-form" novalidate autocomplete="off">
          <div class="field">
            <label for="welcome-token">Access token</label>
            <div class="input-wrap">
              <input class="input" id="welcome-token" type="password" placeholder="Вставьте токен или ссылку с токеном" spellcheck="false" autocapitalize="off" autocomplete="off" ${expired && !oauthOn ? 'autofocus' : ''}>
              <button class="icon-btn input-btn" type="button" data-reveal="welcome-token" aria-label="Показать токен" title="Показать">${icon('eye', 18)}</button>
            </div>
          </div>
          <div class="form-error hidden" id="welcome-error" role="alert"></div>
          ${tokenHelpMarkup()}
          <button class="btn ${oauthOn ? 'btn-glass' : 'btn-primary'} btn-lg w-full" type="submit" id="welcome-submit">${icon('key', 18)}<span>Подключить</span></button>
        </form>
        <div class="form-hint">${icon('check', 14)}<span>Токен хранится только в этом браузере (localStorage) и передаётся лишь прокси athead для запросов к Яндекс Музыке.</span></div>
      </div>
    </div>
  </div>`;
}

/* ─────────────────────────── Настройки ────────────────────── */

function tunerRowMarkup({ key, label, hint, min, max, step, value, display }) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return `<label class="tuner-row" for="opt-orb-${key}">
    <span class="tuner-copy">
      <span class="tuner-name">${esc(label)}</span>
      <span class="tuner-hint" data-orb-hint="${key}">${esc(hint)}</span>
    </span>
    <span class="tuner-control">
      <input class="tuner-range" id="opt-orb-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-orb-opt="${key}" style="--fill:${pct.toFixed(1)}%" aria-label="${esc(label)}">
      <output class="tuner-val" for="opt-orb-${key}" data-orb-val="${key}">${esc(display)}</output>
    </span>
  </label>`;
}

export function updaterStatusMarkup(updater, info = {}) {
  const u = updater || {};
  const current = u.currentVersion || info.version || '';
  const enabled = u.enabled !== false && u.status !== 'disabled';
  const status = enabled ? u.status || 'idle' : 'disabled';
  const version = u.version || '';
  const percent = Math.max(0, Math.min(100, Math.round(Number(u.percent) || 0)));
  let tone = 'idle';
  let title = `Версия ${current}`;
  let detail = 'athead проверит обновления при запуске (примерно через 8 секунд), а затем каждые 4 часа.';
  let hideActions = false;
  if (!enabled) {
    title = 'Автообновление недоступно';
    if (u.reason === 'web') {
      title = 'Веб-версия';
      detail = 'Сайт всегда открывается в актуальной версии — устанавливать обновления не нужно. Если страница давно открыта, просто обновите её.';
      hideActions = true;
    } else if (u.reason === 'portable') {
      detail = 'Это портативная сборка без установщика. Автообновление работает только в версии, установленной через установщик athead; портативную сборку обновляйте вручную.';
    } else if (u.reason === 'dev') {
      detail = 'В режиме разработки автообновление отключено. Оно появится в установленной сборке.';
    } else {
      detail = u.message || 'Модуль обновлений недоступен в этой сборке. Скачайте свежий установщик вручную.';
    }
    tone = 'idle';
  } else if (status === 'checking') {
    title = 'Проверяем обновления…';
    detail = 'Смотрим последний релиз на GitHub.';
    tone = 'busy';
  } else if (status === 'available') {
    title = `Доступно обновление ${version}`.trim();
    detail = 'Загружаем пакет обновления…';
    tone = 'busy';
  } else if (status === 'downloading') {
    title = `Загружаем обновление ${version}… ${percent}%`.replace(/\s+…/g, '…');
    detail = 'После загрузки появится кнопка «Перезапустить и установить».';
    tone = 'busy';
  } else if (status === 'downloaded') {
    title = `Обновление ${version} готово к установке`.trim();
    detail = 'athead перезапустится, установит новую версию и снова откроется. Очередь и позиция в треке сохранятся.';
    tone = 'ready';
  } else if (status === 'not-available') {
    const at = u.checkedAt ? new Date(u.checkedAt) : null;
    const when = at && !Number.isNaN(at.getTime()) ? ` · проверено в ${at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '';
    title = 'У вас последняя версия';
    detail = `Версия ${current} актуальна${when}.`;
    tone = 'ok';
  } else if (status === 'error') {
    title = 'Не удалось проверить обновления';
    detail = u.message ? String(u.message) : 'Проверьте подключение к интернету и попробуйте ещё раз.';
    tone = 'error';
  }
  const downloaded = enabled && status === 'downloaded';
  const canCheck = enabled && !['checking', 'downloading', 'available', 'downloaded'].includes(status);
  const checking = status === 'checking';
  const showBar = enabled && (status === 'downloading' || status === 'available');
  return `<div class="updater-card is-${tone}" data-updater-card>
    <div class="updater-top">
      <div class="updater-ico">${icon(tone === 'error' ? 'alert' : tone === 'ready' ? 'sparkle' : tone === 'ok' ? 'check' : 'refresh', 18, tone === 'busy' ? 'spin' : '')}</div>
      <div class="updater-copy">
        <div class="updater-title" data-updater-title>${esc(title)}</div>
        <div class="updater-detail" data-updater-detail>${esc(detail)}</div>
        ${showBar ? `<div class="updater-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${status === 'downloading' ? percent : 6}%"></span></div>` : ''}
      </div>
    </div>
    ${hideActions ? '' : `<div class="updater-actions">
      ${downloaded ? `<button class="btn btn-primary btn-sm" type="button" id="updater-install" data-updater-install>${icon('refresh', 15)}<span>Перезапустить и установить</span></button>` : ''}
      ${downloaded ? '' : `<button class="btn btn-glass btn-sm" type="button" id="updater-check" data-updater-check${canCheck ? '' : ' disabled'}>${icon('refresh', 15)}<span>${checking ? 'Проверяем…' : 'Проверить обновления'}</span></button>`}
    </div>`}
  </div>`;
}

export function updaterMarkup(updater, info = {}) {
  return updaterStatusMarkup(updater, info || {});
}

export function settingsMarkup({
  connected,
  account,
  tokenTail = '',
  hasRefresh = false,
  info = {},
  visualizer = true,
  orbWaves = true,
  orb = {},
  closeToTray = true,
  updater = null,
}) {
  const acc = account || {};
  const plus = connected && acc.hasPlus;
  const web = webInfo();
  const oauthBtn = oauthButtonMarkup('settings-oauth');
  const pulse = Number.isFinite(Number(orb.pulse)) ? Number(orb.pulse) : 40;
  const sensitivity = Number.isFinite(Number(orb.sensitivity)) ? Number(orb.sensitivity) : 1;
  const amplitude = Number.isFinite(Number(orb.amplitude)) ? Number(orb.amplitude) : 1;
  const thickness = Number.isFinite(Number(orb.thickness)) ? Number(orb.thickness) : 1;
  const pulseCap = (1 + pulse / 100).toFixed(2);
  const sub = connected
    ? [
        acc.login ? `<span>@${esc(acc.login)}</span>` : '',
        plus ? `<span class="chip chip-plus" style="height:20px;padding:0 8px;font-size:10px">Плюс</span>` : `<span class="chip" style="height:20px;padding:0 8px;font-size:10px">Без Плюса</span>`,
        tokenTail ? `<span>токен ••••${esc(tokenTail)}</span>` : '',
        hasRefresh ? `<span>refresh_token сохранён</span>` : '',
      ].join('')
    : '';
  return `<div class="modal" role="dialog" aria-modal="true" aria-label="Настройки">
    <div class="modal-head">
      <h2>Настройки</h2>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="Закрыть" title="Закрыть (Esc)">${icon('x', 20)}</button>
    </div>

    ${connected ? `<div class="modal-sec">
      <div class="modal-sec-title">Аккаунт</div>
      <div class="account-card">
        ${avatarMarkup(acc, true)}
        <div class="ac-meta">
          <div class="ac-name">${esc(acc.name || 'Слушатель')}</div>
          <div class="ac-sub">${sub}</div>
        </div>
      </div>
      <div class="ac-row">
        <button class="btn btn-danger btn-sm" type="button" id="btn-logout">${icon('logout', 16)}<span>Отключить аккаунт</span></button>
      </div>
      <div class="confirm-inline hidden" id="confirm-logout">
        <span>Отключить аккаунт? Потребуется снова войти.</span>
        <button class="btn btn-danger btn-sm" type="button" id="confirm-logout-yes">Отключить</button>
        <button class="btn btn-ghost btn-sm" type="button" id="confirm-logout-no">Отмена</button>
      </div>
    </div>` : ''}

    <div class="modal-sec">
      <div class="modal-sec-title">${oauthBtn ? 'Вход и токен' : connected ? 'Заменить токен' : 'Подключить токен'}</div>
      ${proxyWarningMarkup()}
      ${oauthBtn ? `<div class="oauth-block">${oauthBtn}${oauthHintMarkup()}</div><div class="oauth-divider"><span>или вручную</span></div>` : ''}
      <form id="settings-form" novalidate autocomplete="off">
        <div class="field">
          <label for="settings-token">Access token</label>
          <div class="input-wrap">
            <input class="input" id="settings-token" type="password" placeholder="Вставьте токен или ссылку с токеном" spellcheck="false" autocapitalize="off" autocomplete="off">
            <button class="icon-btn input-btn" type="button" data-reveal="settings-token" aria-label="Показать токен" title="Показать">${icon('eye', 18)}</button>
          </div>
        </div>
        <details class="help">
          <summary><span>Дополнительно: refresh_token</span>${icon('chevronDown', 16)}</summary>
          <div class="help-body">
            <p style="margin-bottom:8px">Необязательно. Если вставите ссылку с токенами, поле заполнится само.</p>
            <input class="input no-btn" id="settings-refresh" type="password" placeholder="refresh_token" spellcheck="false" autocomplete="off" aria-label="refresh_token">
          </div>
        </details>
        <div class="form-error hidden" id="settings-error" role="alert"></div>
        <div class="form-note hidden" id="settings-ok" role="status"></div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" id="settings-submit">${icon('check', 17)}<span>Проверить и сохранить</span></button>
        </div>
      </form>
      ${tokenHelpMarkup()}
    </div>

    <div class="modal-sec">
      <div class="modal-sec-title">Экран «Сейчас играет»</div>
      <label class="opt-row" for="opt-visualizer">
        <span class="opt-copy">
          <span class="opt-name">Ритм-визуализатор</span>
          <span class="opt-desc">Полоски на фоне двигаются по реальному спектру трека. Работает, пока открыт экран «Сейчас играет».</span>
        </span>
        <input class="switch" id="opt-visualizer" type="checkbox" role="switch"${visualizer ? ' checked' : ''}>
      </label>
      <label class="opt-row" for="opt-orb-waves">
        <span class="opt-copy">
          <span class="opt-name">Волны вокруг обложки</span>
          <span class="opt-desc">Круглый режим (круговой жест ПКМ): вокруг обложки идут волны по спектру трека, а сама обложка пульсирует под бит. Не зависит от фонового визуализатора.</span>
        </span>
        <input class="switch" id="opt-orb-waves" type="checkbox" role="switch"${orbWaves ? ' checked' : ''}>
      </label>

      <div class="orb-tuner" id="orb-tuner">
        <div class="tuner-head">
          <span class="tuner-label">Волны и пульс</span>
          <button class="tuner-reset" type="button" id="orb-reset" title="Вернуть значения по умолчанию">${icon('refresh', 14)}<span>Сбросить</span></button>
        </div>
        ${tunerRowMarkup({
          key: 'pulse',
          label: 'Сила пульса',
          hint: `0–80% · обложка до ×${pulseCap}`,
          min: 0,
          max: 80,
          step: 1,
          value: pulse,
          display: `×${pulseCap}`,
        })}
        ${tunerRowMarkup({
          key: 'sensitivity',
          label: 'Чувствительность к биту',
          hint: '0.4–2.0 · как часто бьётся пульс',
          min: 0.4,
          max: 2,
          step: 0.05,
          value: sensitivity,
          display: `×${sensitivity.toFixed(2)}`,
        })}
        ${tunerRowMarkup({
          key: 'amplitude',
          label: 'Амплитуда волн',
          hint: '0.4–1.8 · размах лепестков',
          min: 0.4,
          max: 1.8,
          step: 0.05,
          value: amplitude,
          display: `×${amplitude.toFixed(2)}`,
        })}
        ${tunerRowMarkup({
          key: 'thickness',
          label: 'Толщина линий',
          hint: '0.5–2.0 · толщина волн',
          min: 0.5,
          max: 2,
          step: 0.05,
          value: thickness,
          display: `×${thickness.toFixed(2)}`,
        })}
      </div>
    </div>

    <div class="modal-sec" id="updater-sec">
      <div class="modal-sec-title">Обновления</div>
      ${updaterMarkup(updater, info)}
    </div>

    <div class="modal-sec">
      <div class="modal-sec-title">Горячие клавиши</div>
      <div class="keys-grid">
        <div class="keys-row"><span>Играть / пауза</span><span><kbd>Пробел</kbd></span></div>
        <div class="keys-row"><span>Перемотка на 5 секунд</span><span><kbd>←</kbd> <kbd>→</kbd></span></div>
        <div class="keys-row"><span>Громкость</span><span><kbd>↑</kbd> <kbd>↓</kbd></span></div>
        <div class="keys-row"><span>Без звука</span><span><kbd>M</kbd></span></div>
        <div class="keys-row"><span>Перемешивание · повтор</span><span><kbd>S</kbd> <kbd>R</kbd></span></div>
        <div class="keys-row"><span>Текст песни на экране трека</span><span><kbd>T</kbd></span></div>
        <div class="keys-row"><span>Свернуть «Сейчас играет»</span><span><kbd>Esc</kbd></span></div>
      </div>
    </div>

    <div class="modal-sec">
      <div class="modal-sec-title">О приложении</div>
      <dl class="about-grid">
        <dt>Версия</dt><dd>${esc(info.version || '1.0.0')} · ${esc(info.platform || 'win32')}</dd>
        <dt>Данные</dt><dd>${esc(info.userData || '')}</dd>
        ${web ? `<dt>Режим</dt><dd><span class="web-badge">Веб-версия${web.oauth && typeof web.oauth.redirectUri === 'function' ? ` · ${esc(web.oauth.redirectUri())}` : ''}</span></dd>` : ''}
      </dl>
      <p class="about-note">athead — неофициальный клиент и не связан с Яндексом. Музыка, обложки и товарные знаки принадлежат их правообладателям.</p>
    </div>
  </div>`;
}

/* ─────────────────────────── Очередь и «Далее» ────────────── */

export function queueRowMarkup(track, index, isCurrent) {
  const grip = isCurrent
    ? `<span class="queue-grip is-fixed" title="Текущий трек закреплён" aria-hidden="true">${icon('grip', 15)}</span>`
    : `<button class="queue-grip" type="button" data-queue-drag="${index}" aria-label="Перетащить трек «${esc(track.title)}»" title="Перетащить">${icon('grip', 15)}</button>`;
  return `<div class="queue-row${isCurrent ? ' is-current' : ''}${isCurrent ? ' is-fixed' : ''}" data-queue-index="${index}" data-queue-row="${index}" role="button" tabindex="0" aria-label="${esc(track.title)} — ${esc(track.artistNames)}">
    ${grip}
    <span class="queue-index">${isCurrent ? icon('play', 12) : index + 1}</span>
    <div class="queue-art">${coverMarkup(track.cover, { alt: '', fallback: track.title })}</div>
    <div class="queue-meta">
      <div class="queue-title-text">${esc(track.title)}</div>
      <div class="queue-artist-text">${esc(track.artistNames)}</div>
    </div>
    <span class="queue-dur">${formatTime(track.durationMs)}</span>
    <button class="icon-btn queue-more" type="button" data-queue-menu="${index}" aria-label="Действия с треком «${esc(track.title)}»" title="Ещё" aria-haspopup="menu">${icon('more', 18)}</button>
  </div>`;
}

export function npUpcomingMarkup(entries) {
  if (!entries.length) return '';
  return `<div class="np-up-label">Далее</div>` + entries
    .map(
      ({ track, index }) => `<button class="np-up-row" type="button" data-np-jump="${index}" aria-label="Перейти к треку ${esc(track.title)}">
        <span class="np-up-art">${coverMarkup(track.cover, { alt: '', fallback: track.title })}</span>
        <span class="np-up-meta">
          <span class="np-up-title">${esc(track.title)}</span>
          <span class="np-up-artist">${esc(track.artistNames)}</span>
        </span>
        <span class="np-up-dur">${formatTime(track.durationMs)}</span>
      </button>`
    )
    .join('');
}
