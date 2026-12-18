import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findCut, rootCutId } from './defect-anchor.mjs';
import { composeOptionsBoard, shuffleLabels, validateChoice } from './director-board.mjs';
import { writeJson } from '../pipeline/common.mjs';

const axes = ['framing', 'depth', 'action'];
const editable = new Set(['shot', 'on', 'focus', 'move', 'act', 'actors', 'fx', 'camera', 'pan', 'zoom']);
const list = x => Array.isArray(x) ? x : [];
const people = cut => [...Object.keys(cut.act ?? {}), ...list(cut.actors).map(a => a.who)].sort();
const effects = cut => list(cut.fx).map(f => typeof f === 'string' ? f : f.kind ?? f.type ?? f.asset).sort();

// Limit each experiment to one shot. Do not let a lower defect count erase cast or FX.
export function patchCut(direction, id, patch) {
  if (!patch || typeof patch !== 'object' || Object.keys(patch).some(k => !editable.has(k))) return null;
  const copy = structuredClone(direction);
  const node = findCut(copy, id);
  if (!node) return null;
  const before = node.cut, after = { ...before, ...patch };
  if (isDeepStrictEqual(before, after) || !isDeepStrictEqual(people(before), people(after))) return null;
  const remaining = effects(after);
  for (const effect of effects(before)) {
    const index = remaining.indexOf(effect);
    if (index < 0) return null;
    remaining.splice(index, 1);
  }
  Object.assign(node.cut, patch);
  return copy;
}

export async function exploreCuts({ direction, packet, defects, images, quotes, guide, maxCuts, ask, compile, preview, folder, rand }) {
  const frames = new Map();
  for (const c of list(packet.boards?.cutImages)) {
    const id = rootCutId(c.cutId);
    if (!findCut(direction, id) || !Number.isInteger(c.frame)) continue;
    if (!frames.has(id)) frames.set(id, new Set());
    frames.get(id).add(c.frame);
  }
  const ids = [...new Set(images.map(i => rootCutId(i.cutId)))].filter(id => frames.has(id));
  if (!ids.length) return { direction, changed: [], skipped: 'no-cut-images' };
  const context = JSON.stringify({ quotes, defects, ids, direction });
  const proposal = await ask('propose', [
    'Direct one scene. Inspect the ordered images and select up to '+maxCuts+' weak distinct cuts from ids. Return {"cuts":[{"id":"...","options":[{"axis":"framing","patch":{}},{"axis":"depth","patch":{}},{"axis":"action","patch":{}}]}]}.',
    'Only JSON. Each patch replaces whole fields on that cut. Allowed fields: '+[...editable]+'. Keep cast, costumes, weapons, effects, timing, and narrative. Allow depth overlap if readable. Use existing DSL. Return empty cuts if no improvement.',
    guide, context,
  ].join('\n'), images);
  const reports = [], boards = [], tried = new Set();
  const baseline = await compile(direction);
  if (!baseline) return { direction, changed: [], skipped: 'baseline-guard' };
  mkdirSync(folder, { recursive: true });
  for (const { id, options } of list(proposal?.cuts).filter(Boolean)) {
    if (!ids.includes(id) || tried.has(id) || tried.size >= maxCuts) continue;
    tried.add(id);
    const samples = [...frames.get(id)].sort((a,b) => a-b).slice(0, 3);
    const variants = [{ axis: 'original', plan: baseline }];
    for (const o of list(options).slice(0, 3)) {
      if (!axes.includes(o?.axis) || variants.some(v => v.axis === o.axis || isDeepStrictEqual(v.patch, o.patch))) continue;
      const candidate = patchCut(direction, id, o.patch);
      if (!candidate) continue;
      const plan = await compile(candidate);
      if (plan && !isDeepStrictEqual(plan, baseline)) variants.push({ ...o, plan });
    }
    if (variants.length < 2) continue;
    const labels = shuffleLabels(variants.length, rand);
    const columns = [];
    for (const [letter, index] of Object.entries(labels)) {
      const pics = await preview(variants[index].plan, samples);
      if (pics.length !== samples.length) throw Error('Thiếu frame preview '+id);
      columns.push({ letter, frames: pics });
    }
    const jpeg = await composeOptionsBoard(columns, { title: id, cellWidth: 384 });
    const file = 'board-'+(boards.length+1)+'.jpg';
    writeFileSync(join(folder, file), jpeg);
    boards.push({ cutId: id, mimeType: 'image/jpeg', base64: jpeg.toString('base64') });
    reports.push({ id, file, samples, labels, variants: variants.map(({ axis, patch }) => ({ axis, patch })) });
  }
  let current = direction;
  const changed = [];
  if (boards.length) {
    const judge = await ask('judge', [
      'Independent visual review. Columns are anonymized alternatives. Return JSON {"choices":[{"id":"...","label":"A","observations":{"A":"...","B":"..."},"reason":"..."}]}.',
      'Describe every column (>=12 characters each), justify choice (>=20 characters). If uncertain set label null. Reject lost actions, cast, weapons or effects. Sparks are not proof of contact. Check actual geometry and narration. Do not infer motion from one frame.',
      JSON.stringify({ quotes, defects }),
    ].join('\n'), boards);
    for (const report of reports) {
      const choice = list(judge?.choices).find(c => c?.id === report.id);
      report.choice = choice;
      if (!choice || validateChoice({ ...choice, pending: report }).length) continue;
      const winner = report.variants[report.labels[choice.label]];
      if (!winner.patch) continue;
      const merged = patchCut(current, report.id, winner.patch);
      if (merged && await compile(merged)) { current = merged; changed.push(report.id); }
    }
  }
  writeJson(join(folder, 'result.json'), { documentRevision: packet.documentRevision, changed, reports });
  return { direction: current, changed, tried: [...tried], boards: boards.length, folder };
}
