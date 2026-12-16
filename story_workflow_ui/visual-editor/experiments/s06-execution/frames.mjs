// Director Harness V3 — still frames and side-by-side boards for candidates (Agent D).
// For every cut with alternatives: first, middle and last frame, plus event frames — each fx start inside the cut
// (+2 frames) and the frame where a projectile comes closest to a character, using the renderer's own easing
// ('smooth' = smoothstep between the keys at `from` and `to - 1`, see visual-editor/model.mjs).
// Frames go to <candidateDir>/frames/<frame>.jpg, cached by (cut id, visual hash, frame); boards to <sourceDir>/boards/<cutId>.jpg.
// Run from story_workflow_ui:
//   node visual-editor/experiments/s06-execution/frames.mjs --dir scratch/team1-v3/candidates [--source C3|E2|all] [--cuts b24.4,b25.2]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, buildScene, render, closeRenderer, mid } from './replay.mjs';
import { visualHash, hash } from './contract.mjs';
import { tuple, anchorOf, isCharacter } from './anchors.mjs';

export const smooth = t => t * t * (3 - 2 * t);
/** Pose of a layer tuple at an absolute frame of its cut, eased like the renderer. */
export function poseAtFrame(l, from, to, frame) {
  const t = tuple(l);
  if (!t.end) return { cx: t.cx, cy: t.cy, h: t.h };
  const span = Math.max(1, to - 1 - from), k = smooth(Math.min(1, Math.max(0, (frame - from) / span)));
  const lerp = (a, b) => a + ((b ?? a) - a) * k;
  return { cx: lerp(t.cx, t.end.x), cy: lerp(t.cy, t.end.y), h: lerp(t.h, t.end.h) };
}

/** Frames worth looking at in one cut (sorted, unique): from, mid, last, fx starts + 2, closest projectile approach. */
export function eventFrames(cut, ref, { anchors, assets } = {}) {
  const { from, to } = ref, last = to - 1, out = new Set([from, mid(ref), last]);
  for (const fx of cut.fx ?? []) if (fx.from !== undefined && fx.from > from && fx.from < last) out.add(Math.min(last, fx.from + 2));
  const layers = cut.layers ?? [];
  const chars = layers.filter(l => isCharacter(anchors, assets, Number(l[0])) && (l[7] ?? 1) > 0.05);
  for (const l of layers) {
    if (anchorOf(anchors, Number(l[0]))?.kind !== 'projectile' || !tuple(l).end || !chars.length) continue;
    let best = null;
    for (let f = from; f <= last; f++) {
      const p = poseAtFrame(l, from, to, f);
      for (const c of chars) { const q = poseAtFrame(c, from, to, f), d = Math.hypot(p.cx - q.cx, p.cy - (q.cy - 0.3 * q.h)); if (!best || d < best.d - 1e-9) best = { f, d }; }
    }
    if (best) out.add(best.f);
  }
  return [...out].filter(f => f >= from && f <= last).sort((a, b) => a - b);
}

async function boardGrid(columns, frames, cellOf, outFile, w = 400) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const h = Math.round(w * 9 / 16), head = 26, lab = 20;
  const cv = createCanvas(columns.length * w, head + frames.length * (h + lab)), g = cv.getContext('2d');
  g.fillStyle = '#0d1620'; g.fillRect(0, 0, cv.width, cv.height);
  g.font = 'bold 17px Arial';
  columns.forEach((c, j) => { g.fillStyle = '#7fd8ff'; g.fillText(c, j * w + 6, 19); });
  for (const [i, f] of frames.entries()) for (const [j, c] of columns.entries()) {
    const x = j * w, y = head + i * (h + lab);
    g.fillStyle = '#ffe083'; g.font = 'bold 14px Arial'; g.fillText(`F${f}`, x + 6, y + 15);
    const file = cellOf(c, f);
    if (file && fs.existsSync(file)) g.drawImage(await loadImage(file), x, y + lab, w, h);
    else { g.fillStyle = '#333'; g.fillRect(x, y + lab, w, h); }
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, cv.toBuffer('image/jpeg', 86));
}

