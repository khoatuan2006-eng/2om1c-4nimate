import React from 'react';
import { AURA_PRESETS, auraEnvelope, steppedJitter, LINE_PRESETS } from '../composition/fx-presets.mjs';
import { valueAt } from '../model.mjs';
import { hash01 } from './math';

export function AuraOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const preset = (AURA_PRESETS as any)[fx.preset] ?? AURA_PRESETS.power;
  const local = frame - fx.from,
    dur = Math.max(1, fx.to - fx.from);
  let dx = 0,
    dy = 0,
    sRatio = 1,
    layerOpacity = 1;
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
  const w = Math.round((fx.height ?? 750) * 0.76),
    h = Math.round((fx.height ?? 750) * 1.1);
  const left = Math.round((fx.x ?? 960) + dx - w / 2 + jx),
    top = Math.round((fx.y ?? 960) + dy - h + 32 + jy);

  if (fx.style === 'ink') {
    const INK_PALETTES: Record<string, { outer: string; inner: string; ink: string }> = {
      rage: { outer: '#d9382e', inner: '#f26b3a', ink: '#0f1014' },
      cyan: { outer: '#2a8bc7', inner: '#7cc4eb', ink: '#0f1014' },
      dark: { outer: '#5b21b6', inner: '#8b5cf6', ink: '#0f1014' },
      power: { outer: '#d97706', inner: '#f5b971', ink: '#0f1014' },
    };
    const pal = INK_PALETTES[fx.preset] ?? INK_PALETTES.rage;
    const iw = Math.round(Math.min(1080, Math.max(520, (fx.height ?? 750) * 0.94)));
    const ih = Math.round(Math.min(1180, Math.max(640, (fx.height ?? 750) * 1.08)));
    const ileft = Math.round((fx.x ?? 960) + dx - iw / 2),
      itop = Math.round(Math.min(1140, (fx.y ?? 960) + dy) - ih + 24);
    const stepF = 4;
    const j = (s: number, amp: number) => steppedJitter(s, frame, stepF) * amp;
    const midX = iw * 0.5,
      baseY = ih * 0.92;
    const leftLicks = [
      `M ${midX - iw * 0.06} ${baseY} C ${midX - iw * 0.26} ${ih * 0.78}, ${midX - iw * 0.36} ${ih * 0.52}, ${midX - iw * 0.31 + j(4101, 10)} ${ih * 0.28 + j(4102, 10)} Q ${midX - iw * 0.2} ${ih * 0.42}, ${midX - iw * 0.18} ${ih * 0.56} C ${midX - iw * 0.14} ${ih * 0.36}, ${midX - iw * 0.08} ${ih * 0.2}, ${midX - iw * 0.02 + j(4103, 8)} ${ih * 0.1 + j(4104, 10)} Q ${midX + iw * 0.04} ${ih * 0.34}, ${midX + iw * 0.02} ${baseY} Z`,
      `M ${midX - iw * 0.14} ${baseY - 24} C ${midX - iw * 0.4} ${ih * 0.66}, ${midX - iw * 0.46} ${ih * 0.46}, ${midX - iw * 0.42 + j(4105, 12)} ${ih * 0.34 + j(4106, 12)} Q ${midX - iw * 0.28} ${ih * 0.48}, ${midX - iw * 0.24} ${ih * 0.68} Z`,
    ];
    const rightLicks = [
      `M ${midX + iw * 0.06} ${baseY} C ${midX + iw * 0.28} ${ih * 0.76}, ${midX + iw * 0.38} ${ih * 0.48}, ${midX + iw * 0.33 + j(4107, 10)} ${ih * 0.24 + j(4108, 10)} Q ${midX + iw * 0.21} ${ih * 0.4}, ${midX + iw * 0.18} ${ih * 0.56} C ${midX + iw * 0.14} ${ih * 0.34}, ${midX + iw * 0.08} ${ih * 0.22}, ${midX + iw * 0.03 + j(4109, 8)} ${ih * 0.12 + j(4110, 10)} Q ${midX - iw * 0.02} ${ih * 0.36}, ${midX - iw * 0.02} ${baseY} Z`,
      `M ${midX + iw * 0.14} ${baseY - 24} C ${midX + iw * 0.42} ${ih * 0.66}, ${midX + iw * 0.48} ${ih * 0.44}, ${midX + iw * 0.43 + j(4111, 12)} ${ih * 0.32 + j(4112, 12)} Q ${midX + iw * 0.28} ${ih * 0.48}, ${midX + iw * 0.24} ${ih * 0.68} Z`,
    ];
    const innerLick = `M ${midX - iw * 0.14} ${baseY - 16} Q ${midX - iw * 0.2} ${ih * 0.54}, ${midX - iw * 0.08 + j(4113, 8)} ${ih * 0.34 + j(4114, 8)} Q ${midX} ${ih * 0.48}, ${midX + iw * 0.12 + j(4115, 8)} ${ih * 0.36 + j(4116, 8)} Q ${midX + iw * 0.22} ${ih * 0.56}, ${midX + iw * 0.14} ${baseY - 16} Z`;
    const drops = [
      { cx: midX - iw * 0.34 + j(4120, 8), cy: ih * 0.18 + j(4121, 10), r: 14, rot: -26 },
      { cx: midX + iw * 0.36 + j(4122, 8), cy: ih * 0.2 + j(4123, 10), r: 16, rot: 24 },
      { cx: midX + iw * 0.02 + j(4124, 6), cy: ih * 0.07 + j(4125, 8), r: 11, rot: 6 },
    ];
    return (
      <div
        style={{
          position: 'absolute',
          left: ileft,
          top: itop,
          width: iw,
          height: ih,
          zIndex: fx.z ?? 95,
          pointerEvents: 'none',
          opacity: Math.min(1, env),
          transform: `scale(${sRatio})`,
          transformOrigin: '50% 85%',
        }}
      >
        <svg width={iw} height={ih} viewBox={`0 0 ${iw} ${ih}`} style={{ overflow: 'visible' }}>
          {[...leftLicks, ...rightLicks].map((d, i) => (
            <path
              key={i}
              d={d}
              fill={pal.outer}
              stroke={pal.ink}
              strokeWidth={6.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          <path d={innerLick} fill={pal.inner} stroke={pal.ink} strokeWidth={5} strokeLinejoin="round" />
          {drops.map((dr, i) => (
            <path
              key={i}
              d={`M 0 ${-dr.r * 1.5} Q ${dr.r} 0 0 ${dr.r} Q ${-dr.r} 0 0 ${-dr.r * 1.5} Z`}
              transform={`translate(${dr.cx.toFixed(1)},${dr.cy.toFixed(1)}) rotate(${dr.rot})`}
              fill={pal.outer}
              stroke={pal.ink}
              strokeWidth={4.5}
              strokeLinejoin="round"
            />
          ))}
        </svg>
      </div>
    );
  }

  if (fx.style === 'cel') {
    const cw = Math.round(Math.min(1100, Math.max(460, (fx.height ?? 750) * 0.92)));
    const ch = Math.round(Math.min(1180, Math.max(580, (fx.height ?? 750) * 1.04)));
    const cleft = Math.round((fx.x ?? 960) + dx - cw / 2),
      ctop = Math.round((fx.y ?? 960) + dy - ch + 36);
    const stepF = 3;
    const wispSeeds = [-0.88, -0.62, -0.38, 0.38, 0.62, 0.88];
    const wisps = wispSeeds.map((sideRatio, i) => {
      const side = sideRatio < 0 ? -1 : 1;
      const rank = Math.abs(sideRatio);
      const bx = cw / 2 + side * cw * (0.17 + rank * 0.18) + steppedJitter(910 + i, frame, stepF) * 10;
      const by = ch * (0.74 - rank * 0.14);
      const wh = ch * (0.3 + 0.16 * ((i + 1) % 2)) + steppedJitter(940 + i, frame, stepF) * 22;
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
      const sx =
        cw * (0.5 + side * (0.24 + hash01(1070 + i) * 0.22)) + steppedJitter(1090 + i, frame, stepF) * 6;
      const sy = ch * 0.88 - ph * ch * 0.76;
      const sh = 24 + hash01(1120 + i) * 26;
      const op = Math.sin(ph * Math.PI) * 0.92;
      return { sx, sy, sh, op };
    });
    return (
      <div
        style={{
          position: 'absolute',
          left: cleft,
          top: ctop,
          width: cw,
          height: ch,
          zIndex: fx.z ?? 95,
          pointerEvents: 'none',
          opacity: Math.min(1, env),
          transform: `scale(${sRatio})`,
          transformOrigin: '50% 85%',
        }}
      >
        <svg width={cw} height={ch} viewBox={`0 0 ${cw} ${ch}`} style={{ overflow: 'visible' }}>
          <defs>
            <radialGradient id={`cel-aura-${fx.id}`} cx="50%" cy="54%" r="46%">
              <stop offset="0%" stopColor={preset.inner} stopOpacity={0.62} />
              <stop offset="56%" stopColor={preset.outer} stopOpacity={0.44} />
              <stop offset="100%" stopColor="rgba(0,0,0,0)" />
            </radialGradient>
          </defs>
          <ellipse
            cx={cw / 2}
            cy={ch * 0.54}
            rx={cw * 0.36}
            ry={ch * 0.42}
            fill={`url(#cel-aura-${fx.id})`}
          />
          {wisps.map((wp, i) => (
            <g key={i}>
              <path
                d={wp.d}
                fill={preset.outer}
                stroke={preset.stroke}
                strokeWidth={3}
                strokeLinejoin="round"
                style={{ filter: `drop-shadow(0 0 10px ${preset.stroke})` }}
              />
              <path d={wp.coreD} fill={preset.inner} opacity={0.92} />
            </g>
          ))}
          {shards.map((sh, i) => (
            <polygon
              key={i}
              points={`${sh.sx},${sh.sy - sh.sh} ${sh.sx + 5},${sh.sy} ${sh.sx},${sh.sy + sh.sh * 0.45} ${sh.sx - 5},${sh.sy}`}
              fill="#ffffff"
              stroke={preset.stroke}
              strokeWidth={1.5}
              opacity={sh.op}
            />
          ))}
        </svg>
      </div>
    );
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

  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width: w,
        height: h,
        zIndex: fx.z ?? 95,
        pointerEvents: 'none',
        opacity: Math.min(1, env),
        transform: `scale(${sc})`,
        transformOrigin: '50% 85%',
      }}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: 'visible' }}>
        <defs>
          <radialGradient id={`aura-g-${fx.id}`} cx="50%" cy="60%" r="52%">
            <stop offset="0%" stopColor={preset.inner} />
            <stop offset="55%" stopColor={preset.outer} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
        </defs>
        <ellipse cx={w / 2} cy={h * 0.56} rx={w * 0.5} ry={h * 0.46} fill={`url(#aura-g-${fx.id})`} />
        <g style={{ filter: 'blur(3px)' }}>
          {flames.map((d, i) => (
            <path
              key={i}
              d={d}
              fill={preset.core}
              stroke={preset.stroke}
              strokeOpacity={0.55}
              strokeWidth={2.5}
            />
          ))}
        </g>
        {orbs.map((o, i) => (
          <circle key={i} cx={o.ox} cy={o.oy} r={o.r} fill={preset.inner} opacity={o.op} />
        ))}
      </svg>
    </div>
  );
}

