/**
 * Расчёт акцентной палитры обложки на клиенте (порт paletteFromImage из
 * electron/main.cjs). Картинка грузится через <proxyUrl>/image, чтобы canvas
 * не «портился» (same-origin/CORS), и уменьшается до 64×64.
 *
 * Экспортирует window.__atheadPalette(url) → Promise<{ ok, data }>.
 */
(function () {
  'use strict';

  var DEFAULT_PALETTE = { accent: [226, 230, 240], alt: [132, 142, 175] };
  var paletteCache = new Map();
  var palettePending = new Map();

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function rgbToHsl(r, g, b) {
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: l };
    var d = max - min;
    var s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    var h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return { h: h / 6, s: s, l: l };
  }

  function hslToRgb(h, s, l) {
    var hue2rgb = function (p, q, t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    if (s === 0) {
      var v = Math.round(l * 255);
      return [v, v, v];
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    return [
      Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
      Math.round(hue2rgb(p, q, h) * 255),
      Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
    ];
  }

  function hueDistance(a, b) {
    var d = Math.abs(a - b);
    return Math.min(d, 1 - d);
  }

  /** data — RGBA-пиксели 64×64 (ImageData.data). */
  function paletteFromPixels(data) {
    var BUCKETS = 24;
    var buckets = [];
    for (var bi = 0; bi < BUCKETS; bi++) buckets.push({ w: 0, sinH: 0, cosH: 0, s: 0, l: 0 });

    var totalPx = 0;
    var sumL = 0;
    var tintSin = 0;
    var tintCos = 0;
    var tintW = 0;

    for (var i = 0; i + 3 < data.length; i += 4) {
      var r = data[i];
      var g = data[i + 1];
      var b = data[i + 2];
      var a = data[i + 3];
      if (a < 160) continue;

      var hsl = rgbToHsl(r / 255, g / 255, b / 255);
      totalPx++;
      sumL += hsl.l;

      if (hsl.l < 0.07 || hsl.l > 0.95) continue;

      if (hsl.s > 0.03) {
        var tw = hsl.s * (1 - Math.abs(hsl.l - 0.5));
        var rad0 = hsl.h * Math.PI * 2;
        tintSin += Math.sin(rad0) * tw;
        tintCos += Math.cos(rad0) * tw;
        tintW += tw;
      }

      // Серые/почти серые пиксели не пускаем в цветовые корзины.
      if (hsl.s < 0.14) continue;

      var weight = Math.pow(hsl.s, 1.35) * (1 - Math.abs(hsl.l - 0.5) * 1.15);
      if (weight <= 0.012) continue;

      var idx = Math.min(BUCKETS - 1, Math.floor(hsl.h * BUCKETS));
      var bucket = buckets[idx];
      var rad = hsl.h * Math.PI * 2;
      bucket.w += weight;
      bucket.sinH += Math.sin(rad) * weight;
      bucket.cosH += Math.cos(rad) * weight;
      bucket.s += hsl.s * weight;
      bucket.l += hsl.l * weight;
    }

    if (!totalPx) return DEFAULT_PALETTE;

    var ranked = buckets
      .map(function (bucket) {
        if (bucket.w <= 0) return null;
        var h = Math.atan2(bucket.sinH, bucket.cosH) / (Math.PI * 2);
        if (h < 0) h += 1;
        var s = bucket.s / bucket.w;
        var l = bucket.l / bucket.w;
        var score = bucket.w * (0.5 + s);
        return { w: bucket.w, score: score, h: h, s: s, l: l };
      })
      .filter(Boolean)
      .sort(function (a, b) {
        return b.score - a.score;
      });

    var totalColorWeight = ranked.reduce(function (sum, x) {
      return sum + x.w;
    }, 0);
    var top = ranked[0];

    // Ч/б или тёмная обложка без выраженного цвета — нейтральная палитра.
    if (!top || totalColorWeight < 0.06 || top.s < 0.18) {
      var avgL = sumL / totalPx;
      var neutralHue = 0;
      var neutralTint = 0;
      if (tintW > 0.001) {
        neutralHue = Math.atan2(tintSin, tintCos) / (Math.PI * 2);
        if (neutralHue < 0) neutralHue += 1;
        neutralTint = clamp((tintW / totalPx) * 2.5, 0, 0.22);
      }
      var accentL = avgL < 0.28 ? 0.82 : avgL > 0.78 ? 0.72 : 0.86;
      var neutralAccent = hslToRgb(neutralHue, neutralTint, accentL);
      var neutralAlt = hslToRgb(
        (neutralHue + 0.08) % 1,
        clamp(neutralTint + 0.08, 0.06, 0.26),
        0.62
      );
      return { accent: neutralAccent, alt: neutralAlt };
    }

    var accent = hslToRgb(
      top.h,
      clamp(Math.max(top.s * 0.95, 0.52), 0.52, 0.88),
      clamp(top.l, 0.56, 0.72)
    );

    var alternative = ranked.slice(1).find(function (bucket) {
      return hueDistance(bucket.h, top.h) > 0.12 && bucket.w > Math.max(0.025, top.w * 0.12);
    });

    var alt;
    if (alternative) {
      alt = hslToRgb(
        alternative.h,
        clamp(Math.max(alternative.s * 0.9, 0.45), 0.45, 0.82),
        clamp(alternative.l, 0.52, 0.64)
      );
    } else {
      var compHue = (top.h + 0.5) % 1;
      var analogHue = (top.h + 0.11) % 1;
      var altHue = hueDistance(compHue, top.h) > 0.15 ? compHue : analogHue;
      alt = hslToRgb(
        altHue,
        clamp(Math.max(top.s * 0.75, 0.42), 0.42, 0.76),
        0.58
      );
    }

    return { accent: accent, alt: alt };
  }

  function paletteSourceUrl(url) {
    try {
      var u = new URL(url);
      var m = u.pathname.match(/^(.*\/)(\d+)x(\d+)$/);
      if (m && Math.max(Number(m[2]), Number(m[3])) > 200) {
        u.pathname = m[1] + '200x200';
        return { key: u.href, fetchUrl: u.href, original: url };
      }
      return { key: url, fetchUrl: url, original: url };
    } catch (e) {
      return { key: url, fetchUrl: url, original: url };
    }
  }

  function loadImage(url, timeoutMs) {
    return new Promise(function (resolve) {
      var img = new Image();
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        img.onload = null;
        img.onerror = null;
        resolve(null);
      }, timeoutMs);
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  }

  function paletteFromImage(img) {
    try {
      if (!img || !img.naturalWidth) return DEFAULT_PALETTE;
      var canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return DEFAULT_PALETTE;
      ctx.drawImage(img, 0, 0, 64, 64);
      var pixels = ctx.getImageData(0, 0, 64, 64).data;
      return paletteFromPixels(pixels);
    } catch (e) {
      // canvas tainted или декодирование не удалось
      return DEFAULT_PALETTE;
    }
  }

  async function fetchPalette(url) {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return DEFAULT_PALETTE;
    var source = paletteSourceUrl(url);
    var key = source.key;
    if (paletteCache.has(key)) return paletteCache.get(key);
    if (palettePending.has(key)) return palettePending.get(key);

    var job = (async function () {
      try {
        var load = async function (target) {
          var proxyFn = window.athead && typeof window.athead.imageProxyUrl === 'function'
            ? window.athead.imageProxyUrl
            : function (u) { return '/image?url=' + encodeURIComponent(u); };
          var img = await loadImage(proxyFn(target), 8000);
          if (!img) return null;
          return paletteFromImage(img);
        };
        var small = await load(source.fetchUrl);
        if (small) return small;
        if (source.fetchUrl !== source.original) {
          var original = await load(source.original);
          if (original) return original;
        }
        return DEFAULT_PALETTE;
      } catch (e) {
        return DEFAULT_PALETTE;
      }
    })();

    palettePending.set(key, job);
    var palette = await job;
    palettePending.delete(key);
    paletteCache.set(key, palette);
    if (paletteCache.size > 300) paletteCache.delete(paletteCache.keys().next().value);
    return palette;
  }

  window.__atheadPalette = function (url) {
    return fetchPalette(url).then(
      function (palette) {
        return { ok: true, data: palette };
      },
      function () {
        return { ok: true, data: DEFAULT_PALETTE };
      }
    );
  };
})();
