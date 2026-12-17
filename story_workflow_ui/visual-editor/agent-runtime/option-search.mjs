// Director Agent V3: search for a better way to shoot a weak cut instead of stopping at the first plan that passes.
// After the director's own review has no defect left, it is not done yet: it picks the cuts that still look weakest,
// writes 2–3 genuinely different ways to shoot each (depth/overlap, shot size/angle, action emphasis), and the tool
// renders every option AND the current cut through the same Studio capture, side by side under shuffled letters.
// The director looks at the real frames, writes what it sees in each, and keeps the best one — the current cut included.
// The log (scenes/<S>.options.json) is the stop rule and the record: a fixed number of cuts per scene, then the human.
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { readJson, writeJson } from '../pipeline/common.mjs';

export const OPTIONS_EXT = '.options.json';
export const MIN_OPTIONS = 2, MAX_OPTIONS = 3, MIN_WHY_CHARS = 20, MIN_IDEA_CHARS = 12, MIN_SEEN_CHARS = 12;
/** Ways to re-shoot a cut; each option must say which one it tries, so the options are really different. */
export const OPTION_AXES = Object.freeze({
  depth: 'chiều sâu: người/đạo cụ ở tiền cảnh che một phần, người ở hậu cảnh nhỏ hơn, chồng lớp có chủ đích',
  framing: 'cỡ cảnh/góc máy: cận hơn hoặc rộng hơn, đổi chủ thể (on), qua vai',
  action: 'nhấn hành động: tư thế/biểu cảm mạnh hơn, chuyển động (move/motion), hiệu ứng đúng nhịp',
  staging: 'dàn dựng: đổi chỗ đứng, hướng nhìn, ai đối diện ai, cho người không liên quan ra khỏi khung',
});

/** How many cuts a scene explores: about one in five, at least 2, at most 4 (a 19-cut scene → 4), never more than it has. */
export const optionBudget = cutCount => Math.min(cutCount || 0, 4, Math.max(2, Math.ceil((cutCount || 0) / 5)));
/** Cuts a direction can re-shoot one by one (beats written as cuts; a recipe beat is changed as a whole). */
export const directionCuts = direction => (direction?.beats ?? []).flatMap(b => Array.isArray(b.cuts) ? b.cuts.map((_, i) => `${b.ref ?? b.id}.${i + 1}`) : []);

export const optionsFile = (paths, sceneId) => join(paths.scenesDir, `${sceneId}${OPTIONS_EXT}`);
export const readOptionsLog = (paths, sceneId) => readJson(optionsFile(paths, sceneId), null);
export const writeOptionsLog = (paths, sceneId, log) => writeJson(optionsFile(paths, sceneId), log);

export function newOptionsLog(sceneId, cutCount) {
  return { version: 1, scene: sceneId, status: 'exploring', budget: optionBudget(cutCount), cutCount, rounds: [], pending: null, startedAt: new Date().toISOString() };
}

/** What the director owes next: choose for a pending board, open another weak cut, or nothing (hand to the human). */
export function explorationState(log) {
  if (!log) return { status: 'not-started' };
  const explored = log.rounds.length;
  if (log.pending) return { status: 'choose', explored, budget: log.budget, pending: { cut: log.pending.cut, labels: Object.keys(log.pending.labels), board: log.pending.board } };
  if (log.status === 'done' || explored >= log.budget) return { status: 'done', explored, budget: log.budget, changed: log.rounds.filter(r => r.chosen !== 'original').map(r => r.cut) };
  return { status: 'exploring', explored, budget: log.budget, done: log.rounds.map(r => r.cut) };
}

