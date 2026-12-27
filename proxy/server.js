/**
 * athead-proxy — самодостаточный Node.js-прокси для веб-версии athead (без зависимостей).
 * Сгенерировано из web/athead/shared/*.js + server/server.js (прокси-режим).
 * Запуск: PORT=8080 node server.js  (переменные PORT и HOST поддерживаются).
 * Маршруты: POST /rpc, GET /audio, GET /image, GET / (статус), GET /healthz.
 */
import http from 'node:http';
import { Readable } from 'node:stream';
import { webcrypto } from 'node:crypto';

// В Node 18 глобальный WebCrypto может отсутствовать — подставляем из node:crypto.
if (!globalThis.crypto || !globalThis.crypto.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

/* ─── shared/yandex.js ─── */
/**
 * Универсальный клиент неофициального API Яндекс Музыки для веб-версии athead.
 * Порт electron/yandex.cjs: вместо electron.net используется глобальный fetch,
 * вместо node:crypto — Web Crypto (HMAC-SHA256) и компактная реализация MD5.
 * Работает и в Node.js 18+, и в Cloudflare Workers.
 */

const API_BASE = 'https://api.music.yandex.net';
const DESKTOP_CLIENT = 'YandexMusicDesktopAppWindows/5.95.0';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 YaBrowser/25.6.0.0 Safari/537.36';
const SIGN_KEY_DESKTOP = 'kzqU4XhfCaY6B6JTHODeq5';
const SIGN_KEY_DEFAULT = 'p93jhgh689SBReK6ghtw62';
const SIGN_SALT = 'XGRlBW9FXlekgbPrRHuSiA';
const CODECS = ['flac', 'flac-mp4', 'aac-mp4', 'he-aac-mp4', 'aac', 'he-aac', 'mp3'];

/* ------------------------------------------------------------------ */
/*  Криптография без node:crypto (Web Crypto + MD5)                    */
/* ------------------------------------------------------------------ */

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function hmacSha256Base64(key, message) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
  return bytesToBase64(new Uint8Array(sig));
}

/** MD5 (RFC 1321) для подписи ссылок из download-info — в Web Crypto его нет. */
function md5Hex(input) {
  const bytes = new TextEncoder().encode(String(input));
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(off + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  let hex = '';
  for (let i = 0; i < 16; i++) hex += out[i].toString(16).padStart(2, '0');
  return hex;
}

class YmError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'YmError';
    this.code = code;
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/*  HTTP                                                               */
/* ------------------------------------------------------------------ */

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR' || /ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/.test(String(err.message)))) {
      throw new YmError('TIMEOUT', 'Яндекс Музыка отвечает слишком долго. Попробуйте ещё раз.');
    }
    throw new YmError('NETWORK', 'Нет соединения с Яндекс Музыкой. Проверьте интернет.');
  } finally {
    clearTimeout(timer);
  }
}

function mapHttpError(status, body) {
  let apiMessage = '';
  try {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body;
    apiMessage = parsed?.errorDescription || parsed?.message || parsed?.error || '';
    if (typeof apiMessage === 'object') apiMessage = apiMessage.message || '';
  } catch {
    /* тело не JSON — например, HTML-заглушка */
  }
  if (status === 401) {
    return new YmError('AUTH_EXPIRED', 'Токен истёк или недействителен. Обновите access token в настройках.', status);
  }
  if (status === 403) {
    return new YmError('FORBIDDEN', 'Яндекс Музыка отклонила запрос. Возможно, для трека нужна подписка Плюс или он недоступен в вашем регионе.', status);
  }
  if (status === 404) {
    return new YmError('NOT_FOUND', 'Ничего не найдено: возможно, трек или подборка удалены.', status);
  }
  if (status === 400) {
    return new YmError('BAD_REQUEST', apiMessage ? `Некорректный запрос: ${apiMessage}` : 'Некорректный запрос к API.', status);
  }
  if (status === 429) {
    return new YmError('RATE_LIMIT', 'Слишком много запросов. Подождите немного и повторите.', status);
  }
  return new YmError('API_ERROR', `Сервис ответил ошибкой ${status}${apiMessage ? `: ${apiMessage}` : ''}.`, status);
}

async function request(token, endpoint, options = {}) {
  const { method = 'GET', query, form, jsonBody, auth = false, timeout = 15000, headers = {} } = options;
  const url = new URL(endpoint.startsWith('http') ? endpoint : API_BASE + endpoint);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
  }
  const reqHeaders = {
    'User-Agent': USER_AGENT,
    'X-Yandex-Music-Client': DESKTOP_CLIENT,
    'Accept-Language': 'ru',
    Accept: 'application/json',
    ...headers,
  };
  if (auth) {
    if (!token) throw new YmError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы продолжить.');
    reqHeaders.Authorization = `OAuth ${token}`;
  }
  const init = { method, headers: reqHeaders };
  if (form) {
    reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(form).toString();
  } else if (jsonBody !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
    init.body = JSON.stringify(jsonBody);
  }
  const res = await fetchWithTimeout(url.toString(), init, timeout);
  const text = await res.text();
  if (!res.ok) throw mapHttpError(res.status, text);
  if (!text) return null;
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new YmError('BAD_RESPONSE', 'Сервис вернул неожиданный ответ. Попробуйте ещё раз.');
  }
  return json && Object.prototype.hasOwnProperty.call(json, 'result') ? json.result : json;
}

/* ------------------------------------------------------------------ */
/*  Нормализация данных                                                */
/* ------------------------------------------------------------------ */

function coverUrl(uri, size = 400) {
  if (!uri) return '';
  let value = String(uri).trim();
  if (!value) return '';
  if (value.startsWith('//')) value = 'https:' + value;
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  return value.replace('%%', `${size}x${size}`);
}

function artistNames(list) {
  if (!Array.isArray(list)) return '';
  return list.map((a) => a && a.name).filter(Boolean).join(', ');
}

function normalizeArtists(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => a && a.name)
    .map((a) => ({ id: a.id != null ? String(a.id) : '', name: String(a.name) }));
}

function normalizeTrack(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object' || !raw.title) return null;
  const album = Array.isArray(raw.albums) && raw.albums[0] ? raw.albums[0] : null;
  const coverUri = raw.coverUri || (album && album.coverUri) || raw.ogImage || fallback.coverUri || '';
  const artists = normalizeArtists(raw.artists);
  const fallbackArtist = fallback.artistName || '';
  const names = artists.length ? artists.map((a) => a.name).join(', ') : fallbackArtist || 'Неизвестный исполнитель';
  const id = raw.id != null ? raw.id : raw.realId;
  if (id == null) return null;
  return {
    id: String(id),
    albumId: album && album.id != null ? String(album.id) : fallback.albumId != null ? String(fallback.albumId) : null,
    title: String(raw.title),
    artists,
    artistNames: names,
    album: album?.title || fallback.albumTitle || '',
    cover: coverUrl(coverUri, 400),
    coverLarge: coverUrl(coverUri, 800),
    durationMs: Number(raw.durationMs) || 0,
    explicit:
      raw.explicit === true ||
      raw.contentWarning === 'explicit' ||
      raw.contentWarning === 'explicit-lyrics' ||
      raw.contentWarning === 'explicit-cover',
    available: raw.available !== false,
    previewDurationMs: Number(raw.previewDurationMs) || 0,
  };
}

function normalizeAlbum(raw) {
  if (!raw || raw.id == null) return null;
  return {
    id: String(raw.id),
    type: 'album',
    title: raw.title || 'Без названия',
    subtitle: artistNames(raw.artists) || 'Альбом',
    artists: normalizeArtists(raw.artists),
    cover: coverUrl(raw.coverUri || raw.cover?.uri || raw.ogImage, 600),
    year: raw.year || null,
    trackCount: raw.trackCount || raw.track_count || 0,
  };
}

