import React, { useContext } from 'react';
import {
  Audio,
  Freeze,
  Img,
  OffthreadVideo,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { SceneScope, EditDiv, EditorContext, MicroMotionContext } from './Editable';
import {
  BackdropOverlay,
  ComicFxOverlays,
  LetterboxOverlay,
  ComicPanelBox,
  EyeCutFrame,
  EYE_CUT_HEIGHT,
  EYE_CUT_WIDTH,
  ReactionCornerFrame,
  REACTION_CORNER_WIDTH,
  REACTION_CORNER_HEIGHT,
} from '../ComicFxOverlays';
import { valueAt } from '../model.mjs';
import { parallaxMatrix } from '../composition/parallax.mjs';
import { multiply, hierarchy, worldMatrix } from '../composition/scene-graph.mjs';
import {
  CUT_TRANSITION_DEFAULTS,
  beatPunchAt,
  computeDuckedVolume,
  activeCaptionWordIndex,
  splitSubtitleSegments,
  weightedChunkAt,
  TRAIL_COLORS,
  steppedJitter,
} from '../composition/fx-presets.mjs';

export const createdScenes: Record<string, any> = {};

/** Ghost afterimage trail rendered inside CreatedScene so ownedDocumentMedia covers its <Img src={staticFile(...)/>. */
function ActorTrailOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  const a = layer?.asset;
  if (!layer || !a?.parts?.length) return null;
  const copies = Math.max(1, Math.min(5, fx.copies ?? 3));
  const step = Math.max(1, Math.min(6, fx.step ?? 2));
  const tint = (TRAIL_COLORS as any)[fx.color] ?? fx.color ?? TRAIL_COLORS.cyan;
  const vNow = valueAt(layer, frame);
  const useCamera = Boolean(
    layer.parentId || hierarchy(doc.layers, fx.layerId).some((id: string) => doc.layers[id]?.camera?.enabled),
  );
  const ghosts: React.ReactNode[] = [];
  for (let k = 1; k <= copies; k++) {
    const ghostFrame = Math.max(fx.from, frame - k * step);
    if (ghostFrame === frame) continue;
    const vGhost = valueAt(layer, ghostFrame);
    const dist = Math.hypot((vNow.x ?? 0) - (vGhost.x ?? 0), (vNow.y ?? 0) - (vGhost.y ?? 0));
    if (dist <= 4) continue;
    const op = Math.max(0.08, (0.46 - k * 0.11) * (vGhost.opacity ?? 1));
    const filter = `drop-shadow(0 0 10px ${tint}) brightness(1.08) saturate(1.45)`;
    const zIndex = Math.max(1, (fx.z ?? 96) - k);
    const baseStyle: React.CSSProperties = useCamera
      ? {
          position: 'absolute',
          left: 0,
          top: 0,
          width: a.width,
          height: a.height,
          transformOrigin: '0 0',
          transform: `matrix(${multiply(parallaxMatrix(doc.layers, fx.layerId, frame), worldMatrix(doc.layers, fx.layerId, ghostFrame)).join(',')})`,
          opacity: op,
          filter,
          zIndex,
          pointerEvents: 'none',
        }
      : {
          position: 'absolute',
          left: a.left,
          top: a.top,
          width: a.width,
          height: a.height,
          transformOrigin: '50% 50%',
          translate: `${vGhost.x}px ${vGhost.y}px`,
          scale: `${vGhost.scale * (vGhost.flipX ? -1 : 1)} ${vGhost.scale * (vGhost.flipY ? -1 : 1)}`,
          rotate: `${vGhost.rotation}deg`,
          opacity: op,
          filter,
          zIndex,
          pointerEvents: 'none',
        };
    ghosts.push(
      <div key={k} style={baseStyle}>
        {a.parts.map((p: any, pi: number) => (
          <Img
            key={pi}
            src={staticFile(p.src)}
            style={{
              position: 'absolute',
              left: p.left,
              top: p.top,
              width: p.width,
              height: p.height,
              pointerEvents: 'none',
            }}
          />
        ))}
      </div>,
    );
  }
  return <>{ghosts}</>;
}

