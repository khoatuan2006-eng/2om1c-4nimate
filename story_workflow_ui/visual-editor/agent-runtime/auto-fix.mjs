// Deterministic repairs applied before spending an LLM call. Only for guard errors whose fix is mechanical and
// cannot change the story: today that is the same-location position jump ("nhảy vị trí đột ngột"), fixed by pinning
// the actor with at:"keep" in the cut the guard named. Everything else still goes to the director-repair model.

const JUMP_RE = /^beat ([\w-]+)(?:\[(\d+)\])?: (\S+) nhảy vị trí đột ngột/;

/** Returns { direction, fixed: [{ref, cutIndex, who}] }. The input direction is never mutated. */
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
    actor.at = 'keep';
    fixed.push({ ref, cutIndex: cutIdx === undefined ? null : Number(cutIdx), who });
  }
  return { direction: next, fixed };
}

/** Studio rejected the compiled plan itself (HTTP 400 "Kế hoạch cảnh: …", e.g. a pose the asset does not have).
 *  Such errors are fixable by the director, so the orchestrator feeds them back like guard errors. */
export const isPlanRejection = err => err?.details?.status === 400 && /Kế hoạch cảnh/.test(String(err?.message ?? ''));
export const planRejectionMessage = err => String(err?.message ?? '').replace(/^Studio POST \/api\/scene-plans\/apply → 400:\s*/, '');