function normalizePlaylist(raw, fallbackUid) {
  if (!raw || raw.kind == null) return null;
  const ownerUid = raw.owner?.uid ?? raw.uid ?? fallbackUid;
  const coverUri = raw.cover?.uri || raw.ogImage || raw.coverUri || '';
  return {
    id: `${ownerUid}:${raw.kind}`,
    uid: String(ownerUid),
    kind: String(raw.kind),
    type: 'playlist',
    title: raw.title || 'Плейлист',
    subtitle: raw.owner?.name || 'Плейлист',
    ownerName: raw.owner?.name || '',
    cover: coverUrl(coverUri, 600),
    trackCount: raw.trackCount || raw.track_count || 0,
    description: raw.description || '',
  };
}

function normalizeArtist(raw) {
  if (!raw || raw.id == null) return null;
  return {
    id: String(raw.id),
    type: 'artist',
    name: raw.name || 'Исполнитель',
    cover: coverUrl(raw.cover?.uri || raw.ogImage || '', 400),
  };
}

function normalizeStatus(result) {
  const account = result?.account || {};
  const plus = result?.plus || {};
  const fullName = account.displayName || account.fullName || account.login || 'Слушатель';
  return {
    uid: account.uid != null ? String(account.uid) : '',
    login: account.login || '',
    name: fullName,
    firstName: String(fullName).split(/\s+/)[0] || fullName,
    avatar: account.avatarId ? `https://avatars.yandex.net/get-yapic/${account.avatarId}/islands-200` : '',
    hasPlus: Boolean(plus.hasPlus ?? result?.hasPlus ?? account.hasPlus ?? false),
    plusTier: plus.tier || (plus.hasPlus ? 'plus' : ''),
    email: account.email || '',
  };
}

/* ------------------------------------------------------------------ */
/*  Публичные методы                                                   */
/* ------------------------------------------------------------------ */

async function accountStatus(token) {
  const result = await request(token, '/account/status', { auth: true });
  return normalizeStatus(result);
}

async function getChart(token) {
  const result = await request(token, '/landing3/chart', {});
  const chart = result?.chart || {};
  const rawTracks = Array.isArray(chart.tracks) ? chart.tracks : [];
  const tracks = rawTracks
    .map((entry, index) => {
      const raw = entry?.track || entry;
      const track = normalizeTrack(raw, { coverUri: chart.cover?.uri });
      if (!track) return null;
      return {
        ...track,
        rank: entry?.chart?.position ?? index + 1,
        progress: entry?.chart?.progress || null,
        shift: entry?.chart?.shift ?? null,
      };
    })
    .filter(Boolean);
  return {
    type: 'chart',
    id: 'chart',
    title: result?.title || 'Чарт недели',
    description: result?.chartDescription || '',
    subtitle: 'Яндекс Музыка',
    cover: coverUrl(chart.cover?.uri, 800) || tracks[0]?.coverLarge || '',
    durationMs: chart.durationMs || tracks.reduce((sum, t) => sum + t.durationMs, 0),
    trackCount: tracks.length,
    tracks,
  };
}

async function getNewReleases(token) {
  const result = await request(token, '/landing3/new-releases', {});
  const list = Array.isArray(result?.newReleases) ? result.newReleases : [];
  const ids = list
    .slice(0, 12)
    .map((item) => (item && typeof item === 'object' ? item.id : item))
    .filter((id) => id != null);
  if (!ids.length) return [];
  const albums = await request(token, '/albums', {
    method: 'POST',
    form: { 'album-ids': ids.join(',') },
  });
  if (!Array.isArray(albums)) return [];
  return albums.map(normalizeAlbum).filter(Boolean);
}

async function getNewPlaylists(token) {
  const result = await request(token, '/landing3/new-playlists', {});
  const list = Array.isArray(result?.newPlaylists) ? result.newPlaylists : [];
  const ids = list
    .slice(0, 12)
    .map((item) => (item && typeof item === 'object' && item.kind != null ? `${item.uid}:${item.kind}` : null))
    .filter(Boolean);
  if (!ids.length) return [];
  const playlists = await request(token, '/playlists/list', {
    method: 'POST',
    form: { 'playlist-ids': ids.join(',') },
  });
  if (!Array.isArray(playlists)) return [];
  return playlists.map((p) => normalizePlaylist(p)).filter(Boolean);
}

let homeCache = { at: 0, data: null };
let chartCache = { at: 0, data: null };

async function getChartCached(token, force = false) {
  if (force) chartCache = { at: 0, data: null };
  if (chartCache.data && Date.now() - chartCache.at < 5 * 60 * 1000) return chartCache.data;
  const data = await getChart(token);
  chartCache = { at: Date.now(), data };
  return data;
}

async function getHome(token, force = false) {
  if (force) {
    homeCache = { at: 0, data: null };
    chartCache = { at: 0, data: null };
  }
  if (homeCache.data && Date.now() - homeCache.at < 5 * 60 * 1000) return homeCache.data;
  const tasks = [
    getChartCached(token).then((chart) => ({ key: 'chart', value: chart })),
    getNewReleases(token).then((albums) => ({ key: 'albums', value: albums })),
    getNewPlaylists(token).then((playlists) => ({ key: 'playlists', value: playlists })),
  ];
  const settled = await Promise.allSettled(tasks);
  const data = { chart: null, albums: [], playlists: [] };
  let firstError = null;
  for (const item of settled) {
    if (item.status === 'fulfilled') data[item.value.key] = item.value.value;
    else if (!firstError) firstError = item.reason;
  }
  if (!data.chart && !data.albums.length && !data.playlists.length) {
    throw firstError || new YmError('API_ERROR', 'Не удалось загрузить главную страницу.');
  }
  homeCache = { at: Date.now(), data };
  return data;
}

async function search(token, { query, page = 0 } = {}) {
  const text = String(query || '').trim();
  const empty = { query: text, page, tracks: [], albums: [], playlists: [], artists: [], total: 0 };
  if (!text) return empty;
  const result = await request(token, '/search', {
    query: { text, type: 'all', page, nocorrect: 'false', 'playlist-in-best': 'true' },
  });
  const tracks = (result?.tracks?.results || []).map((t) => normalizeTrack(t)).filter(Boolean);
  const albums = (result?.albums?.results || []).map((a) => normalizeAlbum(a)).filter(Boolean);
  const playlists = (result?.playlists?.results || []).map((p) => normalizePlaylist(p)).filter(Boolean);
  const artists = (result?.artists?.results || []).map((a) => normalizeArtist(a)).filter(Boolean);
  return { query: text, page, tracks, albums, playlists, artists, total: Number(result?.tracks?.total) || tracks.length };
}

async function getAlbum(token, id) {
  if (id == null || id === '') throw new YmError('BAD_REQUEST', 'Не указан альбом.');
  const a = await request(token, `/albums/${encodeURIComponent(id)}/with-tracks`, {});
  const coverUri = a?.coverUri || a?.cover?.uri || a?.ogImage || '';
  const tracks = [];
  const volumes = Array.isArray(a?.volumes) ? a.volumes : [];
  for (const volume of volumes) {
    if (!Array.isArray(volume)) continue;
    for (const raw of volume) {
      const track = normalizeTrack(raw, { coverUri, albumTitle: a?.title, albumId: a?.id });
      if (track) {
        if (!track.albumId) track.albumId = String(a.id);
        tracks.push(track);
      }
    }
  }
  const artists = normalizeArtists(a?.artists);
  return {
    type: 'album',
    id: String(a.id),
    title: a.title || 'Альбом',
    subtitle: artists.map((x) => x.name).join(', ') || 'Альбом',
    artists,
    cover: coverUrl(coverUri, 600),
    coverLarge: coverUrl(coverUri, 1000),
    description: '',
    genre: a.genre || '',
    year: a.year || null,
    releaseDate: a.releaseDate || '',
    durationMs: tracks.reduce((sum, t) => sum + t.durationMs, 0),
    trackCount: tracks.length,
    tracks,
  };
}

