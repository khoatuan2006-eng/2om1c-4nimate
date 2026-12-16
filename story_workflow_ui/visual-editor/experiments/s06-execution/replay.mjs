// Team Cloud 1 / A — offline replay of a direct-layout timeline (run C / E2 style) through the Studio renderer.
// buildScene keeps E2's coordinate and keyframe maths unchanged (centre → top-left, scale = h / asset height,
// one smooth key pair from `from` to `to - 1`). No model, no key, no TTS, no video: it only captures still frames.
//
// Run from story_workflow_ui:
//   node visual-editor/experiments/s06-execution/replay.mjs --timeline <take.json> --assets <assets.json> --out <dir>
//        [--template scratch/S06-director-C/take3-preview.json] [--media scratch/S06-director-E2/media]
//        [--anchors visual-editor/experiments/s06-execution/data/anchors-s06.json] [--variant baseline] [--scale 1]
//   node visual-editor/experiments/s06-execution/replay.mjs verify-c3 --out <dir>   (replay of C3 vs C's own preview and take3.jpg)
import fs from 'node:fs';
import os from 'node:os';
import { resolve, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const CONTRACT = Object.freeze({ cuts: 14, duration: 1165, fps: 30, framesPerCut: 3 });
export const C3_IDS = Object.freeze([0, 1, 11, 49, 56, 78, 79, 87, 88, 89, 90, 91, 92, 93, 95]);
export const WATER_IDS = Object.freeze([101, 102, 103, 104]);

export const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1));
export const mid = c => Math.floor((c.from + c.to) / 2);
export const sha256 = buf => createHash('sha256').update(buf).digest('hex');

export function cutsOf(template) { return template.scenes[0].shots.map(s => ({ id: s.label, from: s.from, to: s.to })); }

/** The three evidence frames of every cut: first, middle, last. */
export function framesOf(cuts) {
  return cuts.flatMap(c => [['from', c.from], ['mid', mid(c)], ['last', c.to - 1]].map(([pos, frame]) => ({ cutId: c.id, pos, frame })));
}

/** Contract check of a timeline against the template: same cut ids, ranges, fps and length; asset ids allowed. */
export function checkContract(timeline, template, { allowedIds = null } = {}) {
  const T = template.scenes[0], cuts = cutsOf(template), problems = [];
  if (T.duration !== CONTRACT.duration) problems.push(`duration ${T.duration} ≠ ${CONTRACT.duration}`);
  if ((template.fps ?? 30) !== CONTRACT.fps) problems.push(`fps ${template.fps}`);
  if (cuts.length !== CONTRACT.cuts) problems.push(`template has ${cuts.length} cuts`);
  if (timeline.cuts.length !== cuts.length) problems.push(`timeline has ${timeline.cuts.length} cuts`);
  for (const c of cuts) {
    const t = timeline.cuts.find(x => x.id === c.id);
    if (!t) { problems.push(`missing cut ${c.id}`); continue; }
    if (t.from !== undefined && (t.from !== c.from || t.to !== c.to)) problems.push(`${c.id} range ${t.from}-${t.to} ≠ ${c.from}-${c.to}`);
    if (allowedIds) for (const l of t.layers ?? []) if (!allowedIds.includes(Number(l[0]))) problems.push(`${c.id}: asset ${l[0]} outside the allowed set`);
  }
  return problems;
}

