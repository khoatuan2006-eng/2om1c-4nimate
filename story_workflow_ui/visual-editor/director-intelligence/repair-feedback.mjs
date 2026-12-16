// Repair Feedback: what the next repair round should touch, and nothing else.
//
// The request names only the beats with director-owned problems, says what must stay (casting, timing, beats that are
// already right), and gives for each problem the actions and assets that really exist. Problems owned by the engine or
// by resources are listed apart (notForDirector) so the director is never asked to draw a pose that does not exist.
// The answer format is the runtime's PATCH ({patches:[{ref, cutIndex?, set?, remove?}]}) checked by
// agent-runtime/director-response.mjs checkDirectionPatches; this file adds scope, regression and progress checks.
// No API is called here. Rounds are capped (MAX_REPAIR_ROUNDS) and a round that fixes nothing stops the loop.
import { checkDirectionPatches } from '../agent-runtime/director-response.mjs';
import { STATUS } from './contracts.mjs';

export const MAX_REPAIR_ROUNDS = 2;
export const PRESERVE = Object.freeze(['casting', 'timing', 'validBeats']);
const DIRECTOR_SEVERITIES = new Set(['error', 'warning']);
const key = i => `${i.code}:${i.intentId ?? i.observed}`;

/** The issues a director can fix now (owner director, repairable, error/warning). */
export const directorIssues = issues => issues.filter(i => i.owner === 'director' && i.repairable && DIRECTOR_SEVERITIES.has(i.severity));
/** A stable signature of the director's open problems, to tell progress from a loop. */
export const issueSignature = issues => directorIssues(issues).map(key).sort().join('|');

/**
 * Build the repair request for one round.
 * @param audit    auditDirection() result ({issues, coverage})
 * @param history  signatures of earlier rounds (issueSignature of each round's audit), oldest first
 */
export function buildRepairRequest(audit, { round = 1, history = [] } = {}) {
  const fixable = directorIssues(audit.issues);
  const signature = issueSignature(audit.issues);
  const stop = !fixable.length ? 'nothing-to-fix'
    : round > MAX_REPAIR_ROUNDS ? 'max-rounds'
      : history.includes(signature) ? 'no-progress' : null;
  const beatIds = [...new Set(fixable.map(i => i.beatId).filter(Boolean))];
  const validBeats = [...new Set(audit.coverage.items.map(i => i.intent.beatId))].filter(b => !beatIds.includes(b));
  return {
    round, maxRounds: MAX_REPAIR_ROUNDS, stop, signature,
    repairScope: { beatIds },
    preserve: [...PRESERVE],
    validBeats,
    problems: fixable.map(i => ({
      intentId: i.intentId, beatId: i.beatId, code: i.code, severity: i.severity,
      reason: `${i.title}: cần ${i.expected ?? '?'}; hiện tại ${i.observed ?? '?'}`,
      allowedActions: i.suggestion?.allowedActions ?? [], allowedAssets: i.suggestion?.allowedAssets ?? [],
      hint: i.suggestion?.text ?? null, ...(i.dependsOn ? { dependsOn: i.dependsOn } : {}),
    })),
    optionalAlternatives: audit.issues.filter(i => i.code === 'S09' && i.directorAlternative && beatIds.includes(i.beatId)).map(i => ({ intentId: i.intentId, beatId: i.beatId, hint: i.directorAlternative.text, allowedActions: i.directorAlternative.allowedActions, allowedAssets: i.directorAlternative.allowedAssets })),
    notForDirector: audit.issues.filter(i => i.owner !== 'director' && i.severity !== 'info').map(i => ({ intentId: i.intentId, beatId: i.beatId, code: i.code, owner: i.owner, reason: i.observed })),
    answerFormat: { patches: [{ ref: beatIds[0] ?? 'b1', cutIndex: 0, set: { '...': 'chỉ trường cần đổi' } }] },
  };
}

