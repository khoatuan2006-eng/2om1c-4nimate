// Studio 3022 ontology: one typed vocabulary + relations, derived from the modules that already own each list.
// Nothing here is copied by hand: every class is read from its owning module/file, so brief, guards, RAG, evals and
// MCP can all ask one place and a drift test (ontology.test.mjs / --check) catches disagreements.
//   node visual-editor/ontology/index.mjs --check
//   node visual-editor/ontology/index.mjs --export=graph.json
//   node visual-editor/ontology/index.mjs --query=camera:push-in | --class=sfx [--json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as K from '../../../studio/src/scene-compiler/constants.mjs';
import * as FX from '../../../studio/src/composition/fx-presets.mjs';
import { BGM_PRESET_FILES, SFX_PRESET_FILES } from '../../../studio/src/audio-presets.mjs';
import { loadSemanticRegistry, loadTranslations } from '../../../assets/src/semantic-catalog.mjs';
import { STORYBOARD_PATTERNS } from '../pipeline/storyboard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EDITOR = resolve(HERE, '../../../story_workflow_ui/visual-editor');
export const WORKSPACE_ROOT = resolve(EDITOR, '../..');
export const RULES_FILE = join(HERE, 'rules.json');
export const HANDBOOK_FILE = join(WORKSPACE_ROOT, 'creative-memory/STYLE-HANDBOOK.md');
const MEMORY = join(EDITOR, 'memory');

/** Motions that loop in place (rule D4) and shot sizes (keys of DEFAULT_STAGE.shots). */
export const LOOPING_MOTIONS = Object.freeze(['bob', 'float', 'breathe', 'talk', 'talk-excited']);
/** Acting motions that express a described reaction (rule B5). */
export const ACTING_MOTIONS = Object.freeze(['nod', 'shake', 'tremble', 'sigh', 'recoil', 'step-in', 'walk-in-left', 'walk-in-right', 'jump-shock', 'lean-in', 'slump']);
/** Places that may enforce a rule; rules.json `checks` must use these ids. */
export const CHECK_IDS = Object.freeze(['rule-guards', 'stage4-guard', 'stage5-qa', 'storyboard', 'reviewer', 'asset-request', 'process-gate', 'stage1-verbatim', 'pixel-checks', 'world-state']);
export const MEASURABILITY = Object.freeze(['plan', 'frames', 'process']);
export const SEVERITIES = Object.freeze(['error', 'warning', 'advice']);

const readJsonSafe = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

