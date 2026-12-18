import assert from 'node:assert/strict';
import test from 'node:test';
import { angleFraming } from '../scene-compiler/camera.mjs';
import { actorLayout } from '../scene-compiler/acting.mjs';
import { emitSpeechPanels } from '../scene-compiler/dialogue.mjs';
import { attachPoint } from '../scene-compiler/attachment.mjs';
import { createStageState, enterSegment } from '../scene-compiler/context.mjs';
import { CUT_FX } from '../scene-compiler/fx.mjs';
import { DEFAULT_STAGE, Z } from '../scene-compiler/constants.mjs';
import { applyLayerPasses } from '../scene-compiler/layering.mjs';
import { applyActorMotion, motionEndX } from '../scene-compiler/motions.mjs';
import { clipBehindProps } from '../scene-compiler/props.mjs';
import { emitCutPolish } from '../scene-compiler/polish.mjs';
import { resolveStagePositions } from '../scene-compiler/placement.mjs';

test('Camera keeps the OTS shoulder across from the speaker', () => {
  const positions = new Map([['speaker', 680], ['peer', 1240]]);
  const cut = {
    primaryWho: 'speaker', cutAngle: 'ots', otsShoulderWho: 'peer',
    actorEntries: [{ actor: { who: 'speaker' } }], beatPositions: positions, flipPositions: positions,
  };
  assert.deepEqual(angleFraming(cut, { lastActorX: positions }), {
    camOffset: { scale: 1.22, x: -135, y: -22 }, otsShoulderSide: 'right',
    primaryFacesRight: true, primaryOnRight: false,
  });
});

test('Dialogue anchors a speaker at the right edge within the safe area', () => {
  const ctx = { plan: { cast: { speaker: {} } }, panels: [], bubbleSideByLayer: new Map() };
  emitSpeechPanels(ctx, { beat: { id: 'b' }, beatFrom: 0, beatTo: 40 }, {
    spec: { who: 'speaker', text: 'Over here!' }, windowFrom: 0, windowTo: 40, idPrefix: 'b', seedBase: 0,
    stages: [{
      cut: {}, from: 0, to: 40, cutPropPlacements: [],
      cutActorLayers: [{ who: 'speaker', layer: 'speaker-layer', x: 1900, y: 970, h: 650 }],
    }],
  });
  const [panel] = ctx.panels;
  assert.equal(panel.speakerLayerId, 'speaker-layer');
  assert.equal(panel.noTail, false);
  assert.ok(panel.left >= 64 && panel.left + panel.width <= 1856);
  assert.equal(ctx.bubbleSideByLayer.get('speaker-layer'), 'left');
});

test('Attachment mirrors the horizontal anchor and authored offset', () => {
  const ctx = { planWarnings: [] };
  const p = { attach: { who: 'speaker', point: 'eye', dx: 12, dy: -8 } };
  const holder = { x: 800, placeX: 810, y: 1000, h: 600, pieces: [{ use: { asset: 'fixture-actor', pose: 'fixture-pose' } }] };
  const point = flipX => attachPoint(ctx, { cutLabel: 'b' }, { p, pKey: 'prop', h: 40, holder: { ...holder, flipX } });
  assert.deepEqual(point(false), { x: 833, y: 532, anchor: { x: 821, y: 520, estimated: true } });
  assert.deepEqual(point(true), { x: 767, y: 532, anchor: { x: 779, y: 520, estimated: true } });
  assert.equal(ctx.planWarnings.length, 2);
});

