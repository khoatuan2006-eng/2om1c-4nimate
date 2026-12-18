// One error shape for every message the LLM sees: {code, path, message, fix}.
// Schema errors already arrive structured (validatePlanAll); guard strings are parsed from their stable "<where>: [CODE] message — fix" layout.

const PLAN_RE = /^Kế hoạch cảnh: \[([A-Z_]+)\] ([^:]+): (.*?)(?: → (.*))?$/s;
const RULE_RE = /\[([A-GW][0-9]{1,2})(?:-[a-z-]+)?\]/;
const WHERE_RE = /^((?:beat|cut) [^:]+|b[\w.[\]]+):\s*/;

const UNKNOWN_RE = /có trường lạ: ([^\s(]+)/;
const MISPLACED_RE = /\(trường cấp (cảnh|beat|cut), không đặt trong (?:beat|cut)\)/;
const LEVEL = { 'cảnh': 'scene', beat: 'beat', cut: 'cut' };
/** An unknown-field error also names its field, and the level it belongs to when the validator found it misplaced. */
function withField(e) {
  const field = e.code === 'UNKNOWN_FIELD' ? UNKNOWN_RE.exec(e.message)?.[1] : undefined;
  if (!field) return e;
  const level = MISPLACED_RE.exec(e.message)?.[1];
  return { ...e, field, ...(level ? { level: LEVEL[level] } : {}) };
}

/** Parse one guard/compose message into {code, path, message, fix}. Objects pass through untouched. */
export function structureGuardMessage(msg) {
  if (msg && typeof msg === 'object') return msg;
  const s = String(msg ?? '').trim();
  const plan = PLAN_RE.exec(s);
  if (plan) return withField({ code: plan[1], path: plan[2], message: plan[3], fix: plan[4] ?? null });
  const where = WHERE_RE.exec(s);
  const body = where ? s.slice(where[0].length) : s;
  const rule = RULE_RE.exec(body);
  const dash = body.indexOf(' — ');
  return {
    code: rule ? `RULE_${rule[1]}` : 'GUARD',
    path: where ? where[1] : null,
    message: (dash > 0 ? body.slice(0, dash) : body).replace(RULE_RE, '').trim(),
    fix: dash > 0 ? body.slice(dash + 3).trim() : null,
  };
}

export const structureGuardMessages = list => (list ?? []).map(structureGuardMessage);