/** E2 buildScene, unchanged maths; `tag` only names the layers. */
export function buildScene({ timeline, assets, template, tag = 'R' }) {
  const T = template.scenes[0], cuts = cutsOf(template);
  const layers = {}, effects = [], problems = [];
  for (const cut of timeline.cuts) {
    const ref = cuts.find(c => c.id === cut.id);
    if (!ref) { problems.push(`unknown cut ${cut.id}`); continue; }
    const { from, to } = ref;
    (cut.layers ?? []).forEach((l, j) => {
      const [aid, cx, cy, h, rot = 0, z = j, flip = 0, op = 1, end] = l;
      const a = assets[aid];
      if (!a) { problems.push(`${cut.id}: asset ${aid} không có trong bảng`); return; }
      const sc = v => v / a.height, bx = v => v - a.width / 2, by = v => v - a.height / 2;
      const base = { x: bx(cx), y: by(cy), scale: sc(h), rotation: rot, z, flipX: Boolean(flip), opacity: op };
      const keys = {};
      if (end && typeof end === 'object') {
        const e = { x: bx(end.x ?? cx), y: by(end.y ?? cy), scale: sc(end.h ?? h), rotation: end.r ?? rot, opacity: end.o ?? op };
        for (const k of ['x', 'y', 'scale', 'rotation', 'opacity']) keys[k] = [{ frame: from, value: base[k], easing: 'smooth' }, { frame: to - 1, value: e[k], easing: 'smooth' }];
      }
      layers[`EP09-S06/shot-${from}/op-${tag}-${j + 1}`] = { base, asset: { ...a, from, to, left: 0, top: 0 }, keys };
    });
    for (const [k, fx] of (cut.fx ?? []).entries()) {
      const f = Math.max(from, fx.from ?? from), t = Math.min(to, fx.to ?? to);
      effects.push({ ...fx, from: f, to: t > f ? t : to, z: 8400, id: `${tag}-${cut.id}-${k}` });
    }
  }
  const scene = { ...structuredClone(T), effects, document: { ...structuredClone(T.document), layers } };
  const project = { ...structuredClone(template), id: `replay-${tag}`, title: `S06 replay ${tag}`, scenes: [scene] };
  return { project, scene, problems };
}

export function captureConcurrency() {
  const byRam = Math.floor(os.freemem() / (1.5 * 1024 ** 3));
  return Math.max(1, Math.min(4, os.cpus().length, byRam));
}

export async function render({ project, scene, frames, media, work, scale = 1 }) {
  const { captureCompositionFrames } = await import('../../preview-evidence.mjs');
  fs.mkdirSync(work, { recursive: true });
  const out = [];
  for (let i = 0; i < frames.length; i += 60) {
    const part = frames.slice(i, i + 60);
    out.push(...await captureCompositionFrames({ project, scene, frames: part, mediaDirectory: resolve(media), workDirectory: resolve(work), scale, imageFormat: 'jpeg', jpegQuality: 90, rendererMode: 'remotion', concurrency: captureConcurrency() }));
  }
  return out;
}
export async function closeRenderer() { const { closeCaptureBrowser } = await import('../../preview-evidence.mjs'); await closeCaptureBrowser(); }

export async function board(files, labels, outFile, cols = 6, w = 320) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const h = Math.round(w * 9 / 16), lh = 20, rows = Math.ceil(files.length / cols);
  const cv = createCanvas(cols * w, rows * (h + lh)), g = cv.getContext('2d');
  g.fillStyle = '#0d1620'; g.fillRect(0, 0, cv.width, cv.height);
  for (const [i, f] of files.entries()) {
    const x = (i % cols) * w, y = Math.floor(i / cols) * (h + lh);
    g.fillStyle = '#ffe083'; g.font = 'bold 14px Arial'; g.fillText(labels[i], x + 5, y + 15);
    if (fs.existsSync(f)) g.drawImage(await loadImage(f), x, y + lh, w, h);
  }
  fs.writeFileSync(outFile, cv.toBuffer('image/jpeg', 86));
}

/** sha256 of every image part used by the timeline. */
export function assetHashes(timeline, assets, media) {
  const ids = [...new Set(timeline.cuts.flatMap(c => (c.layers ?? []).map(l => Number(l[0]))))].sort((a, b) => a - b), out = {};
  for (const id of ids) out[id] = (assets[id]?.parts ?? []).map(p => { const f = join(media, p.src); return fs.existsSync(f) ? sha256(fs.readFileSync(f)) : 'MISSING'; });
  return out;
}

/** Alpha masks (≤ 256 px on the long side) of the given assets, for coverage tests. */
export async function loadMasks(assets, media, ids) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const masks = {};
  for (const id of ids) {
    const a = assets[id]; if (!a) continue;
    const k = Math.min(1, 256 / Math.max(a.width, a.height)), w = Math.max(1, Math.round(a.width * k)), h = Math.max(1, Math.round(a.height * k));
    const cv = createCanvas(w, h), g = cv.getContext('2d');
    for (const p of a.parts) { const f = join(media, p.src); if (!fs.existsSync(f)) return masks; g.drawImage(await loadImage(f), p.left * k, p.top * k, p.width * k, p.height * k); }
    const d = g.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) alpha[i] = d[i * 4 + 3];
    masks[id] = { w, h, alpha };
  }
  return masks;
}

