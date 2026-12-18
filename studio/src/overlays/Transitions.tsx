import React from 'react';
import { useVideoConfig, spring, interpolate } from 'remotion';
import { SFX_STYLES, steppedJitter, FLASH_COLORS, CUT_TRANSITION_DEFAULTS, FILM_BURN_PRESETS } from '../composition/fx-presets.mjs';
import { getTypographyPreset } from '../typography/index.mjs';
import { CLAMP, safeId } from './shared';
import { hash01 } from './math';
import { swarmPaths } from '../composition/bug-swarm.mjs';


export function SfxTextOverlay({ fx, frame }: { fx: any; frame: number }) {
  const { fps } = useVideoConfig();
  const st = (SFX_STYLES as any)[fx.style] ?? SFX_STYLES.impact;
  const local = Math.max(0, frame - fx.from);
  // Spring pop curve adapted from ye1683/last-row-monsters-motion-comic-kit SoundWords (MIT)
  const sc = spring({ frame: local, fps, durationInFrames: 14, config: { damping: 9, stiffness: 210, mass: 0.55 } });
  const jx = steppedJitter(1701, frame, 3) * 4, jy = steppedJitter(1702, frame, 3) * 4;
  const fadeOut = (fx.to - frame) <= 4 ? Math.max(0, (fx.to - frame) / 4) : 1;
  const pos: React.CSSProperties =
    (Number.isFinite(fx.x) && Number.isFinite(fx.y)) ? { left: fx.x, top: fx.y } :
      fx.at === 'top-left' ? { left: 72, top: 78 } :
        fx.at === 'left' ? { left: 64, top: 260 } :
          fx.at === 'right' ? { right: 64, top: 260 } :
            fx.at === 'center' ? { left: 0, right: 0, top: 96, textAlign: 'center' } :
              { right: 72, top: 78 };

  const sfxPreset = fx.typography === 'v2' ? getTypographyPreset('sfxText') : null;
  const sfxFont = sfxPreset ? sfxPreset.fontFamily : '"Impact", "Arial Black", "Segoe UI", sans-serif';
  const sfxSize = sfxPreset ? sfxPreset.fontSize : 84;
  const sfxWeight = sfxPreset ? sfxPreset.fontWeight : 900;
  const sfxLineHeight = sfxPreset ? sfxPreset.lineHeight : 1.05;

  if (fx.style === 'glitch') {
    // Chromatic RGB split text adapted from reactvideoeditor/remotion-templates glitch-text.tsx
    const rgbX = Math.sin(frame * 0.8) * 7;
    const rgbY = Math.cos(frame * 1.1) * 4;
    const baseStyle: React.CSSProperties = {
      fontFamily: sfxFont,
      fontSize: sfxSize, fontWeight: sfxWeight, fontStyle: 'italic', lineHeight: sfxLineHeight, letterSpacing: '0.03em',
      userSelect: 'none',
    };
    return <div style={{
      position: 'absolute', ...pos, zIndex: fx.z ?? 9200, pointerEvents: 'none', opacity: fadeOut,
      transform: `translate(${jx}px, ${jy}px) rotate(${fx.rotate ?? -6}deg) scale(${sc})`,
      transformOrigin: '50% 50%',
    }}>
      <div style={{ ...baseStyle, position: 'absolute', inset: 0, color: st.cyan ?? '#22d3ee', transform: `translate(${rgbX}px, ${rgbY}px)`, mixBlendMode: 'screen' }}>{fx.text}</div>
      <div style={{ ...baseStyle, position: 'absolute', inset: 0, color: st.magenta ?? '#e879f9', transform: `translate(${-rgbX}px, ${-rgbY}px)`, mixBlendMode: 'screen' }}>{fx.text}</div>
      <div style={{ ...baseStyle, position: 'relative', color: st.fill, WebkitTextStroke: `5px ${st.stroke}`, paintOrder: 'stroke fill' }}>{fx.text}</div>
    </div>;
  }

  return <div style={{
    position: 'absolute', ...pos, zIndex: fx.z ?? 9200, pointerEvents: 'none',
    opacity: fadeOut,
    fontFamily: sfxFont,
    fontSize: sfxSize, fontWeight: sfxWeight, fontStyle: 'italic', lineHeight: sfxLineHeight, letterSpacing: '0.03em',
    color: st.fill,
    WebkitTextStroke: `5px ${st.stroke}`,
    paintOrder: 'stroke fill',
    filter: `drop-shadow(6px 6px 0px ${st.shadow})`,
    transform: `translate(${jx}px, ${jy}px) rotate(${fx.rotate ?? -8}deg) scale(${sc})`,
    transformOrigin: '50% 50%',
    userSelect: 'none',
  }}>{fx.text}</div>;
}

