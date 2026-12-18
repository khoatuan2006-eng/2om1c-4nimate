// Polish: automatic, default-on layers kept apart from authored effects — ambient grade (+ atmospheric depth),
// contact shadow, idle breathing and the pose-change pop.
import { STRONG_MOTIONS, applyDepthAtmosphere, idleParamsFor, resolveAmbientGrade } from '../composition/fx-presets.mjs';
import { Z } from './constants.mjs';

export function emitActorPolish(ctx, b, c, { actor, use, effDepth }, L, P) {
  const { plan, stage: state } = ctx, { beat } = b;
  const { cut, ci, from, to, stageGrade, gradeByWho, actorPolish: polish } = c;
  const { layer, isOtsShoulder, x, actorY, h, framing, motionType } = L, { isDimmed, actorZ, pieces } = P;
  // Trục A polish: ambient grade (+ atmospheric depth), contact shadow, idle breathing and pose-pop settle.
  const rawGrade = resolveAmbientGrade(stageGrade, plan.ambientGrade, cut.ambientGrade, actor.ambientGrade);
  const grade = applyDepthAtmosphere(rawGrade, effDepth);
  if (grade) gradeByWho.set(actor.who, grade);
  if (grade && !actor.silhouette) {
    pieces.forEach((piece, k) => polish.push({ id: `${plan.id}-${beat.id}-c${ci}-grade-${actor.who}${k ? `-f${k}` : ''}`, kind: 'actorGrade', layerId: piece.layer, ...grade, from: piece.from, to: piece.to, z: Z.POLISH }));
  }
  const wantsShadow = actor.contactShadow ?? cut.contactShadow ?? true;
  if (wantsShadow && framing === 'full' && !actor.silhouette && !isOtsShoulder && !/hologram|全息|ảo ảnh/i.test(use.asset ?? '')) {
    polish.push({ id: `${plan.id}-${beat.id}-c${ci}-shadow-${actor.who}`, kind: 'contactShadow', layerId: layer, x, y: actorY, height: h, opacity: grade?.shadowOpacity ?? 0.3, dimmed: isDimmed, from, to, z: Math.max(Z.CONTACT_SHADOW_MIN, actorZ + Z.CONTACT_SHADOW_OFFSET) });
  }
  const idleOn = !isOtsShoulder && (actor.idle ?? 'breathe') === 'breathe' && !STRONG_MOTIONS.includes(motionType) && motionType !== 'breathe' && cut.frames >= 12;
  const popAllowed = !isOtsShoulder && (actor.posePop ?? true);
  if (idleOn || popAllowed) {
    const idleParams = idleParamsFor(actor.who);
    pieces.forEach((piece, k) => {
      const popHere = popAllowed && (k === 0 ? (!state.prevPoseMap.has(actor.who) || state.prevPoseMap.get(actor.who) !== piece.use.pose) : piece.use.pose !== pieces[k - 1].use.pose);
      if (!idleOn && !popHere) return;
      polish.push({ id: `${plan.id}-${beat.id}-c${ci}-micro-${actor.who}${k ? `-f${k}` : ''}`, kind: 'microMotion', layerId: piece.layer, idle: idleOn, pop: popHere, popFrames: 6, amp: 0.012, ...idleParams, from: piece.from, to: piece.to, z: Z.POLISH });
    });
  }
}

/** Preserve the cut's output order after Props reports which actors are clipped. */
export function emitCutPolish(ctx, c, clippedLayers) {
  for (const item of c.actorPolish) {
    if (item.kind !== 'contactShadow' || !clippedLayers.has(item.layerId)) ctx.polish.push(item);
  }
  for (const item of c.propPolish) ctx.polish.push(item);
}
