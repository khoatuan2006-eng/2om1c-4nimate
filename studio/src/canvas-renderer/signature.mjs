import { makePath, drawPolygonPts, hash01 } from './drawing.mjs';
import { UI_FONT } from './fonts.mjs';


export function drawSignatureFx(ctx, ov, helpers, baseScale) {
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
