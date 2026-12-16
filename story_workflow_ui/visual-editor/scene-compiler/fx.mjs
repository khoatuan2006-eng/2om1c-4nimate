// Effects: authored overlays. Per actor (emote, action mark, aura, trail, silhouette, emote per face step) and per cut
// (a registry of emitters run in a fixed order; the order of `effects` is part of the compiled result).
// To add a cut effect: validate its field in validate.mjs, append an emitter to CUT_FX, draw it in ComicFxOverlays.tsx.
import { CUT_TRANSITION_DEFAULTS, FOREGROUND_NAMES, SIGNATURE_FX_PRESETS } from '../fx-presets.mjs';
import { fxMetaFor } from '../semantic-catalog.mjs';
import { SWARM_EXITS } from '../bug-swarm.mjs';
import { cameraGrammarOn } from './camera.mjs';
import { fail } from './context.mjs';
import { Z } from './constants.mjs';
import { actorAnchor } from './attachment.mjs';

/** Resolve automatic emote sides after cut-level and beat-level dialogue are available. */
export function resolveEmoteSides(effects, bubbleSideByLayer) {
  if (!bubbleSideByLayer.size) return effects;
  const remainingSides = new Map(bubbleSideByLayer);
  return effects.map(effect => {
    const bubbleSide = effect.kind === 'emote' ? remainingSides.get(effect.layerId) : undefined;
    if (!bubbleSide) return effect;
    // Only the first emote on a layer uses the cue. An explicit side still takes precedence.
    remainingSides.delete(effect.layerId);
    if (effect.side !== 'auto') return effect;
    return { ...effect, side: bubbleSide === 'left' ? 'right' : 'left' };
  });
}

// ── per actor ──

export function emitActorFx(ctx, b, c, { actor, carried }, L, P) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, px, py, ps, silhouetteLayerIds } = c;
  const { layer, isOtsShoulder, x, actorY, h, flipX } = L, { actorZ, pieces, pieceLayers } = P;
  if (!carried && actor.emote && !isOtsShoulder) {
    const em = typeof actor.emote === 'string' ? { type: actor.emote } : actor.emote;
    const emFrom = from + Math.min(em.at ?? 0, Math.max(0, cut.frames - 4));
    const emTo = em.frames ? Math.min(to, emFrom + em.frames) : to;
    effects.push({
      id: `${plan.id}-${beat.id}-c${ci}-emote-${actor.who}`,
      kind: 'emote', layerId: layer, preset: em.type,
      x: px(x), y: py(actorY), height: ps(h), flipX, side: em.side ?? 'auto',
      from: emFrom, to: emTo, z: Z.FX_EMOTE,
    });
  }
  if (!carried && actor.actionMark && !isOtsShoulder) {
    const am = typeof actor.actionMark === 'string' ? { type: actor.actionMark } : actor.actionMark;
    const amFrames = am.frames ?? cut.frames;
    effects.push({
      id: `${plan.id}-${beat.id}-c${ci}-actionmark-${actor.who}`,
      kind: 'actionMark', layerId: layer, preset: am.type,
      x: px(x), y: py(actorY), height: ps(h), flipX, side: am.side ?? 'auto',
      from, to: Math.min(to, from + amFrames), z: Z.FX_ACTION_MARK,
    });
  }
  if (!carried && actor.aura && !isOtsShoulder) {
    const aSpec = typeof actor.aura === 'string' ? { type: actor.aura } : actor.aura;
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-aura-${actor.who}`, kind: 'aura', layerId: layer, preset: aSpec.type, style: aSpec.style ?? 'classic', intensity: aSpec.intensity ?? 1, from, to, x: px(x), y: py(actorY), height: ps(h), z: actorZ + Z.ACTOR_AURA_OFFSET });
  }
  if (!carried && actor.trail && !isOtsShoulder) {
    const tSpec = actor.trail === true ? {} : typeof actor.trail === 'string' ? { color: actor.trail } : actor.trail;
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-trail-${actor.who}`, kind: 'trail', layerId: layer, color: tSpec.color ?? 'cyan', copies: tSpec.copies ?? 3, step: tSpec.step ?? 2, from, to, z: actorZ + Z.TRAIL_OFFSET });
  }
  if (actor.silhouette && !isOtsShoulder) {
    for (const pl of pieceLayers) silhouetteLayerIds.add(pl);
    pieces.forEach((piece, k) => effects.push({ id: `${plan.id}-${beat.id}-c${ci}-silhouette-${actor.who}${k ? `-f${k}` : ''}`, kind: 'silhouette', layerId: piece.layer, style: actor.silhouette === 'crimson' ? 'crimson' : 'black', from: piece.from, to: piece.to, z: Z.FX_SILHOUETTE }));
  }
}

