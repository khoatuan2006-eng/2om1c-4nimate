// Director check: a close shot on a locked stage is a single (or the pair in focus), read against the person the subject
// looks at (C2). People who only stand there are out of shot, keep their stage place and come back in the next wide.
// Someone who acts in the cut stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildScene } from '../scene-plan.mjs';
import { facesInCamera } from '../scene-compiler/camera.mjs';

const item = (id, name) => ({ id: createHash('sha256').update(id).digest('hex'), name, width: 100, height: 100, bbox: [0, 0, 100, 100] });
const NAMES = ['a', 'b', 'c', 'd'];
const catalog = [
  { id: 'bg', name: 'forest', type: 'backgrounds', collection: 'ev', canvas: [1920, 1080], groups: { layers: [item('bg', 'nền')] } },
  ...NAMES.map(n => ({ id: n, name: n, type: 'characters', collection: 'ev', canvas: [400, 1100], groups: { poses: [item(n + 'p', '站立'), item(n + 'q', '指指点点')], faces: [item(n + 'f', '平静'), item(n + 'g', '惊讶')] } })),
];
const prepareSelections = async rq => Object.fromEntries(Object.entries(rq).map(([k, r]) => {
  const o = catalog.find(c => c.id === r.catalogId); const [w, h] = o.canvas;
  return [k, { name: o.name, type: o.type, width: w, height: h, parts: [{ src: `library-assets/${'a'.repeat(64)}.png`, left: 0, top: 0, width: w, height: h }] }];
}));
const POS = [320, 760, 1160, 1600];
const plan = (beats, { locked = true } = {}) => ({
  version: 1, id: 'close', title: 'close', location: { asset: 'forest' }, persistStage: true,
  ...(locked ? { lockedStage: true, flatCamera: true } : {}),
  cast: Object.fromEntries(NAMES.map(n => [n, { asset: n }])),
  beats: [{ id: 'b0', quote: 'x', frames: 40, shot: 'wide', actors: NAMES.map((n, i) => ({ who: n, at: POS[i], pose: '站立', face: '平静' })) }, ...beats],
});
const cuts = async p => (await buildScene(p, { catalog, prepareSelections, includeStageIR: true })).stageIR.cuts;
const who = cut => cut.actors.map(a => a.who).sort().join('');
const seen = cut => facesInCamera(cut.actors.map(a => [a.who, a.x, a.y, a.h]), cut.camera.b).sort().join('');

test('close single on a locked stage: only the subject and who it looks at, everyone back in place in the next wide', async () => {
  const c = await cuts(plan([
    { id: 'b1', quote: 'y', frames: 40, shot: 'close', focus: 'b', actors: [{ who: 'b', at: 'keep', pose: '站立' }] },
    { id: 'b2', quote: 'z', frames: 40, shot: 'close', focus: 'd', actors: [{ who: 'd', at: 'keep', pose: '站立' }] },
    { id: 'b3', quote: 'w', frames: 40, shot: 'wide', actors: [{ who: 'a', at: 'keep', pose: '站立' }] },
  ]));
  // b looks at a (the first neighbour, as in the wide): a stays at the frame edge, c and d are out
  assert.equal(who(c[1]), 'ab'); assert.equal(seen(c[1]), 'ab');
  // d also looks at a, far away: only d is in frame; c and b used to fill it (camera clamped at the background edge)
  assert.equal(seen(c[2]), 'd'); assert.ok(!who(c[2]).includes('b') && !who(c[2]).includes('c'));
  assert.deepEqual(c[3].actors.map(a => [a.who, a.x]).sort(), c[0].actors.map(a => [a.who, a.x]).sort(), 'the wide after the close-ups keeps every place');
  const flip = (cut, w) => cut.actors.find(a => a.who === w).flipX;
  assert.equal(flip(c[1], 'b'), flip(c[0], 'b'), 'b keeps looking the way it looked in the wide (no flip to the empty side)');
  assert.equal(flip(c[2], 'd'), flip(c[0], 'd'));
});

test('close single keeps a bystander who acts in that cut (new pose or face)', async () => {
  const c = await cuts(plan([
    { id: 'b1', quote: 'y', frames: 40, shot: 'close', focus: 'b', actors: [{ who: 'b', at: 'keep', pose: '站立' }, { who: 'c', at: 'keep', pose: '站立', face: '惊讶' }, { who: 'a', at: 'keep', pose: '站立', face: '平静' }] },
  ]));
  assert.equal(who(c[1]), 'bc', 'c reacts, so c stays (and b, listed first next to c, looks at c); a and d only stand there');
});

test('close on a pair in focus keeps just the pair; the speaker alone keeps who they look at', async () => {
  const c = await cuts(plan([
    { id: 'b1', quote: 'y', frames: 40, shot: 'close', focus: ['b', 'c'], actors: [{ who: 'b', at: 'keep', pose: '站立' }, { who: 'c', at: 'keep', pose: '站立' }] },
    { id: 'b2', quote: '"Đi thôi."', frames: 40, shot: 'close', speech: { who: 'c', text: 'Đi thôi.' }, actors: [{ who: 'c', at: 'keep', pose: '站立' }] },
  ]));
  assert.equal(who(c[1]), 'bc');
  assert.equal(who(c[2]), 'ac');
});

test('unlocked stage and medium shots are unchanged: everyone is carried', async () => {
  const u = await cuts(plan([{ id: 'b1', quote: 'y', frames: 40, shot: 'close', focus: 'b', actors: [{ who: 'b', at: 'keep', pose: '站立' }] }], { locked: false }));
  assert.equal(who(u[1]), 'abcd');
  const m = await cuts(plan([{ id: 'b1', quote: 'y', frames: 40, shot: 'medium', focus: 'b', actors: [{ who: 'b', at: 'keep', pose: '站立' }] }]));
  assert.equal(who(m[1]), 'abcd');
});
