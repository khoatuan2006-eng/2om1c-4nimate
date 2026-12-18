import { interpolateClamp, hash01, drawPolygonPts, clamp01, withAlpha, makePath } from './drawing.mjs';


export function drawCutTransitionOverlay(ctx, ov, baseScale) {
  const { preset, p, accent } = ov;
  const darkBg = '#090d16';
  ctx.save();
  if (preset === 'diagonal-wipe') {
    const pe = 1 - Math.pow(1 - p, 2.5);
    const bx = interpolateClamp(pe, [0, 1], [-14, 118]);
    const bxPx = (bx / 100) * 1920;
    const skewDx = Math.tan(-9 * Math.PI / 180) * 1080 * 1.1;
    // Skewed leading slice + solid right curtain
    ctx.fillStyle = darkBg;
    if (bxPx < 1920) ctx.fillRect(bxPx, 0, 1920 - bxPx, 1080);
    const leadLeft = ((bx - 7) / 100) * 1920;
    const leadW = 0.10 * 1920;
    ctx.beginPath();
    ctx.moveTo(leadLeft, -108);
    ctx.lineTo(leadLeft + leadW, -108);
    ctx.lineTo(leadLeft + leadW + skewDx, 1188);
    ctx.lineTo(leadLeft + skewDx, 1188);
    ctx.closePath();
    ctx.fill();

    const edgeLeft = ((bx - 0.5) / 100) * 1920;
    ctx.save();
    ctx.shadowColor = accent;
    ctx.shadowBlur = 24 * baseScale;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(edgeLeft, -108);
    ctx.lineTo(edgeLeft + 5, -108);
    ctx.lineTo(edgeLeft + 5 + skewDx, 1188);
    ctx.lineTo(edgeLeft + skewDx, 1188);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
    return;
  }

  if (preset === 'energy-burst') {
    const opacity = interpolateClamp(p, [0, 0.18, 0.65, 1], [0.95, 0.72, 0.18, 0]);
    if (opacity > 0.001) {
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = 'screen';
      const r = Math.hypot(960, 540);
      const g = ctx.createRadialGradient(960, 540, 0, 960, 540, r * 0.72);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.22 / 0.72, accent);
      g.addColorStop(0.45 / 0.72, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 1920, 1080);
    }
    ctx.restore();
    return;
  }

  if (preset === 'explosion-burst') {
    const blastGrow = interpolateClamp(p, [0, 0.28, 0.72, 1], [0.2, 1.18, 1.32, 1.42]);
    const domeOp = interpolateClamp(p, [0, 0.16, 0.48, 1], [0.96, 0.96, 0.52, 0]);
    const arcOp = interpolateClamp(p, [0, 0.2, 0.68, 1], [0.95, 1, 0.48, 0]);
    ctx.save();
    ctx.globalAlpha = arcOp * 0.65;
    ctx.strokeStyle = '#ffffff';
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * Math.PI * 2;
      const r1 = 260 + p * 220, r2 = 1280;
      ctx.lineWidth = 1.8 + hash01(3600 + i) * 3.2;
      ctx.beginPath();
      ctx.moveTo(960 + Math.cos(a) * r1, 560 + Math.sin(a) * r1);
      ctx.lineTo(960 + Math.cos(a) * r2, 560 + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    const rx = Math.round(860 * blastGrow), ry = Math.round(620 * blastGrow);
    ctx.save();
    ctx.globalAlpha = domeOp;
    ctx.translate(960, 620);
    ctx.scale(1, ry / Math.max(1, rx));
    const g = ctx.createRadialGradient(0, rx * 0.06, 0, 0, 0, rx);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.68, '#fef9c3');
    g.addColorStop(0.88, accent);
    g.addColorStop(1, 'rgba(251,146,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = arcOp;
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(4, 24 * (1 - p * 0.7));
    ctx.beginPath();
    ctx.moveTo(-80, 540);
    ctx.quadraticCurveTo(960, 440, 2000, 540);
    ctx.stroke();
    ctx.restore();

    const rockOp = interpolateClamp(p, [0, 0.12, 0.78, 1], [0.4, 1, 0.92, 0]);
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + hash01(3300 + i) * 0.22;
      const dist = (90 + hash01(3350 + i) * 260) + (1 - Math.pow(1 - p, 2.1)) * (520 + hash01(3400 + i) * 680);
      const rkx = 960 + Math.cos(ang) * dist;
      const rky = 560 + Math.sin(ang) * dist * 0.72;
      const rSize = (18 + hash01(3450 + i) * 44) * (0.65 + 0.65 * p);
      const rot = (hash01(3500 + i) * 360 + p * (140 + hash01(3550 + i) * 180)) * Math.PI / 180;
      const fill = i % 3 === 0 ? '#d49b63' : i % 3 === 1 ? '#a46b39' : '#7c4a24';
      ctx.save();
      ctx.globalAlpha = rockOp;
      ctx.translate(rkx, rky);
      ctx.rotate(rot);
      drawPolygonPts(ctx, [
        [-rSize, -rSize * 0.4], [-rSize * 0.2, -rSize * 0.85], [rSize * 0.85, -rSize * 0.45],
        [rSize, rSize * 0.35], [rSize * 0.1, rSize * 0.8], [-rSize * 0.75, rSize * 0.5],
      ]);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 3.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  if (preset === 'shutter') {
    const panels = 7, w = 1920 / panels;
    for (let i = 0; i < panels; i++) {
      const stagger = (i / panels) * 0.28;
      const sp = clamp01((p - stagger) / (1 - stagger));
      const pe = 1 - Math.pow(1 - sp, 3);
      const scaleX = interpolateClamp(pe, [0, 1], [1, 0]);
      if (scaleX <= 0.001) continue;
      ctx.fillStyle = i % 2 === 0 ? darkBg : accent;
      ctx.fillRect(i * w, 0, (w + 6) * scaleX, 1080);
    }
    ctx.restore();
    return;
  }

  // Default: glitch-slam
  const stripOpacity = interpolateClamp(p, [0, 0.18, 0.55, 1], [0.45, 1, 0.32, 0]);
  const flashOp = interpolateClamp(p, [0, 0.22, 1], [0.38, 0, 0]);
  const shake = Math.sin(p * Math.PI * 10) * 18 * Math.pow(1 - p, 1.5);
  ctx.translate(shake, 0);
  if (flashOp > 0) {
    ctx.fillStyle = `rgba(255,255,255,${flashOp.toFixed(3)})`;
    ctx.fillRect(0, 0, 1920, 1080);
  }
  const strips = [
    { top: 0.14 * 1080, h: 0.028 * 1080, dx: 34, color: 'rgba(239,68,68,0.46)' },
    { top: 0.36 * 1080, h: 0.018 * 1080, dx: -28, color: 'rgba(34,211,238,0.46)' },
    { top: 0.58 * 1080, h: 0.035 * 1080, dx: 42, color: 'rgba(59,130,246,0.42)' },
    { top: 0.79 * 1080, h: 0.018 * 1080, dx: -24, color: 'rgba(255,255,255,0.34)' },
  ];
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = stripOpacity;
  for (const s of strips) {
    ctx.fillStyle = s.color;
    ctx.fillRect(-40 + s.dx * (1 - p) * 1.4, s.top, 2000, s.h);
  }
  ctx.restore();
}

export function drawFilmBurn(ctx, ov) {
  if (ov.opacity <= 0.001) return;
  const { frame, colors } = ov;
  const pts = [
    { x: (0.5 + Math.sin(frame * 0.07) * 0.28) * 1920, y: (0.5 + Math.cos(frame * 0.05) * 0.22) * 1080, r: 0.60 * 1100, c: colors[0] },
    { x: (0.5 + Math.sin(frame * 0.09 + 2) * 0.25) * 1920, y: (0.5 + Math.cos(frame * 0.08 + 1) * 0.28) * 1080, r: 0.50 * 1100, c: colors[1] },
    { x: (0.5 + Math.sin(frame * 0.04 + 4) * 0.20) * 1920, y: (0.5 + Math.cos(frame * 0.10 + 3) * 0.18) * 1080, r: 0.40 * 1100, c: colors[2] },
  ];
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.globalCompositeOperation = 'screen';
  for (const b of pts) {
    const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
    g.addColorStop(0, b.c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1920, 1080);
  }
  ctx.restore();
}

let cachedHalftonePattern = null;
export function drawHalftone(ctx, ov, helpers) {
  if (ov.opacity <= 0.001) return;
  if (!cachedHalftonePattern && helpers.createOffscreen) {
    const tile = helpers.createOffscreen(14, 14);
    const tctx = tile.getContext('2d');
    tctx.fillStyle = 'rgba(18,37,45,0.48)';
    tctx.beginPath();
    tctx.arc(7, 7, 1.8, 0, Math.PI * 2);
    tctx.fill();
    cachedHalftonePattern = ctx.createPattern(tile, 'repeat');
  }
  if (!cachedHalftonePattern) return;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = cachedHalftonePattern;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.restore();
}

export function drawPortalGlow(ctx, ov) {
  if (ov.opacity <= 0.001) return;
  const r = (ov.size * ov.pulse) * 0.5;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.globalCompositeOperation = 'screen';
  const g = ctx.createRadialGradient(ov.x, ov.y, 0, ov.x, ov.y, r * 0.72);
  g.addColorStop(0, withAlpha(ov.color, 0.72));
  g.addColorStop(0.5, withAlpha(ov.color, 0.275));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(ov.x, ov.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawSwarm(ctx, ov, helpers) {
  const Path2DCtor = helpers.Path2DCtor;
  ctx.save();
  ctx.lineCap = 'round';
  for (const p of ov.paths) {
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.width;
    ctx.stroke(makePath(Path2DCtor, p.d));
  }
  ctx.restore();
}

export function drawImpactFrame(ctx, ov, helpers, baseScale) {
  if (!helpers.createOffscreen) return;
  const outW = Math.round(1920 * baseScale);
  const outH = Math.round(1080 * baseScale);
  const snap = helpers.createOffscreen(outW, outH);
  snap.getContext('2d').drawImage(ctx.canvas, 0, 0);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = ov.filter;
  ctx.drawImage(snap, 0, 0);
  ctx.restore();

  ctx.save();
  if (ov.styleKey === 'crimson') {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgba(220,38,38,0.36)';
    ctx.fillRect(0, 0, 1920, 1080);
    ctx.restore();
  }
  if (ov.showRays) {
    ctx.globalAlpha = 0.88;
    ctx.strokeStyle = '#ffffff';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ctx.lineWidth = i % 2 === 0 ? 10 : 5;
      ctx.beginPath();
      ctx.moveTo(960 + Math.cos(a) * 460, 540 + Math.sin(a) * 320);
      ctx.lineTo(960 + Math.cos(a) * 1180, 540 + Math.sin(a) * 860);
      ctx.stroke();
    }
  }
  ctx.restore();
}
