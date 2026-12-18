import React from 'react';
import { SLASH_WAVE_COLORS, steppedJitter, beatPulseEnvelope, eyeCutProgress, reactionCornerProgress } from '../composition/fx-presets.mjs';
import { safeId, CLAMP, VIETNAMESE_DISPLAY_FONT } from './shared';
import { interpolate, useVideoConfig, spring, Sequence } from 'remotion';
import { hash01, escapeAttr } from './math';
import { EYE_CUT_HEIGHT, EYE_CUT_WIDTH, REACTION_CORNER_WIDTH, REACTION_CORNER_HEIGHT } from './Depth';
import { valueAt } from '../model.mjs';
import { getTypographyPreset } from '../typography/index.mjs';
import { getLottiePresetData } from '../composition/lottie-presets.mjs';
import { Lottie } from '@remotion/lottie';


/** High-speed anime slash crescent, beast claw arcs, or expanding shockwave rings. */
export function SlashWaveOverlay({ fx, frame }: { fx: any; frame: number }) {
  const dur = Math.max(1, fx.to - fx.from);
  const local = Math.max(0, frame - fx.from);
  const p = Math.max(0, Math.min(1, local / dur));
  const style = fx.style ?? 'diagonal-slash';
  const colors = (SLASH_WAVE_COLORS as any)[fx.color] ?? SLASH_WAVE_COLORS.crimson;
  const cx = fx.x ?? 960, cy = fx.y ?? 540;
  const angle = fx.angle ?? -22;
  const uid = safeId(fx.id);

  if (style === 'shockwave' || style === 'burst-ring') {
    const easeOut = 1 - Math.pow(1 - p, 3);
    const r = 40 + 940 * easeOut;
    const op = interpolate(p, [0, 0.12, 0.7, 1], [0.95, 1, 0.55, 0], CLAMP);
    const rays = style === 'burst-ring' ? Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2 + hash01(2400 + i) * 0.18;
      const r1 = r * 0.52, r2 = r * (0.92 + hash01(2450 + i) * 0.28);
      return { x1: cx + Math.cos(a) * r1, y1: cy + Math.sin(a) * r1, x2: cx + Math.cos(a) * r2, y2: cy + Math.sin(a) * r2, w: 2.5 + hash01(2490 + i) * 3 };
    }) : [];
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8740, pointerEvents: 'none', opacity: op, mixBlendMode: 'screen' }}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={colors.edge} strokeWidth={Math.max(3, 22 * (1 - p))} style={{ filter: `drop-shadow(0 0 18px ${colors.edge})` }} />
      <circle cx={cx} cy={cy} r={r * 0.84} fill="none" stroke={colors.accent} strokeWidth={Math.max(2, 10 * (1 - p))} opacity={0.8} />
      <circle cx={cx} cy={cy} r={r * 0.68} fill="none" stroke={colors.core} strokeWidth={Math.max(1.5, 8 * (1 - p))} opacity={0.95} />
      {rays.map((ray, i) => <line key={i} x1={ray.x1} y1={ray.y1} x2={ray.x2} y2={ray.y2} stroke={i % 2 === 0 ? colors.core : colors.accent} strokeWidth={ray.w * (1 - p * 0.6)} strokeLinecap="round" />)}
    </svg>;
  }

  const renderBlade = (bladeAngle: number, delayFrames: number, seedOffset: number) => {
    const bp = Math.max(0, Math.min(1, (local - delayFrames) / Math.max(1, dur - delayFrames)));
    if (local < delayFrames || bp >= 1) return null;
    const sweep = 1 - Math.pow(1 - bp, 2.6);
    const fade = interpolate(bp, [0, 0.16, 0.58, 1], [0.95, 1, 0.52, 0], CLAMP);
    const len = 2200 * Math.min(1, sweep * 1.45);
    const xStart = -1100, xEnd = xStart + len;
    const mid = (xStart + xEnd) / 2;
    const thick = Math.max(4, (1 - bp * 0.72) * 54);
    const arcPath = `M ${xStart} 0 Q ${mid} ${-thick} ${xEnd} 0 Q ${mid} ${thick * 0.48} ${xStart} 0 Z`;
    const corePath = `M ${xStart + 60} 0 Q ${mid} ${-thick * 0.42} ${Math.max(xStart + 70, xEnd - 60)} 0 Q ${mid} ${thick * 0.2} ${xStart + 60} 0 Z`;
    const sparks = Array.from({ length: 12 }, (_, i) => {
      const t = (i + 0.5) / 12;
      const sx = xStart + len * t + steppedJitter(seedOffset + i, frame, 2) * 24;
      const sy = (hash01(seedOffset + 50 + i) - 0.5) * 140 * sweep;
      const sr = 2.5 + hash01(seedOffset + 90 + i) * 5;
      return { sx, sy, sr };
    });
    return <g transform={`translate(${cx}, ${cy}) rotate(${bladeAngle})`} opacity={fade}>
      <path d={arcPath} fill={colors.edge} style={{ filter: `drop-shadow(0 0 22px ${colors.edge})` }} />
      <path d={corePath} fill={colors.core} />
      {sparks.map((s, i) => <circle key={i} cx={s.sx} cy={s.sy} r={s.sr} fill={i % 2 === 0 ? colors.core : colors.accent} opacity={0.85 * (1 - bp * 0.5)} />)}
    </g>;
  };

  if (style === 'claw-slash') {
    const offsets = [-98, 0, 98];
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8740, pointerEvents: 'none', mixBlendMode: 'screen' }}>
      {offsets.map((off, i) => {
        const delay = i * 2;
        const bp = Math.max(0, Math.min(1, (local - delay) / Math.max(1, dur - delay)));
        if (local < delay || bp >= 1) return null;
        const sweep = 1 - Math.pow(1 - bp, 2.5);
        const fade = interpolate(bp, [0, 0.18, 0.6, 1], [0.92, 1, 0.5, 0], CLAMP);
        const len = 2100 * Math.min(1, sweep * 1.4);
        const x0 = -1050, x1 = x0 + len, xm = (x0 + x1) / 2;
        const th = Math.max(3, (1 - bp * 0.7) * 38);
        const curve = -54;
        const outer = `M ${x0} ${off} Q ${xm} ${off + curve - th} ${x1} ${off + 12} Q ${xm} ${off + curve + th * 0.45} ${x0} ${off} Z`;
        const inner = `M ${x0 + 80} ${off} Q ${xm} ${off + curve - th * 0.42} ${Math.max(x0 + 90, x1 - 80)} ${off + 10} Q ${xm} ${off + curve + th * 0.16} ${x0 + 80} ${off} Z`;
        return <g key={i} transform={`translate(${cx}, ${cy}) rotate(${angle})`} opacity={fade}>
          <path d={outer} fill={colors.edge} style={{ filter: `drop-shadow(0 0 18px ${colors.edge})` }} />
          <path d={inner} fill={colors.core} />
        </g>;
      })}
    </svg>;
  }

  return <svg width={1920} height={1080} viewBox="0 0 1920 1080" data-slash-id={uid} style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8740, pointerEvents: 'none', mixBlendMode: 'screen' }}>
    {renderBlade(angle, 0, 2600)}
    {style === 'cross-slash' && renderBlade(-angle, 3, 2800)}
  </svg>;
}

