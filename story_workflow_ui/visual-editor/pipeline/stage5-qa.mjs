// Stage 5 — Polish & Tier-2 Visual QA.
//   node visual-editor/pipeline/stage5-qa.mjs --series=<s> --episode=<e> [--project=<id>] [--scene=a,b] [--frames=6] [--every-cut] [--no-shim]
//   node visual-editor/pipeline/stage5-qa.mjs --series=<s> --episode=<e> --validate-review[=S01]
//   --every-cut: one frame from the middle of EVERY cut → boards/<scene>-cuts.jpg, labelled by cut.
// Reads the scene list from Studio 3022, captures 1–6 representative frames per scene through the server's own
// ProjectComposition (/api/preview-evidence/:projectId, bound to the scene's current document.revision), stitches a
// high-resolution contact sheet boards/<scene>-tier2.jpg, emits scenes/<key>.review-packet.json and writes 05-qa-report.md.
// It approves nothing: the report lists facts (duration, beats, cuts, longest cut, warnings) for a human or independent reviewer.
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StudioClient, episodePaths, fail, loadEpisodeConfig, nowIso, readJson, rel, runCli, writeBytes, writeJson, writeText } from './common.mjs';
import { contactSheet } from './board.mjs';
import { appendMetric } from './metrics.mjs';
import { valueAt } from '../model.mjs';
import { declaredMotion, motionFindings, pixelFindings } from './pixel-checks.mjs';
import { expandRecipes } from './shot-recipes.mjs';
import { describeAction } from './storyboard.mjs';
import { rules as ontologyRules } from '../ontology/index.mjs';
import sharp from 'sharp';

/** Rules the vision reviewer must judge from frames (ontology: measurability=frames or checked by the reviewer). */
export const reviewRubric = () => ontologyRules().filter(r => r.measurability === 'frames' || (r.checks ?? []).includes('reviewer')).map(r => ({ code: r.code, title: r.title, severity: r.severity }));

export const STUDIO_ROOT = resolve(import.meta.dirname, '../..');
export const SHIM_SOURCE = "export * from '../visual-editor/legacy-scenes.ts';\n";
export const FX_PEEK_KINDS = Object.freeze(['slashWave', 'popText', 'impactFrame', 'mangaPanel', 'lightning', 'signatureFx', 'eyeCut', 'hitstop', 'lottieFx']);
const MOTION_FIELDS = { x: 8, y: 8, scale: 0.02, rotation: 2, opacity: 0.1 };
const keyValue = (keys, frame) => {
  if (!keys?.length) return undefined;
  let prev = keys[0];
  for (const k of keys) { if (k.frame > frame) { if (k.frame === prev.frame || prev.frame > frame) return prev.value; const t = (frame - prev.frame) / (k.frame - prev.frame); return typeof prev.value === 'number' && typeof k.value === 'number' ? prev.value + (k.value - prev.value) * t : prev.value; } prev = k; }
  return prev.value;
};
/** True when some layer (or its camera) has keyframes inside [from,to] that change a transform by a visible amount. */
export function keyedMotion(document, from, to) {
  for (const layer of Object.values(document?.layers ?? {})) {
    for (const keys of [layer.keys ?? {}, layer.camera?.keys ?? {}]) {
      for (const [field, min] of Object.entries(MOTION_FIELDS)) {
        const list = keys[field];
        if (!list?.length || list.at(-1).frame < from || list[0].frame > to) continue;
        const a = keyValue(list, from), b = keyValue(list, to);
        if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) >= min) return true;
        if (list.some(k => k.frame > from && k.frame < to && typeof k.value === 'number' && typeof a === 'number' && Math.abs(k.value - a) >= min)) return true;
      }
    }
  }
  return false;
}
// Every-cut evidence: up to 64 frames per capture request, QA frames at half size (960×540; --full-res for 1080p).
export const MAX_CAPTURE_FRAMES = 64, QA_CAPTURE_SCALE = 0.5;
export const MAX_QA_FRAMES = 6, LONG_CUT_FRAMES = 105, MAX_CUT_FRAMES = 195;

/**
 * Studio's composition bundler imports `@legacy-scenes`; when the checkout has no such module a temporary shim is
 * created and ALWAYS removed again (only if this call created it), even when the capture throws.
 */
export async function withLegacyShim(task, { root = STUDIO_ROOT, enabled = true } = {}) {
  if (!enabled) return task();
  const shim = join(root, 'node_modules', '@legacy-scenes.mjs'), existed = existsSync(shim);
  try {
    if (!existed) { mkdirSync(dirname(shim), { recursive: true }); writeFileSync(shim, SHIM_SOURCE); }
    return await task();
  } finally {
    if (!existed && existsSync(shim)) try { unlinkSync(shim); } catch { }
  }
}

