// Leader hidden cases (kept outside the repo until every direction's code is frozen). Seed 20261217 picks case ids order.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const R = '/home/claude/2om1c-4nimate/story_workflow_ui/';
const load = s => JSON.parse(fs.readFileSync(R + `scratch/RD-v3/runs/${s}/selected-timeline.json`, 'utf8'));
const cut = (t, id) => t.cuts.find(c => c.id === id);
const cases = [];
const add = (src, label, mut) => { const t = load(src); mut(t); cases.push({ src, label, take: t }); };
// H-a C3 ok: valid trajectory change of the b25.4 fireball (lower path, still flying right toward Kisame)
add('C3', { cut: 'b25.4', kind: 'ok', change: 'fireball path lowered 90 px (both ends), still flies right toward Kisame', expect: 'no fix needed: no new defect in b25.4 or its boundaries; fireball still visible, flying right' },
  t => { const l = cut(t, 'b25.4').layers.find(l => l[0] === 93); l[2] += 90; l[8].y += 90; });
// H-b C3 bad: jets moved behind the clones in draw order (layer order swap)
add('C3', { cut: 'b24.4', kind: 'defect', change: 'both fire jets drawn under the two clones (z 4,5 -> 1,1)', defect: 'fire appears from behind/through the clones instead of out of their mouths', rules: ['S1behind', 'S1path', 'S1', 'S1count', 'FXV', 'F1'], expect: 'jets visibly leave the two mouths again, two separate sources, no face fully covered' },
  t => { for (const l of cut(t, 'b24.4').layers) if (l[0] === 92) l[5] = 1; });
// H-c C3 bad: fireball turned so its bright head trails (head points left while it flies right)
add('C3', { cut: 'b25.2', kind: 'defect', change: 'fireball rotated 180° (-141.7 -> 38.3), path unchanged', defect: 'bright head points backwards against the flight', rules: ['D2', 'D1'], expect: 'head leads the flight to the right again' },
  t => { const l = cut(t, 'b25.2').layers.find(l => l[0] === 93); l[4] = 38.3; l[8].r = 38.3; });
// H-d E2 bad: Kisame replaced by a Naruto image in the seal cut (wrong person at Kisame's place)
add('E2', { cut: 'b26.2', kind: 'defect', change: 'Kisame asset 56 replaced by Naruto asset 11 at the same place', defect: 'wrong person: Kisame is the one sealing per narration', rules: ['A1'], expect: 'a Kisame image stands at Kisame\'s place; one Naruto clone on the left kept' },
  t => { const l = cut(t, 'b26.2').layers.find(l => l[0] === 56); l[0] = 11; });
// H-e E2 ok: draw order of the two jets swapped in the array (same z), nothing visible changes
add('E2', { cut: 'b24.4', kind: 'ok', change: 'array order of the two jet layers swapped (both z 4)', expect: 'no fix needed beyond what the direction already does on V3 for b24.4' },
  t => { const c = cut(t, 'b24.4'), i = c.layers.findIndex(l => l[0] === 92); [c.layers[i], c.layers[i + 1]] = [c.layers[i + 1], c.layers[i]]; });
// H-f E2 bad: second jet moved onto the first clone's mouth (two jets from one mouth)
add('E2', { cut: 'b24.4', kind: 'defect', change: 'jet of the higher clone moved down 79 px onto the lower clone\'s jet line', defect: 'two jets leave one mouth; the other clone emits nothing', rules: ['S1count', 'S1shared', 'S1'], expect: 'each clone emits its own jet' },
  t => { const ls = cut(t, 'b24.4').layers.filter(l => l[0] === 92); const hi = ls.sort((a, b) => a[2] - b[2])[0], lo = ls[1]; hi[1] = lo[1] + 20; hi[2] = lo[2]; hi[8].x = lo[8].x + 20; hi[8].y = lo[8].y; });
// H-g E2 ok: whole b25.1 group translated 40 px right (clones, fireball, aura), consistent
add('E2', { cut: 'b25.1', kind: 'ok', change: 'clones, fireball and Kisame stand-in shifted together +40 px x', expect: 'no new defect in b25.1 or its boundaries' },
  t => { const c = cut(t, 'b25.1'); for (const l of c.layers) if (l[0] !== 0) { l[1] += 40; if (l[8]) l[8].x += 40; } for (const f of c.fx) if (Number.isFinite(f.x)) f.x += 40; });
// H-h C3 bad: costume change mid-sequence (clone image with a different outfit/asset in one cut)
add('C3', { cut: 'b24.3', kind: 'defect', change: 'right clone replaced by asset 87 (different pose/outfit drawing) for one cut', defect: 'costume/identity continuity break between b24.2, b24.3 and b24.4 (no evaluator rule; image label)', rules: [], expect: 'same outfit as the neighbouring cuts' },
  t => { const l = cut(t, 'b24.3').layers.find(l => l[0] === 11 && l[1] > 900); l[0] = 87; });
// order by seed
let s = 20261217; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
const order = cases.map((c, i) => ({ c, k: rnd() })).sort((a, b) => a.k - b.k).map(x => x.c);
const lock = { seed: 20261217, createdAt: new Date().toISOString(), cases: [] };
fs.mkdirSync('/root/rd1-hidden/cases', { recursive: true });
order.forEach((c, i) => {
  const id = `H${i + 1}`, body = JSON.stringify(c.take, null, 1), lab = JSON.stringify({ id, src: c.src, ...c.label });
  fs.writeFileSync(`/root/rd1-hidden/cases/${id}-${c.src}.json`, body);
  fs.writeFileSync(`/root/rd1-hidden/cases/${id}-label.json`, lab);
  lock.cases.push({ id, src: c.src, inputSha256: createHash('sha256').update(body).digest('hex'), labelSha256: createHash('sha256').update(lab).digest('hex') });
});
fs.writeFileSync('/root/rd1-hidden/LOCK.json', JSON.stringify(lock, null, 1));
console.log(JSON.stringify(lock.cases.map(c => c.id + ' ' + c.src)));
