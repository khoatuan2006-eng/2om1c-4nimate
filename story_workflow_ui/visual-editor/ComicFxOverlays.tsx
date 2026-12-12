// Modular Motion-Comic Overlays & Panel Renderer for CreatedScene.tsx.
// Integrates patterns adapted from open-source Remotion toolkits:
//   - Ashad001/remotion-transitions (MIT): glitch-slam, diagonal-wipe, energy-burst, shutter
//   - reactvideoeditor/remotion-templates: film-burn, glitch-text, letterbox-reveal, decaying shake
//   - ye1683/last-row-monsters-motion-comic-kit (MIT): halftone, portal-glow, debris PaperParticles, spring SoundWords, DoF layer focus
//   - rough-stuff/rough (inspiration): deterministic hand-drawn SVG double-ink panel strokes (sketchyRectPaths)
// IMPORTANT: Keep 100% browser-safe & free of staticFile/<Img>/<Audio> so composition-media scoping remains exact.
import { SoftTitle } from './SoftTitle';
import React from 'react';
import { Sequence, interpolate, spring, useVideoConfig } from 'remotion';
import { Lottie } from '@remotion/lottie';
import { getLottiePresetData } from './lottie-presets.mjs';
import { valueAt } from './model.mjs';
import { parallaxMatrix } from './parallax.mjs';
import { swarmPaths } from './bug-swarm.mjs';
import { multiply, worldMatrix } from './scene-graph.mjs';
import { getTypographyPreset, measureTextBox, panelTypographyRole } from './typography/index.mjs';
import {
  AURA_PRESETS,
  LINE_PRESETS,
  FLASH_COLORS,
  MOOD_PRESETS,
  PARTICLE_PRESETS,
  IMPACT_COLORS,
  SFX_STYLES,
  CUT_TRANSITION_DEFAULTS,
  FILM_BURN_PRESETS,
  IMPACT_FRAME_STYLES,
  LIGHTING_PRESETS,
  steppedJitter,
  auraEnvelope,
  sketchyRectPaths,
  gradeFilterString,
  focusRackProgress,
  eyeCutProgress,
  reactionCornerProgress,
  FOREGROUND_PARALLAX,
  TITLE_CARD_THEMES,
  SLASH_WAVE_COLORS,
  beatPulseEnvelope,
  activeCaptionWordIndex,
  SIGNATURE_FX_PRESETS,
} from './fx-presets.mjs';

const VIETNAMESE_DISPLAY_FONT = '"System Vietnamese", "Segoe UI", Arial, sans-serif';

const CLAMP = { extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const };