test('Props report clipped pieces to Polish, which omits their contact shadows', () => {
  const ctx = { plan: { id: 'fixture' }, polish: [], planWarnings: [] };
  const c = {
    ci: 0, propPolish: [], cutPropPlacements: [{ id: 'table', h: 300, y: 1000 }],
    cutActorLayers: [{ who: 'speaker', y: 1000, h: 600, behindProp: { prop: 'table', margin: 0 }, pieces: [{ layer: 'speaker-layer', name: 'pose', from: 0, to: 40 }] }],
    actorPolish: [{ kind: 'contactShadow', layerId: 'speaker-layer' }, { kind: 'contactShadow', layerId: 'peer' }],
  };
  const clipped = clipBehindProps(ctx, { beat: { id: 'b' } }, c);
  emitCutPolish(ctx, c, clipped);
  assert.deepEqual(ctx.polish, [
    { kind: 'contactShadow', layerId: 'peer' },
    { id: 'fixture-b-c0-clip-speaker-pose', kind: 'actorClip', layerId: 'speaker-layer', clipBottomPct: 50, from: 0, to: 40, z: Z.POLISH },
  ]);
});

test('Blocking assigns ordered positions inside the walkable stage', () => {
  const stage = { ...DEFAULT_STAGE, walkableX: [200, 1720], forbiddenZones: [{ xMin: 850, xMax: 1070 }] };
  const results = resolveStagePositions([
    { actor: { who: 'a' }, rawX: 450, effDepth: 'mid' },
    { actor: { who: 'b' }, rawX: 960, effDepth: 'mid' },
  ], stage, [], 'fixture');
  assert.ok(results.get('a') < results.get('b'));
  assert.ok(results.get('b') <= 850 || results.get('b') >= 1070);
});

test('Context keeps marks within one background and resets the stage on a new background', () => {
  const stage = createStageState();
  enterSegment(stage, { layerId: 'bg-a' });
  stage.lastActorX.set('actor', 500);
  stage.stageProps.set('table', {});
  enterSegment(stage, { layerId: 'bg-a' });
  assert.equal(stage.lastActorX.get('actor'), 500);
  assert.ok(stage.stageProps.has('table'));
  enterSegment(stage, { layerId: 'bg-b' });
  assert.deepEqual(stage, { ...createStageState(), lastSegKey: 'bg-b' });
});

test('Acting keeps the locked mark and records the exit position of a motion', () => {
  const stage = createStageState(), positions = new Map([['actor', 1100]]);
  const ctx = { plan: { cast: { actor: {} } }, registry: {}, layerOf: (from, name) => `${from}/${name}`, stage };
  const layout = actorLayout(ctx, { bi: 0, beat: {} }, {
    cut: { shot: 'close' }, ci: 0, from: 0, S: DEFAULT_STAGE, locked: true, stableStage: true,
    cutAngle: 'standard', primaryWho: 'actor', beatPositions: positions, flipPositions: positions, height: 700,
  }, {
    actor: { who: 'actor', look: 'left', motion: 'dash-left' },
    use: { asset: 'fixture', pose: 'stand' }, effDepth: 'near',
  });
  assert.equal(layout.x, 1100);
  assert.equal(layout.framing, 'full');
  assert.equal(layout.flipX, true);
  assert.equal(stage.lastActorX.get('actor'), 880);
});

test('Motion lands at the predicted mark and emits keys inside the cut window', () => {
  const layer = { base: { x: 1100 } }, motion = { type: 'dash-left', distance: 120 };
  applyActorMotion(layer, motion, 10, 30, true, 1100);
  assert.deepEqual(layer.keys.x, [
    { frame: 10, value: 1100, easing: 'smooth' },
    { frame: 24, value: 980, easing: 'smooth' },
  ]);
  assert.equal(layer.keys.x.at(-1).value, motionEndX(1100, motion, true));
});

test('Layering applies tilt and hides the helper layer independently', () => {
  const document = { layers: { actor: { base: { opacity: 1 } }, eye: {} } };
  applyLayerPasses({
    actorTilts: [{ layer: 'actor', rotation: 8 }], hiddenEyeLayers: ['eye'],
    actorMotions: [], attachments: [], propEnters: [], propMotions: [], bgSegments: [],
  }, document);
  assert.deepEqual(document.layers, { actor: { base: { opacity: 1, rotation: 8 } }, eye: { base: { opacity: 0 } } });
});

