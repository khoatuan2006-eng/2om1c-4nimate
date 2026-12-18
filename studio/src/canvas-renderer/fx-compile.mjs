// Extended FrameIR compilers for the 29 additional FX kinds in ComicFxOverlays.tsx & CreatedScene.tsx.
// Pure ESM with zero Remotion or Node imports.
import { valueAt } from '../model.mjs';
import { parallaxMatrix } from '../composition/parallax.mjs';
import { hierarchy, multiply, worldMatrix } from '../composition/scene-graph.mjs';
import { swarmPaths } from '../composition/bug-swarm.mjs';
import {
  AURA_PRESETS,
  CUT_TRANSITION_DEFAULTS,
  FILM_BURN_PRESETS,
  FLASH_COLORS,
  FOREGROUND_PARALLAX,
  IMPACT_COLORS,
  IMPACT_FRAME_STYLES,
  LINE_PRESETS,
  PARTICLE_PRESETS,
  SFX_STYLES,
  SIGNATURE_FX_PRESETS,
  SLASH_WAVE_COLORS,
  TITLE_CARD_THEMES,
  TRAIL_COLORS,
  auraEnvelope,
  beatPulseEnvelope,
  beatPunchAt,
  eyeCutProgress,
  gradeFilterString,
  reactionCornerProgress,
  steppedJitter,
} from '../composition/fx-presets.mjs';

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

function actorDelta(layersMap, layerId, frame) {
  const layer = layerId ? layersMap?.[layerId] : null;
  if (!layer) return { dx: 0, dy: 0, sRatio: 1, opacity: 1 };
  const v = valueAt(layer, frame);
  const dx = (v.x ?? 0) - (layer.base?.x ?? 0);
  const dy = (v.y ?? 0) - (layer.base?.y ?? 0);
  const sRatio = layer.base?.scale ? (v.scale ?? layer.base.scale) / layer.base.scale : 1;
  return { dx, dy, sRatio, opacity: v.opacity ?? 1 };
}

function actorPartsCrop(layersMap, layerId, faceTopRatio = 0.3) {
  const a = layerId ? layersMap?.[layerId]?.asset : null;
  if (!a?.parts?.length) return null;
  const face = a.parts.length > 1
    ? a.parts[a.parts.length - 1]
    : { left: 0, top: 0, width: a.width, height: a.height * faceTopRatio };
  return {
    width: a.width,
    height: a.height,
    face,
    parts: a.parts.map(p => ({ src: p.src, left: p.left ?? 0, top: p.top ?? 0, width: p.width, height: p.height })),
  };
}

function compileTrail(fx, frame, layersMap) {
  const layer = fx.layerId ? layersMap?.[fx.layerId] : null;
  const a = layer?.asset;
  if (!layer || !a?.parts?.length) return [];
  const copies = Math.max(1, Math.min(5, fx.copies ?? 3));
  const step = Math.max(1, Math.min(6, fx.step ?? 2));
  const tint = TRAIL_COLORS[fx.color] ?? fx.color ?? TRAIL_COLORS.cyan;
  const vNow = valueAt(layer, frame);
  const useCamera = Boolean(layer.parentId || hierarchy(layersMap, fx.layerId).some(id => layersMap[id]?.camera?.enabled));
  const parts = a.parts.map(p => ({ src: p.src, left: p.left ?? 0, top: p.top ?? 0, width: p.width, height: p.height }));

  const out = [];
  for (let k = 1; k <= copies; k++) {
    const ghostFrame = Math.max(fx.from, frame - k * step);
    if (ghostFrame === frame) continue;
    const vGhost = valueAt(layer, ghostFrame);
    const dist = Math.hypot((vNow.x ?? 0) - (vGhost.x ?? 0), (vNow.y ?? 0) - (vGhost.y ?? 0));
    if (dist <= 4) continue;
    const opacity = Math.max(0.08, (0.46 - k * 0.11) * (vGhost.opacity ?? 1));
    let matrix;
    if (useCamera) {
      matrix = multiply(parallaxMatrix(layersMap, fx.layerId, frame), worldMatrix(layersMap, fx.layerId, ghostFrame));
    } else {
      const r = (vGhost.rotation ?? 0) * Math.PI / 180;
      const c = Math.cos(r), s = Math.sin(r);
      const sx = (vGhost.scale ?? 1) * (vGhost.flipX ? -1 : 1);
      const sy = (vGhost.scale ?? 1) * (vGhost.flipY ? -1 : 1);
      const m = [c * sx, s * sx, -s * sy, c * sy, 0, 0];
      m[4] = a.left + a.width / 2 + (vGhost.x ?? 0) - m[0] * (a.width / 2) - m[2] * (a.height / 2);
      m[5] = a.top + a.height / 2 + (vGhost.y ?? 0) - m[1] * (a.width / 2) - m[3] * (a.height / 2);
      matrix = m;
    }
    out.push({
      kind: 'trailGhost',
      z: Math.max(1, (fx.z ?? 96) - k),
      width: a.width,
      height: a.height,
      parts,
      matrix,
      opacity,
      tint,
    });
  }
  return out;
}