export function LinesOverlay({ fx, frame }: { fx: any; frame: number }) {
  const preset = (LINE_PRESETS as any)[fx.preset] ?? LINE_PRESETS.focus;
  const color = fx.color ?? preset.color;
  if (preset.kind === 'speed-horiz') {
    const half = Math.floor(preset.rays / 2);
    const streaks = Array.from({ length: preset.rays }, (_, i) => {
      const isTop = i < half;
      const lane = isTop ? i : i - half;
      const yBase = isTop
        ? 24 + lane * (220 / Math.max(1, half))
        : 760 + lane * (240 / Math.max(1, preset.rays - half));
      const y = yBase + steppedJitter(700 + i, frame, preset.step) * 10;
      const len = 260 + hash01(730 + i) * 460;
      const span = 1920 + len;
      const shift = (frame * 58 * (0.8 + hash01(760 + i) * 0.5) + hash01(790 + i) * span) % span;
      const x1 = 1920 - shift;
      const w = preset.strokeWidth * (0.65 + 0.6 * hash01(810 + i));
      return { x1, x2: x1 + len, y, w };
    });
    return (
      <svg
        width={1920}
        height={1080}
        viewBox="0 0 1920 1080"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: fx.z ?? 8500,
          pointerEvents: 'none',
          opacity: fx.opacity ?? 1,
        }}
      >
        {streaks.map((s, i) => (
          <line
            key={i}
            x1={s.x1}
            y1={s.y}
            x2={s.x2}
            y2={s.y}
            stroke={color}
            strokeWidth={s.w}
            strokeLinecap="round"
          />
        ))}
      </svg>
    );
  }
  const jitterAngle = steppedJitter(41, frame, preset.step) * 6;
  const cx = 960,
    cy = 540,
    outerR = 1180;
  const rays = Array.from({ length: preset.rays }, (_, i) => {
    const a = (((i / preset.rays) * 360 + jitterAngle) * Math.PI) / 180;
    const rIn = preset.innerRadius + steppedJitter(300 + i, frame, preset.step) * 70;
    return {
      x1: cx + Math.cos(a) * rIn,
      y1: cy + Math.sin(a) * rIn,
      x2: cx + Math.cos(a) * outerR,
      y2: cy + Math.sin(a) * outerR,
      w: preset.strokeWidth * (0.7 + 0.6 * Math.abs(steppedJitter(400 + i, frame, preset.step))),
    };
  });
  return (
    <svg
      width={1920}
      height={1080}
      viewBox="0 0 1920 1080"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: fx.z ?? 8500,
        pointerEvents: 'none',
        opacity: fx.opacity ?? 1,
      }}
    >
      {rays.map((r, i) => (
        <line
          key={i}
          x1={r.x1}
          y1={r.y1}
          x2={r.x2}
          y2={r.y2}
          stroke={color}
          strokeWidth={r.w}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
