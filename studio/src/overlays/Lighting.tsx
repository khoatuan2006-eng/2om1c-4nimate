import React from 'react';
import { interpolate } from 'remotion';
import { CLAMP } from './shared';
import { gradeFilterFor } from './Depth';
import { sideSelector } from './Particles';
import { escapeAttr, hash01 } from './math';
import { IMPACT_FRAME_STYLES, LIGHTING_PRESETS, steppedJitter } from '../composition/fx-presets.mjs';


export function LetterboxOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const ramp = Math.min(8, Math.max(1, Math.floor(dur / 4)));
  const h = fx.height ?? 8;
  const pct = fx.hold ? h : interpolate(frame, [fx.from, fx.from + ramp, fx.to - ramp, fx.to], [0, h, h, 0], CLAMP);
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8800, pointerEvents: 'none' }}>
    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: `${pct}%`, background: '#000000' }} />
    <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${pct}%`, background: '#000000' }} />
  </div>;
}

/**
 * Depth-of-field background blur + near-actor grounding shadow (learned from ye1683 LayeredShot.tsx).
 * Injects a frame-scoped <style> targeting Editable's data-edit-id attributes so Editable.tsx stays untouched.
 */
export function DofStyleOverlay({ fx, grades }: { fx: any; grades?: Map<string, any> }) {
  const rules: string[] = [];
  const gradeOf = (id: string) => gradeFilterFor(id, grades);
  if (fx.bgLayerId) {
    rules.push(`${sideSelector(fx, `[data-edit-id="${escapeAttr(fx.bgLayerId)}"]`)} { filter: blur(${fx.blur ?? 3.5}px) brightness(${fx.dim ?? 0.92}); will-change: transform; }`);
  }
  if (Array.isArray(fx.dimLayerIds) && fx.dimLayerIds.length) {
    const dBlur = fx.dimBlur ?? 3.2, dBright = fx.dimBrightness ?? 0.68, dSat = fx.dimSaturate ?? 0.78, dOp = fx.dimOpacity ?? 1;
    for (const id of fx.dimLayerIds) {
      rules.push(`[data-edit-id="${escapeAttr(id)}"] { filter: blur(${dBlur}px) brightness(${dBright}) saturate(${dSat}) ${gradeOf(id)}; opacity: ${dOp}; will-change: transform; }`);
    }
  }
  if (fx.shadow !== false && Array.isArray(fx.actorLayerIds) && fx.actorLayerIds.length) {
    for (const id of fx.actorLayerIds) {
      rules.push(`[data-edit-id="${escapeAttr(id)}"] { filter: ${gradeOf(id)} drop-shadow(8px 12px 10px rgba(10,16,28,0.32)); will-change: transform; }`);
    }
  }
  if (!rules.length) return null;
  return <style>{rules.join('\n')}</style>;
}

/** Ominous blackened character silhouette with optional crimson rim glow (e.g. blacklist / flashback antagonists). */
export function SilhouetteStyleOverlay({ fx }: { fx: any }) {
  if (!fx.layerId) return null;
  const glow = fx.style === 'crimson' ? 'drop-shadow(0 0 12px rgba(220,38,38,0.88))' : 'drop-shadow(0 0 8px rgba(0,0,0,0.85))';
  return <style>{`[data-edit-id="${escapeAttr(fx.layerId)}"] { filter: brightness(0) ${glow} !important; will-change: transform; }`}</style>;
}

/** 1–6 frame high-contrast black/white/invert anime punch freeze overlay. */
export function ImpactFrameOverlay({ fx, frame }: { fx: any; frame: number }) {
  const styleKey = fx.style ?? 'invert';
  const filter = (IMPACT_FRAME_STYLES as any)[styleKey] ?? IMPACT_FRAME_STYLES.invert;
  const local = frame - fx.from;
  const rays = local === 0 ? Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    return { x1: 960 + Math.cos(a) * 460, y1: 540 + Math.sin(a) * 320, x2: 960 + Math.cos(a) * 1180, y2: 540 + Math.sin(a) * 860 };
  }) : [];
  return <div style={{
    position: 'absolute', inset: 0, zIndex: fx.z ?? 8960, pointerEvents: 'none',
    backdropFilter: filter,
    WebkitBackdropFilter: filter,
  }}>
    {styleKey === 'crimson' && <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(220,38,38,0.36)', mixBlendMode: 'multiply' }} />}
    {rays.length > 0 && <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
      {rays.map((r, i) => <line key={i} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} stroke="#ffffff" strokeWidth={i % 2 === 0 ? 10 : 5} opacity={0.88} />)}
    </svg>}
  </div>;
}

/**
 * 2D scene lighting system adapted from wormsun/FunnyAnimationAssitant (Apache-2.0):
 * sunset, night, alarm, spotlight (volumetric cone + bright focus), point light.
 */
export function LightingOverlay({ fx, frame }: { fx: any; frame: number }) {
  const presetName = fx.preset ?? 'sunset';
  const p = (LIGHTING_PRESETS as any)[presetName] ?? LIGHTING_PRESETS.sunset;
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const fade = Math.min(5, dur / 4);
  const env = interpolate(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0], CLAMP) * (fx.intensity ?? 1);
  const z = fx.z ?? 8250;

  if (presetName === 'spotlight') {
    const cx = fx.x ?? 960, cy = fx.y ?? 540, r = fx.radius ?? 460, darkness = fx.darkness ?? 0.68;
    const coneTopL = cx - 130, coneTopR = cx + 130, coneBotL = cx - r * 0.76, coneBotR = cx + r * 0.76;
    const coneId = `spot-cone-${fx.id}`;
    return <div style={{ position: 'absolute', inset: 0, zIndex: z, pointerEvents: 'none', opacity: env }}>
      <div style={{
        position: 'absolute', inset: 0,
        background: `radial-gradient(ellipse ${r}px ${Math.round(r * 1.2)}px at ${cx}px ${cy}px, rgba(255,250,235,0.04) 0%, rgba(15,23,42,0.22) 55%, rgba(2,6,23,${darkness}) 94%)`,
      }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, mixBlendMode: 'screen' }}>
        <defs>
          <linearGradient id={coneId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={fx.color ?? 'rgba(254,243,199,0.28)'} />
            <stop offset="75%" stopColor="rgba(254,243,199,0.08)" />
            <stop offset="100%" stopColor="rgba(254,243,199,0)" />
          </linearGradient>
        </defs>
        <polygon points={`${coneTopL},0 ${coneTopR},0 ${coneBotR},1080 ${coneBotL},1080`} fill={`url(#${coneId})`} />
      </svg>
    </div>;
  }

  if (presetName === 'point') {
    const cx = fx.x ?? 960, cy = fx.y ?? 440, r = fx.radius ?? 380, darkness = fx.darkness ?? 0.54;
    const flicker = 1 + steppedJitter(3101, frame, 3) * 0.06;
    const color = fx.color ?? 'rgba(253,224,71,0.45)';
    return <div style={{ position: 'absolute', inset: 0, zIndex: z, pointerEvents: 'none', opacity: env }}>
      <div style={{
        position: 'absolute', inset: 0,
        background: `radial-gradient(circle ${Math.round(r * 1.5 * flicker)}px at ${cx}px ${cy}px, transparent 15%, rgba(2,6,23,${darkness}) 85%)`,
      }} />
      <div style={{
        position: 'absolute', inset: 0, mixBlendMode: 'screen',
        background: `radial-gradient(circle ${Math.round(r * flicker)}px at ${cx}px ${cy}px, ${color} 0%, transparent 72%)`,
      }} />
    </div>;
  }

  const pulse = presetName === 'alarm' ? (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(local * 0.28))) : 1;
  return <div style={{ position: 'absolute', inset: 0, zIndex: z, pointerEvents: 'none', opacity: env * pulse }}>
    <div style={{ position: 'absolute', inset: 0, backgroundColor: p.wash, mixBlendMode: 'multiply' }} />
    <div style={{
      position: 'absolute', inset: 0, mixBlendMode: 'screen',
      background: presetName === 'sunset'
        ? `radial-gradient(ellipse at 18% 12%, ${p.topGlow}, transparent 68%)`
        : presetName === 'night'
          ? `radial-gradient(ellipse at 50% 8%, ${p.topGlow}, transparent 64%)`
          : `radial-gradient(ellipse at 50% 50%, transparent 35%, ${p.topGlow} 100%)`,
    }} />
    <div style={{
      position: 'absolute', inset: 0,
      background: `radial-gradient(ellipse at center, transparent 52%, ${p.vignette} 100%)`,
    }} />
  </div>;
}

