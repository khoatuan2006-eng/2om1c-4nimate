import test from 'node:test';
import assert from 'node:assert/strict';
import { CUT_FX } from '../scene-compiler/fx.mjs';
import { FX_CATEGORIES, FX_GROUPS, classifyCutFx, cutFxIntervals, fxBudgetChecks } from '../pipeline/fx-budget.mjs';
import { FOREGROUND_NAMES } from '../composition/fx-presets.mjs';
import { ruleChecks } from '../pipeline/rule-guards.mjs';
import { guardScene } from '../pipeline/stage4-direct.mjs';
import { loadSemanticRegistry } from '../semantic-catalog.mjs';
import { buildScene } from '../scene-plan.mjs';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { expandBeatCuts } from '../scene-compiler/beats.mjs';

test('FX_CATEGORIES covers every emitter in CUT_FX exactly once with valid groups', () => {
  const cutFxNames = CUT_FX.map(fn => fn.name);
  const categoryNames = Object.keys(FX_CATEGORIES);

  assert.deepEqual([...categoryNames].sort(), [...cutFxNames].sort());
  assert.equal(categoryNames.length, cutFxNames.length);

  for (const name of cutFxNames) {
    const entry = FX_CATEGORIES[name];
    if (typeof entry === 'function') {
      if (name === 'signatureFx') {
        assert.equal(classifyCutFx('signatureFx', 'sharingan'), 'local');
        assert.equal(classifyCutFx('signatureFx', { type: 'mangekyou' }), 'local');
        assert.equal(classifyCutFx('signatureFx', 'genjutsu-crimson'), 'frame');
        assert.equal(classifyCutFx('signatureFx', { type: 'genjutsu-vortex' }), 'frame');
      } else if (name === 'mediaClips') {
        assert.equal(classifyCutFx('mediaClips', { mode: 'pip' }), 'local');
        assert.equal(classifyCutFx('mediaClips', { mode: 'overlay' }), 'frame');
        assert.equal(classifyCutFx('mediaClips', {}), 'frame');
      } else {
        assert.ok(FX_GROUPS.includes(entry({})), `Unexpected dynamic classifier output for ${name}`);
      }
    } else {
      assert.ok(FX_GROUPS.includes(entry), `Invalid group "${entry}" for ${name}`);
    }
  }
});

test('non-overlapping frame FX in the same cut do not trigger a warning', () => {
  const cut = {
    frames: 60,
    mood: 'tension', // 0..60 (1)
    cutTransition: { type: 'glitch-slam', frames: 10 }, // 0..10 (2)
    flash: { at: 50, frames: 3, color: 'white' }, // 50..53 (2, never 3 at once)
  };
  const plan = { beats: [{ id: 'b1', quote: 'Test' }] };
  const flat = [{ beat: plan.beats[0], cut, label: 'beat b1[0]' }];

  const res = fxBudgetChecks(plan, flat, { frame: 2, text: 1 });
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
});

test('a 2-frame impactFrame over three ambient layers is an accent, not a fourth overlay', () => {
  // Real case naruto-hac-hoa/ep02/S03 b20[2]: mood + particles + lines for the whole cut, impactFrame on frames 0–2.
  const cut = { frames: 40, mood: 'danger', particles: 'embers', lines: 'speed', impactFrame: 'crimson' };
  const plan = { beats: [{ id: 'b20', quote: 'Test' }] };
  const res = fxBudgetChecks(plan, [{ beat: plan.beats[0], cut, label: 'beat b20[2]' }]);
  assert.deepEqual(res, { errors: [], warnings: [] });
  assert.equal(classifyCutFx('impactFrame'), 'accent');
  assert.equal(classifyCutFx('flash'), 'accent');
});

test('a transition over three ambient layers still exceeds the overlay budget; the accent on top does not count', () => {
  // Real case naruto-hac-hoa/ep02/S03 b21[1]: glitch-slam (12f) over mood + lighting + particles, impactFrame 0–2.
  const cut = { frames: 40, mood: 'danger', lighting: { type: 'point' }, particles: 'embers', impactFrame: 'crimson', cutTransition: 'glitch-slam' };
  const plan = { beats: [{ id: 'b21', quote: 'Test' }] };
  const res = fxBudgetChecks(plan, [{ beat: plan.beats[0], cut, label: 'beat b21[1]' }]);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^beat b21\[1\]: \[E1\] 4 hiệu ứng phủ khung cùng lúc ở frame 0–12 \(mood, lighting, particles, cutTransition\)/);
});

test('two accents at the same moment exceed the accent budget', () => {
  const cut = { frames: 30, impactFrame: { at: 10 }, flash: { at: 11 } };
  const plan = { beats: [{ id: 'b6', quote: 'Test' }] };
  const res = fxBudgetChecks(plan, [{ beat: plan.beats[0], cut, label: 'beat b6' }]);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^beat b6: \[E1\] 2 khung nhấn cùng lúc ở frame 11–12 \(impactFrame, flash\) — vượt ngân sách 1/);
  const apart = fxBudgetChecks(plan, [{ beat: plan.beats[0], cut: { ...cut, flash: { at: 20 } }, label: 'beat b6' }]);
  assert.deepEqual(apart.warnings, []);
});