/** Ontology classes: name → { description, values() }. Values are strings unless noted. */
function classSources(registry) {
  const ambience = Object.keys(BGM_PRESET_FILES).filter(n => n.startsWith('ambience-'));
  const bgm = Object.keys(BGM_PRESET_FILES).filter(n => !n.startsWith('ambience-'));
  return {
    shot: ['Cỡ cảnh (chiều cao nhân vật theo cỡ)', Object.keys(K.DEFAULT_STAGE.shots)],
    camera: ['Chuyển động máy quay', K.CAMERA_PRESETS],
    angle: ['Góc máy', FX.CAMERA_ANGLE_NAMES],
    motion: ['Chuyển động nhân vật', K.MOTION_PRESETS],
    propMotion: ['Chuyển động đạo cụ', K.PROP_MOTION_PRESETS],
    slot: ['Vị trí đứng trên sân khấu', Object.keys(K.DEFAULT_STAGE.slots)],
    depth: ['Độ sâu', Object.keys(K.DEFAULT_STAGE.depth)],
    mood: ['Mood màu/ánh sáng', FX.MOOD_NAMES],
    lighting: ['Ánh sáng', FX.LIGHTING_NAMES],
    particles: ['Hạt', FX.PARTICLE_NAMES],
    foreground: ['Tiền cảnh', FX.FOREGROUND_NAMES],
    impact: ['Va chạm', FX.IMPACT_NAMES],
    impactFrame: ['Khung va chạm', FX.IMPACT_FRAME_NAMES],
    cutTransition: ['Chuyển cảnh', FX.CUT_TRANSITION_NAMES],
    filmBurn: ['Cháy phim', FX.FILM_BURN_NAMES],
    aura: ['Hào quang', FX.AURA_NAMES],
    lines: ['Đường tốc độ', FX.LINE_NAMES],
    flash: ['Chớp sáng', FX.FLASH_NAMES],
    trail: ['Vệt chuyển động', FX.TRAIL_COLOR_NAMES],
    emote: ['Biểu tượng cảm xúc', FX.EMOTE_NAMES],
    speechVariant: ['Kiểu bong bóng', FX.SPEECH_VARIANT_NAMES],
    captionStyle: ['Kiểu phụ đề', FX.CAPTION_STYLE_NAMES],
    panelStyle: ['Kiểu bảng', FX.PANEL_STYLE_NAMES],
    titleCard: ['Kiểu tiêu đề', FX.TITLE_CARD_STYLES],
    slashWave: ['Vệt chém', FX.SLASH_WAVE_STYLES],
    beatPulse: ['Nhịp viền', FX.BEAT_PULSE_STYLES],
    signatureFx: ['Hiệu ứng đặc trưng', FX.SIGNATURE_FX_NAMES],
    eyeCut: ['Cắt mắt', FX.EYE_CUT_STYLES],
    actionMark: ['Dấu hành động', K.ACTION_MARK_NAMES],
    backdrop: ['Nền tốc độ', K.BACKDROP_NAMES],
    sfx: ['Hiệu ứng âm thanh', Object.keys(SFX_PRESET_FILES)],
    bgm: ['Nhạc nền', bgm],
    ambience: ['Âm nền bối cảnh', ambience],
    storyboardPattern: ['Mẫu cấu trúc hình (B8)', STORYBOARD_PATTERNS],
    pose: ['Pose có hướng mặt đã đăng ký', Object.keys(registry.poseFacing ?? {})],
    location: ['Bối cảnh có sân khấu đã đăng ký', Object.keys(registry.locationStages ?? {})],
    character: ['Nhân vật có meta chiều cao', Object.keys(registry.characterMeta ?? {})],
    prop: ['Đạo cụ có meta', Object.keys(registry.propMeta ?? {})],
  };
}

let cached = null;
/** Build (and cache) the ontology. `fresh: true` re-reads every source. */
export function loadOntology({ fresh = false } = {}) {
  if (cached && !fresh) return cached;
  const registry = loadSemanticRegistry();
  const translations = loadTranslations();
  const foley = readJsonSafe(join(MEMORY, 'foley-vi-tags.json'), {});
  const craft = readJsonSafe(join(MEMORY, 'jianbiqiji-craft.json'), []);
  const anti = readJsonSafe(join(MEMORY, 'anti-patterns.json'), []);
  const rulesDoc = readJsonSafe(RULES_FILE, { rules: [], groups: {} });
  const terms = new Map(), edges = [], classes = {};
  const add = (cls, name, props = {}) => {
    const id = `${cls}:${name}`;
    if (!terms.has(id)) terms.set(id, { id, cls, name, ...props });
    else Object.assign(terms.get(id), props);
    return id;
  };
  const link = (from, type, to) => edges.push({ from, type, to });

  for (const [cls, [description, values]] of Object.entries(classSources(registry))) {
    classes[cls] = { description, count: values.length };
    for (const v of values) add(cls, v);
  }
  // labels: VI/EN from translations (poses, faces, other catalog names) and foley tags (audio)
  for (const [zh, t] of translations) {
    const target = terms.get(`pose:${zh}`);
    if (target) Object.assign(target, { labels: { vi: t.vi, en: t.en } });
  }
  for (const cls of ['sfx', 'bgm', 'ambience']) for (const t of [...terms.values()].filter(x => x.cls === cls)) {
    const f = foley[t.name];
    if (!f) continue;
    t.labels = { vi: [f.desc].filter(Boolean), en: [] };
    for (const tag of f.tags ?? []) link(t.id, 'taggedWith', add('tag', tag));
  }
  // relations from the semantic registry
  for (const [pose, facing] of Object.entries(registry.poseFacing ?? {})) link(`pose:${pose}`, 'facing', add('facing', facing));
  for (const [asset, poses] of Object.entries(registry.poseBlacklist ?? {})) {
    const c = add('character', asset);
    for (const p of poses) link(c, 'forbidsPose', add('pose', p));
  }
  for (const [name, stage] of Object.entries(registry.locationStages ?? {})) add('location', name, { stage });
  for (const [name, meta] of Object.entries(registry.characterMeta ?? {})) add('character', name, { meta });
  for (const [name, meta] of Object.entries(registry.propMeta ?? {})) add('prop', name, { meta });
  for (const m of LOOPING_MOTIONS) link(`motion:${m}`, 'kind', add('motionKind', 'looping'));
  for (const m of ACTING_MOTIONS) if (terms.has(`motion:${m}`)) link(`motion:${m}`, 'kind', add('motionKind', 'acting'));
  for (const m of FX.STRONG_MOTIONS ?? []) if (terms.has(`motion:${m}`)) link(`motion:${m}`, 'kind', add('motionKind', 'strong'));
  // rules
  for (const [g, title] of Object.entries(rulesDoc.groups ?? {})) add('ruleGroup', g, { title });
  for (const r of rulesDoc.rules ?? []) {
    const id = add('rule', r.code, { title: r.title, measurability: r.measurability, severity: r.severity, checks: r.checks ?? [] });
    link(id, 'inGroup', `ruleGroup:${r.code[0]}`);
    link(id, 'measurableFrom', add('evidence', r.measurability));
    for (const c of r.checks ?? []) link(id, 'checkedBy', add('check', c));
  }
  // craft cards + anti-patterns
  for (const c of craft) {
    const id = add('craft', c.id, { title: c.title });
    if (c.pattern) link(id, 'usesPattern', add('craftPattern', c.pattern));
  }
  for (const a of anti) {
    const id = add('antiPattern', a.id, { title: a.title });
    if (a.ruleId) link(id, 'violates', `rule:${a.ruleId}`);
  }
  classes.craftPattern = { description: 'Mẫu thủ pháp (craft cards)', count: [...terms.values()].filter(t => t.cls === 'craftPattern').length };
  classes.rule = { description: 'Mã luật sáng tạo A1–F3', count: (rulesDoc.rules ?? []).length };
  cached = { version: 1, classes, terms, edges, rulesDoc, registry };
  return cached;
}

