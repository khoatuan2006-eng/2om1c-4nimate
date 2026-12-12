// Extended Canvas2D drawing routines matching ComicFxOverlays.tsx & CreatedScene.tsx.
// Pure Canvas2D + helpers (zero Node/Remotion dependencies).
import { steppedJitter } from '../fx-presets.mjs';
import { getTypographyPreset } from '../typography/index.mjs';

const UI_FONT = '"Segoe UI", Arial, sans-serif';
const SFX_FONT_FAMILY = 'Impact, "Arial Black", "Segoe UI", sans-serif';
const CINEMA_SERIF_FONT = 'Cambria, "Constantia", "Times New Roman", serif';
const SOFT_FONT_FAMILY = '"Doyin Potta One", "Segoe UI Black", Arial, sans-serif';

function hash01(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function interpolateClamp(x, input, output) {
  if (x <= input[0]) return output[0];
  if (x >= input[input.length - 1]) return output[input.length - 1];
  for (let i = 0; i < input.length - 1; i++) {
    const a = input[i], b = input[i + 1];
    if (x >= a && x <= b) {
      if (b === a) return output[i + 1];
      const t = (x - a) / (b - a);
      return output[i] + (output[i + 1] - output[i]) * t;
    }
  }
  return output[output.length - 1];
}

function makePath(Path2DCtor, d) {
  return new Path2DCtor(d);
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawPolygonPts(ctx, pts) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function parseColor(str) {
  if (!str) return null;
  const s = String(str).trim();
  const hex = /^#([a-f0-9]{6}|[a-f0-9]{3})$/i.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgba) {
    return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: rgba[4] !== undefined ? Number(rgba[4]) : 1 };
  }
  return null;
}

