import { steppedJitter } from '../composition/fx-presets.mjs';
import { makePath, withAlpha, hash01, drawPolygonPts } from './drawing.mjs';


export function drawAura(ctx, ov, helpers, baseScale) {
  if (ov.opacity <= 0.001) return;
  const Path2DCtor = helpers.Path2DCtor;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  const { w, h, left, top, frame, sRatio } = ov;

  ctx.translate(left + w * 0.5, top + h * 0.85);
  ctx.scale(sRatio, sRatio);
  ctx.translate(-w * 0.5, -h * 0.85);

  if (ov.style === 'ink') {
    const { pal } = ov;
    const stepF = 4;
    const j = (s, amp) => steppedJitter(s, frame, stepF) * amp;
    const midX = w * 0.5, baseY = h * 0.92;
    const licks = [
      `M ${midX - w * 0.06} ${baseY} C ${midX - w * 0.26} ${h * 0.78}, ${midX - w * 0.36} ${h * 0.52}, ${midX - w * 0.31 + j(4101, 10)} ${h * 0.28 + j(4102, 10)} Q ${midX - w * 0.20} ${h * 0.42}, ${midX - w * 0.18} ${h * 0.56} C ${midX - w * 0.14} ${h * 0.36}, ${midX - w * 0.08} ${h * 0.20}, ${midX - w * 0.02 + j(4103, 8)} ${h * 0.10 + j(4104, 10)} Q ${midX + w * 0.04} ${h * 0.34}, ${midX + w * 0.02} ${baseY} Z`,
      `M ${midX - w * 0.14} ${baseY - 24} C ${midX - w * 0.40} ${h * 0.66}, ${midX - w * 0.46} ${h * 0.46}, ${midX - w * 0.42 + j(4105, 12)} ${h * 0.34 + j(4106, 12)} Q ${midX - w * 0.28} ${h * 0.48}, ${midX - w * 0.24} ${h * 0.68} Z`,
      `M ${midX + w * 0.06} ${baseY} C ${midX + w * 0.28} ${h * 0.76}, ${midX + w * 0.38} ${h * 0.48}, ${midX + w * 0.33 + j(4107, 10)} ${h * 0.24 + j(4108, 10)} Q ${midX + w * 0.21} ${h * 0.40}, ${midX + w * 0.18} ${h * 0.56} C ${midX + w * 0.14} ${h * 0.34}, ${midX + w * 0.08} ${h * 0.22}, ${midX + w * 0.03 + j(4109, 8)} ${h * 0.12 + j(4110, 10)} Q ${midX - w * 0.02} ${h * 0.36}, ${midX - w * 0.02} ${baseY} Z`,
      `M ${midX + w * 0.14} ${baseY - 24} C ${midX + w * 0.42} ${h * 0.66}, ${midX + w * 0.48} ${h * 0.44}, ${midX + w * 0.43 + j(4111, 12)} ${h * 0.32 + j(4112, 12)} Q ${midX + w * 0.28} ${h * 0.48}, ${midX + w * 0.24} ${h * 0.68} Z`,
    ];
    const innerLick = `M ${midX - w * 0.14} ${baseY - 16} Q ${midX - w * 0.20} ${h * 0.54}, ${midX - w * 0.08 + j(4113, 8)} ${h * 0.34 + j(4114, 8)} Q ${midX} ${h * 0.48}, ${midX + w * 0.12 + j(4115, 8)} ${h * 0.36 + j(4116, 8)} Q ${midX + w * 0.22} ${h * 0.56}, ${midX + w * 0.14} ${baseY - 16} Z`;
    const drops = [
      { cx: midX - w * 0.34 + j(4120, 8), cy: h * 0.18 + j(4121, 10), r: 14, rot: -26 },
      { cx: midX + w * 0.36 + j(4122, 8), cy: h * 0.20 + j(4123, 10), r: 16, rot: 24 },
      { cx: midX + w * 0.02 + j(4124, 6), cy: h * 0.07 + j(4125, 8), r: 11, rot: 6 },
    ];
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const d of licks) {
      const p = makePath(Path2DCtor, d);
      ctx.fillStyle = pal.outer;
      ctx.fill(p);
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 6.5;
      ctx.stroke(p);
    }
    const pi = makePath(Path2DCtor, innerLick);
    ctx.fillStyle = pal.inner;
    ctx.fill(pi);
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 5;
    ctx.stroke(pi);
    for (const dr of drops) {
      ctx.save();
      ctx.translate(dr.cx, dr.cy);
      ctx.rotate(dr.rot * Math.PI / 180);
      const pd = makePath(Path2DCtor, `M 0 ${-dr.r * 1.5} Q ${dr.r} 0 0 ${dr.r} Q ${-dr.r} 0 0 ${-dr.r * 1.5} Z`);
      ctx.fillStyle = pal.outer;
      ctx.fill(pd);
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 4.5;
      ctx.stroke(pd);
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  if (ov.style === 'cel') {
    const { preset, local } = ov;
    const stepF = 3;
    ctx.save();
    ctx.translate(w / 2, h * 0.54);
    ctx.scale(1, (h * 0.42) / Math.max(1, w * 0.36));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.36);
    g.addColorStop(0, withAlpha(preset.inner, 0.62));
    g.addColorStop(0.56, withAlpha(preset.outer, 0.44));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const wispSeeds = [-0.88, -0.62, -0.38, 0.38, 0.62, 0.88];
    for (let i = 0; i < wispSeeds.length; i++) {
      const sideRatio = wispSeeds[i];
      const side = sideRatio < 0 ? -1 : 1;
      const rank = Math.abs(sideRatio);
      const bx = w / 2 + side * w * (0.17 + rank * 0.18) + steppedJitter(910 + i, frame, stepF) * 10;
      const by = h * (0.74 - rank * 0.14);
      const wh = h * (0.30 + 0.16 * ((i + 1) % 2)) + steppedJitter(940 + i, frame, stepF) * 22;
      const tipX = bx + side * (16 + rank * 12) + steppedJitter(970 + i, frame, stepF) * 14;
      const tipY = Math.max(14, by - wh);
      const midX = bx + side * (54 + rank * 34) + steppedJitter(990 + i, frame, stepF) * 12;
      const midY = by - wh * 0.52;
      const d = `M ${bx} ${by} Q ${midX} ${midY} ${tipX} ${tipY} Q ${bx + side * 14} ${midY + 16} ${bx - side * 18} ${by - 8} Z`;
      const coreD = `M ${bx} ${by - 6} Q ${midX - side * 10} ${midY} ${tipX - side * 4} ${tipY + 18} Q ${bx + side * 2} ${midY + 18} ${bx - side * 8} ${by - 10} Z`;
      const pOuter = makePath(Path2DCtor, d);
      ctx.save();
      ctx.shadowColor = preset.stroke;
      ctx.shadowBlur = 10 * baseScale;
      ctx.fillStyle = preset.outer;
      ctx.fill(pOuter);
      ctx.strokeStyle = preset.stroke;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.stroke(pOuter);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = ov.opacity * 0.92;
      ctx.fillStyle = preset.inner;
      ctx.fill(makePath(Path2DCtor, coreD));
      ctx.restore();
    }
    for (let i = 0; i < 8; i++) {
      const speed = 0.055 + hash01(1010 + i) * 0.04;
      const ph = (local * speed + hash01(1040 + i)) % 1;
      const side = i % 2 === 0 ? -1 : 1;
      const sx = w * (0.5 + side * (0.24 + hash01(1070 + i) * 0.22)) + steppedJitter(1090 + i, frame, stepF) * 6;
      const sy = h * 0.88 - ph * h * 0.76;
      const sh = 24 + hash01(1120 + i) * 26;
      const op = Math.sin(ph * Math.PI) * 0.92;
      ctx.save();
      ctx.globalAlpha = ov.opacity * op;
      drawPolygonPts(ctx, [[sx, sy - sh], [sx + 5, sy], [sx, sy + sh * 0.45], [sx - 5, sy]]);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = preset.stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // classic aura
  const { preset, local } = ov;
  ctx.save();
  ctx.translate(w / 2, h * 0.56);
  ctx.scale(1, (h * 0.46) / Math.max(1, w * 0.5));
  const g = ctx.createRadialGradient(0, h * 0.04, 0, 0, 0, w * 0.5);
  g.addColorStop(0, preset.inner);
  g.addColorStop(0.55, preset.outer);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.filter = 'blur(3px)';
  for (let i = 0; i < 7; i++) {
    const angle = ((i - 3) / 3) * 0.55;
    const cx = w / 2 + Math.sin(angle) * (w * 0.33) + steppedJitter(100 + i, frame, preset.step) * 14;
    const baseY = h * 0.84 - Math.abs(i - 3) * 12;
    const fh = h * (0.36 + 0.24 * ((i + 1) % 2)) + steppedJitter(200 + i, frame, preset.step) * 26;
    const tipY = Math.max(12, baseY - fh);
    const sway = steppedJitter(250 + i, frame, preset.step) * 18;
    const d = `M ${cx} ${baseY} C ${cx - 34} ${baseY - fh * 0.25}, ${cx - 24 + sway} ${tipY + fh * 0.35}, ${cx + sway * 0.6} ${tipY} C ${cx + 24 + sway} ${tipY + fh * 0.35}, ${cx + 34} ${baseY - fh * 0.25}, ${cx} ${baseY} Z`;
    const p = makePath(Path2DCtor, d);
    ctx.fillStyle = preset.core;
    ctx.fill(p);
    ctx.strokeStyle = withAlpha(preset.stroke, 0.55);
    ctx.lineWidth = 2.5;
    ctx.stroke(p);
  }
  ctx.restore();

  for (let i = 0; i < 7; i++) {
    const speed = 0.045 + hash01(500 + i) * 0.04;
    const phase = (local * speed + hash01(550 + i)) % 1;
    const ox = w * (0.24 + hash01(580 + i) * 0.52) + Math.sin(local * 0.22 + i) * 12;
    const oy = h * 0.86 - phase * h * 0.76;
    const r = 4 + hash01(600 + i) * 5;
    const op = Math.sin(phase * Math.PI) * 0.85;
    ctx.save();
    ctx.globalAlpha = ov.opacity * op;
    ctx.fillStyle = preset.inner;
    ctx.beginPath();
    ctx.arc(ox, oy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export function drawLines(ctx, ov) {
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.strokeStyle = ov.color;
  ctx.lineCap = 'round';
  const { preset, frame } = ov;
  if (preset.kind === 'speed-horiz') {
    const half = Math.floor(preset.rays / 2);
    for (let i = 0; i < preset.rays; i++) {
      const isTop = i < half;
      const lane = isTop ? i : i - half;
      const yBase = isTop ? (24 + lane * (220 / Math.max(1, half))) : (760 + lane * (240 / Math.max(1, preset.rays - half)));
      const y = yBase + steppedJitter(700 + i, frame, preset.step) * 10;
      const len = 260 + hash01(730 + i) * 460;
      const span = 1920 + len;
      const shift = ((frame * 58 * (0.8 + hash01(760 + i) * 0.5)) + hash01(790 + i) * span) % span;
      const x1 = 1920 - shift;
      const w = preset.strokeWidth * (0.65 + 0.6 * hash01(810 + i));
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x1 + len, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const jitterAngle = steppedJitter(41, frame, preset.step) * 6;
  const cx = 960, cy = 540, outerR = 1180;
  for (let i = 0; i < preset.rays; i++) {
    const a = ((i / preset.rays) * 360 + jitterAngle) * Math.PI / 180;
    const rIn = preset.innerRadius + steppedJitter(300 + i, frame, preset.step) * 70;
    ctx.lineWidth = preset.strokeWidth * (0.7 + 0.6 * Math.abs(steppedJitter(400 + i, frame, preset.step)));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
    ctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
    ctx.stroke();
  }
  ctx.restore();
}