function hash01(seed: number) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function escapeAttr(val: string) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function AuraOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const preset = (AURA_PRESETS as any)[fx.preset] ?? AURA_PRESETS.power;
  const local = frame - fx.from, dur = Math.max(1, fx.to - fx.from);
  let dx = 0, dy = 0, sRatio = 1, layerOpacity = 1;
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  if (layer) {
    const v = valueAt(layer, frame);
    dx = (v.x ?? 0) - (layer.base?.x ?? 0);
    dy = (v.y ?? 0) - (layer.base?.y ?? 0);
    if (layer.base?.scale) sRatio = (v.scale ?? layer.base.scale) / layer.base.scale;
    layerOpacity = v.opacity ?? 1;
  }
  const env = auraEnvelope(local, dur) * (fx.intensity ?? 1) * layerOpacity;
  const jx = steppedJitter(11, frame, preset.step) * 7;
  const jy = steppedJitter(23, frame, preset.step) * 5;
  const sc = (1 + steppedJitter(37, frame, preset.step) * 0.055) * sRatio;
  const w = Math.round((fx.height ?? 750) * 0.76), h = Math.round((fx.height ?? 750) * 1.10);
  const left = Math.round((fx.x ?? 960) + dx - w / 2 + jx), top = Math.round((fx.y ?? 960) + dy - h + 32 + jy);

  if(fx.style==='ink'){
    const INK_PALETTES:Record<string,{outer:string;inner:string;ink:string}>={
      rage:{outer:'#d9382e',inner:'#f26b3a',ink:'#0f1014'},
      cyan:{outer:'#2a8bc7',inner:'#7cc4eb',ink:'#0f1014'},
      dark:{outer:'#5b21b6',inner:'#8b5cf6',ink:'#0f1014'},
      power:{outer:'#d97706',inner:'#f5b971',ink:'#0f1014'},
    };
    const pal=INK_PALETTES[fx.preset]??INK_PALETTES.rage;
    const iw=Math.round(Math.min(1080,Math.max(520,(fx.height??750)*0.94)));
    const ih=Math.round(Math.min(1180,Math.max(640,(fx.height??750)*1.08)));
    const ileft=Math.round((fx.x??960)+dx-iw/2),itop=Math.round(Math.min(1140,(fx.y??960)+dy)-ih+24);
    const stepF=4;
    const j=(s:number,amp:number)=>steppedJitter(s,frame,stepF)*amp;
    const midX=iw*0.5,baseY=ih*0.92;
    const leftLicks=[
      `M ${midX-iw*0.06} ${baseY} C ${midX-iw*0.26} ${ih*0.78}, ${midX-iw*0.36} ${ih*0.52}, ${midX-iw*0.31+j(4101,10)} ${ih*0.28+j(4102,10)} Q ${midX-iw*0.20} ${ih*0.42}, ${midX-iw*0.18} ${ih*0.56} C ${midX-iw*0.14} ${ih*0.36}, ${midX-iw*0.08} ${ih*0.20}, ${midX-iw*0.02+j(4103,8)} ${ih*0.10+j(4104,10)} Q ${midX+iw*0.04} ${ih*0.34}, ${midX+iw*0.02} ${baseY} Z`,
      `M ${midX-iw*0.14} ${baseY-24} C ${midX-iw*0.40} ${ih*0.66}, ${midX-iw*0.46} ${ih*0.46}, ${midX-iw*0.42+j(4105,12)} ${ih*0.34+j(4106,12)} Q ${midX-iw*0.28} ${ih*0.48}, ${midX-iw*0.24} ${ih*0.68} Z`,
    ];
    const rightLicks=[
      `M ${midX+iw*0.06} ${baseY} C ${midX+iw*0.28} ${ih*0.76}, ${midX+iw*0.38} ${ih*0.48}, ${midX+iw*0.33+j(4107,10)} ${ih*0.24+j(4108,10)} Q ${midX+iw*0.21} ${ih*0.40}, ${midX+iw*0.18} ${ih*0.56} C ${midX+iw*0.14} ${ih*0.34}, ${midX+iw*0.08} ${ih*0.22}, ${midX+iw*0.03+j(4109,8)} ${ih*0.12+j(4110,10)} Q ${midX-iw*0.02} ${ih*0.36}, ${midX-iw*0.02} ${baseY} Z`,
      `M ${midX+iw*0.14} ${baseY-24} C ${midX+iw*0.42} ${ih*0.66}, ${midX+iw*0.48} ${ih*0.44}, ${midX+iw*0.43+j(4111,12)} ${ih*0.32+j(4112,12)} Q ${midX+iw*0.28} ${ih*0.48}, ${midX+iw*0.24} ${ih*0.68} Z`,
    ];
    const innerLick=`M ${midX-iw*0.14} ${baseY-16} Q ${midX-iw*0.20} ${ih*0.54}, ${midX-iw*0.08+j(4113,8)} ${ih*0.34+j(4114,8)} Q ${midX} ${ih*0.48}, ${midX+iw*0.12+j(4115,8)} ${ih*0.36+j(4116,8)} Q ${midX+iw*0.22} ${ih*0.56}, ${midX+iw*0.14} ${baseY-16} Z`;
    const drops=[
      {cx:midX-iw*0.34+j(4120,8),cy:ih*0.18+j(4121,10),r:14,rot:-26},
      {cx:midX+iw*0.36+j(4122,8),cy:ih*0.20+j(4123,10),r:16,rot:24},
      {cx:midX+iw*0.02+j(4124,6),cy:ih*0.07+j(4125,8),r:11,rot:6},
    ];
    return <div style={{position:'absolute',left:ileft,top:itop,width:iw,height:ih,zIndex:fx.z??95,pointerEvents:'none',opacity:Math.min(1,env),transform:`scale(${sRatio})`,transformOrigin:'50% 85%'}}>
      <svg width={iw} height={ih} viewBox={`0 0 ${iw} ${ih}`} style={{overflow:'visible'}}>
        {[...leftLicks,...rightLicks].map((d,i)=><path key={i} d={d} fill={pal.outer} stroke={pal.ink} strokeWidth={6.5} strokeLinejoin="round" strokeLinecap="round"/>)}
        <path d={innerLick} fill={pal.inner} stroke={pal.ink} strokeWidth={5} strokeLinejoin="round"/>
        {drops.map((dr,i)=><path key={i} d={`M 0 ${-dr.r*1.5} Q ${dr.r} 0 0 ${dr.r} Q ${-dr.r} 0 0 ${-dr.r*1.5} Z`} transform={`translate(${dr.cx.toFixed(1)},${dr.cy.toFixed(1)}) rotate(${dr.rot})`} fill={pal.outer} stroke={pal.ink} strokeWidth={4.5} strokeLinejoin="round"/>)}
      </svg>
    </div>;
  }

  if (fx.style === 'cel') {
    const cw = Math.round(Math.min(1100, Math.max(460, (fx.height ?? 750) * 0.92)));
    const ch = Math.round(Math.min(1180, Math.max(580, (fx.height ?? 750) * 1.04)));
    const cleft = Math.round((fx.x ?? 960) + dx - cw / 2), ctop = Math.round((fx.y ?? 960) + dy - ch + 36);
    const stepF = 3;
    const wispSeeds = [-0.88, -0.62, -0.38, 0.38, 0.62, 0.88];
    const wisps = wispSeeds.map((sideRatio, i) => {
      const side = sideRatio < 0 ? -1 : 1;
      const rank = Math.abs(sideRatio);
      const bx = cw / 2 + side * cw * (0.17 + rank * 0.18) + steppedJitter(910 + i, frame, stepF) * 10;
      const by = ch * (0.74 - rank * 0.14);
      const wh = ch * (0.30 + 0.16 * ((i + 1) % 2)) + steppedJitter(940 + i, frame, stepF) * 22;
      const tipX = bx + side * (16 + rank * 12) + steppedJitter(970 + i, frame, stepF) * 14;
      const tipY = Math.max(14, by - wh);
      const midX = bx + side * (54 + rank * 34) + steppedJitter(990 + i, frame, stepF) * 12;
      const midY = by - wh * 0.52;
      const d = `M ${bx} ${by} Q ${midX} ${midY} ${tipX} ${tipY} Q ${bx + side * 14} ${midY + 16} ${bx - side * 18} ${by - 8} Z`;
      const coreD = `M ${bx} ${by - 6} Q ${midX - side * 10} ${midY} ${tipX - side * 4} ${tipY + 18} Q ${bx + side * 2} ${midY + 18} ${bx - side * 8} ${by - 10} Z`;
      return { d, coreD };
    });
    const shards = Array.from({ length: 8 }, (_, i) => {
      const speed = 0.055 + hash01(1010 + i) * 0.04;
      const ph = (local * speed + hash01(1040 + i)) % 1;
      const side = i % 2 === 0 ? -1 : 1;
      const sx = cw * (0.5 + side * (0.24 + hash01(1070 + i) * 0.22)) + steppedJitter(1090 + i, frame, stepF) * 6;
      const sy = ch * 0.88 - ph * ch * 0.76;
      const sh = 24 + hash01(1120 + i) * 26;
      const op = Math.sin(ph * Math.PI) * 0.92;
      return { sx, sy, sh, op };
    });
    return <div style={{ position: 'absolute', left: cleft, top: ctop, width: cw, height: ch, zIndex: fx.z ?? 95, pointerEvents: 'none', opacity: Math.min(1, env), transform: `scale(${sRatio})`, transformOrigin: '50% 85%' }}>
      <svg width={cw} height={ch} viewBox={`0 0 ${cw} ${ch}`} style={{ overflow: 'visible' }}>
        <defs>
          <radialGradient id={`cel-aura-${fx.id}`} cx="50%" cy="54%" r="46%">
            <stop offset="0%" stopColor={preset.inner} stopOpacity={0.62} />
            <stop offset="56%" stopColor={preset.outer} stopOpacity={0.44} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
        </defs>
        <ellipse cx={cw / 2} cy={ch * 0.54} rx={cw * 0.36} ry={ch * 0.42} fill={`url(#cel-aura-${fx.id})`} />
        {wisps.map((wp, i) => <g key={i}>
          <path d={wp.d} fill={preset.outer} stroke={preset.stroke} strokeWidth={3} strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 10px ${preset.stroke})` }} />
          <path d={wp.coreD} fill={preset.inner} opacity={0.92} />
        </g>)}
        {shards.map((sh, i) => <polygon key={i} points={`${sh.sx},${sh.sy - sh.sh} ${sh.sx + 5},${sh.sy} ${sh.sx},${sh.sy + sh.sh * 0.45} ${sh.sx - 5},${sh.sy}`} fill="#ffffff" stroke={preset.stroke} strokeWidth={1.5} opacity={sh.op} />)}
      </svg>
    </div>;
  }

  const flames = Array.from({ length: 7 }, (_, i) => {
    const angle = ((i - 3) / 3) * 0.55;
    const cx = w / 2 + Math.sin(angle) * (w * 0.33) + steppedJitter(100 + i, frame, preset.step) * 14;
    const baseY = h * 0.84 - Math.abs(i - 3) * 12;
    const fh = h * (0.36 + 0.24 * ((i + 1) % 2)) + steppedJitter(200 + i, frame, preset.step) * 26;
    const tipY = Math.max(12, baseY - fh);
    const sway = steppedJitter(250 + i, frame, preset.step) * 18;
    return `M ${cx} ${baseY} C ${cx - 34} ${baseY - fh * 0.25}, ${cx - 24 + sway} ${tipY + fh * 0.35}, ${cx + sway * 0.6} ${tipY} C ${cx + 24 + sway} ${tipY + fh * 0.35}, ${cx + 34} ${baseY - fh * 0.25}, ${cx} ${baseY} Z`;
  });

  const orbs = Array.from({ length: 7 }, (_, i) => {
    const speed = 0.045 + hash01(500 + i) * 0.04;
    const phase = (local * speed + hash01(550 + i)) % 1;
    const ox = w * (0.24 + hash01(580 + i) * 0.52) + Math.sin(local * 0.22 + i) * 12;
    const oy = h * 0.86 - phase * h * 0.76;
    const r = 4 + hash01(600 + i) * 5;
    const op = Math.sin(phase * Math.PI) * 0.85;
    return { ox, oy, r, op };
  });

  return <div style={{ position: 'absolute', left, top, width: w, height: h, zIndex: fx.z ?? 95, pointerEvents: 'none', opacity: Math.min(1, env), transform: `scale(${sc})`, transformOrigin: '50% 85%' }}>
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: 'visible' }}>
      <defs>
        <radialGradient id={`aura-g-${fx.id}`} cx="50%" cy="60%" r="52%">
          <stop offset="0%" stopColor={preset.inner} />
          <stop offset="55%" stopColor={preset.outer} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <ellipse cx={w / 2} cy={h * 0.56} rx={w * 0.50} ry={h * 0.46} fill={`url(#aura-g-${fx.id})`} />
      <g style={{ filter: 'blur(3px)' }}>
        {flames.map((d, i) => <path key={i} d={d} fill={preset.core} stroke={preset.stroke} strokeOpacity={0.55} strokeWidth={2.5} />)}
      </g>
      {orbs.map((o, i) => <circle key={i} cx={o.ox} cy={o.oy} r={o.r} fill={preset.inner} opacity={o.op} />)}
    </svg>
  </div>;
}

export function LinesOverlay({ fx, frame }: { fx: any; frame: number }) {
  const preset = (LINE_PRESETS as any)[fx.preset] ?? LINE_PRESETS.focus;
  const color = fx.color ?? preset.color;
  if (preset.kind === 'speed-horiz') {
    const half = Math.floor(preset.rays / 2);
    const streaks = Array.from({ length: preset.rays }, (_, i) => {
      const isTop = i < half;
      const lane = isTop ? i : i - half;
      const yBase = isTop ? (24 + lane * (220 / Math.max(1, half))) : (760 + lane * (240 / Math.max(1, preset.rays - half)));
      const y = yBase + steppedJitter(700 + i, frame, preset.step) * 10;
      const len = 260 + hash01(730 + i) * 460;
      const span = 1920 + len;
      const shift = ((frame * 58 * (0.8 + hash01(760 + i) * 0.5)) + hash01(790 + i) * span) % span;
      const x1 = 1920 - shift;
      const w = preset.strokeWidth * (0.65 + 0.6 * hash01(810 + i));
      return { x1, x2: x1 + len, y, w };
    });
    return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8500, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
      {streaks.map((s, i) => <line key={i} x1={s.x1} y1={s.y} x2={s.x2} y2={s.y} stroke={color} strokeWidth={s.w} strokeLinecap="round" />)}
    </svg>;
  }
  const jitterAngle = steppedJitter(41, frame, preset.step) * 6;
  const cx = 960, cy = 540, outerR = 1180;
  const rays = Array.from({ length: preset.rays }, (_, i) => {
    const a = ((i / preset.rays) * 360 + jitterAngle) * Math.PI / 180;
    const rIn = preset.innerRadius + steppedJitter(300 + i, frame, preset.step) * 70;
    return { x1: cx + Math.cos(a) * rIn, y1: cy + Math.sin(a) * rIn, x2: cx + Math.cos(a) * outerR, y2: cy + Math.sin(a) * outerR, w: preset.strokeWidth * (0.7 + 0.6 * Math.abs(steppedJitter(400 + i, frame, preset.step))) };
  });
  return <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8500, pointerEvents: 'none', opacity: fx.opacity ?? 1 }}>
    {rays.map((r, i) => <line key={i} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} stroke={color} strokeWidth={r.w} strokeLinecap="round" />)}
  </svg>;
}

/** During a dissolve the page holds two cuts: keep a style rule on the cut that owns it ('out' = the fading copy, 'live' = the new cut). */
const sideSelector = (fx: any, selector: string) => fx.side === 'out' ? `[data-dissolve] ${selector}` : fx.side === 'live' ? `${selector}:not([data-dissolve] *)` : selector;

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