// Synthetic snapshots of the emitted overlay shape. Each case exercises one registered emitter in isolation.
const fxFixtures = {
  signatureFx: [{ signatureFx: 'sharingan' }, 'signatureFx', 'FX_SIGNATURE', { who: 'a', x: 820, y: 432 }],
  mediaClips: [{ clips: [{ src: '/fixture.gif', mode: 'overlay', at: 3 }] }, 'mediaClip', 'FX_MEDIA_OVERLAY', { from: 13, isGif: true, blendMode: 'screen', muted: true }],
  depthOfField: [{ dof: 'strong' }, 'dof', 'FX_DOF', { blur: 7, dim: 0.85, actorLayerIds: ['a', 'b'] }],
  focusRack: [{ focusRack: { from: ['a'], to: ['b'] } }, 'focusRack', 'FX_FOCUS_RACK', { fromLayerIds: ['a'], toLayerIds: ['b'], rackFrom: 35, rackTo: 53 }],
  foreground: [{ foreground: 'leaves-edge' }, 'foreground', 'FX_FOREGROUND', { bgLayerId: 'bg', opacity: 0.9 }],
  eyeCut: [{ eyeCut: { who: 'a', face: 'eye' } }, 'eyeCut', 'FX_EYE_CUT', { layerId: '30/b0c0-eye-a', actorX: 820, from: 30, to: 54 }],
  reactionCorner: [{ reactionCorner: { who: 'b', label: ' ! ' } }, 'reactionCorner', 'FX_REACTION_CORNER', { layerId: '23/b0c0-rc-b', corner: 'top-right', label: '!', from: 23, to: 59 }],
  portalGlow: [{ portalGlow: true }, 'portalGlow', 'FX_PORTAL_GLOW', { size: 620 }],
  swarm: [{ swarm: { who: 'a', mode: 'burst', layer: 'behind', targets: [[10, 20]] } }, 'swarm', 'FX_SWARM_BEHIND', { x: 820, y: 618, targets: [[30, 20]], size: 1.25 }],
  halftone: [{ halftone: true }, 'halftone', 'FX_HALFTONE', { opacity: 0.38 }],
  mood: [{ mood: 'tension' }, 'mood', 'FX_MOOD', { preset: 'tension' }],
  backdrop: [{ backdrop: 'speed-blue' }, 'backdrop', 'BACKDROP', { preset: 'speed-blue' }],
  mangaPanels: [{ mangaPanels: [{ who: 'a', atRatio: 0.2, durationFrames: 20 }] }, 'mangaPanel', 'FX_MANGA_PANEL_BASE', { layerId: '20/b0c0-mp0-a', side: 'left', enter: 'slam-left', from: 20, to: 40 }],
  hitstop: [{ hitstop: true }, 'hitstop', 'FX_HITSTOP', { hitFrames: 3, from: 23, to: 38 }],
  popText: [{ popText: { text: 'Go!', frames: 20 } }, 'popText', 'FX_POP_TEXT', { text: 'Go!', to: 30 }],
  lottieFx: [{ lottieFx: 'burst' }, 'lottieFx', 'FX_LOTTIE', { to: 34 }],
  lighting: [{ lighting: { type: 'spotlight', x: 100, radius: 200 } }, 'lighting', 'FX_LIGHTING', { x: 120, radius: 250 }],
  particles: [{ particles: 'rain' }, 'particles', 'FX_WEATHER_PARTICLES', { preset: 'rain' }],
  filmBurn: [{ filmBurn: true }, 'filmBurn', 'FX_FILM_BURN', { preset: 'warm', opacity: 0.82 }],
  speedLines: [{ lines: 'radial' }, 'lines', 'FX_SPEED_LINES', { preset: 'radial' }],
  lightning: [{ lightning: { frames: 8 } }, 'lightning', 'FX_LIGHTNING', { to: 18 }],
  impact: [{ impact: { at: 12 } }, 'impact', 'FX_IMPACT', { from: 22, to: 32 }],
  letterbox: [{ letterbox: { hold: true } }, 'letterbox', 'FX_LETTERBOX', { height: 8, hold: true }],
  splitPanel: [{ splitPanel: { jagged: true } }, 'splitPanel', 'FX_SPLIT_PANEL', { slant: 9, jagged: true }],
  sfxText: [{ sfxText: { text: 'Bang', start: 2 } }, 'sfxText', 'FX_SFX_TEXT', { from: 12, text: 'Bang' }],
  cutTransition: [{ cutTransition: 'dissolve' }, 'cutTransition', 'FX_CUT_TRANSITION', { to: 24 }],
  impactFrame: [{ impactFrame: true }, 'impactFrame', 'FX_IMPACT_FRAME', { style: 'invert', to: 12 }],
  flash: [{ flash: 'red' }, 'flash', 'FLASH', { color: 'red', to: 13 }],
  slashWave: [{ slashWave: 'diagonal-slash' }, 'slashWave', 'FX_SLASH_WAVE', { to: 28 }],
  beatPulse: [{ beatPulse: true }, 'beatPulse', 'FX_BEAT_PULSE', { interval: 15 }],
  beatPunch: [{ beatPunch: { hits: [5, [10, 0.5]] } }, 'beatPunch', 'FX_BEAT_PUNCH', { hits: [[15, 1], [20, 0.5]] }],
  titleCard: [{ titleCard: { title: 'Hello', at: 6 } }, 'titleCard', 'FX_TITLE_CARD', { from: 16, title: 'Hello' }],
};

