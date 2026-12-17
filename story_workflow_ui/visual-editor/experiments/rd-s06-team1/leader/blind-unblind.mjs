// Leader: unblind the reviewers' verdicts after all reviews are written.
// Usage: node visual-editor/experiments/rd-s06-team1/leader/blind-unblind.mjs --mapping <mapping.json>
// Writes results/agent-<x>/<SRC>/review.csv (source,cutId,frame,blindPair,winner,reason,severity) where winner is from the
// direction's side: win / tie / lose / unclear vs V3, plus blind/summary.json with counts per direction and source.
import fs from 'node:fs';
import { abs, OUT, writeJson } from '../shared/common.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const mapping = JSON.parse(fs.readFileSync(arg('mapping'), 'utf8'));

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [h, ...r] = rows; return r.map(x => Object.fromEntries(h.map((k, i) => [k.trim(), (x[i] ?? '').trim()])));
}
const esc = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);

const verdicts = {};
for (const k of [1, 2, 3]) for (const r of parseCsv(fs.readFileSync(abs(`${OUT}/blind/reviewer-${k}/review.csv`), 'utf8'))) verdicts[r.pair] = { ...r, reviewer: k };
const missing = Object.keys(mapping.pairs).filter(p => !verdicts[p]);
if (missing.length) { console.error('missing verdicts:', missing.join(' ')); process.exit(1); }

const out = {}, summary = { seed: mapping.seed, perDirection: {} };
for (const [id, m] of Object.entries(mapping.pairs)) {
  const v = verdicts[id], w = v.winner.toUpperCase();
  const res = w === 'TIE' ? 'tie' : w === 'UNCLEAR' ? 'unclear' : (m[w] === 'V3' ? 'lose' : 'win');
  const key = `${m.agent}/${m.src}`;
  (out[key] ??= []).push({ source: m.src, cutId: m.cutId, frame: v.frame, blindPair: id, winner: res, reason: v.reason, severity: v.severity, reviewer: v.reviewer });
}
const order = id => Number(id.slice(1).replace('.', ''));
for (const [key, rows] of Object.entries(out)) {
  rows.sort((a, b) => order(a.cutId.replace('b', '')) - order(b.cutId.replace('b', '')));
  const cols = ['source', 'cutId', 'frame', 'blindPair', 'winner', 'reason', 'severity'];
  fs.writeFileSync(abs(`${OUT}/results/${key}/review.csv`), [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n');
  const c = { win: 0, tie: 0, lose: 0, unclear: 0 }, sev = {};
  for (const r of rows) { c[r.winner]++; if (r.winner !== 'tie') (sev[`${r.winner}:${r.severity}`] = (sev[`${r.winner}:${r.severity}`] ?? 0) + 1); }
  summary.perDirection[key] = { ...c, bySeverity: sev, lostCuts: rows.filter(r => r.winner === 'lose').map(r => `${r.cutId}(${r.severity}): ${r.reason}`) };
  console.log(key, JSON.stringify(c));
}
writeJson(`${OUT}/blind/summary.json`, summary);
fs.copyFileSync(arg('mapping'), abs(`${OUT}/blind/mapping.json`));