/** Geometry findings for a timeline, mapped to evidence frames (start → from, end → to-1). */
export async function findingsFor({ timeline, assets, anchors, masks, template, framesDir }) {
  const { measureCut, sceneTargets, DEFAULTS } = await import('./anchors.mjs');
  const { assessCut } = await import('./framing.mjs');
  const cuts = cutsOf(template), rows = [], targets = sceneTargets(timeline, anchors, assets);
  for (const cut of timeline.cuts) {
    const ref = cuts.find(c => c.id === cut.id); if (!ref) continue;
    for (const r of [...measureCut(cut, anchors, assets, DEFAULTS, targets), ...assessCut(cut, anchors, assets, masks)]) {
      const frame = r.at === 1 ? ref.to - 1 : ref.from;
      const { cutId, at, rule, status, observed, ...rest } = r;
      rows.push({ cutId, frame, rule, observed, evidence: { image: framesDir ? `frames/${frame}.jpg` : 'UNKNOWN', geometry: rest }, status });
    }
  }
  return rows;
}

function gitSha(dir) { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(); } catch { return 'UNKNOWN'; } }
function gitDirty(dir) { try { return execFileSync('git', ['status', '--porcelain', '--', 'visual-editor/experiments/s06-execution'], { cwd: dir, encoding: 'utf8' }).trim().length > 0; } catch { return null; } }

/** Full replay of one variant into `out`: timeline.json, frames/, board.jpg, findings.json, manifest.json. */
export async function replay({ timeline, assets, template, media, out, variant = 'baseline', anchors = null, scale = 1, command = null, extra = {} }) {
  const t0 = Date.now();
  fs.mkdirSync(join(out, 'frames'), { recursive: true });
  writeJson(join(out, 'timeline.json'), timeline);
  const { project, scene, problems } = buildScene({ timeline, assets, template, tag: variant.replace(/[^\w]/g, '') || 'R' });
  const evidence = framesOf(cutsOf(template));
  const unique = [...new Set(evidence.map(e => e.frame))];
  const pics = await render({ project, scene, frames: unique, media, work: join(out, '..', '.work-' + variant), scale });
  pics.forEach((buf, i) => fs.writeFileSync(join(out, 'frames', `${unique[i]}.jpg`), buf));
  await board(evidence.map(e => join(out, 'frames', `${e.frame}.jpg`)), evidence.map(e => `${e.cutId} ${e.pos} F${e.frame}`), join(out, 'board.jpg'));
  let findings = problems.map(p => ({ cutId: p.split(':')[0], frame: null, rule: 'replay.build', observed: p, evidence: { image: 'UNKNOWN' }, status: 'fail' }));
  if (anchors) {
    const ids = [...new Set(timeline.cuts.flatMap(c => (c.layers ?? []).map(l => Number(l[0]))))];
    const masks = await loadMasks(assets, media, ids.filter(id => assets[id]?.type !== 'characters' && assets[id]?.type !== 'backgrounds'));
    findings = findings.concat(await findingsFor({ timeline, assets, anchors, masks, template, framesDir: join(out, 'frames') }));
  } else findings.push({ cutId: null, frame: null, rule: 'geometry', observed: 'không có bảng neo, không đo', evidence: { image: 'UNKNOWN' }, status: 'UNKNOWN' });
  writeJson(join(out, 'findings.json'), findings);
  const repo = resolve(import.meta.dirname, '../../..');
  const manifest = {
    variant, sha: gitSha(repo), experimentsDirty: gitDirty(repo), startedAt: new Date(t0).toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1),
    frames: unique.length, scale, cuts: timeline.cuts.length, duration: template.scenes[0].duration, fps: template.fps ?? 30,
    timelineSha256: sha256(fs.readFileSync(join(out, 'timeline.json'))), assetHashes: assetHashes(timeline, assets, media),
    command: command ?? process.argv.slice(1).map(a => relative(process.cwd(), a) || a).join(' '), ...extra,
  };
  writeJson(join(out, 'manifest.json'), manifest);
  return { findings, manifest, frames: unique };
}