/** An emote declared on a faceStep plays when that face appears. */
export function emitPieceEmotes(ctx, b, c, { actor }, L, P) {
  const { plan, effects } = ctx, { beat } = b, { ci, to, px, py, ps } = c, { layer, x, actorY, h, flipX } = L;
  P.pieces.forEach((piece, k) => {
    if (!k || !piece.emote) return;
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-emote-${actor.who}-f${k}`, kind: 'emote', layerId: layer, preset: piece.emote, x: px(x), y: py(actorY), height: ps(h), flipX, side: 'auto', from: piece.from, to: Math.min(to, piece.from + 45), z: Z.FX_EMOTE });
  });
}

// ── per cut ──

function signatureFx(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, primaryWho, speechWho, cutActorLayers, px, py } = c;
  if (!cut.signatureFx) return;
  const sf = typeof cut.signatureFx === 'string' ? { type: cut.signatureFx } : cut.signatureFx;
  const sfMeta = SIGNATURE_FX_PRESETS[sf.type];
  if (!sfMeta) return;
  const sfFrom = from + Math.min(sf.at ?? 0, Math.max(0, cut.frames - 4));
  const sfTo = sf.frames ? Math.min(to, sfFrom + sf.frames) : to;
  if (sfTo - sfFrom < 4) return;
  const targetWho = sf.who ?? (sfMeta.kind === 'eye' && sf.x === undefined ? (primaryWho ?? speechWho) : null);
  const targetActor = targetWho ? (cutActorLayers.find(a => a.who === targetWho && !a.isOtsShoulder) ?? cutActorLayers.find(a => !a.isOtsShoulder)) : null;
  const sigX = sf.x !== undefined
    ? px(sf.x)
    : targetActor
      ? Math.max(220, Math.min(1700, Math.round(px(targetActor.x))))
      : 960;
  const sigY = sf.y !== undefined
    ? py(sf.y)
    : targetActor
      ? Math.max(180, Math.min(820, Math.round(py(targetActor.y - targetActor.h * 0.78))))
      : 440;
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-sigfx-${sf.type}`,
    kind: 'signatureFx',
    preset: sf.type,
    ...(targetWho ? { who: targetWho } : {}),
    intensity: sf.intensity ?? 1,
    x: sigX,
    y: sigY,
    ...(sf.color ? { color: sf.color } : {}),
    ...(sf.text ? { text: sf.text } : {}),
    from: sfFrom,
    to: sfTo,
    z: sf.z ?? Z.FX_SIGNATURE,
  });
}

function mediaClips(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  for (const [cli, cl] of (cut.clips ?? []).entries()) {
    const cFrom = Number.isInteger(cl.from) ? Math.max(from, cl.from) : from + Math.min(cl.at ?? 0, Math.max(0, cut.frames - 4));
    const cTo = Number.isInteger(cl.to) ? Math.min(to, cl.to) : cl.frames ? Math.min(to, cFrom + cl.frames) : to;
    if (cTo - cFrom < 4) continue;
    const isGif = /\.(?:gif|webp)$/i.test(cl.src);
    const mode = cl.mode ?? 'fullscreen';
    const blendMode = cl.blendMode ?? (mode === 'overlay' ? 'screen' : 'normal');
    const defaultZ = mode === 'pip' ? Z.FX_MEDIA_PIP : mode === 'overlay' ? Z.FX_MEDIA_OVERLAY : Z.FX_MEDIA_FULLSCREEN;
    effects.push({
      id: cl.id ?? `${plan.id}-${beat.id}-c${ci}-clip${cli}`,
      kind: 'mediaClip',
      src: cl.src,
      isGif,
      from: cFrom,
      to: cTo,
      startFrom: cl.startFrom ?? 0,
      playbackRate: cl.playbackRate ?? 1,
      volume: cl.volume ?? 0.85,
      muted: cl.muted ?? (mode === 'overlay'),
      loop: cl.loop ?? false,
      mode,
      side: cl.side ?? 'top-right',
      ...(cl.width !== undefined ? { width: cl.width } : {}),
      ...(cl.height !== undefined ? { height: cl.height } : {}),
      ...(cl.x !== undefined ? { x: cl.x } : {}),
      ...(cl.y !== undefined ? { y: cl.y } : {}),
      fit: cl.fit ?? 'cover',
      blendMode,
      opacity: cl.opacity ?? 1,
      border: cl.border ?? (mode === 'pip'),
      z: cl.z ?? defaultZ,
      ...(cl.label ? { label: cl.label } : {}),
    });
  }
}

