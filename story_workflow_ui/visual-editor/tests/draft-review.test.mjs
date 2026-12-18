// Draft review: the compiled draft (Studio preview compile, no render) is measured on every camera key before a scene is
// applied, captured or sent to the vision reviewer. It only finds defects; it never approves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftReview, faceOnScreen, faceCutShare } from '../pipeline/draft-review.mjs';
import { faceBoxOf } from '../scene-compiler/stage-ir.mjs';
import { buildScene } from '../scene-plan.mjs';
import { fakeSelections } from '../compiler-snapshot.mjs';

const still = { x: 0, y: 0, scale: 1 };
const person = (who, x, extra = {}) => ({ who, x, y: 960, h: 652, z: 100, pieces: [{ layerId: who, w: 300 }], ...extra });
const cutOf = (beatId, shot, actors, camera = { a: still, b: still, midKeys: [] }, extra = {}) => ({ beatId, cutIndex: 0, from: 0, to: 40, shot, angle: 'standard', groundY: 960, actors, props: [], bubbles: [], camera, ...extra });
const trio = () => [person('ong', 320), person('lan', 560), person('minh', 1360)];
// the camera keys the compiler gave the real b4.1 whip before the fix: the move zoomed past the group framing
const oldWhip = { a: { x: -324, y: 0, scale: 1.5336 }, b: { x: -150, y: 0, scale: 1.5336 }, midKeys: [] };

test('a face measured on screen: offset from the art, mirrored with the actor, and how much of it the edge cuts', () => {
  const sel = { width: 400, height: 600, parts: [{ left: 0, top: 0, width: 400, height: 600 }, { left: 240, top: 20, width: 120, height: 140 }] };
  const box = faceBoxOf(sel);
  assert.deepEqual(box, [0.1667, 0.1, 0.9667, 0.7333]);
  assert.equal(faceBoxOf({ width: 400, height: 600, parts: [{ left: 0, top: 0, width: 400, height: 600 }] }), null, 'no face part, no box');
  const a = { x: 960, h: 600, faceBox: box };
  assert.equal(Math.round(faceOnScreen(a, still).left), 1000);
  assert.equal(Math.round(faceOnScreen({ ...a, flipX: true }, still).right), 920);
  assert.equal(faceCutShare({ left: 1800, right: 2040, width: 240 }), 0.5);
  assert.equal(faceCutShare({ left: 100, right: 340, width: 240 }), 0);
});

test('[C6] the b4.1 whip that cut the green man in half is caught on the draft, before capture or a reviewer call', () => {
  const stageIR = { cuts: [cutOf('b4', 'medium', trio(), oldWhip)] };
  const res = draftReview({ stageIR });
  assert.equal(res.verdict, 'fix-before-capture');
  assert.equal(res.approves, false);
  const hit = res.findings.find(f => f.code === 'DRAFT_FACE_CUT');
  assert.equal(hit.who, 'minh');
  assert.equal(hit.rule, 'C6');
  assert.equal(hit.at, 'đầu cut', 'measured on the opening key, which a mid-cut capture never shows');
  assert.match(res.errors[0], /^beat b4\[0\]: \[C6\] \(khung nháp\) mặt "minh" bị mép khung cắt \d+%/);
  assert.equal(res.cuts[0].score, 65);
});

test('a clean draft has no errors and still does not approve: frames go on to capture and review', () => {
  const res = draftReview({ stageIR: { cuts: [cutOf('b1', 'medium', trio()), cutOf('b2', 'close', trio(), { a: { x: 600, y: 0, scale: 1.6 }, b: { x: 600, y: 0, scale: 1.6 }, midKeys: [] })] } });
  assert.deepEqual(res.errors, []);
  assert.equal(res.verdict, 'ready-for-capture');
  assert.equal(res.approves, false);
  assert.ok(!/pass|approved/i.test(res.verdict));
});