test('overlapping frame FX emit exactly one [E1] warning with frame range and do not mutate cut', () => {
  const cut = {
    frames: 60,
    mood: 'danger',
    lighting: 'night',
    particles: 'rain',
    filmBurn: 'warm',
  };
  const snapshotBefore = JSON.stringify(cut);
  const plan = { beats: [{ id: 'b2', quote: 'Mưa đêm kéo đến.' }] };
  const flat = [{ beat: plan.beats[0], cut, label: 'beat b2[0]' }];

  const res = fxBudgetChecks(plan, flat, { frame: 3, text: 1 });
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^beat b2\[0\]: \[E1\] 4 hiệu ứng phủ khung cùng lúc ở frame 0–60 \(/);
  assert.match(res.warnings[0], /mood/);
  assert.match(res.warnings[0], /lighting/);
  assert.match(res.warnings[0], /particles/);
  assert.match(res.warnings[0], /filmBurn/);
  assert.match(res.warnings[0], /vượt ngân sách 3/);
  assert.equal(JSON.stringify(cut), snapshotBefore);
});

test('overlapping text FX (popText + sfxText + titleCard) emit one [E1] text warning', () => {
  const cut = {
    frames: 90,
    popText: { text: 'BÙM!', atRatio: 0, frames: 40 },
    sfxText: { text: 'ẦM', start: 10, frames: 20 },
    titleCard: { title: 'Hồi I', style: 'cinema-title', at: 15, frames: 30 },
  };
  const plan = { beats: [{ id: 'b3', quote: 'Tiếng nổ vang trời.' }] };
  const flat = [{ beat: plan.beats[0], cut, label: 'beat b3[1]' }];

  const res = fxBudgetChecks(plan, flat, { frame: 3, text: 1 });
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^beat b3\[1\]: \[E1\] 3 hiệu ứng chữ cùng lúc ở frame 15–30 \(/);
  assert.match(res.warnings[0], /popText/);
  assert.match(res.warnings[0], /sfxText/);
  assert.match(res.warnings[0], /titleCard/);
  assert.match(res.warnings[0], /vượt ngân sách 1/);
});

test('catalog cut.fx with scope full-screen counts toward the frame budget', () => {
  const cut = {
    frames: 60,
    mood: 'action',
    lighting: 'alarm',
    particles: 'sparks',
    fx: [{ effect: 'Hiệu ứng va chạm', at: 5, frames: 12 }],
  };
  const plan = { beats: [{ id: 'b4', quote: 'Đòn đánh chấn động.' }] };
  const flat = [{ beat: plan.beats[0], cut, label: 'beat b4[0]' }];

  const res = fxBudgetChecks(plan, flat, { frame: 3, text: 1 });
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /\[E1\] 4 hiệu ứng phủ khung cùng lúc ở frame 5–17/);
  assert.match(res.warnings[0], /fx:Hiệu ứng va chạm/);
});

test('ruleChecks merges fxBudgetChecks warnings into overall guard output', () => {
  const cut = {
    frames: 60,
    mood: 'danger',
    lighting: 'night',
    particles: 'rain',
    filmBurn: 'warm',
    actors: [],
  };
  const plan = { beats: [{ id: 'b5', quote: 'Đêm mưa gió.' }] };
  const flat = [{ beat: plan.beats[0], cut, label: 'beat b5[0]' }];

  const res = ruleChecks(plan, flat);
  assert.ok(res.warnings.some(w => w.includes('beat b5[0]: [E1] 4 hiệu ứng phủ khung cùng lúc ở frame 0–60')));
});

