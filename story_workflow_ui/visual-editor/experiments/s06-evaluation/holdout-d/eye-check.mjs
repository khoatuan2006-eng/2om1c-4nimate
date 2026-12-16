// Eye-check renders for the holdout (render.mjs only). Writes boards to scratch/team2-v3/holdout-d/eye/.
// usage: node eye-check.mjs cases [filter]   |   node eye-check.mjs selection [SRC/cut]
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { renderTake, makeBoard, closeCaptureBrowser } from '../render.mjs';
import { ROOT } from '../contract.mjs';
const OUT = resolve(ROOT, 'scratch/team2-v3/holdout-d'), workDir = join(OUT, 'cache');
const tpl = JSON.parse(fs.readFileSync(resolve(ROOT, 'scratch/S06-director-C/take3-preview.json'), 'utf8'));
const shots = Object.fromEntries(tpl.scenes[0].shots.map(s => [s.label, s]));
const frames3 = id => { const s = shots[id]; return [s.from, Math.floor((s.from + s.to) / 2), s.to - 1]; };
const [mode, filter = ''] = process.argv.slice(2);
const jobs = [];
if (mode === 'cases') {
  for (const l of JSON.parse(fs.readFileSync(join(OUT, 'labels.json'), 'utf8'))) {
    if (filter && !l.caseId.includes(filter) && !l.cutIds.join().includes(filter) && l.family !== filter) continue;
    jobs.push({ tag: `${l.caseId} ${l.base} ${l.family}/${l.label}`, file: join(OUT, 'cases', l.caseId, 'timeline.json'), frames: l.cutIds.flatMap(frames3), dir: l.caseId });
  }
} else {
  for (const src of ['HC3', 'HE2']) {
    const m = JSON.parse(fs.readFileSync(join(OUT, 'candidates', src, 'manifest.json'), 'utf8'));
    for (const c of m.cuts) {
      if (filter && filter !== `${src}/${c.cutId}`) continue;
      for (const cd of c.candidates) {
        const fr = [shots[c.cutId].from, Math.floor((shots[c.cutId].from + shots[c.cutId].to) / 2), shots[c.cutId].to - 1];
        jobs.push({ tag: `${src} ${c.cutId} ${cd.candidateId}`, file: join(OUT, 'candidates', src, cd.timeline), frames: fr, dir: `${src}-${c.cutId}-${cd.candidateId}` });
      }
    }
  }
}
const files = [], labels = [];
for (const j of jobs) {
  const take = JSON.parse(fs.readFileSync(j.file, 'utf8'));
  try {
    const out = await renderTake(take, j.frames, { outDir: join(OUT, 'eye', mode, j.dir), workDir, keepBrowser: true });
    out.forEach((f, i) => { files.push(f); labels.push(`${j.tag} @${j.frames[i]}`); });
  } catch (e) { console.log('skip', j.tag, String(e.message).slice(0, 80)); }
}
await closeCaptureBrowser();
const per = 12, safe = (filter || 'all').replace(/[^a-z0-9.]+/gi, '_');
for (let i = 0; i < files.length; i += per) {
  const b = join(OUT, 'eye', `${mode}-${safe}-${i / per}.jpg`);
  await makeBoard(files.slice(i, i + per), labels.slice(i, i + per), b, { cols: 3, w: 560 });
  console.log(b);
}
