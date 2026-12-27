const P = {
  home: '<path d="M3 10.4 12 3l9 7.4"/><path d="M5.2 9v10.2a1.6 1.6 0 0 0 1.6 1.6h3.4v-6.2h3.6v6.2h3.4a1.6 1.6 0 0 0 1.6-1.6V9"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  heart: '<path d="M19.2 13.9c1.5-1.45 2.8-3.1 2.8-5.3A5.2 5.2 0 0 0 16.8 3.4c-1.8 0-3.2.7-4.8 2.3-1.6-1.6-3-2.3-4.8-2.3A5.2 5.2 0 0 0 2 8.6c0 2.2 1.3 3.85 2.8 5.3L12 21l7.2-7.1Z"/>',
  heartFilled: '<path d="M19.2 13.9c1.5-1.45 2.8-3.1 2.8-5.3A5.2 5.2 0 0 0 16.8 3.4c-1.8 0-3.2.7-4.8 2.3-1.6-1.6-3-2.3-4.8-2.3A5.2 5.2 0 0 0 2 8.6c0 2.2 1.3 3.85 2.8 5.3L12 21l7.2-7.1Z" fill="currentColor" stroke="none"/>',
  settings: '<path d="M4 6h9"/><path d="M17 6h3"/><circle cx="15" cy="6" r="2.2"/><path d="M4 12h3"/><path d="M11 12h9"/><circle cx="9" cy="12" r="2.2"/><path d="M4 18h9"/><path d="M17 18h3"/><circle cx="15" cy="18" r="2.2"/>',
  chevronLeft: '<path d="m14.5 5-7 7 7 7"/>',
  chevronRight: '<path d="m9.5 5 7 7-7 7"/>',
  chevronUp: '<path d="m5 14.5 7-7 7 7"/>',
  chevronDown: '<path d="m5 9.5 7 7 7-7"/>',
  play: '<path d="M7.6 4.9v14.2a.9.9 0 0 0 1.37.77l11.4-7.1a.9.9 0 0 0 0-1.54L8.97 4.13A.9.9 0 0 0 7.6 4.9Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.2" y="4.5" width="4.1" height="15" rx="1.4" fill="currentColor" stroke="none"/><rect x="13.7" y="4.5" width="4.1" height="15" rx="1.4" fill="currentColor" stroke="none"/>',
  skipBack: '<path d="M19.5 5.3v13.4a.8.8 0 0 1-1.25.66L8 12.66a.8.8 0 0 1 0-1.32l10.25-6.7a.8.8 0 0 1 1.25.66Z" fill="currentColor" stroke="none"/><path d="M5.4 5v14" stroke-width="2.2"/>',
  skipForward: '<path d="M4.5 5.3v13.4a.8.8 0 0 0 1.25.66L16 12.66a.8.8 0 0 0 0-1.32L5.75 4.64a.8.8 0 0 0-1.25.66Z" fill="currentColor" stroke="none"/><path d="M18.6 5v14" stroke-width="2.2"/>',
  shuffle: '<path d="M3 7h2.6c1.4 0 2.7.7 3.5 1.8l5.8 6.4c.8 1.1 2.1 1.8 3.5 1.8H21"/><path d="m17.6 13.6 3.4 3.4-3.4 3.4"/><path d="M3 17h2.6c1 0 1.9-.35 2.65-1"/><path d="M14.4 7.6c.72-.38 1.3-.6 2.05-.6H21"/><path d="m17.6 3.6 3.4 3.4-3.4 3.4"/>',
  repeat: '<path d="m17 3 3.6 3.6L17 10.2"/><path d="M3.5 11V9.6A3 3 0 0 1 6.5 6.6h14"/><path d="m7 21-3.6-3.6L7 13.8"/><path d="M20.5 13v1.4a3 3 0 0 1-3 3h-14"/>',
  repeatOne: '<path d="m17 3 3.6 3.6L17 10.2"/><path d="M3.5 11V9.6A3 3 0 0 1 6.5 6.6h14"/><path d="m7 21-3.6-3.6L7 13.8"/><path d="M20.5 13v1.4a3 3 0 0 1-3 3h-14"/><path d="M11.2 10.8 12.4 10h.2v4.2" stroke-width="1.7"/>',
  volumeHigh: '<path d="M11 5 6.5 8.8H3.2v6.4h3.3L11 19V5Z" fill="currentColor" stroke="none"/><path d="M15 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M17.8 5.8a8.6 8.6 0 0 1 0 12.4"/>',
  volumeLow: '<path d="M11 5 6.5 8.8H3.2v6.4h3.3L11 19V5Z" fill="currentColor" stroke="none"/><path d="M15 8.6a4.8 4.8 0 0 1 0 6.8"/>',
  volumeMute: '<path d="M11 5 6.5 8.8H3.2v6.4h3.3L11 19V5Z" fill="currentColor" stroke="none"/><path d="m15.5 9.5 5 5"/><path d="m20.5 9.5-5 5"/>',
  queue: '<path d="M4 6.5h11"/><path d="M4 11.5h11"/><path d="M4 16.5h6.5"/><circle cx="4" cy="3.5" r="0.4" fill="currentColor"/>',
  listMusic: '<path d="M4 6h10"/><path d="M4 11h10"/><path d="M4 16h6"/><circle cx="17.5" cy="16.5" r="2.5"/><path d="M20 16.5V7l2.2 1.2" transform="translate(-1 0)"/>',
  x: '<path d="m6 6 12 12"/><path d="m18 6-12 12"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 6.5"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  arrowRight: '<path d="M4 12h16"/><path d="m13.5 5.5 6.5 6.5-6.5 6.5"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  eye: '<path d="M2.2 12S5.6 5.4 12 5.4 21.8 12 21.8 12 18.4 18.6 12 18.6 2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.1c.46-.08.93-.1 1.4-.1 6.4 0 9.8 6 9.8 6a17 17 0 0 1-2.7 3.5"/><path d="M6.3 6.8C3.8 8.5 2.2 12 2.2 12s3.4 6.6 9.8 6.6c1.4 0 2.7-.3 3.8-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  logout: '<path d="M9.5 4.5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3.5"/><path d="M15 8l4 4-4 4"/><path d="M19 12H9"/>',
  login: '<path d="M14.5 4.5H18a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3.5"/><path d="m10 8 4 4-4 4"/><path d="M14 12H4"/>',
  refresh: '<path d="M20 7v5h-5"/><path d="M4.6 17a8.4 8.4 0 0 0 14.7-1"/><path d="M4 17v-5h5"/><path d="M19.4 7A8.4 8.4 0 0 0 4.7 8"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5"/><path d="m16 7 2.5 2.5"/><path d="m18.5 4.5 2.5 2.5"/>',
  sparkle: '<path d="M12 3.5c.5 4.8 2.7 7 7.5 7.5-4.8.5-7 2.7-7.5 7.5-.5-4.8-2.7-7-7.5-7.5 4.8-.5 7-2.7 7.5-7.5Z" fill="currentColor" stroke="none"/><path d="M19 16.5c.2 1.7 1 2.5 2.7 2.7-1.7.2-2.5 1-2.7 2.7-.2-1.7-1-2.5-2.7-2.7 1.7-.2 2.5-1 2.7-2.7Z" fill="currentColor" stroke="none"/>',
  music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  loader: '<path d="M12 3v3.5"/><path d="M12 17.5V21"/><path d="m5.6 5.6 2.5 2.5"/><path d="m15.9 15.9 2.5 2.5"/><path d="M3 12h3.5"/><path d="M17.5 12H21"/><path d="m5.6 18.4 2.5-2.5"/><path d="m15.9 8.1 2.5-2.5"/>',
  minimize: '<path d="M5 12h14"/>',
  maximize: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  restore: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15.5V6a1 1 0 0 1 1-1h9.5"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4.8h6V7"/><path d="M6.5 7l.8 12.2a1.8 1.8 0 0 0 1.8 1.6h5.8a1.8 1.8 0 0 0 1.8-1.6L17.5 7"/><path d="M10 11v5.5"/><path d="M14 11v5.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>',
  wifiOff: '<path d="m3 3 18 18"/><path d="M8.6 13.7a5 5 0 0 1 6.8 0"/><path d="M5.3 10.2A10 10 0 0 1 8 8.5"/><path d="M15.9 8.5a10 10 0 0 1 2.8 1.7"/><path d="M2 6.7a15 15 0 0 1 3.9-2.3"/><path d="M10.6 4.1A15 15 0 0 1 22 6.7"/><circle cx="12" cy="18.5" r="1" fill="currentColor" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r="0.9" fill="currentColor" stroke="none"/>',
  playNext: '<path d="M4 6.5h10"/><path d="M4 11.5h7"/><path d="M4 16.5h10"/><path d="M16 5v14l6-7-6-7Z" fill="currentColor" stroke="none"/>',
  shuffleSimple: '<path d="M3 7h2.6c1.4 0 2.7.7 3.5 1.8l5.8 6.4c.8 1.1 2.1 1.8 3.5 1.8H21"/><path d="m17.6 13.6 3.4 3.4-3.4 3.4"/><path d="M3 17h2.6c1 0 1.9-.35 2.65-1"/><path d="M14.4 7.6c.72-.38 1.3-.6 2.05-.6H21"/><path d="m17.6 3.6 3.4 3.4-3.4 3.4"/>',
  trendUp: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  trendDown: '<path d="m3 7 6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
  minus: '<path d="M6 12h12"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4.5" height="7" rx="2"/><rect x="16.5" y="13" width="4.5" height="7" rx="2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  alert: '<path d="M12 3.5 2.8 19.5h18.4L12 3.5Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.7" r="0.9" fill="currentColor" stroke="none"/>',
  flame: '<path d="M12 3s5.5 4.2 5.5 9.4A5.5 5.5 0 0 1 12 18a5.5 5.5 0 0 1-5.5-5.6C6.5 9.8 9 7.5 9 7.5s.6 2.2 1.8 2.8C11.3 7.7 12 3 12 3Z"/><path d="M12 21c2 0 3.5-1.3 3.5-3.1 0-1.9-2-3-3.5-4.9-1.5 1.9-3.5 3-3.5 4.9C8.5 19.7 10 21 12 21Z" fill="currentColor" stroke="none" opacity=".45"/>',
  wave: '<path d="M2.5 12c1.4 0 1.4-4.6 2.8-4.6s1.4 9.2 2.8 9.2 1.4-11.2 2.9-11.2 1.5 11.8 3 11.8 1.5-9.8 3-9.8 1.4 4.6 2.8 4.6h2.2"/>',
  lyrics: '<path d="M4 6h16"/><path d="M4 11h10"/><path d="M4 16h13"/><path d="M19 11v5"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
  miniPlayer: '<rect x="3" y="5" width="18" height="14" rx="3"/><rect x="12.4" y="11.4" width="6.4" height="5.2" rx="1.6" fill="currentColor" stroke="none"/>',
  grip: '<circle cx="9" cy="6" r="1.5" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.5" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.5" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.5" fill="currentColor" stroke="none"/>',
};

export function icon(name, size = 20, className = '') {
  const body = P[name] || P.music;
  return `<svg class="ico${className ? ' ' + className : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

const LOGO_AT = '<span class="logo-at" aria-hidden="true">@</span>';

export function logoMark(size = 34) {
  const scale = Math.max(0.82, Math.min(1.35, Number(size) / 34));
  return `<span class="logo-mark" style="--logo-size:${Number(size) || 34}px;--logo-scale:${scale.toFixed(3)}" aria-hidden="true">${LOGO_AT}</span>`;
}

export function brandMarkup(extraClass = '') {
  return `<div class="brand ${extraClass}">${logoMark(34)}<span class="brand-word">athead</span></div>`;
}