/** Frames a speech bubble needs to pop in and settle before it reads (the board must not catch it mid-animation). */
export const SPEECH_SETTLE_FRAMES = 6;
const speechPanels = scene => (scene.panels ?? []).filter(p => p?.style === 'speech' && Number.isFinite(p.from) && Number.isFinite(p.to) && p.to > p.from);
/** Readable window [lo, hi] of one bubble inside its cut. */
const readableWindow = (p, shot) => {
  const from = Math.max(p.from, shot?.from ?? p.from), to = Math.min(p.to, shot?.to ?? p.to);
  const lo = Math.min(to - 1, from + SPEECH_SETTLE_FRAMES);
  return [lo, Math.max(lo, to - 2)];
};
/** The lines fully on screen at `frame` ({who, text}), in panel order. */
export function speechAt(scene, frame) {
  return speechPanels(scene).filter(p => { const [lo] = readableWindow(p); return frame >= lo && frame < p.to; }).map(p => ({ who: p.title ?? null, text: String(p.text ?? '').replace(/\s*\n\s*/g, ' ') }));
}
/**
 * The reviewer must see every line while its bubble is on screen: a cut's middle frame can fall before the bubble
 * pops in, between two turns, or after it is gone. For each speech bubble with no captured frame in its readable
 * window, one frame is added there (a third of the way in, past the pop-in), labelled "<cut>·thoại".
 */
export function dialogueFrames(scene, taken = []) {
  const frames = [...taken], out = [];
  for (const p of speechPanels(scene)) {
    const shot = (scene.shots ?? []).find(s => p.from >= s.from && p.from < s.to) ?? (scene.shots ?? []).find(s => p.from < s.to && p.to > s.from);
    const [lo, hi] = readableWindow(p, shot);
    if (frames.some(f => f >= lo && f <= hi)) continue;
    const frame = Math.min(hi, Math.max(lo, (shot ? Math.max(p.from, shot.from) : p.from) + Math.min(12, Math.max(SPEECH_SETTLE_FRAMES, Math.floor((p.to - p.from) / 3)))));
    const label = shot?.label ?? `f${p.from}`;
    out.push({ frame, label: `${label}·thoại`, fxOf: label, speech: [{ who: p.title ?? null, text: String(p.text ?? '').replace(/\s*\n\s*/g, ' ') }] });
    frames.push(frame);
  }
  return out;
}

/** Up to `max` distinct frames: the middle of the cuts, evenly thinned when there are more cuts than frames. */
export function pickFrames(scene, max = MAX_QA_FRAMES) {
  const duration = scene.duration, limit = Math.max(1, Math.min(max, MAX_QA_FRAMES));
  const clamp = f => Math.max(0, Math.min(duration - 1, Math.floor(f)));
  let candidates = (scene.shots ?? []).map(s => clamp((s.from + s.to - 1) / 2));
  if (!candidates.length) candidates = Array.from({ length: limit }, (_, i) => clamp(((i + 0.5) / limit) * duration));
  let picked = candidates.length <= limit ? candidates : Array.from({ length: limit }, (_, i) => candidates[Math.round(i * (candidates.length - 1) / (limit - 1 || 1))]);
  picked = [...new Set(picked)].sort((a, b) => a - b);
  return picked.length ? picked : [clamp(duration / 2)];
}

export function sceneStats(scene, fps = 30) {
  const shots = scene.shots ?? [], lengths = shots.map(s => ({ frames: s.to - s.from, label: s.label ?? `${s.from}` }));
  const longest = lengths.reduce((m, s) => s.frames > m.frames ? s : m, { frames: 0, label: '—' });
  const warnings = [];
  for (const s of lengths) {
    if (s.frames > MAX_CUT_FRAMES) warnings.push(`cut ${s.label} dài ${(s.frames / fps).toFixed(1)}s (> ${MAX_CUT_FRAMES / fps}s)`);
    else if (s.frames > LONG_CUT_FRAMES) warnings.push(`cut ${s.label} dài ${(s.frames / fps).toFixed(1)}s — xem lại chuyển động trên board`);
  }
  if (scene.planState?.status === 'detached') warnings.push('cảnh đã bị chỉnh tay trên Studio (detached): compiler sẽ không ghi đè nếu thiếu --force-resync');
  const beats = scene.document?.beats?.items ?? [];
  const pending = beats.filter(b => b.review?.status === 'pending').length;
  warnings.push(...cameraFindings(scene));
  return { durationFrames: scene.duration, seconds: +(scene.duration / fps).toFixed(1), beats: beats.length, cuts: shots.length, longest, warnings, pendingReviews: pending, planStatus: scene.planState?.status ?? '—' };
}

/**
 * Camera facts read from the compiled document (no rendering): zoom that jumps at a cut inside one location (the
 * "zoom loop" look) and layers that slide against the background while the camera moves (parallax drift).
 */
