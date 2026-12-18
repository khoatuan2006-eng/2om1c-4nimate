import { steppedJitter } from '../composition/fx-presets.mjs';
import { drawPolygonPts, hash01, drawActorCrop, withAlpha, roundRect, makePath } from './drawing.mjs';
import { UI_FONT } from './fonts.mjs';
import { drawBackdrop } from './action.mjs';
import { getTypographyPreset } from '../typography/index.mjs';


export function drawEyeCut(ctx, ov, helpers, baseScale) {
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

export function drawReactionCorner(ctx, ov, helpers, baseScale) {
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

export function drawMangaPanel(ctx, ov, helpers, baseScale) {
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

export function drawActionMark(ctx, ov, helpers) {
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

export function drawPopText(ctx, ov, baseScale) {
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
