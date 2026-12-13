// Stage 3.5 — Silent Storyboard (Rule B8): visual-first breakdown before writing scene JSON.
import { join } from 'node:path';
import { fail } from './common.mjs';
import { propsNamedIn } from './scene-props.mjs';

export { propsNamedIn };

export const STORYBOARD_PATTERNS = Object.freeze([
  'exclusion',
  'escalation',
  'cause-effect',
  'scale-contrast',
  'reveal',
  'dialogue',
  'atmosphere',
]);

export const STORYBOARD_CONCEPT_PLACEHOLDER = '<điền ý tưởng hình ảnh xuyên suốt cảnh (B3)>';
export const STORYBOARD_HOOK_PLACEHOLDER = '<điền MÓC: sự thật lộ ra / hình lật vai (B4)>';
export const STORYBOARD_SILENT_PLACEHOLDER = '<điền mô tả khán giả nhìn thấy gì khi tắt tiếng & tắt phụ đề>';
export const MIN_SILENT_READ_CHARS = 12;

export const storyboardPath = (paths, sceneId) => join(paths.scenesDir, `${sceneId}.storyboard.json`);

// Action plan (Rule C14): an action beat says who does what to whom and how it ends, before any cut is written:
//   "action": { "kind": "projectile", "by": "naruto", "target": "zabuza", "prop": "kunai", "result": "hit" }
// kind: projectile (kunai/shuriken/fireball flying at someone) · jutsu (a technique cast, effect on screen) ·
// clash (two attacks meet head-on; "against" = the other attacker) · melee (body hit) · dodge ("by" escapes "target"'s attack).
export const ACTION_KINDS = Object.freeze(['projectile', 'jutsu', 'clash', 'melee', 'dodge']);
export const ACTION_RESULTS = Object.freeze(['hit', 'miss', 'blocked', 'clash']);
export const ACTION_RECIPE = Object.freeze({ projectile: 'projectile_throw', jutsu: 'jutsu_cast', clash: 'jutsu_clash', melee: 'action_substitute', dodge: 'projectile_throw' });
const ACTION_KEYS = ['kind', 'by', 'target', 'against', 'prop', 'propB', 'result', 'note'];
const ACTION_HINTS = [
  ['clash', /va\s+(?:chạm|vào\s+nhau)|đụng\s+nhau|chạm\s+nhau|triệt\s+tiêu|đối\s+chọi|giao\s+tranh|hai\s+(?:chiêu|đòn|luồng)/i],
  ['dodge', /(?<!\p{L})(?:né|tránh|nhảy\s+lùi|lách\s+người|thoát\s+khỏi)(?!\p{L})/iu],
  ['projectile', /(?<!\p{L})(?:ném|phóng|phi|bắn|quăng|liệng)(?!\p{L})|kunai|shuriken|phi\s+tiêu|手里剑|苦无/iu],
  ['jutsu', /(?<!\p{L})(?:độn|thuật|chiêu|kết\s+ấn|rasengan|chidori|hỏa\s+cầu|cầu\s+lửa|thủy\s+long|phong\s+độn)(?!\p{L})/iu],
  ['melee', /(?<!\p{L})(?:đấm|đá|chém|đâm|tung\s+cước|húc|quật)(?!\p{L})/iu],
];
/** Which kind of action a story line describes, if any (a hint for the storyboard; the director decides). */
export function suggestActionKind(quote) {
  const q = String(quote ?? '');
  return ACTION_HINTS.find(([, re]) => re.test(q))?.[0] ?? null;
}
const isAlias = v => typeof v === 'string' && v.trim().length > 0 && !/[<>]/.test(v);

