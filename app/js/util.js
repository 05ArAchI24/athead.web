export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function plural(n, one, few, many) {
  const abs = Math.abs(Number(n)) || 0;
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function formatTime(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSec < 3600) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    if (!m) return `${s} сек.`;
    return `${m} мин${s ? ` ${s} сек.` : ''}`;
  }
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  return `${h} ч${m ? ` ${m} мин` : ''}`;
}

export function totalTracksLabel(count, durationMs) {
  const tracks = `${count} ${plural(count, 'трек', 'трека', 'треков')}`;
  return durationMs ? `${tracks} · ${formatDuration(durationMs)}` : tracks;
}

export function hashHue(text) {
  let hash = 0;
  const str = String(text || 'athead');
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function coverMarkup(src, opts = {}) {
  const { alt = '', fallback = '', className = '', eager = false, ariaHidden = false } = opts;
  const seed = fallback || alt || 'athead';
  const letter = esc(String(seed).trim().charAt(0).toUpperCase() || '♪');
  const img = src
    ? `<img class="cover-img" src="${esc(src)}" alt="${ariaHidden ? '' : esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" draggable="false">`
    : '';
  return `<span class="cover ${className}" style="--h:${hashHue(seed)}"${ariaHidden ? ' aria-hidden="true"' : ''}><span class="cover-fallback">${letter}</span>${img}</span>`;
}

export function todayLabel(date = new Date()) {
  try {
    const text = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
    return text.charAt(0).toUpperCase() + text.slice(1);
  } catch {
    return '';
  }
}

export function greetingByHour(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 12) return 'Доброе утро';
  if (h >= 12 && h < 18) return 'Добрый день';
  if (h >= 18 && h < 23) return 'Добрый вечер';
  return 'Доброй ночи';
}

export function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target.getAttribute('type') || 'text').toLowerCase();
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'file'].includes(type);
  }
  return false;
}

export function artistsLine(track) {
  return track?.artistNames || 'Неизвестный исполнитель';
}

export function setCssVar(name, value) {
  document.documentElement.style.setProperty(name, value);
}

export function scrollIntoViewSoft(el, options = {}) {
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest', ...options });
}

export function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