export const terms = (cls, o = loadOntology()) => [...o.terms.values()].filter(t => t.cls === cls).map(t => t.name);
export const term = (id, o = loadOntology()) => o.terms.get(id) ?? null;
export const hasTerm = (cls, name, o = loadOntology()) => o.terms.has(`${cls}:${name}`);
export function relations(id, o = loadOntology()) {
  return { out: o.edges.filter(e => e.from === id), in: o.edges.filter(e => e.to === id) };
}
export function labels(id, lang = 'vi', o = loadOntology()) {
  const t = term(id, o);
  return t?.labels?.[lang] ?? [];
}
export const rule = (code, o = loadOntology()) => (o.rulesDoc.rules ?? []).find(r => r.code === code) ?? null;
export function rules(filter = {}, o = loadOntology()) {
  return (o.rulesDoc.rules ?? []).filter(r => Object.entries(filter).every(([k, v]) => k === 'checks' ? (r.checks ?? []).includes(v) : r[k] === v));
}
/** Severity for a rule code (falls back to `fallback` for unknown codes). */
export const ruleSeverity = (code, fallback = 'warning') => rule(String(code).replace(/-.*$/, ''))?.severity ?? fallback;

function levenshtein(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= n; j++) { const tmp = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; }
  }
  return d[n];
}
/** Closest candidates to a misspelled value (did-you-mean), best first. */
export function didYouMean(name, candidates, { max = 3 } = {}) {
  const q = String(name ?? '').toLowerCase();
  if (!q) return [];
  return [...candidates]
    .map(v => ({ v, d: levenshtein(q, String(v).toLowerCase()) - (String(v).toLowerCase().includes(q) || q.includes(String(v).toLowerCase()) ? 2 : 0) }))
    .filter(x => x.d <= Math.max(3, Math.ceil(q.length / 2)))
    .sort((a, b) => a.d - b.d).slice(0, max).map(x => x.v);
}
/** Closest known names in a class (did-you-mean). */
export const suggest = (cls, name, { max = 3, o = loadOntology() } = {}) => didYouMean(name, terms(cls, o), { max });

/** Node/edge export for graph tools (and the MCP query tool). */
export function exportGraph(o = loadOntology()) {
  return {
    version: o.version,
    classes: o.classes,
    nodes: [...o.terms.values()].map(({ stage, meta, ...rest }) => ({ ...rest, ...(stage ? { stage } : {}), ...(meta ? { meta } : {}) })),
    edges: o.edges,
  };
}