function depthOfField(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, seg, locked, cutAngle, cutActorLayers, dimLayerIds, silhouetteLayerIds, rackWho } = c;
  if (!(cut.dof || dimLayerIds.length || cut.focusRack || (!locked && (cutAngle === 'reverse' || cutAngle === 'ots')))) return;
  const defaultDof = (cutAngle === 'ots' || cutAngle === 'reverse') ? { blur: 4.2, dim: 0.90, shadow: true } : { blur: 2.8, dim: 0.94, shadow: true };
  const dSpec = cut.dof === true || cut.dof === 'soft' ? { blur: 3.5, dim: 0.92, shadow: true } : cut.dof === 'strong' ? { blur: 7, dim: 0.85, shadow: true } : (cut.dof && typeof cut.dof === 'object' ? cut.dof : defaultDof);
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-dof`, kind: 'dof',
    bgLayerId: seg.layerId,
    actorLayerIds: cutActorLayers.filter(a => !a.dimmed && a.depth !== 'far' && !silhouetteLayerIds.has(a.layer) && !rackWho.has(a.who)).flatMap(a => a.layers),
    ...(dimLayerIds.length ? { dimLayerIds } : {}),
    ...(cutAngle === 'ots' && !locked ? { dimBlur: 6.2, dimBrightness: 0.44, dimSaturate: 0.65 } : {}),
    blur: dSpec.blur ?? 3.5, dim: dSpec.dim ?? 0.92, shadow: dSpec.shadow ?? true, from, to, z: Z.FX_DOF,
  });
}

function focusRack(ctx, b, c) {
  const { plan, effects, planWarnings } = ctx, { beat } = b, { cut, ci, from, to, cutActorLayers, cutLabel } = c;
  if (!cut.focusRack) return;
  const fr = cut.focusRack, layersOf = who => cutActorLayers.filter(a => a.who === who).flatMap(a => a.layers);
  const fromIds = fr.from.flatMap(layersOf), toIds = fr.to.flatMap(layersOf);
  if (!fromIds.length || !toIds.length) {
    planWarnings.push(`${cutLabel}: focusRack bị bỏ vì nhóm ${!fromIds.length ? 'from' : 'to'} không có nhân vật nào đứng trong cut này`);
  } else {
    const rackFrom = from + Math.round(cut.frames * (fr.atRatio ?? 0.5)), rackTo = Math.min(to - 1, rackFrom + (fr.spanFrames ?? 18));
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-focusrack`, kind: 'focusRack', fromLayerIds: fromIds, toLayerIds: toIds, rackFrom, rackTo, blur: 3.6, dim: 0.74, saturate: 0.82, from, to, z: Z.FX_FOCUS_RACK });
  }
}

