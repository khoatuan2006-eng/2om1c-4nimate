import { interpolateClamp, hash01, clamp01, makePath, drawPolygonPts } from './drawing.mjs';
import { steppedJitter } from '../composition/fx-presets.mjs';


export function drawSlashWave(ctx, ov, helpers, baseScale) {
  const { style, colors, cx, cy, angle, p, local, dur, frame } = ov;
  const Path2DCtor = helpers.Path2DCtor;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  if (style === 'shockwave' || style === 'burst-ring') {
    const easeOut = 1 - Math.pow(1 - p, 3);
    const r = 40 + 940 * easeOut;
    const op = interpolateClamp(p, [0, 0.12, 0.7, 1], [0.95, 1, 0.55, 0]);
    ctx.globalAlpha = op;
    ctx.save();
    ctx.shadowColor = colors.edge;
    ctx.shadowBlur = 18 * baseScale;
    ctx.strokeStyle = colors.edge;
    ctx.lineWidth = Math.max(3, 22 * (1 - p));
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = op * 0.8;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = Math.max(2, 10 * (1 - p));
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.84, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = colors.core;
    ctx.lineWidth = Math.max(1.5, 8 * (1 - p));
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2); ctx.stroke();

    if (style === 'burst-ring') {
      ctx.lineCap = 'round';
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + hash01(2400 + i) * 0.18;
        const r1 = r * 0.52, r2 = r * (0.92 + hash01(2450 + i) * 0.28);
        ctx.strokeStyle = i % 2 === 0 ? colors.core : colors.accent;
        ctx.lineWidth = (2.5 + hash01(2490 + i) * 3) * (1 - p * 0.6);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (style === 'claw-slash') {
    const offsets = [-98, 0, 98];
    for (let i = 0; i < offsets.length; i++) {
      const off = offsets[i], delay = i * 2;
      const bp = clamp01((local - delay) / Math.max(1, dur - delay));
      if (local < delay || bp >= 1) continue;
      const sweep = 1 - Math.pow(1 - bp, 2.5);
      const fade = interpolateClamp(bp, [0, 0.18, 0.6, 1], [0.92, 1, 0.5, 0]);
      const len = 2100 * Math.min(1, sweep * 1.4);
      const x0 = -1050, x1 = x0 + len, xm = (x0 + x1) / 2;
      const th = Math.max(3, (1 - bp * 0.7) * 38);
      const curve = -54;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(cx, cy);
      ctx.rotate(angle * Math.PI / 180);
      ctx.save();
      ctx.shadowColor = colors.edge;
      ctx.shadowBlur = 18 * baseScale;
      ctx.fillStyle = colors.edge;
      ctx.fill(makePath(Path2DCtor, `M ${x0} ${off} Q ${xm} ${off + curve - th} ${x1} ${off + 12} Q ${xm} ${off + curve + th * 0.45} ${x0} ${off} Z`));
      ctx.restore();
      ctx.fillStyle = colors.core;
      ctx.fill(makePath(Path2DCtor, `M ${x0 + 80} ${off} Q ${xm} ${off + curve - th * 0.42} ${Math.max(x0 + 90, x1 - 80)} ${off + 10} Q ${xm} ${off + curve + th * 0.16} ${x0 + 80} ${off} Z`));
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  const drawBlade = (bladeAngle, delayFrames, seedOffset) => {
    const bp = clamp01((local - delayFrames) / Math.max(1, dur - delayFrames));
    if (local < delayFrames || bp >= 1) return;
    const sweep = 1 - Math.pow(1 - bp, 2.6);
    const fade = interpolateClamp(bp, [0, 0.16, 0.58, 1], [0.95, 1, 0.52, 0]);
    const len = 2200 * Math.min(1, sweep * 1.45);
    const xStart = -1100, xEnd = xStart + len, mid = (xStart + xEnd) / 2;
    const thick = Math.max(4, (1 - bp * 0.72) * 54);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(cx, cy);
    ctx.rotate(bladeAngle * Math.PI / 180);
    ctx.save();
    ctx.shadowColor = colors.edge;
    ctx.shadowBlur = 22 * baseScale;
    ctx.fillStyle = colors.edge;
    ctx.fill(makePath(Path2DCtor, `M ${xStart} 0 Q ${mid} ${-thick} ${xEnd} 0 Q ${mid} ${thick * 0.48} ${xStart} 0 Z`));
    ctx.restore();
    ctx.fillStyle = colors.core;
    ctx.fill(makePath(Path2DCtor, `M ${xStart + 60} 0 Q ${mid} ${-thick * 0.42} ${Math.max(xStart + 70, xEnd - 60)} 0 Q ${mid} ${thick * 0.2} ${xStart + 60} 0 Z`));
    for (let i = 0; i < 12; i++) {
      const t = (i + 0.5) / 12;
      const sx = xStart + len * t + steppedJitter(seedOffset + i, frame, 2) * 24;
      const sy = (hash01(seedOffset + 50 + i) - 0.5) * 140 * sweep;
      const sr = 2.5 + hash01(seedOffset + 90 + i) * 5;
      ctx.globalAlpha = fade * 0.85 * (1 - bp * 0.5);
      ctx.fillStyle = i % 2 === 0 ? colors.core : colors.accent;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  };
  drawBlade(angle, 0, 2600);
  if (style === 'cross-slash') drawBlade(-angle, 3, 2800);
  ctx.restore();
}

export function drawBeatPulse(ctx, ov, baseScale) {
  const { style, colors, op } = ov;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  if (style === 'chromatic-bars') {
    const barH = Math.round(6 + 8 * op);
    const drawBar = y => {
      const g = ctx.createLinearGradient(0, 0, 1920, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.28, colors.edge);
      g.addColorStop(0.5, colors.accent);
      g.addColorStop(0.72, colors.edge);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.65 * op;
      ctx.shadowColor = colors.edge;
      ctx.shadowBlur = (16 + 18 * op) * baseScale;
      ctx.fillStyle = g;
      ctx.fillRect(0, y, 1920, barH);
      ctx.restore();
    };
    drawBar(0);
    drawBar(1080 - barH);
    ctx.restore();
    return;
  }
  if (style === 'ember-frame') {
    const h = 0.38 * 1080;
    const g = ctx.createLinearGradient(0, 1080, 0, 1080 - h);
    g.addColorStop(0, colors.edge);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.14 + 0.34 * op;
    ctx.fillStyle = g;
    ctx.fillRect(0, 1080 - h, 1920, h);
    ctx.restore();
    return;
  }
  // edge-glow + corner brackets
  ctx.save();
  ctx.globalAlpha = 0.12 + 0.36 * op;
  ctx.translate(960, 540);
  const rx = 0.76 * 960, ry = 0.72 * 540;
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.56, 'rgba(0,0,0,0)');
  g.addColorStop(1, colors.edge);
  ctx.fillStyle = g;
  ctx.fillRect(-2000, -2000, 4000, 4000);
  ctx.restore();

  const bLen = 64 + Math.round(14 * op);
  ctx.globalAlpha = 0.28 + 0.62 * op;
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 4;
  ctx.lineCap = 'square';
  ctx.shadowColor = colors.edge;
  ctx.shadowBlur = 10 * baseScale;
  const corners = [
    [24, 24, [[4, bLen], [4, 4], [bLen, 4]]],
    [1920 - 24 - 96, 24, [[92 - bLen, 4], [92, 4], [92, bLen]]],
    [24, 1080 - 24 - 96, [[4, 92 - bLen], [4, 92], [bLen, 92]]],
    [1920 - 24 - 96, 1080 - 24 - 96, [[92 - bLen, 92], [92, 92], [92, 92 - bLen]]],
  ];
  for (const [ox, oy, pts] of corners) {
    ctx.beginPath();
    ctx.moveTo(ox + pts[0][0], oy + pts[0][1]);
    ctx.lineTo(ox + pts[1][0], oy + pts[1][1]);
    ctx.lineTo(ox + pts[2][0], oy + pts[2][1]);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawBackdrop(ctx, ov, w = 1920, h = 1080) {
  const palettes = {
    'speed-orange': { bg: '#ea580c', rayA: '#ffedd5', rayB: '#9a3412' },
    'speed-blue': { bg: '#0284c7', rayA: '#e0f2fe', rayB: '#1e3a8a' },
    'speed-crimson': { bg: '#b91c1c', rayA: '#fee2e2', rayB: '#450a0a' },
    'speed-gold': { bg: '#ca8a04', rayA: '#fef9c3', rayB: '#713f12' },
    'gradient-warm': { grad: 'linear-warm', rayA: null, rayB: null },
    'gradient-dark': { grad: 'radial-dark', rayA: null, rayB: null },
    'shock-bw': { bg: '#0f172a', rayA: '#f8fafc', rayB: '#1e293b' },
  };
  const pal = palettes[ov.preset] ?? palettes['speed-orange'];
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
  if (pal.grad === 'linear-warm') {
    const g = ctx.createLinearGradient(0, 0, w * 0.45, h);
    g.addColorStop(0, '#fed7aa');
    g.addColorStop(0.5, '#fb923c');
    g.addColorStop(1, '#c2410c');
    ctx.fillStyle = g;
  } else if (pal.grad === 'radial-dark') {
    const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w, h) * 0.7);
    g.addColorStop(0, '#334155');
    g.addColorStop(0.68, '#0f172a');
    g.addColorStop(1, '#020617');
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = pal.bg;
  }
  ctx.fillRect(0, 0, w, h);

  if (pal.rayA) {
    const spinRad = ((Math.floor(ov.local / 2) % 3) * 1.8) * Math.PI / 180;
    const cx = w * 0.5, cy = h * 0.46;
    ctx.translate(cx, cy);
    ctx.rotate(spinRad);
    ctx.scale(1.08, 1.08);
    ctx.translate(-cx, -cy);
    const sx = w / 1920, sy = h / 1080;
    const rayCount = 44;
    for (let i = 0; i < rayCount; i++) {
      const a0 = (i / rayCount) * Math.PI * 2;
      const rw = 0.02 + hash01(i * 19 + 7) * 0.032;
      const rIn = 120 + hash01(i * 31 + 3) * 160;
      const rOut = 1350;
      const rx = 960 * sx, ry = 500 * sy;
      drawPolygonPts(ctx, [
        [rx + Math.cos(a0 - rw) * rIn * sx, ry + Math.sin(a0 - rw) * rIn * sy],
        [rx + Math.cos(a0 - rw * 1.65) * rOut * sx, ry + Math.sin(a0 - rw * 1.65) * rOut * sy],
        [rx + Math.cos(a0 + rw * 1.65) * rOut * sx, ry + Math.sin(a0 + rw * 1.65) * rOut * sy],
        [rx + Math.cos(a0 + rw) * rIn * sx, ry + Math.sin(a0 + rw) * rIn * sy],
      ]);
      ctx.globalAlpha = i % 2 === 0 ? 0.52 : 0.45;
      ctx.fillStyle = i % 2 === 0 ? pal.rayA : pal.rayB;
      ctx.fill();
    }
  }
  ctx.restore();
}
