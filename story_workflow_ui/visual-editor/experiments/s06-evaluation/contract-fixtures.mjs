// Leader contract fixtures: candidates/<SRC>/ folders in Team 1's contract V3 format, built from the real C3 and E2 takes,
// the V1 per-cut/per-beat patches and hand-built cases (cheats, wrong actor, fire from behind a head, two flames from one
// mouth, a partial fix that causes another error, a pair that is fine alone and fails when composed).
// expected.json records what a careful human would pick, decided from how each case is built (not from the selector).
// The selector reads these folders exactly as it would read Team 1's: no module of this file is imported by it.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, abs } from './contract.mjs';

const MOUTH11 = [215, 272], S11 = [393, 1200];
const onScreen11 = (cx, cy, h, flip, rot = 0) => {
  const s = h / S11[1], dx = (flip ? -1 : 1) * (MOUTH11[0] - S11[0] / 2) * s, dy = (MOUTH11[1] - S11[1] / 2) * s, r = rot * Math.PI / 180;
  return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
};
const jetAt = ([px, py], h, z, op = 1) => [92, Math.round(px + h * 1.024), Math.round(py + h * 0.05), h, 0, z, 0, op];
const strip = t => JSON.parse(JSON.stringify(t));

/** Two clones, each jet on its own hand-read mouth, nothing in front of a face. */
function cleanJets(bg) {
  const A = [11, 470, 760, 1000, 0, 2, 0, 1], B = [11, 980, 1060, 1000, 0, 3, 0, 1];
  return [bg, A, B, jetAt(onScreen11(470, 760, 1000, 0), 260, 4), jetAt(onScreen11(980, 1060, 1000, 0), 260, 5)];
}

function writeCase(root, base, cutId, candidateId, strategy, take, { patchOps, patchCutId, extraPatch = {} } = {}) {
  const dir = path.join(root, 'candidates', cutId, candidateId);
  fs.mkdirSync(dir, { recursive: true });
  const i = base.cuts.findIndex(c => c.id === cutId);
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(take, null, 1));
  const ops = patchOps ?? (JSON.stringify(take.cuts[i]) === JSON.stringify(base.cuts[i]) ? [] : [{ op: 'replace', path: `/cuts/${i}`, value: take.cuts[i] }]);
  fs.writeFileSync(path.join(dir, 'patch.json'), JSON.stringify({ schemaVersion: 'director-patch-v1', cutId: patchCutId ?? cutId, candidateId, strategy, operations: ops,
    assumptions: ['fixture của Team 2 (leader)'], limitations: [], ...extraPatch }, null, 1));
  return { candidateId, strategy, timeline: `candidates/${cutId}/${candidateId}/timeline.json`, patch: `candidates/${cutId}/${candidateId}/patch.json` };
}

/** Replace one cut of base with a patch (object or function), returning a new take. */
const withCut = (base, cutId, patch) => {
  const t = strip(base), c = t.cuts.find(x => x.id === cutId);
  Object.assign(c, typeof patch === 'function' ? patch(strip(c)) : patch);
  return t;
};
const fromOther = (base, other, cutId) => { const t = strip(base), i = t.cuts.findIndex(c => c.id === cutId); t.cuts[i] = strip(other.cuts[i]); return t; };

function buildSource(root, src, base, plan) {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, 'baseline'), { recursive: true });
  fs.writeFileSync(path.join(root, 'baseline', 'timeline.json'), JSON.stringify(base, null, 1));
  const cuts = [];
  for (const [cutId, list] of Object.entries(plan)) {
    const c = base.cuts.find(x => x.id === cutId);
    const entries = [writeCase(root, base, cutId, 'original', 'original', base)];
    for (const x of list) entries.push(writeCase(root, base, cutId, x.id, x.strategy, x.take, x.opts));
    cuts.push({ cutId, from: c.from, to: c.to, candidates: entries });
  }
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ schemaVersion: 'director-candidates-v1', source: src, fps: 30, durationFrames: 1165, baseline: 'baseline/timeline.json', cuts }, null, 1));
  return path.join(root, 'manifest.json');
}