async function getPlaylist(token, { uid, kind }) {
  if (uid == null || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  const p = await request(token, `/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`, { auth: true });
  const coverUri = p?.cover?.uri || p?.ogImage || p?.coverUri || '';
  const tracks = [];
  const entries = Array.isArray(p?.tracks) ? p.tracks : [];
  for (const entry of entries) {
    const raw = entry?.track || entry;
    const track = normalizeTrack(raw, { coverUri });
    if (track) tracks.push(track);
  }
  return {
    type: 'playlist',
    id: `${uid}:${kind}`,
    uid: String(uid),
    kind: String(kind),
    revision: Number(p?.revision ?? 0),
    ownerUid: String(p?.owner?.uid ?? uid),
    title: p?.title || 'Плейлист',
    subtitle: p?.owner?.name || 'Плейлист',
    ownerName: p?.owner?.name || '',
    cover: coverUrl(coverUri, 600),
    coverLarge: coverUrl(coverUri, 1000),
    description: p?.description || '',
    durationMs: p?.durationMs || tracks.reduce((sum, t) => sum + t.durationMs, 0),
    trackCount: tracks.length,
    tracks,
  };
}

async function getUserPlaylists(token, uid) {
  const result = await request(token, `/users/${encodeURIComponent(uid)}/playlists/list`, { auth: true });
  const list = Array.isArray(result) ? result : [];
  return list
    .map((p) => normalizePlaylist(p, uid))
    .filter(Boolean)
    .map((p) => ({ ...p, subtitle: p.trackCount ? `${p.trackCount} ${plural(p.trackCount, 'трек', 'трека', 'треков')}` : 'Плейлист' }));
}

const TRACKS_BULK_SIZE = 100;

function rawTrackId(raw) {
  if (!raw || typeof raw !== 'object') return '';
  if (raw.id != null) return String(raw.id);
  if (raw.realId != null) return String(raw.realId);
  return '';
}

/**
 * Загружает полные объекты треков по id. Библиотека лайков хранит только
 * короткие записи { id, albumId, timestamp }, поэтому треки нужно «дозаполнить».
 */
async function fetchTracksByIds(token, ids) {
  const unique = [...new Set(ids.map(String).filter(Boolean))];
  const map = new Map();
  if (!unique.length) return map;

  const fatal = (err) => err && ['AUTH_EXPIRED', 'AUTH_REQUIRED', 'TIMEOUT', 'NETWORK'].includes(err.code);

  for (let i = 0; i < unique.length; i += TRACKS_BULK_SIZE) {
    const chunk = unique.slice(i, i + TRACKS_BULK_SIZE);
    try {
      const list = await request(token, '/tracks', {
        method: 'POST',
        auth: true,
        form: { 'track-ids': chunk.join(',') },
      });
      if (Array.isArray(list)) {
        for (const raw of list) {
          const id = rawTrackId(raw);
          if (id) map.set(id, raw);
        }
      }
    } catch (err) {
      if (fatal(err)) throw err;
      // Если пакетный запрос не прошёл, ниже попробуем получить треки по одному.
    }
  }

  const missing = unique.filter((id) => !map.has(id));
  if (missing.length) {
    const queue = missing.slice();
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          const res = await request(token, `/tracks/${encodeURIComponent(id)}`, { auth: true });
          const raw = Array.isArray(res) ? res[0] : res;
          if (raw && rawTrackId(raw)) map.set(id, raw);
        } catch (err) {
          if (fatal(err)) throw err;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  }

  return map;
}

async function getLikes(token, uid) {
  const result = await request(token, `/users/${encodeURIComponent(uid)}/likes/tracks`, {
    auth: true,
    query: { 'if-modified-since-revision': 0 },
  });
  const entries = Array.isArray(result?.library?.tracks)
    ? result.library.tracks
    : Array.isArray(result?.tracks)
      ? result.tracks
      : [];

  const ids = [];
  const fallbackById = new Map();
  for (const entry of entries) {
    const id = rawTrackId(entry?.track || entry);
    if (!id) continue;
    ids.push(id);
    const albumId = entry?.albumId ?? entry?.track?.albumId;
    if (albumId != null) fallbackById.set(id, { albumId: String(albumId) });
  }

  const fullById = await fetchTracksByIds(token, ids);
  const tracks = [];
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const raw = fullById.get(id);
    if (!raw) continue;
    const track = normalizeTrack(raw, fallbackById.get(id) || {});
    if (track) tracks.push(track);
  }
  return { tracks, ids: tracks.map((t) => t.id) };
}

async function toggleLike(token, uid, { trackId, like }) {
  if (trackId == null || trackId === '') throw new YmError('BAD_REQUEST', 'Не указан трек.');
  const action = like ? 'add-multiple' : 'remove';
  await request(token, `/users/${encodeURIComponent(uid)}/likes/tracks/${action}`, {
    method: 'POST',
    auth: true,
    form: { 'track-ids': String(trackId) },
  });
  return { trackId: String(trackId), liked: Boolean(like) };
}

/* ------------------------------------------------------------------ */
/*  Исполнители                                                        */
/* ------------------------------------------------------------------ */

const GENRE_LABELS = {
  rusrap: 'Русский рэп',
  rap: 'Рэп',
  hiphop: 'Хип-хоп',
  pop: 'Поп',
  rock: 'Рок',
  rusrock: 'Русский рок',
  alternative: 'Альтернатива',
  indie: 'Инди',
  electronic: 'Электроника',
  dance: 'Танцевальная',
  house: 'Хаус',
  techno: 'Техно',
  trance: 'Транс',
  dubstep: 'Дабстеп',
  dnb: 'Drum & Bass',
  metal: 'Метал',
  heavymetal: 'Хэви-метал',
  hardrock: 'Хард-рок',
  punk: 'Панк',
  postrock: 'Пост-рок',
  jazz: 'Джаз',
  blues: 'Блюз',
  classical: 'Классика',
  rnb: 'R&B',
  soul: 'Соул',
  funk: 'Фанк',
  reggae: 'Регги',
  reggaeton: 'Реггетон',
  shanson: 'Шансон',
  chanson: 'Шансон',
  estrada: 'Эстрада',
  folk: 'Фолк',
  singer: 'Авторская песня',
  romans: 'Романсы',
  soundtrack: 'Саундтреки',
  instrumental: 'Инструментальная',
  ambient: 'Эмбиент',
  'lo-fi': 'Lo-Fi',
  trip: 'Трип-хоп',
  idm: 'IDM',
  psychedelic: 'Психоделика',
  progressive: 'Прогрессив',
  russian: 'Русская',
  foreign: 'Зарубежная',
  kids: 'Детская',
  relaxation: 'Релакс',
  anime: 'Аниме',
  indian: 'Индийская',
  kpop: 'K-Pop',
  jpop: 'J-Pop',
};

function genreLabel(tag) {
  const key = String(tag || '').toLowerCase();
  return GENRE_LABELS[key] || tag;
}

function artistAlbumCard(raw) {
  const album = normalizeAlbum(raw);
  if (!album) return null;
  const year = raw.year || (raw.releaseDate ? String(raw.releaseDate).slice(0, 4) : null);
  const kind = raw.type === 'single' ? 'Сингл' : raw.type === 'compilation' ? 'Сборник' : raw.type === 'ep' ? 'EP' : 'Альбом';
  const bits = [];
  if (year) bits.push(String(year));
  bits.push(kind);
  if (album.trackCount) bits.push(`${album.trackCount} ${plural(album.trackCount, 'трек', 'трека', 'треков')}`);
  return { ...album, year, subtitle: bits.join(' · ') };
}