function foreground(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, seg, S } = c;
  const fgRaw = cut.foreground === false ? null : cut.foreground !== undefined ? cut.foreground : (FOREGROUND_NAMES.includes(S.foregroundPreset) ? S.foregroundPreset : null);
  if (!fgRaw) return;
  const fg = typeof fgRaw === 'string' ? { preset: fgRaw } : fgRaw;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-foreground`, kind: 'foreground', preset: fg.preset, opacity: fg.opacity ?? 0.9, bgLayerId: seg.layerId, from, to, z: Z.FX_FOREGROUND });
}

const rimAccent = grade => grade?.rimLight ? grade.rimLight.replace(/,\s*[\d.]+\)\s*$/, ', 0.95)') : null;

function eyeCut(ctx, b, c) {
  const { plan, effects, commands, planWarnings, resolved, layerOf, hiddenEyeLayers } = ctx, { beat, bi } = b;
  const { cut, ci, from, to, cutActorLayers, gradeByWho, px, cutLabel } = c;
  if (!cut.eyeCut) return;
  const ec = cut.eyeCut, entry = cutActorLayers.find(a => a.who === ec.who);
  const eFrom = from + Math.round(cut.frames * (ec.atRatio ?? 0.4)), eTo = Math.min(to, eFrom + (ec.durationFrames ?? 24));
  if (!entry) planWarnings.push(`${cutLabel}: eyeCut bị bỏ vì "${ec.who}" không đứng trong cut này`);
  else if (eTo - eFrom < 12) planWarnings.push(`${cutLabel}: eyeCut bị bỏ vì cut còn quá ngắn (< 12f) sau mốc atRatio`);
  else {
    let eyeLayer = (entry.pieces.find(pc => eFrom >= pc.from && eFrom < pc.to) ?? entry.pieces[0]).layer;
    if (ec.face !== undefined) {
      const eyeUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === ec.who && u.step === 'eye');
      const eyeName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-eye-${ec.who}`;
      commands.push({ op: 'add-character', id: eyeName, asset: eyeUse.key, from: eFrom, to: eTo, placement: { x: entry.placeX ?? entry.x, y: entry.y, height: entry.h, anchor: 'bottom-center', flipX: entry.flipX, z: Z.FX_HELPER_LAYER } });
      eyeLayer = layerOf(eFrom, eyeName);
      hiddenEyeLayers.push(eyeLayer);
    }
    const accent = rimAccent(gradeByWho.get(ec.who));
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-eyecut`, kind: 'eyeCut', who: ec.who, layerId: eyeLayer, side: ec.side ?? 'top', style: ec.style ?? 'slash', flipX: entry.flipX, actorX: px(entry.x), ...(accent ? { accent } : {}), from: eFrom, to: eTo, z: Z.FX_EYE_CUT });
  }
}

function reactionCorner(ctx, b, c) {
  const { plan, effects, commands, planWarnings, resolved, layerOf, hiddenEyeLayers } = ctx, { beat, bi } = b;
  const { cut, ci, from, to, S, primaryWho, speechWho, cutActorLayers, gradeByWho, px, cutLabel } = c;
  if (!cut.reactionCorner) return;
  const rc = cut.reactionCorner;
  const rcFrom = from + Math.round(cut.frames * (rc.atRatio ?? 0.25));
  const rcTo = Math.min(to, rcFrom + (rc.durationFrames ?? 36));
  if (rcTo - rcFrom < 12) {
    planWarnings.push(`${cutLabel}: reactionCorner bị bỏ vì cut còn quá ngắn (< 12f) sau mốc atRatio`);
    return;
  }
  const entry = cutActorLayers.find(a => a.who === rc.who && !a.isOtsShoulder);
  const rcUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === rc.who && u.step === 'rc');
  const anchorEntry = cutActorLayers.find(a => a.who === (primaryWho ?? speechWho) && !a.isOtsShoulder) ?? entry;
  const corner = rc.corner ?? ((anchorEntry && px(anchorEntry.x) >= 960) ? 'top-left' : 'top-right');
  const rcFlipX = rc.flipX !== undefined ? rc.flipX : (entry ? entry.flipX : corner.endsWith('right'));
  let rcLayer = null;
  if (rcUse) {
    const rcName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-rc-${rc.who}`;
    commands.push({
      op: 'add-character', id: rcName, asset: rcUse.key, from: rcFrom, to: rcTo,
      placement: { x: entry?.placeX ?? entry?.x ?? 960, y: entry?.y ?? S.groundY, height: entry?.h ?? 750, anchor: 'bottom-center', flipX: Boolean(rcFlipX), z: Z.FX_HELPER_LAYER },
    });
    rcLayer = layerOf(rcFrom, rcName);
    hiddenEyeLayers.push(rcLayer);
  } else if (entry) {
    rcLayer = (entry.pieces.find(pc => rcFrom >= pc.from && rcFrom < pc.to) ?? entry.pieces[0]).layer;
  }
  if (!rcLayer) {
    planWarnings.push(`${cutLabel}: reactionCorner bị bỏ vì không tạo được layer cho "${rc.who}"`);
    return;
  }
  const accent = rimAccent(gradeByWho.get(rc.who));
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-reactioncorner`,
    kind: 'reactionCorner',
    who: rc.who,
    layerId: rcLayer,
    corner,
    style: rc.style ?? 'comic',
    flipX: Boolean(rcFlipX),
    ...(rc.label?.trim() ? { label: rc.label.trim() } : {}),
    ...(rc.accent ? { accent: rc.accent } : accent ? { accent } : {}),
    from: rcFrom,
    to: rcTo,
    z: Z.FX_REACTION_CORNER,
  });
}

function portalGlow(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, px, py } = c;
  if (!cut.portalGlow) return;
  const pg = cut.portalGlow === true ? {} : cut.portalGlow;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-portalglow`, kind: 'portalGlow', x: px(pg.x ?? 960), y: py(pg.y ?? 540), color: pg.color ?? '#38bdf8', size: pg.size ?? 620, opacity: pg.opacity ?? 0.85, from, to, z: Z.FX_PORTAL_GLOW });
}