function withAlpha(color, alpha) {
  const c = parseColor(color);
  if (!c) return color;
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${clamp01(c.a * alpha).toFixed(3)})`;
}

function drawActorCrop(ctx, crop, boxW, boxH, scaleK, cx, cy, flipX, helpers) {
  if (!crop?.parts?.length || !helpers.getCompositeSprite) return;
  const sprite = helpers.getCompositeSprite({ width: crop.width, height: crop.height, parts: crop.parts }, helpers);
  ctx.save();
  ctx.translate(boxW / 2, cy);
  ctx.scale((flipX ? -1 : 1) * scaleK, scaleK);
  ctx.translate(-cx, -crop._anchorY);
  ctx.drawImage(sprite, 0, 0, crop.width, crop.height);
  ctx.restore();
}

function drawAura(ctx, ov, helpers, baseScale) {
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

function drawLines(ctx, ov) {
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

function drawParticles(ctx, ov) {
  const { preset, frame, local, dur } = ov;
  const baseOp = ov.opacity;
  if (baseOp <= 0.001) return;
  ctx.save();
  if (preset.dir === 'burst') {
    const progress = clamp01(local / dur);
    const fadeOut = progress > 0.75 ? Math.max(0, (1 - progress) / 0.25) : 1;
    ctx.globalAlpha = baseOp * fadeOut;
    for (let index = 0; index < preset.count; index++) {
      const angle = hash01(2000 + index) * Math.PI * 2;
      const radius = 55 + progress * (160 + hash01(2050 + index) * 360);
      const size = preset.size[0] + hash01(2100 + index) * (preset.size[1] - preset.size[0]);
      const delay = hash01(2150 + index) * 0.28;
      const travel = Math.max(0, (progress - delay) / (1 - delay));
      const x = ov.x + Math.cos(angle) * radius * travel;
      const y = ov.y + Math.sin(angle) * radius * travel - travel * 65;
      const h = size * 0.66;
      const rot = (progress * 280 + index * 31) * Math.PI / 180;
      ctx.save();
      ctx.translate(x + size / 2, y + h / 2);
      ctx.rotate(rot);
      ctx.fillStyle = index % 3 === 0 ? (preset.accent ?? '#38bdf8') : preset.color;
      ctx.fillRect(-size / 2, -h / 2, size, h);
      ctx.strokeStyle = 'rgba(23,36,43,0.75)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-size / 2, -h / 2, size, h);
      ctx.restore();
    }
    ctx.restore();
    return;
  }
  if (preset.dir === 'trail') {
    ctx.fillStyle = preset.color;
    for (let i = 0; i < preset.count; i++) {
      const speed = 0.04 + hash01(900 + i) * 0.045;
      const life = (local * speed + hash01(930 + i)) % 1;
      const x = 1820 - ((hash01(960 + i) * 1500 + local * 14 * (0.7 + hash01(990 + i) * 0.6)) % 1700);
      const y = 800 + hash01(1020 + i) * 200 - life * 45 + steppedJitter(1050 + i, frame, preset.step) * 6;
      const r = (preset.size[0] + hash01(1080 + i) * (preset.size[1] - preset.size[0])) * (0.7 + 0.6 * life);
      ctx.globalAlpha = baseOp * Math.sin(life * Math.PI) * 0.8;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (preset.dir === 'left') {
    ctx.strokeStyle = preset.color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    for (let i = 0; i < preset.count; i++) {
      const len = preset.size[0] + hash01(1100 + i) * (preset.size[1] - preset.size[0]);
      const span = 1920 + len;
      const shift = (local * 46 * (0.8 + hash01(1130 + i) * 0.6) + hash01(1160 + i) * span) % span;
      const x = 1920 - shift;
      const rawY = 40 + hash01(1190 + i) * 940;
      const y = (rawY > 280 && rawY < 660) ? (rawY < 470 ? rawY - 210 : rawY + 220) : rawY;
      ctx.globalAlpha = baseOp * (0.35 + hash01(1220 + i) * 0.45);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (preset.dir === 'smoke') {
    for (let i = 0; i < preset.count; i++) {
      const baseX = hash01(2400 + i) * 2100 - 120;
      const x = ((baseX + local * (2.8 + hash01(2430 + i) * 3.2)) % 2200) - 140;
      const y = 480 + hash01(2460 + i) * 520 + Math.sin(local * 0.04 + i) * 18;
      const r = preset.size[0] + hash01(2490 + i) * (preset.size[1] - preset.size[0]);
      const op = 0.45 + hash01(2520 + i) * 0.45;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, preset.color);
      g.addColorStop(0.6, preset.accent ?? preset.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = baseOp * op;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (preset.dir === 'rain') {
    ctx.strokeStyle = preset.color;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < preset.count; i++) {
      const speedY = 36 + hash01(2700 + i) * 24;
      const len = preset.size[0] + hash01(2750 + i) * (preset.size[1] - preset.size[0]);
      const baseX = hash01(2800 + i) * 2160;
      const rawY = (hash01(2850 + i) * 1200 + local * speedY) % 1220 - 120;
      const x = ((baseX - rawY * 0.26) % 2100 + 2100) % 2100 - 90;
      ctx.globalAlpha = baseOp * (0.35 + hash01(2900 + i) * 0.55);
      ctx.beginPath();
      ctx.moveTo(x, rawY);
      ctx.lineTo(x - len * 0.26, rawY + len);
      ctx.stroke();
    }
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 10; i++) {
      const phase = ((local * 0.16) + hash01(2950 + i)) % 1;
      const sx = 120 + hash01(2980 + i) * 1680;
      const sy = 910 + hash01(3010 + i) * 110;
      const rx = 6 + phase * 16, ry = rx * 0.32;
      ctx.globalAlpha = baseOp * (1 - phase) * 0.65;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const driftAmp = preset.dir === 'up-drift' ? 38 : 14;
  for (let i = 0; i < preset.count; i++) {
    const speed = 0.024 + hash01(1300 + i) * 0.032;
    const life = (local * speed + hash01(1330 + i)) % 1;
    const baseX = 70 + hash01(1360 + i) * 1780;
    const x = baseX + Math.sin(local * 0.14 + i * 1.7) * driftAmp;
    const y = 1060 - life * 1040;
    const r = (preset.size[0] + hash01(1390 + i) * (preset.size[1] - preset.size[0])) * 0.5 * (1 - 0.35 * life);
    ctx.globalAlpha = baseOp * Math.sin(life * Math.PI) * 0.95;
    ctx.fillStyle = i % 3 === 0 && preset.accent ? preset.accent : preset.color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawImpact(ctx, ov) {
  const { p, cx, cy, color } = ov;
  const easeOut = 1 - (1 - p) * (1 - p);
  const ringR = 30 + 310 * easeOut;
  const op = Math.max(0, 1 - p * 0.95);
  if (op <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = op;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, 14 * (1 - p));
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.globalAlpha = op * 0.85;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, 7 * (1 - p));
  ctx.beginPath();
  ctx.arc(cx, cy, ringR * 0.68, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, 7 * (1 - p));
  ctx.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r1 = 40 + 150 * easeOut;
    const r2 = 85 + 285 * easeOut;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLightning(ctx, ov) {
  const { x: xBase, color, frame } = ov;
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const y = Math.round((i / 10) * 1080);
    const offset = i === 0 || i === 10 ? steppedJitter(1500 + i, frame, 4) * 25 : steppedJitter(1500 + i, frame, 4) * 78;
    pts.push([Math.round(xBase + offset), y]);
  }
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  };
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.save();
  ctx.filter = 'blur(4px)';
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = color;
  ctx.lineWidth = 14;
  trace();
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  trace();
  ctx.stroke();
  ctx.restore();
}

function drawSfxText(ctx, ov, baseScale) {
  if (ov.opacity <= 0.001 || ov.sc <= 0.001 || !ov.text) return;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  const sfxPreset = ov.typography === 'v2' ? getTypographyPreset('sfxText') : null;
  const fontSize = sfxPreset ? sfxPreset.fontSize : 84;
  const sfxFont = sfxPreset ? sfxPreset.fontFamily : SFX_FONT_FAMILY;
  const sfxWeight = sfxPreset ? sfxPreset.fontWeight : 900;
  const sfxLineRatio = sfxPreset ? sfxPreset.lineHeight : 1.05;
  ctx.font = `italic ${sfxWeight} ${fontSize}px ${sfxFont}`;
  const metrics = ctx.measureText(ov.text);
  const textW = metrics.width;
  const textH = fontSize * sfxLineRatio;

  let anchorX, anchorY;
  if (Number.isFinite(ov.x) && Number.isFinite(ov.y)) { anchorX = ov.x + textW / 2; anchorY = ov.y + textH / 2; }
  else if (ov.at === 'top-left') { anchorX = 72 + textW / 2; anchorY = 78 + textH / 2; }
  else if (ov.at === 'left') { anchorX = 64 + textW / 2; anchorY = 260 + textH / 2; }
  else if (ov.at === 'right') { anchorX = 1920 - 64 - textW / 2; anchorY = 260 + textH / 2; }
  else if (ov.at === 'center') { anchorX = 960; anchorY = 96 + textH / 2; }
  else { anchorX = 1920 - 72 - textW / 2; anchorY = 78 + textH / 2; }

  ctx.translate(anchorX + ov.jx, anchorY + ov.jy);
  ctx.rotate(ov.rotate * Math.PI / 180);
  ctx.scale(ov.sc, ov.sc);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (ov.style === 'glitch') {
    const rgbX = Math.sin(ov.frame * 0.8) * 7;
    const rgbY = Math.cos(ov.frame * 1.1) * 4;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = ov.st.cyan ?? '#22d3ee';
    ctx.fillText(ov.text, rgbX, rgbY);
    ctx.fillStyle = ov.st.magenta ?? '#e879f9';
    ctx.fillText(ov.text, -rgbX, -rgbY);
    ctx.restore();
  } else {
    ctx.shadowColor = ov.st.shadow;
    ctx.shadowOffsetX = 6 * baseScale;
    ctx.shadowOffsetY = 6 * baseScale;
    ctx.shadowBlur = 0;
  }
  ctx.lineWidth = 5;
  ctx.strokeStyle = ov.st.stroke;
  ctx.strokeText(ov.text, 0, 0);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = ov.st.fill;
  ctx.fillText(ov.text, 0, 0);
  ctx.restore();
}

function drawCutTransitionOverlay(ctx, ov, baseScale) {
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

function drawFilmBurn(ctx, ov) {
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
function drawHalftone(ctx, ov, helpers) {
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

function drawPortalGlow(ctx, ov) {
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

function drawSwarm(ctx, ov, helpers) {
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

function drawImpactFrame(ctx, ov, helpers, baseScale) {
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

function drawSplitPanelTint(ctx, ov) {
  ctx.save();
  if (ov.jaggedPts) {
    drawPolygonPts(ctx, [[0, 0], ...ov.jaggedPts, [0, 1080]]);
    ctx.fillStyle = ov.leftTint;
    ctx.fill();
    drawPolygonPts(ctx, [...ov.jaggedPts, [1920, 1080], [1920, 0]]);
    ctx.fillStyle = ov.rightTint;
    ctx.fill();
  } else {
    const xTop = 1920 * ((50 + ov.slant) / 100);
    const xBot = 1920 * ((50 - ov.slant) / 100);
    drawPolygonPts(ctx, [[0, 0], [xTop, 0], [xBot, 1080], [0, 1080]]);
    ctx.fillStyle = ov.leftTint;
    ctx.fill();
    drawPolygonPts(ctx, [[xTop, 0], [1920, 0], [1920, 1080], [xBot, 1080]]);
    ctx.fillStyle = ov.rightTint;
    ctx.fill();
  }
  ctx.restore();
}

function drawSplitPanelBorder(ctx, ov) {
  ctx.save();
  if (ov.jaggedPts) {
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(ov.jaggedPts[0][0], ov.jaggedPts[0][1]);
      for (let i = 1; i < ov.jaggedPts.length; i++) ctx.lineTo(ov.jaggedPts[i][0], ov.jaggedPts[i][1]);
    };
    ctx.lineJoin = 'miter';
    ctx.strokeStyle = ov.borderColor;
    ctx.lineWidth = Math.max(24, ov.gutter + 8);
    trace(); ctx.stroke();
    ctx.strokeStyle = ov.accentColor;
    ctx.lineWidth = 11;
    trace(); ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.5;
    trace(); ctx.stroke();
  } else {
    ctx.strokeStyle = ov.borderColor;
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, 1892, 1052);
    const xTop = Math.round(1920 * ((50 + ov.slant) / 100));
    const xBot = Math.round(1920 * ((50 - ov.slant) / 100));
    const xEnd = xTop + (xBot - xTop) * ov.sweep;
    const yEnd = 1080 * ov.sweep;
    ctx.strokeStyle = ov.borderColor;
    ctx.lineWidth = ov.gutter;
    ctx.beginPath(); ctx.moveTo(xTop, 0); ctx.lineTo(xEnd, yEnd); ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = ov.accentColor;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(xTop, 0); ctx.lineTo(xEnd, yEnd); ctx.stroke();
  }
  ctx.restore();
}

function drawForeground(ctx, ov, helpers) {
  if (ov.opacity <= 0.001) return;
  const t = ov.frame;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.translate(960 + ov.ox, 540 + ov.oy);
  ctx.scale(ov.sc, ov.sc);
  ctx.translate(-960, -540);

  if (ov.preset === 'leaves-edge') {
    ctx.filter = 'blur(5px)';
    for (let i = 0; i < 14; i++) {
      const left = i % 2 === 0;
      const baseX = left ? -40 + hash01(900 + i) * 430 : 1500 + hash01(900 + i) * 460;
      const baseY = -50 + hash01(930 + i) * 300 + (i > 9 ? hash01(960 + i) * 280 : 0);
      const len = 160 + hash01(990 + i) * 190, wid = len * (0.34 + hash01(1020 + i) * 0.12);
      const rot = ((left ? 35 : -35) + (hash01(1050 + i) - 0.5) * 70 + Math.sin(t * 0.035 + i) * 3.2) * Math.PI / 180;
      const shade = Math.round(14 + hash01(1080 + i) * 26);
      ctx.save();
      ctx.translate(baseX, baseY);
      ctx.rotate(rot);
      const d = `M 0 0 C ${wid} ${-len * 0.3}, ${wid} ${-len * 0.75}, 0 ${-len} C ${-wid} ${-len * 0.75}, ${-wid} ${-len * 0.3}, 0 0 Z`;
      ctx.fillStyle = `rgba(${shade},${shade + 24},${shade + 12},${0.74 + hash01(1110 + i) * 0.2})`;
      ctx.fill(makePath(helpers.Path2DCtor, d));
      ctx.restore();
    }
  } else if (ov.preset === 'embers-near') {
    ctx.filter = 'blur(2.2px)';
    for (let i = 0; i < 16; i++) {
      const speed = 0.8 + hash01(1200 + i) * 1.6, rise = 0.5 + hash01(1230 + i) * 1.1;
      const x = ((hash01(1260 + i) * 2220 + t * speed * 2.4) % 2220) - 150 + Math.sin(t * 0.05 + i) * 30;
      const y = 1160 - ((hash01(1290 + i) * 1080 + t * rise * 2.2) % 1240);
      const r = 6 + hash01(1320 + i) * 12;
      const flick = 0.55 + 0.45 * Math.sin(t * 0.3 + i * 2.1);
      const op = (0.45 + hash01(1350 + i) * 0.4) * flick;
      ctx.save();
      ctx.globalAlpha = ov.opacity * op;
      ctx.fillStyle = 'rgba(251,146,60,0.22)';
      ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fdba74';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  } else if (ov.preset === 'mist-low') {
    ctx.filter = 'blur(22px)';
    for (let i = 0; i < 4; i++) {
      const drift = Math.sin(t * 0.012 + i * 1.7) * 140;
      const cx = 300 + i * 480 + drift, cy = 1045 - (i % 2) * 35;
      const rx = 620 + i * 40, ry = 105 + (i % 2) * 30;
      ctx.fillStyle = `rgba(226,232,240,${0.2 + (i % 2) * 0.06})`;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    }
  } else if (ov.preset === 'sunbeams') {
    ctx.filter = 'blur(10px)';
    const pulse = 0.78 + 0.22 * Math.sin(t * 0.02);
    const beams = [{ x: 120, w: 150 }, { x: 420, w: 110 }, { x: 760, w: 190 }, { x: 1180, w: 100 }];
    const g = ctx.createLinearGradient(0, -60, 0, 1140);
    g.addColorStop(0, 'rgba(255,244,205,0.34)');
    g.addColorStop(1, 'rgba(255,244,205,0)');
    ctx.fillStyle = g;
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      ctx.save();
      ctx.globalAlpha = ov.opacity * pulse * (0.7 + 0.3 * Math.sin(t * 0.015 + i));
      drawPolygonPts(ctx, [[b.x, -60], [b.x + b.w, -60], [b.x + b.w + 520, 1140], [b.x + 300, 1140]]);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawSlashWave(ctx, ov, helpers, baseScale) {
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

function drawBeatPulse(ctx, ov, baseScale) {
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

function drawBackdrop(ctx, ov, w = 1920, h = 1080) {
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

function drawEyeCut(ctx, ov, helpers, baseScale) {
  const fromBottom = ov.side === 'bottom';
  const top = fromBottom ? 760 : 24, H = 136, W = 1100;
  const slash = ov.style !== 'bar';
  const leftSide = ov.actorX >= 960;
  const left = leftSide ? 28 : 1920 - W - 28;
  const dir = leftSide ? -1 : 1;
  const slideX = slash ? (1 - ov.p) * dir * (W + 60) : 0;
  const slideY = slash ? 0 : (1 - ov.p) * (fromBottom ? 200 : -200);
  const shake = (1 - ov.p) < 0.02 ? 0 : steppedJitter(5, ov.frame, 2) * 3 * (1 - ov.p);

  ctx.save();
  ctx.translate(left + W / 2 + Math.round(slideX), Math.round(top + shake) + H / 2 + Math.round(slideY));
  if (slash) ctx.rotate((leftSide ? -1.2 : 1.2) * Math.PI / 180);
  ctx.translate(-W / 2, -H / 2);

  // Drop shadow behind strip
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowOffsetY = 6 * baseScale;
  ctx.shadowBlur = 18 * baseScale;
  if (slash) {
    drawPolygonPts(ctx, leftSide ? [[0, 0], [W, 0], [W * 0.96, H], [0, H]] : [[W * 0.04, 0], [W, 0], [W, H], [0, H]]);
  } else {
    ctx.beginPath(); ctx.rect(0, 0, W, H);
  }
  const bg = ctx.createLinearGradient(0, 0, W, H * 0.18);
  bg.addColorStop(0, '#04060d');
  bg.addColorStop(0.55, '#101830');
  bg.addColorStop(1, '#0a0f1f');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  if (slash) {
    drawPolygonPts(ctx, leftSide ? [[0, 0], [W, 0], [W * 0.96, H], [0, H]] : [[W * 0.04, 0], [W, 0], [W, H], [0, H]]);
    ctx.clip();
  } else {
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  }

  ctx.save();
  ctx.strokeStyle = 'rgba(226,232,240,0.12)';
  for (let i = 0; i < 30; i++) {
    const ang = (i / 30) * Math.PI * 2 + hash01(2000 + i) * 0.1;
    ctx.lineWidth = 1 + hash01(2030 + i) * 2.2;
    ctx.beginPath();
    ctx.moveTo(W / 2, H / 2);
    ctx.lineTo(W / 2 + Math.cos(ang) * 1300, H / 2 + Math.sin(ang) * 800);
    ctx.stroke();
  }
  ctx.restore();

  if (ov.crop) {
    const face = ov.crop.face;
    const k = Math.min(2.1, Math.max(0.6, 540 / Math.max(40, face.width)));
    const cx = face.left + face.width / 2;
    ov.crop._anchorY = face.top + face.height * 0.4;
    drawActorCrop(ctx, ov.crop, W, H, k, cx, H / 2, ov.flipX, helpers);
  }

  ctx.fillStyle = '#020308';
  ctx.fillRect(0, 0, W, 7);
  ctx.fillRect(0, H - 7, W, 7);
  ctx.fillStyle = withAlpha(ov.accent, 0.9);
  ctx.fillRect(0, H - 10, W, 3);
  ctx.restore();
}

function drawReactionCorner(ctx, ov, helpers, baseScale) {
  const W = 340, H = 260;
  const isRight = ov.corner.endsWith('right');
  const isBottom = ov.corner.startsWith('bottom');
  const left = isRight ? 1920 - W - 36 : 36;
  const top = isBottom ? 1080 - H - 150 : 32;
  const slideX = (1 - ov.p) * (isRight ? 64 : -64);
  const sc = 0.88 + 0.12 * ov.p;
  const op = Math.min(1, ov.p * 1.4);
  const styleName = ov.style;
  const accent = ov.accent ?? (styleName === 'cinema' ? '#fde68a' : styleName === 'dark' ? '#f87171' : '#38bdf8');
  const borderW = styleName === 'cinema' ? 2 : styleName === 'dark' ? 3 : 5;
  const borderCol = styleName === 'cinema' ? '#09090b' : styleName === 'dark' ? '#020617' : '#0f172a';
  const radius = styleName === 'cinema' ? 10 : styleName === 'dark' ? 12 : 8;

  ctx.save();
  ctx.globalAlpha = op;
  const origX = isRight ? W : 0, origY = isBottom ? H : 0;
  ctx.translate(left + Math.round(slideX) + origX, top + origY);
  ctx.scale(sc, sc);
  ctx.translate(-origX, -origY);

  ctx.save();
  if (styleName === 'comic') {
    ctx.shadowColor = 'rgba(15,23,42,0.88)';
    ctx.shadowOffsetX = 8 * baseScale;
    ctx.shadowOffsetY = 10 * baseScale;
  } else {
    ctx.shadowColor = styleName === 'dark' ? 'rgba(2,6,23,0.78)' : 'rgba(0,0,0,0.68)';
    ctx.shadowOffsetY = 14 * baseScale;
    ctx.shadowBlur = 32 * baseScale;
  }
  roundRect(ctx, 0, 0, W, H, radius);
  ctx.fillStyle = '#09090b';
  ctx.fill();
  ctx.restore();

  roundRect(ctx, borderW / 2, borderW / 2, W - borderW, H - borderW, radius);
  ctx.save();
  ctx.clip();

  const grad = ctx.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, Math.max(W, H) * 0.65);
  if (styleName === 'cinema') {
    grad.addColorStop(0, '#27272a');
    grad.addColorStop(0.85, '#09090b');
    grad.addColorStop(1, '#09090b');
  } else if (styleName === 'dark') {
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.6, '#0f172a');
    grad.addColorStop(1, '#020617');
  } else {
    grad.addColorStop(0, '#e0f2fe');
    grad.addColorStop(0.52, '#7dd3fc');
    grad.addColorStop(1, '#0284c7');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (styleName === 'comic') {
    ctx.strokeStyle = 'rgba(255,255,255,0.32)';
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + hash01(3100 + i) * 0.08;
      ctx.lineWidth = 1 + hash01(3130 + i) * 2.5;
      ctx.beginPath();
      ctx.moveTo(W / 2, H / 2);
      ctx.lineTo(W / 2 + Math.cos(ang) * 320, H / 2 + Math.sin(ang) * 260);
      ctx.stroke();
    }
  }

  if (ov.crop) {
    const face = ov.crop.face;
    const k = Math.min(1.05, Math.max(0.45, (H * 2.05) / Math.max(200, ov.crop.height)));
    const cx = face.left + face.width / 2;
    ov.crop._anchorY = face.top + face.height * 0.56;
    drawActorCrop(ctx, ov.crop, W, H, k, cx, H * 0.46, ov.flipX, helpers);
  }

  ctx.save();
  ctx.globalAlpha = op * 0.72;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  const inset = styleName === 'comic' ? 4 : 5;
  roundRect(ctx, inset, inset, W - inset * 2, H - inset * 2, styleName === 'comic' ? 4 : 6);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = withAlpha(accent, 0.92);
  ctx.fillRect(0, H - 4, W, 4);

  if (ov.label) {
    ctx.font = `800 22px ${UI_FONT}`;
    const tw = Math.min(W - 44, ctx.measureText(ov.label).width);
    const pillW = tw + 20, pillH = 32;
    const pillX = isRight ? W - 10 - pillW : 10;
    const pillY = H - 10 - pillH;
    roundRect(ctx, pillX, pillY, pillW, pillH, 6);
    ctx.fillStyle = 'rgba(9,13,24,0.88)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(ov.label, pillX + 10, pillY + pillH / 2 + 1, tw);
  }
  ctx.restore();

  roundRect(ctx, borderW / 2, borderW / 2, W - borderW, H - borderW, radius);
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = borderW;
  ctx.stroke();
  ctx.restore();
}

function drawMangaPanel(ctx, ov, helpers, baseScale) {
  if (ov.fadeOut <= 0.001) return;
  const boxMap = {
    left: { left: 54, top: 86, w: 780, h: 760 },
    right: { left: 1086, top: 86, w: 780, h: 760 },
    center: { left: 440, top: 76, w: 1040, h: 780 },
    top: { left: 240, top: 48, w: 1440, h: 410 },
    bottom: { left: 240, top: 480, w: 1440, h: 410 },
  };
  const box = boxMap[ov.side] ?? boxMap.left;
  const inv = 1 - ov.p;
  let tx = 0, ty = 0, sc = 1;
  if (ov.enter === 'slam-left') tx = Math.round(-inv * 920);
  else if (ov.enter === 'slam-right') tx = Math.round(inv * 920);
  else if (ov.enter === 'slam-top') ty = Math.round(-inv * 560);
  else if (ov.enter === 'slam-bottom') ty = Math.round(inv * 560);
  else sc = 0.55 + 0.45 * ov.p;

  const slant = ov.slant ?? (ov.side === 'right' ? -6 : 6);
  const sTop = slant >= 0 ? 0 : Math.abs(slant), sBot = slant >= 0 ? slant : 0;
  const clipPoly = (x, y, w, h) => [
    [x + w * (sTop / 100), y],
    [x + w * ((100 - sBot) / 100), y],
    [x + w * ((100 - sTop) / 100), y + h],
    [x + w * (sBot / 100), y + h],
  ];

  ctx.save();
  ctx.globalAlpha = ov.fadeOut;
  ctx.translate(box.left + box.w / 2 + tx, box.top + box.h / 2 + ty);
  ctx.scale(sc, sc);
  ctx.translate(-box.w / 2, -box.h / 2);

  // Outer drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,0.9)';
  ctx.shadowOffsetX = 10 * baseScale;
  ctx.shadowOffsetY = 12 * baseScale;
  drawPolygonPts(ctx, clipPoly(0, 0, box.w, box.h));
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.restore();

  // Inner box inset by 12px padding
  const iw = box.w - 24, ih = box.h - 24;
  ctx.save();
  ctx.translate(12, 12);
  drawPolygonPts(ctx, clipPoly(0, 0, iw, ih));
  ctx.clip();

  drawBackdrop(ctx, { preset: ov.backdrop, local: ov.local }, iw, ih);

  const face = ov.crop.face;
  const k = Math.min(1.65, Math.max(0.65, (box.h * 1.35) / Math.max(200, ov.crop.height)));
  const cx = face.left + face.width / 2;
  ov.crop._anchorY = Math.max(face.top + face.height * 0.55, ov.crop.height * 0.28);
  drawActorCrop(ctx, ov.crop, iw, ih, k, cx, ih * 0.44, ov.flipX, helpers);

  if (ov.label) {
    ctx.save();
    ctx.font = `900 44px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#0f172a';
    ctx.shadowOffsetX = 4 * baseScale;
    ctx.shadowOffsetY = 4 * baseScale;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 10;
    ctx.strokeText(ov.label, iw / 2, ih - 20);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fde047';
    ctx.fillText(ov.label, iw / 2, ih - 20);
    ctx.restore();
  }

  const strikeP = ov.strike && ov.local >= 6 ? Math.min(1, (ov.local - 6) / 5) : 0;
  if (strikeP > 0) {
    ctx.lineCap = 'round';
    const x2a = 80 + (iw - 160) * strikeP;
    const x2b = iw - 80 - (iw - 160) * strikeP;
    const y2 = 80 + (ih - 160) * strikeP;
    for (const [col, w] of [['#0f172a', 34], ['#ef4444', 20]]) {
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(80, 80); ctx.lineTo(x2a, y2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(iw - 80, 80); ctx.lineTo(x2b, y2); ctx.stroke();
    }
  }

  ctx.restore();
  // White inner border stroke
  drawPolygonPts(ctx, clipPoly(12, 12, iw, ih));
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}

