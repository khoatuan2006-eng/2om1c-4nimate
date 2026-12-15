// Deterministic repairs applied before spending an LLM call. Only for guard errors whose fix is mechanical and
// cannot change the story: the same-location position jump ("nhảy vị trí đột ngột"), fixed by pinning the actor with
// at:"keep" in the cut the guard named; actors[] written into a staged cut, rewritten as act (fields placed by the DSL
// spec, the ones it has no place for dropped and named); and a `stage` written inside a beat or cut that only repeats
// the layout already set (root stage, or the actors' own at). Everything else still goes to the director-repair model.
import { FORBIDDEN_FIELD_MARK, actorFieldInDsl } from '../pipeline/dsl-spec.mjs';
import { nestedStageExtra } from './dsl-repair-hint.mjs';

const JUMP_RE = /^beat ([\w-]+)(?:\[(\d+)\])?: (\S+) nhảy vị trí đột ngột/;
const MOVE_RE = /step-in|dash|run|slide-in/;

/** The cut-level targets (a beat with cuts → its cuts, else the beat) that come after `target`, in story order. */
function cutsAfter(direction, beat, target) {
  const all = [];
  for (const b of direction.beats ?? []) for (const c of (Array.isArray(b.cuts) && b.cuts.length ? b.cuts : [b])) { c.__ref = b.ref; all.push(c); }
  const i = all.indexOf(target === beat && Array.isArray(beat.cuts) && beat.cuts.length ? beat.cuts[0] : target);
  return i < 0 ? [] : all.slice(i + 1);
}

const NESTED_STAGE_RE = /trường lạ: stage\b/;

/** Returns { direction, fixed: [{ref, cutIndex, who}] }. The input direction is never mutated. Running it again on its
 *  own result changes nothing. */
export function autoFixDirection(direction, guardErrors = []) {
  const next = structuredClone(direction ?? {});
  const fixed = [];
  for (const raw of guardErrors) {
    const m = JUMP_RE.exec(String(raw ?? ''));
    if (!m) continue;
    const [, ref, cutIdx, who] = m;
    const beat = (next.beats ?? []).find(b => b.ref === ref);
    if (!beat) continue;
    const target = cutIdx !== undefined && Array.isArray(beat.cuts) ? beat.cuts[Number(cutIdx)] : beat;
    const actor = target?.actors?.find(a => a?.who === who);
    if (!actor || actor.at === 'keep') continue;
    const jumpedTo = actor.at;
    actor.at = 'keep';
    fixed.push({ ref, cutIndex: cutIdx === undefined ? null : Number(cutIdx), who });
    // the model usually repeats the new spot in the next cuts too: pinning one cut only moves the jump one cut later
    for (const t of cutsAfter(next, beat, target)) {
      if (t.location && t.location !== (target.location ?? beat.location)) break;
      const a = t.actors?.find(x => x?.who === who);
      if (!a) continue;
      if (a.at !== jumpedTo || MOVE_RE.test(String(a.motion ?? ''))) break;
      a.at = 'keep';
      fixed.push({ ref: t.__ref ?? null, cutIndex: null, who, propagated: true });
    }
  }
  for (const b of next.beats ?? []) for (const c of [b, ...(b.cuts ?? [])]) delete c.__ref;
  // stage.location missing while the scene names its location: copy it over
  if (next.stage && typeof next.location === 'string' && !next.stage.location && guardErrors.some(e => /stage\.location/.test(String(e)))) {
    next.stage.location = next.location;
    fixed.push({ ref: null, cutIndex: null, who: '*stage.location' });
  }
  // Stage DSL: a cut lists performers as act:{alias:{pose,face,...}}; models often write the older actors:[{who,...}].
  // Rewrite it when every name is on stage (stage.blocking, or the cast list) and the cut has no recipe. Each field goes
  // where the spec says (dsl-spec actorFieldInDsl): act fields into act.<who>, `at` stays with stage.blocking (the
  // stage keeps everyone where they stand), and a field the DSL has no place for (speaking, faceSteps, flip, …) is
  // dropped and listed in `dropped` — copying it into act would only trade this error for "trường lạ trong act".
  if (next.stage && guardErrors.some(e => String(e?.message ?? e ?? '').includes(FORBIDDEN_FIELD_MARK))) {
    const cast = new Set([...Object.keys(next.stage?.blocking ?? {}), ...(Array.isArray(next.cast) ? next.cast : [])]);
    for (const beat of next.beats ?? []) for (const [i, cut] of (beat.cuts ?? []).entries()) {
      if (!Array.isArray(cut?.actors) || cut.recipe || !cut.actors.every(a => cast.has(a?.who))) continue;
      const act = { ...(cut.act ?? {}) };
      const dropped = new Set();
      for (const actor of cut.actors) {
        const mine = {};
        for (const [k, v] of Object.entries(actor)) {
          const to = actorFieldInDsl(k);
          if (to === 'act') mine[k] = v;
          else if (to === null) dropped.add(k);
        }
        // what the model already wrote in act wins (a "pose / face" string stays as written)
        const current = act[actor.who];
        if (typeof current !== 'string') act[actor.who] = { ...mine, ...(current ?? {}) };
      }
      delete cut.actors;
      cut.act = act;
      fixed.push({ ref: beat.ref, cutIndex: i, who: '*actors→act', ...(dropped.size ? { dropped: [...dropped] } : {}) });
    }
  }
  // a `stage` inside a beat or cut (the scene's stage belongs to the root): drop it only when every part of it repeats
  // what is already set, so nothing is lost; one with its own layout stays for the director, with the repair hint
  if (guardErrors.some(e => NESTED_STAGE_RE.test(String(e?.message ?? e ?? '')))) {
    for (const beat of next.beats ?? []) {
      for (const [node, cutIndex] of [[beat, null], ...(Array.isArray(beat?.cuts) ? beat.cuts.map((c, i) => [c, i]) : [])]) {
        if (!node || typeof node !== 'object' || !Object.hasOwn(node, 'stage')) continue;
        if (nestedStageExtra(node.stage, next, node).length) continue;
        delete node.stage;
        fixed.push({ ref: beat.ref ?? null, cutIndex, who: '*stage', field: 'stage', reason: 'redundant' });
      }
    }
  }
  return { direction: next, fixed };
}

/** Studio rejected the compiled plan itself (HTTP 400 "Kế hoạch cảnh: …", e.g. a pose the asset does not have).
 *  Such errors are fixable by the director, so the orchestrator feeds them back like guard errors. */
export const isPlanRejection = err => err?.details?.status === 400 && /Kế hoạch cảnh/.test(String(err?.message ?? ''));
export const planRejectionMessage = err => String(err?.message ?? '').replace(/^Studio POST \/api\/scene-plans\/apply → 400:\s*/, '');
