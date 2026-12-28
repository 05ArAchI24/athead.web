/**
 * Веб-реализация моста window.athead (замена electron/preload.cjs).
 *
 * Повторяет API, который рендерер ожидает от Electron:
 *   • RPC-вызовы уходят на POST <rpcUrl> (по умолчанию <proxyUrl>/rpc) с заголовком
 *     X-At-Head-Token;
 *   • токен хранится только в localStorage браузера;
 *   • вход через Яндекс ID (OAuth implicit flow) — токен приходит в #access_token;
 *   • аудио и обложки идут через прокси (<proxyUrl>/audio, <proxyUrl>/image);
 *   • окно/трей/таймер сна/автообновление — безопасные заглушки.
 *
 * Подключается обычным <script> до модуля app.js, поэтому window.athead готов
 * к моменту запуска приложения.
 */
(function () {
  'use strict';

  var cfg = window.ATHEAD_CONFIG || {};
  var TOKEN_KEY = 'athead.web.tokens.v1';
  var FLASH_KEY = 'athead.web.oauthFlash';
  var STATE_KEY = 'athead.web.oauthState';
  var VERSION = String(cfg.siteVersion || '0.4.0');
  var proxyUrl = String(cfg.proxyUrl || '').trim().replace(/\/+$/, '');
  var rpcUrl = String(cfg.rpcUrl || '').trim().replace(/\/+$/, '');
  var clientId = String(cfg.yandexClientId || '').trim();
  var isGithubPages = /\.github\.io$/i.test(location.hostname);

  function noop() {}
  function resolved(value) {
    return Promise.resolve(value);
  }
  function ok(data) {
    return Promise.resolve({ ok: true, data: data });
  }
  function fail(code, message, status) {
    return Promise.resolve({ ok: false, error: { code: code, message: message, status: status || 0 } });
  }

  /* ─────────────────────────── Токены ─────────────────────────── */

  function cleanToken(value) {
    var v = String(value || '').trim();
    v = v.replace(/^["']|["']$/g, '').replace(/\s+/g, '');
    v = v.replace(/^(OAuth|Bearer)\s*/i, '');
    return v;
  }

  function readTokens() {
    try {
      var raw = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
      if (raw && typeof raw.accessToken === 'string' && raw.accessToken) {
        return {
          accessToken: raw.accessToken,
          refreshToken: typeof raw.refreshToken === 'string' ? raw.refreshToken : '',
        };
      }
    } catch (e) {
      /* повреждённое хранилище — считаем, что токена нет */
    }
    return null;
  }

  function writeTokens(tokens) {
    try {
      localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
    } catch (e) {
      /* приватный режим / переполнение — токен проживёт до перезагрузки */
    }
  }

  function clearTokens() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  /* ─────────────────────── OAuth (Яндекс ID) ──────────────────── */

  function oauthRedirectUri() {
    var custom = String(cfg.oauthRedirectUri || '').trim();
    if (custom) return custom;
    return location.origin + location.pathname;
  }

  function randomState() {
    try {
      var buf = new Uint8Array(16);
      crypto.getRandomValues(buf);
      var out = '';
      for (var i = 0; i < buf.length; i++) out += buf[i].toString(16).padStart(2, '0');
      return out;
    } catch (e) {
      return String(Date.now()) + Math.random().toString(36).slice(2);
    }
  }

  function oauthUrl() {
    if (!clientId) return '';
    var state = randomState();
    try {
      sessionStorage.setItem(STATE_KEY, state);
    } catch (e) {
      /* ignore */
    }
    return (
      'https://oauth.yandex.ru/authorize?response_type=token' +
      '&client_id=' + encodeURIComponent(clientId) +
      '&redirect_uri=' + encodeURIComponent(oauthRedirectUri()) +
      '&state=' + encodeURIComponent(state)
    );
  }

  function setFlash(message) {
    try {
      sessionStorage.setItem(FLASH_KEY, String(message || ''));
    } catch (e) {
      /* ignore */
    }
  }

  function takeFlash() {
    try {
      var v = sessionStorage.getItem(FLASH_KEY) || '';
      sessionStorage.removeItem(FLASH_KEY);
      return v;
    } catch (e) {
      return '';
    }
  }

  /** Разбирает #access_token=… (или ?access_token=…) после возврата с oauth.yandex.ru. */
  function consumeOAuthCallback() {
    var search = location.search || '';
    var hash = location.hash || '';
    var fromHash = hash.length > 1 && /(?:^|[#&])(access_token|error|error_description|refresh_token)=/.test(hash);
    var fromQuery = /(?:^|[?&])(access_token|error|error_description|refresh_token)=/.test(search);
    if (!fromHash && !fromQuery) return;

    var params;
    try {
      params = new URLSearchParams(fromHash ? hash.slice(1) : search.slice(1));
    } catch (e) {
      return;
    }
    var token = params.get('access_token') || '';
    var error = params.get('error') || '';
    var errorDescription = params.get('error_description') || '';
    var state = params.get('state') || '';
    var expectedState = '';
    try {
      expectedState = sessionStorage.getItem(STATE_KEY) || '';
      sessionStorage.removeItem(STATE_KEY);
    } catch (e) {
      /* ignore */
    }

    // Чистим адресную строку от параметров OAuth.
    try {
      var clean = new URL(location.href);
      clean.hash = '';
      ['access_token', 'refresh_token', 'expires_in', 'token_type', 'state', 'error', 'error_description'].forEach(function (k) {
        clean.searchParams.delete(k);
      });
      history.replaceState(null, '', clean.pathname + clean.search);
    } catch (e) {
      /* ignore */
    }

    if (error) {
      setFlash('Яндекс не подтвердил вход: ' + (errorDescription || error) + '.');
      return;
    }
    if (!token) return;

    if (expectedState && state && expectedState !== state) {
      setFlash('Не удалось проверить ответ Яндекс OAuth. Попробуйте войти ещё раз.');
      return;
    }

    var accessToken = cleanToken(token);
    if (!accessToken) {
      setFlash('Яндекс вернул пустой токен. Попробуйте войти ещё раз.');
      return;
    }
    writeTokens({ accessToken: accessToken, refreshToken: cleanToken(params.get('refresh_token') || '') });
  }

  function oauthAvailable() {
    return Boolean(clientId);
  }

  consumeOAuthCallback();

  /* ─────────────────────────── RPC ────────────────────────────── */

  function rpc(channel, args) {
    if (!proxyUrl && !rpcUrl && isGithubPages) {
      return fail(
        'CONFIG',
        'Не настроен прокси: укажите proxyUrl или rpcUrl в config.js (адрес Cloudflare Worker / функции Яндекса).',
        0
      );
    }
    var tokens = readTokens();
    var headers = { 'Content-Type': 'application/json' };
    if (tokens && tokens.accessToken) headers['X-At-Head-Token'] = tokens.accessToken;
    var url = rpcUrl || (proxyUrl || '') + '/rpc';
    return fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ channel: channel, args: Array.isArray(args) ? args : [] }),
    })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try {
            data = JSON.parse(text);
          } catch (e) {
            data = null;
          }
          if (data && typeof data.ok === 'boolean') return data;
          if (res.status === 404) {
            return {
              ok: false,
              error: {
                code: 'CONFIG',
                message:
                  'Прокси athead недоступен (404). Проверьте proxyUrl в public/config.js или запустите npm start в web/athead.',
                status: 404,
              },
            };
          }
          return {
            ok: false,
            error: { code: 'API_ERROR', message: 'Прокси ответил ошибкой ' + res.status + '.', status: res.status },
          };
        });
      })
      .catch(function () {
        return {
          ok: false,
          error: {
            code: 'NETWORK',
            message: 'Нет соединения с прокси athead. Проверьте интернет и адрес proxyUrl в public/config.js.',
            status: 0,
          },
        };
      });
  }

  /* ─────────────────────── Реализация window.athead ───────────── */

  var api = {
    auth: {
      status: function () {
        if (!readTokens()) return ok({ connected: false, tokenPresent: false });
        return rpc('ym:auth:status', []).then(function (res) {
          // Токен отвергнут Яндексом — убираем его, чтобы не показывать ошибку
          // вечно; при обрыве связи (offline) токен сохраняем.
          if (res && res.ok && res.data && res.data.expired) clearTokens();
          return res;
        });
      },
      save: function (input) {
        input = input || {};
        var accessToken = cleanToken(input.accessToken);
        var refreshToken = cleanToken(input.refreshToken);
        return rpc('ym:auth:save', [{ accessToken: accessToken, refreshToken: refreshToken }]).then(function (res) {
          if (res && res.ok) writeTokens({ accessToken: accessToken, refreshToken: refreshToken });
          return res;
        });
      },
      logout: function () {
        clearTokens();
        return ok({ ok: true });
      },
    },

    home: function (force) {
      return rpc('ym:home', [Boolean(force)]);
    },
    chart: function () {
      return rpc('ym:chart', []);
    },
    search: function (payload) {
      return rpc('ym:search', [payload]);
    },
    album: function (id) {
      return rpc('ym:album', [id]);
    },
    playlist: function (payload) {
      return rpc('ym:playlist', [payload]);
    },
    playlistCreate: function (payload) {
      return rpc('ym:playlists:create', [payload]);
    },
    playlistEdit: function (payload) {
      return rpc('ym:playlists:edit', [payload]);
    },
    playlistDelete: function (payload) {
      return rpc('ym:playlists:delete', [payload]);
    },
    playlistAddTrack: function (payload) {
      return rpc('ym:playlists:add-track', [payload]);
    },
    playlistRemoveTrack: function (payload) {
      return rpc('ym:playlists:remove-track', [payload]);
    },
    playlistToggleLike: function (payload) {
      return rpc('ym:playlists:toggle-like', [payload]);
    },
    playlists: function (uid) {
      return rpc('ym:playlists', [uid]);
    },
    likes: {
      list: function (uid) {
        return rpc('ym:likes:list', [uid]);
      },
      toggle: function (payload) {
        return rpc('ym:likes:toggle', [payload]);
      },
    },
    artist: function (id) {
      return rpc('ym:artist', [id]);
    },
    wave: {
      start: function (payload) {
        return rpc('ym:wave:start', [payload]);
      },
      next: function (payload) {
        return rpc('ym:wave:next', [payload]);
      },
      feedback: function (payload) {
        return rpc('ym:wave:feedback', [payload]);
      },
    },
    trackUrl: function (payload) {
      return rpc('ym:track-url', [payload]);
    },
    invalidateUrl: function (payload) {
      return rpc('ym:url:invalidate', [payload]);
    },
    lyrics: function (payload) {
      return rpc('ym:lyrics', [payload]);
    },

    palette: function (url) {
      if (typeof window.__atheadPalette === 'function') return window.__atheadPalette(url);
      return Promise.resolve(null);
    },

    appInfo: function () {
      return ok({ version: VERSION, platform: 'web', userData: 'localStorage браузера' });
    },

    /* Автообновление в браузере не требуется: сайт всегда открывается свежим. */
    updater: {
      state: function () {
        return ok({ enabled: false, reason: 'web', status: 'disabled', currentVersion: VERSION });
      },
      check: function () {
        return ok({ enabled: false, reason: 'web', status: 'disabled', currentVersion: VERSION });
      },
      install: function () {
        return fail('UNAVAILABLE', 'Веб-версия не устанавливается на устройство — просто обновите страницу.');
      },
      onStatus: function () {
        return noop;
      },
    },

    /* Оконные функции Electron в браузере отсутствуют. */
    window: {
      minimize: noop,
      toggleMaximize: noop,
      close: noop,
      isMaximized: function () {
        return resolved(false);
      },
      onMaximizedChange: function () {
        return noop;
      },
      setMini: function () {
        return resolved({ mini: false });
      },
      getState: function () {
        return resolved({ mini: false, closeToTray: false, trayAvailable: false, maximized: false });
      },
      onMiniChange: function () {
        return noop;
      },
      setCloseToTray: noop,
      updateTraySnapshot: noop,
    },

    /* Таймер сна работает на таймерах рендерера; мост в main не нужен. */
    sleep: {
      arm: noop,
      clear: noop,
      onDrive: function () {
        return noop;
      },
    },

    onMediaKey: function () {
      return noop;
    },
  };

  api.audioProxyUrl = function (url) {
    if (typeof url !== 'string' || !url) return url;
    if (url.indexOf((proxyUrl || '') + '/audio?src=') === 0) return url;
    return (proxyUrl || '') + '/audio?src=' + encodeURIComponent(url);
  };

  api.imageProxyUrl = function (url) {
    if (typeof url !== 'string' || !url) return url;
    return (proxyUrl || '') + '/image?url=' + encodeURIComponent(url);
  };

  window.athead = api;

  /* Дополнительные веб-хелперы для интерфейса (markup.js / pages.js). */
  window.atheadWeb = {
    isWeb: true,
    version: VERSION,
    proxyUrl: proxyUrl,
    rpcUrl: rpcUrl,
    proxyConfigured: Boolean(proxyUrl) || !isGithubPages,
    oauth: {
      available: oauthAvailable,
      url: oauthUrl,
      takeFlash: takeFlash,
      redirectUri: oauthRedirectUri,
    },
  };
})();