/** Rhythmic anime-OP frame border / corner energy pulse synced to beat interval. */
export function BeatPulseOverlay({ fx, frame }: { fx: any; frame: number }) {
  const style = fx.style ?? 'edge-glow';
  const colors = (SLASH_WAVE_COLORS as any)[fx.color] ?? SLASH_WAVE_COLORS.crimson;
  const p = beatPulseEnvelope(frame - fx.from, fx.interval ?? 15) * (fx.intensity ?? 0.85);
  const op = Math.max(0, Math.min(1, p));

  if (style === 'chromatic-bars') {
    const barH = Math.round(6 + 8 * op);
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8360, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: barH, background: `linear-gradient(90deg, transparent 0%, ${colors.edge} 28%, ${colors.accent} 50%, ${colors.edge} 72%, transparent 100%)`, opacity: 0.25 + 0.65 * op, boxShadow: `0 0 ${16 + 18 * op}px ${colors.edge}`, mixBlendMode: 'screen' }} />
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: barH, background: `linear-gradient(90deg, transparent 0%, ${colors.edge} 28%, ${colors.accent} 50%, ${colors.edge} 72%, transparent 100%)`, opacity: 0.25 + 0.65 * op, boxShadow: `0 0 ${16 + 18 * op}px ${colors.edge}`, mixBlendMode: 'screen' }} />
      <div style={{ position: 'absolute', inset: 0, boxShadow: `inset 0 0 ${40 + 90 * op}px ${colors.edge}`, opacity: 0.15 + 0.35 * op, mixBlendMode: 'screen' }} />
    </div>;
  }

  if (style === 'ember-frame') {
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8360, pointerEvents: 'none', mixBlendMode: 'screen' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%', background: `linear-gradient(to top, ${colors.edge} 0%, transparent 100%)`, opacity: 0.14 + 0.34 * op }} />
      <div style={{ position: 'absolute', inset: 0, boxShadow: `inset 0 0 ${60 + 110 * op}px ${colors.edge}`, opacity: 0.18 + 0.32 * op }} />
    </div>;
  }

  // Default: edge-glow + corner geometric OP brackets
  const bLen = 64 + Math.round(14 * op);
  const bColor = colors.accent;
  const corner = (pos: React.CSSProperties, d: string) => (
    <svg width={96} height={96} viewBox="0 0 96 96" style={{ position: 'absolute', ...pos, opacity: 0.28 + 0.62 * op }}>
      <path d={d} fill="none" stroke={bColor} strokeWidth={4} strokeLinecap="square" style={{ filter: `drop-shadow(0 0 10px ${colors.edge})` }} />
    </svg>
  );
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8360, pointerEvents: 'none', mixBlendMode: 'screen' }}>
    <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(ellipse 76% 72% at 50% 50%, transparent 56%, ${colors.edge} 100%)`, opacity: 0.12 + 0.36 * op }} />
    {corner({ left: 24, top: 24 }, `M 4 ${bLen} L 4 4 L ${bLen} 4`)}
    {corner({ right: 24, top: 24 }, `M ${92 - bLen} 4 L 92 4 L 92 ${bLen}`)}
    {corner({ left: 24, bottom: 24 }, `M 4 ${92 - bLen} L 4 92 L ${bLen} 92`)}
    {corner({ right: 24, bottom: 24 }, `M ${92 - bLen} 92 L 92 92 L 92 ${92 - bLen}`)}
  </div>;
}

/** Manga/anime reaction strip: compact slanted dark band with ink border + accent edge, parked on the side away from the actor.
 *  Children = the eye crop (rendered by CreatedScene). Sits at top:24 (or lower band for side:'bottom') so heads stay visible. */
export function EyeCutFrame({ fx, frame, children }: { fx: any; frame: number; children?: React.ReactNode }) {
  const p = eyeCutProgress(fx, frame);
  if (p <= 0.001) return null;
  const fromBottom = fx.side === 'bottom';
  const top = fromBottom ? 760 : 24, H = EYE_CUT_HEIGHT, W = EYE_CUT_WIDTH;
  const slash = fx.style !== 'bar';
  const leftSide = (fx.actorX ?? 960) >= 960;               // actor on the right → strip on the left, and vice versa
  const left = leftSide ? 28 : 1920 - W - 28, dir = leftSide ? -1 : 1;
  const slideX = slash ? (1 - p) * dir * (W + 60) : 0, slideY = slash ? 0 : (1 - p) * (fromBottom ? 200 : -200);
  const shake = (1 - p) < 0.02 ? 0 : steppedJitter(5, frame, 2) * 3 * (1 - p);
  const clip = slash ? (leftSide ? 'polygon(0 0, 100% 0, 96% 100%, 0 100%)' : 'polygon(4% 0, 100% 0, 100% 100%, 0 100%)') : undefined;
  const accent = fx.accent ?? '#7dd3fc';
  const lines = Array.from({ length: 30 }, (_, i) => {
    const ang = (i / 30) * Math.PI * 2 + hash01(2000 + i) * 0.1;
    return { x2: W / 2 + Math.cos(ang) * 1300, y2: H / 2 + Math.sin(ang) * 800, w: 1 + hash01(2030 + i) * 2.2 };
  });
  return <div style={{ position: 'absolute', left, top: Math.round(top + shake), width: W, height: H, zIndex: fx.z ?? 8940, pointerEvents: 'none', transform: `translate(${Math.round(slideX)}px, ${Math.round(slideY)}px)${slash ? ` rotate(${leftSide ? -1.2 : 1.2}deg)` : ''}`, transformOrigin: '50% 50%' }}>
    <div style={{ position: 'absolute', inset: 0, clipPath: clip, background: 'linear-gradient(100deg,#04060d 0%,#101830 55%,#0a0f1f 100%)', overflow: 'hidden', boxShadow: '0 6px 18px rgba(0,0,0,0.5)' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', left: 0, top: 0 }}>
        {lines.map((l, i) => <line key={i} x1={W / 2} y1={H / 2} x2={l.x2} y2={l.y2} stroke="#e2e8f0" strokeOpacity={0.12} strokeWidth={l.w} />)}
      </svg>
      <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 7, background: '#020308' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 7, background: '#020308' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 7, height: 3, background: accent, opacity: 0.9 }} />
    </div>
  </div>;
}

/** Picture-in-picture reaction corner box parked cleanly in one corner (top/bottom, left/right).
 *  Children = character portrait crop (rendered by CreatedScene so ComicFxOverlays stays media-loader-free). */
export function ReactionCornerFrame({ fx, frame, children }: { fx: any; frame: number; children?: React.ReactNode }) {
  const p = reactionCornerProgress(fx, frame);
  if (p <= 0.001) return null;
  const W = REACTION_CORNER_WIDTH, H = REACTION_CORNER_HEIGHT;
  const corner = String(fx.corner ?? 'top-right');
  const isRight = corner.endsWith('right');
  const isBottom = corner.startsWith('bottom');
  const left = isRight ? 1920 - W - 36 : 36;
  const top = isBottom ? 1080 - H - 150 : 32;
  const slideX = (1 - p) * (isRight ? 64 : -64);
  const sc = 0.88 + 0.12 * p;
  const opacity = Math.min(1, p * 1.4);
  const styleName = fx.style ?? 'comic';
  const accent = fx.accent ?? (styleName === 'cinema' ? '#fde68a' : styleName === 'dark' ? '#f87171' : '#38bdf8');

  const frameChrome: React.CSSProperties = styleName === 'cinema'
    ? {
        border: '2px solid #09090b',
        borderRadius: 10,
        background: 'radial-gradient(circle at 50% 42%, #27272a 0%, #09090b 85%)',
        boxShadow: '0 14px 32px rgba(0,0,0,0.68)',
      }
    : styleName === 'dark'
      ? {
          border: '3px solid #020617',
          borderRadius: 12,
          background: 'radial-gradient(circle at 50% 38%, #1e1b4b 0%, #0f172a 60%, #020617 100%)',
          boxShadow: '0 14px 34px rgba(2,6,23,0.78)',
        }
      : {
          border: '5px solid #0f172a',
          borderRadius: 8,
          background: 'radial-gradient(circle at 50% 42%, #e0f2fe 0%, #7dd3fc 52%, #0284c7 100%)',
          boxShadow: '8px 10px 0 rgba(15,23,42,0.88)',
        };

  const rays = styleName === 'comic'
    ? Array.from({ length: 18 }, (_, i) => {
        const ang = (i / 18) * Math.PI * 2 + hash01(3100 + i) * 0.08;
        return { x2: W / 2 + Math.cos(ang) * 320, y2: H / 2 + Math.sin(ang) * 260, w: 1 + hash01(3130 + i) * 2.5 };
      })
    : [];

  return <div style={{
    position: 'absolute', left, top, width: W, height: H, zIndex: fx.z ?? 8935, pointerEvents: 'none',
    opacity, transform: `translateX(${Math.round(slideX)}px) scale(${sc.toFixed(4)})`, transformOrigin: `${isRight ? '100%' : '0%'} ${isBottom ? '100%' : '0%'}`,
  }}>
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', boxSizing: 'border-box', ...frameChrome }}>
      {rays.length > 0 && <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', inset: 0 }}>
        {rays.map((r, i) => <line key={i} x1={W / 2} y1={H / 2} x2={r.x2} y2={r.y2} stroke="#ffffff" strokeOpacity={0.32} strokeWidth={r.w} />)}
      </svg>}
      <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
      <div style={{ position: 'absolute', inset: styleName === 'comic' ? 4 : 5, border: `1.5px solid ${accent}`, borderRadius: styleName === 'comic' ? 4 : 6, opacity: 0.72, pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: accent, opacity: 0.92 }} />
      {fx.label && <div style={{
        position: 'absolute', left: 10, right: 10, bottom: 10, zIndex: 4,
        display: 'flex', justifyContent: isRight ? 'flex-end' : 'flex-start',
      }}>
        <span style={{
          padding: '3px 10px', borderRadius: 6, background: 'rgba(9, 13, 24, 0.88)',
          border: `1.5px solid ${accent}`, color: '#f8fafc', fontFamily: VIETNAMESE_DISPLAY_FONT,
          fontSize: 22, fontWeight: 800, lineHeight: 1.2, letterSpacing: '0.01em',
          textShadow: '0 2px 4px rgba(0,0,0,0.9)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>{fx.label}</span>
      </div>}
    </div>
  </div>;
}

/** Douyin-style opaque radial speed-line / mood backdrop that completely replaces the realistic location behind the cast. */
export function BackdropOverlay({ fx, frame }: { fx: any; frame: number }) {
  const local = Math.max(0, frame - fx.from);
  const preset = fx.preset ?? 'speed-orange';
  const palettes: Record<string, { bg: string; rayA: string; rayB: string }> = {
    'speed-orange': { bg: '#ea580c', rayA: '#ffedd5', rayB: '#9a3412' },
    'speed-blue': { bg: '#0284c7', rayA: '#e0f2fe', rayB: '#1e3a8a' },
    'speed-crimson': { bg: '#b91c1c', rayA: '#fee2e2', rayB: '#450a0a' },
    'speed-gold': { bg: '#ca8a04', rayA: '#fef9c3', rayB: '#713f12' },
    'gradient-warm': { bg: 'linear-gradient(155deg, #fed7aa 0%, #fb923c 50%, #c2410c 100%)', rayA: 'transparent', rayB: 'transparent' },
    'gradient-dark': { bg: 'radial-gradient(circle at 50% 42%, #334155 0%, #0f172a 68%, #020617 100%)', rayA: 'transparent', rayB: 'transparent' },
    'shock-bw': { bg: '#0f172a', rayA: '#f8fafc', rayB: '#1e293b' },
  };
  const pal = palettes[preset] ?? palettes['speed-orange'];
  const isRadial = !preset.startsWith('gradient-');
  const rayCount = 44;
  const spinDeg = isRadial ? ((Math.floor(local / 2) % 3) * 1.8) : 0;
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 80, pointerEvents: 'none', overflow: 'hidden', background: pal.bg }}>
    {isRadial && <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, transform: `rotate(${spinDeg}deg) scale(1.08)`, transformOrigin: '50% 46%' }}>
      {Array.from({ length: rayCount }, (_, i) => {
        const a0 = (i / rayCount) * Math.PI * 2;
        const w = 0.02 + hash01(i * 19 + 7) * 0.032;
        const rIn = 120 + hash01(i * 31 + 3) * 160;
        const rOut = 1350;
        const x1 = 960 + Math.cos(a0 - w) * rIn, y1 = 500 + Math.sin(a0 - w) * rIn;
        const x2 = 960 + Math.cos(a0 - w * 1.65) * rOut, y2 = 500 + Math.sin(a0 - w * 1.65) * rOut;
        const x3 = 960 + Math.cos(a0 + w * 1.65) * rOut, y3 = 500 + Math.sin(a0 + w * 1.65) * rOut;
        const x4 = 960 + Math.cos(a0 + w) * rIn, y4 = 500 + Math.sin(a0 + w) * rIn;
        return <polygon key={i} points={`${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${x3.toFixed(1)},${y3.toFixed(1)} ${x4.toFixed(1)},${y4.toFixed(1)}`} fill={i % 2 === 0 ? pal.rayA : pal.rayB} opacity={i % 2 === 0 ? 0.52 : 0.45} />;
      })}
    </svg>}
  </div>;
}

/** Douyin/anime comic motion marks attached around a character (`turn` | `shock` | `puff` | `spark` | `dash`). */
export function ActionMarkOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = spring({ frame: local, fps, durationInFrames: 8, config: { damping: 10, stiffness: 320, mass: 0.45 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  let dx = 0, dy = 0;
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  if (layer) {
    const v = valueAt(layer, frame);
    dx = (v.x ?? 0) - (layer.base?.x ?? 0);
    dy = (v.y ?? 0) - (layer.base?.y ?? 0);
  }
  const hRef = fx.height ?? 750;
  const baseX = (fx.x ?? 960) + dx;
  const footY = (fx.y ?? 960) + dy;
  const preset = fx.preset ?? 'turn';
  const sideRight = fx.side === 'right' ? true : fx.side === 'left' ? false : !fx.flipX;
  const dir = sideRight ? 1 : -1;
  const jx = steppedJitter(71, frame, 3) * 3.5;
  const jy = steppedJitter(97, frame, 3) * 3.5;
  const markX = (preset === 'shock' ? baseX : baseX + dir * Math.max(95, hRef * 0.16)) + jx;
  const markY = (preset === 'shock' ? Math.max(60, footY - hRef * 1.02) : preset === 'puff' ? footY - hRef * 0.86 : footY - hRef * 0.56) + jy;
  const driftX = preset === 'dash' ? -dir * Math.min(24, local * 1.1) : preset === 'puff' ? dir * Math.min(18, local * 0.8) : 0;

  return <div style={{
    position: 'absolute', left: markX - 60, top: markY - 60, width: 120, height: 120,
    zIndex: fx.z ?? 9500, pointerEvents: 'none', opacity: fadeOut,
    transform: `translateX(${driftX}px) scale(${pop})`, transformOrigin: '50% 50%',
  }}>
    <svg width={120} height={120} viewBox="0 0 120 120" style={{ overflow: 'visible' }}>
      {preset === 'turn' && (
        <g transform={sideRight ? '' : 'translate(120,0) scale(-1,1)'} fill="none" strokeLinecap="round">
          <path d="M 32 22 C 56 42, 56 78, 32 98" stroke="#18181b" strokeWidth={11} />
          <path d="M 32 22 C 56 42, 56 78, 32 98" stroke="#ffffff" strokeWidth={5.5} />
          <path d="M 56 32 C 74 48, 74 72, 56 88" stroke="#18181b" strokeWidth={9.5} />
          <path d="M 56 32 C 74 48, 74 72, 56 88" stroke="#ffffff" strokeWidth={4.5} />
        </g>
      )}
      {preset === 'shock' && (
        <g fill="none" strokeLinecap="round">
          <line x1={60} y1={14} x2={60} y2={48} stroke="#18181b" strokeWidth={12} />
          <line x1={60} y1={14} x2={60} y2={48} stroke="#fde047" strokeWidth={6} />
          <line x1={26} y1={24} x2={42} y2={52} stroke="#18181b" strokeWidth={11} />
          <line x1={26} y1={24} x2={42} y2={52} stroke="#fde047" strokeWidth={5.5} />
          <line x1={94} y1={24} x2={78} y2={52} stroke="#18181b" strokeWidth={11} />
          <line x1={94} y1={24} x2={78} y2={52} stroke="#fde047" strokeWidth={5.5} />
        </g>
      )}
      {preset === 'puff' && (
        <g transform={sideRight ? '' : 'translate(120,0) scale(-1,1)'}>
          <path d="M 24 66 Q 42 54, 58 60 Q 72 48, 86 58 Q 98 66, 88 78 Q 74 86, 58 78 Q 40 82, 24 66 Z" fill="#ffffff" stroke="#18181b" strokeWidth={5} strokeLinejoin="round" />
          <path d="M 10 62 L 22 62 M 8 72 L 20 70" stroke="#18181b" strokeWidth={4.5} strokeLinecap="round" />
        </g>
      )}
      {preset === 'spark' && (
        <g>
          <path d="M 58 18 L 65 45 L 92 52 L 65 59 L 58 86 L 51 59 L 24 52 L 51 45 Z" fill="#fde047" stroke="#18181b" strokeWidth={5} strokeLinejoin="round" />
          <path d="M 22 18 L 25 28 L 35 31 L 25 34 L 22 44 L 19 34 L 9 31 L 19 28 Z" fill="#ffffff" stroke="#18181b" strokeWidth={3.5} strokeLinejoin="round" />
        </g>
      )}
      {preset === 'dash' && (
        <g transform={sideRight ? '' : 'translate(120,0) scale(-1,1)'} fill="none" strokeLinecap="round">
          <line x1={18} y1={34} x2={92} y2={34} stroke="#18181b" strokeWidth={10} />
          <line x1={18} y1={34} x2={92} y2={34} stroke="#ffffff" strokeWidth={5} />
          <line x1={32} y1={58} x2={106} y2={58} stroke="#18181b" strokeWidth={11} />
          <line x1={32} y1={58} x2={106} y2={58} stroke="#ffffff" strokeWidth={5.5} />
          <line x1={12} y1={82} x2={78} y2={82} stroke="#18181b" strokeWidth={9.5} />
          <line x1={12} y1={82} x2={78} y2={82} stroke="#ffffff" strokeWidth={4.5} />
        </g>
      )}
    </svg>
  </div>;
}

/** Douyin-style bold Pop-Art exclamation / emphasis text with thick ink outline and spring slam. */
export function PopTextOverlay({ fx, frame }: { fx: any; frame: number }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = spring({ frame: local, fps, durationInFrames: 10, config: { damping: 9, stiffness: 300, mass: 0.5 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  const colorMap: Record<string, { fill: string; sub: string }> = {
    gold: { fill: '#fde047', sub: '#ffffff' },
    crimson: { fill: '#f87171', sub: '#fef2f2' },
    cyan: { fill: '#38bdf8', sub: '#f0f9ff' },
    white: { fill: '#ffffff', sub: '#fde047' },
  };
  const pal = colorMap[fx.color ?? 'gold'] ?? colorMap.gold;
  const posMap: Record<string, React.CSSProperties> = {
    'top-left': { left: 86, top: 88, textAlign: 'left' },
    'top-right': { right: 86, top: 88, textAlign: 'right' },
    'center': { left: 160, right: 160, top: 120, textAlign: 'center' },
    'bottom-left': { left: 86, bottom: 165, textAlign: 'left' },
    'bottom-right': { right: 86, bottom: 165, textAlign: 'right' },
  };
  const pos = (Number.isFinite(fx.x) && Number.isFinite(fx.y))
    ? { left: fx.x, top: fx.y, textAlign: 'left' as const }
    : (posMap[fx.at ?? 'top-right'] ?? posMap['top-right']);
  const popPreset = fx.typography === 'v2' ? getTypographyPreset('popText') : null;
  return <div style={{
    position: 'absolute', ...pos, zIndex: fx.z ?? 9600, pointerEvents: 'none', opacity: fadeOut,
    transform: `scale(${(0.75 + pop * 0.25).toFixed(4)}) rotate(${fx.rotate ?? -6}deg)`,
    transformOrigin: '50% 50%',
  }}>
    <div style={{
      fontFamily: popPreset ? popPreset.fontFamily : VIETNAMESE_DISPLAY_FONT, fontWeight: popPreset ? popPreset.fontWeight : 900, fontSize: popPreset ? popPreset.fontSize : 78, lineHeight: popPreset ? popPreset.lineHeight : 1.08,
      color: pal.fill, WebkitTextStroke: '14px #0f172a', paintOrder: 'stroke fill',
      filter: 'drop-shadow(6px 7px 0 #0f172a)', letterSpacing: '0.02em',
    }}>{fx.text}</div>
    {fx.subtext && <div style={{
      marginTop: 6, fontFamily: popPreset ? popPreset.fontFamily : VIETNAMESE_DISPLAY_FONT, fontWeight: popPreset?.subFontWeight ?? 800, fontSize: popPreset?.subFontSize ?? 36,
      color: pal.sub, WebkitTextStroke: '8px #0f172a', paintOrder: 'stroke fill',
      filter: 'drop-shadow(4px 4px 0 #0f172a)',
    }}>{fx.subtext}</div>}
  </div>;
}

/** Renders pre-bundled vector anime VFX using @remotion/lottie synced to Remotion frame timeline. */
export function LottieFxOverlay({ fx }: { fx: any }) {
  const dur = Math.max(1, fx.to - fx.from);
  const size = fx.size ?? 720;
  const data = React.useMemo(() => getLottiePresetData(fx.preset), [fx.preset]);
  return <Sequence from={fx.from} durationInFrames={dur} layout="none">
    <div style={{
      position: 'absolute', left: (fx.x ?? 960) - size / 2, top: (fx.y ?? 480) - size / 2,
      width: size, height: size, zIndex: fx.z ?? 8750, pointerEvents: 'none',
    }}>
      <Lottie animationData={data} renderer="svg" style={{ width: '100%', height: '100%' }} />
    </div>
  </Sequence>;
}

/** CSS lower-body clip rules for actors seated/standing behind foreground props (tables, counters). */
export function ActorClipStyleOverlay({ clips }: { clips: any[] }) {
  if (!clips.length) return null;
  const rules = clips.map(c => `[data-edit-id="${escapeAttr(c.layerId)}"] { clip-path: inset(0 0 ${Number(c.clipBottomPct ?? 0).toFixed(2)}% 0); }`);
  return <style>{rules.join('\n')}</style>;
}