function swarm(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, locked, view, cutActorLayers, px, py, cutLabel } = c;
  for (const [si, sw] of (cut.swarm ? [cut.swarm].flat() : []).entries()) {
    const host = sw.who ? cutActorLayers.find(a => a.who === sw.who && !a.isOtsShoulder) : null;
    if (sw.who && !host) fail(`${cutLabel}: swarm của "${sw.who}" nhưng nhân vật này không đứng trong cut`);
    const body = host ? { x: host.x, y: host.y - host.h * 0.47 } : sw;
    effects.push({ id: `${plan.id}-${beat.id}-c${ci}-swarm${si || ''}`, kind: 'swarm', mode: sw.mode, x: px(body.x), y: py(body.y), targets: (sw.targets ?? SWARM_EXITS).map(([x, y]) => [px(x), py(y)]), size: (sw.size ?? 1) * (locked ? view.s : 1), ...(sw.count !== undefined ? { count: sw.count } : {}), ...(sw.progress ? { progress: sw.progress } : {}), from, to, z: sw.layer === 'behind' ? Z.FX_SWARM_BEHIND : Z.FX_SWARM_FRONT });
  }
}

function halftone(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.halftone) return;
  const ht = cut.halftone === true ? {} : cut.halftone;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-halftone`, kind: 'halftone', opacity: ht.opacity ?? 0.38, from, to, z: Z.FX_HALFTONE });
}

function mood(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.mood) return;
  const mSpec = typeof cut.mood === 'string' ? { type: cut.mood } : cut.mood;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-mood`, kind: 'mood', preset: mSpec.type, opacity: mSpec.opacity ?? 1, from, to, z: Z.FX_MOOD });
}

function backdrop(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.backdrop) return;
  const bp = typeof cut.backdrop === 'string' ? { preset: cut.backdrop } : cut.backdrop;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-backdrop`, kind: 'backdrop', preset: bp.preset, from, to, z: Z.BACKDROP });
}

function mangaPanels(ctx, b, c) {
  const { plan, effects, commands, resolved, layerOf, hiddenEyeLayers } = ctx, { beat, bi } = b, { cut, ci, from, to } = c;
  if (!cut.mangaPanels?.length) return;
  cut.mangaPanels.forEach((mp, mi) => {
    const mpFrom = from + Math.round(cut.frames * (mp.atRatio ?? 0));
    const mpTo = mp.durationFrames ? Math.min(to, mpFrom + mp.durationFrames) : to;
    if (mpTo - mpFrom < 6) return;
    const mpUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === mp.who && u.step === 'mp' + mi);
    if (!mpUse) return;
    const mpName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-mp${mi}-${mp.who}`;
    commands.push({ op: 'add-character', id: mpName, asset: mpUse.key, from: mpFrom, to: mpTo, placement: { x: 960, y: 960, height: 750, anchor: 'bottom-center', flipX: Boolean(mp.flipX), z: Z.FX_HELPER_LAYER } });
    const mpLayer = layerOf(mpFrom, mpName);
    hiddenEyeLayers.push(mpLayer);
    effects.push({
      id: `${plan.id}-${beat.id}-c${ci}-mangapanel-${mi}`, kind: 'mangaPanel', index: mi,
      who: mp.who, layerId: mpLayer, side: mp.side ?? (mi % 2 === 0 ? 'left' : 'right'),
      slant: mp.slant ?? (mi % 2 === 0 ? 7 : -7), backdrop: mp.backdrop ?? (mi % 2 === 0 ? 'speed-blue' : 'speed-crimson'),
      enter: mp.enter ?? (mi % 2 === 0 ? 'slam-left' : 'slam-right'), label: mp.label ?? null, badge: mp.badge ?? null,
      strike: Boolean(mp.strike), flipX: Boolean(mp.flipX), from: mpFrom, to: mpTo, z: Z.FX_MANGA_PANEL_BASE + mi,
    });
  });
}

function hitstop(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, to } = c;
  if (!cut.hitstop) return;
  const hs = cut.hitstop === true ? {} : cut.hitstop;
  const hFrom = c.from + Math.round(cut.frames * (hs.atRatio ?? 0.25));
  const hFrames = Math.min(hs.frames ?? 3, Math.max(2, to - hFrom - 2));
  if (to - hFrom < 6) return;
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-hitstop`, kind: 'hitstop',
    hitFrom: hFrom, hitFrames: hFrames, zoom: hs.zoom ?? 1.09, flash: hs.flash ?? 'bw', shake: cameraGrammarOn(plan) ? 0 : hs.shake ?? 24,
    from: hFrom, to: Math.min(to, hFrom + hFrames + 12), z: Z.FX_HITSTOP,
  });
}

function popText(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.popText) return;
  const pt = typeof cut.popText === 'string' ? { text: cut.popText } : cut.popText;
  const pFrom = from + Math.round(cut.frames * (pt.atRatio ?? 0));
  const pTo = pt.frames ? Math.min(to, pFrom + pt.frames) : to;
  if (pTo - pFrom < 6) return;
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-poptext`, kind: 'popText',
    text: pt.text, subtext: pt.subtext ?? null, color: pt.color ?? 'gold',
    at: pt.at ?? 'top-right', rotate: pt.rotate ?? -6,
    from: pFrom, to: pTo, z: Z.FX_POP_TEXT,
  });
}

