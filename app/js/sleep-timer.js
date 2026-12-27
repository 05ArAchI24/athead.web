/**
 * Таймер сна (только на текущую сессию, не сохраняется).
 *
 * Режимы:
 *  - 'time'  — 15 / 30 / 60 минут; в последние 5 секунд громкость плавно уходит в тишину,
 *              затем воспроизведение ставится на паузу, а громкость возвращается к прежней;
 *  - 'track' — «До конца трека»: срабатывает по хуку Player.onBeforeTrackEnd().
 *
 * Основной отсчёт времени и «тики» затухания приходят из main-процесса
 * (window.athead.sleep), поэтому таймер не зависит от троттлинга таймеров
 * в скрытом окне. Локальный интервал лишь обновляет подпись обратного отсчёта
 * и служит запасным вариантом, если мост недоступен.
 */

export const SLEEP_FADE_MS = 5000;
export const SLEEP_SOON_MS = 5000;
const TICK_MS = 200;
const FADE_TICK_MS = 80;

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createSleepTimer({ player, onChange = () => {}, onFinish = () => {} } = {}) {
  let mode = 'off';
  let endsAt = 0;
  let totalMs = 0;
  let localTimer = 0;
  let fadeTimer = 0;
  let fadeActive = false;
  let disposed = false;
  let offTick = null;
  let offEnd = null;

  function audioEl() {
    return player && player.audio ? player.audio : null;
  }

  function isPlayingNow() {
    const a = audioEl();
    if (!player || !player.isPlaying || !a || a.paused || a.ended) return false;
    return true;
  }

  function restoreAudio() {
    fadeActive = false;
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = 0;
    }
    const a = audioEl();
    if (a) {
      const vol = Number.isFinite(player.volume) ? player.volume : 1;
      try {
        a.volume = Math.max(0, Math.min(1, vol));
        a.muted = Boolean(player.muted);
      } catch {
        /* ignore */
      }
    }
  }

  function remainingMs() {
    return mode === 'time' ? Math.max(0, endsAt - Date.now()) : 0;
  }

  function getState() {
    const active = mode !== 'off';
    return {
      mode,
      active,
      remainingMs: remainingMs(),
      totalMs,
      label:
        mode === 'track'
          ? 'До конца трека'
          : mode === 'time'
            ? `Осталось ${formatClock(remainingMs())}`
            : 'Таймер выключен',
    };
  }

  function emit() {
    if (disposed) return;
    try {
      onChange(getState());
    } catch {
      /* ignore */
    }
  }

  function stopLocal() {
    if (localTimer) {
      clearInterval(localTimer);
      localTimer = 0;
    }
  }

  function clearMain() {
    try {
      window.athead?.sleep?.clear?.();
    } catch {
      /* ignore */
    }
  }

  /** Плавное затухание в последние секунды (работает и в скрытом окне — тики шлёт main). */
  function applyFade() {
    if (mode !== 'time') return;
    const rem = endsAt - Date.now();
    const a = audioEl();
    if (!a) return;
    if (rem <= 0 || rem > SLEEP_FADE_MS || !isPlayingNow() || player.muted) {
      if (fadeActive) restoreAudio();
      return;
    }
    fadeActive = true;
    const k = Math.max(0, Math.min(1, rem / SLEEP_FADE_MS));
    // Косинусная кривая: старт с полной громкости, мягкое завершение в тишину.
    const gain = 0.5 - 0.5 * Math.cos(Math.PI * k);
    try {
      a.volume = Math.max(0.00004, Math.max(0, Math.min(1, player.volume)) * gain);
      a.muted = false;
    } catch {
      /* ignore */
    }
  }

  function startFadeTicker() {
    if (fadeTimer) return;
    fadeTimer = setInterval(() => {
      if (mode !== 'time') {
        clearInterval(fadeTimer);
        fadeTimer = 0;
        return;
      }
      applyFade();
      if (endsAt - Date.now() <= 0) finishByTime();
    }, FADE_TICK_MS);
  }

  function tick() {
    if (mode !== 'time') return;
    const rem = endsAt - Date.now();
    if (rem <= 0) {
      finishByTime();
      return;
    }
    if (rem <= SLEEP_FADE_MS) {
      applyFade();
      startFadeTicker();
    } else if (fadeActive) {
      restoreAudio();
    }
    emit();
  }

  function finishByTime() {
    if (mode !== 'time') return;
    finish('time');
  }

  function finish(reason) {
    if (mode === 'off') return;
    const finishedMode = mode;
    mode = 'off';
    endsAt = 0;
    totalMs = 0;
    stopLocal();
    clearMain();
    restoreAudio();
    try {
      player?.pause?.();
    } catch {
      /* ignore */
    }
    const label = finishedMode === 'track' ? 'Трек закончился — таймер сна выключил музыку.' : 'Таймер сна выключил музыку.';
    const state = getState();
    emit();
    try {
      onFinish({ reason: reason || finishedMode, mode: finishedMode, message: label, state });
    } catch {
      /* ignore */
    }
  }

  function cancel() {
    if (mode === 'off') return false;
    mode = 'off';
    endsAt = 0;
    totalMs = 0;
    stopLocal();
    clearMain();
    restoreAudio();
    emit();
    return true;
  }

  function armMain() {
    try {
      window.athead?.sleep?.arm?.(endsAt);
    } catch {
      /* ignore */
    }
  }

  function startMinutes(minutes) {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m <= 0) return false;
    restoreAudio();
    mode = 'time';
    totalMs = Math.max(1000, Math.round(m * 60000));
    endsAt = Date.now() + totalMs;
    stopLocal();
    localTimer = setInterval(tick, TICK_MS);
    armMain();
    emit();
    return true;
  }

  function startEndOfTrack() {
    restoreAudio();
    stopLocal();
    clearMain();
    mode = 'track';
    endsAt = 0;
    totalMs = 0;
    emit();
    return true;
  }

  /** Вызывается из Player._handleEnded(): для режима «до конца трека» останавливает переход. */
  function onBeforeTrackEnd() {
    if (mode !== 'track') return false;
    finish('track');
    return true;
  }

  /** Если очередь очистили/трек пропал — режим «до конца трека» больше не актуален. */
  function handleTrackChanged(track) {
    if (mode === 'track' && !track) cancel();
  }

  // Тики и финальный сигнал из main-процесса (не троттлятся в скрытом окне).
  try {
    offTick = window.athead?.sleep?.onDrive?.((kind) => {
      if (disposed) return;
      if (kind === 'tick') tick();
      else if (kind === 'end') finishByTime();
    });
  } catch {
    offTick = null;
  }

  function dispose() {
    disposed = true;
    stopLocal();
    restoreAudio();
    clearMain();
    try {
      offTick?.();
      offEnd?.();
    } catch {
      /* ignore */
    }
  }

  return {
    startMinutes,
    startEndOfTrack,
    cancel,
    getState,
    onBeforeTrackEnd,
    handleTrackChanged,
    dispose,
    formatClock,
    get mode() {
      return mode;
    },
  };
}