test('Every registered cut FX has a synthetic snapshot', () => {
  assert.deepEqual(Object.keys(fxFixtures), CUT_FX.map(emit => emit.name));
});

for (const emit of CUT_FX) {
  test(`FX contract: ${emit.name}`, () => {
    const [input, kind, depth, fields] = fxFixtures[emit.name];
    const ctx = {
      plan: { id: 'fixture' }, effects: [], commands: [], hiddenEyeLayers: [], planWarnings: [],
      layerOf: (from, name) => `${from}/${name}`,
      resolved: { uses: [
        { beat: 0, who: 'a', step: 'eye', key: 'eye-face' },
        { beat: 0, who: 'b', step: 'rc', key: 'reaction-face' },
        { beat: 0, who: 'a', step: 'mp0', key: 'manga-face' },
      ] },
    };
    const b = { beat: { id: 'b', cuts: [{}] }, bi: 0 };
    const cutActorLayers = ['a', 'b'].map((who, i) => ({ who, x: 800 + 500 * i, y: 900, h: 600, flipX: !!i, layers: [who], pieces: [{ layer: who, from: 10, to: 60 }] }));
    const c = {
      cut: { frames: 50 }, cutLabel: 'b', ci: 0, from: 10, to: 60, cutActorLayers, primaryWho: 'a',
      locked: true, view: { s: 1.25 }, px: x => x + 20, py: y => y, ps: s => s * 1.25,
      S: {}, seg: { layerId: 'bg' }, dimLayerIds: [], silhouetteLayerIds: new Set(), rackWho: new Set(), gradeByWho: new Map(),
    };
    emit(ctx, b, c);
    assert.deepEqual(ctx.effects, []);
    emit(ctx, b, { ...c, cut: { ...c.cut, ...input } });
    assert.equal(ctx.effects.length, 1);
    assert.ok(Number.isFinite(Z[depth]));
    const expected = { kind, from: 10, to: 60, z: Z[depth], ...fields };
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, ctx.effects[0][key]])), expected);
    const helper = ['eyeCut', 'reactionCorner', 'mangaPanels'].includes(emit.name);
    assert.deepEqual(ctx.hiddenEyeLayers, helper ? [fields.layerId] : []);
    assert.equal(ctx.commands.length, Number(helper));
    assert.deepEqual(ctx.planWarnings, []);
  });
}