function lottieFx(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.lottieFx) return;
  const lf = typeof cut.lottieFx === 'string' ? { preset: cut.lottieFx } : cut.lottieFx;
  const lFrom = from + Math.round(cut.frames * (lf.atRatio ?? 0));
  const lTo = Math.min(to, lFrom + (lf.frames ?? 24));
  if (lTo - lFrom < 6) return;
  effects.push({
    id: `${plan.id}-${beat.id}-c${ci}-lottiefx`, kind: 'lottieFx',
    preset: lf.preset ?? 'burst', x: lf.x ?? 960, y: lf.y ?? 480, size: lf.size ?? 720,
    from: lFrom, to: lTo, z: Z.FX_LOTTIE,
  });
}

function lighting(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to, px, py, ps } = c;
  if (!cut.lighting) return;
  const lg = typeof cut.lighting === 'string' ? { type: cut.lighting } : cut.lighting;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lighting`, kind: 'lighting', preset: lg.type, ...(lg.x !== undefined ? { x: px(lg.x) } : {}), ...(lg.y !== undefined ? { y: py(lg.y) } : {}), ...(lg.radius !== undefined ? { radius: ps(lg.radius) } : {}), ...(lg.color !== undefined ? { color: lg.color } : {}), intensity: lg.intensity ?? 1, ...(lg.darkness !== undefined ? { darkness: lg.darkness } : {}), from, to, z: Z.FX_LIGHTING });
}

function particles(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.particles) return;
  const pSpec = typeof cut.particles === 'string' ? { type: cut.particles } : cut.particles;
  const pZ = (pSpec.type === 'smoke' || pSpec.type === 'rain') ? Z.FX_WEATHER_PARTICLES : Z.FX_PARTICLES;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-particles`, kind: 'particles', preset: pSpec.type, ...(pSpec.x !== undefined ? { x: pSpec.x } : {}), ...(pSpec.y !== undefined ? { y: pSpec.y } : {}), opacity: pSpec.opacity ?? 1, from, to, z: pZ });
}

function filmBurn(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.filmBurn) return;
  const fb = cut.filmBurn === true ? { preset: 'warm' } : typeof cut.filmBurn === 'string' ? { preset: cut.filmBurn } : cut.filmBurn;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-filmburn`, kind: 'filmBurn', preset: fb.preset ?? 'warm', opacity: fb.opacity ?? 0.82, from, to, z: Z.FX_FILM_BURN });
}

function speedLines(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.lines) return;
  const lSpec = typeof cut.lines === 'string' ? { type: cut.lines } : cut.lines;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lines`, kind: 'lines', preset: lSpec.type, color: lSpec.color ?? null, opacity: lSpec.opacity ?? 1, from, to, z: Z.FX_SPEED_LINES });
}

function lightning(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.lightning) return;
  const ln = cut.lightning === true ? {} : cut.lightning;
  const lnTo = ln.frames ? Math.min(to, from + ln.frames) : to;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lightning`, kind: 'lightning', x: ln.x ?? 960, color: ln.color ?? '#93c5fd', from, to: lnTo, z: Z.FX_LIGHTNING });
}

function impact(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.impact) return;
  const im = cut.impact === true ? {} : typeof cut.impact === 'string' ? { color: cut.impact } : cut.impact;
  const imFrom = from + Math.min(im.at ?? 0, Math.max(0, cut.frames - 3));
  const imTo = Math.min(to, imFrom + (im.frames ?? 10));
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-impact`, kind: 'impact', x: im.x ?? 960, y: im.y ?? 540, color: im.color ?? 'white', from: imFrom, to: imTo, z: Z.FX_IMPACT });
}

function letterbox(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.letterbox) return;
  const lb = cut.letterbox === true ? {} : cut.letterbox;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-letterbox`, kind: 'letterbox', height: lb.height ?? 8, ...(lb.hold ? { hold: true } : {}), from, to, z: Z.FX_LETTERBOX });
}

function splitPanel(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.splitPanel) return;
  const sp = cut.splitPanel === true ? {} : cut.splitPanel;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-split`, kind: 'splitPanel', slant: sp.slant ?? 9, gutter: sp.gutter ?? 14, ...(sp.jagged ? { jagged: true } : {}), ...(sp.leftTint ? { leftTint: sp.leftTint } : {}), ...(sp.rightTint ? { rightTint: sp.rightTint } : {}), ...(sp.borderColor ? { borderColor: sp.borderColor } : {}), ...(sp.accentColor ? { accentColor: sp.accentColor } : {}), from, to, z: Z.FX_SPLIT_PANEL });
}