export function cameraFindings(scene, { jump = 0.025 } = {}) {
  const layers = scene.document?.layers ?? {}, shots = scene.shots ?? [], findings = [];
  for (const [id, bg] of Object.entries(layers)) {
    if (!bg.camera?.enabled || !bg.asset) continue;
    const cam = f => valueAt({ base: bg.camera.base, keys: bg.camera.keys }, f);
    const { from, to } = bg.asset;
    for (let i = 1; i < shots.length; i++) {
      const b = shots[i].from;
      if (b <= from || b >= to) continue;
      // A cut may reframe (wide → close); the loop look is the same zoom move restarting from where the last one began.
      const p0 = cam(Math.max(from, shots[i - 1].from)).scale, p1 = cam(b - 1).scale, n0 = cam(b).scale, n1 = cam(Math.min(to - 1, shots[i].to - 1)).scale;
      const dirPrev = Math.sign(Math.round((p1 - p0) * 200)), dirNext = Math.sign(Math.round((n1 - n0) * 200));
      if (dirPrev && dirPrev === dirNext && Math.abs(n0 - p0) < 0.02 && Math.abs(n0 - p1) > jump) findings.push(`zoom lặp: cut ${shots[i].label ?? b} lại ${dirNext > 0 ? 'đẩy vào' : 'kéo ra'} từ ${n0.toFixed(2)} giống cut trước (${p0.toFixed(2)}→${p1.toFixed(2)}) — cùng bối cảnh`);
    }
    const kids = Object.entries(layers).filter(([, l]) => l.parentId === id && l.asset);
    const drifting = kids.filter(([, l]) => {
      const d = l.depth ?? 1, bd = bg.depth ?? 1;
      if (Math.abs(d - bd) < 1e-6) return false;
      const a = cam(l.asset.from), z = cam(Math.max(l.asset.from, l.asset.to - 1));
      return Math.abs(z.scale - a.scale) > 0.005 || Math.abs(z.x - a.x) > 2 || Math.abs(z.y - a.y) > 2;
    });
    if (drifting.length) findings.push(`${drifting.length} layer trượt so với nền khi camera chạy (độ sâu khác nền) — bật "flatCamera": true hoặc để camera "off" ở các cut đó`);
  }
  return findings;
}

export const REVIEW_CHECKLIST = Object.freeze([
  'Biểu cảm/pose khớp câu thoại & cảm xúc ở thanh phụ đề',
  'Không lỗi hình (không đè mặt, không che bong bóng thoại, chân đúng mặt đất, không lỗi 2 tay/lệch layer)',
  'Nhịp góc máy đa dạng (không lặp nhịp đều đều, hiệu ứng/eyeCut dùng đúng cao trào)',
  'Đúng người nói & đúng nguyên văn 100%',
]);

export const REVIEW_SEVERITIES = Object.freeze(['blocker', 'major', 'minor']);

/** Resolve short scene key (e.g. "S01") from a Studio scene id (e.g. "EP07-S01"). */
export function resolveSceneKey(sceneId, storyBeats) {
  const scenes = storyBeats?.scenes ?? [];
  const exact = scenes.find(s => s.id === sceneId);
  if (exact) return exact.id;
  const suffix = scenes.find(s => sceneId.endsWith('-' + s.id));
  if (suffix) return suffix.id;
  return sceneId;
}

