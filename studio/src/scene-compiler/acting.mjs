// Acting: one cut's cast as layers. For each actor: framing/size/facing (layout), the pose/face pieces of the cut
// (faceSteps), body motion or talking, entrances/exits/shake, and what the next cut inherits from this one.
// Per-actor overlays (emotes, auras…) and default polish are emitted from fx.mjs / polish.mjs in the same per-actor order.
import { characterMetaFor, resolveActorFlip } from '../../../assets/src/semantic-catalog.mjs';
import { STRONG_MOTIONS } from '../composition/fx-presets.mjs';
import { PLACEMENT_DEPTH, Z } from './constants.mjs';
import { actorMotionSpec, applyActorMotion, leavesStage, motionEndX } from './motions.mjs';
import { depthBand, depthGeometry, depthPlacementOn, depthRoute, resolveDepthPlacements } from './placement.mjs';
import { talkSpans } from './dialogue.mjs';
import { emitActorFx, emitPieceEmotes } from './fx.mjs';
import { emitActorPolish } from './polish.mjs';

const isLocomotionType = type => type === 'run-left' || type === 'run-right' || type === 'dash-left' || type === 'dash-right';
const stageTravel = /^(?:dash-|run-|slide-in-|leap-out-|walk-in-|drop-in$|step-in$)/;

function actorMotionType(motion) {
  if (!Array.isArray(motion)) return actorMotionSpec(motion)?.type;
  const types = motion.map(step => actorMotionSpec(step).type);
  return types.find(isLocomotionType) ?? types.find(type => STRONG_MOTIONS.includes(type) || type === 'breathe') ?? types[0];
}

