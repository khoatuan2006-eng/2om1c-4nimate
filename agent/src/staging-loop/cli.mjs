#!/usr/bin/env node
import {editorRoot} from '../../../workspace-paths.mjs';
// Vòng "dựng, nhìn, sửa" bản thử cho một nền và một cảnh:
//   node staging-loop/cli.mjs --assets <thư mục nền+ảnh cắt có sprites.json> --out <thư mục ra> [--scene staging-loop/ep08-s01.staging.json]
// Ra: ảnh phủ dấu nền; mỗi beat ảnh trước/sau (thường, đánh nhãn lớp, đánh số cho model) ; report.json có lỗi từng lớp
// trước/sau, vị trí mới theo toạ độ khung và câu hỏi cho model nhìn.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadSetMarks, faceBoxOfLayer, layerBox, polyBox } from './set-marks.mjs';
import { auditFrame } from './layer-audit.mjs';
import { buildFrame, solveScene } from './stage-solver.mjs';
import { renderFrame, renderSetMarks } from './render.mjs';
import { somPrompt } from './som-prompt.mjs';
import { solveBubble, bubbleBox } from '../../../studio/src/scene-compiler/bubble-solver.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };

export function placeBubble(spec, frame) {
  const sp = frame.layers.find(l => l.id === spec.speaker), face = faceBoxOfLayer(sp);
  const w = spec.width ?? 520, h = bubbleBox({ left: 0, top: 0, width: w, text: spec.text }).y1;
  const start = { left: Math.round(sp.x - w / 2), top: Math.round(face.y0 - h - 40), width: w, text: spec.text };
  const faces = frame.layers.filter(l => l.kind === 'actor').map(faceBoxOfLayer);
  const s = solveBubble(start, faces, []);
  return { speaker: spec.speaker, text: spec.text, box: bubbleBox({ ...start, left: s.left, top: s.top }) };
}

const summarize = audit => ({
  errors: audit.errors,
  byCode: audit.byCode,
  failed: audit.failed.map(f => ({ layer: f.layer ?? f.layers?.join('+'), code: f.code, label: f.label, value: f.value, limit: f.limit })),
});

export async function runStagingLoop({ assets, out, scenePath }) {
  const scene = JSON.parse(readFileSync(scenePath, 'utf8'));
  const marks = loadSetMarks(scene.setMarks);
  const manifest = JSON.parse(readFileSync(join(assets, 'sprites.json'), 'utf8'));
  const sprites = manifest.sprites, plate = manifest.plate;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'step1-set-marks.png'), await renderSetMarks({ assets, plate, marks }));
  const planBeats = Object.fromEntries((JSON.parse(readFileSync(resolve(editorRoot, scene.plan), 'utf8')).plan?.beats ?? []).map(b => [b.id, b.quote]));
  const beats = scene.beats.map(b => ({ ...b, quote: planBeats[b.id] ?? b.read, order: scene.order }));

  // trước: vị trí đo trên bản dựng thật
  const beforePos = Object.fromEntries(Object.entries(scene.before.layers).map(([id, l]) => [id, { x: l.x, y: l.y }]));
  const beforeFrame = beat => {
    const f = buildFrame({ marks, pos: beforePos, cast: scene.cast, props: scene.props, sprites, relations: beat.relations });
    for (const l of f.layers) { const b = scene.before.layers[l.id]; l.h = b.h; l.flip = b.flip ?? false; }
    const bb = scene.before.bubbles?.[beat.id];
    f.bubbles = bb && beat.bubble ? [{ speaker: beat.bubble.speaker, text: beat.bubble.text, box: { x0: bb[0], y0: bb[1], x1: bb[2], y1: bb[3] } }] : [];
    return f;
  };
  const solved = solveScene({ marks, beats, cast: scene.cast, props: scene.props, sprites, init: beforePos });
  const report = { scene: scene.scene, setMarks: scene.setMarks, space: marks.space, reviewed: marks.reviewed, beats: [] };
  for (const [i, beat] of beats.entries()) {
    const before = beforeFrame(beat), after = solved[i].frame;
    after.bubbles = beat.bubble ? [placeBubble(beat.bubble, after)] : [];
    const aBefore = auditFrame(before, marks), aAfter = auditFrame(after, marks);
    const legend = [];
    let n = 1;
    for (const l of [...after.layers].sort((a, b) => a.x - b.x)) legend.push(`${n++} = ${l.id}`);
    for (const t of marks.tables) legend.push(`${n++} = bàn ${t.id}`);
    for (const b of after.bubbles) legend.push(`${n++} = thoại của ${b.speaker}`);
    for (const [tag, f, a] of [['before', before, aBefore], ['after', after, aAfter]]) {
      const label = `${beat.id} ${tag === 'before' ? 'TRƯỚC (vị trí bản cũ)' : 'SAU (bộ chấm điểm)'}`;
      writeFileSync(join(out, `${beat.id}-${tag}.png`), await renderFrame({ assets, plate, layers: f.layers, bubbles: f.bubbles, title: label }));
      writeFileSync(join(out, `${beat.id}-${tag}-layers.png`), await renderFrame({ assets, plate, layers: f.layers, bubbles: f.bubbles, overlay: 'layers', audit: a, title: `${label} · ${a.errors} lỗi` }));
    }
    writeFileSync(join(out, `${beat.id}-after-som.png`), await renderFrame({ assets, plate, layers: after.layers, bubbles: after.bubbles, overlay: 'som', marks }));
    report.beats.push({
      id: beat.id, quote: beat.quote, read: beat.read, relations: beat.relations, notDone: beat.notDone ?? null,
      before: summarize(aBefore), after: summarize(aAfter), cost: solved[i].cost,
      placements: Object.fromEntries(after.layers.map(l => [l.id, { x: l.x, y: l.y, h: l.h, flip: l.flip, ...(l.support ? { support: l.support } : {}) }])),
      bubbles: after.bubbles.map(b => ({ speaker: b.speaker, box: [b.box.x0, b.box.y0, b.box.x1, b.box.y1].map(Math.round) })),
      somPrompt: somPrompt({ beat, legend }),
    });
  }
  report.totals = { before: report.beats.reduce((s, b) => s + b.before.errors, 0), after: report.beats.reduce((s, b) => s + b.after.errors, 0) };
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const assets = arg('assets'), out = arg('out', 'scratch/staging-loop');
  if (!assets) { console.error('cần --assets <thư mục có sprites.json, ảnh nền và ảnh cắt>'); process.exit(2); }
  const report = await runStagingLoop({ assets: resolve(assets), out: resolve(out), scenePath: resolve(arg('scene', join(import.meta.dirname, 'ep08-s01.staging.json'))) });
  for (const b of report.beats) console.log(`${b.id}: trước ${b.before.errors} lỗi → sau ${b.after.errors} lỗi`, JSON.stringify(b.after.byCode));
  console.log(`tổng: trước ${report.totals.before} → sau ${report.totals.after}`);
}
