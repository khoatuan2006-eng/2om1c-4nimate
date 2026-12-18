// Pure ESM FrameIR compiler: resolves (scene, frame) into flat deterministic draw commands
// using the exact geometry/timing helpers shared with Remotion (ZERO remotion imports).
import { valueAt } from '../model.mjs';
import { FRAME_IR_VERSION } from '../composition/ir-versions.mjs';
import { parallaxMatrix } from '../composition/parallax.mjs';
import { hierarchy, inverse, multiply, visibleInHierarchy, worldMatrix } from '../composition/scene-graph.mjs';
import { effectiveZ } from '../authoring/layer-order.mjs';
import { transitionOverlay } from '../composition/transitions.mjs';
import {
  FLASH_COLORS,
  LIGHTING_PRESETS,
  MOOD_PRESETS,
  activeCaptionWordIndex,
  focusRackProgress,
  gradeFilterString,
  microMotionAt,
  splitSubtitleSegments,
  steppedJitter,
  weightedChunkAt,
} from '../composition/fx-presets.mjs';
import {
  collectIRImageSrcs,
  compileExtendedOverlays,
  compileSceneWrapper,
} from './fx-compile.mjs';

export { collectIRImageSrcs };

export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1080;

export const SUPPORTED_EFFECT_KINDS = Object.freeze(new Set([
  'mood',
  'emote',
  'dof',
  'letterbox',
  'lighting',
  'flash',
  'contactShadow',
  'actorGrade',
  'microMotion',
  'lines',
  'particles',
  'aura',
  'foreground',
  'sfxText',
  'cutTransition',
  'trail',
  'filmBurn',
  'portalGlow',
  'eyeCut',
  'titleCard',
  'swarm',
  'slashWave',
  'actionMark',
  'popText',
  'beatPunch',
  'halftone',
  'mangaPanel',
  'silhouette',
  'impact',
  'backdrop',
  'hitstop',
  'lightning',
  'impactFrame',
  'focusRack',
  'actorClip',
  'reactionCorner',
  'signatureFx',
  'splitPanel',
  'beatPulse',
]));