function compileAura(fx, frame, layersMap) {
  const preset = AURA_PRESETS[fx.preset] ?? AURA_PRESETS.power;
  const local = frame - fx.from, dur = Math.max(1, fx.to - fx.from);
  const { dx, dy, sRatio, opacity: layerOp } = actorDelta(layersMap, fx.layerId, frame);
  const env = Math.min(1, auraEnvelope(local, dur) * (fx.intensity ?? 1) * layerOp);
  const x = fx.x ?? 960, y = fx.y ?? 960, height = fx.height ?? 750;

  if (fx.style === 'ink') {
    const INK_PALETTES = {
      rage: { outer: '#d9382e', inner: '#f26b3a', ink: '#0f1014' },
      cyan: { outer: '#2a8bc7', inner: '#7cc4eb', ink: '#0f1014' },
      dark: { outer: '#5b21b6', inner: '#8b5cf6', ink: '#0f1014' },
      power: { outer: '#d97706', inner: '#f5b971', ink: '#0f1014' },
    };
    const pal = INK_PALETTES[fx.preset] ?? INK_PALETTES.rage;
    const iw = Math.round(Math.min(1080, Math.max(520, height * 0.94)));
    const ih = Math.round(Math.min(1180, Math.max(640, height * 1.08)));
    const left = Math.round(x + dx - iw / 2);
    const top = Math.round(Math.min(1140, y + dy) - ih + 24);
    return { kind: 'aura', style: 'ink', z: fx.z ?? 95, frame, left, top, w: iw, h: ih, opacity: env, sRatio, pal };
  }
  if (fx.style === 'cel') {
    const cw = Math.round(Math.min(1100, Math.max(460, height * 0.92)));
    const ch = Math.round(Math.min(1180, Math.max(580, height * 1.04)));
    const left = Math.round(x + dx - cw / 2);
    const top = Math.round(y + dy - ch + 36);
    return { kind: 'aura', style: 'cel', z: fx.z ?? 95, frame, local, left, top, w: cw, h: ch, opacity: env, sRatio, preset };
  }
  const jx = steppedJitter(11, frame, preset.step) * 7;
  const jy = steppedJitter(23, frame, preset.step) * 5;
  const sc = (1 + steppedJitter(37, frame, preset.step) * 0.055) * sRatio;
  const w = Math.round(height * 0.76), h = Math.round(height * 1.10);
  const left = Math.round(x + dx - w / 2 + jx), top = Math.round(y + dy - h + 32 + jy);
  return { kind: 'aura', style: 'classic', z: fx.z ?? 95, frame, local, left, top, w, h, opacity: env, sRatio: sc, preset };
}

function compileLines(fx, frame) {
  const preset = LINE_PRESETS[fx.preset] ?? LINE_PRESETS.focus;
  const color = fx.color ?? preset.color;
  return { kind: 'lines', z: fx.z ?? 8500, frame, preset, color, opacity: fx.opacity ?? 1 };
}

function compileParticles(fx, frame) {
  const preset = PARTICLE_PRESETS[fx.preset] ?? PARTICLE_PRESETS.sparks;
  const local = frame - fx.from;
  const dur = Math.max(1, fx.to - fx.from);
  const defaultZ = (preset.dir === 'smoke' || preset.dir === 'rain') ? 8420 : 8400;
  return {
    kind: 'particles',
    z: fx.z ?? defaultZ,
    frame,
    local,
    dur,
    preset,
    opacity: fx.opacity ?? 1,
    x: fx.x ?? 960,
    y: fx.y ?? 540,
  };
}