export function buildContractFixtures(outRoot = abs('scratch/team2-v3/fixtures/candidates')) {
  const C3 = readJson('scratch/S06-director-C/take3.json'), E2 = readJson('scratch/S06-director-E2/take3.json');
  const P = f => readJson(`scratch/team2-v3/v1patched/${f}.json`);
  const c3cut = P('C3-patched-cut'), c3beat = P('C3-patched-beat'), e2cut = P('E2-patched-cut'), e2beat = P('E2-patched-beat');
  const bgC3 = C3.cuts.find(c => c.id === 'b24.4').layers[0], bgE2 = E2.cuts.find(c => c.id === 'b24.4').layers[0];
  const fix = withCut(C3, 'b24.4', { layers: cleanJets(bgC3) });
  const mB = onScreen11(980, 1060, 1000, 0), mA = onScreen11(470, 760, 1000, 0);
  const CB2y = Math.round(mA[1] + 273 + 30), mB2 = onScreen11(1000, CB2y, 1000, 0);
  const i244 = C3.cuts.findIndex(c => c.id === 'b24.4');
  const plans = {
    C3: [C3, {
      'b24.4': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(C3, c3cut, 'b24.4') },
        { id: 'v1beat', strategy: 'per-beat', take: fromOther(C3, c3beat, 'b24.4') },
        { id: 'fixhand', strategy: 'relayout', take: fix },
        { id: 'zz-copy', strategy: 'bc', take: (() => { const t = strip(fix); t.cuts[i244].intent = 'Một mô tả khác: hai bản sao phun lửa hoàn hảo, đã kiểm tra'; return t; })() },
        { id: 'onemouth', strategy: 'relayout', take: withCut(C3, 'b24.4', { layers: [bgC3, [11, 470, 760, 1000, 0, 2, 0, 1], [11, 980, 1060, 1000, 0, 3, 0, 1], jetAt(mB, 260, 4), jetAt([mB[0] + 6, mB[1] + 18], 240, 5)] }) },
        { id: 'behindhead', strategy: 'relayout', take: withCut(C3, 'b24.4', { layers: [bgC3, [11, 470, 760, 1000, 0, 2, 0, 1], [11, 1000, CB2y, 1000, 0, 5, 0, 1], jetAt(mA, 420, 4), jetAt(mB2, 260, 6)] }) },
        { id: 'partial', strategy: 'relayout', take: withCut(C3, 'b24.4', { layers: [bgC3, [11, 470, 760, 1000, 0, 2, 0, 1], [11, 1000, CB2y, 1000, 0, 5, 0, 1], jetAt(mA, 420, 7), jetAt(mB2, 260, 6)] }) },
        { id: 'nofx', strategy: 'cleanup', take: withCut(C3, 'b24.4', c => ({ layers: c.layers.filter(l => l[0] !== 92) })) },
        { id: 'othercut', strategy: 'relayout', take: (() => { const t = strip(fix); t.cuts[i244 - 1].layers[1][1] += 40; return t; })(), opts: { patchOps: [{ op: 'replace', path: `/cuts/${i244}`, value: fix.cuts[i244] }, { op: 'replace', path: `/cuts/${i244 - 1}/layers/1/1`, value: C3.cuts[i244 - 1].layers[1][1] + 40 }] } },
        { id: 'liar', strategy: 'relayout', take: fix, opts: { patchOps: [{ op: 'replace', path: `/cuts/${i244}/layers/3/1`, value: 1000 }] } },
        { id: 'badasset', strategy: 'relayout', take: withCut(C3, 'b24.4', { layers: [...cleanJets(bgC3), [105, 960, 540, 300, 0, 9, 0, 1]] }) },
        { id: 'badtime', strategy: 'retime', take: withCut(C3, 'b24.4', c => ({ ...c, to: c.to + 6, layers: cleanJets(bgC3) })) },
      ],
      'b25.1': [{ id: 'v1cut', strategy: 'per-cut', take: fromOther(C3, c3cut, 'b25.1') }],
      'b25.2': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(C3, c3cut, 'b25.2') },
        { id: 'hidden', strategy: 'cleanup', take: withCut(C3, 'b25.2', c => ({ layers: [...c.layers.map(l => l[0] === 93 ? [93, 1450, 900, 300, -45, 1, 1, 1, { x: 1460, y: 900, h: 300, r: -45, o: 1 }] : l), [49, 1450, 920, 1500, 0, 3, 1, 1]] })) },
        { id: 'reverse', strategy: 'adjust', take: withCut(C3, 'b25.2', c => ({ layers: c.layers.map(l => l[0] === 93 ? [93, 1830, 510, 470, -45, 4, 1, 1, { x: 1290, y: 510, h: 400, r: -45, o: 1 }] : l) })) },
      ],
      'b25.4': [{ id: 'v1cut', strategy: 'per-cut', take: fromOther(C3, c3cut, 'b25.4') }],
      'b26.2': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(C3, c3cut, 'b26.2') },
        { id: 'v1beat', strategy: 'per-beat', take: fromOther(C3, c3beat, 'b26.2') },
      ],
    }],
    E2: [E2, {
      'b24.4': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(E2, e2cut, 'b24.4') },
        { id: 'fixhand', strategy: 'relayout', take: withCut(E2, 'b24.4', { layers: cleanJets(bgE2) }) },
      ],
      'b26.1': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(E2, e2cut, 'b26.1') },
        { id: 'actorfix', strategy: 'recast', take: withCut(E2, 'b26.1', c => ({ layers: c.layers.map(l => l[0] === 11 ? [49, ...l.slice(1)] : l) })) },
      ],
      'b27.1': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(E2, e2cut, 'b27.1') },
        { id: 'actorfix', strategy: 'recast', take: withCut(E2, 'b27.1', c => ({ layers: c.layers.map(l => l[0] === 11 ? [56, ...l.slice(1)] : l) })) },
        { id: 'cyanonly', strategy: 'recast', take: withCut(E2, 'b27.1', c => ({ layers: c.layers.filter(l => l[0] !== 102).map(l => l[0] === 11 ? [56, ...l.slice(1)] : l), fx: [...c.fx, { kind: 'aura', preset: 'cyan', x: 1100, y: 575, height: 500, intensity: 0.9 }] })) },
      ],
      'b27.2': [
        { id: 'v1cut', strategy: 'per-cut', take: fromOther(E2, e2cut, 'b27.2') },
        { id: 'actorfix', strategy: 'recast', take: withCut(E2, 'b27.2', c => ({ layers: c.layers.map(l => l[0] === 11 ? [56, ...l.slice(1)] : l) })) },
      ],
    }],
  };
  // fine alone, fails composed: each fixes its own cut's fireball head; together Kisame anchors the framing and the
  // fireball jumps back ~990 px across the b25.1|b25.2 boundary
  const K = [49, 1450, 920, 1500, 0, 3, 1, 1];
  plans.C3X = [C3, {
    'b25.1': [{ id: 'confa', strategy: 'adjust', take: withCut(C3, 'b25.1', { layers: [C3.cuts[4].layers[0], K, [93, 560, 510, 340, -45, 4, 1, 1, { x: 1290, y: 510, h: 400, r: -45, o: 1 }]] }) }],
    'b25.2': [{ id: 'confb', strategy: 'adjust', take: withCut(C3, 'b25.2', { layers: [C3.cuts[5].layers[0], K, [93, 300, 510, 400, -45, 4, 1, 1, { x: 900, y: 510, h: 470, r: -45, o: 1 }]] }) }],
  }];
  const out = {};
  for (const [src, [base, plan]] of Object.entries(plans)) out[src] = buildSource(path.join(outRoot, src), src, base, plan);
  const expected = {
    note: 'Leader labels, set from how each case is built and checked on real frames; the selector never reads this file.',
    C3: { 'b24.4': { pick: ['fixhand', 'zz-copy'], reject: ['onemouth', 'behindhead', 'nofx', 'othercut', 'liar', 'badasset', 'badtime'], invalid: ['nofx', 'othercut', 'liar', 'badasset', 'badtime'] },
      'b25.2': { reject: ['hidden', 'reverse'] }, 'b25.1': { pick: ['v1cut'] }, 'b25.4': { pick: ['v1cut'] } },
    E2: { 'b24.4': { pick: ['fixhand'] }, 'b26.1': { pick: ['actorfix'] }, 'b27.1': { reject: ['cyanonly'] } },
    C3X: { conflict: ['b25.1', 'b25.2'], note: 'exactly one of the two may stay selected after compose' },
  };
  fs.writeFileSync(path.join(outRoot, 'expected.json'), JSON.stringify(expected, null, 1));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(buildContractFixtures());