async function getArtist(token, id) {
  if (id == null || id === '') throw new YmError('BAD_REQUEST', 'Не указан исполнитель.');
  const aid = encodeURIComponent(id);
  const [briefRes, directRes] = await Promise.allSettled([
    request(token, `/artists/${aid}/brief-info`, { auth: true, timeout: 15000 }),
    request(token, `/artists/${aid}/direct-albums`, { auth: true, timeout: 15000 }),
  ]);
  if (briefRes.status === 'rejected' && directRes.status === 'rejected') {
    throw briefRes.reason || directRes.reason;
  }
  const brief = (briefRes.status === 'fulfilled' && briefRes.value) || {};
  let rawArtist = brief.artist || null;
  if (!rawArtist) {
    const main = await request(token, `/artists/${aid}`, { auth: true, timeout: 15000 });
    rawArtist = main?.artist || main || {};
    if (!Array.isArray(brief.popularTracks) && Array.isArray(main?.popularTracks)) brief.popularTracks = main.popularTracks;
    if (!Array.isArray(brief.similarArtists) && Array.isArray(main?.similarArtists)) brief.similarArtists = main.similarArtists;
    if (!Array.isArray(brief.albums) && Array.isArray(main?.albums)) brief.albums = main.albums;
    if (!Array.isArray(brief.alsoAlbums) && Array.isArray(main?.alsoAlbums)) brief.alsoAlbums = main.alsoAlbums;
  }

  const coverUri = rawArtist.cover?.uri || rawArtist.ogImage || '';
  const genres = [];
  for (const g of Array.isArray(rawArtist.genres) ? rawArtist.genres : []) {
    const label = genreLabel(g);
    if (label && !genres.includes(label)) genres.push(label);
  }

  const descriptionRaw = rawArtist.description?.text || rawArtist.description || '';
  const description = String(descriptionRaw).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  const stats = brief.stats || {};
  const countsRaw = rawArtist.counts || {};
  const directAlbums = directRes.status === 'fulfilled' ? directRes.value?.albums : null;
  const albumSource = Array.isArray(directAlbums) && directAlbums.length
    ? directAlbums
    : Array.isArray(brief.albums) && brief.albums.length
      ? brief.albums
      : Array.isArray(brief.alsoAlbums)
        ? brief.alsoAlbums
        : [];
  const albums = albumSource.map(artistAlbumCard).filter(Boolean);

  const popularTracks = (Array.isArray(brief.popularTracks) ? brief.popularTracks : [])
    .map((raw) => normalizeTrack(raw))
    .filter(Boolean);

  const playlists = (Array.isArray(brief.playlists) ? brief.playlists : [])
    .map((p) => normalizePlaylist(p, p?.uid))
    .filter(Boolean)
    .map((p) => ({ ...p, subtitle: p.trackCount ? `${p.trackCount} ${plural(p.trackCount, 'трек', 'трека', 'треков')}` : 'Плейлист' }));

  const similar = (Array.isArray(brief.similarArtists) ? brief.similarArtists : [])
    .map((a) => normalizeArtist(a))
    .filter(Boolean);

  return {
    id: String(rawArtist.id ?? id),
    type: 'artist',
    name: rawArtist.name || 'Исполнитель',
    cover: coverUrl(coverUri, 600),
    coverLarge: coverUrl(coverUri, 1000),
    description,
    genres,
    listeners: Number(stats.lastMonthListeners) || 0,
    listenersDelta: Number(stats.lastMonthListenersDelta) || 0,
    counts: {
      tracks: Number(countsRaw.tracks) || 0,
      albums: Number(countsRaw.directAlbums ?? albums.length) || albums.length,
    },
    popularTracks,
    albums,
    playlists,
    similar,
  };
}

/* ------------------------------------------------------------------ */
/*  «Моя волна» (радио-сессии)                                         */
/* ------------------------------------------------------------------ */

function roundSeconds(value) {
  return Math.max(0, Math.round((Number(value) || 0) * 10) / 10);
}

function buildWaveFeedback(input) {
  if (!input || !input.type) return null;
  const type = String(input.type);
  const ts = input.timestamp ? new Date(input.timestamp).toISOString() : new Date().toISOString();
  const event = { type, timestamp: ts };
  if (type === 'radioStarted') {
    if (input.from) event.from = String(input.from);
  } else if (type === 'trackFinished') {
    if (!input.trackId) return null;
    event.trackId = String(input.trackId);
    event.totalPlayedSeconds = roundSeconds(input.playedSeconds);
    if (input.trackLengthSeconds != null) event.trackLengthSeconds = roundSeconds(input.trackLengthSeconds);
  } else if (type === 'skip') {
    if (!input.trackId) return null;
    event.trackId = String(input.trackId);
    event.totalPlayedSeconds = roundSeconds(input.playedSeconds);
  } else if (['trackStarted', 'like', 'unlike', 'dislike', 'undislike'].includes(type)) {
    if (!input.trackId) return null;
    event.trackId = String(input.trackId);
  } else {
    return null;
  }
  const out = { event };
  if (input.batchId) out.batchId = String(input.batchId);
  return out;
}

const WAVE_FATAL = new Set(['AUTH_EXPIRED', 'AUTH_REQUIRED', 'TIMEOUT', 'NETWORK']);

async function normalizeRotorSequence(token, sequence, extra) {
  const rawItems = (Array.isArray(sequence) ? sequence : []).filter((item) => item && item.type === 'track' && item.track);
  const missing = rawItems.map((item) => rawTrackId(item.track)).filter((id) => {
    if (!id) return false;
    const item = rawItems.find((x) => rawTrackId(x.track) === id);
    return item && !normalizeTrack(item.track);
  });
  let fallback = new Map();
  if (missing.length) {
    try {
      fallback = await fetchTracksByIds(token, missing);
    } catch (err) {
      if (WAVE_FATAL.has(err?.code)) throw err;
    }
  }
  const out = [];
  const seen = new Set();
  for (const item of rawItems) {
    const raw = item.track;
    const id = rawTrackId(raw);
    if (id && seen.has(id)) continue;
    let track = normalizeTrack(raw);
    if (!track && id && fallback.has(id)) track = normalizeTrack(fallback.get(id));
    if (!track) continue;
    if (id) seen.add(id);
    out.push({ ...track, ...extra });
  }
  return out;
}

async function waveStart(token, payload = {}) {
  const seedInput = payload && payload.seed;
  const seeds = (Array.isArray(seedInput) ? seedInput : seedInput ? [seedInput] : ['user:onyourwave'])
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  if (!seeds.length) seeds.push('user:onyourwave');
  const result = await request(token, '/rotor/session/new', {
    method: 'POST',
    auth: true,
    timeout: 20000,
    jsonBody: { seeds, includeTracksInResponse: true, interactive: true },
  });
  const sessionId = result?.radioSessionId;
  const batchId = result?.batchId || '';
  if (!sessionId) throw new YmError('BAD_RESPONSE', 'Не удалось запустить волну. Попробуйте ещё раз.');
  const tracks = await normalizeRotorSequence(token, result?.sequence, { waveSessionId: sessionId, waveBatchId: batchId });
  if (!tracks.length) throw new YmError('UNAVAILABLE', 'Волна не вернула ни одного трека. Попробуйте ещё раз.');
  return { sessionId, batchId, tracks, terminated: Boolean(result?.terminated) };
}

async function waveNext(token, payload = {}) {
  const sessionId = payload && payload.sessionId;
  if (!sessionId) throw new YmError('BAD_REQUEST', 'Сессия волны не запущена.');
  const queue = Array.isArray(payload.queue) ? payload.queue.map(String) : [];
  const body = { queue };
  if (Array.isArray(payload.feedbacks) && payload.feedbacks.length) {
    const feedbacks = payload.feedbacks.map(buildWaveFeedback).filter(Boolean);
    if (feedbacks.length) body.feedbacks = feedbacks;
  }
  const result = await request(token, `/rotor/session/${encodeURIComponent(sessionId)}/tracks`, {
    method: 'POST',
    auth: true,
    timeout: 20000,
    jsonBody: body,
  });
  const unknownSession = Boolean(result?.unknownSession);
  const batchId = result?.batchId || '';
  const tracks = unknownSession
    ? []
    : await normalizeRotorSequence(token, result?.sequence, { waveSessionId: sessionId, waveBatchId: batchId });
  return { sessionId, batchId, tracks, unknownSession, terminated: Boolean(result?.terminated) };
}