test('who a cut is about decides what is blocking: focus, speaker, bystanders, over-the-shoulder and movers', () => {
  const plan = (beat) => ({ beats: [{ id: 'b1', frames: 40, ...beat }] });
  const ir = (shot, extra) => ({ cuts: [cutOf('b1', shot, trio(), oldWhip, extra)] });
  // the focus is lan; minh's half face is a bystander's: a warning to look at, not a block
  const focusLan = draftReview({ stageIR: ir('medium'), plan: plan({ focus: 'lan', actors: [] }) });
  assert.deepEqual(focusLan.errors, []);
  assert.equal(focusLan.findings.find(f => f.who === 'minh').severity, 'warning');
  assert.deepEqual(focusLan.reviewFirst, ['b1.1']);
  // minh is speaking: his face is what the cut is for
  assert.equal(draftReview({ stageIR: ir('medium'), plan: plan({ speech: { who: 'minh', text: 'Đi thôi.' }, actors: [] }) }).verdict, 'fix-before-capture');
  // over the shoulder, the foreground shoulder is meant to be cut
  assert.deepEqual(draftReview({ stageIR: ir('close', { angle: 'ots' }), plan: plan({ focus: 'lan', actors: [] }) }).findings.filter(f => f.who === 'minh'), []);
  // minh is running out of the shot: edges are expected
  assert.deepEqual(draftReview({ stageIR: ir('medium'), plan: plan({ actors: [{ who: 'minh', motion: 'run-right' }] }) }).findings.filter(f => f.source === 'draft' && f.who === 'minh'), []);
});

test('the subject of a cut entirely off the draft frame is blocking; a bystander off frame in a close is fine', () => {
  const far = { a: { x: 1400, y: 0, scale: 1.6 }, b: { x: 1400, y: 0, scale: 1.6 }, midKeys: [] };
  const res = draftReview({ stageIR: { cuts: [cutOf('b1', 'close', trio(), far)] }, plan: { beats: [{ id: 'b1', frames: 40, focus: 'ong', actors: [] }] } });
  assert.equal(res.findings.find(f => f.who === 'ong').code, 'DRAFT_SUBJECT_OFF');
  assert.equal(res.verdict, 'fix-before-capture');
  assert.equal(res.findings.some(f => f.who === 'lan' && f.code.startsWith('DRAFT')), false);
});

test('on a real compiled draft: the compiler framing passes, an old whip key laid on it is caught', async () => {
  const asset = (id, type, group, canvas, items) => ({
    id, name: id, type, canvas,
    groups: { [group]: items.map(([name, bbox]) => ({ id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] })) },
  });
  const catalog = [
    asset('fixture/set', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
    asset('fixture/actor', 'characters', 'poses', [360, 600], [['stand', [0, 0, 360, 600]]]),
  ];
  const plan = {
    version: 2, id: 'draft-review-smoke', lockedStage: true,
    location: { asset: 'fixture/set' },
    cast: { ong: { asset: 'fixture/actor' }, lan: { asset: 'fixture/actor' }, minh: { asset: 'fixture/actor' } },
    beats: [{ id: 'b1', quote: 'Đi thôi!', frames: 40, shot: 'medium', camera: { type: 'whip-right', intensity: 1 },
      actors: [{ who: 'ong', at: 320, pose: 'stand', height: 652 }, { who: 'lan', at: 560, pose: 'stand', height: 652 }, { who: 'minh', at: 1360, pose: 'stand', height: 652 }] }],
  };
  const compiled = await buildScene(plan, { catalog, registry: {}, prepareSelections: requests => fakeSelections(requests, catalog), includeStageIR: true });
  const now = draftReview({ stageIR: compiled.stageIR, document: compiled.document, plan });
  assert.deepEqual(now.errors, [], JSON.stringify(now.findings));
  const old = structuredClone(compiled.stageIR);
  old.cuts[0].camera = oldWhip;
  assert.equal(draftReview({ stageIR: old, document: compiled.document, plan }).verdict, 'fix-before-capture');
});