/** Check the director's options before anything is rendered: 2–3 options, each a different named idea and a real patch. */
export function validateOptionsRequest({ cut, why, options, log }) {
  const errors = [];
  if (log?.pending) errors.push(`còn bảng ${log.pending.cut} chưa chọn — gọi scene_cut_choose trước`);
  if (log?.rounds?.some(r => r.cut === cut)) errors.push(`cut ${cut} đã thử phương án rồi — chọn cut yếu khác`);
  if (typeof why !== 'string' || why.trim().length < MIN_WHY_CHARS) errors.push(`"why" cần ≥${MIN_WHY_CHARS} ký tự: ảnh cut này đang yếu ở đâu (kể chuyện, hành động, bố cục)`);
  if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) errors.push(`cần ${MIN_OPTIONS}–${MAX_OPTIONS} phương án khác nhau`);
  const axes = new Set();
  (Array.isArray(options) ? options : []).forEach((o, i) => {
    if (!o || typeof o.patch !== 'object' || Array.isArray(o.patch) || !o.patch || !Object.keys(o.patch).length) errors.push(`phương án ${i + 1}: patch phải là JSON merge patch (object) của cut`);
    if (typeof o?.idea !== 'string' || o.idea.trim().length < MIN_IDEA_CHARS) errors.push(`phương án ${i + 1}: "idea" cần ≥${MIN_IDEA_CHARS} ký tự, nói cách kể khác đi thế nào`);
    if (!Object.hasOwn(OPTION_AXES, o?.axis)) errors.push(`phương án ${i + 1}: "axis" là một trong ${Object.keys(OPTION_AXES).join('|')}`);
    else axes.add(o.axis);
  });
  if (Array.isArray(options) && options.length >= MIN_OPTIONS && axes.size < 2) errors.push('các phương án phải thử ít nhất 2 hướng khác nhau (axis), không phải cùng một ý dịch vài pixel');
  const patches = (Array.isArray(options) ? options : []).map(o => JSON.stringify(o?.patch));
  if (new Set(patches).size !== patches.length) errors.push('hai phương án có patch giống hệt nhau');
  return errors;
}

/** Shuffle "original + candidates" under letters, so the board never shows which one is the current cut. */
export function shuffleLabels(count, rand = n => randomInt(n)) {
  const order = [...Array(count).keys()];
  for (let i = order.length - 1; i > 0; i--) { const j = rand(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  return Object.fromEntries(order.map((optionIndex, slot) => [String.fromCharCode(65 + slot), optionIndex]));
}

/** The choice must say what was seen in EVERY option (same bar as the per-cut review), then name the kept letter. */
export function validateChoice({ pending, label, observations, reason }) {
  const errors = [];
  if (!pending) return ['không có bảng phương án đang chờ chọn — gọi scene_cut_options trước'];
  const letters = Object.keys(pending.labels);
  if (!letters.includes(label)) errors.push(`label phải là một trong ${letters.join(', ')}`);
  for (const l of letters) {
    const seen = observations?.[l];
    if (typeof seen !== 'string' || seen.trim().length < MIN_SEEN_CHARS) errors.push(`observations.${l}: tả ≥${MIN_SEEN_CHARS} ký tự điều bạn thấy trong ảnh ${l}`);
  }
  if (typeof reason !== 'string' || reason.trim().length < MIN_WHY_CHARS) errors.push(`"reason" cần ≥${MIN_WHY_CHARS} ký tự: vì sao ảnh này kể tốt hơn các ảnh kia`);
  return errors;
}

/** Side-by-side board: one column per option, a letter bar on top. sharp is loaded only when a board is drawn. */
export async function composeOptionsBoard(columns, { cellWidth = 640, title = '' } = {}) {
  const sharp = (await import('sharp')).default;
  const bar = 44, gap = 8;
  const cells = await Promise.all(columns.map(async ({ letter, frames }) => {
    const resized = await Promise.all(frames.map(f => sharp(f).resize({ width: cellWidth }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true })));
    return { letter, resized, height: resized.reduce((h, r) => h + r.info.height, 0) + gap * (resized.length - 1) };
  }));
  const height = bar + Math.max(...cells.map(c => c.height)) + (title ? bar : 0);
  const width = cells.length * cellWidth + (cells.length - 1) * gap;
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const labels = cells.map((c, i) => `<text x="${i * (cellWidth + gap) + 16}" y="${(title ? bar : 0) + 32}" font-family="sans-serif" font-size="28" font-weight="700" fill="#fff">${esc(c.letter)}</text>`).join('');
  const head = title ? `<text x="16" y="30" font-family="sans-serif" font-size="22" fill="#ddd">${esc(title)}</text>` : '';
  const overlay = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${head}${labels}</svg>`);
  const composite = [];
  cells.forEach((c, i) => {
    let top = bar + (title ? bar : 0);
    for (const r of c.resized) { composite.push({ input: r.data, left: i * (cellWidth + gap), top }); top += r.info.height + gap; }
  });
  composite.push({ input: overlay, left: 0, top: 0 });
  return sharp({ create: { width, height, channels: 3, background: '#161616' } }).composite(composite).jpeg({ quality: 85 }).toBuffer();
}