function hash01(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function interpolateClamp(x, input, output) {
  if (x <= input[0]) return output[0];
  if (x >= input[input.length - 1]) return output[output.length - 1];
  for (let i = 0; i < input.length - 1; i++) {
    const a = input[i], b = input[i + 1];
    if (x >= a && x <= b) {
      if (b === a) return output[i + 1];
      const t = (x - a) / (b - a);
      return output[i] + (output[i + 1] - output[i]) * t;
    }
  }
  return output[output.length - 1];
}

/** Pure damped spring matching Remotion's spring({ frame, fps, durationInFrames, config }) curve. */
export function evalSpring({ frame, fps = 30, durationInFrames = null, config = {} } = {}) {
  const damping = config.damping ?? 10;
  const stiffness = config.stiffness ?? 100;
  const mass = config.mass ?? 1;
  const f = Math.max(0, Number(frame) || 0);
  if (f <= 0) return 0;
  if (durationInFrames != null && f >= durationInFrames) return 1;

  // Compute natural settling time and remap if durationInFrames is specified.
  const substeps = 4;
  const dt = 1 / (fps * substeps);
  let pos = 0, vel = 0;
  const maxSteps = durationInFrames != null ? Math.ceil(durationInFrames * substeps) : Math.ceil(f * substeps);
  if (durationInFrames != null) {
    // Integrate full settling profile up to 4 seconds to normalize durationInFrames cleanly, or step directly.
    const naturalSteps = Math.min(4 * fps * substeps, Math.max(maxSteps, Math.ceil(2 * fps * substeps)));
    const samples = [0];
    let settledStep = naturalSteps;
    for (let s = 1; s <= naturalSteps; s++) {
      const accel = (-stiffness * (pos - 1) - damping * vel) / mass;
      vel += accel * dt;
      pos += vel * dt;
      samples.push(pos);
      if (s > 4 && Math.abs(pos - 1) < 0.002 && Math.abs(vel) < 0.005) {
        settledStep = s;
        break;
      }
    }
    const ratio = clamp01(f / Math.max(1, durationInFrames));
    const idx = Math.min(samples.length - 1, Math.round(ratio * settledStep));
    return samples[idx];
  }

  for (let s = 1; s <= maxSteps; s++) {
    const accel = (-stiffness * (pos - 1) - damping * vel) / mass;
    vel += accel * dt;
    pos += vel * dt;
  }
  return pos;
}

/** Check whether a scene (optionally restricted to specific frame indices) uses only Canvas-supported primitives. */
export function inspectSceneCanvasSupport(scene, frames = null) {
  if (!scene || scene.kind !== 'created') {
    return {
      supported: false,
      unsupportedEffects: [],
      reason: scene ? `unsupported scene kind "${scene.kind ?? 'unknown'}"` : 'missing scene',
    };
  }
  const effects = [...(scene.effects ?? []), ...(scene.polish ?? [])];
  const checkFrames = Array.isArray(frames) && frames.length ? frames : null;
  const unsupported = new Set();
  for (const fx of effects) {
    if (!fx || !fx.kind) continue;
    if (SUPPORTED_EFFECT_KINDS.has(fx.kind)) continue;
    if (checkFrames && Number.isFinite(fx.from) && Number.isFinite(fx.to)) {
      const active = checkFrames.some(f => f >= fx.from && f < fx.to);
      if (!active) continue;
    }
    unsupported.add(fx.kind);
  }
  const unsupportedEffects = [...unsupported].sort();
  return {
    supported: unsupportedEffects.length === 0,
    unsupportedEffects,
    reason: unsupportedEffects.length ? `unsupported effects: ${unsupportedEffects.join(', ')}` : null,
  };
}

function buildMoodFilterCss(fx) {
  const preset = MOOD_PRESETS[fx.preset];
  if (!preset?.memoryStyle || !preset.imgFilter) return '';
  const baseOp = clamp01(fx.opacity ?? 1);
  const f = preset.imgFilter;
  const parts = [];
  if (f.grayscale) parts.push(`grayscale(${(f.grayscale * baseOp).toFixed(3)})`);
  if (f.sepia) parts.push(`sepia(${(f.sepia * baseOp).toFixed(3)})`);
  if (f.saturateDelta) parts.push(`saturate(${(1 + f.saturateDelta * baseOp).toFixed(3)})`);
  if (f.contrastDelta) parts.push(`contrast(${(1 + f.contrastDelta * baseOp).toFixed(3)})`);
  if (f.brightnessDelta) parts.push(`brightness(${(1 + f.brightnessDelta * baseOp).toFixed(3)})`);
  if (f.hueRotate) parts.push(`hue-rotate(${(f.hueRotate * baseOp).toFixed(1)}deg)`);
  return parts.join(' ');
}

function compileMoodOverlay(fx, frame) {
  const preset = MOOD_PRESETS[fx.preset] ?? MOOD_PRESETS.tension;
  if (!preset.memoryStyle) {
    const pulse = preset.pulse ? (0.85 + 0.15 * Math.sin((frame - fx.from) * 0.25)) : 1;
    return {
      kind: 'mood',
      memoryStyle: null,
      z: fx.z ?? 8200,
      opacity: Math.min(1, (fx.opacity ?? 1) * pulse),
      tint: preset.tint,
      vignette: preset.vignette,
    };
  }
  const z = fx.z ?? 8200;
  const baseOp = clamp01(fx.opacity ?? 1);
  const isWarm = preset.memoryStyle === 'warm';
  const local = Math.max(0, frame - fx.from);
  const flicker = 1 + steppedJitter(7701, frame, 3) * 0.035;
  const bucket = Math.floor(Math.max(0, frame) / 2);
  const scratchBucket = Math.floor(Math.max(0, frame) / 3);

  const scratches = [];
  for (let si = 0; si < 3; si++) {
    if (hash01(8100 + scratchBucket * 13 + si * 31) <= 0.22) continue;
    const sideRight = si % 2 === 1;
    const xBase = sideRight
      ? 1582 + hash01(8200 + scratchBucket * 7 + si) * 300
      : 38 + hash01(8250 + scratchBucket * 7 + si) * 300;
    const y1 = hash01(8300 + scratchBucket * 11 + si) * 320;
    const len = 340 + hash01(8350 + scratchBucket * 17 + si) * 680;
    scratches.push({
      x: Math.round(xBase),
      y1: Math.round(y1),
      y2: Math.round(Math.min(1080, y1 + len)),
      w: 1.3 + hash01(8400 + scratchBucket * 5 + si) * 0.9,
      op: 0.22 + hash01(8450 + scratchBucket * 19 + si) * 0.20,
    });
  }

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

  return {
    kind: 'mood',
    memoryStyle: preset.memoryStyle,
    isWarm,
    z,
    baseOp,
    gradeOp: Math.min(1, baseOp * flicker),
    tint: preset.tint,
    vignette: preset.vignette,
    haloColor: preset.haloColor,
    edgeLeak: preset.edgeLeak,
    frameTint: preset.frameTint,
    grainLight: preset.grainLight,
    grainDark: preset.grainDark,
    scratchColor: preset.scratchColor,
    scratches,
    dustSpecks,
    orbs,
  };
}

function compileLightingOverlay(fx, frame) {
  const presetName = fx.preset ?? 'sunset';
  const p = LIGHTING_PRESETS[presetName] ?? LIGHTING_PRESETS.sunset;
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const fade = Math.min(5, dur / 4);
  const env = interpolateClamp(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0]) * (fx.intensity ?? 1);
  const z = fx.z ?? 8250;

  if (presetName === 'spotlight') {
    return {
      kind: 'lighting',
      preset: 'spotlight',
      z,
      opacity: clamp01(env),
      x: fx.x ?? 960,
      y: fx.y ?? 540,
      radius: fx.radius ?? 460,
      darkness: fx.darkness ?? 0.68,
      color: fx.color ?? 'rgba(254,243,199,0.28)',
    };
  }
  if (presetName === 'point') {
    const flicker = 1 + steppedJitter(3101, frame, 3) * 0.06;
    return {
      kind: 'lighting',
      preset: 'point',
      z,
      opacity: clamp01(env),
      x: fx.x ?? 960,
      y: fx.y ?? 440,
      radius: (fx.radius ?? 380) * flicker,
      darkness: fx.darkness ?? 0.54,
      color: fx.color ?? 'rgba(253,224,71,0.45)',
    };
  }
  const pulse = presetName === 'alarm' ? (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(local * 0.28))) : 1;
  return {
    kind: 'lighting',
    preset: presetName,
    z,
    opacity: clamp01(env * pulse),
    wash: p.wash,
    topGlow: p.topGlow,
    vignette: p.vignette,
  };
}

