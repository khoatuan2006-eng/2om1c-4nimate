// Stage 3.5 — Silent Storyboard (Rule B8): visual-first breakdown before writing scene JSON.
import { join } from 'node:path';
import { fail } from './common.mjs';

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

/** Scaffold a Stage 3.5 Silent Storyboard JSON for one scene from story-beats.json. */
export function scaffoldStoryboard({ storyBeats, sceneId }) {
  const scene = storyBeats?.scenes?.find(s => s.id === sceneId);
  if (!scene) fail(`Không có cảnh "${sceneId}" trong story-beats.json`);
  return {
    version: 1,
    scene: sceneId,
    title: scene.title ?? '',
    visualConcept: STORYBOARD_CONCEPT_PLACEHOLDER,
    hook: STORYBOARD_HOOK_PLACEHOLDER,
    beats: scene.beats.map(b => ({
      ref: b.id,
      _quote: String(b.quote ?? '').slice(0, 90),
      visualPattern: 'cause-effect',
      silentRead: STORYBOARD_SILENT_PLACEHOLDER,
      keyVisuals: [],
    })),
  };
}

const isFilledText = (v, minLen = 8) => typeof v === 'string' && v.trim().length >= minLen && !/<[^>]*>/.test(v);

/** Validate a Stage 3.5 storyboard against a scene from story-beats.json (Rule B8). */
export function validateStoryboard(storyboard, sceneStory) {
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
    '| ref | Dạng ý | Khán giả thấy gì khi tắt tiếng | Key visuals |',
    '|---|---|---|---|',
  ];
  for (const b of storyboard.beats ?? []) {
    const kv = Array.isArray(b.keyVisuals) && b.keyVisuals.length ? b.keyVisuals.join(', ') : '—';
    lines.push(`| ${cell(b.ref)} | ${cell(b.visualPattern)} | ${cell(b.silentRead)} | ${cell(kv)} |`);
  }
  return lines;
}