test('cutFxIntervals matches exact [from, to) ranges emitted by real scene compiler', async () => {
  const asset = (id, type, group, canvas, items) => ({
    id, name: id, type, canvas,
    groups: {
      [group]: items.map(([name, bbox]) => ({
        id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1],
      })),
    },
  });
  const catalog = [
    asset('fixture/forest', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
    asset('fixture/actor', 'characters', 'poses', [360, 600], [['stand', [0, 0, 360, 600]]]),
  ];
  const registry = { locationStages: { 'fixture/forest': { foregroundPreset: FOREGROUND_NAMES[0] } } };
  const plan = {
    version: 2,
    id: 'fx-timing-parity',
    location: { asset: 'fixture/forest' },
    cast: { hero: { asset: 'fixture/actor' } },
    beats: [
      {
        id: 'b1',
        quote: 'Nhịp mở đầu.',
        frames: 48,
        actors: [{ who: 'hero', at: 960, pose: 'stand', height: 600 }],
        mood: 'tension',
        particles: 'embers',
        cutTransition: { type: 'glitch-slam', frames: 12 },
        impactFrame: { style: 'crimson', at: 4, frames: 2 },
        flash: { at: 18, frames: 3, color: 'white' },
        popText: { text: 'BÙM!', atRatio: 0.25, frames: 20 },
      },
      {
        id: 'b2',
        quote: 'Nhịp tiếp nối.',
        frames: 60,
        actors: [{ who: 'hero', at: 960, pose: 'stand', height: 600 }],
        foreground: false,
        mood: 'danger',
        particles: 'rain',
        cutTransition: { type: 'dissolve', frames: 10 },
        impactFrame: { style: 'invert', at: 8, frames: 3 },
        flash: { at: 22, frames: 4, color: 'gold' },
        popText: { text: 'XOẸT!', atRatio: 0.1, frames: 18 },
        titleCard: { title: 'Hồi I', style: 'cinema-title', at: 30, frames: 24 },
        clips: [{ src: 'clips/impact.mp4', from: 56, to: 76, mode: 'fullscreen' }],
      },
    ],
  };

  const compiled = await buildScene(plan, {
    catalog,
    registry,
    prepareSelections: requests => fakeSelections(requests, catalog),
  });

  const targetFx = ['mood', 'particles', 'impactFrame', 'flash', 'cutTransition', 'popText', 'titleCard', 'foreground', 'mediaClip'];
  const seenKinds = new Set();
  let cutFrom = 0;

  for (const beat of plan.beats) {
    for (const cut of expandBeatCuts(beat)) {
      const intervals = cutFxIntervals(cut, cut.frames, { cutFrom, registry, locationName: 'fixture/forest' });
      const cutEffects = compiled.source.effects.filter(e => e.id.startsWith(`${plan.id}-${beat.id}-c${cut.index}-`));
      for (const iv of intervals) {
        if (!targetFx.includes(iv.name)) continue;
        const match = cutEffects.find(e => e.kind === iv.name);
        assert.ok(match, `Missing compiled effect for ${beat.id} ${iv.name}`);
        assert.deepEqual(
          [cutFrom + iv.from, cutFrom + iv.to],
          [match.from, match.to],
          `Interval mismatch for ${beat.id} ${iv.name}`,
        );
        seenKinds.add(iv.name);
      }
      if (beat.id === 'b2') {
        assert.equal(intervals.some(iv => iv.name === 'foreground'), false, 'foreground: false must suppress default location foreground');
      }
      cutFrom += cut.frames;
    }
  }

  assert.deepEqual([...seenKinds].sort(), [...targetFx].sort());

  // fxBudgetChecks phải tự tính cutFrom (không cần cut.from trong flat) cho cả foreground mặc định ở b1 lẫn clip from tuyệt đối ở b2.
  const flatWithoutFrom = plan.beats.map(b => ({ beat: b, cut: { ...b, index: 0 }, label: `beat ${b.id}` }));
  const budgetRes = fxBudgetChecks(plan, flatWithoutFrom, { frame: 3, text: 1, accent: 1 }, { registry, catalog });
  assert.equal(budgetRes.warnings.length, 2);
  assert.match(budgetRes.warnings[0], /^beat b1: \[E1\] 4 hiệu ứng phủ khung cùng lúc ở frame 0–12 \(.*foreground/);
  assert.match(budgetRes.warnings[1], /^beat b2: \[E1\] 4 hiệu ứng phủ khung cùng lúc ở frame 8–10 \(.*mediaClip/);
});

test('guardScene resolves location ID via castingLock so default location foreground counts in [E1]', () => {
  const stages = loadSemanticRegistry().locationStages ?? {};
  const fgLocationName = Object.keys(stages).find(name => FOREGROUND_NAMES.includes(stages[name]?.foregroundPreset));
  assert.ok(fgLocationName, 'semantic-registry must define at least one location with a valid foregroundPreset');

  const plan = {
    version: 2,
    id: 'guard-fg-id',
    location: { asset: 'bg-id-001' },
    cast: {},
    beats: [
      {
        id: 'b1',
        quote: 'Ánh đèn chớp qua hành lang.',
        frames: 48,
        actors: [],
        mood: 'danger',
        lighting: 'night',
        cutTransition: 'glitch-slam',
      },
    ],
  };
  const timingLock = { fps: 30, beats: { b1: { frames: 48 } } };

  const withLock = guardScene({
    plan,
    timingLock,
    castingLock: { locations: { loc1: { asset: 'bg-id-001', assetName: fgLocationName } }, cast: {} },
  });
  assert.ok(withLock.warnings.some(w => /\[E1\].*foreground/.test(w)), `Expected [E1] foreground warning, got: ${JSON.stringify(withLock.warnings)}`);

  const emptyLock = guardScene({ plan, timingLock, castingLock: {} });
  assert.equal(emptyLock.warnings.some(w => /\[E1\]/.test(w)), false);

  const withoutLocationMapper = ruleChecks(plan, [{ beat: plan.beats[0], cut: plan.beats[0], label: 'beat b1' }]);
  assert.equal(withoutLocationMapper.warnings.some(w => /\[E1\]/.test(w)), false);
});
