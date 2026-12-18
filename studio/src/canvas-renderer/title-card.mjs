import { UI_FONT, CINEMA_SERIF_FONT, SOFT_FONT_FAMILY } from './fonts.mjs';

export function drawTitleCard(ctx, ov, baseScale) {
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