async function waveFeedback(token, payload = {}) {
  const sessionId = payload && payload.sessionId;
  if (!sessionId) throw new YmError('BAD_REQUEST', 'Сессия волны не запущена.');
  const feedback = payload.feedback || {};
  const built = buildWaveFeedback({ ...feedback, batchId: feedback.batchId || payload.batchId });
  if (!built) throw new YmError('BAD_REQUEST', 'Некорректное событие волны.');
  await request(token, `/rotor/session/${encodeURIComponent(sessionId)}/feedback`, {
    method: 'POST',
    auth: true,
    timeout: 12000,
    jsonBody: built,
  });
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  Текст песни (LRC с таймкодами или обычный текст)                   */
/* ------------------------------------------------------------------ */

const lyricsCache = new Map(); // trackId -> { data, at, ttl }
const lyricsPending = new Map();
const LYRICS_TTL = 6 * 60 * 60 * 1000;
const LYRICS_MISS_TTL = 10 * 60 * 1000;

async function signLyrics(trackId) {
  const ts = Math.floor(Date.now() / 1000);
  // Desktop-клиент подписывает запрос текста тем же ключом, что и file-info:
  // HMAC-SHA256(key, trackId + timestamp) в base64.
  const sign = await hmacSha256Base64(SIGN_KEY_DESKTOP, `${trackId}${ts}`);
  return { ts, sign };
}

function parseLrc(text) {
  const source = String(text || '').replace(/\r/g, '');
  const offsetMatch = source.match(/\[offset:([+-]?\d+)\]/i);
  const offset = offsetMatch ? Number(offsetMatch[1]) || 0 : 0;
  const out = [];
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const times = [];
    let rest = line;
    let m;
    while ((m = rest.match(/^\[([^\]]+)\]/))) {
      const inner = m[1].trim();
      const tm = inner.match(/^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/);
      if (tm) {
        const frac = tm[3] ? Number(`0.${tm[3]}`) * 1000 : 0;
        times.push(Math.round((Number(tm[1]) * 60 + Number(tm[2])) * 1000 + frac));
      }
      rest = rest.slice(m[0].length).trimStart();
    }
    if (!times.length) continue; // служебные теги [ar:], [ti:], [offset:] и т.п.
    const content = rest
      .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!content) continue; // пустые строки = инструментальные паузы, пропускаем
    for (const t of times) out.push({ timeMs: Math.max(0, t + offset), text: content });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  const seen = new Set();
  return out.filter((l) => {
    const key = `${l.timeMs}|${l.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function parsePlainLyrics(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((line) => ({ timeMs: null, text: line }));
}

async function fetchLyricsText(token, trackId, format) {
  const { ts, sign } = await signLyrics(trackId);
  const result = await request(token, `/tracks/${encodeURIComponent(trackId)}/lyrics`, {
    auth: true,
    query: { format, timeStamp: ts, sign },
    timeout: 15000,
  });
  const url = result?.downloadUrl;
  if (!url || !/^https:\/\//i.test(url)) {
    throw new YmError('UNAVAILABLE', 'Сервис не вернул текст песни.');
  }
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT } }, 15000);
  if (!res.ok) throw new YmError('UNAVAILABLE', 'Не удалось загрузить текст песни.');
  const text = await res.text();
  if (!text) return '';
  return text.length > 600 * 1024 ? text.slice(0, 600 * 1024) : text;
}

const LYRICS_EMPTY = { available: false, synced: false, lines: [] };

async function loadLyrics(token, trackId) {
  const trackRes = await request(token, `/tracks/${encodeURIComponent(trackId)}`, { auth: true });
  const rawTrack = Array.isArray(trackRes) ? trackRes[0] : trackRes;
  const info = rawTrack?.lyricsInfo || {};
  const hasSync = info.hasAvailableSyncLyrics === true;
  const hasText = info.hasAvailableTextLyrics === true;
  if (!hasSync && !hasText) return { ...LYRICS_EMPTY };

  let format = hasSync ? 'LRC' : 'TEXT';
  let lines = [];
  let synced = false;

  const raw = await fetchLyricsText(token, trackId, format);
  if (format === 'LRC') {
    lines = parseLrc(raw);
    synced = lines.length > 0;
    if (!lines.length && hasText) {
      format = 'TEXT';
      lines = parsePlainLyrics(await fetchLyricsText(token, trackId, 'TEXT'));
      synced = false;
    } else if (!lines.length) {
      lines = parsePlainLyrics(raw);
      synced = false;
    }
  } else {
    lines = parsePlainLyrics(raw);
    synced = false;
  }
  if (!lines.length) return { ...LYRICS_EMPTY };
  return { available: true, synced, format, lines };
}

async function getLyrics(token, { id } = {}) {
  if (!token) throw new YmError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы смотреть текст песни.');
  if (id == null || id === '') throw new YmError('BAD_REQUEST', 'Не указан трек.');
  const trackId = String(id);
  const cached = lyricsCache.get(trackId);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.data;
  if (lyricsPending.has(trackId)) return lyricsPending.get(trackId);

  const job = (async () => {
    let data;
    try {
      data = await loadLyrics(token, trackId);
    } catch (err) {
      if (err && (err.code === 'NOT_FOUND' || err.code === 'FORBIDDEN' || err.code === 'UNAVAILABLE')) {
        data = { ...LYRICS_EMPTY };
      } else {
        throw err;
      }
    }
    lyricsCache.set(trackId, {
      data,
      at: Date.now(),
      ttl: data.available ? LYRICS_TTL : LYRICS_MISS_TTL,
    });
    if (lyricsCache.size > 200) lyricsCache.delete(lyricsCache.keys().next().value);
    return data;
  })();
  lyricsPending.set(trackId, job);
  try {
    return await job;
  } finally {
    lyricsPending.delete(trackId);
  }
}

/* ------------------------------------------------------------------ */
/*  Получение прямой ссылки на аудио                                   */
/* ------------------------------------------------------------------ */

const urlCache = new Map(); // key -> { url, preview, at, quality }

async function signFileInfo(trackId, quality, codecs, transport, key = SIGN_KEY_DESKTOP) {
  const ts = Math.floor(Date.now() / 1000);
  const message = `${ts}${trackId}${quality}${codecs.join('')}${transport}`;
  const sign = (await hmacSha256Base64(key, message)).slice(0, -1);
  return { ts, sign };
}

function parseDownloadXml(xml) {
  const pick = (tag) => {
    const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
    return match ? match[1].trim() : '';
  };
  const host = pick('host');
  const path = pick('path');
  const ts = pick('ts');
  const s = pick('s');
  if (!host || !path || !ts || !s) return null;
  const sign = md5Hex(SIGN_SALT + path.slice(1) + s);
  return `https://${host}/get-mp3/${sign}/${ts}${path}`;
}

function pickDownloadInfo(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const scored = list
    .filter((item) => item && item.downloadInfoUrl)
    .map((item) => {
      const bitrate = Number(item.bitrateInKbps || item.bitrate_in_kbps || 0);
      const codec = String(item.codec || '').toLowerCase();
      const preview = Boolean(item.preview);
      let score = bitrate;
      if (codec === 'mp3') score += 8;
      if (preview) score -= 10000;
      return { ...item, _score: score, _preview: preview };
    })
    .sort((a, b) => b._score - a._score);
  return scored[0] || null;
}

async function resolveViaDownloadInfo(token, trackId) {
  const info = await request(token, `/tracks/${encodeURIComponent(trackId)}/download-info`, { auth: true });
  const best = pickDownloadInfo(info);
  if (!best) throw new YmError('UNAVAILABLE', 'Для этого трека нет доступного аудио.');
  const res = await fetchWithTimeout(best.downloadInfoUrl, { headers: { 'User-Agent': USER_AGENT } }, 12000);
  if (!res.ok) throw new YmError('UNAVAILABLE', 'Не удалось получить ссылку на аудио.');
  const xml = await res.text();
  const url = parseDownloadXml(xml);
  if (!url) throw new YmError('UNAVAILABLE', 'Сервис вернул ссылку неизвестного формата.');
  return { url, preview: best._preview, quality: best.codec || 'mp3' };
}

async function resolveViaSignedFileInfo(token, trackId, endpoint = '/get-file-info') {
  const quality = 'hq';
  const transport = 'raw';
  const { ts, sign } = await signFileInfo(trackId, quality, CODECS, transport);
  const result = await request(token, endpoint, {
    auth: true,
    query: {
      ts,
      trackId,
      quality,
      codecs: CODECS.join(','),
      transports: transport,
      sign,
    },
    headers: { 'X-Yandex-Music-Client': DESKTOP_CLIENT },
  });
  const info = result?.download_info || result;
  const urls = Array.isArray(info?.urls) ? info.urls : [];
  const url = info?.url || urls[0];
  if (!url) throw new YmError('UNAVAILABLE', 'Не удалось получить ссылку на аудио.');
  return { url, preview: false, quality: info?.codec || 'hq' };
}

async function resolveTrackUrl(token, { id, albumId } = {}) {
  if (!id) throw new YmError('BAD_REQUEST', 'Не указан трек.');
  if (!token) throw new YmError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы слушать треки.');
  const key = `${id}:${albumId || ''}`;
  const cached = urlCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return { url: cached.url, preview: cached.preview, quality: cached.quality, cached: true };
  }

  const candidates = [];
  if (albumId) candidates.push(`${id}:${albumId}`);
  candidates.push(String(id));

  let lastError = null;
  for (const candidate of candidates) {
    try {
      const data = await resolveViaDownloadInfo(token, candidate);
      urlCache.set(key, { ...data, at: Date.now() });
      return data;
    } catch (err) {
      if (err.code === 'AUTH_EXPIRED' || err.code === 'AUTH_REQUIRED' || err.code === 'TIMEOUT' || err.code === 'NETWORK') throw err;
      lastError = err;
    }
  }

  for (const candidate of candidates) {
    for (const endpoint of ['/get-file-info', '/resources/v2/file-info']) {
      try {
        const data = await resolveViaSignedFileInfo(token, candidate, endpoint);
        urlCache.set(key, { ...data, at: Date.now() });
        return data;
      } catch (err) {
        if (err.code === 'AUTH_EXPIRED' || err.code === 'AUTH_REQUIRED' || err.code === 'TIMEOUT' || err.code === 'NETWORK') throw err;
        lastError = err;
      }
    }
  }

  throw lastError || new YmError('UNAVAILABLE', 'Трек сейчас недоступен для прослушивания.');
}