function sfxText(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.sfxText) return;
  const sx = typeof cut.sfxText === 'string' ? { text: cut.sfxText } : cut.sfxText;
  const sxFrom = from + Math.min(sx.start ?? 0, Math.max(0, cut.frames - 4));
  const sxTo = sx.frames ? Math.min(to, sxFrom + sx.frames) : to;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-sfxtext`, kind: 'sfxText', text: sx.text, style: sx.style ?? 'impact', at: sx.at ?? 'top-right', rotate: sx.rotate ?? -8, from: sxFrom, to: sxTo, z: Z.FX_SFX_TEXT });
}

function cutTransition(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from } = c;
  if (!cut.cutTransition) return;
  const ct = typeof cut.cutTransition === 'string' ? { type: cut.cutTransition } : cut.cutTransition;
  const ctDur = Math.min(cut.frames, ct.frames ?? CUT_TRANSITION_DEFAULTS[ct.type].frames);
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-cuttrans`, kind: 'cutTransition', preset: ct.type, color: ct.color ?? null, from, to: from + ctDur, z: Z.FX_CUT_TRANSITION });
}

function impactFrame(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.impactFrame) return;
  const imf = cut.impactFrame === true ? {} : typeof cut.impactFrame === 'string' ? { style: cut.impactFrame } : cut.impactFrame;
  const ifFrom = from + Math.min(imf.at ?? 0, Math.max(0, cut.frames - 2));
  const ifTo = Math.min(to, ifFrom + (imf.frames ?? 2));
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-impactframe`, kind: 'impactFrame', style: imf.style ?? 'invert', from: ifFrom, to: ifTo, z: Z.FX_IMPACT_FRAME });
}

function flash(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.flash) return;
  const fSpec = cut.flash === true ? {} : typeof cut.flash === 'string' ? { color: cut.flash } : cut.flash;
  const fFrom = from + Math.min(fSpec.at ?? 0, Math.max(0, cut.frames - 2));
  const fTo = Math.min(to, fFrom + (fSpec.frames ?? 3));
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-flash`, kind: 'flash', color: fSpec.color ?? 'white', from: fFrom, to: fTo, z: Z.FLASH });
}

function slashWave(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.slashWave) return;
  const sw = typeof cut.slashWave === 'string' ? { style: cut.slashWave } : cut.slashWave;
  const swFrom = from + Math.min(sw.at ?? 0, Math.max(0, cut.frames - 4));
  const swTo = Math.min(to, swFrom + (sw.frames ?? 18));
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-slashwave`, kind: 'slashWave', style: sw.style ?? 'diagonal-slash', color: sw.color ?? 'crimson', x: sw.x ?? 960, y: sw.y ?? 540, ...(sw.angle !== undefined ? { angle: sw.angle } : {}), from: swFrom, to: swTo, z: Z.FX_SLASH_WAVE });
}

function beatPulse(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.beatPulse) return;
  const bp = cut.beatPulse === true ? {} : typeof cut.beatPulse === 'string' ? { color: cut.beatPulse } : cut.beatPulse;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-beatpulse`, kind: 'beatPulse', color: bp.color ?? 'crimson', interval: bp.interval ?? 15, intensity: bp.intensity ?? 0.85, style: bp.style ?? 'edge-glow', from, to, z: Z.FX_BEAT_PULSE });
}

