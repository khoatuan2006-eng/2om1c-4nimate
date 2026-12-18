import { drawPolygonPts, hash01, makePath } from './drawing.mjs';


export function drawSplitPanelTint(ctx, ov) {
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

export function drawSplitPanelBorder(ctx, ov) {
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

export function drawForeground(ctx, ov, helpers) {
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
