// Staging: who is on stage in a cut (explicit cast + actors carried from earlier cuts of the same background),
// where each stands (slots, `keep`, walkable corridor) and which way the angle shots trim the cast.
import { stageBox } from './boxes.mjs';
import { blockingCollisions, resolveStagePositions } from './placement.mjs';

/** Explicit exits leave the stage before anyone is carried over. */
export function applyLeaves(state, cut) {
  const leaveSet = new Set(cut.leave ? (Array.isArray(cut.leave) ? cut.leave : [cut.leave]) : []);
  for (const w of leaveSet) state.stageActors.delete(w);
  const leavePropSet = new Set(cut.leaveProps ?? []);
  for (const pid of leavePropSet) state.stageProps.delete(pid);
  return leaveSet;
}

/** An actor listed in the cut who does something there (moves, enters, leaves, changes pose or face) stays in a close shot. */
export function actsInCut({ actor, carried }, state) {
  if (carried) return false;
  if (actor.motion || actor.enter || actor.exit || actor.path || actor.emote || actor.faceSteps?.length) return true;
  if (actor.at !== undefined && actor.at !== 'keep') return true;
  const saved = state.stageActors.get(actor.who)?.actor;
  return !saved || (actor.pose !== undefined && actor.pose !== saved.pose) || (actor.face !== undefined && actor.face !== saved.face);
}

/** Cast of the cut: explicit actors + actors carried on the persistent stage, trimmed for reverse/ots angles. */
export function castCut(ctx, b, c) {
  const { resolved, persistStage, planWarnings, stage: state } = ctx, { beat, bi } = b;
  const { cut, ci, seg, cutAngle, locked, leaveSet, speechWho } = c;
  const explicitActors = cut.actors ?? [];
  const explicitWho = new Set(explicitActors.map(a => a.who));
  const focusSet = cut.focus ? new Set(Array.isArray(cut.focus) ? cut.focus : [cut.focus]) : null;
  const primaryWho = speechWho ?? (focusSet?.size === 1 ? [...focusSet][0] : explicitActors[0]?.who ?? null);

  // Build effective actor list: explicit actors + auto-carried stage actors (skip auto-carry on solo reverse shots)
  let effectiveActors = explicitActors.map(a => ({ actor: a, carried: false, use: resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === a.who) }));
  if (persistStage && !cut.solo && (cutAngle !== 'reverse' || locked)) {
    for (const [who, saved] of state.stageActors) {
      if (!explicitWho.has(who)) {
        effectiveActors.push({
          actor: { who, pose: saved.actor.pose, face: saved.actor.face, at: 'keep', depth: saved.depth, look: saved.look, height: saved.actor.height, scale: saved.actor.scale, framing: saved.actor.framing, yOffset: saved.actor.yOffset, ...(saved.actor.silhouette !== undefined ? { silhouette: saved.actor.silhouette } : {}), ...(saved.actor.rotate !== undefined ? { rotate: saved.actor.rotate } : {}) },
          carried: true,
          use: saved.use,
        });
      }
    }
  } else if (!cut.solo && cutAngle !== 'reverse') {
    for (const w of state.prevCutActors) {
      if (!explicitWho.has(w) && !leaveSet.has(w)) {
        planWarnings.push(`beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}: nhân vật "${w}" biến mất đột ngột trên cùng nền "${seg.name}" (nên bật persistStage: true, giữ nhân vật trong cut, hoặc đánh dấu leave/solo)`);
      }
    }
  }

  // A close shot is a single (or the pair named in focus). On a locked stage the camera can neither zoom past neighbours a
  // few hundred px away (Studio caps the scale at 2) nor pan past the background edge, so a close-up of one face used to
  // show the whole row. The close keeps its subject, anyone who acts in the cut, and the person the subject looks at (C2:
  // the face is read against who it looks at); bystanders who only stand there are out of shot and keep their stage place.
  if (locked && cut.shot === 'close' && cutAngle === 'standard') {
    const subjects = focusSet ?? (speechWho ? new Set([speechWho]) : null);
    if (subjects?.size) {
      const full = effectiveActors;
      // who each actor looks at in the full cast, as acting decides it: the speaker, else the first neighbour
      const gaze = who => (primaryWho && primaryWho !== who ? primaryWho : full.find(o => o.actor.who !== who)?.actor.who);
      const keep = new Set(full.filter(e => subjects.has(e.actor.who) || actsInCut(e, ctx.stage)).map(e => e.actor.who));
      if (subjects.size === 1) for (const w of subjects) { const g = gaze(w); if (g) keep.add(g); }
      effectiveActors = full.filter(e => keep.has(e.actor.who)).map(e => {
        const a = e.actor;
        if (typeof a.flip === 'boolean' || a.look || a.faceTo || a.motion || a.path) return e;
        const peer = gaze(a.who);
        return peer ? { ...e, actor: { ...a, faceTo: peer } } : e;
      });
    }
  }

  if (cutAngle === 'reverse' && !locked && primaryWho && effectiveActors.some(e => e.actor.who === primaryWho)) {
    effectiveActors = effectiveActors.filter(e => e.actor.who === primaryWho);
  }

  let otsShoulderWho = null;
  if (cutAngle === 'ots' && !locked && primaryWho && effectiveActors.length >= 2) {
    const peer = effectiveActors.find(e => e.actor.who !== primaryWho);
    if (peer) {
      otsShoulderWho = peer.actor.who;
      effectiveActors = effectiveActors.filter(e => e.actor.who === primaryWho || e.actor.who === otsShoulderWho);
    }
  }
  return { explicitActors, explicitWho, focusSet, primaryWho, effectiveActors, otsShoulderWho };
}