/** Mean absolute RGB difference (0..255) between two images, compared at w×h. */
export async function imageDiff(a, b, { w = 480, h = 270, crop = null } = {}) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const px = async (src, c) => { const im = await loadImage(src), cv = createCanvas(w, h), g = cv.getContext('2d'); if (c) g.drawImage(im, c.x, c.y, c.w, c.h, 0, 0, w, h); else g.drawImage(im, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
  const A = await px(a, null), B = await px(b, crop);
  let s = 0; for (let i = 0; i < A.length; i += 4) s += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
  return s / (w * h * 3);
}

async function verifyC3({ out, media, assets, scale }) {
  const C = 'scratch/S06-director-C', template = readJson(`${C}/take3-preview.json`), timeline = readJson(`${C}/take3.json`);
  const cuts = cutsOf(template), mids = cuts.map(mid);
  const problems = checkContract(timeline, template, { allowedIds: [...C3_IDS] });
  fs.mkdirSync(join(out, 'replay'), { recursive: true }); fs.mkdirSync(join(out, 'original'), { recursive: true });
  const r = buildScene({ timeline, assets, template, tag: 'V' });
  const a = await render({ project: r.project, scene: r.scene, frames: mids, media, work: join(out, '.work-replay'), scale });
  const b = await render({ project: template, scene: template.scenes[0], frames: mids, media, work: join(out, '.work-original'), scale });
  await closeRenderer();
  const rows = [];
  for (const [i, c] of cuts.entries()) {
    const fa = join(out, 'replay', `${mids[i]}.jpg`), fb = join(out, 'original', `${mids[i]}.jpg`);
    fs.writeFileSync(fa, a[i]); fs.writeFileSync(fb, b[i]);
    // take3.jpg: 3 columns of 480×270 cells under a 30 px label, in cut order
    const cell = { x: (i % 3) * 480, y: Math.floor(i / 3) * 300 + 30, w: 480, h: 270 };
    rows.push({ cutId: c.id, frame: mids[i], vsOriginalRender: +(await imageDiff(fa, fb)).toFixed(2), vsReferenceBoard: +(await imageDiff(fa, `${C}/take3.jpg`, { crop: cell })).toFixed(2),
      neighbourBaseline: i ? +(await imageDiff(fa, join(out, 'replay', `${mids[i - 1]}.jpg`))).toFixed(2) : null });
  }
  const res = { contractProblems: problems, buildProblems: r.problems, unit: 'mean |ΔRGB| 0..255 at 480×270', rows };
  writeJson(join(out, 'verify-c3.json'), res);
  return res;
}

function args(argv) { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? true : argv[++i]; else o._.push(argv[i]); } return o; }

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = args(process.argv.slice(2));
  const media = o.media ?? 'scratch/S06-director-E2/media', assets = readJson(o.assets ?? 'scratch/S06-director-E2/assets.json');
  if (o._[0] === 'verify-c3') {
    const r = await verifyC3({ out: o.out ?? 'scratch/team1/verify-c3', media, assets, scale: Number(o.scale ?? 1) });
    console.table(r.rows); console.log('contract', r.contractProblems, 'build', r.buildProblems);
  } else {
    if (!o.timeline || !o.out) { console.log('usage: replay.mjs --timeline <json> --assets <json> --out <dir> [--template f] [--media d] [--anchors f] [--variant v] [--scale s] | verify-c3 --out <dir>'); process.exit(2); }
    const template = readJson(o.template ?? 'scratch/S06-director-C/take3-preview.json'), timeline = readJson(o.timeline);
    const problems = checkContract(timeline, template);
    if (problems.length) { console.error('contract:', problems); process.exit(1); }
    const r = await replay({ timeline, assets, template, media, out: o.out, variant: o.variant ?? 'baseline', anchors: o.anchors ? readJson(o.anchors) : null, scale: Number(o.scale ?? 1) });
    await closeRenderer();
    const count = s => r.findings.filter(f => f.status === s).length;
    console.log(`${o.variant ?? 'baseline'}: ${r.frames.length} frames, findings fail ${count('fail')} pass ${count('pass')} UNKNOWN ${count('UNKNOWN')}`);
  }
}