/** The request as a short prompt section (Vietnamese, for the director model; Local wires it into the runtime). */
export function renderRepairPrompt(req) {
  if (req.stop) return null;
  const lines = [
    `SỬA LẦN ${req.round}/${req.maxRounds} — chỉ sửa beat: ${req.repairScope.beatIds.join(', ')}. Giữ nguyên casting, timing và các beat khác (${req.validBeats.join(', ') || 'không có'}).`,
    'Trả JSON dạng {"patches":[{"ref","cutIndex","set","remove"}]}; không gửi lại cả direction.',
    ...req.problems.map((p, n) => `${n + 1}. [${p.code}] ${p.beatId} ${p.reason}${p.hint ? `\n   Cách sửa có thật: ${p.hint}` : ''}`),
    ...req.optionalAlternatives.map(a => `• (tuỳ chọn) ${a.beatId}: ${a.hint}`),
    req.notForDirector.length ? `Không phải việc của đạo diễn, đừng cố vẽ: ${req.notForDirector.map(n => `${n.beatId} ${n.reason}`).join('; ')}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

const beatOf = (direction, ref) => (direction?.beats ?? []).find(b => (b.ref ?? b.id) === ref);
const castingOf = d => JSON.stringify({ location: d?.stage?.location ?? d?.location ?? null, blocking: Object.keys(d?.stage?.blocking ?? {}).sort(), cast: d?.cast ? Object.keys(d.cast).sort() : null });

/**
 * Apply a repair payload with the runtime's PATCH checker, then refuse what leaves the scope:
 *  - a patch whose ref is outside repairScope.beatIds (PATCH_OUT_OF_SCOPE, not applied)
 *  - a sceneSet that changes the location or who is cast (PATCH_CASTING, not applied)
 * Returns checkDirectionPatches' result plus `outOfScope`.
 */
export function applyRepairPatch(direction, payload, request) {
  const scope = new Set(request.repairScope.beatIds);
  const issues = [], kept = [];
  for (const p of Array.isArray(payload?.patches) ? payload.patches : []) {
    if (scope.has(p?.ref)) kept.push(p);
    else issues.push({ severity: 'error', code: 'PATCH_OUT_OF_SCOPE', message: `beat ${p?.ref} không nằm trong phạm vi sửa (${[...scope].join(', ')})`, ref: p?.ref ?? null });
  }
  let sceneSet = payload?.sceneSet;
  if (sceneSet !== undefined) {
    const trial = checkDirectionPatches(direction, { sceneSet, patches: [] });
    if (castingOf(trial.direction) !== castingOf(direction)) { issues.push({ severity: 'error', code: 'PATCH_CASTING', message: 'sceneSet đổi bối cảnh hoặc dàn diễn viên: casting phải giữ nguyên' }); sceneSet = undefined; }
  }
  if (Array.isArray(payload?.beats) && !Array.isArray(payload?.patches)) issues.push({ severity: 'error', code: 'PATCH_FULL_DIRECTION', message: 'bản sửa gửi lại cả direction; vòng sửa chỉ nhận patches' });
  const check = checkDirectionPatches(direction, { ...(sceneSet !== undefined ? { sceneSet } : {}), patches: kept });
  const all = [...issues, ...check.issues];
  return { ...check, issues: all, outOfScope: issues.filter(i => i.code === 'PATCH_OUT_OF_SCOPE').length, ok: !all.some(i => i.severity === 'error') };
}

/**
 * Compare two audits of the same scene (before and after a repair round).
 * Returns { fixed, remaining, introduced, regressions, untouchedChanged, progress, stop }.
 *  - regressions: intents COVERED before and not COVERED after (anywhere in the scene)
 *  - untouchedChanged: beats outside the request's scope whose JSON changed
 */
export function compareRepair(beforeAudit, afterAudit, { request, beforeDirection = null, afterDirection = null, history = [] } = {}) {
  const before = new Map(directorIssues(beforeAudit.issues).map(i => [key(i), i]));
  const after = new Map(directorIssues(afterAudit.issues).map(i => [key(i), i]));
  const fixed = [...before.keys()].filter(k => !after.has(k));
  const remaining = [...before.keys()].filter(k => after.has(k));
  const introduced = [...after.keys()].filter(k => !before.has(k));
  const statusBefore = new Map(beforeAudit.coverage.items.map(i => [i.intent.id, i.direction.status]));
  const regressions = afterAudit.coverage.items.filter(i => statusBefore.get(i.intent.id) === STATUS.COVERED && i.direction.status !== STATUS.COVERED).map(i => ({ intentId: i.intent.id, beatId: i.intent.beatId, now: i.direction.status }));
  const scope = new Set(request?.repairScope?.beatIds ?? []);
  const refs = new Set([...(beforeDirection?.beats ?? []), ...(afterDirection?.beats ?? [])].map(b => b.ref ?? b.id));
  const untouchedChanged = beforeDirection && afterDirection ? [...refs].filter(r => !scope.has(r) && JSON.stringify(beatOf(beforeDirection, r)) !== JSON.stringify(beatOf(afterDirection, r))) : [];
  const sig = issueSignature(afterAudit.issues);
  const progress = fixed.length > 0 && regressions.length === 0;
  const stop = !after.size ? 'fixed' : !progress && sig === issueSignature(beforeAudit.issues) ? 'no-progress' : history.includes(sig) ? 'no-progress' : (request?.round ?? 1) >= MAX_REPAIR_ROUNDS ? 'max-rounds' : null;
  return { fixed, remaining, introduced, regressions, untouchedChanged, progress, stop, signature: sig };
}