/** Manga-style eye crop: re-draws the actor's own layer parts (head + face) magnified inside the eye-cut strip.
 *  Lives here (not in ComicFxOverlays) because it owns the <Img>/staticFile media of the crop. */
function EyeCutImage({ fx, doc }: { fx: any; doc: any }) {
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  const a = layer?.asset;
  if (!a?.parts?.length) return null;
  // The face is composited last on characters (pose parts first); fall back to the whole sprite for single-part assets.
  const face =
    a.parts.length > 1
      ? a.parts[a.parts.length - 1]
      : { left: 0, top: 0, width: a.width, height: a.height * 0.3 };
  const k = Math.min(2.1, Math.max(0.6, 540 / Math.max(40, face.width)));
  const cx = face.left + face.width / 2,
    cy = face.top + face.height * 0.4;
  const flip = fx.flipX ? -1 : 1;
  return (
    <div
      style={{
        position: 'absolute',
        left: EYE_CUT_WIDTH / 2,
        top: EYE_CUT_HEIGHT / 2,
        width: a.width,
        height: a.height,
        transformOrigin: '0 0',
        transform: `scale(${flip * k}, ${k}) translate(${-cx}px, ${-cy}px)`,
      }}
    >
      {a.parts.map((p: any, i: number) => (
        <Img
          key={i}
          src={staticFile(p.src)}
          style={{
            position: 'absolute',
            left: p.left,
            top: p.top,
            width: p.width,
            height: p.height,
            pointerEvents: 'none',
          }}
        />
      ))}
    </div>
  );
}

/** Picture-in-picture reaction crop: frames full head, hair and upper shoulders inside the corner inset. */
function ReactionCornerImage({ fx, doc }: { fx: any; doc: any }) {
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  const a = layer?.asset;
  if (!a?.parts?.length) return null;
  const face =
    a.parts.length > 1
      ? a.parts[a.parts.length - 1]
      : { left: 0, top: 0, width: a.width, height: a.height * 0.38 };
  const k = Math.min(1.05, Math.max(0.45, (REACTION_CORNER_HEIGHT * 2.05) / Math.max(200, a.height)));
  const cx = face.left + face.width / 2,
    cy = face.top + face.height * 0.56;
  const flip = fx.flipX ? -1 : 1;
  return (
    <div
      style={{
        position: 'absolute',
        left: REACTION_CORNER_WIDTH / 2,
        top: REACTION_CORNER_HEIGHT * 0.46,
        width: a.width,
        height: a.height,
        transformOrigin: '0 0',
        transform: `scale(${flip * k}, ${k}) translate(${-cx}px, ${-cy}px)`,
      }}
    >
      {a.parts.map((p: any, i: number) => (
        <Img
          key={i}
          src={staticFile(p.src)}
          style={{
            position: 'absolute',
            left: p.left,
            top: p.top,
            width: p.width,
            height: p.height,
            pointerEvents: 'none',
          }}
        />
      ))}
    </div>
  );
}

