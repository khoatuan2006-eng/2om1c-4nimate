// Chặng 4: route reviewer defects to whoever can actually fix them, and keep the best review round.
// Run 7 showed the cost of sending everything back to the director: dialogue text comes from story-beats and a
// pose the PSD library lacks cannot be invented, so repairs moved the defects around (1 → 3) instead of fixing them.
//   director  — staging, camera, FX, bubble placement/timing the plan controls (default)
//   story     — wording/caption content that comes from story-beats (human edits the story or accepts)
//   asset     — the right pose/face/prop does not exist (A2 asset request)
//   human     — process rules, or a defect that survived a director repair of the same cut (stop looping)
import { rules as ontologyRules } from '../ontology/index.mjs';

const DIALOGUE_RE = /thoại|lời nói|câu nói|phụ đề|caption|bong bóng/i;
const POSE_RE = /\bpose\b|tư thế|tay che|che hạ bộ|hai tay|dáng/i;
const SEVERITY_SCORE = { blocker: 3, major: 2, minor: 0.5 };
const beatOf = cutId => String(cutId ?? '').split('.')[0];

/**
 * @param defect reviewer defect {cutId, ruleId, severity, observed, fixHint}
 * @param ctx.planFindings guard warnings/errors of the current plan (strings)
 * @param ctx.previous defects of the previous review round (for "survived a repair")
 */
export function routeReviewDefect(defect, { planFindings = [], previous = [], trust = null, codes = new Map(ontologyRules().map(r => [r.code, r])) } = {}) {
  const text = `${defect.observed ?? ''} ${defect.fixHint ?? ''}`;
  // Chặng 4: a rule the reviewer is not (yet) reliable on, per human labels, goes to a person instead of a repair
  if (trust?.rules?.[(String(defect.ruleId ?? '').match(/^[A-GW]\d{1,2}/)?.[0] ?? String(defect.ruleId ?? '').slice(0, 2))]?.mode === 'human' && !String(defect.observed ?? '').startsWith('[pixel:')) return 'human';
  const rule = codes.get((String(defect.ruleId ?? '').match(/^[A-GW]\d{1,2}/)?.[0] ?? String(defect.ruleId ?? '').slice(0, 2)));
  if (rule?.measurability === 'process') return 'human';
  const repeated = previous.some(p => p.cutId === defect.cutId && (String(p.ruleId).match(/^[A-GW]\d{1,2}/)?.[0] ?? String(p.ruleId).slice(0, 2)) === (String(defect.ruleId).match(/^[A-GW]\d{1,2}/)?.[0] ?? String(defect.ruleId).slice(0, 2)));
  if (DIALOGUE_RE.test(text) || String(defect.ruleId).startsWith('E4')) {
    // the plan checks bubble text/coverage/timing: if it sees nothing on this beat, the words come from the story
    const planSees = planFindings.some(f => /\[E4\]/.test(f) && f.includes(`beat ${beatOf(defect.cutId)}`));
    return planSees ? 'director' : 'story';
  }
  if (repeated && POSE_RE.test(text)) return 'asset';
  if (repeated) return 'human';
  return 'director';
}

export function routeDefects(defects, ctx) {
  const out = { director: [], story: [], asset: [], human: [] };
  for (const d of defects ?? []) out[routeReviewDefect(d, ctx)].push(d);
  return out;
}

export const defectScore = defects => (defects ?? []).reduce((s, d) => s + (SEVERITY_SCORE[d.severity] ?? 1), 0);

/** Track the best review round; `regressed` once a round scores worse than the best one so far. */
export function createRoundKeeper() {
  let best = null;
  return {
    get best() { return best; },
    offer(round) {
      const score = defectScore(round.defects);
      if (!best || score < best.score) { best = { ...round, score }; return { regressed: false, best }; }
      return { regressed: score > best.score, best };
    },
  };
}
