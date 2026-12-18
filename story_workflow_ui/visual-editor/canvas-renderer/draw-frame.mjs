// Pure Canvas2D FrameIR renderer (no Node/Remotion/DOM dependencies).
// Runs identically on @napi-rs/canvas in Node and HTML5 <canvas>/OffscreenCanvas in browsers.
import { sketchyRectPaths } from '../composition/fx-presets.mjs';
import { getTypographyPreset, panelTypographyRole, wrapVietnamese } from '../typography/index.mjs';
import { drawExtendedOverlay } from './fx-draw.mjs';

const UI_FONT = '"Segoe UI", Arial, sans-serif';

function hash01(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function roundRectPath(ctx, x, y, w, h, r) {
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

function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = String(text ?? '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function shoutBubblePolygonPath(w, h, seed = 7) {
  const pts = [];
  const xStep = 72, yStep = 44;
  const amp = i => 10 + Math.round(hash01(seed * 31 + i) * 9);
  let idx = 0;
  for (let x = 14; x < w - 14; x += xStep) {
    pts.push([x, -4]);
    pts.push([Math.min(w - 10, x + xStep * 0.5), -amp(idx++)]);
  }
  pts.push([w + 4, 10]);
  for (let y = 22; y < h - 16; y += yStep) {
    pts.push([w + amp(idx++), y]);
    pts.push([w + 2, Math.min(h - 8, y + yStep * 0.5)]);
  }
  pts.push([w - 8, h + 4]);
  for (let x = w - 24; x > 16; x -= xStep) {
    pts.push([x, h + amp(idx++)]);
    pts.push([Math.max(10, x - xStep * 0.5), h + 2]);
  }
  pts.push([-4, h - 10]);
  for (let y = h - 24; y > 16; y -= yStep) {
    pts.push([-amp(idx++), y]);
    pts.push([-2, Math.max(10, y - yStep * 0.5)]);
  }
  return pts;
}

function thoughtCloudPathStr(w, h) {
  const rx = Math.round(w), ry = Math.round(h);
  const topSteps = Math.max(4, Math.round(rx / 78));
  const sideSteps = Math.max(2, Math.round(ry / 56));
  let d = `M 18 ${Math.round(ry * 0.35)}`;
  const dx = rx / topSteps;
  for (let i = 0; i < topSteps; i++) {
    const x1 = i * dx + dx * 0.5, x2 = Math.min(rx - 12, (i + 1) * dx);
    d += ` Q ${x1.toFixed(1)} -16, ${x2.toFixed(1)} 8`;
  }
  const dy = ry / sideSteps;
  for (let i = 0; i < sideSteps; i++) {
    const y1 = i * dy + dy * 0.5, y2 = Math.min(ry - 8, (i + 1) * dy);
    d += ` Q ${(rx + 18).toFixed(1)} ${y1.toFixed(1)}, ${(rx - 6).toFixed(1)} ${y2.toFixed(1)}`;
  }
  for (let i = topSteps - 1; i >= 0; i--) {
    const x1 = i * dx + dx * 0.5, x2 = Math.max(12, i * dx);
    d += ` Q ${x1.toFixed(1)} ${(ry + 16).toFixed(1)}, ${x2.toFixed(1)} ${(ry - 8).toFixed(1)}`;
  }
  for (let i = sideSteps - 1; i >= 0; i--) {
    const y1 = i * dy + dy * 0.5, y2 = Math.max(12, i * dy);
    d += ` Q -18 ${y1.toFixed(1)}, 10 ${y2.toFixed(1)}`;
  }
  return d + ' Z';
}

function getCompositeSprite(layer, { getImage, createOffscreen, spriteCache }) {
  const w = Math.max(1, Math.round(layer.width));
  const h = Math.max(1, Math.round(layer.height));
  const key = `${w}x${h}|` + layer.parts.map(p => `${p.src}@${p.left},${p.top},${p.width},${p.height}`).join(';');
  if (spriteCache?.has(key)) return spriteCache.get(key);

  const canvas = createOffscreen(w, h);
  const cctx = canvas.getContext('2d');
  for (const part of layer.parts) {
    const img = getImage(part.src);
    if (!img) continue;
    cctx.drawImage(img, part.left ?? 0, part.top ?? 0, part.width, part.height);
  }
  if (spriteCache) spriteCache.set(key, canvas);
  return canvas;
}

function drawLayerItem(ctx, layer, helpers, baseScale) {
  const sprite = getCompositeSprite(layer, helpers);
  let source = sprite;
  if (layer.tint) {
    const tinted = helpers.createOffscreen(sprite.width, sprite.height);
    const tctx = tinted.getContext('2d');
    tctx.drawImage(sprite, 0, 0);
    tctx.globalCompositeOperation = 'source-atop';
    tctx.fillStyle = layer.tint;
    tctx.fillRect(0, 0, sprite.width, sprite.height);
    source = tinted;
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity ?? 1));
  if (layer.filter) {
    ctx.filter = layer.filter;
  }
  if (layer.dropShadow) {
    ctx.shadowColor = layer.dropShadow.color;
    ctx.shadowBlur = layer.dropShadow.blur * baseScale;
    ctx.shadowOffsetX = layer.dropShadow.dx * baseScale;
    ctx.shadowOffsetY = layer.dropShadow.dy * baseScale;
  }
  const [a, b, c, d, e, f] = layer.matrix;
  ctx.transform(a, b, c, d, e, f);
  if (layer.clipBottomPct > 0) {
    const keepH = layer.height * Math.max(0, 1 - layer.clipBottomPct / 100);
    ctx.beginPath();
    ctx.rect(0, 0, layer.width, keepH);
    ctx.clip();
  }
  ctx.drawImage(source, 0, 0, layer.width, layer.height);
  ctx.restore();
}

function drawTrailGhost(ctx, ghost, helpers, baseScale) {
  const sprite = getCompositeSprite(ghost, helpers);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, ghost.opacity ?? 1));
  ctx.filter = 'brightness(1.08) saturate(1.45)';
  ctx.shadowColor = ghost.tint;
  ctx.shadowBlur = 10 * baseScale;
  const [a, b, c, d, e, f] = ghost.matrix;
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(sprite, 0, 0, ghost.width, ghost.height);
  ctx.restore();
}

