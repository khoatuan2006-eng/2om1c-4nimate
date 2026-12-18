import React, { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, interpolate, spring, useVideoConfig } from 'remotion';
// Potta One (The Potta Project Authors, SIL Open Font License 1.1, github.com/google/fonts/tree/main/ofl/pottaone, licence in
// fonts/OFL-pottaone.txt): a thick brush face with full Vietnamese marks. Bundled with the code, so preview, captures and exports
// always draw the same letters without depending on fonts installed on the machine.
import pottaUrl from '../../../story_workflow_ui/visual-editor/fonts/pottaone-regular.ttf';

const FONT = '"Doyin Potta One", "Segoe UI Black", Arial, sans-serif';
let ready: Promise<void> | undefined;
const loadFont = () =>
  (ready ??= (async () => {
    document.fonts.add(await new FontFace('Doyin Potta One', `url("${pottaUrl}")`).load());
  })());
function useBrushFont() {
  const [handle] = useState(() => delayRender('Nạp font nét cọ Potta One'));
  useEffect(() => {
    let active = true;
    loadFont()
      .then(() => {
        if (active) continueRender(handle);
      })
      .catch((e) => {
        if (active) cancelRender(e);
      });
    return () => {
      active = false;
      continueRender(handle);
    };
  }, [handle]);
}
const ACCENT: Record<string, [string, string]> = {
  crimson: ['#ffd9a8', '#ff6b57'],
  gold: ['#fff0b8', '#ffab3d'],
  cyan: ['#dcf7ff', '#5cc3ff'],
  purple: ['#f7e3ff', '#b983ff'],
};
const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const INK = '#111014',
  FILL = '#f4efff';

/** Brush lettering (white-lilac fill, thick black outline) that pops in word by word. `soft-tag` = a short caption, `soft-title` = the film title. */
export function SoftTitle({ fx, frame }: { fx: any; frame: number }) {
  useBrushFont();
  const { fps } = useVideoConfig(),
    local = Math.max(0, frame - fx.from),
    left = fx.to - frame,
    big = fx.style === 'soft-title';
  const out = interpolate(left, [0, big ? 10 : 6], [0, 1], CLAMP),
    [light, deep] = ACCENT[fx.theme] ?? ACCENT.crimson;
  const words = String(fx.title ?? '')
      .trim()
      .toLocaleUpperCase('vi')
      .split(/\s+/),
    size = big ? 170 : 92,
    side = fx.side ?? (big ? 'center' : 'left');
  // Captions stay one colour so they read at a glance; in the film title every word after the first carries the accent.
  const accentFrom = big ? 1 : Infinity,
    stroke = big ? 26 : 17;
  const word = (w: string, i: number) => {
    const pop = spring({
      frame: local - i * (big ? 4 : 2),
      fps,
      config: { damping: big ? 9 : 11, stiffness: big ? 190 : 240, mass: 0.6 },
    });
    const tone: React.CSSProperties =
      i >= accentFrom
        ? {
            backgroundImage: `linear-gradient(180deg, ${light} 18%, ${deep} 82%)`,
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            color: 'transparent',
          }
        : { color: FILL };
    return (
      <span
        key={i}
        style={{
          position: 'relative',
          display: 'inline-block',
          opacity: Math.min(1, pop * 1.6),
          transform: `translateY(${((1 - pop) * size * 0.5).toFixed(1)}px) rotate(${((1 - pop) * (i % 2 ? 6 : -6)).toFixed(2)}deg) scale(${(0.55 + 0.45 * pop).toFixed(4)})`,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            color: INK,
            WebkitTextStroke: `${stroke}px ${INK}`,
            filter: `drop-shadow(0 ${big ? 10 : 6}px 0 ${INK}) drop-shadow(0 ${big ? 14 : 8}px ${big ? 18 : 10}px rgba(0,0,0,.45))`,
          }}
        >
          {w}
        </span>
        <span style={{ position: 'relative', ...tone }}>{w}</span>
      </span>
    );
  };
  const place: React.CSSProperties =
    side === 'center'
      ? { left: 0, right: 0, alignItems: 'center', textAlign: 'center' }
      : side === 'right'
        ? { right: 90, alignItems: 'flex-end', textAlign: 'right' }
        : { left: 90, alignItems: 'flex-start', textAlign: 'left' };
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: fx.z ?? 9350,
        pointerEvents: 'none',
        opacity: out,
        fontFamily: FONT,
      }}
    >
      {big && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: interpolate(local, [0, 12], [0, 1], CLAMP),
            background:
              'linear-gradient(to top, rgba(20,6,16,.82) 0%, rgba(20,6,16,.42) 30%, transparent 56%)',
          }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          top: fx.y ?? (big ? 840 : 800),
          transform: 'translateY(-50%)',
          display: 'flex',
          flexDirection: 'column',
          maxWidth: side === 'center' ? undefined : 1500,
          ...place,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: side === 'center' ? 'center' : side === 'right' ? 'flex-end' : 'flex-start',
            gap: `0 ${big ? 40 : 24}px`,
            fontSize: size,
            fontWeight: 400,
            lineHeight: 1.18,
            letterSpacing: '.01em',
          }}
        >
          {words.map(word)}
        </div>
        {fx.subtitle && (
          <div
            style={{
              marginTop: big ? -6 : 0,
              fontSize: big ? 46 : 34,
              color: FILL,
              textShadow: `0 3px 0 ${INK}, 0 3px 12px rgba(0,0,0,.75)`,
              opacity: interpolate(local, [18, 30], [0, 1], CLAMP),
              transform: `translateY(${interpolate(local, [18, 30], [16, 0], CLAMP)}px)`,
            }}
          >
            {fx.subtitle}
          </div>
        )}
      </div>
    </div>
  );
}