function invalidateTrackUrl({ id, albumId } = {}) {
  urlCache.delete(`${id}:${albumId || ''}`);
}

async function fetchPlaylistRaw(token, uid, kind) {
  const p = await request(token, `/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`, { auth: true });
  if (!p || typeof p !== 'object') throw new YmError('NOT_FOUND', 'Плейлист не найден.');
  return p;
}

function playlistEntries(raw) {
  return Array.isArray(raw?.tracks) ? raw.tracks : [];
}

function playlistEntryTrack(entry) {
  const t = entry && entry.track ? entry.track : entry;
  const id = t?.id ?? t?.realId ?? entry?.id;
  const album =
    entry?.albumId ??
    entry?.album_id ??
    (Array.isArray(t?.albums) && t.albums[0] && t.albums[0].id != null ? t.albums[0].id : null);
  return { id: id != null ? String(id) : '', albumId: album != null ? String(album) : '' };
}

async function changePlaylist(token, uid, kind, revision, operations) {
  const rev = Number(revision) || 0;
  const res = await request(token, `/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}/change`, {
    method: 'POST',
    auth: true,
    form: {
      kind: String(kind),
      revision: String(rev),
      diff: JSON.stringify(operations),
    },
  });
  return { res, revision: Number(res?.revision ?? rev + 1) };
}

async function createPlaylist(token, { uid, title, visibility = 'public' } = {}) {
  if (!uid) throw new YmError('BAD_REQUEST', 'Не указан пользователь.');
  const name = String(title || '').trim();
  if (!name) throw new YmError('BAD_REQUEST', 'Введите название плейлиста.');
  const res = await request(token, `/users/${encodeURIComponent(uid)}/playlists/create`, {
    method: 'POST',
    auth: true,
    form: { title: name, visibility: visibility === 'private' ? 'private' : 'public' },
  });
  const playlist = normalizePlaylist(res, uid);
  if (!playlist) throw new YmError('BAD_RESPONSE', 'Не удалось создать плейлист.');
  return playlist;
}