function compileForeground(fx, frame, layersMap) {
  let ox = 0, oy = 0, sc = 1;
  const bg = fx.bgLayerId ? layersMap?.[fx.bgLayerId] : null;
  if (bg?.camera?.enabled) {
    const v = valueAt({ base: bg.camera.base, keys: bg.camera.keys }, frame);
    sc = 1 + ((v.scale ?? 1) - 1) * FOREGROUND_PARALLAX;
    ox = -(v.x ?? 0) * FOREGROUND_PARALLAX;
    oy = -(v.y ?? 0) * FOREGROUND_PARALLAX;
  }
  return {
    kind: 'foreground',
    z: fx.z ?? 8300,
    preset: fx.preset,
    frame,
    opacity: fx.opacity ?? 0.9,
    ox,
    oy,
    sc,
  };
}

function compileCutTransitionOverlay(fx, frame) {
  const preset = fx.preset ?? 'glitch-slam';
  if (CUT_TRANSITION_DEFAULTS[preset]?.outgoing) return null;
  const dur = Math.max(1, fx.to - fx.from);
  const p = clamp01((frame - fx.from) / dur);
  const def = CUT_TRANSITION_DEFAULTS[preset] ?? CUT_TRANSITION_DEFAULTS['glitch-slam'];
  return {
    kind: 'cutTransition',
    z: fx.z ?? 8950,
    preset,
    p,
    accent: fx.color ?? def.accent,
  };
}

function compileEyeCut(fx, frame, layersMap) {
  const p = eyeCutProgress(fx, frame);
  if (p <= 0.001) return null;
  const crop = actorPartsCrop(layersMap, fx.layerId, 0.3);
  return {
    kind: 'eyeCut',
    z: fx.z ?? 8940,
    frame,
    p,
    side: fx.side,
    style: fx.style,
    actorX: fx.actorX ?? 960,
    accent: fx.accent ?? '#7dd3fc',
    flipX: Boolean(fx.flipX),
    crop,
  };
}

function compileReactionCorner(fx, frame, layersMap) {
  const p = reactionCornerProgress(fx, frame);
  if (p <= 0.001) return null;
  const crop = actorPartsCrop(layersMap, fx.layerId, 0.38);
  return {
    kind: 'reactionCorner',
    z: fx.z ?? 8935,
    p,
    corner: String(fx.corner ?? 'top-right'),
    style: fx.style ?? 'comic',
    accent: fx.accent ?? null,
    flipX: Boolean(fx.flipX),
    label: fx.label ?? null,
    crop,
  };
}