function drawActionMark(ctx, ov, helpers) {
  if (ov.opacity <= 0.001 || ov.pop <= 0.001) return;
  const sideRight = ov.side === 'right' ? true : ov.side === 'left' ? false : !ov.flipX;
  const dir = sideRight ? 1 : -1;
  const jx = steppedJitter(71, ov.frame, 3) * 3.5;
  const jy = steppedJitter(97, ov.frame, 3) * 3.5;
  const markX = (ov.preset === 'shock' ? ov.baseX : ov.baseX + dir * Math.max(95, ov.hRef * 0.16)) + jx;
  const markY = (ov.preset === 'shock' ? Math.max(60, ov.footY - ov.hRef * 1.02) : ov.preset === 'puff' ? ov.footY - ov.hRef * 0.86 : ov.footY - ov.hRef * 0.56) + jy;
  const driftX = ov.preset === 'dash' ? -dir * Math.min(24, ov.local * 1.1) : ov.preset === 'puff' ? dir * Math.min(18, ov.local * 0.8) : 0;
  const Path2DCtor = helpers.Path2DCtor;

  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.translate(markX + driftX, markY);
  ctx.scale(ov.pop, ov.pop);
  ctx.translate(-60, -60);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (ov.preset === 'turn') {
    if (!sideRight) { ctx.translate(120, 0); ctx.scale(-1, 1); }
    const p1 = makePath(Path2DCtor, 'M 32 22 C 56 42, 56 78, 32 98');
    const p2 = makePath(Path2DCtor, 'M 56 32 C 74 48, 74 72, 56 88');
    ctx.strokeStyle = '#18181b'; ctx.lineWidth = 11; ctx.stroke(p1);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5.5; ctx.stroke(p1);
    ctx.strokeStyle = '#18181b'; ctx.lineWidth = 9.5; ctx.stroke(p2);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4.5; ctx.stroke(p2);
  } else if (ov.preset === 'shock') {
    for (const [x1, y1, x2, y2, w1, w2] of [[60, 14, 60, 48, 12, 6], [26, 24, 42, 52, 11, 5.5], [94, 24, 78, 52, 11, 5.5]]) {
      ctx.strokeStyle = '#18181b'; ctx.lineWidth = w1; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = '#fde047'; ctx.lineWidth = w2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
  } else if (ov.preset === 'puff') {
    if (!sideRight) { ctx.translate(120, 0); ctx.scale(-1, 1); }
    const cloud = makePath(Path2DCtor, 'M 24 66 Q 42 54, 58 60 Q 72 48, 86 58 Q 98 66, 88 78 Q 74 86, 58 78 Q 40 82, 24 66 Z');
    ctx.fillStyle = '#ffffff'; ctx.fill(cloud);
    ctx.strokeStyle = '#18181b'; ctx.lineWidth = 5; ctx.stroke(cloud);
    ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.moveTo(10, 62); ctx.lineTo(22, 62); ctx.moveTo(8, 72); ctx.lineTo(20, 70); ctx.stroke();
  } else if (ov.preset === 'spark') {
    const s1 = makePath(Path2DCtor, 'M 58 18 L 65 45 L 92 52 L 65 59 L 58 86 L 51 59 L 24 52 L 51 45 Z');
    const s2 = makePath(Path2DCtor, 'M 22 18 L 25 28 L 35 31 L 25 34 L 22 44 L 19 34 L 9 31 L 19 28 Z');
    ctx.fillStyle = '#fde047'; ctx.fill(s1); ctx.strokeStyle = '#18181b'; ctx.lineWidth = 5; ctx.stroke(s1);
    ctx.fillStyle = '#ffffff'; ctx.fill(s2); ctx.lineWidth = 3.5; ctx.stroke(s2);
  } else if (ov.preset === 'dash') {
    if (!sideRight) { ctx.translate(120, 0); ctx.scale(-1, 1); }
    for (const [x1, y, x2, w1, w2] of [[18, 34, 92, 10, 5], [32, 58, 106, 11, 5.5], [12, 82, 78, 9.5, 4.5]]) {
      ctx.strokeStyle = '#18181b'; ctx.lineWidth = w1; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = w2; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPopText(ctx, ov, baseScale) {
  if (ov.opacity <= 0.001 || !ov.text) return;
  const colorMap = {
    gold: { fill: '#fde047', sub: '#ffffff' },
    crimson: { fill: '#f87171', sub: '#fef2f2' },
    cyan: { fill: '#38bdf8', sub: '#f0f9ff' },
    white: { fill: '#ffffff', sub: '#fde047' },
  };
  const pal = colorMap[ov.color] ?? colorMap.gold;
  const popPreset = ov.typography === 'v2' ? getTypographyPreset('popText') : null;
  const popFont = popPreset ? popPreset.fontFamily : UI_FONT;
  const popSize = popPreset ? popPreset.fontSize : 78;
  const popWeight = popPreset ? popPreset.fontWeight : 900;
  const subSize = popPreset?.subFontSize ?? 36;
  const subWeight = popPreset?.subFontWeight ?? 800;
  ctx.save();
  ctx.globalAlpha = ov.opacity;
  ctx.font = `${popWeight} ${popSize}px ${popFont}`;
  const mainW = ctx.measureText(ov.text).width;
  const subW = ov.subtext ? (() => { ctx.font = `${subWeight} ${subSize}px ${popFont}`; return ctx.measureText(ov.subtext).width; })() : 0;
  const boxW = Math.max(mainW, subW);
  const boxH = Math.round(popSize * (popPreset ? popPreset.lineHeight : 1.077)) + (ov.subtext ? Math.round(subSize * 1.25) : 0);

  let cx = 960, cy = 120 + boxH / 2, align = 'center';
  if (Number.isFinite(ov.x) && Number.isFinite(ov.y)) { cx = ov.x + boxW / 2; cy = ov.y + boxH / 2; align = 'left'; }
  else if (ov.at === 'top-left') { cx = 86 + boxW / 2; cy = 88 + boxH / 2; align = 'left'; }
  else if (ov.at === 'top-right') { cx = 1920 - 86 - boxW / 2; cy = 88 + boxH / 2; align = 'right'; }
  else if (ov.at === 'bottom-left') { cx = 86 + boxW / 2; cy = 1080 - 165 - boxH / 2; align = 'left'; }
  else if (ov.at === 'bottom-right') { cx = 1920 - 86 - boxW / 2; cy = 1080 - 165 - boxH / 2; align = 'right'; }

  const sc = 0.75 + ov.pop * 0.25;
  ctx.translate(cx, cy);
  ctx.rotate(ov.rotate * Math.PI / 180);
  ctx.scale(sc, sc);
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.textAlign = align;
  const tx = align === 'left' ? -boxW / 2 : align === 'right' ? boxW / 2 : 0;

  ctx.font = `${popWeight} ${popSize}px ${popFont}`;
  ctx.shadowColor = '#0f172a';
  ctx.shadowOffsetX = 6 * baseScale;
  ctx.shadowOffsetY = 7 * baseScale;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 14;
  ctx.strokeText(ov.text, tx, -boxH / 2);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = pal.fill;
  ctx.fillText(ov.text, tx, -boxH / 2);

  if (ov.subtext) {
    ctx.font = `${subWeight} ${subSize}px ${popFont}`;
    ctx.shadowColor = '#0f172a';
    ctx.shadowOffsetX = 4 * baseScale;
    ctx.shadowOffsetY = 4 * baseScale;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 8;
    ctx.strokeText(ov.subtext, tx, -boxH / 2 + 90);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = pal.sub;
    ctx.fillText(ov.subtext, tx, -boxH / 2 + 90);
  }
  ctx.restore();
}

function drawTitleCard(ctx, ov, baseScale) {
  if (ov.style === 'soft-title' || ov.style === 'soft-tag') {
    if (ov.out <= 0.001) return;
    const ACCENT = {
      crimson: ['#ffd9a8', '#ff6b57'],
      gold: ['#fff0b8', '#ffab3d'],
      cyan: ['#dcf7ff', '#5cc3ff'],
      purple: ['#f7e3ff', '#b983ff'],
    };
    const [light, deep] = ACCENT[ov.themeKey] ?? ACCENT.crimson;
    const INK = '#111014', FILL = '#f4efff';
    const big = ov.big, size = big ? 170 : 92, stroke = big ? 26 : 17, accentFrom = big ? 1 : Infinity;
    ctx.save();
    ctx.globalAlpha = ov.out;

    if (big && ov.fadeInBg > 0.001) {
      ctx.save();
      ctx.globalAlpha = ov.out * ov.fadeInBg;
      const bg = ctx.createLinearGradient(0, 1080, 0, 1080 * 0.44);
      bg.addColorStop(0, 'rgba(20,6,16,0.82)');
      bg.addColorStop(0.54, 'rgba(20,6,16,0.42)');
      bg.addColorStop(1, 'rgba(20,6,16,0)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1920, 1080);
      ctx.restore();
    }

    ctx.font = `400 ${size}px ${SOFT_FONT_FAMILY}`;
    const gap = big ? 40 : 24;
    const widths = ov.words.map(w => ctx.measureText(w.text).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * gap;
    const startX = ov.side === 'center' ? 960 - totalW / 2 : ov.side === 'right' ? 1920 - 90 - totalW : 90;
    const baseLineY = ov.y - (ov.subtitle ? (big ? 24 : 18) : 0);

    let cx = startX;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (let i = 0; i < ov.words.length; i++) {
      const w = ov.words[i];
      const ww = widths[i];
      const op = Math.min(1, w.pop * 1.6);
      if (op > 0.001) {
        const dy = (1 - w.pop) * size * 0.5;
        const rot = (1 - w.pop) * (i % 2 ? 6 : -6) * Math.PI / 180;
        const sc = 0.55 + 0.45 * w.pop;
        ctx.save();
        ctx.globalAlpha = ov.out * op;
        ctx.translate(cx + ww / 2, baseLineY + dy);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        ctx.shadowColor = INK;
        ctx.shadowOffsetY = (big ? 10 : 6) * baseScale;
        ctx.strokeStyle = INK;
        ctx.lineWidth = stroke;
        ctx.strokeText(w.text, 0, 0);
        ctx.shadowColor = 'transparent';
        if (i >= accentFrom) {
          const tg = ctx.createLinearGradient(0, -size * 0.45, 0, size * 0.45);
          tg.addColorStop(0.18, light);
          tg.addColorStop(0.82, deep);
          ctx.fillStyle = tg;
        } else {
          ctx.fillStyle = FILL;
        }
        ctx.fillText(w.text, 0, 0);
        ctx.restore();
      }
      cx += ww + gap;
    }

    if (ov.subtitle && ov.subOp > 0.001) {
      ctx.save();
      ctx.globalAlpha = ov.out * ov.subOp;
      ctx.font = `400 ${big ? 46 : 34}px ${SOFT_FONT_FAMILY}`;
      ctx.fillStyle = FILL;
      ctx.shadowColor = INK;
      ctx.shadowOffsetY = 3 * baseScale;
      ctx.textBaseline = 'top';
      ctx.textAlign = ov.side === 'center' ? 'center' : ov.side === 'right' ? 'right' : 'left';
      const sx = ov.side === 'center' ? 960 : ov.side === 'right' ? 1920 - 90 : 90;
      ctx.fillText(ov.subtitle, sx, baseLineY + size * 0.52 + (big ? -6 : 0) + ov.subY);
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  if (ov.style === 'cinema-title') {
    if (ov.opacity <= 0.001) return;
    const isLeft = ov.side !== 'center' && ov.side !== 'right';
    const isRight = ov.side === 'right';
    ctx.save();
    ctx.globalAlpha = ov.opacity;
    if (isLeft || isRight) {
      const mx = isLeft ? 0.22 * 1920 : 0.78 * 1920, my = 0.82 * 1080;
      const rx = 0.56 * 1920, ry = 0.52 * 1080;
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, 'rgba(4,6,12,0.84)');
      g.addColorStop(0.54, 'rgba(4,6,12,0.46)');
      g.addColorStop(1, 'rgba(4,6,12,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-2000, -2000, 4000, 4000);
      ctx.restore();
    } else {
      const g = ctx.createLinearGradient(0, 1080, 0, 1080 * 0.38);
      g.addColorStop(0, 'rgba(4,6,10,0.84)');
      g.addColorStop(0.51, 'rgba(4,6,10,0.52)');
      g.addColorStop(1, 'rgba(4,6,10,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 1920, 1080);
    }

    ctx.beginPath();
    ctx.rect(0, 0, 1920 * ov.easeReveal, 1080);
    ctx.clip();

    const subH = ov.subtitle ? 46 : 0;
    const lineH = (i) => {
      const isAcc = ov.lines.length > 1 && i === ov.lines.length - 1;
      const fs = isAcc ? (isLeft || isRight ? 114 : 120) : (isLeft || isRight ? 82 : 92);
      return fs * 1.08;
    };
    const totalH = ov.lines.reduce((s, _, i) => s + lineH(i), 0) + subH;
    let yCursor = 1080 - (isLeft || isRight ? 136 : 124) - totalH;
    const anchorX = isLeft ? 108 : isRight ? 1920 - 108 : 960;
    ctx.textAlign = isLeft ? 'left' : isRight ? 'right' : 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i < ov.lines.length; i++) {
      const isAcc = ov.lines.length > 1 && i === ov.lines.length - 1;
      const fs = isAcc ? (isLeft || isRight ? 114 : 120) : (isLeft || isRight ? 82 : 92);
      ctx.font = `700 ${fs}px ${CINEMA_SERIF_FONT}`;
      ctx.shadowColor = 'rgba(2,4,8,0.86)';
      ctx.shadowOffsetY = (isAcc ? 5 : 4) * baseScale;
      ctx.shadowBlur = (isAcc ? 22 : 18) * baseScale;
      ctx.fillStyle = isAcc ? '#f5b971' : '#f7f2e8';
      ctx.fillText(ov.lines[i], anchorX, yCursor);
      yCursor += fs * 1.08;
    }

    if (ov.subtitle && ov.subOp > 0.001) {
      ctx.globalAlpha = ov.opacity * ov.subOp;
      ctx.font = `600 21px ${UI_FONT}`;
      ctx.fillStyle = '#e8dfd0';
      ctx.fillText(ov.subtitle.toUpperCase(), isLeft ? anchorX + 72 : isRight ? anchorX - 72 : anchorX, yCursor + 18);
    }
    ctx.restore();
    return;
  }

  if (ov.style === 'cinema-tag') {
    if (ov.opacity <= 0.001) return;
    const isRight = ov.side === 'right';
    const tx = (isRight ? 1 : -1) * ov.easeSlide * 90;
    ctx.save();
    ctx.globalAlpha = ov.opacity;
    ctx.font = `700 44px ${CINEMA_SERIF_FONT}`;
    const txt = ov.title.toUpperCase();
    const tw = ctx.measureText(txt).width;
    const bw = tw + 52, bh = 44 * 1.1 + 24;
    const x = (isRight ? 1920 - 92 - bw : 92) + tx;
    const y = ov.y;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowOffsetY = 8 * baseScale;
    ctx.shadowBlur = 24 * baseScale;
    ctx.fillStyle = 'rgba(6,9,16,0.86)';
    ctx.fillRect(x, y, bw, bh);
    ctx.restore();
    ctx.fillStyle = '#e8dfd0';
    ctx.fillRect(isRight ? x + bw - 4 : x, y, 4, bh);
    ctx.fillStyle = '#f7f2e8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, x + 26, y + bh / 2);
    ctx.restore();
    return;
  }

  if (ov.style === 'faction-banner') {
    if (ov.opacity <= 0.001) return;
    const isRight = ov.side === 'right';
    const tx = (isRight ? 1 : -1) * (1 - ov.slide) * 480;
    const { theme } = ov;
    ctx.save();
    ctx.globalAlpha = ov.opacity;
    ctx.font = `900 40px ${UI_FONT}`;
    const titleU = ov.title.toUpperCase();
    const tw = ctx.measureText(titleU).width;
    const subW = ov.subtitle ? (() => { ctx.font = `700 19px ${UI_FONT}`; return ctx.measureText(ov.subtitle.toUpperCase()).width; })() : 0;
    const bw = Math.max(tw, subW) + 68;
    const bh = 28 + 45 + (ov.subtitle ? 26 : 0);
    const bx = (isRight ? 1920 - 68 - bw : 68) + tx;
    const by = ov.y;
    ctx.translate(bx, by);
    ctx.transform(1, 0, Math.tan(-12 * Math.PI / 180), 1, 0, 0);
    const g = ctx.createLinearGradient(0, 0, bw, bh * 0.25);
    g.addColorStop(0, 'rgba(6,8,16,0.92)');
    g.addColorStop(0.68, theme.dark);
    g.addColorStop(1, 'rgba(6,8,16,0.88)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, bw, bh);
    ctx.fillStyle = theme.primary;
    ctx.fillRect(isRight ? bw - 7 : 0, 0, 7, bh);
    ctx.transform(1, 0, Math.tan(12 * Math.PI / 180), 1, 0, 0);
    ctx.font = `900 40px ${UI_FONT}`;
    ctx.fillStyle = theme.textTop;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(titleU, 34, 14);
    if (ov.subtitle) {
      ctx.font = `700 19px ${UI_FONT}`;
      ctx.fillStyle = theme.secondary;
      ctx.fillText(ov.subtitle.toUpperCase(), 34, 62);
    }
    ctx.restore();
    return;
  }

  if (ov.style === 'chapter-flash') {
    if (ov.opacity <= 0.001) return;
    const sc = 0.82 + 0.18 * ov.pop + (ov.local < 6 ? (1 - ov.local / 6) * 0.32 : 0);
    const rgb = ov.local < 8 ? (1 - ov.local / 8) * 7 : 0;
    const txt = ov.title.toUpperCase();
    ctx.save();
    ctx.globalAlpha = ov.opacity;
    ctx.font = `900 84px ${UI_FONT}`;
    const tw = ctx.measureText(txt).width;
    const cx = ov.side === 'left' ? 84 + tw / 2 + 24 : ov.side === 'right' ? 1920 - 84 - tw / 2 - 24 : 960;
    const cy = (ov.y ?? (ov.side ? 220 : 200)) + 48;
    ctx.translate(cx, cy);
    ctx.rotate(-4 * Math.PI / 180);
    ctx.scale(sc, sc);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (rgb > 0.5) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = ov.opacity * 0.85;
      ctx.fillStyle = '#22d3ee'; ctx.fillText(txt, rgb, -2);
      ctx.fillStyle = ov.theme.primary; ctx.fillText(txt, -rgb, 2);
      ctx.restore();
    }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#09090b'; ctx.lineWidth = 6; ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = '#ffffff'; ctx.fillText(txt, 0, 0);
    ctx.restore();
    return;
  }

  // hero-title
  if (ov.fadeOut <= 0.001) return;
  const { theme } = ov;
  ctx.save();
  ctx.globalAlpha = ov.fadeOut;
  if (Number.isFinite(ov.y)) ctx.translate(0, ov.y - 540);

  if (ov.vignetteOp > 0.001) {
    ctx.save();
    ctx.globalAlpha = ov.vignetteOp;
    ctx.translate(960, 540);
    ctx.scale(1, (0.48 * 540) / (0.72 * 960));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.72 * 960);
    g.addColorStop(0, 'rgba(4,4,10,0.84)');
    g.addColorStop(0.58, 'rgba(4,4,10,0.48)');
    g.addColorStop(1, 'rgba(4,4,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-2000, -2000, 4000, 4000);
    ctx.restore();
  }

  if (ov.crest !== 'none' && ov.vignetteOp > 0.001) {
    ctx.save();
    ctx.globalAlpha = ov.vignetteOp * 0.42;
    ctx.globalCompositeOperation = 'screen';
    ctx.translate(960, 540);
    ctx.save();
    ctx.rotate((ov.local * 0.85) * Math.PI / 180);
    ctx.setLineDash([24, 14, 8, 14]);
    ctx.strokeStyle = theme.primary; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, 220, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha *= 0.7;
    ctx.strokeStyle = theme.secondary; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, 0, 198, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate((-ov.local * 1.35) * Math.PI / 180);
    ctx.setLineDash([52, 20]);
    ctx.strokeStyle = theme.primary; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, 162, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = theme.secondary; ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 148, Math.sin(a) * 148);
      ctx.lineTo(Math.cos(a) * 176, Math.sin(a) * 176);
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }

  if (ov.flareOp > 0.01) {
    ctx.save();
    ctx.globalAlpha = ov.fadeOut * ov.flareOp;
    ctx.globalCompositeOperation = 'screen';
    const fw = 1560 * (0.2 + 1.1 * ov.flareP);
    const g = ctx.createLinearGradient(960 - fw / 2, 0, 960 + fw / 2, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.25, theme.primary);
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(0.75, theme.primary);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(960 - fw / 2, 535, fw, 10);
    ctx.restore();
  }

  ctx.font = `900 116px ${UI_FONT}`;
  const gap = 26;
  const wordWidths = ov.words.map(w => ctx.measureText(w.text.toUpperCase()).width);
  const lineW = wordWidths.reduce((a, b) => a + b, 0) + Math.max(0, wordWidths.length - 1) * gap;
  let wx = 960 - lineW / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (let i = 0; i < ov.words.length; i++) {
    const w = ov.words[i];
    const ww = wordWidths[i];
    if (w.op > 0.001) {
      const wordUpper = w.text.toUpperCase();
      ctx.save();
      ctx.globalAlpha = ov.fadeOut * w.op;
      ctx.translate(wx + ww / 2, 540);
      ctx.scale(w.sc, w.sc);
      if (w.rgb > 0.5) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = '#22d3ee'; ctx.fillText(wordUpper, w.rgb, -2);
        ctx.fillStyle = theme.primary; ctx.fillText(wordUpper, -w.rgb, 2);
        ctx.restore();
      }
      ctx.shadowColor = '#09090b';
      ctx.shadowOffsetY = 7 * baseScale;
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = w.fiery ? 9 : 8;
      ctx.strokeText(wordUpper, 0, 0);
      ctx.shadowColor = 'transparent';
      if (w.fiery) {
        const fg = ctx.createLinearGradient(0, -58, 0, 58);
        fg.addColorStop(0, '#fef08a');
        fg.addColorStop(0.48, '#fb923c');
        fg.addColorStop(1, theme.primary);
        ctx.fillStyle = fg;
      } else {
        ctx.fillStyle = '#ffffff';
      }
      ctx.fillText(wordUpper, 0, 0);
      ctx.restore();
    }
    wx += ww + gap;
  }

  if (ov.barW > 1) {
    const bg = ctx.createLinearGradient(960 - ov.barW / 2, 0, 960 + ov.barW / 2, 0);
    bg.addColorStop(0, 'rgba(0,0,0,0)');
    bg.addColorStop(0.2, theme.primary);
    bg.addColorStop(0.5, theme.secondary);
    bg.addColorStop(0.8, theme.primary);
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(960 - ov.barW / 2, 622, ov.barW, 5);
  }
  if (ov.subtitle && ov.subOp > 0.001) {
    ctx.save();
    ctx.globalAlpha = ov.fadeOut * ov.subOp;
    ctx.font = `800 30px ${UI_FONT}`;
    ctx.fillStyle = theme.textBottom;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,0.95)';
    ctx.shadowOffsetY = 3 * baseScale;
    ctx.shadowBlur = 12 * baseScale;
    ctx.fillText(ov.subtitle.toUpperCase(), 960, 643 + ov.subY);
    ctx.restore();
  }
  ctx.restore();
}

function drawSignatureFx(ctx, ov, helpers, baseScale) {
  const { cfg, local, dur, intensity, x: cx, y: cy, text, pop } = ov;
  const Path2DCtor = helpers.Path2DCtor;

  if (cfg.kind === 'eye') {
    const fade = dur - local <= 5 ? Math.max(0, (dur - local) / 5) : Math.min(1, local / 3 + 0.35);
    if (fade <= 0.001) return;
    const rot = local * (cfg.blades ? 9.5 : 7.2) * intensity;
    const pulse = 1 + 0.045 * Math.sin(local * 0.45);
    const bandFlash = local < 4 ? 0.35 : 0;
    const bandTop = Math.max(40, Math.min(800, cy - 110));

    ctx.save();
    ctx.globalAlpha = fade;
    const g = ctx.createLinearGradient(0, 0, 1920, 0);
    g.addColorStop(0, 'rgba(9,9,11,0)');
    g.addColorStop(0.22, 'rgba(127,29,29,0.72)');
    g.addColorStop(0.5, 'rgba(220,38,38,0.48)');
    g.addColorStop(0.78, 'rgba(127,29,29,0.72)');
    g.addColorStop(1, 'rgba(9,9,11,0)');
    ctx.save();
    ctx.translate(0, bandTop + 110);
    ctx.scale(1, pop);
    ctx.fillStyle = g;
    ctx.fillRect(0, -110, 1920, 220);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, -110, 1920, 4);
    ctx.fillRect(0, 106, 1920, 4);
    ctx.restore();

    if (bandFlash > 0) {
      ctx.fillStyle = `rgba(239,68,68,${bandFlash})`;
      ctx.fillRect(0, 0, 1920, 1080);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pop * pulse, pop * pulse);
    ctx.save();
    ctx.shadowColor = cfg.glow;
    ctx.shadowBlur = 22 * baseScale;
    ctx.fillStyle = cfg.primary;
    ctx.beginPath(); ctx.arc(0, 0, 116, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = cfg.ink;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 104);
    rg.addColorStop(0, '#ef4444');
    rg.addColorStop(0.72, cfg.primary);
    rg.addColorStop(1, '#450a0a');
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(0, 0, 104, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    ctx.rotate(rot * Math.PI / 180);
    ctx.strokeStyle = cfg.ink;
    ctx.lineWidth = 4.5;
    ctx.globalAlpha = fade * 0.85;
    ctx.beginPath(); ctx.arc(0, 0, 66, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = fade;
    ctx.fillStyle = cfg.ink;
    for (const deg of [0, 120, 240]) {
      ctx.save();
      ctx.rotate(deg * Math.PI / 180);
      if (cfg.blades) {
        ctx.fill(makePath(Path2DCtor, 'M 0 -18 C 38 -30, 84 -10, 74 44 C 52 16, 22 10, 0 18 Z'));
      } else {
        ctx.translate(0, -66);
        ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill();
        ctx.fill(makePath(Path2DCtor, 'M 0 -12 C 16 -8, 18 10, 4 14 C 8 4, 6 -4, 0 -12 Z'));
      }
      ctx.restore();
    }
    ctx.restore();

    ctx.fillStyle = cfg.ink;
    ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = fade * 0.75;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(-34, -38, 10, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    if (text) {
      ctx.font = `900 52px ${UI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = 10;
      ctx.strokeText(text, 960, Math.min(920, cy + 145));
      ctx.fillStyle = '#fecaca';
      ctx.fillText(text, 960, Math.min(920, cy + 145));
    }
    ctx.restore();
    return;
  }

  // Genjutsu variants
  const env = Math.min(1, local / 6) * (dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1);
  if (env <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = env;

  if (cfg.mode === 'vortex') {
    const g = ctx.createRadialGradient(960, 0.48 * 1080, 0, 960, 0.48 * 1080, 1100);
    g.addColorStop(0, 'rgba(220,38,38,0.14)');
    g.addColorStop(0.55, 'rgba(88,28,135,0.44)');
    g.addColorStop(1, 'rgba(9,9,11,0.78)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1920, 1080);

    ctx.translate(960, 520);
    ctx.rotate((local * 6.5 * intensity) * Math.PI / 180);
    const rings = cfg.rings ?? 7;
    ctx.globalAlpha = env * 0.52;
    ctx.setLineDash([70, 38]);
    for (let i = 0; i < rings; i++) {
      const r = 130 + i * 115;
      ctx.save();
      ctx.rotate((i * 22) * Math.PI / 180);
      ctx.strokeStyle = i % 2 ? cfg.accent : '#c084fc';
      ctx.lineWidth = 5 - i * 0.4;
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.72, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  } else if (cfg.mode === 'shatter') {
    if (local < 3) {
      ctx.fillStyle = 'rgba(255,255,255,0.52)';
    } else {
      const g = ctx.createRadialGradient(960, 0.48 * 1080, 0, 960, 0.48 * 1080, 1100);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.25, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(127,29,29,0.52)');
      ctx.fillStyle = g;
    }
    ctx.fillRect(0, 0, 1920, 1080);
    const p = Math.min(1, local / 14);
    const shards = cfg.shards ?? 10;
    const rays = [];
    for (let i = 0; i < shards; i++) {
      const a = (i / shards) * Math.PI * 2;
      rays.push([960 + Math.cos(a) * (420 + p * 780), 520 + Math.sin(a) * (320 + p * 560)]);
    }
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.globalAlpha = env * 0.78;
    for (const [x2, y2] of rays) {
      ctx.beginPath(); ctx.moveTo(960, 520); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.globalAlpha = env;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#dc2626';
    for (let i = 0; i < rays.length; i++) {
      const r = rays[i], n = rays[(i + 1) % rays.length];
      drawPolygonPts(ctx, [
        [960, 520],
        [960 + (r[0] - 960) * 0.48, 520 + (r[1] - 520) * 0.48],
        [960 + (n[0] - 960) * 0.56, 520 + (n[1] - 520) * 0.56],
      ]);
      ctx.fillStyle = i % 2 ? 'rgba(239,68,68,0.16)' : 'rgba(248,250,252,0.12)';
      ctx.fill();
      ctx.stroke();
    }
  } else {
    const g = ctx.createRadialGradient(960, 0.45 * 1080, 0, 960, 0.45 * 1080, 1100);
    g.addColorStop(0, 'rgba(220,38,38,0.22)');
    g.addColorStop(0.78, 'rgba(69,10,10,0.68)');
    g.addColorStop(1, 'rgba(9,9,11,0.88)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1920, 1080);

    const crows = cfg.crows ?? 9;
    ctx.globalAlpha = env * 0.88;
    for (let i = 0; i < crows; i++) {
      const t = (local / Math.max(18, dur)) + hash01(i + 3) * 0.5;
      const ccx = 140 + ((hash01(i * 7 + 1) * 1640 + local * (i % 2 ? 12 : -10)) % 1920 + 1920) % 1920;
      const ccy = Math.round(920 - ((t * 780 + i * 75) % 860));
      const flap = Math.sin(local * 0.55 + i) * 14;
      const s = 0.7 + hash01(i * 11) * 0.8;
      ctx.save();
      ctx.translate(Math.round(ccx), ccy);
      ctx.scale(s, s);
      const crow = makePath(Path2DCtor, `M -44 ${flap.toFixed(1)} Q -18 -24 0 0 Q 18 -24 44 ${flap.toFixed(1)} Q 16 -6 0 12 Q -16 -6 -44 ${flap.toFixed(1)} Z`);
      ctx.fillStyle = '#09090b';
      ctx.fill(crow);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.5;
      ctx.stroke(crow);
      ctx.restore();
    }
  }
  ctx.restore();
}

export function drawExtendedOverlay(ctx, kind, ov, helpers, baseScale) {
  switch (kind) {
    case 'trailGhost': helpers.drawTrailGhost?.(ctx, ov, helpers, baseScale); break;
    case 'aura': drawAura(ctx, ov, helpers, baseScale); break;
    case 'lines': drawLines(ctx, ov); break;
    case 'particles': drawParticles(ctx, ov); break;
    case 'impact': drawImpact(ctx, ov); break;
    case 'lightning': drawLightning(ctx, ov); break;
    case 'sfxText': drawSfxText(ctx, ov, baseScale); break;
    case 'cutTransition': drawCutTransitionOverlay(ctx, ov, baseScale); break;
    case 'filmBurn': drawFilmBurn(ctx, ov); break;
    case 'halftone': drawHalftone(ctx, ov, helpers); break;
    case 'portalGlow': drawPortalGlow(ctx, ov); break;
    case 'swarm': drawSwarm(ctx, ov, helpers); break;
    case 'impactFrame': drawImpactFrame(ctx, ov, helpers, baseScale); break;
    case 'splitPanelTint': drawSplitPanelTint(ctx, ov); break;
    case 'splitPanelBorder': drawSplitPanelBorder(ctx, ov); break;
    case 'foreground': drawForeground(ctx, ov, helpers); break;
    case 'slashWave': drawSlashWave(ctx, ov, helpers, baseScale); break;
    case 'beatPulse': drawBeatPulse(ctx, ov, baseScale); break;
    case 'backdrop': drawBackdrop(ctx, ov); break;
    case 'eyeCut': drawEyeCut(ctx, ov, helpers, baseScale); break;
    case 'reactionCorner': drawReactionCorner(ctx, ov, helpers, baseScale); break;
    case 'mangaPanel': drawMangaPanel(ctx, ov, helpers, baseScale); break;
    case 'actionMark': drawActionMark(ctx, ov, helpers); break;
    case 'popText': drawPopText(ctx, ov, baseScale); break;
    case 'titleCard': drawTitleCard(ctx, ov, baseScale); break;
    case 'signatureFx': drawSignatureFx(ctx, ov, helpers, baseScale); break;
  }
}