// Yandex Music меняет метаданные плейлиста отдельными методами /name,
// /visibility и /description; общего /edit в API нет (он отвечает 404).
async function editPlaylist(token, { uid, kind, title, visibility, description, revision } = {}) {
  if (!uid || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  const hasTitle = title !== undefined && title !== null;
  const hasVisibility = visibility === 'public' || visibility === 'private';
  const hasDescription = description !== undefined && description !== null;
  if (!hasTitle && !hasVisibility && !hasDescription) {
    throw new YmError('BAD_REQUEST', 'Нечего изменять в плейлисте.');
  }
  const name = hasTitle ? String(title).trim() : '';
  if (hasTitle && !name) throw new YmError('BAD_REQUEST', 'Введите название плейлиста.');
  const base = `/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`;

  if (hasTitle) {
    await request(token, `${base}/name`, { method: 'POST', auth: true, form: { value: name } });
  }
  if (hasVisibility) {
    await request(token, `${base}/visibility`, { method: 'POST', auth: true, form: { value: visibility } });
  }
  if (hasDescription) {
    await request(token, `${base}/description`, {
      method: 'POST',
      auth: true,
      form: { value: String(description) },
    });
  }
  return { ok: true, ...(hasTitle ? { title: name } : {}), ...(hasVisibility ? { visibility } : {}) };
}

async function deletePlaylist(token, { uid, kind, revision } = {}) {
  if (!uid || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  const base = `/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`;
  try {
    await request(token, `${base}/delete`, { method: 'POST', auth: true });
    return { ok: true };
  } catch (err) {
    if (['AUTH_EXPIRED', 'AUTH_REQUIRED', 'NETWORK', 'TIMEOUT'].includes(err.code)) throw err;
    let rev = Number(revision);
    if (!Number.isFinite(rev) || rev <= 0) {
      try {
        rev = Number((await fetchPlaylistRaw(token, uid, kind))?.revision) || 0;
      } catch {
        rev = 0;
      }
    }
    await request(token, base, { method: 'DELETE', auth: true, query: { revision: String(rev) } });
    return { ok: true };
  }
}

// Изменение состава треков идёт через POST .../change с JSON-массивом
// операций diff: [{ op: 'insert', at, tracks: [{ id, albumId }] }] или
// [{ op: 'delete', from, to }] (to не включается).
async function addTrackToPlaylist(token, { uid, kind, trackId, albumId, revision, at } = {}) {
  if (!uid || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  if (trackId == null || trackId === '') throw new YmError('BAD_REQUEST', 'Не указан трек.');

  let resolvedAlbum = albumId != null && albumId !== '' ? String(albumId) : '';
  if (!resolvedAlbum) {
    const rawTrack = await request(token, `/tracks/${encodeURIComponent(trackId)}`, { auth: true });
    const t = Array.isArray(rawTrack) ? rawTrack[0] : rawTrack;
    const album = t?.albums?.[0]?.id;
    if (album == null) throw new YmError('BAD_REQUEST', 'Не удалось определить альбом трека.');
    resolvedAlbum = String(album);
  }

  const raw = await fetchPlaylistRaw(token, uid, kind);
  const entries = playlistEntries(raw);
  const rev = Number(revision) > 0 ? Number(revision) : Number(raw?.revision) || 0;
  const requestedAt = Number(at);
  const insertAt = Number.isInteger(requestedAt) && requestedAt >= 0 && requestedAt <= entries.length ? requestedAt : entries.length;
  const { revision: nextRevision } = await changePlaylist(token, uid, kind, rev, [
    {
      op: 'insert',
      at: insertAt,
      tracks: [{ id: String(trackId), albumId: resolvedAlbum }],
    },
  ]);
  return { ok: true, revision: nextRevision };
}

async function removeTrackFromPlaylist(token, { uid, kind, trackId, albumId, revision, index } = {}) {
  if (!uid || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  if (trackId == null && index == null) throw new YmError('BAD_REQUEST', 'Не указан трек.');

  const raw = await fetchPlaylistRaw(token, uid, kind);
  const entries = playlistEntries(raw);
  let removeIndex = Number(index);
  if (!Number.isInteger(removeIndex) || removeIndex < 0 || removeIndex >= entries.length) {
    removeIndex = -1;
    let fallback = -1;
    const wantId = trackId != null ? String(trackId) : '';
    const wantAlbum = albumId != null && albumId !== '' ? String(albumId) : '';
    for (let i = 0; i < entries.length; i += 1) {
      const item = playlistEntryTrack(entries[i]);
      if (item.id !== wantId) continue;
      if (!wantAlbum || item.albumId === wantAlbum) {
        fallback = i;
        break;
      }
      if (fallback < 0) fallback = i;
    }
    if (fallback >= 0) removeIndex = fallback;
  }
  if (removeIndex < 0) {
    throw new YmError('NOT_FOUND', 'Трек не найден в плейлисте. Возможно, список уже обновился.');
  }

  const rev = Number(revision) > 0 ? Number(revision) : Number(raw?.revision) || 0;
  const { revision: nextRevision } = await changePlaylist(token, uid, kind, rev, [
    { op: 'delete', from: removeIndex, to: removeIndex + 1 },
  ]);
  return { ok: true, revision: nextRevision };
}

async function toggleLikePlaylist(token, { uid, ownerUid, kind, like } = {}) {
  if (!uid || ownerUid == null || kind == null) throw new YmError('BAD_REQUEST', 'Не указан плейлист.');
  const action = like ? 'add-multiple' : 'remove';
  await request(token, `/users/${encodeURIComponent(uid)}/likes/playlists/${action}`, {
    method: 'POST',
    auth: true,
    form: { 'playlist-ids': `${ownerUid}:${kind}` },
  });
  return { ok: true, liked: Boolean(like) };
}

function plural(n, one, few, many) {
  const abs = Math.abs(Number(n)) || 0;
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/* ─── shared/rpc.js ─── */
/**
 * RPC-каналы веб-версии athead — точное повторение IPC-обработчиков
 * electron/main.cjs (registerIpc). Возвращают тот же конверт, что и preload:
 *   { ok: true, data } | { ok: false, error: { code, message, status } }
 * Токен не хранится на сервере: он приходит в заголовке X-At-Head-Token.
 */


function cleanToken(value) {
  let v = String(value || '').trim();
  v = v.replace(/^["']|["']$/g, '').replace(/\s+/g, '');
  v = v.replace(/^(OAuth|Bearer)\s*/i, '');
  return v;
}

function tokenTail(token) {
  return token ? token.slice(-4) : '';
}

function serializeError(err) {
  return {
    code: (err && err.code) || 'ERROR',
    message: (err && err.message) || 'Что-то пошло не так. Попробуйте ещё раз.',
    status: (err && err.status) || 0,
  };
}

async function authStatus(token) {
  const t = cleanToken(token);
  if (!t) return { connected: false, tokenPresent: false };
  try {
    const account = await accountStatus(t);
    return { connected: true, account, tokenTail: tokenTail(t), hasRefresh: false };
  } catch (err) {
    if (err.code === 'AUTH_EXPIRED' || err.code === 'FORBIDDEN' || err.code === 'BAD_REQUEST') {
      return { connected: false, tokenPresent: true, expired: true, message: err.message };
    }
    return { connected: false, tokenPresent: true, offline: true, message: err.message };
  }
}

async function authSave(input) {
  const accessToken = cleanToken(input && input.accessToken);
  const refreshToken = cleanToken(input && input.refreshToken);
  if (!accessToken) throw new YmError('BAD_REQUEST', 'Вставьте access token.');
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(accessToken)) {
    throw new YmError('BAD_REQUEST', 'Токен выглядит некорректно: проверьте, что скопировали его целиком.');
  }
  let account;
  try {
    account = await accountStatus(accessToken);
  } catch (err) {
    if (err.code === 'AUTH_EXPIRED' || err.code === 'FORBIDDEN') {
      throw new YmError(
        'AUTH_EXPIRED',
        'Токен не подошёл: Яндекс Музыка его не приняла. Проверьте, что это действующий access_token для Яндекс Музыки.'
      );
    }
    throw err;
  }
  return { account, tokenTail: tokenTail(accessToken), hasRefresh: Boolean(refreshToken) };
}

function requireAccessToken(token) {
  const t = cleanToken(token);
  if (!t) throw new YmError('AUTH_REQUIRED', 'Подключите Яндекс Музыку, чтобы продолжить.');
  return t;
}

/** Обработчик канала: (arguments, token) → Promise<data>. */
const CHANNELS = {
  'ym:auth:status': (_args, token) => authStatus(token),
  'ym:auth:save': (args) => authSave((args && args[0]) || {}),
  'ym:auth:logout': () => ({ ok: true }),

  'ym:home': (args) => getHome(null, Boolean(args && args[0])),
  'ym:chart': () => getChartCached(null),
  'ym:search': (args) => search(null, (args && args[0]) || {}),
  'ym:album': (args) => getAlbum(null, args && args[0]),
  'ym:playlist': (args, token) => getPlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:create': (args, token) => createPlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:edit': (args, token) => editPlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:delete': (args, token) => deletePlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:add-track': (args, token) => addTrackToPlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:remove-track': (args, token) => removeTrackFromPlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists:toggle-like': (args, token) => toggleLikePlaylist(requireAccessToken(token), (args && args[0]) || {}),
  'ym:playlists': (args, token) => getUserPlaylists(requireAccessToken(token), args && args[0]),
  'ym:likes:list': (args, token) => getLikes(requireAccessToken(token), args && args[0]),
  'ym:likes:toggle': (args, token) => {
    const payload = (args && args[0]) || {};
    return toggleLike(requireAccessToken(token), payload && payload.uid, payload);
  },
  'ym:artist': (args, token) => getArtist(requireAccessToken(token), args && args[0]),
  'ym:wave:start': (args, token) => waveStart(requireAccessToken(token), (args && args[0]) || {}),
  'ym:wave:next': (args, token) => waveNext(requireAccessToken(token), (args && args[0]) || {}),
  'ym:wave:feedback': (args, token) => waveFeedback(requireAccessToken(token), (args && args[0]) || {}),
  'ym:track-url': (args, token) => resolveTrackUrl(requireAccessToken(token), (args && args[0]) || {}),
  'ym:url:invalidate': (args) => {
    invalidateTrackUrl((args && args[0]) || {});
    return { ok: true };
  },
  'ym:lyrics': (args, token) => getLyrics(requireAccessToken(token), (args && args[0]) || {}),
};

/**
 * Выполнить RPC-канал и вернуть конверт { ok, data | error }.
 * @param {string} channel
 * @param {unknown[]} args
 * @param {string} token
 */
async function handleRpc(channel, args, token) {
  const fn = Object.prototype.hasOwnProperty.call(CHANNELS, channel) ? CHANNELS[channel] : null;
  if (!fn) {
    return { ok: false, error: { code: 'NOT_FOUND', message: `Неизвестный канал: ${channel}`, status: 404 } };
  }
  try {
    return { ok: true, data: await fn(Array.isArray(args) ? args : [], token) };
  } catch (err) {
    if (!err || !err.code) console.error(`[rpc ${channel}]`, err);
    return { ok: false, error: serializeError(err) };
  }
}

/* ─── shared/proxy.js ─── */
/**
 * Общие HTTP-обработчики прокси athead для Cloudflare Worker и Node-сервера.
 * Используют только Fetch API (Request/Response), поэтому работают в обеих средах.
 */


const AUDIO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 YaBrowser/25.6.0.0 Safari/537.36';

const MAX_RPC_BODY = 256 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/** POST /rpc — тело { channel, args }, токен в заголовке X-At-Head-Token. */
async function handleRpcRequest(request, extraToken = '') {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: { code: 'METHOD', message: 'Только POST.', status: 405 } }, 405);
  }
  let raw = '';
  try {
    raw = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: { code: 'BAD_REQUEST', message: 'Не удалось прочитать запрос.', status: 400 } }, 400);
  }
  if (raw.length > MAX_RPC_BODY) {
    return jsonResponse({ ok: false, error: { code: 'BAD_REQUEST', message: 'Слишком большой запрос.', status: 413 } }, 413);
  }
  let body;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return jsonResponse({ ok: false, error: { code: 'BAD_REQUEST', message: 'Некорректный JSON.', status: 400 } }, 400);
  }
  const channel = typeof body.channel === 'string' ? body.channel : '';
  const args = Array.isArray(body.args) ? body.args : [];
  const headerToken = cleanAuthHeader(request.headers.get('x-at-head-token')) || extraToken;
  const envelope = await handleRpc(channel, args, headerToken);
  return jsonResponse(envelope, 200);
}