/** Build a structured review packet for an independent Vision Reviewer agent (Rule A4). */
export function buildReviewPacket({ series, episode, projectId, scene, sceneKey, row, direction, storyBeats, storyboardFile, storyboard = null, episodeDir, fps = 30 }) {
  const key = sceneKey ?? resolveSceneKey(scene.id, storyBeats);
  const storyScene = (storyBeats?.scenes ?? []).find(s => s.id === key);
  const quotesByBeat = new Map((storyScene?.beats ?? []).map(b => [b.id, b.quote]));
  const flatDirCuts = new Map();
  for (const b of direction?.beats ?? []) {
    if (Array.isArray(b.cuts) && b.cuts.length) {
      b.cuts.forEach((c, ci) => flatDirCuts.set(`${b.ref}.${ci + 1}`, { beatRef: b.ref, _intent: c._intent ?? null, shot: c.shot ?? null, camera: c.camera ?? null }));
      if (b.cuts.length === 1) flatDirCuts.set(b.ref, { beatRef: b.ref, _intent: b.cuts[0]._intent ?? null, shot: b.cuts[0].shot ?? null, camera: b.cuts[0].camera ?? null });
    } else {
      flatDirCuts.set(b.ref, { beatRef: b.ref, _intent: b._intent ?? null, shot: b.shot ?? null, camera: b.camera ?? null });
    }
  }
  const boardOf = new Map((storyboard?.beats ?? []).filter(b => b?.ref).map(b => [b.ref, b]));
  const cuts = (scene.shots ?? []).map((sh, idx) => {
    const label = sh.label ?? `cut-${idx + 1}`;
    const beatRef = label.split('.')[0];
    const dir = flatDirCuts.get(label) ?? flatDirCuts.get(beatRef) ?? {};
    const sb = boardOf.get(dir.beatRef ?? beatRef);
    const lines = speechPanels(scene).filter(p => p.from < sh.to && p.to > sh.from).map(p => ({ who: p.title ?? null, text: String(p.text ?? '').replace(/\s*\n\s*/g, ' '), from: p.from, to: p.to }));
    return {
      ...(lines.length ? { lines } : {}),
      ...(sb ? { silentRead: sb.silentRead ?? null, ...(sb.action ? { action: describeAction(sb.action) } : {}) } : {}),
      cutId: label,
      beatRef: dir.beatRef ?? beatRef,
      from: sh.from,
      to: sh.to,
      midFrame: Math.floor((sh.from + sh.to - 1) / 2),
      durationSec: +((sh.to - sh.from) / fps).toFixed(2),
      quote: quotesByBeat.get(dir.beatRef ?? beatRef) ?? null,
      _intent: dir._intent ?? null,
      shot: dir.shot ?? null,
      camera: dir.camera ?? null,
    };
  });
  return {
    version: 1,
    generatedAt: nowIso(),
    series,
    episode,
    projectId,
    sceneId: scene.id,
    sceneKey: key,
    title: scene.title ?? '',
    documentRevision: row.documentRevision,
    fingerprint: row.fingerprint ?? null,
    boards: {
      tier2: row.board ?? null,
      cuts: row.cutsBoard ?? null,
      cutImages: row.cutImages ?? [],
    },
    pixelFindings: row.pixelFindings ?? [],
    rubric: reviewRubric(),
    storyboard: storyboardFile && episodeDir ? rel(episodeDir, storyboardFile) : storyboardFile ?? null,
    stats: row.stats,
    warnings: row.stats?.warnings ?? [],
    checklist: [...REVIEW_CHECKLIST],
    cuts,
  };
}

const SELF_REVIEWER_NAMES = new Set(['director', 'self', 'author', 'đạo diễn', 'dao dien']);

