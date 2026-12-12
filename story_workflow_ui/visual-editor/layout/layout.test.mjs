import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLayoutToCompiled, auditLayout, extractScreenElements, measureRendererDrift, SAFE_ZONE, solve } from './index.mjs';
import { solveBubble } from '../scene-compiler/bubble-solver.mjs';

test('solve keeps faces and subtitles fixed and resolves bubble/popText overlaps inside safe zone', () => {
  const elements = [
    { id: 'face-1', kind: 'face', cut: 'b1.1', from: 0, to: 48, fixed: true, priority: 100, left: 860, top: 200, width: 200, height: 220 },
    { id: 'sub-1', kind: 'subtitle', cut: 'b1.1', from: 0, to: 48, fixed: true, priority: 90, left: 240, top: 930, width: 1440, height: 92 },
    { id: 'bub-1', kind: 'bubble', cut: 'b1.1', from: 0, to: 48, fixed: false, priority: 80, left: 840, top: 210, width: 280, height: 110 },
    { id: 'pop-1', kind: 'popText', cut: 'b1.1', from: 0, to: 48, fixed: false, priority: 40, left: 1700, top: 20, width: 260, height: 96 },
  ];
  const res = solve(elements, { safeZone: SAFE_ZONE });
  assert.equal(res.stats.after.textOverFace.length, 0);
  assert.equal(res.stats.after.textOutOfSafe.length, 0);
  assert.ok(res.moved.length >= 2);
});

test('solveBubble supports opt-in mode="solve" while keeping legacy mode unchanged', () => {
  const bubble = { left: 850, top: 220, width: 260, text: 'Xin chào' };
  const faces = [{ x0: 860, y0: 200, x1: 1060, y1: 400 }];
  const res = solveBubble(bubble, faces, [], { mode: 'solve' });
  assert.equal(res.moved, true);
  assert.ok(res.overlapAfter < res.overlapBefore);
});

test('extractScreenElements extracts faces, bubbles, subtitles, and effects from Stage IR + source', () => {
  const stageIR = {
    cuts: [{
      beatId: 'b1', cutIndex: 0, from: 0, to: 48,
      camera: { a: { x: 0, y: 0, scale: 1 } },
      actors: [{ who: 'hero', x: 960, y: 960, h: 600 }],
      bubbles: [{ id: 'b1', from: 0, to: 48, left: 500, top: 180, width: 260, text: 'Test' }],
    }],
  };
  const source = {
    cues: [{ cueId: 'c1', from: 0, to: 48, text: 'Phụ đề' }],
    effects: [{ id: 'pop1', kind: 'popText', from: 0, to: 48, text: 'BÙM!', at: 'top-right' }],
  };
  const els = extractScreenElements({ stageIR, source });
  assert.deepEqual(els.map(e => e.kind).sort(), ['bubble', 'face', 'popText', 'subtitle']);
  assert.equal(auditLayout(els).textOverFace.length, 0);
  assert.equal(auditLayout(els).textOutOfSafe.length, 0);
});

test('solve keeps bubbles above/beside speakerFace, honors maxBubbleShiftPx and reading order, and warns when blocked', () => {
  const speakerFace = { left: 860, top: 240, width: 180, height: 200 };
  const els = [
    { id: 'face-1', kind: 'face', cut: 'b1.1', from: 0, to: 48, fixed: true, priority: 100, ...speakerFace },
    {
      id: 'bub-1', kind: 'bubble', cut: 'b1.1', from: 0, to: 48, fixed: false, priority: 80,
      orderIndex: 0, speakerFace, left: 840, top: 250, width: 260, height: 100,
    },
  ];
  const res = solve(els, { safeZone: SAFE_ZONE, maxBubbleShiftPx: 220 });
  assert.equal(res.stats.bubblesBelowSpeakerFace, 0);
  assert.ok(res.stats.maxShiftPx <= 220);

  // Blocked on all sides within tiny radius -> warns instead of teleporting far away
  const blocked = solve([
    { id: 'face-1', kind: 'face', cut: 'b1.1', from: 0, to: 48, fixed: true, priority: 100, left: 820, top: 220, width: 320, height: 280 },
    { id: 'bub-1', kind: 'bubble', cut: 'b1.1', from: 0, to: 48, fixed: false, priority: 80, orderIndex: 0, speakerFace: { left: 820, top: 220, width: 320, height: 280 }, left: 840, top: 240, width: 260, height: 120 },
  ], { safeZone: SAFE_ZONE, maxBubbleShiftPx: 40 });
  assert.ok(blocked.warnings.length >= 1);
  assert.ok(blocked.stats.maxShiftPx <= 40);
});

test('applyLayoutToCompiled writes explicit (x, y) on popText/sfxText without mutating original and keeps renderer drift <= 8px', () => {
  const compiled = {
    source: {
      kind: 'created',
      fps: 30,
      duration: 60,
      cues: [{ cueId: 'c1', from: 0, to: 60, text: 'Phụ đề kiểm tra' }],
      panels: [{ id: 'bub1', style: 'speech', from: 0, to: 60, left: 840, top: 200, width: 280, text: 'Câu thoại mẫu khá dài để đo' }],
      effects: [
        { id: 'pop1', kind: 'popText', from: 0, to: 60, text: 'BÙM!', at: 'top-right' },
        { id: 'sfx1', kind: 'sfxText', from: 0, to: 60, text: 'ẦM!!', at: 'top-right' },
      ],
    },
    document: { version: 2, revision: 0, layers: {} },
    stageIR: {
      cuts: [{
        beatId: 'b1', cutIndex: 0, from: 0, to: 60,
        camera: { a: { x: 0, y: 0, scale: 1 } },
        actors: [{ who: 'hero', x: 960, y: 960, h: 600 }],
        bubbles: [{ id: 'bub1', from: 0, to: 60, left: 840, top: 200, width: 280, text: 'Câu thoại mẫu khá dài để đo' }],
      }],
    },
  };
  const applied = applyLayoutToCompiled(compiled);
  assert.equal(compiled.source.panels[0].left, 840);
  assert.equal(compiled.source.effects[0].x, undefined);
  assert.notEqual(applied.compiled.source.panels[0].left, 840);
  assert.ok(Number.isFinite(applied.compiled.source.effects[0].x) && Number.isFinite(applied.compiled.source.effects[0].y));
  assert.ok(Number.isFinite(applied.compiled.source.effects[1].x) && Number.isFinite(applied.compiled.source.effects[1].y));
  const sceneOn = { ...applied.compiled.source, document: applied.compiled.document };
  const drift = measureRendererDrift(applied.elementsAfter, sceneOn);
  assert.equal(drift.checked.bubble, 1);
  assert.equal(drift.checked.popText, 1);
  assert.equal(drift.checked.sfxText, 1);
  assert.equal(drift.drifts.length, 0);
});