/** Where and how big one actor is drawn in this cut, which way it faces; records where it ends for the next cut. */
export function actorLayout(ctx, b, c, { actor, use, effDepth }) {
  const { plan, registry, layerOf, stage: state } = ctx, { beat, bi } = b;
  const { cut, ci, from, S, locked, stableStage, cutAngle, primaryWho, otsShoulderWho, beatPositions, flipPositions, height, primaryFacesRight, primaryOnRight, actorEntries, effectiveSpeech } = c;
  const name = beat.cuts ? `b${bi}c${ci}-${actor.who}` : `b${bi}-${actor.who}`, layer = layerOf(from, name);
  const isPrimary = actor.who === primaryWho;
  const isOtsShoulder = cutAngle === 'ots' && actor.who === otsShoulderWho;
  let x = beatPositions.get(actor.who);
  const charMeta = characterMetaFor(use.asset, registry);
  const castScale = plan.cast[actor.who]?.scale ?? 1;
  const charScale = (charMeta?.heightScale ?? 1) * castScale * (actor.scale ?? 1);
  const motionType = actorMotionType(actor.motion);
  const isLocomotion = Boolean(actor.path) || isLocomotionType(motionType);
  const autoFraming = (cut.shot === 'close' && !isLocomotion && !locked) ? 'portrait' : (S.defaultFraming ?? 'full');
  let framing = stableStage ? 'full' : locked ? autoFraming : actor.framing ?? cut.framing ?? autoFraming;
  const depthScale = S.depth[effDepth] ?? 1;
  let angleCustomDepth;

  if (locked) {
    // no per-cut reframing of the cast
  } else if (cutAngle === 'reverse' && isPrimary) {
    x = primaryFacesRight ? 620 : 1300;
    framing = actor.framing ?? cut.framing ?? 'portrait';
    angleCustomDepth = 0.12;
  } else if (cutAngle === 'ots' && isPrimary) {
    x = primaryOnRight ? 1250 : 670;
    framing = actor.framing ?? cut.framing ?? 'portrait';
    angleCustomDepth = 0.14;
  } else if (isOtsShoulder) {
    x = primaryOnRight ? 175 : 1745;
    framing = 'full';
    angleCustomDepth = 0.28;
  } else if (cutAngle === 'hero-low' && effDepth !== 'far') {
    angleCustomDepth = 0.16;
  }

  const rawBaseY = isOtsShoulder ? 2020 : framing === 'portrait' ? (S.portraitY ?? 1520) : framing === 'bust' ? (S.bustY ?? 1240) : S.groundY;
  const baseY = (framing === 'full' && !isOtsShoulder) ? S.groundY : Math.round(S.groundY + (rawBaseY - S.groundY) * depthScale);
  const actorY = Math.round(baseY + (actor.yOffset ?? 0));
  let h = actor.height ?? (
    isOtsShoulder
      ? Math.round(1750 * charScale)
      : framing === 'portrait'
        ? Math.round((S.portraitHeight ?? 1320) * S.depth[effDepth] * charScale)
        : framing === 'bust'
          ? Math.round(height * S.depth[effDepth] * charScale * (S.bustScale ?? 1.24))
          : Math.round(height * S.depth[effDepth] * charScale)
  );
  if (!actor.height && !locked && !isOtsShoulder && isPrimary && (cutAngle === 'reverse' || cutAngle === 'hero-low')) {
    h = Math.round(h * 1.12);
  } else if (!actor.height && !locked && cutAngle === 'ots' && isPrimary) {
    h = Math.round(h * 1.06);
  }

  let flipActor = actor;
  if (isOtsShoulder) {
    flipActor = { ...actor, look: primaryOnRight ? 'right' : 'left' };
  } else if (!stableStage && (cutAngle === 'ots' || cutAngle === 'reverse') && isPrimary && typeof actor.flip !== 'boolean' && !actor.look) {
    flipActor = { ...actor, look: primaryFacesRight ? 'right' : 'left' };
  } else if (typeof actor.flip !== 'boolean' && !actor.look && !actor.faceTo && !isLocomotion) {
    if (primaryWho && primaryWho !== actor.who && flipPositions.has(primaryWho)) {
      flipActor = { ...actor, faceTo: primaryWho };
    } else {
      const peer = actorEntries.find(e => e.actor.who !== actor.who && !(cutAngle === 'ots' && e.actor.who === otsShoulderWho));
      if (peer) {
        flipActor = { ...actor, faceTo: peer.actor.who };
      } else if (effectiveSpeech?.prop) {
        const spId = effectiveSpeech.prop;
        const pSpec = (cut.props ?? []).find(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === spId) ?? state.stageProps.get(spId)?.p;
        if (pSpec) {
          const propX = typeof pSpec.at === 'number' ? pSpec.at : S.slots[pSpec.at ?? 'center'];
          if (Number.isFinite(propX) && propX !== x) flipActor = { ...actor, look: propX < x ? 'left' : 'right' };
        }
      }
    }
  }
  const flipX = resolveActorFlip({ actor: flipActor, poseName: use.pose, x, beatPositions: flipPositions, assetName: use.asset, registry });
  const endX = actor.path?.at(-1).x ?? motionEndX(x, actor.motion, flipX, cut.frames);
  if (!depthPlacementOn(plan) && (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots' && !isOtsShoulder))) {
    state.lastActorX.set(actor.who, endX);
  }
  return { name, layer, isPrimary, isOtsShoulder, x, endX, motionType, framing, angleCustomDepth, actorY, h, flipX };
}

function stageLook(actor, x, positions) {
  const other = positions.get(actor.faceTo);
  return actor.look ?? (Number.isFinite(other) && other !== x ? (other < x ? 'left' : 'right') : undefined);
}

/** Seen in the previous cut on this set at the very mark this cut puts them on, and not walking. */
const stoodHere = (ctx, actor, layout) => !actor.motion && !actor.path && ctx.stage.prevCutActors?.has(actor.who)
  && Math.abs((ctx.stage.lastActorX.get(actor.who) ?? NaN) - layout.x) <= 1;

function placementInputs(ctx, b, c, { actor, use, effDepth, pinned, carried }, layout, index) {
  const { flipPositions, locked, cut, from, to, ci } = c;
  const saved = pinned ? ctx.stage.stageActors.get(actor.who)?.actor.stageDepth : undefined;
  const first = actor.path?.[0];
  const pathStart = first?.at === 0 ? first : null;
  const hasDepthPath = actor.path?.some(point => point.depth !== undefined);
  const hasDepthWalk = actor.motion?.toDepth !== undefined;
  const depth = pathStart?.depth ?? actor.stageDepth ?? (carried || actor.depth === undefined ? saved : undefined) ?? PLACEMENT_DEPTH[effDepth] ?? 0;
  const poses = [];
  const measure = (pose, start) => {
    const { width, height } = ctx.selections[pose.key];
    poses.push({ from: start, to, ratio: width / height, offset: (pose.poseOffsetX ?? 0) * (layout.flipX ? -1 : 1) });
  };
  measure(use, from);
  if (!carried && !layout.isOtsShoulder) for (const [step, spec] of (actor.faceSteps ?? []).entries()) {
    const at = from + Math.round(cut.frames * spec.atRatio), previous = poses.at(-1);
    if (at - previous.from < 6 || to - at < 6) continue;
    const next = ctx.resolved.uses.find(u => u.beat === b.bi && (u.cut ?? 0) === ci && u.who === actor.who && u.step === step);
    previous.to = at;
    measure(next, at);
  }
  const explicitDepth = actor.stageDepth !== undefined || ((carried || actor.depth === undefined) && saved !== undefined) || hasDepthPath || hasDepthWalk;
  const moving = Boolean(actor.exit || actor.path || stageTravel.test(layout.motionType ?? ''));
  return {
    who: actor.who, index, x: pathStart?.x ?? layout.x, depth, poses, explicitDepth, moving,
    legacy: { h: layout.h, y: layout.actorY, depth: PLACEMENT_DEPTH[effDepth] ?? 0 },
    baseHeight: layout.h, yOffset: actor.yOffset ?? 0,
    widthRatio: Math.max(...poses.map(p => p.ratio)), full: layout.framing === 'full',
    manualPlane: !explicitDepth && actor.height !== undefined && actor.yOffset !== undefined,
    look: stageLook(actor, layout.x, flipPositions), primary: layout.isPrimary,
    // someone who just stood on this mark in the last cut is not shoved to fit the new frame (a jump the eye catches,
    // C2): the camera frames them where they are
    enforceHead: !cut.focusProp && layout.framing === 'full' && layout.isPrimary && !stoodHere(ctx, actor, layout),
    flat: locked || ctx.plan.flatCamera === true, customDepth: layout.angleCustomDepth,
    pinned: pinned || Boolean(pathStart), protected: layout.isOtsShoulder,
    fixedDepth: explicitDepth || actor.depth !== undefined,
  };
}

function walkingDepthPoints(actor, mark, layout, c) {
  const track = { base: { x: mark.x, y: mark.y } };
  applyActorMotion(track, actor.motion, 0, c.cut.frames, layout.flipX, mark.x, c.locked);
  return track.keys.x.map(({ frame, value }, i) => ({ at: frame, x: value, depth: i === 0 ? mark.depth : actor.motion.toDepth }));
}

function layoutDepthCast(ctx, b, c) {
  const { camSpan, S, locked, cutAngle, cut } = c;
  const camera = [camSpan.a, ...camSpan.midKeys, camSpan.b];
  const actors = c.actorEntries.map((entry, index) => {
    const { actor, carried, pinned, effDepth } = entry;
    const saved = pinned && (carried || actor.depth === undefined) ? ctx.stage.stageActors.get(actor.who) : undefined;
    // A carried actor's solved layer can differ from the source layer used to size its original sprite.
    const referenceDepth = saved?.referenceDepth ?? effDepth;
    const layout = actorLayout(ctx, b, c, { ...entry, effDepth: referenceDepth });
    return { entry, layout, referenceDepth, input: placementInputs(ctx, b, c, entry, layout, index) };
  });
  const marks = resolveDepthPlacements(actors.map(a => a.input), S, camera);
  return actors.map(({ entry, layout, input, referenceDepth }) => {
    const { actor } = entry;
    const hasDepthPath = actor.path?.some(point => point.depth !== undefined);
    const hasDepthWalk = actor.motion?.toDepth !== undefined;
    const mark = marks.get(actor.who) ?? (hasDepthPath || hasDepthWalk
      ? { ...depthGeometry(S, input.depth, input.baseHeight, input.yOffset), x: layout.x } : null);
    if (mark) {
      const points = hasDepthWalk ? walkingDepthPoints(actor, mark, layout, c) : hasDepthPath ? actor.path : null;
      const route = points ? depthRoute(points, mark, S, input, camera) : null;
      const first = route?.[0] ?? mark, last = route?.at(-1) ?? mark;
      entry = { ...entry, effDepth: depthBand(first.depth) };
      layout = {
        ...layout, x: first.x, actorY: first.y, h: first.h, stageDepth: first.depth, endDepth: route || mark.useDepth ? last.depth : undefined, route, referenceDepth,
        endYOffset: route ? last.y - depthGeometry(S, last.depth, input.baseHeight, 0).y : undefined,
        endX: route ? last.x : actor.path?.at(-1).x ?? motionEndX(first.x, actor.motion, layout.flipX, cut.frames),
      };
    }
    if (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots' && !layout.isOtsShoulder)) ctx.stage.lastActorX.set(actor.who, layout.endX);
    return { entry, layout };
  });
}

function routePointAt(route, at) {
  const next = route.findIndex(point => point.at >= at);
  if (next < 0) return route.at(-1);
  if (next === 0 || route[next].at === at) return route[next];
  const a = route[next - 1], b = route[next], t = (at - a.at) / (b.at - a.at);
  const lerp = key => a[key] + (b[key] - a[key]) * t;
  return { x: lerp('x'), y: lerp('y'), depth: lerp('depth'), h: lerp('h') };
}

function emitDepthRoute(ctx, c, L, P) {
  const route = L.route;
  const offsets = route.map(point => point.at);
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    for (const boundary of [0.25, 0.75]) {
      if ((a.depth < boundary) === (b.depth < boundary)) continue;
      const crossing = a.at + (b.at - a.at) * (boundary - a.depth) / (b.depth - a.depth);
      offsets.push(b.depth > a.depth ? Math.ceil(crossing) : Math.floor(crossing) + 1);
    }
  }
  const layerZ = P.actorZ - Z.ACTOR_DEPTH_OFFSET[depthBand(L.stageDepth)];
  for (const piece of P.pieces) {
    const { width, height } = ctx.selections[piece.use.key];
    const frames = new Set([piece.from, piece.to - 1, ...offsets.map(at => c.from + at).filter(f => f >= piece.from && f < piece.to)]);
    for (const frame of [...frames].sort((a, b) => a - b)) {
      const { x, y, h, depth } = routePointAt(route, frame - c.from);
      const poseOffset = (piece.use.poseOffsetX ?? 0) * h * (L.flipX ? -1 : 1);
      ctx.commands.push({ op: 'transform', layerId: piece.layer, frame, easing: 'linear', values: {
        x: x + poseOffset - width / 2, y: y - (height + h) / 2, scale: h / height, z: layerZ + Z.ACTOR_DEPTH_OFFSET[depthBand(depth)],
      } });
    }
  }
}

/** The actor's layers: one per pose/face piece (faceSteps), placed on the stage and linked into the segment camera. */
export function emitActorLayers(ctx, b, c, { actor, carried, use, effDepth }, L) {
  const { commands, planWarnings, actorTilts, layerOf, resolved } = ctx, { bi } = b;
  const { cut, ci, from, to, seg, S, locked, cutAngle, focusSet, explicitWho, rackWho, cutActorLayers, dimLayerIds, cutLabel } = c;
  const { name, layer, isPrimary, isOtsShoulder, x, framing, angleCustomDepth, actorY, h, flipX } = L;
  // lockedStage: focus is camera work only. Nobody on the stage is blurred, darkened or made see-through for it.
  const isDimmed = !locked && !rackWho.has(actor.who) && (isOtsShoulder || (focusSet && !focusSet.has(actor.who)) || (carried && cut.shot === 'close' && explicitWho.size > 0));
  const actorZ = isOtsShoulder
    ? Z.ACTOR_OTS_SHOULDER
    : (cutAngle === 'ots' && isPrimary && !locked)
      ? Z.ACTOR_OTS_PRIMARY
      : (isDimmed ? Z.ACTOR_DIMMED_BASE : Z.ACTOR_BASE)
        + (effDepth === 'far' ? Z.ACTOR_DEPTH_OFFSET.far : effDepth === 'mid' ? Z.ACTOR_DEPTH_OFFSET.mid : Z.ACTOR_DEPTH_OFFSET.near);
  // faceSteps: consecutive layers inside this cut that share placement/motion and only swap pose/face.
  const pieces = [{ from, to, use, name, layer, emote: null, step: null }];
  if (!carried && !isOtsShoulder && actor.faceSteps?.length) {
    actor.faceSteps.forEach((st, si) => {
      const bf = from + Math.round(cut.frames * st.atRatio);
      const prevPiece = pieces.at(-1);
      if (bf - prevPiece.from < 6 || to - bf < 6) { planWarnings.push(`${cutLabel}: faceSteps[${si}] của "${actor.who}" bị bỏ vì mỗi đoạn mặt cần >= 6f`); return; }
      const stepUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === actor.who && u.step === si);
      prevPiece.to = bf;
      const pname = `${name}-f${pieces.length}`;
      pieces.push({ from: bf, to, use: stepUse, name: pname, layer: layerOf(bf, pname), emote: st.emote ?? null, step: st });
    });
  }
  for (const piece of pieces) {
    const placeX = Math.round(x + (piece.use.poseOffsetX ?? 0) * h * (flipX ? -1 : 1));
    piece.x = placeX;
    commands.push({ op: 'add-character', id: piece.name, asset: piece.use.key, from: piece.from, to: piece.to, placement: { x: placeX, y: actorY, height: h, anchor: 'bottom-center', flipX, z: actorZ } });
    seg.actors.push({ layer: piece.layer, depthKey: effDepth, parallax: S.parallax, ...(angleCustomDepth !== undefined ? { customDepth: angleCustomDepth } : {}) });
  }
  const pieceLayers = pieces.map(pc => pc.layer), alsoLayers = pieceLayers.slice(1);
  const placeX = pieces[0].x;
  cutActorLayers.push({ layer, layers: pieceLayers, pieces, depth: effDepth, who: actor.who, dimmed: isDimmed, x, placeX, y: actorY, h, z: actorZ, framing, isOtsShoulder, flipX, clipBottom: actor.clipBottom, behindProp: actor.behindProp });
  if (isDimmed && !actor.silhouette) dimLayerIds.push(...pieceLayers);

  const baseTilt = (locked ? 0 : cutAngle === 'dutch-left' ? -4.5 : cutAngle === 'dutch-right' ? 4.5 : 0) + (actor.rotate ?? 0);
  if (baseTilt) {
    for (const pl of pieceLayers) actorTilts.push({ layer: pl, rotation: baseTilt });
  }
  return { isDimmed, actorZ, pieces, pieceLayers, alsoLayers };
}