/** Validate one storyboard beat's `action` (C14). `cast`: aliases that may appear (optional). */
export function validateAction(action, { label = 'action', cast = null } = {}) {
  const errors = [];
  if (action === undefined) return errors;
  if (!action || typeof action !== 'object' || Array.isArray(action)) return [`${label}: [C14] action phải là object {kind, by, target, result}`];
  for (const k of Object.keys(action)) if (!ACTION_KEYS.includes(k)) errors.push(`${label}: [C14] action.${k} lạ (có: ${ACTION_KEYS.join(', ')})`);
  if (!ACTION_KINDS.includes(action.kind)) errors.push(`${label}: [C14] action.kind "${action.kind ?? ''}" không hợp lệ (chọn: ${ACTION_KINDS.join(', ')})`);
  if (!isAlias(action.by)) errors.push(`${label}: [C14] action.by phải là alias người ra đòn (bỏ placeholder <…>)`);
  const needsTarget = ['projectile', 'melee', 'dodge'].includes(action.kind);
  if (needsTarget && !isAlias(action.target)) errors.push(`${label}: [C14] action ${action.kind} cần "target" (alias ${action.kind === 'dodge' ? 'người tung đòn bị né' : 'người bị nhắm'})`);
  if (action.target !== undefined && !isAlias(action.target)) errors.push(`${label}: [C14] action.target không hợp lệ`);
  if (action.kind === 'clash' && !isAlias(action.against)) errors.push(`${label}: [C14] action clash cần "against" (alias người tung đòn đối lại)`);
  if (action.result !== undefined && !ACTION_RESULTS.includes(action.result)) errors.push(`${label}: [C14] action.result "${action.result}" không hợp lệ (chọn: ${ACTION_RESULTS.join(', ')})`);
  if (action.result === 'clash' && action.kind !== 'clash') errors.push(`${label}: [C14] result "clash" chỉ dùng với kind clash`);
  if (action.kind === 'dodge' && action.result === 'hit') errors.push(`${label}: [C14] dodge là né được: result không thể là hit (đòn trúng thì dùng kind projectile/melee với result hit)`);
  for (const k of ['by', 'target', 'against']) {
    if (!isAlias(action[k]) || action[k] === undefined) continue;
    if (k !== 'by' && action[k] === action.by) errors.push(`${label}: [C14] action.${k} trùng người ra đòn "${action.by}"`);
    if (cast && !cast.includes(action[k])) errors.push(`${label}: [C14] action.${k} "${action[k]}" không có trong cast cảnh (${cast.join(', ')})`);
  }
  return errors;
}

/** Default result per kind when the storyboard leaves it out. */
export const actionResult = a => a?.result ?? (a?.kind === 'clash' ? 'clash' : a?.kind === 'dodge' ? 'miss' : 'hit');

/** ref → action of every storyboard beat that has a valid-looking action. */
export function storyboardActions(storyboard) {
  const out = {};
  for (const b of storyboard?.beats ?? []) if (b?.ref && b.action && ACTION_KINDS.includes(b.action.kind)) out[b.ref] = b.action;
  return out;
}

/** One line per action: "b3: naruto ném kunai → zabuza (trúng)". */
export function describeAction(a) {
  if (!a) return '';
  const res = { hit: 'trúng', miss: 'trượt', blocked: 'bị đỡ', clash: 'va nhau' }[actionResult(a)];
  const what = { projectile: `ném ${a.prop ?? 'vật bay'}`, jutsu: `thi triển ${a.prop ?? 'chiêu'}`, clash: `đối chiêu với ${a.against}`, melee: 'ra đòn', dodge: 'né đòn' }[a.kind] ?? a.kind;
  return `${a.by} ${what}${a.target ? ` → ${a.target}` : ''} (${res})`;
}


/** ref → aliases the storyboard says must be on screen in that beat (`shows`). */
export function storyboardShows(storyboard) {
  const out = {};
  for (const b of storyboard?.beats ?? []) if (b?.ref && Array.isArray(b.shows) && b.shows.length) out[b.ref] = b.shows.filter(isAlias);
  return out;
}

/** Scaffold a Stage 3.5 Silent Storyboard JSON for one scene from story-beats.json. With the casting lock, each beat
 *  lists the props/effects its narration names (`shows`, C15): the director keeps or trims them, the guard checks them. */