function compileContactShadow(fx, frame, layers) {
  const layer = fx.layerId ? layers[fx.layerId] : null;
  let cx = fx.x ?? 960, cy = fx.y ?? 960, widthScale = 1, layerOpacity = 1;
  if (layer?.asset) {
    try {
      const m = multiply(parallaxMatrix(layers, fx.layerId, frame), worldMatrix(layers, fx.layerId, frame));
      const fxp = layer.asset.width / 2, fyp = layer.asset.height;
      cx = m[0] * fxp + m[2] * fyp + m[4];
      cy = m[1] * fxp + m[3] * fyp + m[5];
      widthScale = Math.hypot(m[0], m[1]) / (layer.base?.scale || 1);
      layerOpacity = valueAt(layer, frame).opacity ?? 1;
    } catch { }
  }
  const w = Math.max(40, Math.round((fx.height ?? 750) * 0.7 * widthScale));
  const h = Math.round(w * 0.2);
  const opacity = clamp01((fx.opacity ?? 0.34) * (fx.dimmed ? 0.55 : 1) * layerOpacity);
  return {
    kind: 'contactShadow',
    z: fx.z ?? 99,
    cx,
    cy,
    w,
    h,
    left: Math.round(cx - w / 2),
    top: Math.round(cy - h * 0.62),
    opacity,
  };
}