/** Body motion as authored, else talking while the actor's words are heard. */
export function emitActorMotion(ctx, b, c, { actor }, L, P) {
  const { actorMotions } = ctx;
  const { from, to, locked, speechWho, speechExcited, effectiveSpeech } = c;
  const { layer, isOtsShoulder, flipX, x, actorY } = L, { alsoLayers } = P;
  const isActorSpeaking = Boolean(actor.speaking) || (speechWho && actor.who === speechWho);
  if (L.route) {
    emitDepthRoute(ctx, c, L, P);
  } else if (actor.motion || actor.path) {
    const motion = actor.path ? { path: actor.path, startY: actorY } : actor.motion;
    actorMotions.push({ locked, layer, also: alsoLayers, motion, from, to, flipX, x });
  } else if (isActorSpeaking && !isOtsShoulder) {
    const excited = actor.speaking === 'excited' || speechExcited;
    const mType = excited ? 'talk-excited' : 'talk';
    const activeSpans = talkSpans(b, actor, effectiveSpeech, from, to);
    if (activeSpans) {
      for (const [spFrom, spTo] of activeSpans) {
        actorMotions.push({ locked, layer, also: alsoLayers, motion: mType, from: spFrom, to: spTo, flipX, x });
      }
    } else {
      actorMotions.push({ locked, layer, also: alsoLayers, motion: mType, from, to, flipX, x });
    }
  }
}

