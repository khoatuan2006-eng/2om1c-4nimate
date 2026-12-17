import fs from 'node:fs';
const E = '/home/claude/2om1c-4nimate/story_workflow_ui/visual-editor/experiments/rd-s06-team1/shared/';
const { grade, compare, readJson, SOURCES } = await import(E + 'common.mjs');
const { captureFrames, closeCapture } = await import(E + 'capture.mjs');
const out = {};
for (const f of fs.readdirSync('/root/rd1-hidden/cases').filter(f => f.endsWith('-label.json')).sort()) {
  const L = JSON.parse(fs.readFileSync('/root/rd1-hidden/cases/' + f)); const take = JSON.parse(fs.readFileSync(`/root/rd1-hidden/cases/${L.id}-${L.src}.json`));
  const v3 = await grade(readJson(SOURCES[L.src].v3)), g = await grade(take), c = compare(v3, g);
  const cut = take.cuts.find(x => x.id === L.cut), mid = Math.floor((cut.from + cut.to) / 2);
  await captureFrames(take, [mid], { outDir: '/root/rd1-hidden/shots/' + L.id, workDir: 'scratch/rd-s06-team1/cache/leader-hidden/render' });
  out[L.id] = { src: L.src, cut: L.cut, kind: L.kind, mid, inputVsV3: c };
  console.log(L.id, L.src, L.cut, L.kind, 'new:', c.new.join(' '), 'fixed:', c.fixed.join(' '));
}
fs.writeFileSync('/root/rd1-hidden/input-check.json', JSON.stringify(out, null, 1));
await closeCapture();
