// Leader: build blind A/B pair sheets, V3 vs each direction, per source and cut, from frames already captured.
// Usage (from story_workflow_ui/):
//   node visual-editor/experiments/rd-s06-team1/leader/blind-build.mjs --seed 20261217 --mapping <file outside the reviewers' reach>
// Writes scratch/rd-s06-team1/blind/reviewer-<k>/<pairId>.jpg plus reviewer-<k>/PAIRS.md (cut narration and frames only).
// Each pair sheet has a top row "X" and a bottom row "Y" with the same frames; which row is V3 is decided by a seeded
// coin flip and stored only in the mapping file. Reviewer k sees, for every source and cut, the pair of agent
// (cutIndex + k) % 3, so no reviewer sees the same cut twice and the common V3 image never repeats inside a reviewer's set.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { abs, readJson, OUT, INPUTS, cutsOf, frameList } from '../shared/common.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SEED = Number(arg('seed', '20261217'));
const MAP = arg('mapping');
if (!MAP) { console.error('--mapping <file> required'); process.exit(2); }
const AGENTS = ['a', 'b', 'c'];
let s = SEED >>> 0; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);   // LCG, reproducible

const template = readJson(INPUTS.template), cuts = cutsOf(template), frames = frameList(template);
const cues = template.scenes[0].subtitleCues;
const narr = c => cues.filter(q => q.from < c.to && q.to > c.from).map(q => q.text).join(' / ');
const W = 400, H = 225, LAB = 26;

async function sheet(rowsDirs, fr, out) {
  const comps = [];
  for (let r = 0; r < 2; r++) {
    const label = Buffer.from(`<svg width="${W * fr.length}" height="${LAB}"><rect width="100%" height="100%" fill="white"/><text x="6" y="19" font-size="18" font-family="sans-serif">${r ? 'Y' : 'X'}  (${fr.join(', ')})</text></svg>`);
    comps.push({ input: label, top: r * (H + LAB), left: 0 });
    for (let j = 0; j < fr.length; j++)
      comps.push({ input: await sharp(path.join(rowsDirs[r], `${fr[j]}.jpg`)).resize(W, H).toBuffer(), top: r * (H + LAB) + LAB, left: j * W });
  }
  await sharp({ create: { width: W * fr.length, height: 2 * (H + LAB), channels: 3, background: 'white' } }).composite(comps).jpeg({ quality: 85 }).toFile(out);
}

const mapping = { seed: SEED, rule: 'reviewer k gets agent (cutIndex + k) % 3 for each source and cut', pairs: {} };
const perReviewer = [[], [], []];
let n = 0;
for (const src of ['C3', 'E2']) cuts.forEach((c, i) => {
  const fr = frames.filter(f => f >= c.from && f < c.to);
  for (let k = 0; k < 3; k++) perReviewer[k].push({ src, cut: c, fr, agent: AGENTS[(i + k) % 3] });
});
for (let k = 0; k < 3; k++) {
  const list = perReviewer[k];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }   // shuffle order
  const dir = abs(`${OUT}/blind/reviewer-${k + 1}`); fs.mkdirSync(dir, { recursive: true });
  let md = `# Pairs for reviewer ${k + 1}\n\nEach sheet: row X and row Y show the same frames (frame numbers in the label) of one cut, from two versions.\n\n| pair | cut narration (Vietnamese, as voiced) | frames |\n|---|---|---|\n`;
  for (const p of list) {
    const id = `P${String(++n).padStart(3, '0')}`;
    const v3Top = rnd() < 0.5;
    const dV3 = abs(`${OUT}/results/V3/${p.src}/frames`), dAg = abs(`${OUT}/results/agent-${p.agent}/${p.src}/frames`);
    await sheet(v3Top ? [dV3, dAg] : [dAg, dV3], p.fr, path.join(dir, `${id}.jpg`));
    mapping.pairs[id] = { reviewer: k + 1, src: p.src, cutId: p.cut.id, agent: `agent-${p.agent}`, X: v3Top ? 'V3' : `agent-${p.agent}`, Y: v3Top ? `agent-${p.agent}` : 'V3', frames: p.fr };
    md += `| ${id} | ${narr(p.cut).replace(/\|/g, '/')} | ${p.fr.join(', ')} |\n`;
  }
  fs.writeFileSync(path.join(dir, 'PAIRS.md'), md);
}
fs.mkdirSync(path.dirname(MAP), { recursive: true });
fs.writeFileSync(MAP, JSON.stringify(mapping, null, 1));
console.log('pairs', n, 'mapping', MAP);
