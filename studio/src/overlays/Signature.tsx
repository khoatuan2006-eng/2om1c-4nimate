import React from 'react';
import { useVideoConfig, spring } from 'remotion';
import { SIGNATURE_FX_PRESETS } from '../composition/fx-presets.mjs';
import { safeId, VIETNAMESE_DISPLAY_FONT } from './shared';
import { hash01 } from './math';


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