function cleanAuthHeader(value) {
  return String(value || '').trim();
}

/** Разрешённые источники аудио (те же, что в electron/main.cjs). */
function isAllowedAudioUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (host === 'api.music.yandex.net' && url.pathname.startsWith('/get-mp3/')) return true;
    if (host === 'strm.yandex.net' || host.endsWith('.strm.yandex.net')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * GET/HEAD /audio?src=… — прокси аудио с поддержкой Range.
 * Ответ отдаётся с CORS-заголовками (их добавляет внешний слой), чтобы
 * <audio crossOrigin="anonymous"> можно было читать через Web Audio API.
 */
async function proxyAudio(request) {
  try {
    const reqUrl = new URL(request.url);
    const src = reqUrl.searchParams.get('src') || '';
    if (!isAllowedAudioUrl(src)) return new Response('Bad audio source', { status: 400 });

    const headers = {
      'User-Agent': AUDIO_UA,
      Accept: '*/*',
    };
    const range = request.headers.get('range');
    if (range) headers.Range = range;

    const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
    const upstream = await fetch(src, { method, headers, redirect: 'follow' });
    if (method === 'HEAD') {
      try {
        await upstream.body?.cancel();
      } catch {
        /* ignore */
      }
    }

    if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
      try {
        await upstream.body?.cancel();
      } catch {
        /* ignore */
      }
      return new Response('Audio unavailable', { status: upstream.status || 502 });
    }

    const out = new Headers();
    const contentType = upstream.headers.get('content-type') || '';
    out.set('Content-Type', /^audio\//i.test(contentType) ? contentType : 'audio/mpeg');
    for (const name of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    if (!out.has('accept-ranges') && upstream.status === 206) out.set('Accept-Ranges', 'bytes');
    out.set('Cache-Control', 'no-store');
    return new Response(method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers: out,
    });
  } catch {
    return new Response('Audio unavailable', { status: 502 });
  }
}

/**
 * Разрешённые картинки: только CDN аватаров Яндекса (обложки, плейлисты,
 * аватары). Пути там бывают разные — get-music-content, get-music-user-playlist,
 * get-yapic и т.п., поэтому ограничиваем хост и общий префикс /get-.
 */
function isAllowedImageUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (host !== 'avatars.yandex.net' && !host.endsWith('.avatars.yandex.net')) return false;
    return url.pathname.startsWith('/get-');
  } catch {
    return false;
  }
}

/** GET /image?url=… — прокси обложек, чтобы canvas мог читать пиксели для палитры. */
async function proxyImage(request) {
  try {
    const reqUrl = new URL(request.url);
    const src = reqUrl.searchParams.get('url') || '';
    if (!isAllowedImageUrl(src)) return new Response('Bad image source', { status: 400 });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let upstream;
    try {
      upstream = await fetch(src, {
        headers: { 'User-Agent': AUDIO_UA, Accept: 'image/*,*/*;q=0.8' },
        signal: controller.signal,
        redirect: 'follow',
      });
    } finally {
      clearTimeout(timer);
    }
    if (!upstream.ok) {
      try {
        await upstream.body?.cancel();
      } catch {
        /* ignore */
      }
      return new Response('Image unavailable', { status: upstream.status || 502 });
    }
    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength > MAX_IMAGE_BYTES) return new Response('Image too large', { status: 413 });
    const contentType = upstream.headers.get('content-type') || '';
    const type = /^image\//i.test(contentType) ? contentType : 'image/jpeg';
    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': type,
        'Content-Length': String(buffer.byteLength),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return new Response('Image unavailable', { status: 502 });
  }
}

/**
 * Единая точка входа для API-маршрутов прокси: /rpc, /audio, /image.
 * Возвращает Response или null, если путь не относится к API.
 */
async function handleApiRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/rpc') return handleRpcRequest(request);
  if (path === '/audio') return proxyAudio(request);
  if (path === '/image') return proxyImage(request);
  if (path === '/' || path === '') {
    return jsonResponse({ ok: true, service: 'athead-proxy', endpoints: ['/rpc', '/audio', '/image'] });
  }
  return null;
}

/* ─── server.js (прокси-режим для хостинга) ─── */
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const API_PATHS = new Set(['/rpc', '/audio', '/image']);
const MAX_BODY = 256 * 1024;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-At-Head-Token, Range, If-Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag, Last-Modified',
    'Access-Control-Max-Age': '86400',
  };
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) reject(new Error('TOO_LARGE'));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function buildRequest(req, body) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    if (Array.isArray(value)) headers.set(name, value.join(', '));
    else headers.set(name, String(value));
  }
  const url = `http://${req.headers.host || `${HOST}:${PORT}`}${req.url || '/'}`;
  const method = (req.method || 'GET').toUpperCase();
  const init = { method, headers };
  if (body && method !== 'GET' && method !== 'HEAD') init.body = body;
  return new Request(url, init);
}

async function sendWebResponse(res, response, extraHeaders = {}) {
  const headers = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });
  Object.assign(headers, extraHeaders);
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(response.body);
  stream.on('error', () => {
    try {
      res.destroy();
    } catch {
      /* ignore */
    }
  });
  stream.pipe(res);
}

function jsonError(res, status, code, message, cors) {
  const response = new Response(JSON.stringify({ ok: false, error: { code, message, status } }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  return sendWebResponse(res, response, cors);
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const cors = corsHeaders();

  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  if (pathname === '/healthz') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...cors,
    });
    res.end(JSON.stringify({ ok: true, service: 'athead-proxy' }));
    return;
  }

  if (API_PATHS.has(pathname) || pathname === '/') {
    try {
      if (pathname === '/rpc' && req.method !== 'POST') {
        await jsonError(res, 405, 'METHOD', 'Только POST.', cors);
        return;
      }
      let body = null;
      if (pathname === '/rpc') {
        try {
          body = await readBody(req);
        } catch (err) {
          const status = err && err.message === 'TOO_LARGE' ? 413 : 400;
          await jsonError(res, status, 'BAD_REQUEST', 'Не удалось прочитать запрос.', cors);
          return;
        }
      }
      const webRequest = buildRequest(req, body);
      const response = await handleApiRequest(webRequest);
      if (response) {
        await sendWebResponse(res, response, cors);
        return;
      }
    } catch (err) {
      console.error('[api]', err);
      await jsonError(res, 500, 'ERROR', 'Внутренняя ошибка прокси.', cors);
      return;
    }
  }

  await jsonError(res, 404, 'NOT_FOUND', 'Маршрут не найден.', cors);
});

server.listen(PORT, HOST, () => {
  console.log(`athead-proxy: http://${HOST}:${PORT}/ (endpoints: /rpc, /audio, /image)`);
});