/** Compact menu text for briefs / system prompts, generated from the ontology (never hand-typed). */
export function menuText(o = loadOntology()) {
  const list = cls => terms(cls, o).join(', ');
  return [
    `- camera: ${list('camera')}`,
    `- angle: ${list('angle')} · shot: ${list('shot')}`,
    `- motion: ${list('motion')} (lặp tại chỗ, hạn chế — D4: ${LOOPING_MOTIONS.join(', ')})`,
    `- prop motion: ${list('propMotion')} · emote: ${list('emote')} · actionMark: ${list('actionMark')}`,
    `- mood: ${list('mood')} · lighting: ${list('lighting')} · particles: ${list('particles')} · foreground: ${list('foreground')}`,
    `- cutTransition: ${list('cutTransition')} · impactFrame: ${list('impactFrame')} · filmBurn: ${list('filmBurn')}`,
    `- slashWave: ${list('slashWave')} · signatureFx: ${list('signatureFx')} · eyeCut: ${list('eyeCut')}`,
    `- speech variant: ${list('speechVariant')} · caption: ${list('captionStyle')} · titleCard: ${list('titleCard')}`,
    `- bgm (${terms('bgm', o).length}): ${list('bgm')}`,
    `- ambience (${terms('ambience', o).length}): ${list('ambience')}`,
    `- sfx (${terms('sfx', o).length}): ${list('sfx')}`,
  ].join('\n');
}

/** Rule codes mentioned as `[X9]` / "X9" literals in a source text. */
const codesIn = text => new Set([...String(text).matchAll(/\[([A-GW][0-9]{1,2})(?:-[a-z-]+)?\]/g)].map(m => m[1]));

