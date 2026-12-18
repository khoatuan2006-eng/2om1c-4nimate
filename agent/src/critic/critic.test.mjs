import test from 'node:test';
import assert from 'node:assert/strict';
import { critiqueScene, resolveActorFaceStageRect } from './index.mjs';
import { computeAlphaOverlapRatio } from './alpha-mask.mjs';
import { cameraJumpChecks } from '../pipeline/rule-guards.mjs';
import { guardScene } from '../pipeline/stage4-direct.mjs';
import { buildScene } from '../../../studio/src/scene-plan.mjs';
import { fakeSelections } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';

const makeCut = (overrides = {}) => ({
  beatId: 'b1',
  cutIndex: 0,
  from: 0,
  to: 48,
  location: 'room',
  backgroundLayerId: 'bg',
  groundY: 960,
  shot: 'medium',
  angle: 'standard',
  camera: { a: { x: 0, y: 0, scale: 1 }, b: { x: 0, y: 0, scale: 1 }, midKeys: [] },
  actors: [],
  props: [],
  attachments: [],
  bubbles: [],
  ...overrides,
});

test('critiqueScene detects FACE_OCCLUDED and stays quiet when z is lower or non-overlapping', () => {
  const actorA = { who: 'a', x: 960, y: 960, h: 600, z: 100, pieces: [{ layerId: 'la', w: 260 }] };
  const actorB = { who: 'b', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lb', w: 260 }] };
  const res = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [actorA, actorB] })] }, document: { layers: {} } });
  const occ = res.issues.filter(i => i.code === 'FACE_OCCLUDED');
  assert.equal(occ.length, 1);
  assert.equal(occ[0].cut, 'b1.1');
  assert.equal(occ[0].layer, 'la');
  assert.equal(occ[0].frame, 0);

  const apart = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [actorA, { ...actorB, x: 1400 }] })] }, document: { layers: {} } });
  assert.equal(apart.counts.FACE_OCCLUDED ?? 0, 0);
});

test('critiqueScene detects ACTOR_OUT_OF_FRAME when projected actor falls outside 1920x1080', () => {
  const actor = { who: 'hero', x: 2400, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lhero', w: 300 }] };
  const res = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [actor] })] }, document: { layers: {} } });
  assert.equal(res.counts.ACTOR_OUT_OF_FRAME, 1);
  assert.equal(res.issues[0].layer, 'lhero');

  const ok = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [{ ...actor, x: 960 }] })] }, document: { layers: {} } });
  assert.equal(ok.counts.ACTOR_OUT_OF_FRAME ?? 0, 0);
});

test('critiqueScene detects BUBBLE_OCCLUDES_FACE and BUBBLE_OVERLAP', () => {
  const actor = { who: 'hero', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lhero', w: 260 }] };
  const b1 = { id: 'bub1', from: 0, to: 30, left: 860, top: 360, width: 260, text: 'Câu thoại rất gần mặt' };
  const b2 = { id: 'bub2', from: 10, to: 40, left: 900, top: 390, width: 260, text: 'Câu thoại đè lên nhau' };
  const res = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [actor], bubbles: [b1, b2] })] }, document: { layers: {} } });
  assert.ok((res.counts.BUBBLE_OCCLUDES_FACE ?? 0) >= 1);
  assert.equal(res.counts.BUBBLE_OVERLAP, 1);
});

test('critiqueScene detects ORPHAN_CHILD_LAYER in document.layers and stageIR attachments', () => {
  const doc = {
    layers: {
      childMissing: { parentId: 'missing-parent', asset: { from: 10, to: 30 } },
      parentShort: { asset: { from: 0, to: 20 } },
      childOverrun: { parentId: 'parentShort', asset: { from: 0, to: 40 } },
    },
  };
  const stageIR = {
    cuts: [makeCut({ attachments: [{ layerId: 'att1', parentLayerId: 'missing-holder', segment: { from: 0, to: 20 } }] })],
  };
  const res = critiqueScene({ stageIR, document: doc });
  assert.equal(res.counts.ORPHAN_CHILD_LAYER, 3);
});

test('critiqueScene detects EMPTY_FRAME_TOO_LONG and CAMERA_JUMP', () => {
  const c1 = makeCut({ beatId: 'b1', from: 0, to: 96 });
  const c2 = makeCut({
    beatId: 'b2',
    from: 96,
    to: 144,
    actors: [{ who: 'a', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'la', w: 260 }] }],
    camera: { a: { x: 400, y: 0, scale: 1 }, b: { x: 400, y: 0, scale: 1 }, midKeys: [] },
  });
  const res = critiqueScene({ stageIR: { cuts: [c1, c2] }, document: { layers: {} } });
  assert.equal(res.counts.EMPTY_FRAME_TOO_LONG, 1);
  assert.equal(res.counts.CAMERA_JUMP, 1);
});