/** Entrances, exits and cut shake of an actor that is new in this cut. */
export function emitActorEntrance(ctx, c, { actor, carried }, L, P) {
  const { commands } = ctx, { cut, from, to } = c, { layer, isOtsShoulder } = L, { pieces } = P;
  if (!carried && !isOtsShoulder && actor.enter === 'pop-in' && cut.frames >= 12 && !L.route) commands.push({ op: 'pop-in', layerId: layer, from, frames: 8 });
  if (!carried && !isOtsShoulder && (actor.enter === 'fade-in' || (L.route && actor.enter === 'pop-in')) && cut.frames >= 12) commands.push({ op: 'fade', layerId: layer, from, to: from + 10, opacity: [0, 1] });
  if (!carried && !isOtsShoulder && actor.exit === 'fade-out' && cut.frames >= 12) {
    const lastPiece = pieces.at(-1), exitFrom = Math.max(lastPiece.from, to - 10);
    if (to - exitFrom >= 2) commands.push({ op: 'fade', layerId: lastPiece.layer, from: exitFrom, to, opacity: [1, 0] });
  }
  if (!carried && cut.shake && cut.frames >= 12 && !L.route) {
    const sh = typeof cut.shake === 'object' ? cut.shake : {};
    const shFrom = sh.at !== undefined ? from + Math.min(sh.at, cut.frames - 4) : Math.max(from, to - Math.min(20, cut.frames - 2));
    const shTo = sh.frames !== undefined ? Math.min(to, shFrom + sh.frames) : to;
    for (const piece of pieces) {
      const a0 = Math.max(shFrom, piece.from), b0 = Math.min(shTo, piece.to);
      if (b0 - a0 >= 2) commands.push({ op: 'shake', layerId: piece.layer, from: a0, to: b0, amplitude: sh.intensity ?? 14, step: 2 });
    }
  }
}