/** Drift checks across every source the ontology unifies. */
export function checkOntology({ o = loadOntology({ fresh: true }), handbookFile = HANDBOOK_FILE } = {}) {
  const errors = [], warnings = [];
  const codes = new Set((o.rulesDoc.rules ?? []).map(r => r.code));
  for (const r of o.rulesDoc.rules ?? []) {
    if (!/^[A-GW][0-9]{1,2}$/.test(r.code)) errors.push(`rules.json: mã "${r.code}" sai dạng`);
    if (!MEASURABILITY.includes(r.measurability)) errors.push(`rules.json ${r.code}: measurability "${r.measurability}" không hợp lệ`);
    if (!SEVERITIES.includes(r.severity)) errors.push(`rules.json ${r.code}: severity "${r.severity}" không hợp lệ`);
    for (const c of r.checks ?? []) if (!CHECK_IDS.includes(c)) errors.push(`rules.json ${r.code}: check "${c}" không tồn tại (${CHECK_IDS.join(', ')})`);
  }
  if (existsSync(handbookFile)) {
    const hb = new Set([...readFileSync(handbookFile, 'utf8').matchAll(/^\|\s*([A-GW][0-9]{1,2})\s*\|/gm)].map(m => m[1]));
    for (const c of hb) if (!codes.has(c)) errors.push(`STYLE-HANDBOOK có ${c} nhưng ontology/rules.json chưa có`);
    for (const c of codes) if (!hb.has(c)) errors.push(`ontology/rules.json có ${c} nhưng STYLE-HANDBOOK không còn`);
  } else warnings.push(`không tìm thấy ${handbookFile}`);
  const sources = ['production/world-state.mjs', 'pipeline/rule-guards.mjs', 'pipeline/stage4-direct.mjs', 'pipeline/direction-guard.mjs', 'pipeline/direction-plan.mjs', 'pipeline/direction-rules.mjs', 'pipeline/direction-motion.mjs', 'pipeline/stage5-qa.mjs', 'pipeline/storyboard.mjs', 'pipeline/asset-request.mjs'];
  for (const rel of sources) {
    const file = join(EDITOR, rel);
    if (!existsSync(file)) continue;
    for (const c of codesIn(readFileSync(file, 'utf8'))) if (!codes.has(c)) errors.push(`${rel} dùng mã [${c}] chưa có trong rules.json`);
  }
  for (const a of readJsonSafe(join(MEMORY, 'anti-patterns.json'), [])) if (a.ruleId && !codes.has(a.ruleId)) errors.push(`anti-patterns.json "${a.id}" trỏ tới mã ${a.ruleId} chưa có`);
  // rules claimed by rule-guards must actually be emitted there
  const guardSrc = readFileSync(join(EDITOR, 'pipeline/rule-guards.mjs'), 'utf8');
  const emitted = codesIn(guardSrc);
  for (const r of o.rulesDoc.rules ?? []) if ((r.checks ?? []).includes('rule-guards') && !emitted.has(r.code)) errors.push(`rules.json ${r.code} ghi checks rule-guards nhưng rule-guards.mjs không phát mã [${r.code}]`);
  // rules claimed by the world-state checker must be emitted there too
  const worldFile = join(EDITOR, 'production/world-state.mjs');
  const worldEmitted = existsSync(worldFile) ? codesIn(readFileSync(worldFile, 'utf8')) : new Set();
  for (const r of o.rulesDoc.rules ?? []) if ((r.checks ?? []).includes('world-state') && !worldEmitted.has(r.code)) errors.push(`rules.json ${r.code} ghi checks world-state nhưng world-state.mjs không phát mã [${r.code}]`);
  for (const c of emitted) if (!(rule(c, o)?.checks ?? []).includes('rule-guards')) warnings.push(`rule-guards.mjs phát [${c}] nhưng rules.json chưa ghi checks "rule-guards"`);
  // audio name lists owned by two modules must agree; every sound should have searchable tags
  const fxSfx = new Set(FX.SFX_PRESET_NAMES), auSfx = new Set(Object.keys(SFX_PRESET_FILES));
  for (const n of fxSfx) if (!auSfx.has(n)) errors.push(`SFX "${n}" có trong fx-presets nhưng thiếu file trong audio-presets`);
  for (const n of auSfx) if (!fxSfx.has(n)) errors.push(`SFX "${n}" có file trong audio-presets nhưng thiếu trong fx-presets`);
  const fxBgm = new Set(FX.BGM_PRESET_NAMES), auBgm = new Set(Object.keys(BGM_PRESET_FILES));
  for (const n of fxBgm) if (!auBgm.has(n)) errors.push(`BGM/ambience "${n}" có trong fx-presets nhưng thiếu trong audio-presets`);
  for (const n of auBgm) if (!fxBgm.has(n)) errors.push(`BGM/ambience "${n}" có trong audio-presets nhưng thiếu trong fx-presets`);
  const foley = readJsonSafe(join(MEMORY, 'foley-vi-tags.json'), {});
  for (const n of [...auSfx, ...auBgm]) if (!foley[n]) warnings.push(`"${n}" chưa có foley tag (memory/foley-vi-tags.json) — RAG khó tìm`);
  return { ok: errors.length === 0, errors, warnings, stats: { terms: o.terms.size, edges: o.edges.length, rules: codes.size } };
}

export async function main(argv = process.argv.slice(2)) {
  const flags = Object.fromEntries(argv.map(a => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));
  const o = loadOntology({ fresh: true });
  if (flags.export) {
    const out = resolve(String(flags.export));
    writeFileSync(out, JSON.stringify(exportGraph(o), null, 2));
    console.log(`✓ Đã xuất ontology: ${o.terms.size} nút, ${o.edges.length} cạnh → ${out}`);
    return 0;
  }
  if (flags.query) {
    const t = term(String(flags.query), o);
    const out = t ? { term: t, ...relations(t.id, o) } : { term: null, suggestions: suggest(String(flags.query).split(':')[0], String(flags.query).split(':').slice(1).join(':'), { o }) };
    console.log(JSON.stringify(out, null, 2));
    return t ? 0 : 1;
  }
  if (flags.class) {
    const list = terms(String(flags.class), o);
    console.log(flags.json ? JSON.stringify(list) : list.join('\n'));
    return list.length ? 0 : 1;
  }
  const report = checkOntology({ o });
  if (flags.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Ontology: ${report.stats.terms} thuật ngữ · ${report.stats.edges} quan hệ · ${report.stats.rules} mã luật`);
    for (const c of Object.entries(o.classes).sort()) console.log(`  ${c[0].padEnd(18)} ${String(c[1].count).padStart(4)}  ${c[1].description}`);
    for (const e of report.errors) console.log(`✗ ${e}`);
    for (const w of report.warnings) console.log(`! ${w}`);
    console.log(report.ok ? '✓ Không có lệch giữa các nguồn' : `✗ ${report.errors.length} lỗi lệch`);
  }
  return report.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