/** Slanted dynamic manga panel overlay showcasing a close-up character cut with its own radial speed backdrop and optional red strike. */
function MangaPanelFrame({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const { fps } = useVideoConfig();
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  const a = layer?.asset;
  if (!a?.parts?.length) return null;
  const local = Math.max(0, frame - fx.from),
    dur = Math.max(1, fx.to - fx.from);
  const p = spring({
    frame: local,
    fps,
    durationInFrames: 10,
    config: { damping: 12, stiffness: 360, mass: 0.55 },
  });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  const boxMap: Record<string, { left: number; top: number; w: number; h: number }> = {
    left: { left: 54, top: 86, w: 780, h: 760 },
    right: { left: 1086, top: 86, w: 780, h: 760 },
    center: { left: 440, top: 76, w: 1040, h: 780 },
    top: { left: 240, top: 48, w: 1440, h: 410 },
    bottom: { left: 240, top: 480, w: 1440, h: 410 },
  };
  const box = boxMap[fx.side ?? 'left'] ?? boxMap.left;
  const enterOff = (() => {
    const inv = 1 - p;
    if (fx.enter === 'slam-left') return `translateX(${Math.round(-inv * 920)}px)`;
    if (fx.enter === 'slam-right') return `translateX(${Math.round(inv * 920)}px)`;
    if (fx.enter === 'slam-top') return `translateY(${Math.round(-inv * 560)}px)`;
    if (fx.enter === 'slam-bottom') return `translateY(${Math.round(inv * 560)}px)`;
    return `scale(${(0.55 + 0.45 * p).toFixed(4)})`;
  })();
  const slant = fx.slant ?? (fx.side === 'right' ? -6 : 6);
  const sTop = slant >= 0 ? 0 : Math.abs(slant),
    sBot = slant >= 0 ? slant : 0;
  const clip = `polygon(${sTop}% 0%, ${100 - sBot}% 0%, ${100 - sTop}% 100%, ${sBot}% 100%)`;
  const face =
    a.parts.length > 1
      ? a.parts[a.parts.length - 1]
      : { left: 0, top: 0, width: a.width, height: a.height * 0.35 };
  const targetH = box.h * 1.35;
  const k = Math.min(1.65, Math.max(0.65, targetH / Math.max(200, a.height)));
  const cx = face.left + face.width / 2,
    cy = Math.max(face.top + face.height * 0.55, a.height * 0.28);
  const flip = fx.flipX ? -1 : 1;
  const strikeP = fx.strike && local >= 6 ? Math.min(1, (local - 6) / 5) : 0;

  return (
    <div
      style={{
        position: 'absolute',
        left: box.left,
        top: box.top,
        width: box.w,
        height: box.h,
        zIndex: fx.z ?? 8920,
        pointerEvents: 'none',
        opacity: fadeOut,
        transform: enterOff,
        transformOrigin: '50% 50%',
        filter: 'drop-shadow(10px 12px 0 rgba(15,23,42,0.9))',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          clipPath: clip,
          background: '#0f172a',
          padding: 12,
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            clipPath: clip,
            overflow: 'hidden',
            background: '#1e293b',
            border: '4px solid #ffffff',
            boxSizing: 'border-box',
          }}
        >
          <BackdropOverlay fx={{ preset: fx.backdrop ?? 'speed-blue', from: fx.from, z: 0 }} frame={frame} />
          <div
            style={{
              position: 'absolute',
              left: box.w / 2,
              top: box.h * 0.44,
              width: a.width,
              height: a.height,
              transformOrigin: '0 0',
              transform: `scale(${flip * k}, ${k}) translate(${-cx}px, ${-cy}px)`,
              zIndex: 2,
            }}
          >
            {a.parts.map((p: any, i: number) => (
              <Img
                key={i}
                src={staticFile(p.src)}
                style={{
                  position: 'absolute',
                  left: p.left,
                  top: p.top,
                  width: p.width,
                  height: p.height,
                  pointerEvents: 'none',
                }}
              />
            ))}
          </div>
          {fx.label && (
            <div
              style={{
                position: 'absolute',
                left: 24,
                right: 24,
                bottom: 20,
                zIndex: 5,
                textAlign: 'center',
                fontFamily: '"System Vietnamese", "Segoe UI", Arial, sans-serif',
                fontWeight: 900,
                fontSize: 44,
                color: '#fde047',
                WebkitTextStroke: '10px #0f172a',
                paintOrder: 'stroke fill',
                filter: 'drop-shadow(4px 4px 0 #0f172a)',
              }}
            >
              {fx.label}
            </div>
          )}
          {strikeP > 0 && (
            <svg
              width={box.w}
              height={box.h}
              viewBox={`0 0 ${box.w} ${box.h}`}
              style={{ position: 'absolute', inset: 0, zIndex: 6 }}
            >
              <line
                x1={80}
                y1={80}
                x2={80 + (box.w - 160) * strikeP}
                y2={80 + (box.h - 160) * strikeP}
                stroke="#0f172a"
                strokeWidth={34}
                strokeLinecap="round"
              />
              <line
                x1={80}
                y1={80}
                x2={80 + (box.w - 160) * strikeP}
                y2={80 + (box.h - 160) * strikeP}
                stroke="#ef4444"
                strokeWidth={20}
                strokeLinecap="round"
              />
              <line
                x1={box.w - 80}
                y1={80}
                x2={box.w - 80 - (box.w - 160) * strikeP}
                y2={80 + (box.h - 160) * strikeP}
                stroke="#0f172a"
                strokeWidth={34}
                strokeLinecap="round"
              />
              <line
                x1={box.w - 80}
                y1={80}
                x2={box.w - 80 - (box.w - 160) * strikeP}
                y2={80 + (box.h - 160) * strikeP}
                stroke="#ef4444"
                strokeWidth={20}
                strokeLinecap="round"
              />
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

const noop = () => {};
/** Render an external MP4/WebM/GIF clip as a fullscreen cutaway, manga Picture-in-Picture, or blend-mode VFX overlay. */
function MediaClipOverlay({ fx, silent }: { fx: any; silent: boolean }) {
  const src = staticFile(String(fx.src ?? '').replace(/^\//, ''));
  const dur = Math.max(1, (fx.to ?? 1) - (fx.from ?? 0));
  const mode = fx.mode ?? 'fullscreen';
  const sidePos: Record<string, { left: number; top: number }> = {
    left: { left: 64, top: 170 },
    right: { left: 1236, top: 170 },
    center: { left: 560, top: 220 },
    'top-left': { left: 64, top: 72 },
    'top-right': { left: 1236, top: 72 },
    'bottom-left': { left: 64, top: 580 },
    'bottom-right': { left: 1236, top: 580 },
  };
  const defPos = sidePos[fx.side ?? 'top-right'] ?? sidePos['top-right'];
  const w = fx.width ?? (mode === 'pip' ? 620 : 1920);
  const h = fx.height ?? (mode === 'pip' ? 350 : 1080);
  const left = fx.x ?? (mode === 'pip' ? defPos.left : 0);
  const top = fx.y ?? (mode === 'pip' ? defPos.top : 0);
  const mediaStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: fx.fit ?? 'cover',
    display: 'block',
  };
  const mediaNode = fx.isGif ? (
    <Img src={src} style={mediaStyle} />
  ) : (
    <Sequence from={fx.from} durationInFrames={dur} layout="none">
      <OffthreadVideo
        src={src}
        startFrom={fx.startFrom ?? 0}
        playbackRate={fx.playbackRate ?? 1}
        volume={silent || fx.muted ? 0 : (fx.volume ?? 0.85)}
        muted={Boolean(silent || fx.muted)}
        style={mediaStyle}
      />
    </Sequence>
  );
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width: w,
        height: h,
        zIndex: fx.z ?? 8500,
        pointerEvents: 'none',
        opacity: fx.opacity ?? 1,
        mixBlendMode: (fx.blendMode ?? 'normal') as any,
        overflow: 'hidden',
        ...(fx.border
          ? {
              border: '5px solid #0f172a',
              boxShadow: '8px 10px 0 rgba(15,23,42,0.85)',
              borderRadius: 12,
              background: '#09090b',
            }
          : {}),
      }}
    >
      {mediaNode}
      {fx.label && (
        <div
          style={{
            position: 'absolute',
            left: 14,
            bottom: 12,
            padding: '4px 12px',
            borderRadius: 8,
            background: 'rgba(15,23,42,0.88)',
            color: '#fde047',
            border: '2px solid #fde047',
            fontSize: 24,
            fontWeight: 800,
            fontFamily: '"System Vietnamese", "Segoe UI", Arial, sans-serif',
          }}
        >
          {fx.label}
        </div>
      )}
    </div>
  );
}
/** How the outgoing and the new cut move against each other at progress p (0..1) of a soft cut transition. */
function softTransition(preset: string, p: number): { out: React.CSSProperties; live: React.CSSProperties } {
  const smooth = p * p * (3 - 2 * p),
    glide = 1 - Math.pow(1 - p, 3);
  if (preset === 'slide-left' || preset === 'slide-right') {
    const dir = preset === 'slide-left' ? -1 : 1,
      blur = Math.sin(Math.PI * glide) * 7,
      filter = blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : undefined;
    return {
      out: { transform: `translateX(${(dir * glide * 100).toFixed(3)}%)`, filter },
      live: { transform: `translateX(${(-dir * (1 - glide) * 100).toFixed(3)}%)`, filter },
    };
  }
  if (preset === 'zoom-through')
    return {
      out: {
        transform: `scale(${(1 + 0.4 * smooth).toFixed(4)})`,
        transformOrigin: '50% 15%',
        opacity: 1 - smooth,
      },
      live: { transform: `scale(${(1 + 0.14 * (1 - glide)).toFixed(4)})`, transformOrigin: '50% 15%' },
    };
  return { out: { opacity: 1 - smooth }, live: {} };
}
/** Soft cut transitions (`dissolve`, `slide-*`, `zoom-through`): the last picture of the outgoing cut is drawn once more, silent, over the new cut. */
export function CreatedScene({ scene }: { scene: string }) {
  const frame = useCurrentFrame(),
    editor = useContext(EditorContext),
    effects = createdScenes[scene]?.effects ?? [];
  const fx = effects.find(
    (e: any) =>
      e.kind === 'cutTransition' &&
      (CUT_TRANSITION_DEFAULTS as any)[e.preset]?.outgoing &&
      e.from > 0 &&
      frame >= e.from &&
      frame < e.to,
  );
  const move = fx ? softTransition(fx.preset, (frame - fx.from + 1) / (fx.to - fx.from + 1)) : null;
  const punchFx = effects.find((e: any) => e.kind === 'beatPunch' && frame >= e.from && frame < e.to),
    punch = punchFx ? beatPunchAt(punchFx, frame) : null;
  const hsFx = effects.find((e: any) => e.kind === 'hitstop' && frame >= e.from && frame < e.to);
  const hsFrozen = Boolean(hsFx && frame >= hsFx.hitFrom && frame < hsFx.hitFrom + hsFx.hitFrames);
  const hsAfter =
    hsFx && frame >= hsFx.hitFrom + hsFx.hitFrames
      ? Math.max(0, 1 - (frame - (hsFx.hitFrom + hsFx.hitFrames)) / 10)
      : 0;
  const hsShakeX = hsAfter > 0 ? Math.round(steppedJitter(41, frame, 1) * (hsFx.shake ?? 24) * hsAfter) : 0;
  const hsShakeY =
    hsAfter > 0 ? Math.round(steppedJitter(67, frame, 1) * (hsFx.shake ?? 24) * 0.7 * hsAfter) : 0;
  const hsFilter = hsFrozen
    ? hsFx.flash === 'bw'
      ? 'grayscale(1) contrast(2.2) invert(1)'
      : hsFx.flash === 'crimson'
        ? 'sepia(1) hue-rotate(-50deg) saturate(3) contrast(1.5)'
        : hsFx.flash === 'white'
          ? 'brightness(2.1) contrast(1.4)'
          : undefined
    : undefined;
  const hsZoom = hsFrozen ? (hsFx.zoom ?? 1.09) : hsAfter > 0 ? 1 + ((hsFx.zoom ?? 1.09) - 1) * hsAfter : 1;
  const bars =
    (fx || punch) &&
    effects.find((e: any) => e.kind === 'letterbox' && e.hold && frame >= e.from && frame < e.to);
  const split = punch && punch.rgb > 2.5 ? punch.rgb : 0,
    splitId = 'punch-rgb-' + scene.replace(/[^\w-]/g, '_');
  const wrapTransform = punch
    ? `translate(${punch.x.toFixed(2)}px, ${punch.y.toFixed(2)}px) rotate(${punch.rotate.toFixed(3)}deg) scale(${punch.scale.toFixed(4)})`
    : hsZoom !== 1 || hsShakeX || hsShakeY
      ? `translate(${hsShakeX}px, ${hsShakeY}px) scale(${hsZoom.toFixed(4)})`
      : undefined;
  const wrapFilter = [
    split ? `url(#${splitId})` : '',
    punch?.flash
      ? `brightness(${(1 + punch.flash * 2.4).toFixed(3)}) saturate(${(1 + punch.flash).toFixed(3)})`
      : '',
    hsFilter ?? '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  return (
    <>
      {split > 0 && (
        <svg width={0} height={0} style={{ position: 'absolute' }}>
          <filter id={splitId} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
            <feColorMatrix
              in="SourceGraphic"
              values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="r"
            />
            <feOffset in="r" dx={split} result="r2" />
            <feColorMatrix
              in="SourceGraphic"
              values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="g"
            />
            <feColorMatrix
              in="SourceGraphic"
              values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
              result="b"
            />
            <feOffset in="b" dx={-split} result="b2" />
            <feBlend in="r2" in2="g" mode="screen" result="rg" />
            <feBlend in="rg" in2="b2" mode="screen" />
          </filter>
        </svg>
      )}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          ...(wrapTransform ? { transform: wrapTransform } : {}),
          ...(wrapFilter ? { filter: wrapFilter } : {}),
        }}
      >
        <div style={{ position: 'absolute', inset: 0, ...move?.live }}>
          <CreatedSceneFrame scene={scene} side={fx ? 'live' : undefined} />
        </div>
        {fx && (
          <div
            data-dissolve="1"
            style={{ position: 'absolute', inset: 0, zIndex: 29000, pointerEvents: 'none', ...move!.out }}
          >
            <EditorContext.Provider value={{ ...editor, register: noop, unregister: noop }}>
              <Freeze frame={fx.from - 1}>
                <CreatedSceneFrame scene={scene} side="out" />
              </Freeze>
            </EditorContext.Provider>
          </div>
        )}
        {hsFrozen && (
          <div
            data-hitstop="1"
            style={{ position: 'absolute', inset: 0, zIndex: 28000, pointerEvents: 'none' }}
          >
            <EditorContext.Provider value={{ ...editor, register: noop, unregister: noop }}>
              <Freeze frame={hsFx.hitFrom}>
                <CreatedSceneFrame scene={scene} side="out" />
              </Freeze>
            </EditorContext.Provider>
          </div>
        )}
      </div>
      {bars && <LetterboxOverlay fx={{ ...bars, z: 29500 }} frame={frame} />}
    </>
  );
}

function CreatedSceneFrame({ scene, side }: { scene: string; side?: 'live' | 'out' }) {
  const silent = side === 'out';
  const source = createdScenes[scene],
    frame = useCurrentFrame();
  const editor = useContext(EditorContext);
  const doc = editor?.scene === scene ? editor.document : null;
  if (!source) return null;
  const cue = (source.subtitleCues ?? source.cues).find((c: any) => frame >= c.from && frame < c.to);
  const task = source.scriptPlan?.tasks.find((t: any) => frame >= t.from && frame < t.to);
  const panel = source.panels?.find((p: any) => frame >= p.from && frame < p.to);
  const rawFx = (source.effects ?? []).filter((fx: any) => frame >= fx.from && frame < fx.to);
  const userDimIds: string[] = [];
  const userSharpIds: string[] = [];
  if (doc?.layers) {
    for (const [lid, l] of Object.entries<any>(doc.layers)) {
      const a = l?.asset;
      if (!a || a.type === 'backgrounds' || frame < a.from || frame >= a.to) continue;
      if (l.dimmed === true) userDimIds.push(lid);
      else if (l.dimmed === false) userSharpIds.push(lid);
    }
  }
  let activeFx = rawFx;
  if (userDimIds.length || userSharpIds.length) {
    const sharpSet = new Set(userSharpIds);
    const dimSet = new Set(userDimIds);
    let mergedIntoDof = false;
    activeFx = rawFx.map((fx: any) => {
      if (fx.kind !== 'dof') return fx;
      mergedIntoDof = true;
      const baseDims = (fx.dimLayerIds ?? []).filter((id: string) => !sharpSet.has(id));
      const baseActors = (fx.actorLayerIds ?? []).filter((id: string) => !dimSet.has(id));
      return {
        ...fx,
        dimLayerIds: [...new Set([...baseDims, ...userDimIds])],
        actorLayerIds: [...new Set([...baseActors, ...userSharpIds])],
      };
    });
    if (!mergedIntoDof && userDimIds.length) {
      activeFx = [
        ...activeFx,
        {
          id: 'user-focus-dof',
          kind: 'dof',
          dimLayerIds: userDimIds,
          actorLayerIds: userSharpIds,
          shadow: true,
          from: 0,
          to: source.duration,
          z: 8000,
        },
      ];
    }
  }
  const trailFx = activeFx.filter((fx: any) => fx.kind === 'trail');
  const mediaClipFx = activeFx.filter((fx: any) => fx.kind === 'mediaClip');
  const eyeCutFx = activeFx.filter((fx: any) => fx.kind === 'eyeCut');
  const reactionCornerFx = activeFx.filter((fx: any) => fx.kind === 'reactionCorner');
  const mangaPanelFx = activeFx.filter((fx: any) => fx.kind === 'mangaPanel');
  // Automatic polish layers (ambient grade, contact shadow, idle breathing / pose-pop) live beside the authored effects.
  const activePolish = (source.polish ?? []).filter((fx: any) => frame >= fx.from && frame < fx.to);
  const microByLayer: Record<string, any> = {};
  for (const fx of activePolish) if (fx.kind === 'microMotion') microByLayer[fx.layerId] = fx;
  const overlayFx = [...activeFx, ...activePolish.filter((fx: any) => fx.kind !== 'microMotion')].map(
    (fx: any) => (side && (fx.kind === 'mood' || fx.kind === 'dof') ? { ...fx, side } : fx),
  );
  const subSegments = splitSubtitleSegments(cue?.text ?? '', 84);
  const chunks = subSegments.map((s) => s.text);
  const cueDur = Math.max(1, (cue?.to ?? 1) - (cue?.from ?? 0));
  const cueProgress = Math.max(0, Math.min(0.999999, (frame - (cue?.from ?? 0)) / cueDur));
  const { index: rawIdx, localProgress: chunkProgress } = weightedChunkAt(chunks, cueProgress);
  const caption = rawIdx >= 0 ? (chunks[rawIdx] ?? '') : '';
  const captionStyle = source.captionStyle ?? 'classic';
  const activeWord = captionStyle === 'classic' ? -1 : activeCaptionWordIndex(caption, chunkProgress);
  const hl = cue?.highlightColor ?? '#fde047';
  const panelLeft = panel?.left ?? (panel?.side === 'left' ? 90 : panel?.side === 'center' ? 540 : 920);
  const panelTop = panel?.top ?? 170;
  const panelWidth = panel?.width ?? 880;
  return (
    <MicroMotionContext.Provider value={microByLayer}>
      <SceneScope scene={scene} shots={source.shots}>
        {!silent &&
          source.cues.map((c: any) => (
            <Sequence key={c.cueId} from={c.from} durationInFrames={c.to - c.from} layout="none">
              <Audio src={staticFile(c.publicPath.split('?')[0].replace(/^\//, ''))} />
            </Sequence>
          ))}
        {!silent &&
          (source.audioTracks ?? []).map((t: any) => {
            const from = t.from ?? 0,
              dur = Math.max(1, (t.to ?? source.duration) - from);
            const src = staticFile(t.publicPath.split('?')[0].replace(/^\//, ''));
            return (
              <Sequence key={t.id} from={from} durationInFrames={dur} layout="none">
                {t.role === 'bgm' || t.role === 'ambience' ? (
                  <Audio
                    src={src}
                    startFrom={t.startFrom ?? 0}
                    loop
                    loopVolumeCurveBehavior="extend"
                    volume={(f: number) =>
                      computeDuckedVolume(from + f, {
                        baseVolume: t.volume,
                        duckVolume: t.duckVolume,
                        cues: source.cues,
                        from,
                        to: t.to ?? source.duration,
                        fadeIn: t.fadeIn,
                        fadeOut: t.fadeOut,
                      })
                    }
                  />
                ) : (
                  <Audio
                    src={src}
                    volume={
                      t.duckVolume === undefined
                        ? (t.volume ?? 0.85)
                        : (f: number) =>
                            computeDuckedVolume(from + f, {
                              baseVolume: t.volume,
                              duckVolume: t.duckVolume,
                              cues: source.cues,
                              from,
                              to: t.to ?? source.duration,
                              fadeIn: 0,
                              fadeOut: 4,
                              ramp: 20,
                            })
                    }
                  />
                )}
              </Sequence>
            );
          })}
        {trailFx.map((fx: any) => (
          <ActorTrailOverlay key={fx.id} fx={fx} frame={frame} doc={doc} />
        ))}
        {mediaClipFx.map((fx: any) => (
          <MediaClipOverlay key={fx.id} fx={fx} silent={silent} />
        ))}
        <ComicFxOverlays effects={overlayFx} frame={frame} doc={doc} />
        {eyeCutFx.map((fx: any) => (
          <EyeCutFrame key={fx.id} fx={fx} frame={frame}>
            <EyeCutImage fx={fx} doc={doc} />
          </EyeCutFrame>
        ))}
        {reactionCornerFx.map((fx: any) => (
          <ReactionCornerFrame key={fx.id} fx={fx} frame={frame}>
            <ReactionCornerImage fx={fx} doc={doc} />
          </ReactionCornerFrame>
        ))}
        {mangaPanelFx.map((fx: any) => (
          <MangaPanelFrame key={fx.id} fx={fx} frame={frame} doc={doc} />
        ))}
        {panel && (
          <EditDiv
            key={panel.id ?? 'story-panel'}
            editorId={panel.id ?? 'story-panel'}
            editorLabel={panel.title ?? (panel.style === 'speech' ? 'Bong bóng thoại' : 'Bảng thông tin')}
            style={{ position: 'absolute', left: panelLeft, top: panelTop, width: panelWidth, zIndex: 9000 }}
          >
            <ComicPanelBox panel={panel} frame={frame} />
          </EditDiv>
        )}
        {!panel && task?.screenText && (
          <EditDiv
            editorId="story-panel"
            editorLabel="Thông tin truyện"
            style={{
              position: 'absolute',
              left: 850,
              top: 180,
              width: 840,
              padding: 36,
              border: '3px solid #86deec',
              borderRadius: 20,
              background: 'rgba(5,25,38,.92)',
              color: '#e5fbff',
              fontSize: 42,
              lineHeight: 1.45,
              whiteSpace: 'pre-wrap',
              textAlign: 'center',
              zIndex: 9000,
            }}
          >
            {task.screenText}
          </EditDiv>
        )}
        {cue && caption.trim() && (
          <EditDiv
            editorId="subtitle"
            editorLabel="Phụ đề"
            style={{
              position: 'absolute',
              bottom: 42,
              left: 100,
              right: 100,
              textAlign: 'center',
              fontWeight: 700,
              fontSize: 42,
              color: 'white',
              background: captionStyle === 'comic' ? 'rgba(15,23,42,0.86)' : 'rgba(0,0,0,.56)',
              borderRadius: captionStyle === 'comic' ? 14 : 10,
              ...(captionStyle === 'comic'
                ? { border: '3px solid #0f172a', boxShadow: '4px 5px 0 rgba(15,23,42,0.85)' }
                : {}),
              textShadow: '0 2px 5px #000, 0 0 10px #000',
              zIndex: 10000,
              padding: '10px 18px',
              whiteSpace: 'pre-wrap',
            }}
          >
            {captionStyle === 'classic'
              ? caption
              : caption.split(' ').map((w: string, wi: number) => (
                  <React.Fragment key={wi}>
                    {wi > 0 ? ' ' : null}
                    <span
                      style={
                        wi === activeWord
                          ? { color: hl, fontWeight: 900, textShadow: `0 0 12px ${hl}99, 0 2px 5px #000` }
                          : wi < activeWord
                            ? { color: '#ffffff' }
                            : { color: '#cbd5e1' }
                      }
                    >
                      {w}
                    </span>
                  </React.Fragment>
                ))}
          </EditDiv>
        )}
      </SceneScope>
    </MicroMotionContext.Provider>
  );
}
