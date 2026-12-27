/**
 * Ритм-визуализатор для экрана «Сейчас играет».
 *
 * Полоски на фоне строятся по реальному спектру трека: <audio> → Web Audio
 * MediaElementAudioSourceNode → AnalyserNode → canvas. Никаких заранее
 * заготовленных анимаций: если трек молчит или на паузе, полоски опадают.
 * Звук при этом идёт через тот же AudioContext (source → analyser → destination).
 *
 * Оптимизации: цикл ограничен 30 к/с, полосы и градиенты переиспользуются,
 * внутреннее разрешение canvas ограничено, при паузе цикл останавливается.
 */

const DEFAULT_ACCENT = [255, 207, 92];
const DEFAULT_ALT = [138, 124, 255];
const FRAME_MS = 1000 / 30;
const MAX_CANVAS_PIXELS = 1900000;
const ORB_SAMPLES = 120;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rgb(color, alpha = 1) {
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function validColor(value, fallback) {
  return Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(Number(n)))
    ? value.map((n) => clamp(Number(n), 0, 255))
    : fallback.slice();
}

export function createRhythmVisualizer({ audio, canvas, np }) {
  const g = canvas ? canvas.getContext('2d', { alpha: true }) : null;
  const colors = { accent: DEFAULT_ACCENT.slice(), alt: DEFAULT_ALT.slice() };
  const beatTarget = np?.querySelector('.np-art-wrap') || np;

  let graph = null; // { ctx, source, analyser, freq }
  let graphFailed = false;
  let active = false;
  let raf = 0;
  let lastTs = 0;
  let lastDrawTs = 0;
  let levels = new Float32Array(0);
  let peaks = new Float32Array(0);
  const maxLevel = { data: new Float32Array(0) };
  let heights = new Float32Array(0);
  let bandB0 = new Int32Array(0);
  let bandB1 = new Int32Array(0);
  let bandTilt = new Float32Array(0);
  let bandsDirty = true;
  let barCount = 0;
  let dpr = 1;
  let width = 0;
  let height = 0;
  let cssW = 0;
  let cssH = 0;
  let audible = false;
  let beat = 0;
  let lastBeatValue = -1;
  let bassFast = 0;
  let bassSlow = 0;
  let fluxPeak = 0.03;
  let gradKey = '';
  let mainGrad = null;
  let glowGrad = null;
  let peakColor = '';
  let glowRadii = null;
  let barRadii = null;
  let peakRadii = null;

  // Режим «волн» вокруг обложки: тот же анализатор и тот же 30 fps-цикл.
  let orbActive = false;
  let orbWaves = true;
  let orbAnchor = null;
  let orbMix = 0;
  let orbGradKey = '';
  let orbGrad = null;
  let orbSamples = new Float32Array(ORB_SAMPLES);
  let orbXs = new Float32Array(ORB_SAMPLES);
  let orbYs = new Float32Array(ORB_SAMPLES);
  // Пользовательская подстройка волн и пульса (значения по умолчанию).
  const orbOptions = { pulse: 0.4, sensitivity: 1, amplitude: 1, thickness: 1 };

  function clampOption(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  }

  function orbDrawOn() {
    return orbActive && orbWaves;
  }

  function shouldRun() {
    return orbActive ? orbWaves : active;
  }

  function resetVisualState() {
    stopLoop();
    audible = false;
    canvas?.classList.remove('is-audible');
    levels.fill(0);
    peaks.fill(0);
    if (maxLevel.data.length) maxLevel.data.fill(0);
    heights.fill(0);
    beat = 0;
    lastBeatValue = -1;
    bassFast = 0;
    bassSlow = 0;
    fluxPeak = 0.03;
    lastTs = 0;
    lastDrawTs = 0;
    orbMix = 0;
    setBeat(0);
    clearCanvas();
  }

  function ensureGraph() {
    if (graph || graphFailed) return graph;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) {
        graphFailed = true;
        return null;
      }
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.66;
      analyser.minDecibels = -82;
      analyser.maxDecibels = -8;
      const source = ctx.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      graph = {
        ctx,
        source,
        analyser,
        freq: new Uint8Array(analyser.frequencyBinCount),
      };
      bandsDirty = true;
      const resume = () => {
        if (graph && graph.ctx.state !== 'running') {
          graph.ctx.resume().catch(() => {});
        }
      };
      audio.addEventListener('play', resume);
      audio.addEventListener('playing', resume);
      resume();
      return graph;
    } catch (err) {
      console.warn('[viz] Web Audio недоступен, полоски отключены:', err);
      graphFailed = true;
      graph = null;
      return null;
    }
  }

  function resize(force = false) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const nextCssW = Math.max(1, Math.round(rect.width));
    const nextCssH = Math.max(1, Math.round(rect.height));
    if (!force && nextCssW === cssW && nextCssH === cssH) return;
    cssW = nextCssW;
    cssH = nextCssH;

    // Ограничиваем внутреннее разрешение: полоски мягкие, 1x–1.5x более чем достаточно.
    const rawDpr = Math.min(1.5, window.devicePixelRatio || 1);
    const pixelCap = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, cssW * cssH));
    dpr = Math.max(1, Math.min(rawDpr, pixelCap));
    width = Math.max(1, Math.round(cssW * dpr));
    height = Math.max(1, Math.round(cssH * dpr));
    canvas.width = width;
    canvas.height = height;
    gradKey = '';
    orbGradKey = '';

    const nextBars = clamp(Math.round(cssW / 16), 44, 112);
    if (nextBars !== barCount) {
      const prev = levels;
      barCount = nextBars;
      levels = new Float32Array(barCount);
      peaks = new Float32Array(barCount);
      maxLevel.data = new Float32Array(barCount);
      heights = new Float32Array(barCount);
      if (prev) {
        const copy = Math.min(prev.length, barCount);
        for (let i = 0; i < copy; i++) levels[i] = prev[i];
      }
      bandsDirty = true;
    }
  }

  function rebuildBands() {
    bandsDirty = false;
    if (!graph || !barCount) return;
    const binCount = graph.freq.length;
    const nyquist = graph.ctx.sampleRate / 2;
    const binHz = nyquist / binCount;
    const fMin = 34;
    const fMax = Math.min(15000, nyquist * 0.94);
    const logSpan = Math.log(fMax / fMin);
    bandB0 = new Int32Array(barCount);
    bandB1 = new Int32Array(barCount);
    bandTilt = new Float32Array(barCount);
    for (let i = 0; i < barCount; i++) {
      // 0 — центр (низкие частоты), 1 — края (высокие)
      const dist = Math.abs(i + 0.5 - barCount / 2) / (barCount / 2);
      const p = Math.pow(clamp(dist, 0, 0.999), 1.12);
      const half = 0.55 / (barCount / 2);
      const f0 = fMin * Math.exp(logSpan * clamp(p - half, 0, 0.999));
      const f1 = fMin * Math.exp(logSpan * clamp(p + half, 0.001, 1));
      let b0 = Math.floor(f0 / binHz);
      let b1 = Math.ceil(f1 / binHz);
      if (b1 <= b0) b1 = b0 + 1;
      b0 = clamp(b0, 0, binCount - 1);
      b1 = clamp(b1, b0 + 1, binCount);
      bandB0[i] = b0;
      bandB1[i] = b1;
      bandTilt[i] = 1 + 0.5 * dist;
    }
  }

  function setBeat(value) {
    const v = Math.round(clamp(value, 0, 1) * 100) / 100;
    if (v === lastBeatValue) return;
    lastBeatValue = v;
    if (beatTarget) beatTarget.style.setProperty('--beat', String(v));
  }

  function stopLoop() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function clearCanvas() {
    if (!g || !width || !height) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, height);
  }

  /* ── Волны вокруг обложки (режим волн) ─────────────────────────────── */

  function sampleOrbLevel(idx) {
    let i = idx % ORB_SAMPLES;
    if (i < 0) i += ORB_SAMPLES;
    const i0 = Math.floor(i);
    const f = i - i0;
    const a = orbSamples[i0 % ORB_SAMPLES];
    const b = orbSamples[(i0 + 1) % ORB_SAMPLES];
    return a + (b - a) * f;
  }

  function traceOrbWave(g2, cx, cy, baseR, amp, gap, layer, timeSec) {
    const N = ORB_SAMPLES;
    const rBase = baseR + gap * layer.extra;
    const a = amp * layer.ampScale;
    const drift = timeSec * layer.drift;
    for (let i = 0; i < N; i += 1) {
      const theta = (i / N) * Math.PI * 2;
      const lv = sampleOrbLevel(i + layer.shift + drift);
      const shaped = 0.12 + 0.88 * Math.pow(clamp(lv, 0, 1), 1.08);
      const r = rBase + a * shaped;
      orbXs[i] = cx + Math.cos(theta) * r;
      orbYs[i] = cy + Math.sin(theta) * r;
    }
    const last = N - 1;
    g2.beginPath();
    g2.moveTo((orbXs[last] + orbXs[0]) * 0.5, (orbYs[last] + orbYs[0]) * 0.5);
    for (let i = 0; i < N; i += 1) {
      const ni = (i + 1) % N;
      g2.quadraticCurveTo(
        orbXs[i],
        orbYs[i],
        (orbXs[i] + orbXs[ni]) * 0.5,
        (orbYs[i] + orbYs[ni]) * 0.5
      );
    }
    g2.closePath();
  }

  const ORB_LAYERS = [
    { extra: 1.36, ampScale: 0.42, shift: 13, drift: 3.2, width: 1.5, alpha: 0.3, glow: false },
    { extra: 0.64, ampScale: 0.7, shift: -7, drift: -4.4, width: 2.0, alpha: 0.52, glow: false },
    { extra: 0.06, ampScale: 1.0, shift: 0, drift: 5.6, width: 2.6, alpha: 0.95, glow: true },
  ];

  function drawOrbWave(now, bass, playing) {
    if (!orbAnchor || orbMix <= 0.004) return;
    const rect = orbAnchor.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !canvasRect.width || !canvasRect.height) return;

    const sx = width / canvasRect.width;
    const sy = height / canvasRect.height;
    const cx = (rect.left + rect.width * 0.5 - canvasRect.left) * sx;
    const cy = (rect.top + rect.height * 0.5 - canvasRect.top) * sy;
    const baseR = Math.max(8, rect.width * 0.5 * sx);
    const gap = Math.max(18 * dpr, baseR * 0.095);
    const ampBase =
      Math.min(baseR * 0.5, 94 * dpr) * orbMix * (playing ? 1 : 0.35) * orbOptions.amplitude;

    if (!orbSamples || orbSamples.length !== ORB_SAMPLES) {
      orbSamples = new Float32Array(ORB_SAMPLES);
      orbXs = new Float32Array(ORB_SAMPLES);
      orbYs = new Float32Array(ORB_SAMPLES);
    }

    // Раскладываем спектральные полосы по кругу зеркально: бас — по бокам,
    // высокие — сверху и снизу; добавляем общий подъём от баса и бита.
    const bn = Math.max(1, barCount);
    for (let i = 0; i < ORB_SAMPLES; i += 1) {
      const t = i / ORB_SAMPLES;
      const tri = 1 - Math.abs(2 * ((t * 2) % 1) - 1);
      const pos = clamp(tri, 0, 1) * (bn - 1);
      const p0 = Math.floor(pos);
      const p1 = Math.min(bn - 1, p0 + 1);
      const f = pos - p0;
      const raw = levels[p0] + (levels[p1] - levels[p0]) * f;
      orbSamples[i] = clamp(raw * 0.86 + bass * 0.12 + beat * 0.07, 0, 1);
    }

    const key = `${width}x${height}|${colors.accent.join(',')}|${colors.alt.join(',')}`;
    if (key !== orbGradKey || !orbGrad) {
      orbGradKey = key;
      orbGrad = g.createLinearGradient(width * 0.1, height * 0.12, width * 0.9, height * 0.88);
      orbGrad.addColorStop(0, rgb(colors.accent, 0.95));
      orbGrad.addColorStop(0.5, rgb(mix(colors.accent, colors.alt, 0.55), 0.9));
      orbGrad.addColorStop(1, rgb(colors.alt, 0.85));
    }

    const timeSec = now / 1000;
    // Волны раскрываются вместе с обложкой на удар, чтобы оставаться вокруг неё
    // при любой выбранной силе пульса (обложка растёт на beat * pulse).
    const pulse = clamp(beat, 0, 1);
    const waveBase = baseR * (1 + pulse * orbOptions.pulse + pulse * 0.06) + gap * 0.82;
    const waveAmp = ampBase * (1 + pulse * 0.22);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    for (let li = 0; li < ORB_LAYERS.length; li += 1) {
      const layer = ORB_LAYERS[li];
      const lineWidth = layer.width * dpr * orbOptions.thickness;
      if (layer.glow) {
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = orbMix;
        g.strokeStyle = rgb(colors.accent, 0.15);
        g.lineWidth = lineWidth * 3.4;
        traceOrbWave(g, cx, cy, waveBase, waveAmp, gap, layer, timeSec);
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = layer.alpha * orbMix;
      g.strokeStyle = orbGrad;
      g.lineWidth = lineWidth;
      traceOrbWave(g, cx, cy, waveBase, waveAmp, gap, layer, timeSec);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  function frame(ts) {
    raf = 0;
    if (!shouldRun() || !graph || !g) return;

    const now = ts || performance.now();
    if (lastDrawTs && now - lastDrawTs < FRAME_MS - 1) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const dt = clamp((now - (lastTs || now)) / 1000, 0.001, 0.05);
    lastTs = now;
    lastDrawTs = now;
    resize();
    if (bandsDirty || bandB0.length !== barCount) rebuildBands();

    const { analyser, freq, ctx } = graph;
    analyser.getByteFrequencyData(freq);
    const binCount = freq.length;
    const nyquist = ctx.sampleRate / 2;
    const binHz = nyquist / binCount;
    const playing = !audio.paused && !audio.ended;

    // --- низкие частоты: пульс обложки по ударам (кик / бас) ---------------
    const bassBins = Math.max(2, Math.round(170 / binHz));
    let bassSum = 0;
    for (let i = 1; i < Math.min(binCount, bassBins); i++) bassSum += freq[i];
    const bass = bassSum / (Math.max(1, bassBins - 1) * 255);
    // Быстрая огибающая ловит удар, медленная — «ровный» уровень трека.
    // На удар приходится всплеск над базой, поэтому обложка бьётся в такт,
    // а не мелко дрожит от постоянного баса.
    bassFast += (bass - bassFast) * (1 - Math.exp(-dt * 32));
    bassSlow += (bass - bassSlow) * (1 - Math.exp(-dt * 2.8));
    // Всплеск над медленной базой = удар. Пик всплесков медленно затухает,
    // поэтому детектор подстраивается под трек: тихие удары в спокойной песне
    // дают такой же импульс, как громкие в басовитой.
    const flux = Math.max(0, bassFast - bassSlow);
    fluxPeak = Math.max(0.028, Math.max(flux, fluxPeak * Math.exp(-dt / 4)));
    const gate = clamp((bassFast - 0.03) / 0.12, 0, 1);
    const rawPunch = flux > 0.008 ? clamp((flux / fluxPeak - 0.12) / 0.52, 0, 1) * gate : 0;
    const punch = playing ? clamp(rawPunch * orbOptions.sensitivity, 0, 1) : 0;
    if (punch > beat) beat += (punch - beat) * (1 - Math.exp(-dt * 42));
    else beat *= Math.exp(-dt * 7.5);
    if (beat < 0.004) beat = 0;
    setBeat(beat);

    // --- спектральные полосы (зеркально от центра: бас в середине) ---------
    let maxAll = 0;
    const targets = maxLevel.data;
    for (let i = 0; i < barCount; i++) {
      const b0 = bandB0[i];
      const b1 = bandB1[i];
      let sum = 0;
      let peak = 0;
      for (let b = b0; b < b1; b++) {
        const v = freq[b];
        sum += v;
        if (v > peak) peak = v;
      }
      const avg = sum / (b1 - b0);
      const raw = (avg * 0.55 + peak * 0.45) / 255;
      // Высокие частоты тише — слегка приподнимаем, чтобы полоски у краёв не угасали.
      const shaped = clamp((raw * bandTilt[i] - 0.07) / 0.82, 0, 1);
      targets[i] = playing ? Math.pow(shaped, 1.22) : 0;
    }

    // Сглаживание: быстрая атака, музыкальное затухание.
    const attack = 1 - Math.exp(-dt * 30);
    const release = 1 - Math.exp(-dt * 5.6);
    for (let i = 0; i < barCount; i++) {
      const target = targets[i];
      const cur = levels[i];
      const next = target > cur ? cur + (target - cur) * attack : cur + (target - cur) * release;
      levels[i] = next;
      if (next > maxAll) maxAll = next;
      if (next > peaks[i]) peaks[i] = next;
      else peaks[i] = Math.max(next, peaks[i] - dt * 0.22);
    }

    // --- отрисовка ----------------------------------------------------------
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, height);
    if (orbActive) {
      orbMix += (1 - orbMix) * (1 - Math.exp(-dt * 9));
      if (playing || maxAll > 0.004) drawOrbWave(now, bass, playing);
    } else if (maxAll > 0.004 || playing) {
      const padX = Math.max(6, cssW * 0.012) * dpr;
      const usable = Math.max(1, width - padX * 2);
      const slot = usable / barCount;
      const barW = Math.max(2 * dpr, slot * 0.44);
      const baseY = height + 2 * dpr;
      const maxBarH = height * 0.74;

      const nextGradKey = `${width}x${height}|${colors.accent.join(',')}|${colors.alt.join(',')}`;
      if (nextGradKey !== gradKey || !mainGrad || !glowGrad) {
        gradKey = nextGradKey;
        mainGrad = g.createLinearGradient(0, baseY, 0, baseY - maxBarH);
        mainGrad.addColorStop(0, rgb(colors.accent, 0.98));
        mainGrad.addColorStop(0.45, rgb(mix(colors.accent, colors.alt, 0.55), 0.9));
        mainGrad.addColorStop(1, rgb(colors.alt, 0.34));
        glowGrad = g.createLinearGradient(0, baseY, 0, baseY - maxBarH);
        glowGrad.addColorStop(0, rgb(colors.accent, 0.22));
        glowGrad.addColorStop(0.6, rgb(mix(colors.accent, colors.alt, 0.6), 0.12));
        glowGrad.addColorStop(1, rgb(colors.alt, 0.03));
        peakColor = rgb(mix(colors.accent, [255, 255, 255], 0.35), 0.55);
        const radius = Math.min(barW / 2, 5 * dpr);
        glowRadii = [barW, barW, 0, 0];
        barRadii = [radius, radius, 0, 0];
        peakRadii = [1.2 * dpr, 1.2 * dpr, 1.2 * dpr, 1.2 * dpr];
      }

      const barX = padX + (slot - barW) / 2;
      const glowX = padX + (slot - barW * 2.4) / 2;
      const glowW = barW * 2.4;
      const minGlowH = dpr;
      const minBarH = 1.6 * dpr;
      for (let i = 0; i < barCount; i++) {
        const level = levels[i];
        heights[i] = level > 0.006 ? maxBarH * Math.pow(level, 1.12) : 0;
      }

      // Мягкое свечение (широкие полупрозрачные полосы) — одним путём.
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = glowGrad;
      g.beginPath();
      for (let i = 0; i < barCount; i++) {
        const levelH = heights[i];
        if (levelH <= 0) continue;
        const h = Math.max(minGlowH, levelH);
        g.roundRect(glowX + i * slot, baseY - h, glowW, h, glowRadii);
      }
      g.fill();

      // Чёткие полоски — одним путём.
      g.fillStyle = mainGrad;
      g.beginPath();
      for (let i = 0; i < barCount; i++) {
        const levelH = heights[i];
        if (levelH <= 0) continue;
        const h = Math.max(minBarH, levelH);
        g.roundRect(barX + i * slot, baseY - h, barW, h, barRadii);
      }
      g.fill();

      // «Пики» — маленькие капли, которые медленно опадают за громкими полосами.
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = peakColor;
      g.beginPath();
      for (let i = 0; i < barCount; i++) {
        const peak = peaks[i];
        if (peak <= 0.09) continue;
        const h = Math.max(minBarH, maxBarH * Math.pow(peak, 1.12)) + 5 * dpr;
        if (h > maxBarH + 8 * dpr) continue;
        g.roundRect(barX + i * slot, baseY - h - 2.4 * dpr, barW, 2.4 * dpr, peakRadii);
      }
      g.fill();
    }

    if (playing) {
      if (!audible) {
        audible = true;
        canvas.classList.add('is-audible');
      }
    } else if (maxAll < 0.012) {
      // Пауза и полоски/волны опали — останавливаем цикл до следующего play.
      audible = false;
      canvas.classList.remove('is-audible');
      clearCanvas();
      lastBeatValue = -1;
      orbMix = 0;
      setBeat(0);
      return;
    }

    raf = requestAnimationFrame(frame);
  }

  function kick() {
    if (!shouldRun() || !g) return;
    if (!ensureGraph()) return;
    if (graph.ctx.state !== 'running') graph.ctx.resume().catch(() => {});
    resize();
    if (!raf) {
      lastTs = performance.now();
      lastDrawTs = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  function onPlay() {
    if (shouldRun()) kick();
  }

  if (audio) {
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlay);
    audio.addEventListener('seeked', onPlay);
  }

  window.addEventListener(
    'resize',
    () => {
      if (!shouldRun()) return;
      resize(true);
      if (!raf) kick();
    },
    { passive: true }
  );

  return {
    setColors(accent, alt) {
      colors.accent = validColor(accent, DEFAULT_ACCENT);
      colors.alt = validColor(alt, DEFAULT_ALT);
      gradKey = '';
      orbGradKey = '';
    },

    setActive(next) {
      const want = Boolean(next);
      if (want === active) {
        if (shouldRun()) kick();
        return;
      }
      active = want;
      if (!shouldRun()) {
        resetVisualState();
        return;
      }
      if (!canvas || !g) return;
      resize(true);
      kick();
    },

    /**
     * Режим волн вокруг обложки. Пока он включён, фоновые полосы не рисуются:
     * если волны разрешены — работает один аудио-цикл волн, если запрещены —
     * канвас очищается и цикл останавливается.
     */
    setOrb(next, anchor, wavesEnabled = true) {
      const want = Boolean(next);
      const wantWaves = wavesEnabled !== false;
      const nextAnchor = want ? anchor || orbAnchor : null;
      if (orbActive === want && orbWaves === wantWaves && orbAnchor === nextAnchor) {
        if (shouldRun()) kick();
        return;
      }
      const wasOrb = orbActive;
      orbActive = want;
      orbWaves = wantWaves;
      orbAnchor = nextAnchor;
      if (!want) {
        orbMix = 0;
        if (wasOrb) resetVisualState();
        if (active) kick();
        return;
      }
      if (!wantWaves) {
        orbMix = 0;
        resetVisualState();
        return;
      }
      orbMix = 0;
      if (!canvas || !g) return;
      if (ensureGraph()) {
        if (graph.ctx.state !== 'running') graph.ctx.resume().catch(() => {});
        resize(true);
        kick();
      }
    },

    /** Подстройка волн и пульса (применяется на лету, в т.ч. в открытом режиме волн). */
    setOrbOptions(options = {}) {
      orbOptions.pulse = clampOption(options.pulse, 0, 0.8, orbOptions.pulse);
      orbOptions.sensitivity = clampOption(options.sensitivity, 0.4, 2, orbOptions.sensitivity);
      orbOptions.amplitude = clampOption(options.amplitude, 0.4, 1.8, orbOptions.amplitude);
      orbOptions.thickness = clampOption(options.thickness, 0.5, 2, orbOptions.thickness);
    },

    /** Принудительно перерисовать (например, после смены размера окна). */
    refresh() {
      if (shouldRun()) kick();
    },
  };
}