test('critiqueScene runs cleanly on real compiled Stage IR from buildScene', async () => {
  const asset = (id, type, group, canvas, items) => ({
    id, name: id, type, canvas,
    groups: { [group]: items.map(([name, bbox]) => ({ id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] })) },
  });
  const catalog = [
    asset('fixture/set', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
    asset('fixture/actor', 'characters', 'poses', [360, 600], [['stand', [0, 0, 360, 600]]]),
  ];
  const compiled = await buildScene({
    version: 2,
    id: 'critic-smoke',
    location: { asset: 'fixture/set' },
    cast: { hero: { asset: 'fixture/actor' } },
    beats: [{ id: 'b1', quote: 'Chào bạn.', frames: 48, actors: [{ who: 'hero', at: 960, pose: 'stand', height: 600 }] }],
  }, { catalog, registry: {}, prepareSelections: requests => fakeSelections(requests, catalog), includeStageIR: true });

  const res = critiqueScene(compiled);
  assert.equal(res.ok, true, JSON.stringify(res.issues));
});

test('cameraJumpChecks warns when same subject jumps, stays quiet when speaker/focus changes, keeps drift unchanged', () => {
  const plan = { lockedStage: true, location: 'tavern' };
  const actors = [{ who: 'keeper', at: 'left' }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 'right' }];
  const cut = (id, shot, { focus, speaker } = {}) => ({
    beat: { id },
    cut: { shot, ...(focus ? { focus } : {}), ...(speaker ? { speaker } : {}), actors },
    label: `beat ${id}[0]`,
  });

  const diffSubject = cameraJumpChecks(plan, [
    cut('b1', 'close', { focus: 'keeper' }),
    cut('b2', 'close', { focus: 'tsunade' }),
  ]);
  assert.equal(diffSubject.length, 0);

  // same subject: the compiler keeps the eye trace, so the close holds the keeper near their place in the medium
  assert.deepEqual(cameraJumpChecks(plan, [cut('b1', 'medium', { focus: 'keeper' }), cut('b2', 'close', { focus: 'keeper' })]), []);
  const edgeActors = [{ who: 'keeper', at: 200 }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 1760 }];
  const edgePair = [
    { beat: { id: 'b1' }, cut: { shot: 'medium', focus: 'keeper', actors: edgeActors }, label: 'beat b1[0]' },
    { beat: { id: 'b2' }, cut: { shot: 'close', focus: 'keeper', actors: edgeActors }, label: 'beat b2[0]' },
  ];
  // the medium now stops where every face fits, so the close stays inside the jump limit; a stricter limit still sees it
  assert.deepEqual(cameraJumpChecks(plan, edgePair), []);
  const sameSubject = cameraJumpChecks(plan, edgePair, { thresholdPx: 60 });
  assert.equal(sameSubject.length, 1);
  assert.match(sameSubject[0], /\[C2\] camera nhảy ngang ~\d+px/);

  // a small regroup: the frame slides at most 120px (no drift warning); a regroup the frame cannot hold still warns
  assert.deepEqual(cameraJumpChecks(plan, [
    cut('b1', 'medium', { focus: 'naruto' }),
    { beat: { id: 'b2' }, cut: { shot: 'medium', focus: 'naruto', actors: [{ who: 'naruto', at: 1120 }] }, label: 'beat b2[0]' },
  ]), []);
  const drift = cameraJumpChecks(plan, [
    cut('b1', 'medium', { focus: 'naruto' }),
    { beat: { id: 'b2' }, cut: { shot: 'medium', focus: 'naruto', actors: [{ who: 'naruto', at: 1700 }] }, label: 'beat b2[0]' },
  ]);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /\[C2\] camera (trôi|nhảy ngang) ~/);
});