function drawContactShadow(ctx, fx) {
  if (fx.opacity <= 0.001) return;
  ctx.save();
  const rx = fx.w / 2, ry = fx.h / 2;
  const cx = fx.left + rx, cy = fx.top + ry;
  ctx.translate(cx, cy);
  ctx.scale(1, ry / Math.max(1, rx));
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  grad.addColorStop(0, `rgba(4,6,12,${fx.opacity.toFixed(3)})`);
  grad.addColorStop(0.5, `rgba(4,6,12,${(fx.opacity * 0.62).toFixed(3)})`);
  grad.addColorStop(1, 'rgba(4,6,12,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRadialEllipseFill(ctx, cx, cy, rx, ry, stops) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / Math.max(1, rx));
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  for (const [offset, color] of stops) grad.addColorStop(offset, color);
  ctx.fillStyle = grad;
  // Fill transformed space covering whole 1920x1080
  const maxR = Math.max(rx, 2400);
  ctx.fillRect(-maxR, -maxR, maxR * 2, maxR * 2);
  ctx.restore();
}

function drawMood(ctx, fx) {
  if (!fx.memoryStyle) {
    ctx.save();
    ctx.globalAlpha = fx.opacity;
    ctx.fillStyle = fx.tint;
    ctx.fillRect(0, 0, 1920, 1080);
    drawRadialEllipseFill(ctx, 960, 540, 1358, 764, [
      [0, 'rgba(0,0,0,0)'],
      [0.48, 'rgba(0,0,0,0)'],
      [1, fx.vignette],
    ]);
    ctx.restore();
    return;
  }

  // Warm / Cold CapCut-style flashback mood grading
  ctx.save();
  ctx.globalAlpha = fx.gradeOp;
  ctx.fillStyle = fx.tint;
  ctx.fillRect(0, 0, 1920, 1080);
  drawRadialEllipseFill(ctx, 960, 518, fx.isWarm ? 1300 : 1220, fx.isWarm ? 710 : 670, [
    [0, 'rgba(0,0,0,0)'],
    [fx.isWarm ? 0.42 : 0.34, 'rgba(0,0,0,0)'],
    [fx.isWarm ? 0.66 : 0.58, fx.haloColor],
    [1, fx.vignette],
  ]);
  drawRadialEllipseFill(ctx, 154, 108, 845, 845, [
    [0, fx.edgeLeak],
    [0.44, 'rgba(0,0,0,0)'],
  ]);
  if (fx.isWarm) {
    drawRadialEllipseFill(ctx, 1766, 950, 883, 883, [
      [0, fx.edgeLeak],
      [0.46, 'rgba(0,0,0,0)'],
    ]);
  }
  const topBot = ctx.createLinearGradient(0, 0, 0, 1080);
  topBot.addColorStop(0, fx.frameTint);
  topBot.addColorStop(fx.isWarm ? 0.18 : 0.22, 'rgba(0,0,0,0)');
  topBot.addColorStop(fx.isWarm ? 0.82 : 0.78, 'rgba(0,0,0,0)');
  topBot.addColorStop(1, fx.frameTint);
  ctx.fillStyle = topBot;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.restore();

  // Scratches, dust specks, orbs, soft inner frame
  ctx.save();
  for (const s of fx.scratches) {
    ctx.globalAlpha = fx.baseOp * s.op;
    ctx.strokeStyle = fx.scratchColor;
    ctx.lineWidth = s.w;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y1);
    ctx.lineTo(s.x, s.y2);
    ctx.stroke();
  }
  for (const d of fx.dustSpecks) {
    ctx.globalAlpha = fx.baseOp * d.op;
    ctx.fillStyle = d.isDark ? fx.grainDark : fx.grainLight;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const o of fx.orbs) {
    ctx.globalAlpha = fx.baseOp * o.op;
    ctx.fillStyle = fx.haloColor;
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = fx.baseOp;
  ctx.strokeStyle = fx.isWarm ? 'rgba(255,244,214,0.24)' : 'rgba(148,163,184,0.18)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, 24, 24, 1872, 1032, 22);
  ctx.stroke();
  ctx.restore();
}

function drawLighting(ctx, fx) {
  if (fx.opacity <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = fx.opacity;
  if (fx.preset === 'spotlight') {
    drawRadialEllipseFill(ctx, fx.x, fx.y, fx.radius, Math.round(fx.radius * 1.2), [
      [0, 'rgba(255,250,235,0.04)'],
      [0.55, 'rgba(15,23,42,0.22)'],
      [0.94, `rgba(2,6,23,${fx.darkness})`],
      [1, `rgba(2,6,23,${fx.darkness})`],
    ]);
    ctx.globalCompositeOperation = 'screen';
    const cone = ctx.createLinearGradient(0, 0, 0, 1080);
    cone.addColorStop(0, fx.color);
    cone.addColorStop(0.75, 'rgba(254,243,199,0.08)');
    cone.addColorStop(1, 'rgba(254,243,199,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(fx.x - 130, 0);
    ctx.lineTo(fx.x + 130, 0);
    ctx.lineTo(fx.x + fx.radius * 0.76, 1080);
    ctx.lineTo(fx.x - fx.radius * 0.76, 1080);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }
  if (fx.preset === 'point') {
    drawRadialEllipseFill(ctx, fx.x, fx.y, fx.radius * 1.5, fx.radius * 1.5, [
      [0.15, 'rgba(0,0,0,0)'],
      [0.85, `rgba(2,6,23,${fx.darkness})`],
      [1, `rgba(2,6,23,${fx.darkness})`],
    ]);
    ctx.globalCompositeOperation = 'screen';
    drawRadialEllipseFill(ctx, fx.x, fx.y, fx.radius, fx.radius, [
      [0, fx.color],
      [0.72, 'rgba(0,0,0,0)'],
    ]);
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = fx.wash;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  if (fx.preset === 'sunset') {
    drawRadialEllipseFill(ctx, 345, 130, 1300, 750, [[0, fx.topGlow], [0.68, 'rgba(0,0,0,0)']]);
  } else if (fx.preset === 'night') {
    drawRadialEllipseFill(ctx, 960, 86, 1200, 700, [[0, fx.topGlow], [0.64, 'rgba(0,0,0,0)']]);
  } else {
    drawRadialEllipseFill(ctx, 960, 540, 1100, 620, [[0.35, 'rgba(0,0,0,0)'], [1, fx.topGlow]]);
  }
  ctx.restore();

  drawRadialEllipseFill(ctx, 960, 540, 1100, 620, [[0.52, 'rgba(0,0,0,0)'], [1, fx.vignette]]);
  ctx.restore();
}

function drawLetterbox(ctx, fx) {
  const h = Math.max(0, (fx.pct / 100) * 1080);
  if (h <= 0.5) return;
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 1920, h);
  ctx.fillRect(0, 1080 - h, 1920, h);
  ctx.restore();
}

function drawFlash(ctx, fx) {
  if (fx.opacity <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = fx.opacity;
  ctx.fillStyle = fx.color;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.restore();
}

function drawEmote(ctx, fx, { Path2DCtor }, baseScale) {
  if (fx.opacity <= 0.001 || fx.scale <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = fx.opacity;
  // transformOrigin: '50% 80%' on 76x76 box at (left, top)
  const ox = fx.left + 38, oy = fx.top + 76 * 0.8;
  ctx.translate(ox, oy);
  ctx.rotate((fx.rotateDeg * Math.PI) / 180);
  ctx.scale(fx.scale, fx.scale);
  ctx.translate(-38, -76 * 0.8);

  ctx.shadowColor = 'rgba(15,23,42,0.85)';
  ctx.shadowOffsetX = 2 * baseScale;
  ctx.shadowOffsetY = 3 * baseScale;
  ctx.shadowBlur = 0;

  if (fx.preset === 'shock') {
    const p = new Path2DCtor('M 32 10 L 44 10 L 41 44 L 35 44 Z');
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.fill(p);
    ctx.stroke(p);
    ctx.beginPath();
    ctx.arc(38, 57, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#ef4444';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(16, 18); ctx.lineTo(23, 23);
    ctx.moveTo(60, 18); ctx.lineTo(53, 23);
    ctx.stroke();
  } else if (fx.preset === 'question') {
    const q = new Path2DCtor('M 25 24 C 25 11, 51 11, 51 24 C 51 33, 38 34, 38 44');
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 11;
    ctx.stroke(q);
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 5.5;
    ctx.stroke(q);
    ctx.beginPath();
    ctx.arc(38, 58, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 3.8;
    ctx.fill();
    ctx.stroke();
  } else if (fx.preset === 'anger') {
    const a = new Path2DCtor('M 20 30 Q 32 30 32 18 M 56 30 Q 44 30 44 18 M 20 46 Q 32 46 32 58 M 56 46 Q 44 46 44 58');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 9.5;
    ctx.stroke(a);
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 4.8;
    ctx.stroke(a);
  } else if (fx.preset === 'sweat') {
    ctx.translate(0, Math.min(12, fx.local * 0.35));
    const sw = new Path2DCtor('M 38 10 C 38 10, 56 34, 56 47 C 56 58, 48 65, 38 65 C 28 65, 20 58, 20 47 C 20 34, 38 10, 38 10 Z');
    ctx.fillStyle = '#7dd3fc';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4.2;
    ctx.lineJoin = 'round';
    ctx.fill(sw);
    ctx.stroke(sw);
    ctx.shadowColor = 'transparent';
    ctx.save();
    ctx.translate(32, 46);
    ctx.rotate((-14 * Math.PI) / 180);
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.5, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fill();
    ctx.restore();
  } else if (fx.preset === 'spark') {
    const s1 = new Path2DCtor('M 38 8 L 44 30 L 66 36 L 44 42 L 38 64 L 32 42 L 10 36 L 32 30 Z');
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.fill(s1);
    ctx.stroke(s1);
    ctx.shadowColor = 'transparent';
    const s2 = new Path2DCtor('M 59 10 L 61 17 L 68 19 L 61 21 L 59 28 L 57 21 L 50 19 L 57 17 Z');
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.fill(s2);
    ctx.stroke(s2);
  } else if (fx.preset === 'silence') {
    roundRectPath(ctx, 8, 20, 60, 34, 16);
    ctx.fillStyle = '#fffdf5';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.fill();
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    for (let di = 0; di < 3; di++) {
      ctx.globalAlpha = fx.opacity * ((Math.floor(fx.local / 6) % 3) >= di ? 1 : 0.25);
      ctx.fillStyle = '#18181b';
      ctx.beginPath();
      ctx.arc(24 + di * 14, 37, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPanel(ctx, panel, { Path2DCtor }, baseScale) {
  if (panel.kind === 'screenText') {
    ctx.save();
    const fontSize = 42, lineHeight = fontSize * 1.45, pad = 36;
    ctx.font = `500 ${fontSize}px ${UI_FONT}`;
    const lines = wrapTextLines(ctx, panel.text, panel.width - pad * 2);
    const boxH = pad * 2 + lines.length * lineHeight;
    roundRectPath(ctx, panel.left, panel.top, panel.width, boxH, 20);
    ctx.fillStyle = 'rgba(5,25,38,0.92)';
    ctx.fill();
    ctx.strokeStyle = '#86deec';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#e5fbff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach((line, li) => {
      ctx.fillText(line, panel.left + panel.width / 2, panel.top + pad + li * lineHeight);
    });
    ctx.restore();
    return;
  }

  if (panel.fadeOut <= 0.001) return;
  const style = panel.style;
  const boxW = panel.width;
  if (style === 'comic' || style === 'speech') {
    const variant = panel.variant ?? 'normal';
    const isShout = style === 'speech' && variant === 'shout';
    const isThought = style === 'speech' && variant === 'thought';
    const isWhisper = style === 'speech' && variant === 'whisper';
    const isV2 = panel.typography === 'v2';
    const preset = isV2 ? getTypographyPreset(panelTypographyRole(style, variant)) : null;
    const padX = preset ? preset.padX : (isThought ? 36 : isShout ? 32 : style === 'speech' ? 28 : 36);
    const padY = preset ? preset.padY : (isThought ? 24 : isShout ? 22 : style === 'speech' ? 20 : 28);
    const fontFamily = preset ? preset.fontFamily : UI_FONT;
    const fontSize = preset ? preset.fontSize : (style === 'speech' ? (isShout ? 38 : 36) : 38);
    const lineHeight = preset ? preset.lineHeightPx : fontSize * 1.34;
    const fontWeight = preset ? preset.fontWeight : (isShout ? 800 : isWhisper ? 600 : style === 'speech' ? 700 : 500);
    const fontStyle = (preset ? preset.italic : isWhisper) ? 'italic ' : '';

    ctx.save();
    ctx.font = `${fontStyle}${fontWeight} ${fontSize}px ${fontFamily}`;
    const maxInnerW = Math.max(80, boxW - padX * 2);
    const lines = isV2
      ? wrapVietnamese(panel.text, maxInnerW, { ...preset, ctx })
      : wrapTextLines(ctx, panel.text, maxInnerW);
    const titleExtra = panel.title && style !== 'speech' ? 66 : 0;
    const measuredH = padY * 2 + titleExtra + Math.max(1, lines.length) * lineHeight;
    const hPadEst = isThought ? 72 : isShout ? 64 : 52;
    const titleH = panel.title && style !== 'speech' ? 52 : 0;
    const estH = isV2
      ? Math.max(96, measuredH)
      : Math.max(96, measuredH, titleH + (isThought ? 48 : 44) + Math.max(1, Math.ceil((panel.text?.length ?? 12) / Math.max(16, (boxW - hPadEst) / 18.5))) * 48);

    const scale = 0.92 + 0.08 * panel.pop;
    ctx.globalAlpha = panel.fadeOut;
    ctx.translate(panel.left + boxW / 2, panel.top + estH * 0.6);
    ctx.scale(scale, scale);
    ctx.translate(-boxW / 2, -estH * 0.6);

    const bubbleFill = isShout ? '#fffbeb' : isThought ? '#f8fafc' : isWhisper ? 'rgba(241,245,249,0.95)' : 'rgba(255,253,245,0.97)';
    const shadowColor = isShout
      ? (panel.speakerColor ?? 'rgba(220,38,38,0.82)')
      : isThought
        ? 'rgba(23,36,43,0.72)'
        : isWhisper
          ? 'rgba(71,85,105,0.45)'
          : style === 'speech'
            ? (panel.speakerColor ?? 'rgba(23,36,43,0.88)')
            : 'rgba(23,36,43,0.90)';
    const shadowX = isWhisper ? 4 : style === 'speech' ? 7 : 10;
    const shadowY = isWhisper ? 5 : style === 'speech' ? 8 : 12;

    // Background + drop shadow
    ctx.save();
    ctx.shadowColor = shadowColor;
    ctx.shadowOffsetX = shadowX * baseScale;
    ctx.shadowOffsetY = shadowY * baseScale;
    ctx.shadowBlur = 0;

    if (isShout) {
      const pts = shoutBubblePolygonPath(boxW, estH, panel.seed ?? 11);
      ctx.beginPath();
      pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = bubbleFill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 5.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else if (isThought) {
      const p = new Path2DCtor(thoughtCloudPathStr(boxW, estH));
      ctx.fillStyle = bubbleFill;
      ctx.fill(p);
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#17242b';
      ctx.lineWidth = 4.8;
      ctx.lineJoin = 'round';
      ctx.stroke(p);
    } else if (isWhisper) {
      roundRectPath(ctx, 0, 0, boxW, estH, 18);
      ctx.fillStyle = bubbleFill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      roundRectPath(ctx, 2, 2, Math.max(10, boxW - 4), Math.max(10, estH - 4), 16);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([10, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      roundRectPath(ctx, 0, 0, boxW, estH, style === 'speech' ? 14 : 6);
      ctx.fillStyle = bubbleFill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      const [p1, p2] = sketchyRectPaths(boxW, estH, 5, panel.seed ?? 11);
      ctx.strokeStyle = '#17242b';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5.5;
      ctx.stroke(new Path2DCtor(p1));
      ctx.globalAlpha = panel.fadeOut * 0.78;
      ctx.lineWidth = 2.5;
      ctx.stroke(new Path2DCtor(p2));
      ctx.globalAlpha = panel.fadeOut;
    }
    ctx.restore();

    // Speaker tail
    if (style === 'speech' && !panel.noTail) {
      let edge = 'bottom';
      let tailAnchor = panel.side === 'left' ? boxW - 56 : 56;
      let dx = panel.side === 'left' ? 28 : -28;
      let dy = 32;
      if (typeof panel.left === 'number' && typeof panel.top === 'number' && typeof panel.tailTipX === 'number' && typeof panel.tailTipY === 'number') {
        if (panel.tailTipX > panel.left + boxW + 18) {
          edge = 'right';
          dx = Math.min(46, Math.max(22, panel.tailTipX - (panel.left + boxW)));
          dy = Math.min(30, Math.max(-18, (panel.tailTipY - (panel.top + estH * 0.66)) * 0.45));
        } else if (panel.tailTipX < panel.left - 18) {
          edge = 'left';
          dx = -Math.min(46, Math.max(22, panel.left - panel.tailTipX));
          dy = Math.min(30, Math.max(-18, (panel.tailTipY - (panel.top + estH * 0.66)) * 0.45));
        } else {
          edge = 'bottom';
          tailAnchor = Math.max(46, Math.min(boxW - 46, panel.tailTipX - panel.left));
          dx = Math.max(-40, Math.min(40, (panel.tailTipX - (panel.left + tailAnchor)) * 0.6));
          dy = Math.min(38, Math.max(20, panel.tailTipY - (panel.top + estH)));
        }
      }
      const tailFill = variant === 'shout' ? '#fffbeb' : isWhisper ? '#f1f5f9' : '#fffdf7';
      ctx.save();
      if (isThought || isWhisper) {
        const sx = edge === 'right' ? boxW + 6 : edge === 'left' ? -6 : tailAnchor;
        const sy = edge === 'bottom' ? estH + 4 : estH * 0.68;
        [0.25, 0.58, 0.88].forEach((t, i) => {
          const r = i === 0 ? 10 : i === 1 ? 7 : 4.5;
          ctx.beginPath();
          ctx.arc(sx + dx * t, sy + dy * t, r, 0, Math.PI * 2);
          ctx.fillStyle = tailFill;
          ctx.fill();
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = isWhisper ? 2.5 : 3.5;
          if (isWhisper) ctx.setLineDash([4, 3]);
          ctx.stroke();
        });
      } else if (edge === 'right') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        ctx.beginPath();
        ctx.moveTo(boxW - 4, y0);
        ctx.lineTo(boxW - 4 + dx, (y0 + y1) / 2 + dy);
        ctx.lineTo(boxW - 4, y1);
        ctx.closePath();
        ctx.fillStyle = tailFill;
        ctx.fill();
        ctx.strokeStyle = '#17242b';
        ctx.lineWidth = 4.5;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(boxW - 4, y0 + 2);
        ctx.lineTo(boxW - 4, y1 - 2);
        ctx.strokeStyle = tailFill;
        ctx.lineWidth = 6;
        ctx.stroke();
      } else if (edge === 'left') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        ctx.beginPath();
        ctx.moveTo(4, y0);
        ctx.lineTo(4 + dx, (y0 + y1) / 2 + dy);
        ctx.lineTo(4, y1);
        ctx.closePath();
        ctx.fillStyle = tailFill;
        ctx.fill();
        ctx.strokeStyle = '#17242b';
        ctx.lineWidth = 4.5;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(4, y0 + 2);
        ctx.lineTo(4, y1 - 2);
        ctx.strokeStyle = tailFill;
        ctx.lineWidth = 6;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(tailAnchor - 12, estH - 3);
        ctx.lineTo(tailAnchor + dx, estH + dy);
        ctx.lineTo(tailAnchor + 14, estH - 3);
        ctx.closePath();
        ctx.fillStyle = tailFill;
        ctx.fill();
        ctx.strokeStyle = '#17242b';
        ctx.lineWidth = 4.5;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tailAnchor - 10, estH - 3);
        ctx.lineTo(tailAnchor + 12, estH - 3);
        ctx.strokeStyle = tailFill;
        ctx.lineWidth = 7;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Speaker pill badge or comic panel title
    let textTop = padY;
    if (style === 'speech' && panel.title) {
      ctx.save();
      ctx.font = `800 20px ${UI_FONT}`;
      const tw = ctx.measureText(panel.title).width;
      const pw = tw + 24, ph = 30;
      roundRectPath(ctx, 20, -18, pw, ph, 8);
      ctx.fillStyle = panel.speakerColor ?? '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(panel.title, 32, -3);
      ctx.restore();
    } else if (panel.title && style !== 'speech') {
      ctx.save();
      ctx.font = `900 40px ${UI_FONT}`;
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(panel.title, padX, padY);
      ctx.beginPath();
      ctx.moveTo(padX, padY + 52);
      ctx.lineTo(boxW - padX, padY + 52);
      ctx.strokeStyle = '#17242b';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
      textTop += 66;
    }

    // Body text (with optional word highlight)
    ctx.font = `${fontStyle}${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const baseTextColor = isWhisper ? '#334155' : '#17242b';
    if (panel.activeWordIdx < 0) {
      ctx.fillStyle = baseTextColor;
      lines.forEach((line, li) => {
        ctx.fillText(line, padX, textTop + li * lineHeight);
      });
    } else {
      let wordCursor = 0;
      lines.forEach((line, li) => {
        let xCursor = padX;
        const y = textTop + li * lineHeight;
        const words = line.split(' ');
        words.forEach((w, wi) => {
          const piece = wi > 0 ? ' ' + w : w;
          const idx = w ? wordCursor++ : wordCursor;
          ctx.fillStyle = idx <= panel.activeWordIdx
            ? (isWhisper ? '#1e293b' : '#0f172a')
            : (isWhisper ? '#64748b' : '#475569');
          ctx.fillText(piece, xCursor, y);
          xCursor += ctx.measureText(piece).width;
        });
      });
    }
    ctx.restore();
    return;
  }

  // Holographic HUD 'system' panel
  ctx.save();
  const isV2Sys = panel.typography === 'v2';
  const sysPreset = isV2Sys ? getTypographyPreset('system') : null;
  const sysFontFamily = sysPreset ? sysPreset.fontFamily : UI_FONT;
  const fontSize = sysPreset ? sysPreset.fontSize : 38;
  const lineHeight = sysPreset ? sysPreset.lineHeightPx : fontSize * 1.45;
  const padX = sysPreset ? sysPreset.padX : 34;
  const padY = sysPreset ? sysPreset.padY : 28;
  const fontWeight = sysPreset ? sysPreset.fontWeight : 500;
  ctx.font = `${fontWeight} ${fontSize}px ${sysFontFamily}`;
  const sysInnerW = Math.max(80, boxW - padX * 2);
  const lines = isV2Sys
    ? wrapVietnamese(panel.text, sysInnerW, { ...sysPreset, ctx })
    : wrapTextLines(ctx, panel.text, sysInnerW);
  const titleH = panel.title ? 66 : 0;
  const boxH = padY * 2 + titleH + Math.max(1, lines.length) * lineHeight;
  const scale = 0.92 + 0.08 * panel.pop;
  ctx.globalAlpha = panel.fadeOut;
  ctx.translate(panel.left + boxW / 2, panel.top + boxH / 2);
  ctx.scale(scale, scale);
  ctx.translate(-boxW / 2, -boxH / 2);

  roundRectPath(ctx, 0, 0, boxW, boxH, 14);
  ctx.fillStyle = 'rgba(4,20,36,0.93)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(103,232,249,0.58)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Corner brackets
  ctx.strokeStyle = '#67e8f9';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 20); ctx.lineTo(0, 0); ctx.lineTo(20, 0);
  ctx.moveTo(boxW - 20, 0); ctx.lineTo(boxW, 0); ctx.lineTo(boxW, 20);
  ctx.moveTo(0, boxH - 20); ctx.lineTo(0, boxH); ctx.lineTo(20, boxH);
  ctx.moveTo(boxW - 20, boxH); ctx.lineTo(boxW, boxH); ctx.lineTo(boxW, boxH - 20);
  ctx.stroke();

  let textTop = padY;
  if (panel.title) {
    ctx.font = `800 40px ${UI_FONT}`;
    ctx.fillStyle = '#8ff5ff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(panel.title, padX, padY);
    textTop += titleH;
  }
  ctx.font = `${fontWeight} ${fontSize}px ${sysFontFamily}`;
  ctx.fillStyle = '#e5fbff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  lines.forEach((line, li) => {
    ctx.fillText(line, padX, textTop + li * lineHeight);
  });
  ctx.restore();
}

function drawSubtitle(ctx, sub, baseScale) {
  ctx.save();
  const isV2 = sub.typography === 'v2';
  const preset = isV2 ? getTypographyPreset('subtitle') : null;
  const fontFamily = preset ? preset.fontFamily : UI_FONT;
  const fontWeight = preset ? preset.fontWeight : 700;
  const fontSize = preset ? preset.fontSize : 42;
  const lineHeight = preset ? preset.lineHeightPx : fontSize * 1.28;
  const padX = preset ? preset.padX : 18;
  const padY = preset ? preset.padY : 10;
  const maxBoxW = 1920 - 200; // left: 100, right: 100
  const maxTextW = maxBoxW - padX * 2;
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const lines = isV2
    ? wrapVietnamese(sub.text, maxTextW, { ...preset, ctx })
    : wrapTextLines(ctx, sub.text, maxTextW);
  const boxH = padY * 2 + lines.length * lineHeight;
  const boxLeft = 100;
  const boxTop = 1080 - 42 - boxH;
  const isComic = sub.captionStyle === 'comic';

  ctx.save();
  if (isComic) {
    ctx.shadowColor = 'rgba(15,23,42,0.85)';
    ctx.shadowOffsetX = 4 * baseScale;
    ctx.shadowOffsetY = 5 * baseScale;
    ctx.shadowBlur = 0;
  }
  roundRectPath(ctx, boxLeft, boxTop, maxBoxW, boxH, isComic ? 14 : 10);
  ctx.fillStyle = isComic ? 'rgba(15,23,42,0.86)' : 'rgba(0,0,0,0.56)';
  ctx.fill();
  if (isComic) {
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();

  ctx.textBaseline = 'top';
  ctx.shadowColor = '#000000';
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2 * baseScale;
  ctx.shadowBlur = 5 * baseScale;

  if (sub.captionStyle === 'classic' || sub.activeWord < 0) {
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    lines.forEach((line, li) => {
      ctx.fillText(line, 960, boxTop + padY + li * lineHeight);
    });
  } else {
    let wordCursor = 0;
    ctx.textAlign = 'left';
    lines.forEach((line, li) => {
      const words = line.split(' ');
      const lineW = ctx.measureText(line).width;
      let xCursor = 960 - lineW / 2;
      const y = boxTop + padY + li * lineHeight;
      words.forEach((w, wi) => {
        const piece = wi > 0 ? ' ' + w : w;
        const idx = w ? wordCursor++ : wordCursor;
        if (idx === sub.activeWord) {
          ctx.font = `900 ${fontSize}px ${UI_FONT}`;
          ctx.fillStyle = sub.highlightColor;
        } else {
          ctx.font = `700 ${fontSize}px ${UI_FONT}`;
          ctx.fillStyle = idx < sub.activeWord ? '#ffffff' : '#cbd5e1';
        }
        ctx.fillText(piece, xCursor, y);
        xCursor += ctx.measureText(piece).width;
      });
    });
  }
  ctx.restore();
}

function drawTransition(ctx, t) {
  if (!t || t.opacity <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = t.opacity;
  ctx.fillStyle = t.color;
  if (t.clipPath) {
    const m = /^inset\(0\s+([\d.]+)%\s+0\s+([\d.]+)%\)$/.exec(t.clipPath);
    if (m) {
      const rightPct = Number(m[1]) / 100;
      const leftPct = Number(m[2]) / 100;
      const x = leftPct * 1920;
      const w = Math.max(0, (1 - leftPct - rightPct) * 1920);
      ctx.fillRect(x, 0, w, 1080);
      ctx.restore();
      return;
    }
  }
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.restore();
}

function drawCoreFrame(ctx, ir, helpers, scale) {
  const outW = Math.round(ir.width * scale);
  const outH = Math.round(ir.height * scale);

  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, outW, outH);
  ctx.scale(scale, scale);

  const extHelpers = { ...helpers, getCompositeSprite, drawTrailGhost };
  const items = [];
  for (const layer of ir.layers) items.push({ kind: 'layer', z: layer.z, order: items.length, data: layer });
  for (const ov of ir.overlays) items.push({ kind: ov.kind, z: ov.z, order: items.length, data: ov });
  if (ir.panel) items.push({ kind: 'panel', z: ir.panel.z, order: items.length, data: ir.panel });
  if (ir.subtitle) items.push({ kind: 'subtitle', z: ir.subtitle.z, order: items.length, data: ir.subtitle });
  if (ir.transition) items.push({ kind: 'transition', z: 30000, order: items.length, data: ir.transition });
  items.sort((a, b) => (a.z - b.z) || (a.order - b.order));

  for (const item of items) {
    switch (item.kind) {
      case 'layer': drawLayerItem(ctx, item.data, helpers, scale); break;
      case 'contactShadow': drawContactShadow(ctx, item.data); break;
      case 'mood': drawMood(ctx, item.data); break;
      case 'lighting': drawLighting(ctx, item.data); break;
      case 'letterbox': drawLetterbox(ctx, item.data); break;
      case 'flash': drawFlash(ctx, item.data); break;
      case 'emote': drawEmote(ctx, item.data, helpers, scale); break;
      case 'panel': drawPanel(ctx, item.data, helpers, scale); break;
      case 'subtitle': drawSubtitle(ctx, item.data, scale); break;
      case 'transition': drawTransition(ctx, item.data); break;
      default: drawExtendedOverlay(ctx, item.kind, item.data, extHelpers, scale); break;
    }
  }
  ctx.restore();
}

function drawTransformedOffscreen(ctx, offscreen, tr, outW, outH, scale) {
  ctx.save();
  if (tr?.opacity !== undefined) ctx.globalAlpha = Math.max(0, Math.min(1, tr.opacity));
  if (tr?.blur && tr.blur > 0.2) ctx.filter = `blur(${(tr.blur * scale).toFixed(2)}px)`;
  const ox = (tr?.originX ?? 960) * scale;
  const oy = (tr?.originY ?? 540) * scale;
  const tx = (tr?.tx ?? 0) * scale;
  const ty = (tr?.ty ?? 0) * scale;
  const sc = tr?.scale ?? 1;
  ctx.translate(ox + tx, oy + ty);
  ctx.scale(sc, sc);
  ctx.translate(-ox, -oy);
  ctx.drawImage(offscreen, 0, 0, outW, outH);
  ctx.restore();
}

/** Draw one compiled FrameIR onto a Canvas2D context sized `(1920 * scale) x (1080 * scale)`. */
export function drawFrameIR(ctx, ir, helpers, { scale = 1 } = {}) {
  const sc = ir.sceneComposite;
  if (!sc || !helpers.createOffscreen) {
    drawCoreFrame(ctx, ir, helpers, scale);
    return;
  }

  const outW = Math.round(ir.width * scale);
  const outH = Math.round(ir.height * scale);

  // Render wrapped stage (live frame + optional outgoing transition + hitstop freeze)
  const stage = helpers.createOffscreen(outW, outH);
  const sctx = stage.getContext('2d');
  if (sc.liveTransform) {
    const liveBuf = helpers.createOffscreen(outW, outH);
    drawCoreFrame(liveBuf.getContext('2d'), ir, helpers, scale);
    sctx.fillStyle = '#000000';
    sctx.fillRect(0, 0, outW, outH);
    drawTransformedOffscreen(sctx, liveBuf, sc.liveTransform, outW, outH, scale);
  } else {
    drawCoreFrame(sctx, ir, helpers, scale);
  }

  if (sc.outgoing?.ir) {
    const outBuf = helpers.createOffscreen(outW, outH);
    drawCoreFrame(outBuf.getContext('2d'), sc.outgoing.ir, helpers, scale);
    drawTransformedOffscreen(sctx, outBuf, sc.outgoing.transform, outW, outH, scale);
  }

  if (sc.hitstop?.ir) {
    const hsBuf = helpers.createOffscreen(outW, outH);
    drawCoreFrame(hsBuf.getContext('2d'), sc.hitstop.ir, helpers, scale);
    sctx.drawImage(hsBuf, 0, 0, outW, outH);
  }

  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, outW, outH);

  if (sc.wrapper) {
    const w = sc.wrapper;
    if (w.filter) ctx.filter = w.filter;
    ctx.translate(outW / 2 + w.x * scale, outH / 2 + w.y * scale);
    if (w.rotate) ctx.rotate(w.rotate * Math.PI / 180);
    ctx.scale(w.scale, w.scale);
    ctx.translate(-outW / 2, -outH / 2);
  }
  ctx.drawImage(stage, 0, 0, outW, outH);
  ctx.restore();

  if (sc.bars) {
    ctx.save();
    ctx.scale(scale, scale);
    drawLetterbox(ctx, sc.bars);
    ctx.restore();
  }
}