function compileEmote(fx, frame, fps, layers) {
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = evalSpring({ frame: local, fps, durationInFrames: 12, config: { damping: 9, stiffness: 260, mass: 0.55 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  let dx = 0, dy = 0;
  const layer = fx.layerId ? layers[fx.layerId] : null;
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
  const tilt = preset === 'anger' || preset === 'sweat' ? 0 : (autoRight ? 8 : -8);
  const pulse = 1 + Math.sin(local * 0.35) * 0.06;
  return {
    kind: 'emote',
    preset,
    z: fx.z ?? 9100,
    left: ex - 38,
    top: headY - 38,
    local,
    opacity: fadeOut,
    scale: pop * pulse,
    rotateDeg: tilt,
  };
}

function compileLayerTransform(layers, id, frame, microByLayer) {
  const l = layers[id];
  const a = l.asset;
  const v = valueAt(l, frame);
  const chain = hierarchy(layers, id);
  const hasOpacity = chain.some(cid => layers[cid]?.base?.opacity !== undefined || layers[cid]?.keys?.opacity?.length);
  const opacity = hasOpacity ? chain.reduce((prod, cid) => prod * (valueAt(layers[cid], frame).opacity ?? 1), 1) : 1;

  const mm = microByLayer[id] ? microMotionAt(microByLayer[id], frame) : null;
  const micro = mm && (mm.sx !== 1 || mm.sy !== 1) ? mm : null;

  const useCameraOrParent = Boolean(l.parentId || chain.some(cid => layers[cid]?.camera?.enabled));
  let matrix;
  if (useCameraOrParent) {
    let world = worldMatrix(layers, id, frame);
    for (const up of chain.slice(1)) {
      const um = microByLayer[up] ? microMotionAt(microByLayer[up], frame) : null;
      if (!um || (um.sx === 1 && um.sy === 1)) continue;
      const pa = layers[up].asset, pw = worldMatrix(layers, up, frame);
      world = multiply(multiply(multiply(pw, [um.sx, 0, 0, um.sy, (pa.width / 2) * (1 - um.sx), pa.height * (1 - um.sy)]), inverse(pw)), world);
    }
    matrix = multiply(parallaxMatrix(layers, id, frame), world);
    if (micro) {
      const fx0 = a.width / 2, fy0 = a.height;
      matrix = multiply(matrix, [micro.sx, 0, 0, micro.sy, fx0 * (1 - micro.sx), fy0 * (1 - micro.sy)]);
    }
  } else {
    const r = (v.rotation ?? 0) * Math.PI / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const sx = (v.scale ?? 1) * (v.flipX ? -1 : 1) * (micro ? micro.sx : 1);
    const sy = (v.scale ?? 1) * (v.flipY ? -1 : 1) * (micro ? micro.sy : 1);
    const tx = (v.x ?? 0);
    const ty = (v.y ?? 0) - (micro ? (a.height * (v.scale ?? 1) * (micro.sy - 1)) / 2 : 0);
    const m = [c * sx, s * sx, -s * sy, c * sy, 0, 0];
    m[4] = a.left + a.width / 2 + tx - m[0] * (a.width / 2) - m[2] * (a.height / 2);
    m[5] = a.top + a.height / 2 + ty - m[1] * (a.width / 2) - m[3] * (a.height / 2);
    matrix = m;
  }

  return { matrix, opacity, v };
}

/** Compile one frame of a `created` scene into flat deterministic `FrameIR`. */
export function compileFrameIR(scene, frame, { fps = 30, skipWrapper = false } = {}) {
  const doc = scene?.document ?? {};
  const layersMap = doc.layers ?? {};
  const support = inspectSceneCanvasSupport(scene, [frame]);

  const rawFx = (scene?.effects ?? []).filter(fx => frame >= fx.from && frame < fx.to);
  const userDimIds = [], userSharpIds = [];
  for (const [lid, l] of Object.entries(layersMap)) {
    const a = l?.asset;
    if (!a || a.type === 'backgrounds' || frame < a.from || frame >= a.to) continue;
    if (l.dimmed === true) userDimIds.push(lid);
    else if (l.dimmed === false) userSharpIds.push(lid);
  }
  let activeFx = rawFx;
  if (userDimIds.length || userSharpIds.length) {
    const sharpSet = new Set(userSharpIds), dimSet = new Set(userDimIds);
    let mergedIntoDof = false;
    activeFx = rawFx.map(fx => {
      if (fx.kind !== 'dof') return fx;
      mergedIntoDof = true;
      const baseDims = (fx.dimLayerIds ?? []).filter(id => !sharpSet.has(id));
      const baseActors = (fx.actorLayerIds ?? []).filter(id => !dimSet.has(id));
      return {
        ...fx,
        dimLayerIds: [...new Set([...baseDims, ...userDimIds])],
        actorLayerIds: [...new Set([...baseActors, ...userSharpIds])],
      };
    });
    if (!mergedIntoDof && userDimIds.length) {
      activeFx = [...activeFx, { id: 'user-focus-dof', kind: 'dof', dimLayerIds: userDimIds, actorLayerIds: userSharpIds, shadow: true, from: 0, to: scene.duration, z: 8000 }];
    }
  }

  const activePolish = (scene?.polish ?? []).filter(fx => frame >= fx.from && frame < fx.to);
  const microByLayer = {};
  for (const fx of activePolish) if (fx.kind === 'microMotion') microByLayer[fx.layerId] = fx;
  const overlayFx = [...activeFx, ...activePolish.filter(fx => fx.kind !== 'microMotion')];

  const gradesByLayer = new Map();
  for (const fx of overlayFx) if (fx.kind === 'actorGrade' && fx.layerId) gradesByLayer.set(fx.layerId, fx);

  // Collect DoF / focusRack / silhouette / actorClip per-layer overrides and global mood imgFilter
  let moodImgFilter = '';
  for (const fx of overlayFx) {
    if (fx.kind === 'mood') {
      const css = buildMoodFilterCss(fx);
      if (css) moodImgFilter = [moodImgFilter, css].filter(Boolean).join(' ');
    }
  }

  const dofBg = new Map();
  const dofDim = new Map();
  const dofActorShadow = new Set();
  const claimedByDofOrSil = new Set();
  const silhouetteByLayer = new Map();
  const focusRackByLayer = new Map();
  const clipByLayer = new Map();

  for (const fx of overlayFx) {
    if (fx.kind === 'dof') {
      if (fx.bgLayerId) {
        dofBg.set(fx.bgLayerId, `blur(${fx.blur ?? 3.5}px) brightness(${fx.dim ?? 0.92})`);
      }
      if (Array.isArray(fx.dimLayerIds)) {
        const dBlur = fx.dimBlur ?? 3.2, dBright = fx.dimBrightness ?? 0.68, dSat = fx.dimSaturate ?? 0.78, dOp = fx.dimOpacity ?? 1;
        for (const id of fx.dimLayerIds) {
          claimedByDofOrSil.add(id);
          dofDim.set(id, { filter: `blur(${dBlur}px) brightness(${dBright}) saturate(${dSat})`, opacity: dOp });
        }
      }
      if (fx.shadow !== false && Array.isArray(fx.actorLayerIds)) {
        for (const id of fx.actorLayerIds) {
          claimedByDofOrSil.add(id);
          dofActorShadow.add(id);
        }
      }
    } else if (fx.kind === 'focusRack') {
      const t = focusRackProgress(fx, frame);
      const dim = fx.dim ?? 0.74, sat = fx.saturate ?? 0.82, blur = fx.blur ?? 3.6;
      for (const [ids, k] of [[fx.fromLayerIds ?? [], t], [fx.toLayerIds ?? [], 1 - t]]) {
        for (const id of ids) {
          claimedByDofOrSil.add(id);
          focusRackByLayer.set(id, `blur(${(blur * k).toFixed(2)}px) brightness(${(1 - (1 - dim) * k).toFixed(3)}) saturate(${(1 - (1 - sat) * k).toFixed(3)})`);
        }
      }
    } else if (fx.kind === 'silhouette' && fx.layerId) {
      claimedByDofOrSil.add(fx.layerId);
      silhouetteByLayer.set(fx.layerId, {
        filter: 'brightness(0)',
        dropShadow: fx.style === 'crimson'
          ? { dx: 0, dy: 0, blur: 12, color: 'rgba(220,38,38,0.88)' }
          : { dx: 0, dy: 0, blur: 8, color: 'rgba(0,0,0,0.85)' },
      });
    } else if (fx.kind === 'actorClip' && fx.layerId) {
      clipByLayer.set(fx.layerId, Number(fx.clipBottomPct ?? 0));
    }
  }

  // Build visible layers in exact Z-order
  const layers = [];
  for (const [id, layer] of Object.entries(layersMap)) {
    const a = layer?.asset;
    if (!a || !visibleInHierarchy(layersMap, id, frame)) continue;
    const { matrix, opacity: hierOpacity, v } = compileLayerTransform(layersMap, id, frame, microByLayer);
    const dim = dofDim.get(id);
    const opacity = hierOpacity * (dim?.opacity ?? 1);
    if (opacity <= 0.001 || (v.scale ?? 1) <= 0.001) continue;

    const role = a.type === 'backgrounds' ? 'background' : 'object';
    const authoredZ = role === 'background' ? 0 : 100;
    const z = effectiveZ(role, layer, v.z, authoredZ);
    const sil = silhouetteByLayer.get(id) ?? null;
    const grade = sil ? null : (gradesByLayer.get(id) ?? null);
    const gradeCss = grade ? gradeFilterString(grade, null) : '';

    let filterCss;
    let dropShadow = null;
    if (sil) {
      filterCss = sil.filter;
      dropShadow = sil.dropShadow;
    } else {
      const filterParts = [];
      if (dofBg.has(id)) filterParts.push(dofBg.get(id));
      if (dim?.filter) filterParts.push(dim.filter);
      if (focusRackByLayer.has(id)) filterParts.push(focusRackByLayer.get(id));
      if (gradeCss || !claimedByDofOrSil.has(id)) {
        if (gradeCss) filterParts.push(gradeCss);
      }
      if (moodImgFilter) filterParts.push(moodImgFilter);
      filterCss = filterParts.join(' ').trim();
      if (dofActorShadow.has(id)) dropShadow = { dx: 8, dy: 12, blur: 10, color: 'rgba(10,16,28,0.32)' };
    }

    layers.push({
      id,
      z,
      order: layers.length,
      isBackground: role === 'background',
      width: a.width,
      height: a.height,
      parts: (a.parts ?? []).map(p => ({ src: p.src, left: p.left ?? 0, top: p.top ?? 0, width: p.width, height: p.height })),
      matrix,
      opacity,
      filter: filterCss,
      dropShadow,
      tint: grade?.tint ?? null,
      clipBottomPct: clipByLayer.get(id) ?? 0,
    });
  }
  layers.sort((a, b) => (a.z - b.z) || (a.order - b.order));

  const overlays = [];
  for (const fx of overlayFx) {
    if (fx.kind === 'contactShadow') overlays.push(compileContactShadow(fx, frame, layersMap));
    else if (fx.kind === 'mood') overlays.push(compileMoodOverlay(fx, frame));
    else if (fx.kind === 'lighting') overlays.push(compileLightingOverlay(fx, frame));
    else if (fx.kind === 'flash') {
      const local = frame - fx.from, dur = Math.max(1, fx.to - fx.from);
      overlays.push({
        kind: 'flash',
        z: fx.z ?? 25000,
        color: FLASH_COLORS[fx.color] ?? FLASH_COLORS.white,
        opacity: Math.max(0, 0.82 * (1 - local / dur)),
      });
    } else if (fx.kind === 'letterbox') {
      const dur = Math.max(1, fx.to - fx.from);
      const ramp = Math.min(8, Math.max(1, Math.floor(dur / 4)));
      const h = fx.height ?? 8;
      const pct = fx.hold ? h : interpolateClamp(frame, [fx.from, fx.from + ramp, fx.to - ramp, fx.to], [0, h, h, 0]);
      overlays.push({ kind: 'letterbox', z: fx.z ?? 8800, pct });
    } else if (fx.kind === 'emote') {
      overlays.push(compileEmote(fx, frame, fps, layersMap));
    }
  }
  for (const ext of compileExtendedOverlays(overlayFx, frame, fps, layersMap, evalSpring)) {
    overlays.push(ext);
  }
  overlays.sort((a, b) => a.z - b.z);

  // Panels (ComicPanelBox or fallback task.screenText)
  const rawPanel = scene?.panels?.find(p => frame >= p.from && frame < p.to) ?? null;
  const task = scene?.scriptPlan?.tasks?.find(t => frame >= t.from && frame < t.to) ?? null;
  let panel = null;
  if (rawPanel) {
    const local = Math.max(0, frame - rawPanel.from);
    const dur = Math.max(1, rawPanel.to - rawPanel.from);
    const style = rawPanel.style ?? 'system';
    const pop = evalSpring({ frame: local, fps, durationInFrames: style === 'speech' ? 5 : 10, config: { damping: 12, stiffness: 320, mass: 0.68 } });
    const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
    const left = rawPanel.left ?? (rawPanel.side === 'left' ? 90 : rawPanel.side === 'center' ? 540 : 920);
    const top = rawPanel.top ?? 170;
    const width = rawPanel.width ?? 880;
    const progress = clamp01(Math.min(0.999999, local / dur));
    const speechText = String(rawPanel.text ?? '');
    const activeWordIdx = style === 'speech' && rawPanel.highlightWords === true ? activeCaptionWordIndex(speechText, progress) : -1;
    panel = {
      kind: 'panel',
      z: 9000,
      style,
      variant: rawPanel.variant ?? 'normal',
      left,
      top,
      width,
      side: rawPanel.side ?? 'right',
      title: rawPanel.title ?? null,
      text: speechText,
      speakerColor: rawPanel.speakerColor ?? null,
      seed: rawPanel.seed ?? 11,
      noTail: rawPanel.noTail === true,
      tailTipX: rawPanel.tailTipX,
      tailTipY: rawPanel.tailTipY,
      pop,
      fadeOut,
      activeWordIdx,
      ...(rawPanel.typography ? { typography: rawPanel.typography } : {}),
    };
  } else if (task?.screenText) {
    panel = {
      kind: 'screenText',
      z: 9000,
      left: 850,
      top: 180,
      width: 840,
      text: String(task.screenText),
    };
  }

  // Subtitles
  const cue = (scene?.subtitleCues ?? scene?.cues ?? []).find(c => frame >= c.from && frame < c.to) ?? null;
  let subtitle = null;
  if (cue) {
    const isV2Sub = cue.typography === 'v2' || scene?.typography === 'v2';
    const subSegments = isV2Sub ? [{ text: String(cue.text ?? '').trim() }] : splitSubtitleSegments(cue.text ?? '', 84);
    const chunks = subSegments.map(s => s.text);
    const cueDur = Math.max(1, (cue.to ?? 1) - (cue.from ?? 0));
    const cueProgress = Math.max(0, Math.min(0.999999, (frame - (cue.from ?? 0)) / cueDur));
    const { index: rawIdx, localProgress: chunkProgress } = weightedChunkAt(chunks, cueProgress);
    const caption = rawIdx >= 0 ? (chunks[rawIdx] ?? '') : '';
    if (caption.trim()) {
      const captionStyle = scene.captionStyle ?? 'classic';
      const activeWord = captionStyle === 'classic' ? -1 : activeCaptionWordIndex(caption, chunkProgress);
      subtitle = {
        z: 10000,
        text: caption,
        captionStyle,
        activeWord,
        highlightColor: cue.highlightColor ?? '#fde047',
        ...(isV2Sub ? { typography: 'v2' } : {}),
      };
    }
  }

  const transition = Number.isFinite(scene?.duration)
    ? transitionOverlay(doc.transitions, frame, scene.duration)
    : null;

  const sceneComposite = skipWrapper
    ? null
    : compileSceneWrapper(scene, frame, f => compileFrameIR(scene, f, { fps, skipWrapper: true }));

  return {
    version: FRAME_IR_VERSION,
    width: CANVAS_WIDTH,
    height: CANVAS_HEIGHT,
    frame,
    supported: support.supported,
    unsupportedEffects: support.unsupportedEffects,
    layers,
    overlays,
    panel,
    subtitle,
    transition,
    sceneComposite,
  };
}