/** Hand-drawn anime reaction emote (`shock` | `question` | `anger` | `sweat` | `spark` | `silence`) beside speaker head. */
export function EmoteOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = spring({ frame: local, fps, durationInFrames: 12, config: { damping: 9, stiffness: 260, mass: 0.55 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  let dx = 0, dy = 0;
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  if (layer) {
    const v = valueAt(layer, frame);
    dx = (v.x ?? 0) - (layer.base?.x ?? 0);
    dy = (v.y ?? 0) - (layer.base?.y ?? 0);
  }
  const hRef = fx.height ?? 750;
  const sideDist = Math.max(115, Math.round(hRef * 0.18));
  const baseX = (fx.x ?? 960) + dx;
  const headY = Math.max(76, Math.round((fx.y ?? 960) + dy - hRef * 0.90));
  const autoRight = fx.side === 'right' ? true : fx.side === 'left' ? false : baseX < 1500;
  const ex = Math.round(Math.max(68, Math.min(1852, baseX + (autoRight ? sideDist : -sideDist))));
  const preset = fx.preset ?? 'shock';
  const tilt = autoRight ? 8 : -8;
  const pulse = 1 + Math.sin(local * 0.35) * 0.06;

  return <div style={{
    position: 'absolute', left: ex - 38, top: headY - 38, width: 76, height: 76, zIndex: fx.z ?? 9100,
    pointerEvents: 'none', opacity: fadeOut,
    transform: `scale(${pop * pulse}) rotate(${preset === 'anger' || preset === 'sweat' ? 0 : tilt}deg)`,
    transformOrigin: '50% 80%',
    filter: 'drop-shadow(2px 3px 0 rgba(15,23,42,0.85))',
  }}>
    <svg width={76} height={76} viewBox="0 0 76 76" style={{ overflow: 'visible' }}>
      {preset === 'shock' && (
        <g>
          <path d="M 32 10 L 44 10 L 41 44 L 35 44 Z" fill="#facc15" stroke="#18181b" strokeWidth={4} strokeLinejoin="round" />
          <circle cx="38" cy="57" r="6" fill="#ef4444" stroke="#18181b" strokeWidth={4} />
          <line x1="16" y1="18" x2="23" y2="23" stroke="#ef4444" strokeWidth={4} strokeLinecap="round" />
          <line x1="60" y1="18" x2="53" y2="23" stroke="#ef4444" strokeWidth={4} strokeLinecap="round" />
        </g>
      )}
      {preset === 'question' && (
        <g>
          <path d="M 25 24 C 25 11, 51 11, 51 24 C 51 33, 38 34, 38 44" fill="none" stroke="#18181b" strokeWidth={11} strokeLinecap="round" />
          <path d="M 25 24 C 25 11, 51 11, 51 24 C 51 33, 38 34, 38 44" fill="none" stroke="#38bdf8" strokeWidth={5.5} strokeLinecap="round" />
          <circle cx="38" cy="58" r="5.5" fill="#38bdf8" stroke="#18181b" strokeWidth={3.8} />
        </g>
      )}
      {preset === 'anger' && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 20 30 Q 32 30 32 18 M 56 30 Q 44 30 44 18 M 20 46 Q 32 46 32 58 M 56 46 Q 44 46 44 58" stroke="#18181b" strokeWidth={9.5} />
          <path d="M 20 30 Q 32 30 32 18 M 56 30 Q 44 30 44 18 M 20 46 Q 32 46 32 58 M 56 46 Q 44 46 44 58" stroke="#ef4444" strokeWidth={4.8} />
        </g>
      )}
      {preset === 'sweat' && (
        <g style={{ transform: `translateY(${Math.min(12, local * 0.35)}px)` }}>
          <path d="M 38 10 C 38 10, 56 34, 56 47 C 56 58, 48 65, 38 65 C 28 65, 20 58, 20 47 C 20 34, 38 10, 38 10 Z" fill="#7dd3fc" stroke="#18181b" strokeWidth={4.2} strokeLinejoin="round" />
          <ellipse cx="32" cy="46" rx="3.5" ry="7" fill="#ffffff" opacity={0.88} transform="rotate(-14 32 46)" />
        </g>
      )}
      {preset === 'spark' && (
        <g>
          <path d="M 38 8 L 44 30 L 66 36 L 44 42 L 38 64 L 32 42 L 10 36 L 32 30 Z" fill="#fde047" stroke="#18181b" strokeWidth={4} strokeLinejoin="round" />
          <path d="M 59 10 L 61 17 L 68 19 L 61 21 L 59 28 L 57 21 L 50 19 L 57 17 Z" fill="#ffffff" stroke="#18181b" strokeWidth={2.5} strokeLinejoin="round" />
        </g>
      )}
      {preset === 'silence' && (
        <g>
          <rect x="8" y="20" width="60" height="34" rx="16" fill="#fffdf5" stroke="#18181b" strokeWidth={4} />
          {[0, 1, 2].map(di => <circle key={di} cx={24 + di * 14} cy={37} r={3.8} fill="#18181b" opacity={(Math.floor(local / 6) % 3) >= di ? 1 : 0.25} />)}
        </g>
      )}
    </svg>
  </div>;
}

/** Deterministic jagged starburst polygon points for manga SHOUT bubble borders. */
function shoutBubblePoints(w: number, h: number, seed = 7) {
  const pts: string[] = [];
  const xStep = 72, yStep = 44;
  const push = (x: number, y: number) => pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  const amp = (i: number) => 10 + Math.round(hash01(seed * 31 + i) * 9);
  let idx = 0;
  for (let x = 14; x < w - 14; x += xStep) {
    push(x, -4);
    push(Math.min(w - 10, x + xStep * 0.5), -amp(idx++));
  }
  push(w + 4, 10);
  for (let y = 22; y < h - 16; y += yStep) {
    push(w + amp(idx++), y);
    push(w + 2, Math.min(h - 8, y + yStep * 0.5));
  }
  push(w - 8, h + 4);
  for (let x = w - 24; x > 16; x -= xStep) {
    push(x, h + amp(idx++));
    push(Math.max(10, x - xStep * 0.5), h + 2);
  }
  push(-4, h - 10);
  for (let y = h - 24; y > 16; y -= yStep) {
    push(-amp(idx++), y);
    push(-2, Math.max(10, y - yStep * 0.5));
  }
  return pts.join(' ');
}

/** Smooth scalloped anime thought-cloud SVG path around `(0..w, 0..h)`. */
function thoughtCloudPath(w: number, h: number) {
  const rx = Math.round(w), ry = Math.round(h);
  const topSteps = Math.max(4, Math.round(rx / 78)), sideSteps = Math.max(2, Math.round(ry / 56));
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

/** Hand-drawn / HUD panel body rendered inside CreatedScene's EditDiv('story-panel'). */
export function ComicPanelBox({ panel, frame }: { panel: any; frame: number }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - panel.from);
  const dur = Math.max(1, panel.to - panel.from);
  const pop = spring({ frame: local, fps, durationInFrames: panel.style === 'speech' ? 5 : 10, config: { damping: 12, stiffness: 320, mass: 0.68 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  const style = panel.style ?? 'system';

  if (style === 'comic' || style === 'speech') {
    const boxW = panel.width ?? 880;
    const variant = panel.variant ?? 'normal';
    const isShout = style === 'speech' && variant === 'shout';
    const isThought = style === 'speech' && variant === 'thought';
    const isWhisper = style === 'speech' && variant === 'whisper';
    const isV2 = panel.typography === 'v2';
    const v2Preset = isV2 ? getTypographyPreset(panelTypographyRole(style, variant)) : null;
    const hPad = isV2 && v2Preset ? v2Preset.padX * 2 : (isThought ? 72 : isShout ? 64 : 52);
    const titleH = panel.title && style !== 'speech' ? 52 : 0;
    const v2Box = isV2 ? measureTextBox(panel.text ?? '', { role: panelTypographyRole(style, variant), maxWidth: Math.max(80, boxW - hPad) }) : null;
    const estH = v2Box
      ? Math.max(96, v2Box.height + (panel.title && style !== 'speech' ? 66 : 0))
      : Math.max(96, titleH + (isThought ? 48 : 44) + Math.max(1, Math.ceil((panel.text?.length ?? 12) / Math.max(16, (boxW - hPad) / 18.5))) * 48);
    const [p1, p2] = sketchyRectPaths(boxW, estH, 5, panel.seed ?? 11);

    // Compute speaker-anchored tail geometry relative to the bubble box (kept compact outside faces)
    let edge: 'bottom' | 'left' | 'right' = 'bottom';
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

    const bubbleFill = variant === 'shout' ? '#fffbeb' : isWhisper ? '#f1f5f9' : '#fffdf7';
    const renderTail = () => {
      if (style !== 'speech' || panel.noTail === true) return null;
      if (variant === 'thought' || isWhisper) {
        const sx = edge === 'right' ? boxW + 6 : edge === 'left' ? -6 : tailAnchor;
        const sy = edge === 'bottom' ? estH + 4 : estH * 0.68;
        return <svg width={1} height={1} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          {[0.25, 0.58, 0.88].map((t, i) => {
            const r = i === 0 ? 10 : i === 1 ? 7 : 4.5;
            return <circle key={i} cx={sx + dx * t} cy={sy + dy * t} r={r} fill={bubbleFill} stroke="#475569" strokeWidth={isWhisper ? 2.5 : 3.5} strokeDasharray={isWhisper ? '4 3' : undefined} />;
          })}
        </svg>;
      }
      if (edge === 'right') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        return <svg width={1} height={1} style={{ position: 'absolute', left: boxW - 4, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <path d={`M 0 ${y0} L ${dx} ${(y0 + y1) / 2 + dy} L 0 ${y1} Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
          <line x1={0} y1={y0 + 2} x2={0} y2={y1 - 2} stroke={bubbleFill} strokeWidth={6} />
        </svg>;
      }
      if (edge === 'left') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        return <svg width={1} height={1} style={{ position: 'absolute', left: 4, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <path d={`M 0 ${y0} L ${dx} ${(y0 + y1) / 2 + dy} L 0 ${y1} Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
          <line x1={0} y1={y0 + 2} x2={0} y2={y1 - 2} stroke={bubbleFill} strokeWidth={6} />
        </svg>;
      }
      return <svg width={1} height={1} style={{ position: 'absolute', left: tailAnchor, top: '100%', overflow: 'visible', pointerEvents: 'none' }}>
        <path d={`M -12 -3 L ${dx} ${dy} L 14 -3 Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
        <line x1={-10} y1={-3} x2={12} y2={-3} stroke={bubbleFill} strokeWidth={7} />
      </svg>;
    };

    const bg = isThought || isShout ? 'transparent' : isWhisper ? 'rgba(241,245,249,0.95)' : 'rgba(255,253,245,0.97)';
    const boxShadow = isThought || isShout ? 'none' : isWhisper ? '4px 5px 0 rgba(71,85,105,0.45)' : style === 'speech' ? `7px 8px 0 ${panel.speakerColor ?? 'rgba(23,36,43,0.88)'}` : '10px 12px 0 rgba(23,36,43,0.90)';
    const filterCss = isShout ? `drop-shadow(7px 8px 0 ${panel.speakerColor ?? 'rgba(220,38,38,0.82)'})` : isThought ? 'drop-shadow(5px 6px 0 rgba(23,36,43,0.72))' : undefined;
    const progress = Math.max(0, Math.min(0.999999, local / dur));
    const speechText = String(panel.text ?? '');
    const activeIdx = style === 'speech' && panel.highlightWords === true ? activeCaptionWordIndex(speechText, progress) : -1;
    const speechWords = activeIdx >= 0 ? speechText.split(' ') : null;

    return <div style={{
      position: 'relative',
      padding: isV2 && v2Preset ? `${v2Preset.padY}px ${v2Preset.padX}px` : (isThought ? '24px 36px' : isShout ? '22px 32px' : style === 'speech' ? '20px 28px' : '28px 36px'),
      background: bg,
      color: isWhisper ? '#334155' : '#17242b',
      ...(isV2 && v2Preset ? { fontFamily: v2Preset.fontFamily } : {}),
      fontSize: isV2 && v2Preset ? v2Preset.fontSize : (style === 'speech' ? (isShout ? 38 : 36) : 38),
      fontWeight: isV2 && v2Preset ? v2Preset.fontWeight : (isShout ? 800 : isWhisper ? 600 : style === 'speech' ? 700 : 500),
      fontStyle: (isV2 && v2Preset ? v2Preset.italic : isWhisper) ? 'italic' : 'normal',
      lineHeight: isV2 && v2Preset ? v2Preset.lineHeight : 1.34,
      whiteSpace: 'pre-wrap',
      textAlign: 'left',
      opacity: fadeOut,
      transform: `scale(${0.92 + 0.08 * pop})`,
      transformOrigin: '50% 60%',
      boxShadow,
      filter: filterCss,
      borderRadius: isThought ? 34 : isWhisper ? 18 : style === 'speech' ? 14 : 6,
    }}>
      {isShout ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <polygon points={shoutBubblePoints(boxW, estH, panel.seed ?? 11)} fill="#fffbeb" stroke="#18181b" strokeWidth={5.5} strokeLinejoin="round" />
        </svg>
      ) : isThought ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <path d={thoughtCloudPath(boxW, estH)} fill="#f8fafc" stroke="#17242b" strokeWidth={4.8} strokeLinejoin="round" />
        </svg>
      ) : isWhisper ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <rect x={2} y={2} width={Math.max(10, boxW - 4)} height={Math.max(10, estH - 4)} rx={16} fill="none" stroke="#475569" strokeWidth={3.5} strokeDasharray="10 7" />
        </svg>
      ) : (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <path d={p1} fill="none" stroke="#17242b" strokeWidth={5.5} strokeLinejoin="round" />
          <path d={p2} fill="none" stroke="#17242b" strokeWidth={2.5} strokeLinejoin="round" opacity={0.78} />
        </svg>
      )}
      {renderTail()}
      {style === 'speech' && panel.title && (
        <div style={{
          position: 'absolute', top: -18, left: 20, zIndex: 2,
          padding: '2px 12px', borderRadius: 8,
          background: panel.speakerColor ?? '#0f172a', color: '#ffffff',
          border: '2.5px solid #0f172a', fontSize: 20, fontWeight: 800,
          letterSpacing: '0.02em', boxShadow: '2px 3px 0 rgba(15,23,42,0.55)',
        }}>{panel.title}</div>
      )}
      {panel.title && style !== 'speech' && (
        <div style={{ position: 'relative', zIndex: 1, fontSize: 40, fontWeight: 900, color: '#0f172a', marginBottom: 12, borderBottom: '2.5px solid #17242b', paddingBottom: 8 }}>{panel.title}</div>
      )}
      <div style={{ position: 'relative', zIndex: 1 }}>
        {speechWords
          ? speechWords.map((w, wi) => <React.Fragment key={wi}>{wi > 0 ? ' ' : null}<span style={wi <= activeIdx ? { color: isWhisper ? '#1e293b' : '#0f172a' } : { color: isWhisper ? '#64748b' : '#475569' }}>{w}</span></React.Fragment>)
          : panel.text}
      </div>
    </div>;
  }

  // Holographic HUD 'system' panel with minimalist cyan brackets + subtle scanlines + spring
  const sysPreset = panel.typography === 'v2' ? getTypographyPreset('system') : null;
  const corner = (pos: React.CSSProperties, bw: string) => <span style={{ position: 'absolute', width: 20, height: 20, borderColor: '#67e8f9', borderStyle: 'solid', borderWidth: bw, pointerEvents: 'none', ...pos }} />;
  return <div style={{
    position: 'relative', padding: sysPreset ? `${sysPreset.padY}px ${sysPreset.padX}px` : '28px 34px', border: '2px solid rgba(103,232,249,0.58)', borderRadius: 14,
    backgroundColor: 'rgba(4,20,36,0.93)',
    backgroundImage: 'repeating-linear-gradient(0deg, rgba(103,232,249,0.04) 0px, rgba(103,232,249,0.04) 2px, transparent 2px, transparent 6px), linear-gradient(180deg, rgba(6,34,58,0.65), rgba(2,12,24,0.85))',
    color: '#e5fbff', ...(sysPreset ? { fontFamily: sysPreset.fontFamily, fontWeight: sysPreset.fontWeight } : {}), fontSize: sysPreset ? sysPreset.fontSize : 38, lineHeight: sysPreset ? sysPreset.lineHeight : 1.45, whiteSpace: 'pre-wrap', textAlign: 'left',
    opacity: fadeOut, transform: `scale(${0.92 + 0.08 * pop})`, transformOrigin: '50% 50%',
    boxShadow: '0 0 28px rgba(34,211,238,0.22), 0 14px 34px rgba(0,0,0,0.52)',
  }}>
    {corner({ top: -2, left: -2 }, '4px 0 0 4px')}
    {corner({ top: -2, right: -2 }, '4px 4px 0 0')}
    {corner({ bottom: -2, left: -2 }, '0 0 4px 4px')}
    {corner({ bottom: -2, right: -2 }, '0 4px 4px 0')}
    {panel.title && <div style={{ fontSize: 40, fontWeight: 800, color: '#8ff5ff', marginBottom: 14, borderBottom: '1px solid rgba(134,222,236,.38)', paddingBottom: 10, letterSpacing: '0.02em' }}>{panel.title}</div>}
    <div style={{ position: 'relative', zIndex: 1 }}>{panel.text}</div>
  </div>;
}

// ---------------------------------------------------------------------------------------------------------
// Motion-comic polish: ambient grade, contact shadow, focus rack, foreground parallax, eye-cut frame.
// All pure SVG/CSS: the eye-cut image crop itself is rendered by CreatedScene.tsx.
// ---------------------------------------------------------------------------------------------------------
const safeId = (id: string) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
export const gradeFilterId = (fx: any) => `ag-${safeId(fx.id)}`;
function gradeFilterFor(layerId: string, grades?: Map<string, any>) {
  const g = grades?.get(layerId);
  return g ? gradeFilterString(g, g.tint ? gradeFilterId(g) : undefined) : '';
}

/** SVG tint filters + CSS rules for ambient-graded actors whose filter is not already owned by DoF / focus rack. */
export function ActorGradeStyleOverlay({ grades, claimed }: { grades: any[]; claimed: Set<string> }) {
  if (!grades.length) return null;
  const tints = grades.filter(g => g.tint);
  const rules = grades.filter(g => !claimed.has(g.layerId)).map(g => `[data-edit-id="${escapeAttr(g.layerId)}"] { filter: ${gradeFilterString(g, g.tint ? gradeFilterId(g) : undefined)}; }`);
  return <>
    {tints.length > 0 && <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden="true"><defs>
      {tints.map(g => <filter key={g.id} id={gradeFilterId(g)} x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
        <feFlood floodColor={g.tint} result="tintFlood" />
        <feComposite in="tintFlood" in2="SourceAlpha" operator="in" result="tintShape" />
        <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode in="tintShape" /></feMerge>
      </filter>)}
    </defs></svg>}
    {rules.length > 0 && <style>{rules.join('\n')}</style>}
  </>;
}

/** Soft elliptical grounding shadow that follows the actor's feet through camera/parallax and motion. */
export function ContactShadowOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  let cx = fx.x ?? 960, cy = fx.y ?? 960, widthScale = 1, layerOpacity = 1;
  if (layer?.asset) {
    try {
      const m = multiply(parallaxMatrix(doc.layers, fx.layerId, frame), worldMatrix(doc.layers, fx.layerId, frame));
      const fxp = layer.asset.width / 2, fyp = layer.asset.height;
      cx = m[0] * fxp + m[2] * fyp + m[4];
      cy = m[1] * fxp + m[3] * fyp + m[5];
      widthScale = Math.hypot(m[0], m[1]) / (layer.base?.scale || 1);
      layerOpacity = valueAt(layer, frame).opacity ?? 1;
    } catch { }
  }
  const w = Math.max(40, Math.round((fx.height ?? 750) * 0.7 * widthScale)), h = Math.round(w * 0.2);
  const op = Math.max(0, Math.min(1, (fx.opacity ?? 0.34) * (fx.dimmed ? 0.55 : 1) * layerOpacity));
  const gid = `cs-${safeId(fx.id)}`;
  // Drawn as SVG on purpose: library-backed scenes force `background: transparent` on direct <div> children of the scene root.
  return <div style={{ position: 'absolute', left: Math.round(cx - w / 2), top: Math.round(cy - h * 0.62), width: w, height: h, zIndex: fx.z ?? 99, pointerEvents: 'none' }}>
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
      <defs><radialGradient id={gid} cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="#04060c" stopOpacity={op} /><stop offset="50%" stopColor="#04060c" stopOpacity={+(op * 0.62).toFixed(3)} /><stop offset="100%" stopColor="#04060c" stopOpacity={0} /></radialGradient></defs>
      <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={`url(#${gid})`} />
    </svg>
  </div>;
}

/** Gradual DoF hand-off: group A goes soft while group B sharpens within one shot. */
export function FocusRackStyleOverlay({ fx, frame, grades }: { fx: any; frame: number; grades?: Map<string, any> }) {
  const t = focusRackProgress(fx, frame);
  const dim = fx.dim ?? 0.74, sat = fx.saturate ?? 0.82, blur = fx.blur ?? 3.6;
  const rule = (ids: string[], k: number) => ids.map(id => `[data-edit-id="${escapeAttr(id)}"] { filter: blur(${(blur * k).toFixed(2)}px) brightness(${(1 - (1 - dim) * k).toFixed(3)}) saturate(${(1 - (1 - sat) * k).toFixed(3)}) ${gradeFilterFor(id, grades)}; will-change: transform; }`);
  return <style>{[...rule(fx.fromLayerIds ?? [], t), ...rule(fx.toLayerIds ?? [], 1 - t)].join('\n')}</style>;
}

const FG_W = 1920, FG_H = 1080;
/** Near-camera foreground planes (leaves, embers, mist, sunbeams): drift faster than the background camera. */
export function ForegroundOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  let ox = 0, oy = 0, sc = 1;
  const bg = fx.bgLayerId ? doc?.layers?.[fx.bgLayerId] : null;
  if (bg?.camera?.enabled) {
    const v = valueAt({ base: bg.camera.base, keys: bg.camera.keys }, frame);
    sc = 1 + ((v.scale ?? 1) - 1) * FOREGROUND_PARALLAX;
    ox = -(v.x ?? 0) * FOREGROUND_PARALLAX;
    oy = -(v.y ?? 0) * FOREGROUND_PARALLAX;
  }
  const t = frame;
  let art: React.ReactNode = null;
  if (fx.preset === 'leaves-edge') {
    const leaves = Array.from({ length: 14 }, (_, i) => {
      const left = i % 2 === 0;
      const baseX = left ? -40 + hash01(900 + i) * 430 : 1500 + hash01(900 + i) * 460;
      const baseY = -50 + hash01(930 + i) * 300 + (i > 9 ? hash01(960 + i) * 280 : 0);
      const len = 160 + hash01(990 + i) * 190, wid = len * (0.34 + hash01(1020 + i) * 0.12);
      const rot = (left ? 35 : -35) + (hash01(1050 + i) - 0.5) * 70 + Math.sin(t * 0.035 + i) * 3.2;
      const shade = Math.round(14 + hash01(1080 + i) * 26);
      return { x: baseX, y: baseY, len, wid, rot, fill: `rgba(${shade},${shade + 24},${shade + 12},${0.74 + hash01(1110 + i) * 0.2})` };
    });
    art = <g style={{ filter: 'blur(5px)' }}>{leaves.map((l, i) => <g key={i} transform={`translate(${l.x} ${l.y}) rotate(${l.rot})`}>
      <path d={`M 0 0 C ${l.wid} ${-l.len * 0.3}, ${l.wid} ${-l.len * 0.75}, 0 ${-l.len} C ${-l.wid} ${-l.len * 0.75}, ${-l.wid} ${-l.len * 0.3}, 0 0 Z`} fill={l.fill} />
    </g>)}</g>;
  } else if (fx.preset === 'embers-near') {
    const embers = Array.from({ length: 16 }, (_, i) => {
      const speed = 0.8 + hash01(1200 + i) * 1.6, rise = 0.5 + hash01(1230 + i) * 1.1;
      const x = ((hash01(1260 + i) * (FG_W + 300) + t * speed * 2.4) % (FG_W + 300)) - 150 + Math.sin(t * 0.05 + i) * 30;
      const y = FG_H + 80 - ((hash01(1290 + i) * FG_H + t * rise * 2.2) % (FG_H + 160));
      const r = 6 + hash01(1320 + i) * 12;
      const flick = 0.55 + 0.45 * Math.sin(t * 0.3 + i * 2.1);
      return { x, y, r, op: (0.45 + hash01(1350 + i) * 0.4) * flick };
    });
    art = <g style={{ filter: 'blur(2.2px)' }}>{embers.map((e, i) => <g key={i} opacity={e.op}>
      <circle cx={e.x} cy={e.y} r={e.r * 2.6} fill="rgba(251,146,60,0.22)" />
      <circle cx={e.x} cy={e.y} r={e.r} fill="#fdba74" />
    </g>)}</g>;
  } else if (fx.preset === 'mist-low') {
    const banks = Array.from({ length: 4 }, (_, i) => {
      const drift = Math.sin(t * 0.012 + i * 1.7) * 140 + ((t * (0.35 + i * 0.1)) % FG_W) * 0.0;
      return { cx: 300 + i * 480 + drift, cy: 1045 - i % 2 * 35, rx: 620 + i * 40, ry: 105 + i % 2 * 30, op: 0.2 + i % 2 * 0.06 };
    });
    art = <g style={{ filter: 'blur(22px)' }}>{banks.map((b, i) => <ellipse key={i} cx={b.cx} cy={b.cy} rx={b.rx} ry={b.ry} fill={`rgba(226,232,240,${b.op})`} />)}</g>;
  } else if (fx.preset === 'sunbeams') {
    const pulse = 0.78 + 0.22 * Math.sin(t * 0.02);
    const beams = [{ x: 120, w: 150 }, { x: 420, w: 110 }, { x: 760, w: 190 }, { x: 1180, w: 100 }];
    art = <g style={{ filter: 'blur(10px)' }}>
      <defs><linearGradient id={`fg-beam-${safeId(fx.id)}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="rgba(255,244,205,0.34)" /><stop offset="100%" stopColor="rgba(255,244,205,0)" /></linearGradient></defs>
      {beams.map((b, i) => <polygon key={i} points={`${b.x},-60 ${b.x + b.w},-60 ${b.x + b.w + 520},1140 ${b.x + 300},1140`} fill={`url(#fg-beam-${safeId(fx.id)})`} opacity={pulse * (0.7 + 0.3 * Math.sin(t * 0.015 + i))} />)}
    </g>;
  }
  if (!art) return null;
  return <div style={{ position: 'absolute', left: 0, top: 0, width: FG_W, height: FG_H, zIndex: fx.z ?? 8300, pointerEvents: 'none', opacity: fx.opacity ?? 0.9, transformOrigin: '960px 540px', transform: `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${sc.toFixed(4)})` }}>
    <svg width={FG_W} height={FG_H} viewBox={`0 0 ${FG_W} ${FG_H}`} style={{ overflow: 'visible' }}>{art}</svg>
  </div>;
}

export const EYE_CUT_HEIGHT = 136, EYE_CUT_WIDTH = 1100;
export const REACTION_CORNER_WIDTH = 340, REACTION_CORNER_HEIGHT = 260;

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

const CINEMA_SERIF_FONT = 'Cambria, "Constantia", "Times New Roman", serif';

/** Reusable kinetic Vietnamese Title Card / Faction Banner / Chapter Flash / Cinema Poster Title for anime OPs. */
export function TitleCardOverlay({ fx, frame }: { fx: any; frame: number }) {
  const { fps } = useVideoConfig();
  const dur = Math.max(1, fx.to - fx.from);
  const local = Math.max(0, frame - fx.from);
  const style = fx.style ?? 'hero-title';
  const theme = (TITLE_CARD_THEMES as any)[fx.theme] ?? TITLE_CARD_THEMES.crimson;
  const uid = safeId(fx.id);

  if(style==='cinema-title'){
    const fadeOut=dur-local<=10?Math.max(0,(dur-local)/10):1;
    const fadeIn=interpolate(local,[0,14],[0,1],CLAMP);
    const revealPct=interpolate(local,[0,18],[0,100],CLAMP);
    const easeReveal=1-Math.pow(1-revealPct/100,3);
    const subOp=interpolate(local,[10,24],[0,1],CLAMP);
    const breathEm=(local/Math.max(1,dur))*0.025;
    const lines=String(fx.title??'').split(/\n+/).map(s=>s.trim()).filter(Boolean);
    const isLeft=fx.side!=='center'&&fx.side!=='right';
    const isRight=fx.side==='right';
    const containerPos:React.CSSProperties=isLeft
      ?{left:108,bottom:136,textAlign:'left',alignItems:'flex-start'}
      :isRight
        ?{right:108,bottom:136,textAlign:'right',alignItems:'flex-end'}
        :{left:0,right:0,bottom:124,textAlign:'center',alignItems:'center'};
    const mistBg=isLeft
      ?'radial-gradient(ellipse 56% 52% at 22% 82%, rgba(4,6,12,0.84) 0%, rgba(4,6,12,0.46) 54%, transparent 100%)'
      :isRight
        ?'radial-gradient(ellipse 56% 52% at 78% 82%, rgba(4,6,12,0.84) 0%, rgba(4,6,12,0.46) 54%, transparent 100%)'
        :'linear-gradient(to top, rgba(4,6,10,0.84) 0%, rgba(4,6,10,0.52) 32%, transparent 62%)';
    return <div style={{position:'absolute',inset:0,zIndex:fx.z??9350,pointerEvents:'none',opacity:fadeIn*fadeOut}}>
      <div style={{position:'absolute',inset:0,background:mistBg}}/>
      <div style={{
        position:'absolute',...containerPos,
        display:'flex',flexDirection:'column',
        clipPath:`inset(0 ${(100-easeReveal*100).toFixed(1)}% 0 0)`,
      }}>
        {lines.map((ln,i)=>{
          const isAccent=lines.length>1&&i===lines.length-1;
          return <div key={i} style={{
            fontFamily:CINEMA_SERIF_FONT,
            fontSize:isAccent?(isLeft||isRight?114:120):(isLeft||isRight?82:92),
            fontWeight:700,
            lineHeight:1.08,
            letterSpacing:`${(isAccent?0.075:0.105)+breathEm}em`,
            color:isAccent?'#f5b971':'#f7f2e8',
            textShadow:isAccent?'0 5px 22px rgba(2,4,8,0.88)':'0 4px 18px rgba(2,4,8,0.84)',
            userSelect:'none',
          }}>{ln}</div>;
        })}
        {fx.subtitle&&<div style={{
          marginTop:18,display:'flex',alignItems:'center',gap:18,opacity:subOp,
        }}>
          <div style={{width:54,height:1.5,background:'rgba(232,223,208,0.72)'}}/>
          <div style={{
            fontFamily:'"Segoe UI", Arial, sans-serif',
            fontSize:21,fontWeight:600,letterSpacing:'0.22em',textTransform:'uppercase',
            color:'#e8dfd0',textShadow:'0 2px 10px rgba(2,4,8,0.9)',
          }}>{fx.subtitle}</div>
          {!isLeft&&<div style={{width:54,height:1.5,background:'rgba(232,223,208,0.72)'}}/>}
        </div>}
      </div>
    </div>;
  }

  if(style==='cinema-tag'){
    const fadeOut=dur-local<=6?Math.max(0,(dur-local)/6):1;
    const slide=interpolate(local,[0,10],[1,0],CLAMP);
    const easeSlide=slide*slide*slide;
    const isRight=fx.side==='right';
    const tx=(isRight?1:-1)*easeSlide*90;
    const pos:React.CSSProperties=isRight
      ?{right:92,top:fx.y??780,textAlign:'right'}
      :{left:92,top:fx.y??780,textAlign:'left'};
    return <div style={{
      position:'absolute',...pos,zIndex:fx.z??9350,pointerEvents:'none',
      opacity:fadeOut*Math.min(1,local/5),
      transform:`translateX(${tx.toFixed(1)}px)`,
    }}>
      <div style={{
        display:'inline-block',
        padding:'12px 26px',
        background:'rgba(6,9,16,0.86)',
        borderLeft:isRight?undefined:'4px solid #e8dfd0',
        borderRight:isRight?'4px solid #e8dfd0':undefined,
        boxShadow:'0 8px 24px rgba(0,0,0,0.55)',
      }}>
        <div style={{
          fontFamily:CINEMA_SERIF_FONT,
          fontSize:44,fontWeight:700,lineHeight:1.1,letterSpacing:'0.14em',textTransform:'uppercase',
          color:'#f7f2e8',textShadow:'0 2px 10px rgba(0,0,0,0.85)',
        }}>{fx.title}</div>
      </div>
    </div>;
  }

  if (style === 'faction-banner') {
    const slide = spring({ frame: local, fps, durationInFrames: 14, config: { damping: 13, stiffness: 240, mass: 0.7 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    const isRight = fx.side === 'right';
    const tx = (isRight ? 1 : -1) * (1 - slide) * 480;
    const shineX = interpolate(local, [8, 30], [-140, 120], CLAMP);
    const posStyle: React.CSSProperties = isRight
      ? { right: 68, top: fx.y ?? 810, textAlign: 'right' }
      : { left: 68, top: fx.y ?? 810, textAlign: 'left' };
    return <div style={{
      position: 'absolute', ...posStyle, zIndex: fx.z ?? 9350, pointerEvents: 'none',
      opacity: fadeOut * Math.min(1, local / 4),
      transform: `translateX(${tx.toFixed(1)}px) skewX(-12deg)`,
      fontFamily: VIETNAMESE_DISPLAY_FONT,
    }}>
      <div style={{
        position: 'relative', overflow: 'hidden',
        padding: '14px 34px',
        background: `linear-gradient(105deg, rgba(6,8,16,0.92) 0%, ${theme.dark}ee 68%, rgba(6,8,16,0.88) 100%)`,
        borderLeft: isRight ? undefined : `7px solid ${theme.primary}`,
        borderRight: isRight ? `7px solid ${theme.primary}` : undefined,
        borderTop: `2px solid ${theme.primary}88`,
        borderBottom: `2px solid ${theme.primary}88`,
        boxShadow: `0 10px 28px rgba(0,0,0,0.65), 0 0 22px ${theme.glow}`,
      }}>
        <div style={{
          position: 'absolute', top: 0, bottom: 0, left: `${shineX}%`, width: '34%',
          background: `linear-gradient(90deg, transparent, rgba(255,255,255,0.24), transparent)`,
          pointerEvents: 'none',
        }} />
        <div style={{ transform: 'skewX(12deg)' }}>
          <div style={{
            fontSize: 40, fontWeight: 900, lineHeight: 1.12, letterSpacing: '0.04em', textTransform: 'uppercase',
            color: theme.textTop, textShadow: `0 2px 10px ${theme.glow}, 2px 3px 0 #050509`,
          }}>{fx.title}</div>
          {fx.subtitle && <div style={{
            marginTop: 4, fontSize: 19, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase',
            color: theme.secondary, textShadow: '0 2px 6px rgba(0,0,0,0.9)',
          }}>{fx.subtitle}</div>}
        </div>
      </div>
    </div>;
  }

  if (style === 'chapter-flash') {
    const pop = spring({ frame: local, fps, durationInFrames: 12, config: { damping: 11, stiffness: 280, mass: 0.65 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    const sc = 0.82 + 0.18 * pop + (local < 6 ? (1 - local / 6) * 0.32 : 0);
    const rgb = local < 8 ? (1 - local / 8) * 7 : 0;
    const pos: React.CSSProperties =
      fx.side === 'left' ? { left: 84, top: fx.y ?? 220, textAlign: 'left' } :
        fx.side === 'right' ? { right: 84, top: fx.y ?? 220, textAlign: 'right' } :
          { left: 0, right: 0, top: fx.y ?? 200, textAlign: 'center' };
    const textBase: React.CSSProperties = {
      fontFamily: VIETNAMESE_DISPLAY_FONT,
      fontSize: 84, fontWeight: 900, lineHeight: 1.05, letterSpacing: '0.04em', textTransform: 'uppercase',
      userSelect: 'none',
    };
    return <div style={{
      position: 'absolute', ...pos, zIndex: fx.z ?? 9350, pointerEvents: 'none',
      opacity: fadeOut * Math.min(1, local / 3),
      transform: `rotate(-4deg) scale(${sc.toFixed(4)})`, transformOrigin: '50% 50%',
    }}>
      <div style={{ position: 'relative', display: 'inline-block', padding: '8px 24px' }}>
        <div style={{
          position: 'absolute', left: '-6%', right: '-6%', top: '46%', height: 12,
          background: `linear-gradient(90deg, transparent, ${theme.primary}, transparent)`,
          opacity: 0.75, transform: 'skewX(-18deg)', filter: 'blur(1px)',
        }} />
        {rgb > 0.5 && <>
          <div style={{ ...textBase, position: 'absolute', inset: '8px 24px', color: '#22d3ee', transform: `translate(${rgb.toFixed(1)}px, -2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{fx.title}</div>
          <div style={{ ...textBase, position: 'absolute', inset: '8px 24px', color: theme.primary, transform: `translate(${(-rgb).toFixed(1)}px, 2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{fx.title}</div>
        </>}
        <div style={{
          ...textBase, position: 'relative', color: '#ffffff',
          WebkitTextStroke: '6px #09090b', paintOrder: 'stroke fill',
          filter: `drop-shadow(0 6px 18px ${theme.glow}) drop-shadow(4px 6px 0 #09090b)`,
        }}>{fx.title}</div>
      </div>
    </div>;
  }

  // Default: hero-title (dramatic center OP title slam + geometric chakra crest + metallic shine)
  const fadeOut = dur - local <= 10 ? Math.max(0, (dur - local) / 10) : 1;
  const vignetteOp = interpolate(local, [0, 10], [0, 1], CLAMP) * fadeOut;
  const flareP = interpolate(local, [0, 14], [0, 1], CLAMP);
  const flareOp = interpolate(local, [0, 3, 14], [0.9, 1, 0], CLAMP);
  const barW = interpolate(local, [8, 26], [0, 680], CLAMP);
  const subOp = interpolate(local, [14, 26], [0, 1], CLAMP);
  const subY = interpolate(local, [14, 26], [18, 0], CLAMP);
  const shinePos = interpolate(local, [26, 62], [-30, 130], CLAMP);
  const shineOp = local >= 26 && local <= 62 ? Math.sin(((local - 26) / 36) * Math.PI) ** 3 * 0.45 : 0;
  const words = String(fx.title ?? '').trim().split(/\s+/).filter(Boolean);
  const crest = fx.crest ?? 'spiral';
  const flameTongues = Array.from({ length: 9 }, (_, i) => {
    const cx = 960 + (i - 4) * 108 + steppedJitter(3800 + i, frame, 3) * 14;
    const fh = 180 + ((i + 1) % 3) * 82 + steppedJitter(3840 + i, frame, 3) * 34;
    const tipX = cx + steppedJitter(3880 + i, frame, 3) * 22;
    const baseY = 690 + Math.abs(i - 4) * 8;
    const tipY = baseY - fh;
    return {
      outer: `M ${cx - 54} ${baseY} Q ${cx - 38} ${baseY - fh * 0.52} ${tipX} ${tipY} Q ${cx + 38} ${baseY - fh * 0.52} ${cx + 54} ${baseY} Z`,
      inner: `M ${cx - 24} ${baseY} Q ${cx - 16} ${baseY - fh * 0.44} ${tipX} ${tipY + 40} Q ${cx + 16} ${baseY - fh * 0.44} ${cx + 24} ${baseY} Z`,
    };
  });

  return <div style={{
    position: 'absolute', inset: 0, zIndex: fx.z ?? 9350, pointerEvents: 'none',
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    fontFamily: VIETNAMESE_DISPLAY_FONT,
    opacity: fadeOut,
    // y = screen height of the title's centre (540 = middle), so faces can stay clear above a low title.
    transform: Number.isFinite(fx.y) ? `translateY(${fx.y - 540}px)` : undefined,
  }}>
    <div style={{
      position: 'absolute', inset: 0, opacity: vignetteOp,
      background: 'radial-gradient(ellipse 72% 48% at 50% 50%, rgba(4,4,10,0.84) 0%, rgba(4,4,10,0.48) 58%, transparent 100%)',
    }} />
    <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, opacity: vignetteOp * 0.72, mixBlendMode: 'screen', pointerEvents: 'none', maskImage: 'linear-gradient(to top, transparent 34%, black 46%, black 100%)', WebkitMaskImage: 'linear-gradient(to top, transparent 34%, black 46%, black 100%)' }}>
      {flameTongues.map((fl, i) => <g key={i}>
        <path d={fl.outer} fill={theme.primary} opacity={0.55} style={{ filter: `drop-shadow(0 0 14px ${theme.primary})` }} />
        <path d={fl.inner} fill={theme.secondary} opacity={0.62} />
      </g>)}
    </svg>
    {crest !== 'none' && <svg width={520} height={520} viewBox="0 0 520 520" style={{
      position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
      opacity: vignetteOp * 0.42, mixBlendMode: 'screen',
    }}>
      <g transform={`translate(260,260) rotate(${(local * 0.85).toFixed(1)})`}>
        <circle r={220} fill="none" stroke={theme.primary} strokeWidth={3.5} strokeDasharray="24 14 8 14" />
        <circle r={198} fill="none" stroke={theme.secondary} strokeWidth={1.8} opacity={0.7} />
      </g>
      <g transform={`translate(260,260) rotate(${(-local * 1.35).toFixed(1)})`}>
        <circle r={162} fill="none" stroke={theme.primary} strokeWidth={5} strokeDasharray="52 20" />
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2;
          return <line key={i} x1={Math.cos(a) * 148} y1={Math.sin(a) * 148} x2={Math.cos(a) * 176} y2={Math.sin(a) * 176} stroke={theme.secondary} strokeWidth={3} />;
        })}
      </g>
      {crest === 'spiral' ? (
        <path d="M 260 260 C 268 250, 282 260, 274 274 C 260 294, 232 278, 240 250 C 252 214, 304 226, 298 272 C 290 326, 212 318, 214 252 C 216 184, 316 178, 328 254" fill="none" stroke={theme.primary} strokeWidth={6} strokeLinecap="round" style={{ filter: `drop-shadow(0 0 12px ${theme.primary})` }} />
      ) : (
        <polygon points="260,180 328,298 192,298" fill="none" stroke={theme.primary} strokeWidth={5} />
      )}
    </svg>}
    {flareOp > 0.01 && <div style={{
      position: 'absolute', left: '50%', top: '50%', width: 1560, height: 10,
      transform: `translate(-50%, -50%) scaleX(${(0.2 + 1.1 * flareP).toFixed(3)})`,
      opacity: flareOp, mixBlendMode: 'screen',
      background: `linear-gradient(90deg, transparent 0%, ${theme.primary} 25%, #ffffff 50%, ${theme.primary} 75%, transparent 100%)`,
      boxShadow: `0 0 26px ${theme.primary}`,
    }} />}
    {fx.kicker && <div style={{
      position: 'relative', marginBottom: 16, padding: '6px 24px',
      borderRadius: 999, border: `2px solid ${theme.primary}`,
      background: 'rgba(8,8,16,0.82)',
      color: theme.secondary, fontSize: 22, fontWeight: 800, letterSpacing: '0.22em', textTransform: 'uppercase',
      opacity: subOp, transform: `translateY(${(-subY * 0.6).toFixed(1)}px)`,
      boxShadow: `0 0 18px ${theme.glow}`,
    }}>{fx.kicker}</div>}
    <div style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0 26px', padding: '4px 48px', overflow: 'hidden' }}>
      {words.map((w, wi) => {
        const wl = Math.max(0, local - wi * 4);
        const ws = spring({ frame: wl, fps, durationInFrames: 14, config: { damping: 11, stiffness: 270, mass: 0.72 } });
        const wSc = local < wi * 4 ? 1.9 : 1 + (1 - ws) * 0.75;
        const wOp = local < wi * 4 ? 0 : Math.min(1, wl / 3);
        const rgb = wl < 9 ? (1 - wl / 9) * 8 : 0;
        const wordStyle: React.CSSProperties = {
          fontSize: 116, fontWeight: 900, lineHeight: 1.08, letterSpacing: '0.04em', textTransform: 'uppercase',
          userSelect: 'none',
        };
        const isFiery = words.length > 1 && wi > 0;
        return <span key={wi} style={{ position: 'relative', display: 'inline-block', opacity: wOp, transform: `scale(${wSc.toFixed(4)})` }}>
          {rgb > 0.5 && <>
            <span style={{ ...wordStyle, position: 'absolute', inset: 0, color: '#22d3ee', transform: `translate(${rgb.toFixed(1)}px, -2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{w}</span>
            <span style={{ ...wordStyle, position: 'absolute', inset: 0, color: theme.primary, transform: `translate(${(-rgb).toFixed(1)}px, 2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{w}</span>
          </>}
          {isFiery ? (
            <span style={{ position: 'relative', display: 'inline-block', filter: `drop-shadow(0 0 24px ${theme.glow}) drop-shadow(0 7px 0 #09090b)` }}>
              <span aria-hidden="true" style={{ ...wordStyle, color: '#09090b', WebkitTextStroke: '9px #09090b', paintOrder: 'stroke fill' }}>{w}</span>
              <span style={{
                ...wordStyle, position: 'absolute', inset: 0,
                backgroundImage: `linear-gradient(180deg, #fef08a 0%, #fb923c 48%, ${theme.primary} 100%)`,
                WebkitBackgroundClip: 'text', backgroundClip: 'text', WebkitTextFillColor: 'transparent', color: 'transparent',
              }}>{w}</span>
            </span>
          ) : (
            <span style={{
              ...wordStyle, position: 'relative', color: '#ffffff',
              WebkitTextStroke: '8px #09090b', paintOrder: 'stroke fill',
              filter: `drop-shadow(0 0 24px ${theme.glow}) drop-shadow(0 7px 0 #09090b)`,
            }}>{w}</span>
          )}
        </span>;
      })}
      {shineOp > 0.01 && <div data-shine={uid} style={{
        position: 'absolute', top: -20, bottom: -20, left: `${shinePos}%`, width: 140,
        background: 'linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.72) 50%, transparent 100%)',
        transform: 'skewX(-22deg)', mixBlendMode: 'screen', opacity: shineOp, pointerEvents: 'none', maskImage: 'linear-gradient(180deg, transparent 12%, black 40%, black 60%, transparent 88%)',
      }} />}
    </div>
    <div style={{
      position: 'relative', marginTop: 16, width: barW, height: 5, borderRadius: 3,
      background: `linear-gradient(90deg, transparent 0%, ${theme.primary} 20%, ${theme.secondary} 50%, ${theme.primary} 80%, transparent 100%)`,
      boxShadow: `0 0 18px ${theme.glow}`,
    }} />
    {fx.subtitle && <div style={{
      position: 'relative', marginTop: 16,
      color: theme.textBottom, fontSize: 30, fontWeight: 800, letterSpacing: '0.18em', textTransform: 'uppercase',
      opacity: subOp, transform: `translateY(${subY.toFixed(1)}px)`,
      textShadow: '0 3px 12px rgba(0,0,0,0.95), 0 0 16px rgba(0,0,0,0.85)',
    }}>{fx.subtitle}</div>}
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

function SharinganSignature({ fx, frame }: { fx: any; frame: number }) {
  const { fps } = useVideoConfig();
  const cfg = (SIGNATURE_FX_PRESETS as any)[fx.preset] ?? SIGNATURE_FX_PRESETS.sharingan;
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = spring({ frame: local, fps, durationInFrames: 8, config: { damping: 12, stiffness: 320, mass: 0.6 } });
  const fade = dur - local <= 5 ? Math.max(0, (dur - local) / 5) : Math.min(1, local / 3 + 0.35);
  const rot = local * (cfg.blades ? 9.5 : 7.2) * (fx.intensity ?? 1);
  const pulse = 1 + 0.045 * Math.sin(local * 0.45);
  const cx = fx.x ?? 960, cy = fx.y ?? 440;
  const bandFlash = local < 4 ? 0.35 : 0;
  const bandTop = Math.max(40, Math.min(800, cy - 110));

  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8960, pointerEvents: 'none', opacity: fade }}>
    <div style={{
      position: 'absolute', left: 0, right: 0, top: bandTop, height: 220,
      background: 'linear-gradient(90deg, rgba(9,9,11,0.0) 0%, rgba(127,29,29,0.72) 22%, rgba(220,38,38,0.48) 50%, rgba(127,29,29,0.72) 78%, rgba(9,9,11,0.0) 100%)',
      borderTop: '4px solid #dc2626', borderBottom: '4px solid #dc2626',
      transform: `scaleY(${pop.toFixed(4)})`,
    }} />
    {bandFlash > 0 && <div style={{ position: 'absolute', inset: 0, background: `rgba(239,68,68,${bandFlash})` }} />}
    <svg width={320} height={320} viewBox="-160 -160 320 320" style={{
      position: 'absolute', left: cx - 160, top: cy - 160,
      transform: `scale(${(pop * pulse).toFixed(4)})`,
      filter: `drop-shadow(0 0 22px ${cfg.glow})`,
    }}>
      <circle r={116} fill={cfg.primary} stroke={cfg.ink} strokeWidth={10} />
      <defs>
        <radialGradient id={`sh-grad-${safeId(fx.id)}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ef4444" />
          <stop offset="72%" stopColor={cfg.primary} />
          <stop offset="100%" stopColor="#450a0a" />
        </radialGradient>
      </defs>
      <circle r={104} fill={`url(#sh-grad-${safeId(fx.id)})`} />
      <g transform={`rotate(${rot.toFixed(2)})`}>
        <circle r={66} fill="none" stroke={cfg.ink} strokeWidth={4.5} opacity={0.85} />
        {cfg.blades ? (
          [0, 120, 240].map(deg => (
            <path key={deg} transform={`rotate(${deg})`}
              d="M 0 -18 C 38 -30, 84 -10, 74 44 C 52 16, 22 10, 0 18 Z"
              fill={cfg.ink} />
          ))
        ) : (
          [0, 120, 240].map(deg => (
            <g key={deg} transform={`rotate(${deg}) translate(0 -66)`}>
              <circle r={12} fill={cfg.ink} />
              <path d="M 0 -12 C 16 -8, 18 10, 4 14 C 8 4, 6 -4, 0 -12 Z" fill={cfg.ink} />
            </g>
          ))
        )}
      </g>
      <circle r={22} fill={cfg.ink} />
      <circle cx={-34} cy={-38} r={10} fill="#ffffff" opacity={0.75} />
    </svg>
    {fx.text && <div style={{
      position: 'absolute', left: 0, right: 0, top: Math.min(920, cy + 145), textAlign: 'center',
      fontFamily: VIETNAMESE_DISPLAY_FONT, fontWeight: 900, fontSize: 52, color: '#fecaca',
      WebkitTextStroke: '10px #09090b', paintOrder: 'stroke fill',
    }}>{fx.text}</div>}
  </div>;
}

function GenjutsuSignature({ fx, frame }: { fx: any; frame: number }) {
  const cfg = (SIGNATURE_FX_PRESETS as any)[fx.preset] ?? SIGNATURE_FX_PRESETS['genjutsu-crimson'];
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const env = Math.min(1, local / 6) * (dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1);
  const mode = cfg.mode;
  const k = fx.intensity ?? 1;

  if (mode === 'vortex') {
    const rot = local * 6.5 * k;
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8960, pointerEvents: 'none', opacity: env }}>
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(circle at 50% 48%, rgba(220,38,38,0.14) 0%, rgba(88,28,135,0.44) 55%, rgba(9,9,11,0.78) 100%)' }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
        <g transform={`translate(960 520) rotate(${rot.toFixed(1)})`}>
          {Array.from({ length: cfg.rings ?? 7 }, (_, i) => {
            const r = 130 + i * 115;
            return <ellipse key={i} rx={r} ry={r * 0.72} transform={`rotate(${i * 22})`}
              fill="none" stroke={i % 2 ? cfg.accent : '#c084fc'} strokeWidth={5 - i * 0.4} strokeDasharray="70 38" opacity={0.52} />;
          })}
        </g>
      </svg>
    </div>;
  }

  if (mode === 'shatter') {
    const p = Math.min(1, local / 14);
    const rays = Array.from({ length: cfg.shards ?? 10 }, (_, i) => {
      const a = (i / (cfg.shards ?? 10)) * Math.PI * 2;
      const x2 = 960 + Math.cos(a) * (420 + p * 780);
      const y2 = 520 + Math.sin(a) * (320 + p * 560);
      return { x2, y2, a };
    });
    return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8960, pointerEvents: 'none', opacity: env }}>
      <div style={{ position: 'absolute', inset: 0, background: local < 3 ? 'rgba(255,255,255,0.52)' : 'radial-gradient(circle at 50% 48%, transparent 25%, rgba(127,29,29,0.52) 100%)' }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
        {rays.map((r, i) => <line key={i} x1={960} y1={520} x2={r.x2} y2={r.y2} stroke="#f8fafc" strokeWidth={4} opacity={0.78} />)}
        {rays.map((r, i) => {
          const n = rays[(i + 1) % rays.length];
          return <polygon key={'p' + i}
            points={`960,520 ${(960 + (r.x2 - 960) * 0.48).toFixed(0)},${(520 + (r.y2 - 520) * 0.48).toFixed(0)} ${(960 + (n.x2 - 960) * 0.56).toFixed(0)},${(520 + (n.y2 - 520) * 0.56).toFixed(0)}`}
            fill={i % 2 ? 'rgba(239,68,68,0.16)' : 'rgba(248,250,252,0.12)'} stroke="#dc2626" strokeWidth={2} />;
        })}
      </svg>
    </div>;
  }

  // 'crimson' illusion: crimson atmospheric wash + drifting dark crow silhouettes
  return <div style={{ position: 'absolute', inset: 0, zIndex: fx.z ?? 8960, pointerEvents: 'none', opacity: env }}>
    <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(circle at 50% 45%, rgba(220,38,38,0.22) 0%, rgba(69,10,10,0.68) 78%, rgba(9,9,11,0.88) 100%)' }} />
    <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
      {Array.from({ length: cfg.crows ?? 9 }, (_, i) => {
        const t = (local / Math.max(18, dur)) + hash01(i + 3) * 0.5;
        const cx = 140 + ((hash01(i * 7 + 1) * 1640 + local * (i % 2 ? 12 : -10)) % 1920 + 1920) % 1920;
        const cy = Math.round(920 - ((t * 780 + i * 75) % 860));
        const flap = Math.sin(local * 0.55 + i) * 14;
        const s = 0.7 + hash01(i * 11) * 0.8;
        return <g key={i} transform={`translate(${cx.toFixed(0)} ${cy}) scale(${s.toFixed(2)})`} opacity={0.88}>
          <path d={`M -44 ${flap.toFixed(1)} Q -18 -24 0 0 Q 18 -24 44 ${flap.toFixed(1)} Q 16 -6 0 12 Q -16 -6 -44 ${flap.toFixed(1)} Z`} fill="#09090b" stroke="#dc2626" strokeWidth={1.5} />
        </g>;
      })}
    </svg>
  </div>;
}

export const SIGNATURE_FX_RENDERERS: Record<string, React.ComponentType<{ fx: any; frame: number }>> = {
  sharingan: SharinganSignature,
  mangekyou: SharinganSignature,
  'genjutsu-crimson': GenjutsuSignature,
  'genjutsu-vortex': GenjutsuSignature,
  'genjutsu-shatter': GenjutsuSignature,
};

export function SignatureFxOverlay({ fx, frame }: { fx: any; frame: number }) {
  const Renderer = SIGNATURE_FX_RENDERERS[fx.preset];
  return Renderer ? <Renderer fx={fx} frame={frame} /> : null;
}

export function ComicFxOverlays({ effects, frame, doc }: { effects: any[]; frame: number; doc: any }) {
  // Ambient grade shares each layer's single CSS filter with DoF / focus rack: collect grades first so those overlays can append them.
  const grades = effects.filter((fx: any) => fx.kind === 'actorGrade');
  const clips = effects.filter((fx: any) => fx.kind === 'actorClip');
  const gradeMap = new Map<string, any>(grades.map((g: any) => [g.layerId, g]));
  const claimed = new Set<string>();
  for (const fx of effects) {
    if (fx.kind === 'dof') {
      for (const id of fx.dimLayerIds ?? []) claimed.add(id);
      if (fx.shadow !== false) for (const id of fx.actorLayerIds ?? []) claimed.add(id);
    } else if (fx.kind === 'focusRack') {
      for (const id of [...(fx.fromLayerIds ?? []), ...(fx.toLayerIds ?? [])]) claimed.add(id);
    } else if (fx.kind === 'silhouette' && fx.layerId) claimed.add(fx.layerId);
  }
  return <>
    <ActorGradeStyleOverlay grades={grades} claimed={claimed} />
    <ActorClipStyleOverlay clips={clips} />
    {effects.map((fx: any) =>
      fx.kind === 'dof' ? <DofStyleOverlay key={fx.id} fx={fx} grades={gradeMap} /> :
        fx.kind === 'focusRack' ? <FocusRackStyleOverlay key={fx.id} fx={fx} frame={frame} grades={gradeMap} /> :
          fx.kind === 'contactShadow' ? <ContactShadowOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
            fx.kind === 'foreground' ? <ForegroundOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
              fx.kind === 'silhouette' ? <SilhouetteStyleOverlay key={fx.id} fx={fx} /> :
                fx.kind === 'signatureFx' ? <SignatureFxOverlay key={fx.id} fx={fx} frame={frame} /> :
                fx.kind === 'aura' ? <AuraOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                  fx.kind === 'portalGlow' ? <PortalGlowOverlay key={fx.id} fx={fx} frame={frame} /> :
                    fx.kind === 'swarm' ? <SwarmOverlay key={fx.id} fx={fx} frame={frame} /> :
                      fx.kind === 'halftone' ? <HalftoneOverlay key={fx.id} fx={fx} frame={frame} /> :
                        fx.kind === 'mood' ? <MoodOverlay key={fx.id} fx={fx} frame={frame} /> :
                          fx.kind === 'lighting' ? <LightingOverlay key={fx.id} fx={fx} frame={frame} /> :
                            fx.kind === 'particles' ? <ParticlesOverlay key={fx.id} fx={fx} frame={frame} /> :
                              fx.kind === 'filmBurn' ? <FilmBurnOverlay key={fx.id} fx={fx} frame={frame} /> :
                                fx.kind === 'lines' ? <LinesOverlay key={fx.id} fx={fx} frame={frame} /> :
                                  fx.kind === 'lightning' ? <LightningOverlay key={fx.id} fx={fx} frame={frame} /> :
                                    fx.kind === 'impact' ? <ImpactOverlay key={fx.id} fx={fx} frame={frame} /> :
                                      fx.kind === 'letterbox' ? <LetterboxOverlay key={fx.id} fx={fx} frame={frame} /> :
                                        fx.kind === 'splitPanel' ? <SplitPanelOverlay key={fx.id} fx={fx} frame={frame} /> :
                                          fx.kind === 'cutTransition' ? <CutTransitionOverlay key={fx.id} fx={fx} frame={frame} /> :
                                            fx.kind === 'impactFrame' ? <ImpactFrameOverlay key={fx.id} fx={fx} frame={frame} /> :
                                              fx.kind === 'slashWave' ? <SlashWaveOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                fx.kind === 'beatPulse' ? <BeatPulseOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                  fx.kind === 'titleCard' ? (fx.style === 'soft-title' || fx.style === 'soft-tag') ? <SoftTitle key={fx.id} fx={fx} frame={frame} /> : <TitleCardOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                    fx.kind === 'emote' ? <EmoteOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                                                      fx.kind === 'actionMark' ? <ActionMarkOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                                                        fx.kind === 'backdrop' ? <BackdropOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                          fx.kind === 'popText' ? <PopTextOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                            fx.kind === 'lottieFx' ? <LottieFxOverlay key={fx.id} fx={fx} /> :
                                                              fx.kind === 'sfxText' ? <SfxTextOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                        fx.kind === 'flash' ? <FlashOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                          null
    )}
  </>;
}