/** Validate an independent reviewer's `scenes/<key>.review.json` report (Rule A4). */
export function validateReviewReport(review, { packet, currentRevision } = {}) {
  const errors = [];
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    return { ok: false, errors: ['review report phải là object JSON hợp lệ'], summary: { verdict: null, blockers: 0, majors: 0, minors: 0, totalDefects: 0 } };
  }
  if (review.version !== 1) errors.push('review.version phải là 1');
  if (typeof review.scene !== 'string' || !review.scene.trim()) errors.push('thiếu review.scene');
  else if (packet && review.scene !== packet.sceneKey && review.scene !== packet.sceneId) {
    errors.push(`review.scene "${review.scene}" không khớp packet "${packet.sceneKey}" (${packet.sceneId})`);
  }

  if (!Number.isInteger(review.documentRevision) || review.documentRevision < 0) {
    errors.push('review.documentRevision phải là số nguyên >= 0');
  } else {
    const expectedRev = currentRevision ?? packet?.documentRevision;
    if (typeof expectedRev === 'number' && review.documentRevision !== expectedRev) {
      errors.push(`review.documentRevision (${review.documentRevision}) đã cũ so với hiện tại (${expectedRev})`);
    }
  }

  const reviewerName = typeof review.reviewer === 'string'
    ? review.reviewer.trim()
    : (typeof review.reviewer?.role === 'string' ? review.reviewer.role.trim() : typeof review.reviewer?.id === 'string' ? review.reviewer.id.trim() : '');
  if (!reviewerName) errors.push('thiếu review.reviewer');
  else if (SELF_REVIEWER_NAMES.has(reviewerName.toLowerCase())) {
    errors.push(`[A4] Reviewer "${reviewerName}" không độc lập với agent đạo diễn`);
  }

  if (!['pass', 'revise'].includes(review.verdict)) {
    errors.push(`review.verdict "${review.verdict ?? ''}" phải là "pass" hoặc "revise"`);
  }
  const pixelBlockers = (packet?.pixelFindings ?? []).filter(f => f.severity === 'blocker');
  if (review.verdict === 'pass' && pixelBlockers.length) {
    errors.push(`[A5] pixel-check có ${pixelBlockers.length} lỗi blocker (${pixelBlockers.map(f => `${f.cutId}: ${f.check}`).join(', ')}) nhưng verdict=pass — xem lại khung hoặc giải thích trong defects`);
  }

  if (!Array.isArray(review.checklist) || review.checklist.length !== REVIEW_CHECKLIST.length) {
    errors.push(`review.checklist phải có đủ ${REVIEW_CHECKLIST.length} mục`);
  } else {
    review.checklist.forEach((item, i) => {
      const ok = typeof item === 'boolean' || (item && typeof item === 'object' && typeof item.pass === 'boolean');
      if (!ok) errors.push(`review.checklist[${i}] phải là boolean hoặc {pass: boolean}`);
    });
  }

  let blockers = 0, majors = 0, minors = 0;
  const cutIds = new Set((packet?.cuts ?? []).map(c => c?.cutId).filter(Boolean));
  if (!Array.isArray(review.defects)) {
    errors.push('review.defects phải là mảng');
  } else {
    review.defects.forEach((d, i) => {
      const label = `defects[${i}]`;
      if (!d || typeof d !== 'object') { errors.push(`${label} phải là object`); return; }
      if (typeof d.cutId !== 'string' || !d.cutId.trim()) errors.push(`${label}: thiếu cutId`);
      else if (cutIds.size && !cutIds.has(d.cutId.split('·')[0].trim())) errors.push(`${label}: cutId "${d.cutId}" không có trong packet (có: ${[...cutIds].slice(0, 12).join(', ')}) — mỗi lỗi phải gắn đúng một cut`);
      if (typeof d.ruleId !== 'string' || !d.ruleId.trim()) errors.push(`${label}: thiếu ruleId`);
      if (!REVIEW_SEVERITIES.includes(d.severity)) errors.push(`${label}: severity "${d.severity ?? ''}" phải thuộc ${REVIEW_SEVERITIES.join('|')}`);
      else if (d.severity === 'blocker') blockers++;
      else if (d.severity === 'major') majors++;
      else minors++;
      if (typeof d.observed !== 'string' || d.observed.trim().length < 6) errors.push(`${label}: observed quá ngắn (≥ 6 ký tự)`);
      if (typeof d.fixHint !== 'string' || d.fixHint.trim().length < 6) errors.push(`${label}: fixHint quá ngắn (≥ 6 ký tự)`);
    });
  }

  if (review.verdict === 'pass') {
    if (blockers > 0) errors.push(`verdict="pass" nhưng còn ${blockers} lỗi blocker`);
    if (Array.isArray(review.checklist) && review.checklist.some(item => (typeof item === 'boolean' ? !item : item?.pass === false))) {
      errors.push('verdict="pass" nhưng checklist vẫn còn mục chưa đạt (false)');
    }
  }
  if (review.verdict === 'revise' && Array.isArray(review.defects) && review.defects.length === 0) {
    errors.push('verdict="revise" nhưng defects rỗng — ghi rõ lỗi để đạo diễn sửa');
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: { verdict: review.verdict ?? null, blockers, majors, minors, totalDefects: Array.isArray(review.defects) ? review.defects.length : 0 },
  };
}