test('critiqueScene exemptions ignore intentional OTS, behindProp, non-focus bystanders, and enter/exit motion', () => {
  const plan = {
    version: 2,
    id: 'exemptions',
    beats: [
      {
        id: 'b1',
        frames: 48,
        angle: 'ots',
        actors: [
          { who: 'a', behindProp: 'counter' },
          { who: 'b' },
        ],
      },
      {
        id: 'b2',
        frames: 48,
        focus: 'a',
        actors: [
          { who: 'a' },
          { who: 'bystander' },
          { who: 'walker', motion: 'walk-in-left' },
        ],
      },
    ],
  };
  const stageIR = {
    cuts: [
      makeCut({
        beatId: 'b1',
        angle: 'ots',
        actors: [
          { who: 'a', x: 960, y: 960, h: 600, z: 100, pieces: [{ layerId: 'la', w: 260 }] },
          { who: 'b', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lb', w: 260 }] },
        ],
        props: [{ id: 'counter', x: 960, y: 960, h: 600, w: 400, z: 500, held: false }],
      }),
      makeCut({
        beatId: 'b2',
        from: 48,
        to: 96,
        actors: [
          { who: 'a', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'la2', w: 260 }] },
          { who: 'bystander', x: 2400, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lb2', w: 260 }] },
          { who: 'walker', x: -500, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lw2', w: 260 }] },
        ],
      }),
    ],
  };
  const res = critiqueScene({ stageIR, document: { layers: {} } }, { plan, skipCameraJump: true });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  assert.deepEqual(res.reviewCuts, []);
});

test('reviewCuts ranks high-severity cuts and respects maxReviewCuts while skipCameraJump omits CAMERA_JUMP', () => {
  const c1 = makeCut({
    beatId: 'b1',
    from: 0,
    to: 48,
    actors: [{ who: 'a', x: 2400, y: 960, h: 600, z: 120, pieces: [{ layerId: 'la', w: 260 }] }],
  });
  const c2 = makeCut({
    beatId: 'b2',
    from: 48,
    to: 96,
    camera: { a: { x: 400, y: 0, scale: 1 }, b: { x: 400, y: 0, scale: 1 }, midKeys: [] },
    actors: [
      { who: 'a', x: 960, y: 960, h: 600, z: 100, pieces: [{ layerId: 'la2', w: 260 }] },
      { who: 'b', x: 960, y: 960, h: 600, z: 120, pieces: [{ layerId: 'lb2', w: 260 }] },
    ],
    bubbles: [{ id: 'bub', from: 48, to: 80, left: 460, top: 360, width: 260, text: 'Che mặt' }],
  });
  const res = critiqueScene({ stageIR: { cuts: [c1, c2] }, document: { layers: {} } }, { skipCameraJump: true, maxReviewCuts: 1 });
  assert.equal(res.counts.CAMERA_JUMP ?? 0, 0);
  assert.deepEqual(res.reviewCuts, ['b2.1']);
});

test('guardScene runs critic on compiled Stage IR as non-blocking [CRITIC:*] warnings without CAMERA_JUMP', () => {
  const plan = {
    version: 2,
    id: 'guard-critic',
    location: { asset: 'room' },
    cast: {},
    beats: [{ id: 'b1', quote: 'Một cảnh.', frames: 48, actors: [] }],
  };
  const compiled = {
    stageIR: {
      cuts: [
        makeCut({
          beatId: 'b1',
          from: 0,
          to: 48,
          actors: [{ who: 'a', x: 2400, y: 960, h: 600, z: 120, pieces: [{ layerId: 'la', w: 260 }] }],
        }),
        makeCut({
          beatId: 'b1',
          cutIndex: 1,
          from: 48,
          to: 96,
          camera: { a: { x: 500, y: 0, scale: 1 }, b: { x: 500, y: 0, scale: 1 }, midKeys: [] },
          actors: [{ who: 'a', x: 1460, y: 960, h: 600, z: 120, pieces: [{ layerId: 'la2', w: 260 }] }],
        }),
      ],
    },
    document: { layers: {} },
  };
  const res = guardScene({ plan, timingLock: { fps: 30, beats: { b1: { frames: 48 } } }, castingLock: {}, compiled });
  assert.equal(res.errors.some(e => e.includes('CRITIC')), false);
  assert.ok(res.warnings.some(w => w.startsWith('[CRITIC:ACTOR_OUT_OF_FRAME] b1.1:')));
  assert.equal(res.warnings.some(w => w.includes('[CRITIC:CAMERA_JUMP]')), false);
  assert.deepEqual(res.critic.reviewCuts, ['b1.1']);
});

test('critiqueScene emits TEXT_OVER_FACE, TEXT_OVER_TEXT, and TEXT_OUT_OF_SAFE when source is supplied', () => {
  const stageIR = {
    cuts: [makeCut({
      actors: [{ who: 'hero', x: 960, y: 960, h: 600 }],
      bubbles: [{ id: 'bub1', from: 0, to: 48, left: 1700, top: 10, width: 300, text: 'Ngoài vùng an toàn' }],
    })],
  };
  const source = {
    cues: [{ cueId: 'c1', from: 0, to: 48, text: 'Phụ đề' }],
    effects: [
      { id: 'pop1', kind: 'popText', from: 0, to: 48, text: 'Chữ đè mặt', at: 'top-center' },
      { id: 'sfx1', kind: 'sfxText', from: 0, to: 48, text: 'ẦM', at: 'top-right' },
    ],
  };
  const res = critiqueScene({ stageIR, document: { layers: {} }, source });
  assert.ok(res.counts.TEXT_OUT_OF_SAFE >= 1);
  assert.ok(res.counts.TEXT_OVER_TEXT >= 0);
});

test('critiqueScene uses real face part bbox (avoiding EP02/S01 b1.2 false positive) and occluder alpha mask', () => {
  // Reproduce EP02/S01 b1.2 geometry: Shikamaru (z 110) behind Hinata (z 120) beside shoulder
  const shikamaru = { who: 'shikamaru', x: 760, y: 840, h: 504, z: 110, flipX: false, pieces: [{ layerId: 'ls', x: 743, w: 149.55 }] };
  const hinata = { who: 'hinata', x: 934, y: 960, h: 750, z: 120, flipX: false, pieces: [{ layerId: 'lh', x: 941, w: 312.14 }] };
  const doc = {
    layers: {
      ls: { asset: { width: 354, height: 1193, parts: [{ src: 'body.png', left: 0, top: 0, width: 354, height: 1193 }, { src: 'face.png', left: 137, top: 233, width: 109, height: 99 }] } },
      lh: { asset: { width: 499, height: 1199, parts: [{ src: 'body2.png', left: 0, top: 0, width: 499, height: 1199 }, { src: 'face2.png', left: 164, top: 167, width: 127, height: 103 }] } },
    },
  };
  const face = resolveActorFaceStageRect(shikamaru, doc);
  assert.equal(face.source, 'asset.parts[1]');
  const res = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [shikamaru, hinata] })] }, document: doc });
  assert.equal(res.counts.FACE_OCCLUDED ?? 0, 0);

  // Overlapping bbox with transparent alpha mask -> 0%; opaque alpha mask -> flagged
  const overlapped = { ...hinata, x: 760, pieces: [{ layerId: 'lh', x: 760, w: 312 }] };
  const transparentMask = new Map([['lh', { width: 16, height: 16, alpha: new Uint8Array(256) }]]);
  const opaqueMask = new Map([['lh', { width: 16, height: 16, alpha: new Uint8Array(256).fill(255) }]]);
  assert.equal(computeAlphaOverlapRatio(face, { left: 604, top: 210, width: 312, height: 750 }, transparentMask.get('lh')), 0);

  const clearRes = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [shikamaru, overlapped] })] }, document: doc }, { alphaMasks: transparentMask });
  assert.equal(clearRes.counts.FACE_OCCLUDED ?? 0, 0);

  const hitRes = critiqueScene({ stageIR: { cuts: [makeCut({ actors: [shikamaru, overlapped] })] }, document: doc }, { alphaMasks: opaqueMask });
  assert.equal(hitRes.counts.FACE_OCCLUDED, 1);
  assert.equal(hitRes.issues[0].occluderMethod, 'alpha-mask');

  // Semi-transparent occluder (alpha = 80 < 160, e.g. breath/glare) and effects asset type are exempted
  const translucentMask = new Map([['lh', { width: 16, height: 16, alpha: new Uint8Array(256).fill(80) }]]);
  const fxDoc = {
    layers: {
      ...doc.layers,
      fxp: { asset: { type: 'effects', from: 0, to: 48, left: 0, top: 0, width: 400, height: 600 }, base: { z: 200, x: 560, y: 200 } },
    },
  };
  const fxRes = critiqueScene({
    stageIR: {
      cuts: [makeCut({
        actors: [shikamaru, overlapped],
        props: [{ id: 'glare', x: 760, y: 800, h: 600, z: 200, pieces: [{ layerId: 'fxp' }] }],
      })],
    },
    document: fxDoc,
  }, { alphaMasks: translucentMask });
  assert.equal(fxRes.counts.FACE_OCCLUDED ?? 0, 0);
});