/** What the stage keeps of this actor for later cuts, and the beat summary line. */
export function rememberActor(ctx, b, { actor, carried, use }, P, { endX, actorY, endDepth, endYOffset, route, referenceDepth }) {
  const { stage: state } = ctx, { beatLayerIds, actorSet, lines } = b, { pieces, pieceLayers } = P;
  state.prevPoseMap.set(actor.who, pieces.at(-1).use.pose);
  if (!carried) {
    const lastStep = pieces.at(-1).step;
    if (!route && leavesStage(actor.motion, endX)) state.stageActors.delete(actor.who);
    else {
      let savedActor = lastStep ? { ...actor, pose: lastStep.pose ?? actor.pose, face: lastStep.face ?? actor.face } : actor;
      if (route) savedActor = { ...savedActor, yOffset: endYOffset };
      else if (actor.path) savedActor = { ...savedActor, yOffset: (actor.yOffset ?? 0) + actor.path.at(-1).y - actorY };
      if (endDepth !== undefined) savedActor = { ...savedActor, stageDepth: endDepth };
      state.stageActors.set(actor.who, { actor: savedActor, use: pieces.at(-1).use, depth: endDepth === undefined ? actor.depth ?? 'near' : depthBand(endDepth), look: actor.look,
        ...(endDepth !== undefined ? { referenceDepth } : {}),
      });
    }
    for (const pl of pieceLayers) beatLayerIds.add(pl); actorSet.add(actor.who); lines.push(actor.who + ': ' + use.pose + (use.face ? ' + ' + use.face : '') + (pieces.length > 1 ? ' → ' + pieces.slice(1).map(pc => pc.use.face ?? pc.use.pose).join(' → ') : ''));
  } else {
    for (const pl of pieceLayers) beatLayerIds.add(pl);
  }
}

/** Every actor of the cut, in cast order. */
export function actCut(ctx, b, c) {
  const cast = depthPlacementOn(ctx.plan) ? layoutDepthCast(ctx, b, c) : null;
  for (const [i, original] of c.actorEntries.entries()) {
    const entry = cast?.[i].entry ?? original;
    const L = cast?.[i].layout ?? actorLayout(ctx, b, c, entry);
    const P = emitActorLayers(ctx, b, c, entry, L);
    emitActorMotion(ctx, b, c, entry, L, P);
    emitActorFx(ctx, b, c, entry, L, P);
    emitActorPolish(ctx, b, c, entry, L, P);
    emitPieceEmotes(ctx, b, c, entry, L, P);
    emitActorEntrance(ctx, c, entry, L, P);
    rememberActor(ctx, b, entry, P, L);
  }
}
