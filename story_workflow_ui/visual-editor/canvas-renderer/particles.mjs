import { clamp01, hash01 } from './drawing.mjs';
import { steppedJitter } from '../composition/fx-presets.mjs';
import { getTypographyPreset } from '../typography/index.mjs';
import { SFX_FONT_FAMILY } from './fonts.mjs';


export function drawParticles(ctx, ov) {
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

export function drawImpact(ctx, ov) {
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

export function drawLightning(ctx, ov) {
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

export function drawSfxText(ctx, ov, baseScale) {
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