/** Stage x of every actor in the cut (before angle framing), plus the positions used to decide facing. */
export function blockCut(ctx, c) {
  const { persistStage, planWarnings, stage: state } = ctx;
  const { S, cut, locked, stableStage, effectiveActors, focusSet, cutLabel } = c;
  const lockedH = S.actorHeight ?? Math.round(S.shots.medium / 1.15);
  const height = locked ? lockedH : S.shots[cut.shot ?? 'medium'];
  const actorEntries = effectiveActors.map(entry => {
    const a = entry.actor;
    let x;
    const atSpec = (a.at === undefined && persistStage && state.lastActorX.has(a.who)) ? 'keep' : a.at;
    if (atSpec === 'keep') { x = state.lastActorX.has(a.who) ? state.lastActorX.get(a.who) : S.slots.center; }
    else { x = typeof atSpec === 'number' ? atSpec : S.slots[atSpec ?? 'center']; }
    const effDepth = !locked && entry.carried && focusSet && !focusSet.has(a.who) ? (a.depth === 'near' ? 'mid' : a.depth ?? 'mid') : (a.depth ?? 'near');
    return { ...entry, rawX: stableStage ? Math.round(x) : Math.max(120, Math.min(1800, Math.round(x))), effDepth, pinned: atSpec === 'keep' };
  });
  const beatPositions = stableStage
    ? new Map(actorEntries.map(({ actor, rawX }) => [actor.who, rawX]))
    : resolveStagePositions(actorEntries, S, planWarnings, cutLabel);
  const flipPositions = new Map([...state.lastActorX, ...beatPositions]);
  return { lockedH, height, actorEntries, beatPositions, flipPositions };
}

/** After the cut: the cast seen in it is what the next cut compares against (angle shots do not count). */
export function rememberCast(ctx, c) {
  const { locked, cutAngle, effectiveActors } = c;
  if (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots')) {
    ctx.stage.prevCutActors = new Set(effectiveActors.map(e => e.actor.who));
  }
}

/** Report substantial overlaps using prepared sprite dimensions; keep the stage marks intact. */
export function warnStageCollisions(ctx, c) {
  const actors = c.stageIR.actors.flatMap((a, index) => a.pieces.flatMap(piece => {
    const { behindProp } = c.cutActorLayers[index];
    return piece.w > 0 ? [{
      id: a.who, from: piece.from, to: piece.to, z: a.z,
      box: stageBox(piece.x, a.y, piece.w, a.h),
      behindProp: behindProp?.prop ?? behindProp,
    }] : [];
  }));
  const props = c.stageIR.props.filter(p => p.w > 0).map(p => ({ ...p, box: stageBox(p.x, p.y, p.w, p.h) }));
  for (const hit of blockingCollisions(actors, props)) {
    if (ctx.collisionSeen.has(hit.key)) continue;
    ctx.collisionSeen.add(hit.key);
    const region = hit.kind === 'prop' ? 'nửa trên khung sprite' : 'khung sprite';
    ctx.planWarnings.push(`${c.cutLabel}: [bbox] "${hit.front}" che ${Math.round(hit.cover * 100)}% ${region} của "${hit.back}" (${Math.round(hit.area)} px²)`);
  }
}
