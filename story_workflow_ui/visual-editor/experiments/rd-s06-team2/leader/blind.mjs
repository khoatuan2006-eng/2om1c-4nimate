#!/usr/bin/env node
// Blind A/B review (leader). Pairs every direction with V3 per cut, shuffles sides with a recorded seed and hides the
// strategy names. Run from story_workflow_ui/ after the final runs:
//   node .../leader/blind.mjs make   [--agents d,e,f] [--seed 7]   -> scratch/rd-s06-team2/blind/{boards/,pairs.json,mapping.json}
//   node .../leader/blind.mjs unmask                               -> results/<agent>/<SRC>/review.csv + blind/summary.json
// pairs.json is what the reader sees (pair id, source, cut, narration, frames). mapping.json is opened only after the
// verdicts (blind/verdicts.json) are written.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { makeBoard } from '../../s06-evaluation/render.mjs';
import { abs, readJson, writeJson, outPath, story, SOURCES } from '../shared/inputs.mjs';
import { allReviewFrames } from '../shared/frames.mjs';

const args = process.argv.slice(2), cmd = args[0];
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const B = outPath('blind');
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let seed = Number(opt('seed', 7));
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

async function make() {
  const agents = opt('agents', 'd,e,f').split(','), st = story(), frames = allReviewFrames();
  const pairs = [], mapping = {}, identical = [];
  fs.mkdirSync(abs(path.join(B, 'boards')), { recursive: true });
  for (const agent of agents) for (const source of SOURCES) {
    const dirA = abs(outPath('results', 'v3', source)), dirB = abs(outPath('results', agent, source));
    if (!fs.existsSync(path.join(dirB, 'timeline.json'))) { console.log(`bỏ qua ${agent} ${source}: chưa có kết quả`); continue; }
    const tA = readJson(path.join(dirA, 'timeline.json')), tB = readJson(path.join(dirB, 'timeline.json'));
    for (const cut of st.cuts) {
      const fr = frames.filter(x => x.cutId === cut.id).map(x => x.frame);
      const same = JSON.stringify(tA.cuts.find(c => c.id === cut.id)) === JSON.stringify(tB.cuts.find(c => c.id === cut.id))
        || fr.every(f => sha(path.join(dirA, 'frames', `${f}.jpg`)) === sha(path.join(dirB, 'frames', `${f}.jpg`)));
      if (same) { identical.push({ agent, source, cutId: cut.id }); continue; }
      const id = createHash('sha256').update(`${seed}|${agent}|${source}|${cut.id}|${rnd()}`).digest('hex').slice(0, 8);
      const v3IsA = rnd() < 0.5;
      const left = v3IsA ? dirA : dirB, right = v3IsA ? dirB : dirA, files = [], labels = [];
      for (const f of fr) { files.push(path.join(left, 'frames', `${f}.jpg`), path.join(right, 'frames', `${f}.jpg`)); labels.push(`A  f${f}`, `B  f${f}`); }
      await makeBoard(files, labels, abs(path.join(B, 'boards', `${id}.jpg`)), { cols: 2, w: 640 });
      const narr = st.narration.filter(n => n.from < cut.to && n.to > cut.from).map(n => n.text).join(' ');
      pairs.push({ pairId: id, source, cutId: cut.id, frames: fr, narration: narr, board: `boards/${id}.jpg` });
      mapping[id] = { A: v3IsA ? 'v3' : agent, B: v3IsA ? agent : 'v3', agent, source, cutId: cut.id };
    }
  }
  // shuffle the reading order so pairs of one direction are not read in a row
  for (let i = pairs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pairs[i], pairs[j]] = [pairs[j], pairs[i]]; }
  writeJson(path.join(B, 'pairs.json'), { seed: Number(opt('seed', 7)), pairs });
  writeJson(path.join(B, 'mapping.json'), { mapping, identical });
  console.log(`${pairs.length} cặp, ${identical.length} cut giống hệt V3`);
}

function unmask() {
  const { mapping, identical } = readJson(path.join(B, 'mapping.json'));
  const verdicts = readJson(path.join(B, 'verdicts.json')).verdicts ?? readJson(path.join(B, 'verdicts.json'));
  const rows = {}, tally = {};
  const add = (agent, source, r) => { (rows[`${agent}|${source}`] ??= []).push(r); };
  for (const v of verdicts) {
    const m = mapping[v.pairId]; if (!m) continue;
    const winner = v.winner === 'A' || v.winner === 'B' ? (m[v.winner] === 'v3' ? 'v3' : m.agent) : v.winner;
    add(m.agent, m.source, { source: m.source, cutId: m.cutId, frame: v.frame ?? '', blindPair: v.pairId, winner, reason: v.reason ?? '', severity: v.severity ?? '' });
    const t = (tally[`${m.agent}|${m.source}`] ??= { win: 0, tie: 0, loss: 0, unclear: 0, identical: 0 });
    t[winner === m.agent ? 'win' : winner === 'v3' ? 'loss' : winner === 'tie' ? 'tie' : 'unclear']++;
  }
  for (const x of identical) { add(x.agent, x.source, { source: x.source, cutId: x.cutId, frame: '', blindPair: '', winner: 'identical', reason: 'cut giống hệt V3', severity: 'none' }); (tally[`${x.agent}|${x.source}`] ??= { win: 0, tie: 0, loss: 0, unclear: 0, identical: 0 }).identical++; }
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  for (const [k, rs] of Object.entries(rows)) {
    const [agent, source] = k.split('|');
    rs.sort((a, b) => a.cutId.localeCompare(b.cutId, 'en', { numeric: true }));
    const csv = ['source,cutId,frame,blindPair,winner,reason,severity', ...rs.map(r => [r.source, r.cutId, r.frame, r.blindPair, r.winner, q(r.reason), r.severity].join(','))].join('\n');
    fs.writeFileSync(abs(outPath('results', agent, source, 'review.csv')), csv + '\n');
  }
  writeJson(path.join(B, 'summary.json'), tally);
  console.log(JSON.stringify(tally, null, 1));
}

await ({ make, unmask }[cmd] ?? (() => console.log('make | unmask')))();
