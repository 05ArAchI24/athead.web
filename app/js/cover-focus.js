import { icon } from './icons.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const HINT_KEY = 'athead.coverHintDismissed';
const CIRCLE_TAU = Math.PI * 2;
// Круговой жест: набрать ~330° вокруг обложки и отпустить ПКМ.
const RMB_SWEEP_TARGET = CIRCLE_TAU * (330 / 360);
// После ~46° дуги (и поворота направления движения) линейный жест становится круговым.
const RMB_PROMOTE_SWEEP = CIRCLE_TAU * (46 / 360);
const RMB_PROMOTE_DOT = 0.78;
const RMB_ORBIT_MIN = 0.34;
const RMB_ORBIT_MAX = 3.8;

let controller = null;

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function createCoverFocus({ np, actions = {} }) {
    if (!np) return;
    const artWrap = np.querySelector('.np-art-wrap');
    if (!artWrap) return;

    /* ── Подсказка с крестиком ── */
    let hint = np.querySelector('.cover-focus-hint');
    if (!hint) {
      hint = document.createElement('div');
      hint.className = 'cover-focus-hint';
      hint.innerHTML =
        '<span class="cover-focus-hint-dot"></span>' +
        '<span class="cover-focus-hint-text">ПКМ: влево/вправо — трек, вверх/вниз — громкость, круг — волны</span>' +
        '<span class="cover-focus-hint-key">Esc</span>' +
        '<button class="cover-focus-hint-close" type="button" aria-label="Скрыть подсказку" title="Скрыть">×</button>';
      np.appendChild(hint);
    }
    const hintText = hint.querySelector('.cover-focus-hint-text');
    function updateHintText() {
      if (!hintText) return;
      hintText.textContent = np.classList.contains('is-cover-orb')
        ? 'Потрясите обложку ЛКМ или нажмите Esc, чтобы выйти'
        : 'ПКМ: влево/вправо — трек, вверх/вниз — громкость, круг — волны';
    }
    updateHintText();
    try {
      if (localStorage.getItem(HINT_KEY) === '1') np.classList.add('is-hint-dismissed');
    } catch {}
    const hintClose = hint.querySelector('.cover-focus-hint-close');
    if (hintClose) {
      hintClose.addEventListener('pointerdown', (e) => e.stopPropagation());
      hintClose.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        np.classList.add('is-hint-dismissed');
        try {
          localStorage.setItem(HINT_KEY, '1');
        } catch {}
      });
    }

    /* ── Тень-хвост ── */
    const stage = np.querySelector('.np-stage') || np;
    let tailWrap = stage.querySelector('.cover-focus-tail');
    if (!tailWrap) {
      tailWrap = document.createElement('div');
      tailWrap.className = 'cover-focus-tail';
      tailWrap.innerHTML = '<div class="cover-tail-streak"></div><div class="cover-tail-glow"></div>';
      stage.appendChild(tailWrap);
    }
    const tailStreak = tailWrap.querySelector('.cover-tail-streak');
    const tailGlow = tailWrap.querySelector('.cover-tail-glow');

    /* ── Визуальные подсказки ПКМ-команд ── */
    let cmdChip = np.querySelector('.cover-cmd-chip');
    if (!cmdChip) {
      cmdChip = document.createElement('div');
      cmdChip.className = 'cover-cmd-chip';
      cmdChip.setAttribute('aria-hidden', 'true');
      cmdChip.innerHTML =
        '<span class="cover-cmd-chip-ico"></span><span class="cover-cmd-chip-text"></span>';
      np.appendChild(cmdChip);
    }
    const chipIcon = cmdChip.querySelector('.cover-cmd-chip-ico');
    const chipText = cmdChip.querySelector('.cover-cmd-chip-text');

    let volHud = np.querySelector('.cover-vol-hud');
    if (!volHud) {
      volHud = document.createElement('div');
      volHud.className = 'cover-vol-hud';
      volHud.setAttribute('aria-hidden', 'true');
      volHud.innerHTML =
        '<span class="cover-vol-ico"></span>' +
        '<span class="cover-vol-body"><span class="cover-vol-pct">100%</span>' +
        '<span class="cover-vol-bar"><i></i></span></span>';
      np.appendChild(volHud);
    }
    const volIcon = volHud.querySelector('.cover-vol-ico');
    const volPct = volHud.querySelector('.cover-vol-pct');
    const volFill = volHud.querySelector('.cover-vol-bar > i');

    let cmdRing = artWrap.querySelector('.cover-cmd-ring');
    if (!cmdRing) {
      cmdRing = document.createElement('div');
      cmdRing.className = 'cover-cmd-ring';
      cmdRing.setAttribute('aria-hidden', 'true');
      artWrap.appendChild(cmdRing);
    }

    let orbActive = false;
    function setOrbActive(next) {
      const on = Boolean(next);
      if (orbActive === on) return;
      orbActive = on;
      try {
        actions.onOrbChange?.(on);
      } catch {
        /* ignore */
      }
    }

    let chipKey = '';
    let chipTimer = 0;
    let volHideTimer = 0;

    function hideChip() {
      clearTimeout(chipTimer);
      chipTimer = 0;
      chipKey = '';
      cmdChip.classList.remove('is-on', 'is-ready', 'is-next', 'is-prev', 'is-waves');
    }
    function showChip({ iconName, text, ready = false, tone = '' }) {
      const key = `${iconName}|${text}|${ready ? 1 : 0}|${tone}`;
      if (key === chipKey) return;
      chipKey = key;
      chipIcon.innerHTML = icon(iconName, 15);
      if (chipText.textContent !== text) chipText.textContent = text;
      cmdChip.classList.toggle('is-ready', Boolean(ready));
      cmdChip.classList.remove('is-next', 'is-prev', 'is-waves');
      if (tone) cmdChip.classList.add(tone);
      cmdChip.classList.add('is-on');
    }

    let tailRaf = 0;
    let tailActiveUntil = 0;
    const tail = { x: 0, y: 0, started: false };

    function stopTail() {
      if (tailRaf) {
        cancelAnimationFrame(tailRaf);
        tailRaf = 0;
      }
      tailActiveUntil = 0;
      tail.started = false;
      np.classList.remove('is-cover-tail-on');
      artWrap.style.removeProperty('--tail-lag');
    }

    function updateTail() {
      tailRaf = 0;
      if (!np.classList.contains('is-open')) {
        stopTail();
        return;
      }
      const now = performance.now();
      const rect = artWrap.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const moving =
        np.classList.contains('is-cover-drag') ||
        np.classList.contains('is-cover-free') ||
        now < tailActiveUntil;

      if (!tail.started && moving) {
        tail.x = cx;
        tail.y = cy;
        tail.started = true;
      }

      if (!moving && Math.hypot(cx - tail.x, cy - tail.y) < 1.5) {
        stopTail();
        return;
      }

      const k = 0.18;
      tail.x += (cx - tail.x) * k;
      tail.y += (cy - tail.y) * k;
      const lagX = cx - tail.x;
      const lagY = cy - tail.y;
      const dist = Math.hypot(lagX, lagY);

      const streakW = Math.max(rect.width * 0.55, Math.abs(lagX) * 1.4 + rect.width * 0.55);
      const streakH = rect.height * 0.62;
      const streakLeft = Math.min(tail.x, cx) - streakW * 0.6;
      const streakTop = tail.y - streakH / 2;

      tailStreak.style.width = `${streakW.toFixed(0)}px`;
      tailStreak.style.height = `${streakH.toFixed(0)}px`;
      tailStreak.style.transform = `translate3d(${streakLeft.toFixed(0)}px, ${streakTop.toFixed(0)}px, 0)`;
      tailStreak.style.opacity = String(clamp(0.35 + dist * 0.0025, 0.3, 0.85));

      const glowSize = rect.width * 1.1;
      tailGlow.style.width = `${glowSize.toFixed(0)}px`;
      tailGlow.style.height = `${glowSize.toFixed(0)}px`;
      tailGlow.style.transform = `translate3d(${(tail.x - glowSize / 2).toFixed(0)}px, ${(tail.y - glowSize / 2).toFixed(0)}px, 0)`;
      tailGlow.style.opacity = String(clamp(0.4 + dist * 0.002, 0.35, 0.85));

      np.classList.add('is-cover-tail-on');
      artWrap.style.setProperty('--tail-lag', `${(-lagX).toFixed(0)}px`);
      tailRaf = requestAnimationFrame(updateTail);
    }

    function kickTail(ms = 700) {
      if (!np.classList.contains('is-open')) return;
      tailActiveUntil = Math.max(tailActiveUntil, performance.now() + ms);
      if (!tailRaf) tailRaf = requestAnimationFrame(updateTail);
    }

    /* ── Динамика: плавный 3D-наклон по направлению движения ── */
    let dynamicsRaf = 0;
    let tiltX = 0;
    let tiltY = 0;
    let tiltZ = 0;
    let targetTiltX = 0;
    let targetTiltY = 0;
    let targetTiltZ = 0;
    let velX = 0;
    let velY = 0;
    let lastMoveX = 0;
    let lastMoveY = 0;
    let lastMoveT = 0;
    let dragDx = 0;
    let dragProgress = 0;
    let freeDx = 0;
    let freeDy = 0;

    function stopDynamics() {
      if (dynamicsRaf) {
        cancelAnimationFrame(dynamicsRaf);
        dynamicsRaf = 0;
      }
    }

    function ensureDynamics() {
      if (!dynamicsRaf) dynamicsRaf = requestAnimationFrame(updateDynamics);
    }

    function updateDynamics() {
      dynamicsRaf = 0;
      const isDrag = np.classList.contains('is-cover-drag');
      const isFree = np.classList.contains('is-cover-free');

      if (!isDrag && !isFree) return;

      velX *= 0.84;
      velY *= 0.84;

      if (isDrag) {
        targetTiltY = clamp(velX * 0.38 + dragProgress * 11, -16, 18);
        targetTiltX = clamp(-velY * 0.32, -10, 10);
        targetTiltZ = clamp(velX * 0.18 + dragProgress * 3.5, -9, 9);
      } else if (isFree) {
        targetTiltY = clamp(velX * 0.45 + freeDx * 0.035, -18, 18);
        targetTiltX = clamp(-velY * 0.45 - freeDy * 0.028, -15, 15);
        targetTiltZ = clamp(velX * 0.22 + freeDx * 0.018, -10, 10);
      }

      const smooth = 0.16;
      tiltX += (targetTiltX - tiltX) * smooth;
      tiltY += (targetTiltY - tiltY) * smooth;
      tiltZ += (targetTiltZ - tiltZ) * smooth;

      if (isDrag) {
        const dx = Math.max(0, dragDx);
        const width = Math.max(320, window.innerWidth);
        const progress = clamp(dx / (width * 0.28), 0, 1);
        const scale = 1 + progress * 0.12;
        artWrap.style.transform =
          `perspective(1400px) translate3d(${dx.toFixed(1)}px, 0px, 0) ` +
          `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) rotateZ(${tiltZ.toFixed(2)}deg) ` +
          `scale(${scale.toFixed(4)})`;
      } else if (isFree) {
        artWrap.style.transform =
          `perspective(1400px) translate3d(${freeDx.toFixed(1)}px, ${freeDy.toFixed(1)}px, 0) ` +
          `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) rotateZ(${tiltZ.toFixed(2)}deg)`;
      }

      dynamicsRaf = requestAnimationFrame(updateDynamics);
    }

    function updateVelocity(ev) {
      const now = performance.now();
      const dt = Math.max(8, now - lastMoveT);
      const instX = clamp(((ev.clientX - lastMoveX) / dt) * 16, -55, 55);
      const instY = clamp(((ev.clientY - lastMoveY) / dt) * 16, -55, 55);
      velX = velX * 0.45 + instX * 0.55;
      velY = velY * 0.45 + instY * 0.55;
      lastMoveX = ev.clientX;
      lastMoveY = ev.clientY;
      lastMoveT = now;
    }

    /* ── FLIP-анимация (fallback) ── */
    function flipFromTo(el, oldRect, duration = 560, easing = 'cubic-bezier(0.22, 0.8, 0.24, 1)') {
      if (!el || !oldRect) return null;
      const now = el.getBoundingClientRect();
      if (!now.width || !now.height || !oldRect.width || !oldRect.height) return null;
      const dx = oldRect.left - now.left;
      const dy = oldRect.top - now.top;
      const sx = oldRect.width / now.width;
      const sy = oldRect.height / now.height;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) {
        return null;
      }
      try {
        return el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
            { transform: 'none' },
          ],
          { duration, easing }
        );
      } catch {
        return null;
      }
    }

    let pointerId = null;
    let mode = 'idle'; // idle | pending | drag | clean-free
    let startX = 0;
    let startY = 0;
    let flipLock = false;
    let returnTimer = 0;
    let flipAnim = null;
    let coverAnim = null;
    let orbAnim = null;

    function cancelFlipAnim() {
      if (flipAnim) {
        try {
          flipAnim.cancel();
        } catch {}
        flipAnim = null;
      }
    }
    function cancelCoverAnim() {
      if (coverAnim) {
        try {
          coverAnim.cancel();
        } catch {}
        coverAnim = null;
      }
    }
    function cancelOrbAnim() {
      if (orbAnim) {
        try {
          orbAnim.cancel();
        } catch {}
        orbAnim = null;
      }
    }

    function clearDragVars() {
      np.classList.remove('is-cover-drag', 'is-cover-free');
      np.style.removeProperty('--cover-drag-x');
      np.style.removeProperty('--cover-progress');
      artWrap.style.removeProperty('transform');
    }

    function enterClean() {
      if (np.classList.contains('is-cover-clean')) return;
      stopDynamics();

      const wasDrag = np.classList.contains('is-cover-drag');
      const savedDx = wasDrag ? dragDx : 0;
      const savedScale = wasDrag ? 1 + dragProgress * 0.12 : 1;
      const savedTilt = { x: tiltX, y: tiltY, z: tiltZ };

      let baseOldRect = null;
      if (wasDrag) {
        const savedTransform = artWrap.style.transform;
        artWrap.style.transform = 'none';
        baseOldRect = artWrap.getBoundingClientRect();
        artWrap.style.transform = savedTransform;
      }

      clearDragVars();
      dragDx = 0;
      dragProgress = 0;
      tiltX = tiltY = tiltZ = 0;
      targetTiltX = targetTiltY = targetTiltZ = 0;
      velX = 0;
      velY = 0;

      np.classList.remove('is-cover-returning');
      np.classList.add('is-cover-clean');

      const newRect = artWrap.getBoundingClientRect();
      flipLock = true;
      cancelFlipAnim();
      let anim = null;

      if (wasDrag && baseOldRect && newRect.width && newRect.height) {
        const dx = (baseOldRect.left + savedDx) - newRect.left;
        const dy = baseOldRect.top - newRect.top;
        const sx = (baseOldRect.width * savedScale) / newRect.width;
        const sy = (baseOldRect.height * savedScale) / newRect.height;
        try {
          anim = artWrap.animate(
            [
              {
                transform:
                  `perspective(1400px) translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) ` +
                  `rotateX(${savedTilt.x.toFixed(2)}deg) rotateY(${savedTilt.y.toFixed(2)}deg) rotateZ(${savedTilt.z.toFixed(2)}deg)`,
              },
              {
                transform: 'perspective(1400px) translate(0px, 0px) scale(1, 1) rotateX(0deg) rotateY(0deg) rotateZ(0deg)',
              },
            ],
            { duration: 580, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' }
          );
        } catch {}
      } else {
        anim = flipFromTo(artWrap, baseOldRect, 560);
      }

      flipAnim = anim || null;
      const done = () => {
        if (flipAnim === anim) flipAnim = null;
        flipLock = false;
      };
      if (anim) {
        anim.onfinish = done;
        anim.oncancel = done;
      } else done();
      setTimeout(done, 680);
      kickTail(780);
    }

    function exitClean() {
      if (!np.classList.contains('is-cover-clean')) return;
      stopDynamics();
      cancelRmbGesture({ silent: true });
      cancelOrbAnim();

      const wasFree = np.classList.contains('is-cover-free');
      const savedDx = wasFree ? freeDx : 0;
      const savedDy = wasFree ? freeDy : 0;
      const savedTilt = { x: tiltX, y: tiltY, z: tiltZ };

      const savedTransform = artWrap.style.transform;
      artWrap.style.transform = 'none';
      const baseCleanRect = artWrap.getBoundingClientRect();
      artWrap.style.transform = savedTransform;

      clearDragVars();
      hideChip();
      np.classList.remove(
        'is-cover-clean',
        'is-cover-orb',
        'is-cover-free',
        'is-cover-drag',
        'is-cover-gesture',
        'is-cover-ring',
        'is-cover-cmd-ready',
        'is-cover-h',
        'is-cover-v'
      );
      np.classList.add('is-cover-returning');
      clearTimeout(returnTimer);
      returnTimer = setTimeout(() => np.classList.remove('is-cover-returning'), 620);
      artWrap.style.removeProperty('--cmd-progress');
      artWrap.classList.remove('is-ready');
      setOrbActive(false);
      updateHintText();

      freeDx = 0;
      freeDy = 0;
      dragDx = 0;
      dragProgress = 0;
      tiltX = tiltY = tiltZ = 0;
      targetTiltX = targetTiltY = targetTiltZ = 0;
      velX = 0;
      velY = 0;

      const nowRect = artWrap.getBoundingClientRect();
      flipLock = true;
      cancelFlipAnim();
      let anim = null;

      if (baseCleanRect.width && nowRect.width && nowRect.height) {
        const dx = (baseCleanRect.left + savedDx) - nowRect.left;
        const dy = (baseCleanRect.top + savedDy) - nowRect.top;
        const sx = baseCleanRect.width / nowRect.width;
        const sy = baseCleanRect.height / nowRect.height;
        try {
          anim = artWrap.animate(
            [
              {
                transform:
                  `perspective(1400px) translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) ` +
                  `rotateX(${savedTilt.x.toFixed(2)}deg) rotateY(${savedTilt.y.toFixed(2)}deg) rotateZ(${savedTilt.z.toFixed(2)}deg)`,
              },
              {
                transform: 'perspective(1400px) translate(0px, 0px) scale(1, 1) rotateX(0deg) rotateY(0deg) rotateZ(0deg)',
              },
            ],
            { duration: 580, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' }
          );
        } catch {}
      }

      flipAnim = anim || null;
      const done = () => {
        if (flipAnim === anim) flipAnim = null;
        flipLock = false;
      };
      if (anim) {
        anim.onfinish = done;
        anim.oncancel = done;
      } else done();
      setTimeout(done, 680);
      kickTail(780);
    }

    function cancelDrag() {
      if (!np.classList.contains('is-cover-drag')) {
        clearDragVars();
        return;
      }
      stopDynamics();

      const savedDx = dragDx;
      const savedScale = 1 + dragProgress * 0.12;
      const savedTilt = { x: tiltX, y: tiltY, z: tiltZ };

      const savedTransform = artWrap.style.transform;
      artWrap.style.transform = 'none';
      const baseRect = artWrap.getBoundingClientRect();
      artWrap.style.transform = savedTransform;

      clearDragVars();
      dragDx = 0;
      dragProgress = 0;
      tiltX = tiltY = tiltZ = 0;
      targetTiltX = targetTiltY = targetTiltZ = 0;
      velX = 0;
      velY = 0;

      const nowRect = artWrap.getBoundingClientRect();
      const dx = (baseRect.left + savedDx) - nowRect.left;
      const dy = baseRect.top - nowRect.top;
      const sx = (baseRect.width * savedScale) / nowRect.width;
      const sy = (baseRect.height * savedScale) / nowRect.height;

      try {
        artWrap.animate(
          [
            {
              transform:
                `perspective(1400px) translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) ` +
                `rotateX(${savedTilt.x.toFixed(2)}deg) rotateY(${savedTilt.y.toFixed(2)}deg) rotateZ(${savedTilt.z.toFixed(2)}deg)`,
            },
            {
              transform: 'perspective(1400px) translate(0px, 0px) scale(1, 1) rotateX(0deg) rotateY(0deg) rotateZ(0deg)',
            },
          ],
          { duration: 420, easing: 'cubic-bezier(0.34, 1.45, 0.64, 1)' }
        );
      } catch {}
      kickTail(500);
    }

    /* ── Режим «Волны» (круглая обложка) ─────────────────────── */

    function enterOrb() {
      if (!np.classList.contains('is-open')) return;
      if (np.classList.contains('is-cover-orb')) {
        setOrbActive(true);
        updateHintText();
        return;
      }
      stopDynamics();
      cancelCoverAnim();
      cancelFlipAnim();

      const wasClean = np.classList.contains('is-cover-clean');
      const before = artWrap.getBoundingClientRect();

      clearDragVars();
      np.classList.remove('is-cover-returning');
      np.classList.add('is-cover-clean', 'is-cover-orb');

      const after = artWrap.getBoundingClientRect();
      if (
        !prefersReducedMotion() &&
        before.width > 0 &&
        after.width > 0 &&
        (Math.abs(before.left - after.left) > 1 ||
          Math.abs(before.top - after.top) > 1 ||
          Math.abs(before.width - after.width) > 1)
      ) {
        const dx = before.left - after.left;
        const dy = before.top - after.top;
        const sx = before.width / after.width;
        const sy = before.height / after.height;
        flipLock = true;
        let anim = null;
        try {
          anim = artWrap.animate(
            [
              { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})` },
              { transform: 'none' },
            ],
            { duration: wasClean ? 540 : 660, easing: 'cubic-bezier(0.22, 0.85, 0.24, 1)' }
          );
        } catch {}
        orbAnim = anim || null;
        const done = () => {
          if (orbAnim === anim) orbAnim = null;
          if (np.classList.contains('is-cover-orb')) flipLock = false;
        };
        if (anim) {
          anim.onfinish = done;
          anim.oncancel = done;
        } else done();
        setTimeout(done, wasClean ? 600 : 720);
      }

      setOrbActive(true);
      updateHintText();
      kickTail(wasClean ? 520 : 820);
    }

    /* ── Правая кнопка: команды-жесты по обложке ─────────────── */
    let rmbId = null;
    let rmbMode = 'idle'; // idle | pending | h | v | c
    const rmb = {
      startX: 0,
      startY: 0,
      lastX: 0,
      lastY: 0,
      centerX: 0,
      centerY: 0,
      radius: 120,
      threshold: 80,
      hasAngle: false,
      prevAngX: 0,
      prevAngY: 0,
      sweep: 0,
      progress: 0,
      dir: 0,
      startDirX: 0,
      startDirY: 0,
    };

    let volRaf = 0;
    let volLastT = 0;
    let volStartT = 0;
    let volDir = 0;
    let volDistBoost = 0;
    let volIconName = '';

    function renderVolHud(value) {
      const v = clamp(Number(value) || 0, 0, 1);
      const pct = Math.round(v * 100);
      const iconName = v <= 0.001 ? 'volumeMute' : v < 0.5 ? 'volumeLow' : 'volumeHigh';
      if (iconName !== volIconName) {
        volIconName = iconName;
        volIcon.innerHTML = icon(iconName, 18);
      }
      const label = `${pct}%`;
      if (volPct.textContent !== label) volPct.textContent = label;
      volHud.style.setProperty('--vol', v.toFixed(3));
      if (volFill) volFill.style.width = `${pct}%`;
    }

    function stopVolRamp() {
      if (volRaf) {
        cancelAnimationFrame(volRaf);
        volRaf = 0;
      }
    }

    function startVolRamp(dir) {
      stopVolRamp();
      const now = performance.now();
      volDir = dir;
      volStartT = now;
      volLastT = now;
      volDistBoost = 0;
      renderVolHud(Number(actions.getVolume?.() ?? 0));
      clearTimeout(volHideTimer);
      volHud.classList.add('is-on');
      const step = (t) => {
        volRaf = 0;
        if (rmbMode !== 'v' || rmbId == null) return;
        const nowT = typeof t === 'number' ? t : performance.now();
        const dt = clamp((nowT - volLastT) / 1000, 0.001, 0.05);
        volLastT = nowT;
        const held = clamp((nowT - volStartT) / 1000, 0, 3);
        const rate = (0.52 + 0.3 * clamp(held / 1.1, 0, 1)) * (1 + volDistBoost * 0.55);
        const cur = clamp(Number(actions.getVolume?.() ?? 0) || 0, 0, 1);
        const next = clamp(cur + volDir * rate * dt, 0, 1);
        if (Math.abs(next - cur) > 0.0004) actions.setVolume?.(next);
        renderVolHud(next);
        volRaf = requestAnimationFrame(step);
      };
      volRaf = requestAnimationFrame(step);
    }

    function fadeVolHud(delay = 640) {
      clearTimeout(volHideTimer);
      if (delay <= 0) {
        volHud.classList.remove('is-on');
        return;
      }
      volHideTimer = setTimeout(() => volHud.classList.remove('is-on'), delay);
    }

    function springCoverBack(duration = 420) {
      cancelCoverAnim();
      const from = artWrap.style.transform;
      artWrap.style.removeProperty('transform');
      if (!from || prefersReducedMotion()) return;
      try {
        coverAnim = artWrap.animate(
          [{ transform: from }, { transform: 'none' }],
          { duration, easing: 'cubic-bezier(0.34, 1.45, 0.64, 1)' }
        );
        const anim = coverAnim;
        const done = () => {
          if (coverAnim === anim) coverAnim = null;
        };
        anim.onfinish = done;
        anim.oncancel = done;
      } catch {
        coverAnim = null;
      }
    }

    function accumulateSweep(x, y) {
      const rx = x - rmb.centerX;
      const ry = y - rmb.centerY;
      const r = Math.hypot(rx, ry);
      const minR = Math.max(16, rmb.radius * RMB_ORBIT_MIN);
      const maxR = Math.max(rmb.radius * RMB_ORBIT_MAX, 560);
      if (r < minR || r > maxR) {
        rmb.hasAngle = false;
        return;
      }
      if (!rmb.hasAngle) {
        rmb.hasAngle = true;
        rmb.prevAngX = rx;
        rmb.prevAngY = ry;
        return;
      }
      const cross = rmb.prevAngX * ry - rmb.prevAngY * rx;
      const dot = rmb.prevAngX * rx + rmb.prevAngY * ry;
      let dAng = Math.atan2(cross, dot);
      dAng = clamp(dAng, -0.55, 0.55);
      rmb.prevAngX = rx;
      rmb.prevAngY = ry;
      rmb.sweep = clamp(rmb.sweep + dAng, -RMB_SWEEP_TARGET, RMB_SWEEP_TARGET);
    }

    function rmbCurvedEnough(vx, vy) {
      const len = Math.hypot(vx, vy);
      if (len < 1.5) return false;
      const cos = (vx * rmb.startDirX + vy * rmb.startDirY) / len;
      return cos < RMB_PROMOTE_DOT;
    }

    function updateHorizontal(dx) {
      const adx = Math.abs(dx);
      const dir = dx >= 0 ? 1 : -1;
      rmb.progress = clamp(adx / rmb.threshold, 0, 1);
      const over = Math.max(0, adx - rmb.threshold);
      const tx = dir * (Math.min(adx, rmb.threshold) * 0.62 + over * 0.2);
      const rot = clamp(dx * 0.022, -4.5, 4.5);
      const scale = 1 + rmb.progress * 0.035;
      artWrap.style.transform = `translate3d(${tx.toFixed(1)}px, 0px, 0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
      const ready = rmb.progress >= 1;
      const isNext = dir > 0;
      showChip({
        iconName: isNext ? 'arrowRight' : 'arrowLeft',
        text: isNext ? 'Следующий трек' : 'Предыдущий трек',
        ready,
        tone: isNext ? 'is-next' : 'is-prev',
      });
    }

    function updateVertical(dy) {
      const ady = Math.abs(dy);
      const lift = clamp(dy * 0.16, -24, 24);
      const scale = 1 + clamp(ady / 420, 0, 0.04);
      artWrap.style.transform = `translate3d(0px, ${lift.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
      volDistBoost = clamp((ady - 18) / 170, 0, 1);
    }

    function updateCircular(dx, dy) {
      rmb.progress = clamp(Math.abs(rmb.sweep) / RMB_SWEEP_TARGET, 0, 1);
      const tx = clamp(dx * 0.12, -16, 16);
      const ty = clamp(dy * 0.12, -16, 16);
      const scale = 1 - rmb.progress * 0.05;
      artWrap.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
      artWrap.style.setProperty('--cmd-progress', rmb.progress.toFixed(3));
      const ready = rmb.progress >= 1;
      np.classList.toggle('is-cover-cmd-ready', ready);
      artWrap.classList.toggle('is-ready', ready);
      showChip({
        iconName: 'wave',
        text: ready ? 'Отпустите — волны вокруг обложки' : 'Крутите по кругу — волны',
        ready,
        tone: 'is-waves',
      });
    }

    function classifyRmb(kind, dx, dy) {
      const len = Math.hypot(dx, dy) || 1;
      rmb.startDirX = dx / len;
      rmb.startDirY = dy / len;
      rmbMode = kind;
      np.classList.add('is-cover-gesture');
      if (kind === 'h') {
        rmb.dir = dx >= 0 ? 1 : -1;
        np.classList.add('is-cover-h');
        updateHorizontal(dx);
      } else {
        rmb.dir = dy < 0 ? 1 : -1;
        np.classList.add('is-cover-v');
        startVolRamp(rmb.dir);
        updateVertical(dy);
      }
    }

    function promoteToCircle() {
      const was = rmbMode;
      rmbMode = 'c';
      np.classList.remove('is-cover-h', 'is-cover-v');
      np.classList.add('is-cover-ring');
      if (was === 'v') {
        stopVolRamp();
        fadeVolHud(360);
      }
      updateCircular(rmb.lastX - rmb.startX, rmb.lastY - rmb.startY);
    }

    function detachRmbListeners() {
      window.removeEventListener('pointermove', onRmbMove, true);
      window.removeEventListener('pointerup', onRmbUp, true);
      window.removeEventListener('pointercancel', onRmbUp, true);
      window.removeEventListener('blur', onWindowBlur);
    }

    function cancelRmbGesture({ silent = false } = {}) {
      if (rmbId == null) {
        if (!silent) stopVolRamp();
        return;
      }
      detachRmbListeners();
      rmbId = null;
      rmbMode = 'idle';
      stopVolRamp();
      np.classList.remove('is-cover-gesture', 'is-cover-h', 'is-cover-v', 'is-cover-ring', 'is-cover-cmd-ready');
      artWrap.style.removeProperty('--cmd-progress');
      artWrap.classList.remove('is-ready');
      hideChip();
      clearTimeout(volHideTimer);
      volHud.classList.remove('is-on');
      rmb.sweep = 0;
      rmb.progress = 0;
      rmb.hasAngle = false;
    }

    function onRmbDown(ev) {
      if (ev.button !== 2) return;
      if (!np.classList.contains('is-open')) return;
      if (flipLock || pointerId != null || rmbId != null) return;
      const rect = artWrap.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      cancelCoverAnim();
      rmbId = ev.pointerId;
      rmbMode = 'pending';
      rmb.startX = rmb.lastX = ev.clientX;
      rmb.startY = rmb.lastY = ev.clientY;
      rmb.centerX = rect.left + rect.width / 2;
      rmb.centerY = rect.top + rect.height / 2;
      rmb.radius = Math.max(40, Math.min(rect.width, rect.height) / 2);
      rmb.threshold = clamp(rect.width * 0.24, 56, 110);
      rmb.hasAngle = false;
      rmb.sweep = 0;
      rmb.progress = 0;
      rmb.dir = 0;
      rmb.startDirX = 0;
      rmb.startDirY = 0;
      if (artWrap.style.transform) artWrap.style.removeProperty('transform');
      window.addEventListener('pointermove', onRmbMove, true);
      window.addEventListener('pointerup', onRmbUp, true);
      window.addEventListener('pointercancel', onRmbUp, true);
      window.addEventListener('blur', onWindowBlur);
      ev.preventDefault();
    }

    function onRmbMove(ev) {
      if (rmbId == null || ev.pointerId !== rmbId) return;
      if (ev.pointerType === 'mouse' && (ev.buttons & 2) === 0) {
        onRmbUp(ev);
        return;
      }
      const x = ev.clientX;
      const y = ev.clientY;
      const dx = x - rmb.startX;
      const dy = y - rmb.startY;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      const stepX = x - rmb.lastX;
      const stepY = y - rmb.lastY;
      rmb.lastX = x;
      rmb.lastY = y;
      accumulateSweep(x, y);

      if (rmbMode === 'pending') {
        const dist = Math.hypot(dx, dy);
        if (dist < 10) return;
        if (adx >= 22 && adx >= ady * 1.15) classifyRmb('h', dx, dy);
        else if (ady >= 22 && ady >= adx * 1.15) classifyRmb('v', dx, dy);
        else if (dist >= 46) classifyRmb(adx >= ady ? 'h' : 'v', dx, dy);
        else return;
      }

      if (
        rmbMode !== 'c' &&
        Math.abs(rmb.sweep) >= RMB_PROMOTE_SWEEP &&
        rmbCurvedEnough(stepX, stepY)
      ) {
        promoteToCircle();
      }

      if (rmbMode === 'h') updateHorizontal(dx);
      else if (rmbMode === 'v') updateVertical(dy);
      else if (rmbMode === 'c') updateCircular(dx, dy);

      ev.preventDefault();
    }

    function onRmbUp(ev) {
      if (rmbId == null) return;
      if (ev && ev.pointerId !== undefined && ev.pointerId !== rmbId) return;
      const cancel = !ev || ev.type === 'pointercancel' || ev.type === 'blur';
      detachRmbListeners();
      rmbId = null;
      const cur = rmbMode;
      rmbMode = 'idle';
      const progress = rmb.progress;
      const dir = rmb.dir;
      stopVolRamp();
      np.classList.remove('is-cover-gesture', 'is-cover-h', 'is-cover-v', 'is-cover-ring', 'is-cover-cmd-ready');
      artWrap.style.removeProperty('--cmd-progress');
      artWrap.classList.remove('is-ready');

      if (cur === 'v') {
        fadeVolHud(cancel ? 0 : 640);
        springCoverBack(360);
        return;
      }

      if (cur === 'h') {
        hideChip();
        springCoverBack(380);
        if (!cancel && progress >= 1) {
          if (dir > 0) actions.onNext?.();
          else actions.onPrev?.();
        }
        return;
      }

      if (cur === 'c') {
        hideChip();
        if (!cancel && progress >= 1) {
          cancelCoverAnim();
          artWrap.style.removeProperty('transform');
          enterOrb();
        } else {
          springCoverBack(420);
        }
        return;
      }

      // pending: короткий клик ПКМ без движения — просто ничего не делаем.
      if (artWrap.style.transform) springCoverBack(300);
    }

    function detachWindowListeners() {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onWindowBlur);
    }

    function reset() {
      clearTimeout(returnTimer);
      clearTimeout(volHideTimer);
      detachWindowListeners();
      cancelRmbGesture({ silent: true });
      detachRmbListeners();
      rmbId = null;
      rmbMode = 'idle';
      rmb.sweep = 0;
      rmb.progress = 0;
      rmb.hasAngle = false;
      stopTail();
      stopDynamics();
      stopVolRamp();
      cancelFlipAnim();
      cancelCoverAnim();
      cancelOrbAnim();
      clearDragVars();
      hideChip();
      volHud.classList.remove('is-on');
      clearTimeout(returnTimer);
      np.classList.remove(
        'is-cover-clean',
        'is-cover-orb',
        'is-cover-returning',
        'is-cover-drag',
        'is-cover-free',
        'is-cover-gesture',
        'is-cover-ring',
        'is-cover-cmd-ready',
        'is-cover-h',
        'is-cover-v'
      );
      artWrap.style.removeProperty('--cmd-progress');
      artWrap.classList.remove('is-ready');
      setOrbActive(false);
      updateHintText();
      pointerId = null;
      mode = 'idle';
      flipLock = false;
      dragDx = 0;
      dragProgress = 0;
      freeDx = 0;
      freeDy = 0;
      tiltX = tiltY = tiltZ = 0;
      targetTiltX = targetTiltY = targetTiltZ = 0;
      velX = 0;
      velY = 0;
    }

    function onWindowBlur() {
      if (pointerId != null) onUp({ type: 'blur', pointerId });
      if (rmbId != null) onRmbUp({ type: 'blur' });
    }

    function onDown(ev) {
      if (ev.button !== 0) return;
      if (!np.classList.contains('is-open')) return;
      if (flipLock || pointerId != null || rmbId != null) return;
      if (rmbMode !== 'idle') return;
      cancelCoverAnim();

      pointerId = ev.pointerId;
      startX = ev.clientX;
      startY = ev.clientY;
      lastMoveX = ev.clientX;
      lastMoveY = ev.clientY;
      lastMoveT = performance.now();
      velX = 0;
      velY = 0;
      dragDx = 0;
      dragProgress = 0;
      freeDx = 0;
      freeDy = 0;
      kickTail(600);

      if (np.classList.contains('is-cover-clean')) {
        mode = 'clean-free';
        np.classList.add('is-cover-free');
        artWrap.style.transform =
          'perspective(1400px) translate3d(0px, 0px, 0) rotateX(0deg) rotateY(0deg) rotateZ(0deg)';
        ensureDynamics();
      } else {
        mode = 'pending';
      }

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
      window.addEventListener('blur', onWindowBlur);
    }

    function onMove(ev) {
      if (pointerId == null || ev.pointerId !== pointerId) return;

      if (ev.buttons === 0) {
        onUp(ev);
        return;
      }

      updateVelocity(ev);

      if (mode === 'pending') {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (dx > 6 && Math.abs(dx) >= Math.abs(dy) * 0.6) {
          mode = 'drag';
          np.classList.add('is-cover-drag');
          ensureDynamics();
        } else if (Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx) * 1.4) {
          onUp(ev);
          return;
        } else {
          return;
        }
      }

      if (mode === 'drag') {
        dragDx = Math.max(0, ev.clientX - startX);
        const width = Math.max(320, window.innerWidth);
        dragProgress = clamp(dragDx / (width * 0.28), 0, 1);
        np.style.setProperty('--cover-drag-x', `${dragDx.toFixed(1)}px`);
        np.style.setProperty('--cover-progress', dragProgress.toFixed(3));
        kickTail(450);
        ensureDynamics();
        ev.preventDefault();
        return;
      }

      if (mode === 'clean-free') {
        freeDx = ev.clientX - startX;
        freeDy = ev.clientY - startY;
        kickTail(450);
        ensureDynamics();
        ev.preventDefault();
      }
    }

    function onUp(ev) {
      if (pointerId == null) return;
      detachWindowListeners();

      const curMode = mode;
      pointerId = null;
      mode = 'idle';

      if (curMode === 'drag') {
        const dx = ev && typeof ev.clientX === 'number' ? Math.max(0, ev.clientX - startX) : dragDx;
        const width = Math.max(320, window.innerWidth);
        const threshold = clamp(width * 0.065, 52, 96);
        if (dx >= threshold) enterClean();
        else cancelDrag();
        return;
      }

      if (curMode === 'clean-free') {
        exitClean();
        return;
      }

      if (curMode === 'pending') {
        clearDragVars();
      }
    }

    artWrap.addEventListener('pointerdown', (e) => {
      if (e.button === 2) onRmbDown(e);
      else if (e.button === 0) onDown(e);
    });
    artWrap.addEventListener('contextmenu', (e) => e.preventDefault());
    artWrap.addEventListener('dragstart', (e) => e.preventDefault());

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        if (rmbId != null) {
          e.preventDefault();
          e.stopPropagation();
          cancelRmbGesture();
          springCoverBack(360);
          return;
        }
        if (np.classList.contains('is-cover-clean')) {
          e.preventDefault();
          e.stopPropagation();
          exitClean();
        }
      },
      true
    );

    reset();

    return {
      reset,
      exitClean,
      enterOrb,
      isClean: () => np.classList.contains('is-cover-clean'),
      isOrb: () => np.classList.contains('is-cover-orb'),
    };
  }

  export function initCoverFocus(actions) {
    if (controller) return controller;
    const np = document.getElementById('np');
    if (!np) return null;
    if (np.dataset.coverFocusReady) return controller;
    np.dataset.coverFocusReady = '1';
    controller = createCoverFocus({ np, actions: actions || {} });
    return controller;
  }

  export function resetCoverFocus() {
    controller?.reset();
  }

  export function exitCoverFocus() {
    controller?.exitClean();
  }

  export function isCoverFocusClean() {
    return Boolean(controller?.isClean());
  }

  export function isCoverFocusOrb() {
    return Boolean(controller?.isOrb());
  }