/** Capture frames and boards for one source folder. Returns counts for the bench. */
export async function captureSource(sourceDir, { template, assets, anchors, media, cache, cuts: only = null, scale = 1 }) {
  const m = readJson(path.join(sourceDir, 'manifest.json'));
  const stat = { cuts: 0, candidates: 0, frames: 0, rendered: 0, cached: 0, boards: [] };
  fs.mkdirSync(cache, { recursive: true });
  for (const c of m.cuts) {
    if (only && !only.includes(c.cutId)) continue;
    if (!only && c.candidates.length < 2) continue;
    stat.cuts++;
    const ref = { id: c.cutId, from: c.from, to: c.to };
    const loaded = c.candidates.map(k => {
      const t = readJson(path.join(sourceDir, ...k.timeline.split('/')));
      const cut = t.cuts.find(x => x.id === c.cutId);
      return { id: k.candidateId, dir: path.dirname(path.join(sourceDir, ...k.timeline.split('/'))), timeline: t, cut, vh: visualHash(cut) };
    });
    const frames = [...new Set(loaded.flatMap(x => eventFrames(x.cut, ref, { anchors, assets })))].sort((a, b) => a - b);
    for (const x of loaded) {
      stat.candidates++;
      const key = f => path.join(cache, `${hash(`${c.cutId}|${x.vh}|${f}|${scale}`)}.jpg`);
      const missing = frames.filter(f => !fs.existsSync(key(f)));
      if (missing.length) {
        const { project, scene } = buildScene({ timeline: x.timeline, assets, template, tag: 'V' + hash(x.vh).slice(0, 6) });
        const pics = await render({ project, scene, frames: missing, media, work: path.join(cache, '..', '.work-frames'), scale });
        pics.forEach((buf, i) => fs.writeFileSync(key(missing[i]), buf));
        stat.rendered += missing.length;
      }
      stat.cached += frames.length - missing.length;
      fs.mkdirSync(path.join(x.dir, 'frames'), { recursive: true });
      for (const f of frames) fs.copyFileSync(key(f), path.join(x.dir, 'frames', `${f}.jpg`));
      stat.frames += frames.length;
    }
    const out = path.join(sourceDir, 'boards', `${c.cutId}.jpg`);
    await boardGrid(loaded.map(x => x.id), frames, (id, f) => path.join(loaded.find(x => x.id === id).dir, 'frames', `${f}.jpg`), out);
    stat.boards.push(path.relative(process.cwd(), out).split(path.sep).join('/'));
  }
  return stat;
}

function args(argv) { const o = {}; for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1]; return o; }

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = args(process.argv.slice(2));
  const { SOURCES, DEFAULT_INPUTS } = await import('./candidates.mjs');
  const dir = o.dir ?? 'scratch/team1-v3/candidates';
  const template = readJson(o.template ?? DEFAULT_INPUTS.template), assets = readJson(o.assets ?? DEFAULT_INPUTS.assets), anchors = readJson(o.anchors ?? DEFAULT_INPUTS.anchors);
  const media = o.media ?? DEFAULT_INPUTS.media, cache = o.cache ?? path.join(path.dirname(path.resolve(dir)), 'frame-cache');
  const names = (o.source ?? 'all') === 'all' ? Object.keys(SOURCES) : [o.source];
  const t0 = performance.now(), bench = { sources: {} };
  try {
    for (const n of names) {
      const t1 = performance.now();
      const s = await captureSource(path.join(dir, n), { template, assets, anchors, media, cache, cuts: o.cuts ? o.cuts.split(',') : null, scale: Number(o.scale ?? 1) });
      bench.sources[n] = { ...s, ms: Math.round(performance.now() - t1) };
      console.log(`${n}: ${s.cuts} cuts, ${s.candidates} candidates, ${s.frames} frames (${s.rendered} rendered, ${s.cached} cached) in ${bench.sources[n].ms} ms`);
      for (const b of s.boards) console.log('  board', b);
    }
  } finally { await closeRenderer(); }
  bench.totalMs = Math.round(performance.now() - t0);
  bench.maxRssMB = Math.round(process.resourceUsage().maxRSS / 1024);
  fs.writeFileSync(path.join(dir, 'frames-bench.json'), JSON.stringify(bench, null, 1) + '\n');
  console.log(`total ${bench.totalMs} ms, max RSS ${bench.maxRssMB} MB (this process; the headless browser runs in its own processes)`);
}
