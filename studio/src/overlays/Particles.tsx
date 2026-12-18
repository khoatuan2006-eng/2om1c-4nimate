import React from 'react';
import { MOOD_PRESETS, steppedJitter, PARTICLE_PRESETS, IMPACT_COLORS } from '../composition/fx-presets.mjs';
import { hash01 } from './math';
import { interpolate } from 'remotion';
import { CLAMP } from './shared';


/** During a dissolve the page holds two cuts: keep a style rule on the cut that owns it ('out' = the fading copy, 'live' = the new cut). */
export const sideSelector = (fx: any, selector: string) => fx.side === 'out' ? `[data-dissolve] ${selector}` : fx.side === 'live' ? `${selector}:not([data-dissolve] *)` : selector;

export function MoodOverlay({ fx, frame }: { fx: any; frame: number }) {
  const preset = (MOOD_PRESETS as any)[fx.preset] ?? MOOD_PRESETS.tension;
  if (!preset.memoryStyle) {
    const pulse = preset.pulse ? (0.85 + 0.15 * Math.sin((frame - fx.from) * 0.25)) : 1;
    const opacity = Math.min(1, (fx.opacity ?? 1) * pulse);
    return <div style={{
      position: 'absolute', inset: 0, zIndex: fx.z ?? 8200, pointerEvents: 'none', opacity,
      backgroundColor: preset.tint,
      backgroundImage: `radial-gradient(ellipse at center, transparent 48%, ${preset.vignette} 100%)`,
    }} />;
  }

  const z = fx.z ?? 8200;
  const baseOp = Math.max(0, Math.min(1, fx.opacity ?? 1));
  const isWarm = preset.memoryStyle === 'warm';
  const local = Math.max(0, frame - fx.from);
  const flicker = 1 + steppedJitter(7701, frame, 3) * 0.035;
  const bucket = Math.floor(Math.max(0, frame) / 2);
  const scratchBucket = Math.floor(Math.max(0, frame) / 3);

  const f = preset.imgFilter;
  const filterParts: string[] = [];
  if (f) {
    if (f.grayscale) filterParts.push(`grayscale(${(f.grayscale * baseOp).toFixed(3)})`);
    if (f.sepia) filterParts.push(`sepia(${(f.sepia * baseOp).toFixed(3)})`);
    if (f.saturateDelta) filterParts.push(`saturate(${(1 + f.saturateDelta * baseOp).toFixed(3)})`);
    if (f.contrastDelta) filterParts.push(`contrast(${(1 + f.contrastDelta * baseOp).toFixed(3)})`);
    if (f.brightnessDelta) filterParts.push(`brightness(${(1 + f.brightnessDelta * baseOp).toFixed(3)})`);
    if (f.hueRotate) filterParts.push(`hue-rotate(${(f.hueRotate * baseOp).toFixed(1)}deg)`);
  }
  const imgFilterCss = filterParts.join(' ');

  const scratches = [0, 1, 2].map((si) => {
    const show = hash01(8100 + scratchBucket * 13 + si * 31) > 0.22;
    if (!show) return null;
    const sideRight = si % 2 === 1;
    const xBase = sideRight
      ? 1582 + hash01(8200 + scratchBucket * 7 + si) * 300
      : 38 + hash01(8250 + scratchBucket * 7 + si) * 300;
    const y1 = hash01(8300 + scratchBucket * 11 + si) * 320;
    const len = 340 + hash01(8350 + scratchBucket * 17 + si) * 680;
    const y2 = Math.min(1080, y1 + len);
    const w = 1.3 + hash01(8400 + scratchBucket * 5 + si) * 0.9;
    const op = 0.22 + hash01(8450 + scratchBucket * 19 + si) * 0.20;
    return { x: Math.round(xBase), y1: Math.round(y1), y2: Math.round(y2), w, op };
  }).filter(Boolean) as Array<{ x: number; y1: number; y2: number; w: number; op: number }>;

  const dustSpecks = Array.from({ length: 32 }, (_, di) => {
    const isDark = di >= 22;
    const dx = Math.round(hash01(8600 + bucket * 41 + di * 17) * 1880 + 20);
    const dy = Math.round(hash01(8700 + bucket * 37 + di * 23) * 1040 + 20);
    const r = isDark
      ? 1.0 + hash01(8800 + bucket * 13 + di) * 1.4
      : 1.2 + hash01(8850 + bucket * 13 + di) * 2.0;
    const op = (0.28 + hash01(8900 + bucket * 29 + di) * 0.42) * (isDark ? 0.78 : 0.9);
    return { x: dx, y: dy, r, op, isDark };
  });

  const orbs = Array.from({ length: 6 }, (_, oi) => {
    const speedY = isWarm ? -(1.4 + oi * 0.25) : (1.1 + oi * 0.2);
    const driftX = isWarm ? Math.sin(local * 0.05 + oi) * 14 : -(0.9 + oi * 0.18) * local;
    const ox = ((hash01(9000 + oi * 19) * 1800 + 60 + driftX) % 1920 + 1920) % 1920;
    const oy = ((hash01(9100 + oi * 23) * 1000 + 40 + local * speedY) % 1080 + 1080) % 1080;
    const r = 7 + hash01(9200 + oi * 11) * 10;
    const op = 0.09 + hash01(9300 + oi * 13) * 0.07;
    return { x: Math.round(ox), y: Math.round(oy), r, op };
  });

  return <>
    {imgFilterCss && (
      <style>{`.project-composition ${sideSelector(fx, '[data-edit-id]:not([data-edit-id$="/subtitle"]):not([data-edit-id*="speech"]):not([data-edit-id*="panel"])')} > img { filter: ${imgFilterCss}; }`}</style>
    )}
    <div style={{
      position: 'absolute', inset: 0, zIndex: z + 1, pointerEvents: 'none',
      opacity: Math.min(1, baseOp * flicker),
      backgroundColor: preset.tint,
      backgroundImage: isWarm
        ? `radial-gradient(ellipse 68% 66% at 50% 48%, transparent 42%, ${preset.haloColor} 66%, ${preset.vignette} 100%), radial-gradient(circle at 8% 10%, ${preset.edgeLeak} 0%, transparent 44%), radial-gradient(circle at 92% 88%, ${preset.edgeLeak} 0%, transparent 46%), linear-gradient(180deg, ${preset.frameTint} 0%, transparent 18%, transparent 82%, ${preset.frameTint} 100%)`
        : `radial-gradient(ellipse 64% 62% at 50% 48%, transparent 34%, ${preset.haloColor} 58%, ${preset.vignette} 100%), radial-gradient(circle at 12% 14%, ${preset.edgeLeak} 0%, transparent 40%), linear-gradient(180deg, ${preset.frameTint} 0%, transparent 22%, transparent 78%, ${preset.frameTint} 100%)`,
      boxShadow: isWarm
        ? 'inset 0 0 130px rgba(255,244,214,0.34), inset 0 0 220px rgba(42,22,8,0.40)'
        : 'inset 0 0 155px rgba(2,6,23,0.70), inset 0 0 52px rgba(15,23,42,0.58)',
    }} />
    <div style={{ position: 'absolute', inset: 0, zIndex: z + 2, pointerEvents: 'none', opacity: baseOp, overflow: 'hidden' }}>
      <div style={{
        position: 'absolute', inset: 0,
        opacity: isWarm ? 0.04 : 0.055,
        backgroundImage: 'repeating-linear-gradient(0deg, rgba(255,255,255,0.6) 0px, rgba(0,0,0,0.6) 2px, transparent 4px)',
      }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
        {scratches.map((s, si) => (
          <line key={`sc-${si}`} x1={s.x} y1={s.y1} x2={s.x} y2={s.y2} stroke={preset.scratchColor} strokeWidth={s.w} opacity={s.op} />
        ))}
        {dustSpecks.map((d, di) => (
          <circle key={`du-${di}`} cx={d.x} cy={d.y} r={d.r} fill={d.isDark ? preset.grainDark : preset.grainLight} opacity={d.op} />
        ))}
        {orbs.map((o, oi) => (
          <circle key={`ob-${oi}`} cx={o.x} cy={o.y} r={o.r} fill={preset.haloColor} opacity={o.op} />
        ))}
        <rect x={24} y={24} width={1872} height={1032} rx={22} fill="none" stroke={isWarm ? 'rgba(255,244,214,0.24)' : 'rgba(148,163,184,0.18)'} strokeWidth={2} />
      </svg>
    </div>
  </>;
}

export function ParticlesOverlay({ fx, frame }: { fx: any; frame: number }) {
  const preset = (PARTICLE_PRESETS as any)[fx.preset] ?? PARTICLE_PRESETS.sparks;
  const local = frame - fx.from;
  if (preset.dir === 'burst') {
    // Adapted from ye1683/last-row-monsters-motion-comic-kit PaperParticles (MIT)
    const dur = Math.max(1, fx.to - fx.from);
    const progress = interpolate(frame, [fx.from, fx.from + dur], [0, 1], CLAMP);
    const cx = fx.x ?? 960, cy = fx.y ?? 540;
    const fadeOut = progress > 0.75 ? Math.max(0, (1 - progress) / 0.25) : 1;
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8400, pointerEvents: 'none', opacity: (fx.opacity ?? 1) * fadeOut, overflow: 'hidden' }}>
      {Array.from({ length: preset.count }, (_, index) => {
        const angle = hash01(2000 + index) * Math.PI * 2;
        const radius = 55 + progress * (160 + hash01(2050 + index) * 360);
        const size = preset.size[0] + hash01(2100 + index) * (preset.size[1] - preset.size[0]);
        const delay = hash01(2150 + index) * 0.28;
        const travel = Math.max(0, (progress - delay) / (1 - delay));
        return <div key={index} style={{
          position: 'absolute',
          left: cx + Math.cos(angle) * radius * travel,
          top: cy + Math.sin(angle) * radius * travel - travel * 65,
          width: size,
          height: size * 0.66,
          border: '2px solid rgba(23,36,43,0.75)',
          backgroundColor: index % 3 === 0 ? (preset.accent ?? '#38bdf8') : preset.color,
          transform: `rotate(${progress * 280 + index * 31}deg)`,
        }} />;
      })}
    </div>;
  }
  if (preset.dir === 'trail') {
    const puffs = Array.from({ length: preset.count }, (_, i) => {
      const speed = 0.04 + hash01(900 + i) * 0.045;
      const life = (local * speed + hash01(930 + i)) % 1;
      const x = 1820 - ((hash01(960 + i) * 1500 + local * 14 * (0.7 + hash01(990 + i) * 0.6)) % 1700);
      const y = 800 + hash01(1020 + i) * 200 - life * 45 + steppedJitter(1050 + i, frame, preset.step) * 6;
      const r = (preset.size[0] + hash01(1080 + i) * (preset.size[1] - preset.size[0])) * (0.7 + 0.6 * life);
      const op = Math.sin(life * Math.PI) * 0.8;
      return { x, y, r, op };
    });
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8400, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
      {puffs.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={preset.color} opacity={p.op} />)}
    </svg>;
  }
  if (preset.dir === 'left') {
    const streaks = Array.from({ length: preset.count }, (_, i) => {
      const len = preset.size[0] + hash01(1100 + i) * (preset.size[1] - preset.size[0]);
      const span = 1920 + len;
      const shift = (local * 46 * (0.8 + hash01(1130 + i) * 0.6) + hash01(1160 + i) * span) % span;
      const x = 1920 - shift;
      const rawY = 40 + hash01(1190 + i) * 940;
      const y = (rawY > 280 && rawY < 660) ? (rawY < 470 ? rawY - 210 : rawY + 220) : rawY;
      const op = 0.35 + hash01(1220 + i) * 0.45;
      return { x, y, len, op };
    });
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8400, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
      {streaks.map((s, i) => <line key={i} x1={s.x} y1={s.y} x2={s.x + s.len} y2={s.y} stroke={preset.color} strokeWidth={2.5} strokeLinecap="round" opacity={s.op} />)}
    </svg>;
  }
  if (preset.dir === 'smoke') {
    // Atmospheric cannon smoke / harbor mist (FunnyAnimationAssitant ScreenEffect inspired)
    const clouds = Array.from({ length: preset.count }, (_, i) => {
      const baseX = hash01(2400 + i) * 2100 - 120;
      const x = ((baseX + local * (2.8 + hash01(2430 + i) * 3.2)) % 2200) - 140;
      const y = 480 + hash01(2460 + i) * 520 + Math.sin(local * 0.04 + i) * 18;
      const r = preset.size[0] + hash01(2490 + i) * (preset.size[1] - preset.size[0]);
      const op = 0.45 + hash01(2520 + i) * 0.45;
      return { x, y, r, op, alt: i % 2 === 1 };
    });
    const gid = `smoke-g-${fx.id}`;
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8420, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
      <defs>
        <radialGradient id={gid} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={preset.color} />
          <stop offset="60%" stopColor={preset.accent ?? preset.color} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      {clouds.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} fill={`url(#${gid})`} opacity={c.op} />)}
    </svg>;
  }
  if (preset.dir === 'rain') {
    // Foreground angled storm rain + ground splashes
    const drops = Array.from({ length: preset.count }, (_, i) => {
      const speedY = 36 + hash01(2700 + i) * 24;
      const len = preset.size[0] + hash01(2750 + i) * (preset.size[1] - preset.size[0]);
      const baseX = hash01(2800 + i) * 2160;
      const rawY = (hash01(2850 + i) * 1200 + local * speedY) % 1220 - 120;
      const x = ((baseX - rawY * 0.26) % 2100 + 2100) % 2100 - 90;
      const op = 0.35 + hash01(2900 + i) * 0.55;
      return { x1: x, y1: rawY, x2: x - len * 0.26, y2: rawY + len, op };
    });
    const splashes = Array.from({ length: 10 }, (_, i) => {
      const phase = ((local * 0.16) + hash01(2950 + i)) % 1;
      const sx = 120 + hash01(2980 + i) * 1680;
      const sy = 910 + hash01(3010 + i) * 110;
      return { sx, sy, rx: 6 + phase * 16, op: (1 - phase) * 0.65 };
    });
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8420, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
      {drops.map((d, i) => <line key={i} x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke={preset.color} strokeWidth={2.2} strokeLinecap="round" opacity={d.op} />)}
      {splashes.map((s, i) => <ellipse key={`sp-${i}`} cx={s.sx} cy={s.sy} rx={s.rx} ry={s.rx * 0.32} fill="none" stroke={preset.color} strokeWidth={1.6} opacity={s.op} />)}
    </svg>;
  }
  const driftAmp = preset.dir === 'up-drift' ? 38 : 14;
  const specks = Array.from({ length: preset.count }, (_, i) => {
    const speed = 0.024 + hash01(1300 + i) * 0.032;
    const life = (local * speed + hash01(1330 + i)) % 1;
    const baseX = 70 + hash01(1360 + i) * 1780;
    const x = baseX + Math.sin(local * 0.14 + i * 1.7) * driftAmp;
    const y = 1060 - life * 1040;
    const r = (preset.size[0] + hash01(1390 + i) * (preset.size[1] - preset.size[0])) * 0.5 * (1 - 0.35 * life);
    const op = Math.sin(life * Math.PI) * 0.95;
    const fill = i % 3 === 0 && preset.accent ? preset.accent : preset.color;
    return { x, y, r, op, fill };
  });
  return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8400, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
    {specks.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.fill} opacity={s.op} />)}
  </svg>;
}