/**
 * Diagonal manga split-panel confrontation frame + faction tint contrast.
 * Adapted from wormsun/FunnyAnimationAssitant clip-mask concepts without breaking Editable actor geometry.
 */
export function SplitPanelOverlay({ fx, frame }: { fx: any; frame: number }) {
  const slant = fx.slant ?? 9;
  const topPct = 50 + slant, botPct = 50 - slant;
  const xTop = Math.round(1920 * (topPct / 100)), xBot = Math.round(1920 * (botPct / 100));
  const gutter = fx.gutter ?? 14;
  const borderColor = fx.borderColor ?? '#0f172a';
  const accentColor = fx.accentColor ?? '#e2e8f0';
  const local = Math.max(0, frame - fx.from);
  const sweep = Math.min(1, (local + 1) / 6);
  const len = Math.hypot(xTop - xBot, 1080);

  if (fx.jagged) {
    const segs = 9;
    const pts = Array.from({ length: segs + 1 }, (_, i) => {
      const t = i / segs;
      const baseX = xTop + (xBot - xTop) * t;
      const zig = (i === 0 || i === segs) ? 0 : ((i % 2 === 1 ? 1 : -1) * (26 + hash01(3100 + i) * 22) + steppedJitter(3150 + i, frame, 3) * 14);
      const px = Math.round(baseX + zig), py = Math.round(t * 1080);
      return { px, py, pctX: +((px / 1920) * 100).toFixed(2), pctY: +((py / 1080) * 100).toFixed(2) };
    });
    const polyMid = pts.map(pt => `${pt.pctX}% ${pt.pctY}%`).join(', ');
    const polyLeft = `0% 0%, ${polyMid}, 0% 100%`;
    const polyRight = `${polyMid}, 100% 100%, 100% 0%`;
    const linePts = pts.map(pt => `${pt.px},${pt.py}`).join(' ');
    return <>
      <div style={{ position: 'absolute', inset: 0, zIndex: 85, pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(${polyLeft})`, background: fx.leftTint ?? 'rgba(14,116,184,0.34)' }} />
        <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(${polyRight})`, background: fx.rightTint ?? 'rgba(185,28,28,0.36)' }} />
      </div>
      <div style={{position:'absolute',inset:0,zIndex:fx.z??8850,pointerEvents:'none'}}>
        <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{position:'absolute',inset:0}}>
          <polyline points={linePts} fill="none" stroke={borderColor} strokeWidth={Math.max(24,gutter+8)} strokeLinejoin="miter"/>
          <polyline points={linePts} fill="none" stroke={accentColor} strokeWidth={11} strokeLinejoin="miter"/>
          <polyline points={linePts} fill="none" stroke="#ffffff" strokeWidth={4.5} strokeLinejoin="miter"/>
        </svg>
      </div>
    </>;
  }

  return <>
    <div style={{ position: 'absolute', inset: 0, zIndex: 85, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(0% 0%, ${topPct}% 0%, ${botPct}% 100%, 0% 100%)`, background: fx.leftTint ?? 'rgba(14,165,233,0.22)' }} />
      <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(${topPct}% 0%, 100% 0%, 100% 100%, ${botPct}% 100%)`, background: fx.rightTint ?? 'rgba(220,38,38,0.22)' }} />
    </div>
    <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8850, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', inset: 10, border: `8px solid ${borderColor}`, boxSizing: 'border-box' }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
        <line x1={xTop} y1={0} x2={xBot} y2={1080} stroke={borderColor} strokeWidth={gutter} strokeDasharray={len} strokeDashoffset={len * (1 - sweep)} />
        <line x1={xTop} y1={0} x2={xBot} y2={1080} stroke={accentColor} strokeWidth={3} strokeDasharray={len} strokeDashoffset={len * (1 - sweep)} opacity={0.9} />
      </svg>
    </div>
  </>;
}
