import React from 'react';
import { safeId } from './shared';
import { gradeFilterString, focusRackProgress, FOREGROUND_PARALLAX } from '../composition/fx-presets.mjs';
import { escapeAttr, hash01 } from './math';
import { multiply, worldMatrix } from '../composition/scene-graph.mjs';
import { parallaxMatrix } from '../composition/parallax.mjs';
import { valueAt } from '../model.mjs';


// ---------------------------------------------------------------------------------------------------------
// Motion-comic polish: ambient grade, contact shadow, focus rack, foreground parallax, eye-cut frame.
// All pure SVG/CSS: the eye-cut image crop itself is rendered by CreatedScene.tsx.
// ---------------------------------------------------------------------------------------------------------
export const gradeFilterId = (fx: any) => `ag-${safeId(fx.id)}`;
export function gradeFilterFor(layerId: string, grades?: Map<string, any>) {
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