export function FlashOverlay({ fx, frame }: { fx: any; frame: number }) {
  const local = frame - fx.from, dur = Math.max(1, fx.to - fx.from);
  const alpha = Math.max(0, 0.82 * (1 - local / dur));
  const bg = (FLASH_COLORS as any)[fx.color] ?? FLASH_COLORS.white;
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 25000, pointerEvents: 'none', background: bg, opacity: alpha }} />;
}

/**
 * Cut transitions rendered inside the cut's own entry frames (never lengthens verified audio cues).
 * Patterns adapted from Ashad001/remotion-transitions (MIT): glitch-slam, diagonal-wipe, energy-burst, shutter.
 */
export function CutTransitionOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const p = Math.max(0, Math.min(1, (frame - fx.from) / dur));
  const preset = fx.preset ?? 'glitch-slam';
  if ((CUT_TRANSITION_DEFAULTS as any)[preset]?.outgoing) return null; // drawn by CreatedScene with the outgoing cut
  const def = (CUT_TRANSITION_DEFAULTS as any)[preset] ?? CUT_TRANSITION_DEFAULTS['glitch-slam'];
  const accent = fx.color ?? def.accent;
  const darkBg = '#090d16';

  if (preset === 'diagonal-wipe') {
    const pe = 1 - Math.pow(1 - p, 2.5);
    const bx = interpolate(pe, [0, 1], [-14, 118], CLAMP);
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8950, pointerEvents: 'none', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${bx}%`, right: 0, background: darkBg }} />
      <div style={{ position: 'absolute', top: '-10%', bottom: '-10%', left: `${bx - 7}%`, width: '10%', background: darkBg, transform: 'skewX(-9deg)', transformOrigin: 'top left' }} />
      <div style={{ position: 'absolute', top: '-10%', bottom: '-10%', left: `${bx - 0.5}%`, width: 5, background: accent, transform: 'skewX(-9deg)', boxShadow: `0 0 18px ${accent}, 0 0 36px ${accent}` }} />
    </div>;
  }

  if (preset === 'energy-burst') {
    const opacity = interpolate(p, [0, 0.18, 0.65, 1], [0.95, 0.72, 0.18, 0], CLAMP);
    return <div style={{
      position: 'absolute', inset: 0, zIndex: fx.z ?? 8950, pointerEvents: 'none', opacity, mixBlendMode: 'screen',
      background: `radial-gradient(circle at 50% 50%, #ffffff 0%, ${accent} 22%, rgba(255,255,255,0.22) 45%, transparent 72%)`,
    }} />;
  }

  if (preset === 'explosion-burst') {
    const blastGrow = interpolate(p, [0, 0.28, 0.72, 1], [0.2, 1.18, 1.32, 1.42], CLAMP);
    const domeOp = interpolate(p, [0, 0.16, 0.48, 1], [0.96, 0.96, 0.52, 0], CLAMP);
    const arcOp = interpolate(p, [0, 0.2, 0.68, 1], [0.95, 1, 0.48, 0], CLAMP);
    const rocks = Array.from({ length: 28 }, (_, i) => {
      const ang = (i / 28) * Math.PI * 2 + hash01(3300 + i) * 0.22;
      const dist = (90 + hash01(3350 + i) * 260) + (1 - Math.pow(1 - p, 2.1)) * (520 + hash01(3400 + i) * 680);
      const rx = 960 + Math.cos(ang) * dist;
      const ry = 560 + Math.sin(ang) * dist * 0.72;
      const rSize = (18 + hash01(3450 + i) * 44) * (0.65 + 0.65 * p);
      const rot = hash01(3500 + i) * 360 + p * (140 + hash01(3550 + i) * 180);
      const fill = i % 3 === 0 ? '#d49b63' : i % 3 === 1 ? '#a46b39' : '#7c4a24';
      const op = interpolate(p, [0, 0.12, 0.78, 1], [0.4, 1, 0.92, 0], CLAMP);
      return { rx, ry, rSize, rot, fill, op };
    });
    const rays = Array.from({ length: 56 }, (_, i) => {
      const a = (i / 56) * Math.PI * 2;
      const r1 = 260 + p * 220, r2 = 1280;
      return { x1: 960 + Math.cos(a) * r1, y1: 560 + Math.sin(a) * r1, x2: 960 + Math.cos(a) * r2, y2: 560 + Math.sin(a) * r2, w: 1.8 + hash01(3600 + i) * 3.2 };
    });
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8950, pointerEvents: 'none' }}>
      <defs>
        <radialGradient id={`exp-dome-${safeId(fx.id)}`} cx="50%" cy="56%" r="52%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#fef9c3" />
          <stop offset="88%" stopColor={accent} />
          <stop offset="100%" stopColor="rgba(251,146,60,0)" />
        </radialGradient>
      </defs>
      <g opacity={arcOp}>
        {rays.map((r, i) => <line key={i} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} stroke="#ffffff" strokeWidth={r.w} opacity={0.65} />)}
      </g>
      <ellipse cx={960} cy={620} rx={Math.round(860 * blastGrow)} ry={Math.round(620 * blastGrow)} fill={`url(#exp-dome-${safeId(fx.id)})`} opacity={domeOp} />
      <path d="M -80 540 Q 960 440 2000 540" fill="none" stroke={accent} strokeWidth={Math.max(4, 24 * (1 - p * 0.7))} opacity={arcOp} />
      {rocks.map((rk, i) => <g key={i} transform={`translate(${rk.rx.toFixed(1)},${rk.ry.toFixed(1)}) rotate(${rk.rot.toFixed(1)})`} opacity={rk.op}>
        <polygon points={`${-rk.rSize},${-rk.rSize * 0.4} ${-rk.rSize * 0.2},${-rk.rSize * 0.85} ${rk.rSize * 0.85},${-rk.rSize * 0.45} ${rk.rSize},${rk.rSize * 0.35} ${rk.rSize * 0.1},${rk.rSize * 0.8} ${-rk.rSize * 0.75},${rk.rSize * 0.5}`} fill={rk.fill} stroke="#18181b" strokeWidth={3.5} strokeLinejoin="round" />
      </g>)}
    </svg>;
  }

  if (preset === 'shutter') {
    const panels = 7, w = 100 / panels;
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8950, pointerEvents: 'none', overflow: 'hidden' }}>
      {Array.from({ length: panels }, (_, i) => {
        const stagger = (i / panels) * 0.28;
        const sp = Math.max(0, Math.min(1, (p - stagger) / (1 - stagger)));
        const pe = 1 - Math.pow(1 - sp, 3);
        const scaleX = interpolate(pe, [0, 1], [1, 0], CLAMP);
        const bg = i % 2 === 0 ? darkBg : accent;
        return <div key={i} style={{
          position: 'absolute', top: 0, bottom: 0, left: `${i * w}%`, width: `${w + 0.35}%`,
          background: bg, transform: `scaleX(${scaleX})`, transformOrigin: 'left center',
        }} />;
      })}
    </div>;
  }

  // Default: glitch-slam (decaying shake + 4 snappy RGB-offset horizontal strips)
  const stripOpacity = interpolate(p, [0, 0.18, 0.55, 1], [0.45, 1, 0.32, 0], CLAMP);
  const flashOp = interpolate(p, [0, 0.22, 1], [0.38, 0, 0], CLAMP);
  const shake = Math.sin(p * Math.PI * 10) * 18 * Math.pow(1 - p, 1.5);
  const strips = [
    { top: '14%', h: '2.8%', dx: 34, color: 'rgba(239,68,68,0.46)' },
    { top: '36%', h: '1.8%', dx: -28, color: 'rgba(34,211,238,0.46)' },
    { top: '58%', h: '3.5%', dx: 42, color: 'rgba(59,130,246,0.42)' },
    { top: '79%', h: '1.8%', dx: -24, color: 'rgba(255,255,255,0.34)' },
  ];
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8950, pointerEvents: 'none', overflow: 'hidden', transform: `translateX(${shake}px)` }}>
    {flashOp > 0 && <div style={{ position: 'absolute', inset: 0, background: '#ffffff', opacity: flashOp }} />}
    {strips.map((s, i) => <div key={i} style={{
      position: 'absolute', top: s.top, left: -40, right: -40, height: s.h, background: s.color,
      transform: `translateX(${s.dx * (1 - p) * 1.4}px)`, opacity: stripOpacity, mixBlendMode: 'screen',
    }} />)}
  </div>;
}