export function scaffoldStoryboard({ storyBeats, sceneId, castingLock = null, seriesBible = {} }) {
  const scene = storyBeats?.scenes?.find(s => s.id === sceneId);
  if (!scene) fail(`Không có cảnh "${sceneId}" trong story-beats.json`);
  return {
    version: 1,
    scene: sceneId,
    title: scene.title ?? '',
    visualConcept: STORYBOARD_CONCEPT_PLACEHOLDER,
    hook: STORYBOARD_HOOK_PLACEHOLDER,
    beats: scene.beats.map(b => {
      const hint = suggestActionKind(b.quote);
      const shows = propsNamedIn(b.quote, castingLock, seriesBible);
      return {
        ref: b.id,
        _quote: String(b.quote ?? '').slice(0, 90),
        visualPattern: 'cause-effect',
        silentRead: STORYBOARD_SILENT_PLACEHOLDER,
        keyVisuals: [],
        ...(shows.length ? { shows } : {}),
        // an action beat: fill "action" {kind, by, target, result} (C14) or delete this hint
        ...(hint ? { _actionHint: hint } : {}),
      };
    }),
  };
}

const isFilledText = (v, minLen = 8) => typeof v === 'string' && v.trim().length >= minLen && !/<[^>]*>/.test(v);

/** Validate a Stage 3.5 storyboard against a scene from story-beats.json (Rule B8). */
export function validateStoryboard(storyboard, sceneStory, { cast = null, props = null } = {}) {
  const errors = [], warnings = [];
  if (!storyboard || typeof storyboard !== 'object' || Array.isArray(storyboard)) {
    return { ok: false, errors: ['[B8] storyboard phải là object JSON hợp lệ'], warnings };
  }
  if (storyboard.version !== 1) errors.push('[B8] storyboard.version phải là 1');
  if (storyboard.scene !== sceneStory?.id) errors.push(`[B8] storyboard.scene "${storyboard.scene ?? ''}" không khớp cảnh "${sceneStory?.id ?? ''}"`);
  if (!isFilledText(storyboard.visualConcept, 8)) errors.push('[B8] thiếu visualConcept (ý tưởng hình ảnh xuyên suốt cảnh ≥ 8 ký tự, bỏ placeholder <…>)');
  if (!isFilledText(storyboard.hook, 8)) errors.push('[B8] thiếu hook (điểm lật/giữ chân của cảnh ≥ 8 ký tự, bỏ placeholder <…>)');

  const expected = (sceneStory?.beats ?? []).map(b => b.id);
  const actual = Array.isArray(storyboard.beats) ? storyboard.beats : null;
  if (!actual) {
    errors.push('[B8] storyboard.beats phải là mảng');
    return { ok: false, errors, warnings };
  }
  const seen = new Set();
  const actualRefs = [];
  for (const [i, entry] of actual.entries()) {
    const ref = entry?.ref;
    const label = `storyboard beat ${ref ?? `#${i}`}`;
    if (typeof ref !== 'string' || !ref) {
      errors.push(`${label}: [B8] thiếu ref beat`);
      continue;
    }
    if (seen.has(ref)) errors.push(`${label}: [B8] khai báo trùng beat "${ref}"`);
    seen.add(ref);
    actualRefs.push(ref);
    if (!STORYBOARD_PATTERNS.includes(entry.visualPattern)) {
      errors.push(`${label}: [B8] visualPattern "${entry.visualPattern ?? ''}" không hợp lệ (chọn: ${STORYBOARD_PATTERNS.join(', ')})`);
    }
    if (!isFilledText(entry.silentRead, MIN_SILENT_READ_CHARS)) {
      errors.push(`${label}: [B8] silentRead phải mô tả rõ khán giả thấy gì khi tắt tiếng (≥ ${MIN_SILENT_READ_CHARS} ký tự, không để placeholder <…>)`);
    }
    errors.push(...validateAction(entry.action, { label, cast }));
    if (entry.shows !== undefined) {
      if (!Array.isArray(entry.shows) || !entry.shows.every(isAlias)) errors.push(`${label}: [C15] shows phải là mảng alias đạo cụ/hiệu ứng (bỏ placeholder <…>)`);
      else if (props) for (const a of entry.shows) if (!props.includes(a)) warnings.push(`${label}: [C15] shows "${a}" không có trong props của casting-lock`);
    }
  }
  for (const id of expected) {
    if (!seen.has(id)) errors.push(`[B8] storyboard thiếu beat "${id}"`);
  }
  const extra = actualRefs.filter(id => !expected.includes(id));
  if (extra.length) errors.push(`[B8] storyboard có beat lạ không thuộc cảnh: ${extra.join(', ')}`);
  const expectedPresent = expected.filter(id => seen.has(id));
  const actualExpected = actualRefs.filter(id => expected.includes(id));
  if (expectedPresent.length === actualExpected.length && expectedPresent.some((id, idx) => actualExpected[idx] !== id)) {
    errors.push('[B8] thứ tự beat trong storyboard phải khớp thứ tự trong story-beats.json');
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** The recipe call that stages an action as planned (shown in the brief). */
export function recipeHint(a) {
  const res = actionResult(a);
  if (a.kind === 'projectile' || a.kind === 'dodge') {
    const [thrower, target] = a.kind === 'dodge' ? [a.target, a.by] : [a.by, a.target];
    return `with {"thrower":"${thrower}","target":"${target}","prop":"${a.prop ?? '<alias vật bay>'}","result":"${a.kind === 'dodge' ? 'dodge' : res}"}`;
  }
  if (a.kind === 'jutsu') return `with {"caster":"${a.by}"${a.target ? `,"target":"${a.target}"` : ''},"prop":"${a.prop ?? '<alias hiệu ứng>'}"${a.target ? `,"result":"${res}"` : ''}}`;
  if (a.kind === 'clash') return `with {"attacker":"${a.by}","defender":"${a.against}","prop":"${a.prop ?? '<alias chiêu 1>'}","propB":"${a.propB ?? '<alias chiêu 2>'}"}`;
  return `with {"attacker":"${a.by}","target":"${a.target}"}`;
}

/** Compact storyboard for a repair prompt: ref → pattern, silent read and planned action. */
export function compactStoryboard(storyboard) {
  if (!storyboard || typeof storyboard !== 'object') return null;
  return Object.fromEntries((storyboard.beats ?? []).filter(b => b?.ref).map(b => [b.ref, [b.visualPattern, b.silentRead, b.action ? `HÀNH ĐỘNG: ${describeAction(b.action)}` : null, Array.isArray(b.shows) && b.shows.length ? `PHẢI THẤY: ${b.shows.join(', ')}` : null].filter(Boolean).join(' · ')]));
}

const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** Render the Stage 3.5 storyboard section injected into S0X.brief.md. */
export function renderStoryboardBriefSection(storyboard) {
  if (!storyboard || typeof storyboard !== 'object') return [];
  const lines = [
    '',
    '## 1b. Phác thảo Silent Storyboard (Chặng 3.5)',
    '',
    `- **Ý tưởng hình ảnh (B3):** ${storyboard.visualConcept ?? '—'}`,
    `- **Hook (B4):** ${storyboard.hook ?? '—'}`,
    '',
    '| ref | Dạng ý | Khán giả thấy gì khi tắt tiếng | Key visuals | Đạo cụ phải thấy (C15) | Hành động (C14) |',
    '|---|---|---|---|---|---|',
  ];
  for (const b of storyboard.beats ?? []) {
    const kv = Array.isArray(b.keyVisuals) && b.keyVisuals.length ? b.keyVisuals.join(', ') : '—';
    const shows = Array.isArray(b.shows) && b.shows.length ? b.shows.join(', ') : '—';
    lines.push(`| ${cell(b.ref)} | ${cell(b.visualPattern)} | ${cell(b.silentRead)} | ${cell(kv)} | ${cell(shows)} | ${cell(b.action ? describeAction(b.action) : '—')} |`);
  }
  const actions = Object.entries(storyboardActions(storyboard));
  if (actions.length) {
    lines.push('', '**Kế hoạch hành động (C14):** mỗi beat có hành động phải diễn đúng người ra đòn, mục tiêu và kết quả ở trên. Recipe gợi ý:');
    for (const [ref, a] of actions) lines.push(`- ${ref}: recipe "${ACTION_RECIPE[a.kind]}" — ${recipeHint(a)}`);
  }
  return lines;
}