function compileMangaPanel(fx, frame, fps, evalSpring, layersMap) {
  const crop = actorPartsCrop(layersMap, fx.layerId, 0.35);
  if (!crop) return null;
  const local = Math.max(0, frame - fx.from), dur = Math.max(1, fx.to - fx.from);
  const p = evalSpring({ frame: local, fps, durationInFrames: 10, config: { damping: 12, stiffness: 360, mass: 0.55 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  return {
    kind: 'mangaPanel',
    z: fx.z ?? 8920,
    frame,
    local,
    p,
    fadeOut,
    side: fx.side ?? 'left',
    enter: fx.enter,
    slant: fx.slant,
    backdrop: fx.backdrop ?? 'speed-blue',
    flipX: Boolean(fx.flipX),
    label: fx.label ?? null,
    strike: Boolean(fx.strike),
    crop,
  };
}

function compileTitleCard(fx, frame, fps, evalSpring) {
  const dur = Math.max(1, fx.to - fx.from);
  const local = Math.max(0, frame - fx.from);
  const style = fx.style ?? 'hero-title';
  const theme = TITLE_CARD_THEMES[fx.theme] ?? TITLE_CARD_THEMES.crimson;
  const title = String(fx.title ?? '');
  const subtitle = fx.subtitle ? String(fx.subtitle) : null;
  const kicker = fx.kicker ? String(fx.kicker) : null;

  if (style === 'soft-title' || style === 'soft-tag') {
    const big = style === 'soft-title';
    const left = fx.to - frame;
    const out = interpolateClamp(left, [0, big ? 10 : 6], [0, 1]);
    const words = title.trim().toLocaleUpperCase('vi').split(/\s+/).filter(Boolean);
    const wordAnim = words.map((text, i) => ({
      text,
      pop: evalSpring({ frame: local - i * (big ? 4 : 2), fps, config: { damping: big ? 9 : 11, stiffness: big ? 190 : 240, mass: 0.6 } }),
    }));
    return {
      kind: 'titleCard',
      style,
      z: fx.z ?? 9350,
      themeKey: fx.theme ?? 'crimson',
      side: fx.side ?? (big ? 'center' : 'left'),
      y: fx.y ?? (big ? 840 : 800),
      big,
      out,
      fadeInBg: interpolateClamp(local, [0, 12], [0, 1]),
      subOp: interpolateClamp(local, [18, 30], [0, 1]),
      subY: interpolateClamp(local, [18, 30], [16, 0]),
      words: wordAnim,
      subtitle,
    };
  }

  if (style === 'cinema-title') {
    const fadeOut = dur - local <= 10 ? Math.max(0, (dur - local) / 10) : 1;
    const fadeIn = interpolateClamp(local, [0, 14], [0, 1]);
    const revealPct = interpolateClamp(local, [0, 18], [0, 100]);
    const easeReveal = 1 - Math.pow(1 - revealPct / 100, 3);
    return {
      kind: 'titleCard',
      style,
      z: fx.z ?? 9350,
      opacity: fadeIn * fadeOut,
      easeReveal,
      subOp: interpolateClamp(local, [10, 24], [0, 1]),
      lines: title.split(/\n+/).map(s => s.trim()).filter(Boolean),
      side: fx.side,
      subtitle,
    };
  }

  if (style === 'cinema-tag') {
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    const slide = interpolateClamp(local, [0, 10], [1, 0]);
    const easeSlide = slide * slide * slide;
    return {
      kind: 'titleCard',
      style,
      z: fx.z ?? 9350,
      opacity: fadeOut * Math.min(1, local / 5),
      easeSlide,
      side: fx.side,
      y: fx.y ?? 780,
      title,
    };
  }

  if (style === 'faction-banner') {
    const slide = evalSpring({ frame: local, fps, durationInFrames: 14, config: { damping: 13, stiffness: 240, mass: 0.7 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    return {
      kind: 'titleCard',
      style,
      z: fx.z ?? 9350,
      theme,
      opacity: fadeOut * Math.min(1, local / 4),
      slide,
      shineX: interpolateClamp(local, [8, 30], [-140, 120]),
      side: fx.side,
      y: fx.y ?? 810,
      title,
      subtitle,
    };
  }

  if (style === 'chapter-flash') {
    const pop = evalSpring({ frame: local, fps, durationInFrames: 12, config: { damping: 11, stiffness: 280, mass: 0.65 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    return {
      kind: 'titleCard',
      style,
      z: fx.z ?? 9350,
      theme,
      local,
      opacity: fadeOut * Math.min(1, local / 3),
      pop,
      side: fx.side,
      y: fx.y,
      title,
    };
  }

  // hero-title
  const fadeOut = dur - local <= 10 ? Math.max(0, (dur - local) / 10) : 1;
  const words = title.trim().split(/\s+/).filter(Boolean);
  const wordAnim = words.map((w, wi) => {
    const wl = Math.max(0, local - wi * 4);
    const ws = evalSpring({ frame: wl, fps, durationInFrames: 14, config: { damping: 11, stiffness: 270, mass: 0.72 } });
    const sc = local < wi * 4 ? 1.9 : 1 + (1 - ws) * 0.75;
    const op = local < wi * 4 ? 0 : Math.min(1, wl / 3);
    const rgb = wl < 9 ? (1 - wl / 9) * 8 : 0;
    return { text: w, sc, op, rgb, fiery: words.length > 1 && wi > 0 };
  });
  return {
    kind: 'titleCard',
    style: 'hero-title',
    z: fx.z ?? 9350,
    theme,
    frame,
    local,
    fadeOut,
    vignetteOp: interpolateClamp(local, [0, 10], [0, 1]) * fadeOut,
    flareP: interpolateClamp(local, [0, 14], [0, 1]),
    flareOp: interpolateClamp(local, [0, 3, 14], [0.9, 1, 0]),
    barW: interpolateClamp(local, [8, 26], [0, 680]),
    subOp: interpolateClamp(local, [14, 26], [0, 1]),
    subY: interpolateClamp(local, [14, 26], [18, 0]),
    shinePos: interpolateClamp(local, [26, 62], [-30, 130]),
    shineOp: local >= 26 && local <= 62 ? Math.sin(((local - 26) / 36) * Math.PI) ** 3 * 0.45 : 0,
    crest: fx.crest ?? 'spiral',
    y: fx.y,
    kicker,
    words: wordAnim,
    subtitle,
  };
}

/**
 * Compile extended overlays & layer modifiers. Returns array of compiled overlay items
 * (including splitPanel tints at z:85 + border at fx.z).
 */
export function compileExtendedOverlays(overlayFx, frame, fps, layersMap, evalSpring) {
  const items = [];
  for (const fx of overlayFx) {
    switch (fx.kind) {
      case 'aura':
        items.push(compileAura(fx, frame, layersMap));
        break;
      case 'lines':
        items.push(compileLines(fx, frame));
        break;
      case 'particles':
        items.push(compileParticles(fx, frame));
        break;
      case 'impact': {
        const dur = Math.max(1, fx.to - fx.from);
        const p = clamp01((frame - fx.from) / dur);
        items.push({
          kind: 'impact',
          z: fx.z ?? 8700,
          p,
          cx: fx.x ?? 960,
          cy: fx.y ?? 540,
          color: IMPACT_COLORS[fx.color] ?? IMPACT_COLORS.white,
        });
        break;
      }
      case 'lightning':
        items.push({ kind: 'lightning', z: fx.z ?? 8600, frame, x: fx.x ?? 960, color: fx.color ?? '#93c5fd' });
        break;
      case 'sfxText': {
        const st = SFX_STYLES[fx.style] ?? SFX_STYLES.impact;
        const local = Math.max(0, frame - fx.from);
        const sc = evalSpring({ frame: local, fps, durationInFrames: 14, config: { damping: 9, stiffness: 210, mass: 0.55 } });
        const jx = steppedJitter(1701, frame, 3) * 4, jy = steppedJitter(1702, frame, 3) * 4;
        const fadeOut = (fx.to - frame) <= 4 ? Math.max(0, (fx.to - frame) / 4) : 1;
        items.push({
          kind: 'sfxText',
          z: fx.z ?? 9200,
          frame,
          style: fx.style ?? 'impact',
          st,
          text: String(fx.text ?? ''),
          at: fx.at ?? 'top-right',
          ...(Number.isFinite(fx.x) && Number.isFinite(fx.y) ? { x: fx.x, y: fx.y } : {}),
          ...(fx.typography ? { typography: fx.typography } : {}),
          rotate: fx.rotate ?? (fx.style === 'glitch' ? -6 : -8),
          sc,
          jx,
          jy,
          opacity: fadeOut,
        });
        break;
      }
      case 'cutTransition': {
        const ov = compileCutTransitionOverlay(fx, frame);
        if (ov) items.push(ov);
        break;
      }
      case 'trail':
        for (const ghost of compileTrail(fx, frame, layersMap)) items.push(ghost);
        break;
      case 'filmBurn': {
        const colors = FILM_BURN_PRESETS[fx.preset] ?? FILM_BURN_PRESETS.warm;
        const dur = Math.max(1, fx.to - fx.from);
        const p = clamp01((frame - fx.from) / dur);
        const env = interpolateClamp(p, [0, 0.25, 0.75, 1], [0, 1, 0.92, 0]) * (fx.opacity ?? 0.85);
        items.push({ kind: 'filmBurn', z: fx.z ?? 8450, frame, colors, opacity: env });
        break;
      }
      case 'halftone': {
        const dur = Math.max(1, fx.to - fx.from);
        const fade = Math.min(5, dur / 3);
        const env = interpolateClamp(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0]) * (fx.opacity ?? 0.42);
        items.push({ kind: 'halftone', z: fx.z ?? 8150, opacity: env });
        break;
      }
      case 'portalGlow': {
        const dur = Math.max(1, fx.to - fx.from);
        const fade = Math.min(6, dur / 3);
        const env = interpolateClamp(frame, [fx.from, fx.from + fade, fx.to - fade, fx.to], [0, 1, 1, 0]) * (fx.opacity ?? 0.88);
        const pulse = 0.9 + Math.sin((frame - fx.from) * 0.18) * 0.1;
        items.push({
          kind: 'portalGlow',
          z: fx.z ?? 90,
          x: fx.x ?? 960,
          y: fx.y ?? 540,
          size: fx.size ?? 620,
          color: fx.color ?? '#38bdf8',
          pulse,
          opacity: env,
        });
        break;
      }
      case 'swarm':
        items.push({ kind: 'swarm', z: fx.z ?? 8380, paths: swarmPaths(fx, frame) });
        break;
      case 'impactFrame': {
        const styleKey = fx.style ?? 'invert';
        const filter = IMPACT_FRAME_STYLES[styleKey] ?? IMPACT_FRAME_STYLES.invert;
        const local = frame - fx.from;
        items.push({ kind: 'impactFrame', z: fx.z ?? 8960, styleKey, filter, showRays: local === 0 });
        break;
      }
      case 'splitPanel': {
        const slant = fx.slant ?? 9;
        const local = Math.max(0, frame - fx.from);
        const sweep = Math.min(1, (local + 1) / 6);
        const jaggedPts = fx.jagged
          ? Array.from({ length: 10 }, (_, i) => {
              const t = i / 9;
              const xTop = Math.round(1920 * ((50 + slant) / 100));
              const xBot = Math.round(1920 * ((50 - slant) / 100));
              const baseX = xTop + (xBot - xTop) * t;
              const zig = (i === 0 || i === 9) ? 0 : ((i % 2 === 1 ? 1 : -1) * (26 + hash01(3100 + i) * 22) + steppedJitter(3150 + i, frame, 3) * 14);
              return [Math.round(baseX + zig), Math.round(t * 1080)];
            })
          : null;
        items.push({
          kind: 'splitPanelTint',
          z: 85,
          slant,
          jaggedPts,
          leftTint: fx.leftTint ?? (fx.jagged ? 'rgba(14,116,184,0.34)' : 'rgba(14,165,233,0.22)'),
          rightTint: fx.rightTint ?? (fx.jagged ? 'rgba(185,28,28,0.36)' : 'rgba(220,38,38,0.22)'),
        });
        items.push({
          kind: 'splitPanelBorder',
          z: fx.z ?? 8850,
          slant,
          sweep,
          gutter: fx.gutter ?? 14,
          borderColor: fx.borderColor ?? '#0f172a',
          accentColor: fx.accentColor ?? '#e2e8f0',
          jaggedPts,
        });
        break;
      }
      case 'foreground': {
        const fg = compileForeground(fx, frame, layersMap);
        if (fg) items.push(fg);
        break;
      }
      case 'slashWave': {
        const dur = Math.max(1, fx.to - fx.from);
        const local = Math.max(0, frame - fx.from);
        const p = clamp01(local / dur);
        items.push({
          kind: 'slashWave',
          z: fx.z ?? 8740,
          frame,
          local,
          dur,
          p,
          style: fx.style ?? 'diagonal-slash',
          colors: SLASH_WAVE_COLORS[fx.color] ?? SLASH_WAVE_COLORS.crimson,
          cx: fx.x ?? 960,
          cy: fx.y ?? 540,
          angle: fx.angle ?? -22,
        });
        break;
      }
      case 'beatPulse': {
        const p = beatPulseEnvelope(frame - fx.from, fx.interval ?? 15) * (fx.intensity ?? 0.85);
        items.push({
          kind: 'beatPulse',
          z: fx.z ?? 8360,
          style: fx.style ?? 'edge-glow',
          colors: SLASH_WAVE_COLORS[fx.color] ?? SLASH_WAVE_COLORS.crimson,
          op: clamp01(p),
        });
        break;
      }
      case 'titleCard':
        items.push(compileTitleCard(fx, frame, fps, evalSpring));
        break;
      case 'eyeCut': {
        const ec = compileEyeCut(fx, frame, layersMap);
        if (ec) items.push(ec);
        break;
      }
      case 'reactionCorner': {
        const rc = compileReactionCorner(fx, frame, layersMap);
        if (rc) items.push(rc);
        break;
      }
      case 'mangaPanel': {
        const mp = compileMangaPanel(fx, frame, fps, evalSpring, layersMap);
        if (mp) items.push(mp);
        break;
      }
      case 'backdrop':
        items.push({ kind: 'backdrop', z: fx.z ?? 80, local: Math.max(0, frame - fx.from), preset: fx.preset ?? 'speed-orange' });
        break;
      case 'actionMark': {
        const local = Math.max(0, frame - fx.from), dur = Math.max(1, fx.to - fx.from);
        const pop = evalSpring({ frame: local, fps, durationInFrames: 8, config: { damping: 10, stiffness: 320, mass: 0.45 } });
        const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
        const { dx, dy } = actorDelta(layersMap, fx.layerId, frame);
        items.push({
          kind: 'actionMark',
          z: fx.z ?? 9500,
          frame,
          local,
          pop,
          opacity: fadeOut,
          preset: fx.preset ?? 'turn',
          baseX: (fx.x ?? 960) + dx,
          footY: (fx.y ?? 960) + dy,
          hRef: fx.height ?? 750,
          side: fx.side,
          flipX: Boolean(fx.flipX),
        });
        break;
      }
      case 'popText': {
        const local = Math.max(0, frame - fx.from), dur = Math.max(1, fx.to - fx.from);
        const pop = evalSpring({ frame: local, fps, durationInFrames: 10, config: { damping: 9, stiffness: 300, mass: 0.5 } });
        const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
        items.push({
          kind: 'popText',
          z: fx.z ?? 9600,
          pop,
          opacity: fadeOut,
          color: fx.color ?? 'gold',
          at: fx.at ?? 'top-right',
          ...(Number.isFinite(fx.x) && Number.isFinite(fx.y) ? { x: fx.x, y: fx.y } : {}),
          ...(fx.typography ? { typography: fx.typography } : {}),
          rotate: fx.rotate ?? -6,
          text: String(fx.text ?? ''),
          subtext: fx.subtext ? String(fx.subtext) : null,
        });
        break;
      }
      case 'signatureFx': {
        const cfg = SIGNATURE_FX_PRESETS[fx.preset];
        if (!cfg) break;
        const local = Math.max(0, frame - fx.from), dur = Math.max(1, fx.to - fx.from);
        items.push({
          kind: 'signatureFx',
          z: fx.z ?? 8960,
          cfg,
          preset: fx.preset,
          local,
          dur,
          intensity: fx.intensity ?? 1,
          x: fx.x ?? 960,
          y: fx.y ?? 440,
          text: fx.text ? String(fx.text) : null,
          pop: cfg.kind === 'eye'
            ? evalSpring({ frame: local, fps, durationInFrames: 8, config: { damping: 12, stiffness: 320, mass: 0.6 } })
            : 1,
        });
        break;
      }
    }
  }
  return items;
}

/**
 * Compile scene-level wrappers (`cutTransition` outgoing soft transitions, `beatPunch`, `hitstop`)
 * matching `CreatedScene.tsx` L173-218.
 */
export function compileSceneWrapper(scene, frame, compileInnerFn) {
  const effects = scene?.effects ?? [];
  const fx = effects.find(e => e.kind === 'cutTransition' && CUT_TRANSITION_DEFAULTS[e.preset]?.outgoing && e.from > 0 && frame >= e.from && frame < e.to) ?? null;
  const punchFx = effects.find(e => e.kind === 'beatPunch' && frame >= e.from && frame < e.to) ?? null;
  const punch = punchFx ? beatPunchAt(punchFx, frame) : null;
  const hsFx = effects.find(e => e.kind === 'hitstop' && frame >= e.from && frame < e.to) ?? null;

  let move = null;
  let outgoing = null;
  if (fx) {
    const p = (frame - fx.from + 1) / (fx.to - fx.from + 1);
    const smooth = p * p * (3 - 2 * p), glide = 1 - Math.pow(1 - p, 3);
    if (fx.preset === 'slide-left' || fx.preset === 'slide-right') {
      const dir = fx.preset === 'slide-left' ? -1 : 1;
      const blur = Math.sin(Math.PI * glide) * 7;
      move = {
        out: { tx: dir * glide * 1920, ty: 0, scale: 1, opacity: 1, blur },
        live: { tx: -dir * (1 - glide) * 1920, ty: 0, scale: 1, opacity: 1, blur },
      };
    } else if (fx.preset === 'zoom-through') {
      move = {
        out: { tx: 0, ty: 0, scale: 1 + 0.4 * smooth, originX: 960, originY: 162, opacity: 1 - smooth, blur: 0 },
        live: { tx: 0, ty: 0, scale: 1 + 0.14 * (1 - glide), originX: 960, originY: 162, opacity: 1, blur: 0 },
      };
    } else {
      move = {
        out: { tx: 0, ty: 0, scale: 1, opacity: 1 - smooth, blur: 0 },
        live: { tx: 0, ty: 0, scale: 1, opacity: 1, blur: 0 },
      };
    }
    outgoing = { ir: compileInnerFn(fx.from - 1), z: 29000, transform: move.out };
  }

  let hitstop = null;
  let hsFilter = null;
  let hsZoom = 1, hsShakeX = 0, hsShakeY = 0;
  if (hsFx) {
    const hsFrozen = frame >= hsFx.hitFrom && frame < hsFx.hitFrom + hsFx.hitFrames;
    const hsAfter = frame >= hsFx.hitFrom + hsFx.hitFrames
      ? Math.max(0, 1 - (frame - (hsFx.hitFrom + hsFx.hitFrames)) / 10)
      : 0;
    if (hsAfter > 0) {
      hsShakeX = Math.round(steppedJitter(41, frame, 1) * (hsFx.shake ?? 24) * hsAfter);
      hsShakeY = Math.round(steppedJitter(67, frame, 1) * (hsFx.shake ?? 24) * 0.7 * hsAfter);
    }
    if (hsFrozen) {
      hsFilter = hsFx.flash === 'bw'
        ? 'grayscale(1) contrast(2.2) invert(1)'
        : hsFx.flash === 'crimson'
          ? 'sepia(1) hue-rotate(-50deg) saturate(3) contrast(1.5)'
          : hsFx.flash === 'white'
            ? 'brightness(2.1) contrast(1.4)'
            : null;
      hsZoom = hsFx.zoom ?? 1.09;
      hitstop = { ir: compileInnerFn(hsFx.hitFrom), z: 28000 };
    } else if (hsAfter > 0) {
      hsZoom = 1 + ((hsFx.zoom ?? 1.09) - 1) * hsAfter;
    }
  }

  let wrapper = null;
  if (punch || hsZoom !== 1 || hsShakeX || hsShakeY || hsFilter) {
    const split = punch && punch.rgb > 2.5 ? punch.rgb : 0;
    const brightCss = punch?.flash ? `brightness(${(1 + punch.flash * 2.4).toFixed(3)}) saturate(${(1 + punch.flash).toFixed(3)})` : '';
    const filter = [brightCss, hsFilter ?? ''].filter(Boolean).join(' ').trim() || null;
    if (punch) {
      wrapper = {
        x: punch.x,
        y: punch.y,
        rotate: punch.rotate,
        scale: punch.scale,
        rgbSplit: split,
        filter,
      };
    } else {
      wrapper = {
        x: hsShakeX,
        y: hsShakeY,
        rotate: 0,
        scale: hsZoom,
        rgbSplit: 0,
        filter,
      };
    }
  }

  let bars = null;
  if (fx || punchFx) {
    const barFx = effects.find(e => e.kind === 'letterbox' && e.hold && frame >= e.from && frame < e.to);
    if (barFx) bars = { kind: 'letterbox', z: 29500, pct: barFx.height ?? 8 };
  }

  if (!outgoing && !hitstop && !wrapper && !bars && !move) return null;
  return {
    liveTransform: move?.live ?? null,
    outgoing,
    hitstop,
    wrapper,
    bars,
  };
}

/** Collect every image `src` referenced by a compiled FrameIR (layers, overlays, nested transitions). */
export function collectIRImageSrcs(ir, outSet = new Set()) {
  if (!ir) return outSet;
  for (const layer of ir.layers ?? []) {
    for (const p of layer.parts ?? []) if (p?.src) outSet.add(p.src);
  }
  for (const ov of ir.overlays ?? []) {
    if (ov.parts) for (const p of ov.parts) if (p?.src) outSet.add(p.src);
    if (ov.crop?.parts) for (const p of ov.crop.parts) if (p?.src) outSet.add(p.src);
  }
  if (ir.sceneComposite?.outgoing?.ir) collectIRImageSrcs(ir.sceneComposite.outgoing.ir, outSet);
  if (ir.sceneComposite?.hitstop?.ir) collectIRImageSrcs(ir.sceneComposite.hitstop.ir, outSet);
  return outSet;
}

export { gradeFilterString };