/**
 * Animated organic light leak / film burn overlay.
 * Adapted from reactvideoeditor/remotion-templates/templates/film-burn.tsx
 */
export function FilmBurnOverlay({ fx, frame }: { fx: any; frame: number }) {
  const colors = (FILM_BURN_PRESETS as any)[fx.preset] ?? FILM_BURN_PRESETS.warm;
  const dur = Math.max(1, fx.to - fx.from);
  const p = Math.max(0, Math.min(1, (frame - fx.from) / dur));
  const env = interpolate(p, [0, 0.25, 0.75, 1], [0, 1, 0.92, 0], CLAMP) * (fx.opacity ?? 0.85);
  const x1 = 50 + Math.sin(frame * 0.07) * 28, y1 = 50 + Math.cos(frame * 0.05) * 22;
  const x2 = 50 + Math.sin(frame * 0.09 + 2) * 25, y2 = 50 + Math.cos(frame * 0.08 + 1) * 28;
  const x3 = 50 + Math.sin(frame * 0.04 + 4) * 20, y3 = 50 + Math.cos(frame * 0.10 + 3) * 18;
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8450, pointerEvents: 'none', opacity: env, mixBlendMode: 'screen' }}>
    <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(circle at ${x1}% ${y1}%, ${colors[0]}, transparent 60%)` }} />
    <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(circle at ${x2}% ${y2}%, ${colors[1]}, transparent 50%)` }} />
    <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(circle at ${x3}% ${y3}%, ${colors[2]}, transparent 40%)` }} />
  </div>;
}

/** Comic print halftone dot overlay adapted from ye1683/last-row-monsters-motion-comic-kit (MIT). */
export function HalftoneOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const fade = Math.min(5, dur / 3);
  const env = interpolate(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0], CLAMP) * (fx.opacity ?? 0.42);
  return <div style={{
    position: 'absolute', inset: 0, zIndex: fx.z ?? 8150, pointerEvents: 'none', opacity: env,
    backgroundImage: 'radial-gradient(circle, rgba(18,37,45,0.48) 1.7px, transparent 1.9px)',
    backgroundSize: '14px 14px',
    mixBlendMode: 'multiply',
  }} />;
}

/** Pulsing radial portal/energy glow orb adapted from ye1683/last-row-monsters-motion-comic-kit (MIT). */
export function PortalGlowOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const fade = Math.min(6, dur / 3);
  const env = interpolate(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0], CLAMP) * (fx.opacity ?? 0.88);
  const pulse = 0.9 + Math.sin((frame - fx.from) * 0.18) * 0.1;
  const size = fx.size ?? 620;
  const color = fx.color ?? '#38bdf8';
  return <div style={{
    position: 'absolute', left: fx.x ?? 960, top: fx.y ?? 540, width: size, height: size,
    zIndex: fx.z ?? 90, pointerEvents: 'none', opacity: env,
    transform: `translate(-50%, -50%) scale(${pulse})`,
    background: `radial-gradient(circle, ${color}b8 0%, ${color}46 36%, transparent 72%)`,
    mixBlendMode: 'screen',
  }} />;
}

/** Cinematic top/bottom bars below subtitle zIndex (8800 < 10000), adapted from reactvideoeditor letterbox-reveal. */
/** Living insect swarm (Shino's Kikaichu): black specks redrawn every frame from bug-swarm.mjs. */
export function SwarmOverlay({ fx, frame }: { fx: any; frame: number }) {
  return <svg viewBox="0 0 1920 1080" style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 1080, zIndex: fx.z ?? 8380, pointerEvents: 'none', overflow: 'hidden' }}>
    {swarmPaths(fx, frame).map((p: any) => <path key={p.width} d={p.d} stroke={p.color} strokeWidth={p.width} strokeLinecap="round" fill="none" />)}
  </svg>;
}