function beatPunch(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.beatPunch) return;
  const { hits, ...look } = cut.beatPunch;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-beatpunch`, kind: 'beatPunch', ...look, hits: hits.map(h => Array.isArray(h) ? [from + h[0], h[1]] : [from + h, 1]), from, to, z: Z.FX_BEAT_PUNCH });
}

function titleCard(ctx, b, c) {
  const { plan, effects } = ctx, { beat } = b, { cut, ci, from, to } = c;
  if (!cut.titleCard) return;
  const tc = cut.titleCard;
  const tcFrom = from + Math.min(tc.at ?? 0, Math.max(0, cut.frames - 6));
  const tcTo = tc.frames ? Math.min(to, tcFrom + tc.frames) : to;
  effects.push({ id: `${plan.id}-${beat.id}-c${ci}-titlecard`, kind: 'titleCard', style: tc.style ?? 'hero-title', title: tc.title, ...(tc.subtitle !== undefined ? { subtitle: tc.subtitle } : {}), ...(tc.kicker !== undefined ? { kicker: tc.kicker } : {}), theme: tc.theme ?? 'crimson', ...(tc.side !== undefined ? { side: tc.side } : {}), ...(tc.y !== undefined ? { y: tc.y } : {}), ...(tc.crest !== undefined ? { crest: tc.crest } : {}), from: tcFrom, to: tcTo, z: Z.FX_TITLE_CARD });
}

/** Cut-level overlay emitters, in output order. */
export const CUT_FX = Object.freeze([
  signatureFx, mediaClips, depthOfField, focusRack, foreground, eyeCut, reactionCorner, portalGlow, swarm, halftone, mood,
  backdrop, mangaPanels, hitstop, popText, lottieFx, lighting, particles, filmBurn, speedLines, lightning, impact, letterbox,
  splitPanel, sfxText, cutTransition, impactFrame, flash, slashWave, beatPulse, beatPunch, titleCard,
]);

export function emitCutFx(ctx, b, c) {
  for (const emit of CUT_FX) emit(ctx, b, c);
}

/** Default size of an anchored effect, as a fraction of the emitter's height. */
export const EMIT_HEIGHT_RATIO = 0.5;

/**
 * emit_effect: world placement of an effect fired from an actor's anchor (`fx.from {who, point}`), centred on the point
 * and mirrored to point at `fx.toward` (or the way the emitter looks). Effect art is drawn pointing right.
 */
function emitterPlacement(ctx, c, fx) {
  const { cutLabel, cutActorLayers } = c, point = fx.from.point ?? 'hand';
  const holder = cutActorLayers.find(a => a.who === fx.from.who && !a.isOtsShoulder);
  if (!holder) fail(`${cutLabel}: fx "${fx.effect}" phát từ ${fx.from.who} nhưng nhân vật này không đứng trong cut`);
  const anchor = actorAnchor(ctx, cutLabel, holder, holder.pieces[0], point, ctx.warnedAnchors);
  const target = fx.toward ? cutActorLayers.find(a => a.who === fx.toward && !a.isOtsShoulder) : null;
  if (fx.toward && !target) ctx.planWarnings.push(`${cutLabel}: fx "${fx.effect}" hướng về ${fx.toward} nhưng nhân vật này không có trong cut — giữ hướng nhìn của ${fx.from.who}`);
  const flipX = target ? target.x < anchor.x : Boolean(holder.flipX);
  return { ...(fx.placement ?? {}), anchor: 'center', x: Math.round(anchor.x), y: Math.round(anchor.y), height: fx.placement?.height ?? Math.round(holder.h * EMIT_HEIGHT_RATIO), flipX };
}

/** Catalog effect layers (`cut.fx`): short asset clips with fade in/out, placed in screen space under lockedStage. */
export function emitEffectLayers(ctx, b, c) {
  const { commands, planWarnings, resolved, registry, layerOf } = ctx, { beat, bi, beatLayerIds, lines } = b;
  const { cut, ci, from, to, locked, px, py, ps } = c;
  (cut.fx ?? []).forEach((fx, i) => {
    const meta = fxMetaFor(fx.effect, registry);
    if (meta?.scope === 'full-screen' && (cut.actors?.length ?? 0) > 0) {
      planWarnings.push(`beat ${beat.id}: FX "${fx.effect}" là hiệu ứng toàn màn hình (full-screen)${meta.note ? ' — ' + meta.note : ''}`);
    }
    const start = from + Math.min(fx.at ?? 0, cut.frames - 3), end = Math.min(to, start + (fx.frames ?? 10)), name = beat.cuts ? `b${bi}c${ci}-fx${i}` : `b${bi}-fx${i}`;
    const span = end - start, outFrames = Math.max(0, Math.min(6, span - 3)), inFrames = Math.max(0, Math.min(2, span - outFrames - 1));
    const fp = fx.from ? emitterPlacement(ctx, c, fx) : fx.placement, placed = locked && fp ? { ...fp, ...(Number.isFinite(fp.x) ? { x: px(fp.x) } : {}), ...(Number.isFinite(fp.y) ? { y: py(fp.y) } : {}), ...(Number.isFinite(fp.height) ? { height: ps(fp.height) } : {}) } : fp;
    const fxPlacement = fx.layer ? { ...(placed ?? {}), z: fx.layer === 'behind' ? Z.FX_CATALOG_BEHIND : Z.FX_CATALOG_FRONT } : placed;
    commands.push({ op: 'effect', id: name, asset: resolved.effects[fx.effect], from: start, to: end, inFrames, outFrames, ...(fxPlacement ? { placement: fxPlacement } : {}) });
    beatLayerIds.add(layerOf(start, name)); lines.push('fx: ' + fx.effect);
  });
}