export function ImpactOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const p = Math.max(0, Math.min(1, (frame - fx.from) / dur));
  const easeOut = 1 - (1 - p) * (1 - p);
  const cx = fx.x ?? 960, cy = fx.y ?? 540;
  const ringR = 30 + 310 * easeOut;
  const op = Math.max(0, 1 - p * 0.95);
  const color = (IMPACT_COLORS as any)[fx.color] ?? IMPACT_COLORS.white;
  const spikes = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const r1 = 40 + 150 * easeOut;
    const r2 = 85 + 285 * easeOut;
    return { x1: cx + Math.cos(a) * r1, y1: cy + Math.sin(a) * r1, x2: cx + Math.cos(a) * r2, y2: cy + Math.sin(a) * r2 };
  });
  return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8700, pointerEvents: 'none', opacity: op }}>
    <circle cx={cx} cy={cy} r={ringR} fill="none" stroke={color} strokeWidth={Math.max(2, 14 * (1 - p))} />
    <circle cx={cx} cy={cy} r={ringR * 0.68} fill="none" stroke="#ffffff" strokeWidth={Math.max(1.5, 7 * (1 - p))} opacity={0.85} />
    {spikes.map((s, i) => <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={color} strokeWidth={Math.max(2, 7 * (1 - p))} strokeLinecap="round" />)}
  </svg>;
}

export function LightningOverlay({ fx, frame }: { fx: any; frame: number }) {
  const xBase = fx.x ?? 960, color = fx.color ?? '#93c5fd';
  const segs = 10;
  const pts: string[] = [];
  for (let i = 0; i <= segs; i++) {
    const y = Math.round((i / segs) * 1080);
    const offset = i === 0 || i === segs ? steppedJitter(1500 + i, frame, 4) * 25 : steppedJitter(1500 + i, frame, 4) * 78;
    pts.push(`${Math.round(xBase + offset)},${y}`);
  }
  const points = pts.join(' ');
  return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8600, pointerEvents: 'none' }}>
    <polyline points={points} fill="none" stroke={color} strokeWidth={14} strokeLinejoin="round" strokeLinecap="round" opacity={0.55} style={{ filter: 'blur(4px)' }} />
    <polyline points={points} fill="none" stroke="#ffffff" strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}