export function renderQaReport({ series, episode, projectId, rows, generatedAt }) {
  const lines = [`# Chặng 5 — Báo cáo QA Tier-2 · ${series} / ${episode}`, '',
  `Project Studio: \`${projectId}\` · tạo lúc ${generatedAt}`, '',
    'Báo cáo chỉ nêu số liệu và liên kết board; **không phải duyệt**. Xem từng board `*-tier2.jpg` rồi ghi lỗi nhìn thấy theo cảnh/khung.', '',
    '| Cảnh | Thời lượng | Beat | Cut | Cut dài nhất | Cảnh báo | Board |', '|---|---:|---:|---:|---|---:|---|'];
  for (const r of rows) lines.push(`| ${r.id} | ${r.stats.seconds}s | ${r.stats.beats} | ${r.stats.cuts} | ${r.stats.longest.label} · ${(r.stats.longest.frames / 30).toFixed(1)}s | ${r.stats.warnings.length + (r.error ? 1 : 0)} | ${r.board ? `[${r.board}](${r.board})` : '—'} |`);
  lines.push('', '## Bảng kiểm mắt (Reviewer Độc lập)', '',
    'Người duyệt **không phải agent đã đạo diễn cảnh** xem board Tier-2 từng cảnh rồi tự tick. Báo cáo này không tick hộ.', '');
  for (const r of rows) {
    lines.push(`### ${r.id}${r.title ? ` — ${r.title}` : ''}${r.board ? ` · [board](${r.board})` : ''}`, '', ...REVIEW_CHECKLIST.map(item => `- [ ] ${item}`), '', 'Ghi chú lỗi (khung / cut):', '');
  }
  for (const r of rows) {
    lines.push('', `## ${r.id}${r.title ? ` — ${r.title}` : ''}`, '',
      `- document.revision **${r.documentRevision}** · plan: ${r.stats.planStatus} · ${r.frames?.length ? `khung chụp: ${r.frames.join(', ')}` : 'chưa chụp'}${r.fingerprint ? ` · fingerprint \`${String(r.fingerprint).slice(0, 12)}…\`` : ''}`);
    if (r.board) lines.push('', `![${r.id} tier-2](${r.board})`);
    if (r.cutsBoard) lines.push('', `Mọi cut: [${r.cutsBoard}](${r.cutsBoard})`);
    if (r.reviewPacket) lines.push('', `Review packet: [${r.reviewPacket}](${r.reviewPacket})`);
    for (const w of r.stats.warnings) lines.push(`- ⚠ ${w}`);
    if (r.error) lines.push(`- ✗ không chụp được: ${r.error}`);
  }
  lines.push('');
  return lines.join('\n');
}

async function captureWithRetry(client, projectId, body, { attempts = 6, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await client.previewEvidence(projectId, body); }
    catch (error) {
      const busy = error.details?.status === 429 || /busy/i.test(error.message);
      if (!busy || attempt >= attempts) throw error;
      await sleep(1500 * attempt);
    }
  }
}

import { sceneInputs, selectScene } from './scene-scope.mjs';

export async function main({ flags }, { client, log = console.log, sleep } = {}) {
  const base = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  const storyBeats = readJson(base.storyBeats, null);
  const requested = typeof flags['validate-review'] === 'string' ? flags['validate-review'] : flags.scene;
  const selected = storyBeats ? selectScene(base, storyBeats, requested ? resolveSceneKey(requested, storyBeats) : undefined).id : requested;
  const paths = sceneInputs(base, selected);
  if (flags['validate-review']) {
    const files = [selected + '.review.json'];
    const results = [];
    for (const f of files) {
      const key = f.replace(/\.review\.json$/, '');
      const review = readJson(join(paths.scenesDir, f));
      const packet = readJson(join(paths.scenesDir, `${key}.review-packet.json`), null);
      const res = validateReviewReport(review, { packet });
      if (res.ok) {
        appendMetric(paths, {
          event: 'stage5_review',
          series: flags.series,
          episode: flags.episode,
          scene: key,
          documentRevision: review.documentRevision,
          verdict: review.verdict,
          blockers: res.summary.blockers,
          majors: res.summary.majors,
          minors: res.summary.minors,
          defectRules: [...new Set((review.defects ?? []).map(d => d.ruleId).filter(Boolean))],
        });
      }
      results.push({ scene: key, file: f, ...res });
      log(`${res.ok ? '✓' : '✗'} review ${key}: verdict=${res.summary.verdict ?? '—'} (blockers=${res.summary.blockers}, majors=${res.summary.majors}, minors=${res.summary.minors})`);
      for (const e of res.errors) log(`  ✗ ${e}`);
    }
    if (results.some(r => !r.ok)) process.exitCode = 1;
    return results;
  }
  const config = loadEpisodeConfig(paths), projectId = flags.project ?? config.projectId;
  if (!projectId) fail('Thiếu --project=<id> (hoặc projectId trong pipeline.json)');
  client ??= new StudioClient({ base: flags.studio });
  const project = await client.project(projectId);
  const matches = (project.scenes ?? []).filter(s => s.id === selected || s.id.endsWith('-' + selected));
  if (matches.length !== 1) fail(`Cần đúng một cảnh ${selected} trong project ${projectId}, tìm thấy ${matches.length}.`);
  const scenes = matches;
  const fps = project.fps ?? config.fps ?? 30, rows = [];
  await withLegacyShim(async () => {
    for (const scene of scenes) {
      const row = { id: scene.id, title: scene.title, documentRevision: scene.document?.revision ?? 0, stats: sceneStats(scene, fps) };
      const sceneKey = resolveSceneKey(scene.id, storyBeats);
      if (scene.planState?.status === 'detached') {
        appendMetric(paths, {
          event: 'scene_detached',
          series: flags.series,
          episode: flags.episode,
          scene: sceneKey,
          sceneId: scene.id,
          documentRevision: row.documentRevision,
          source: 'stage5-qa',
          detachedFields: [],
        });
      }
      try {
        row.frames = flags.frames && String(flags.frames).includes(',') ? String(flags.frames).split(',').map(Number) : pickFrames(scene, Number(flags.frames) || MAX_QA_FRAMES);
        const shots = [];
        // With --every-cut the cut mid-frames already cover the scene: the tier-2 board reuses them instead of a second capture.
        if (!flags['every-cut']) {
          const capture = await captureWithRetry(client, projectId, { sceneId: scene.id, documentRevision: row.documentRevision, frames: row.frames }, { sleep });
          row.fingerprint = capture.fingerprint;
          capture.evidence.forEach((record,i)=>shots.push({ buffer: capture.images[i], label: `${scene.id} · f${record.frame} · rev ${row.documentRevision}` }));
        }
        if (flags['every-cut']) {
          const transitionEndFor = sh => Math.max(
            sh.from,
            ...(scene.effects ?? [])
              .filter(e => e.kind === 'cutTransition' && e.from >= sh.from && e.from < sh.from + 24)
              .map(e => Math.min(sh.to - 1, e.to ?? e.from + 14)),
          );
          const mids = (scene.shots ?? []).map(sh => {
            const safeFrom = transitionEndFor(sh);
            return { frame: Math.max(safeFrom, Math.floor((sh.from + sh.to - 1) / 2)), label: sh.label };
          });
          // A cut's middle frame misses timed effects (slash, RẦM!, manga inset, flash…): add one frame where each starts (past any cutTransition shutter/wipe).
          const peek = new Set(FX_PEEK_KINDS), taken = new Set(mids.map(m => m.frame));
          for (const sh of scene.shots ?? []) {
            const safeFrom = transitionEndFor(sh);
            const fx = (scene.effects ?? []).filter(e => peek.has(e.kind) && e.from >= sh.from && e.from < sh.to).sort((a, b) => (a.kind === 'impactFrame') - (b.kind === 'impactFrame') || a.from - b.from)[0]; // a 2-frame flash is gone by the time we look
            if (!fx) continue;
            const rawFrame = Math.min(sh.to - 1, fx.from + Math.min(8, Math.max(2, Math.floor(((fx.to ?? fx.from + 8) - fx.from) / 3))));
            const frame = fx.to === undefined || fx.to > safeFrom ? Math.min(sh.to - 1, Math.max(safeFrom, rawFrame)) : rawFrame;
            if ([...taken].some(f => Math.abs(f - frame) < 6)) continue;
            taken.add(frame); mids.push({ frame, label: `${sh.label}·${fx.kind}`, fxOf: sh.label });
          }
          // dialogue: every speech bubble is seen while it is readable (the middle of a cut can miss it)
          mids.push(...dialogueFrames(scene, mids.map(m => m.frame)));
          // motion: a cut that declares movement must change between its start and its (already captured) middle frame.
          // One extra frame per moving cut instead of two, and every frame of the scene goes in ONE capture request.
          let moving = [];
          if (flags['motion-check'] !== false && flags['motion-check'] !== 'false') {
            const rawDir = readJson(join(paths.scenesDir, `${sceneKey}.json`), null);
            const dir = rawDir ? expandRecipes(rawDir, { castingLock: readJson(paths.castingLock, null), storyBeats }).direction : null;
            const declaredOf = new Map();
            for (const b of dir?.beats ?? []) (Array.isArray(b.cuts) && b.cuts.length ? b.cuts : [b]).forEach((c, i, arr) => { const d = declaredMotion(c, b); declaredOf.set(`${b.ref}.${i + 1}`, d); if (arr.length === 1) declaredOf.set(b.ref, d); });
            moving = (scene.shots ?? []).map(sh => ({ cutId: sh.label, declared: declaredOf.get(sh.label) ?? declaredOf.get(String(sh.label).split('.')[0]) ?? [], start: sh.from + 2, mid: Math.floor((sh.from + sh.to - 1) / 2) }))
              .filter(m => m.declared.length && m.mid - m.start >= 4);
            // Movement already written as keyframes inside the window needs no picture to prove it: capture only the rest.
            row.motionByKeys = moving.filter(m => keyedMotion(scene.document, m.start, m.mid)).map(m => m.cutId);
            moving = moving.filter(m => !row.motionByKeys.includes(m.cutId));
          }
          const scale = flags['full-res'] ? 1 : QA_CAPTURE_SCALE;
          const format = flags['full-res'] ? 'png' : 'jpeg';
          const captureStart = Date.now();
          const wanted = [...new Set([...mids.map(m => m.frame), ...moving.map(m => m.start)])].sort((a, b) => a - b), bufs = new Map();
          for (let i = 0; i < wanted.length; i += MAX_CAPTURE_FRAMES) {
            const cap = await captureWithRetry(client, projectId, { sceneId: scene.id, documentRevision: row.documentRevision, frames: wanted.slice(i, i + MAX_CAPTURE_FRAMES), scale, format }, { sleep });
            row.fingerprint ??= cap.fingerprint;
            cap.evidence.forEach((record,i)=>bufs.set(record.frame,cap.images[i]));
          }
          row.captureStats = { frames: wanted.length, cutFrames: mids.length, motionFrames: moving.length, motionByKeys: row.motionByKeys?.length ?? 0, ms: Date.now() - captureStart };
          log(`  · chụp ${wanted.length} khung (${mids.length} cut/fx + ${moving.length} motion; ${row.motionByKeys?.length ?? 0} motion đã chứng minh bằng keyframe) trong ${(row.captureStats.ms / 1000).toFixed(0)}s`);
          const cutShots = mids.filter(m => bufs.has(m.frame)).map(m => ({ buffer: bufs.get(m.frame), cutId: m.label ?? '?', fxOf: m.fxOf ?? null, frame: m.frame, speech: speechAt(scene, m.frame), label: `cut ${m.label ?? '?'} · f${m.frame}` }));
          cutShots.sort((a, b) => a.frame - b.frame);
          if (!shots.length) {
            const step = Math.max(1, Math.ceil(cutShots.length / MAX_QA_FRAMES));
            row.frames = [];
            for (let k = 0; k < cutShots.length && shots.length < MAX_QA_FRAMES; k += step) { shots.push({ buffer: cutShots[k].buffer, label: `${scene.id} · ${cutShots[k].label} · rev ${row.documentRevision}` }); row.frames.push(cutShots[k].frame); }
          }
          row.pixelFindings = await pixelFindings(cutShots.filter(c => !c.fxOf).map(c => ({ buffer: c.buffer, cutId: c.cutId })));
          // motion: first/last frame of every cut that declares movement must actually differ
          if (moving.length || row.motionByKeys?.length) {
            const motion = await motionFindings(moving.filter(m => bufs.has(m.start) && bufs.has(m.mid)).map(m => ({ cutId: m.cutId, declared: m.declared, start: bufs.get(m.start), end: bufs.get(m.mid) })));
            row.motionChecked = moving.length + (row.motionByKeys?.length ?? 0);
            row.pixelFindings.push(...motion);
          }
          row.cutImages = [];
          for (const [ci, c] of cutShots.entries()) {
            const cutFile = join(paths.boardsDir, `${scene.id}-cut-${String(ci + 1).padStart(2, '0')}.jpg`);
            writeBytes(cutFile, await sharp(c.buffer).resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer());
            row.cutImages.push({ cutId: c.cutId, file: rel(paths.episodeDir, cutFile), frame: c.frame, ...(c.speech?.length ? { speech: c.speech } : {}) });
          }
          if (row.pixelFindings.length) log(`  ⚠ pixel-check ${scene.id}: ${row.pixelFindings.map(f => `${f.cutId} ${f.check}`).join(', ')}`);
          const cutsFile = join(paths.boardsDir, `${scene.id}-cuts.jpg`);
          writeBytes(cutsFile, await contactSheet(cutShots, { cols: 4, thumbWidth: 640, thumbHeight: 360, quality: 88 }));
          row.cutsBoard = rel(paths.episodeDir, cutsFile);
          log(`✓ ${scene.id}: ${cutShots.length} cut → ${row.cutsBoard}`);
        }
        const file = join(paths.boardsDir, `${scene.id}-tier2.jpg`);
        writeBytes(file, await contactSheet(shots, { cols: shots.length >= 4 ? 3 : Math.min(2, shots.length), thumbWidth: 960, thumbHeight: 540, quality: 92 }));
        row.board = rel(paths.episodeDir, file);
        const direction = readJson(join(paths.scenesDir, `${sceneKey}.json`), null);
        const sbCandidate = join(paths.scenesDir, `${sceneKey}.storyboard.json`);
        const packetFile = join(paths.scenesDir, `${sceneKey}.review-packet.json`);
        const packet = buildReviewPacket({
          series: flags.series, episode: flags.episode, projectId, scene, sceneKey, row, direction, storyBeats,
          storyboardFile: existsSync(sbCandidate) ? sbCandidate : null, storyboard: existsSync(sbCandidate) ? readJson(sbCandidate, null) : null, episodeDir: paths.episodeDir, fps,
        });
        writeJson(packetFile, packet);
        row.reviewPacket = rel(paths.episodeDir, packetFile);
        log(`✓ ${scene.id}: ${shots.length} khung @rev ${row.documentRevision} → ${row.board}`);
      } catch (error) { row.error = error.message; log(`✗ ${scene.id}: ${error.message}`); }
      rows.push(row);
    }
  }, { enabled: !flags['no-shim'] });
  // Review packets use episode-relative paths. Markdown lives two levels deeper.
  const reportLink = file => file && rel(paths.sceneDir, join(paths.episodeDir, file));
  const reportRows = rows.map(row => ({
    ...row, board: reportLink(row.board), cutsBoard: reportLink(row.cutsBoard), reviewPacket: reportLink(row.reviewPacket),
  }));
  writeText(paths.qaReport, renderQaReport({ series: flags.series, episode: flags.episode, projectId, rows: reportRows, generatedAt: new Date().toISOString() }));
  log(`→ ${paths.qaReport}`);
  if (rows.some(r => r.error)) process.exitCode = 1;
  return rows;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
