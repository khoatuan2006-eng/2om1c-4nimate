import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildScene,
  validatePlan,
} from '../scene-plan.mjs';
import {
  computeReadableSpeechSpans,
  SIGNATURE_FX_NAMES,
} from '../composition/fx-presets.mjs';
import {
  detectPhysicalActions,
  ruleChecks,
} from '../pipeline/rule-guards.mjs';
import {
  EVAL_CATALOG,
  EVAL_PREPARE_SELECTIONS,
} from '../evals/golden-scenes.mjs';
import { productionInputsDigest } from '../production-inputs.mjs';

const STUB_AUDIO = async (preset, { kind = 'sfx' } = {}) => ({
  publicPath: `audio/test-${kind}-${preset}.mp3`,
  contentHash: `hash-${preset}`,
  durationSec: 1.0,
});

function basePlan(beats) {
  return {
    version: 1,
    id: 'ep08-upgrade-test',
    title: 'Test Episode 8 Upgrades',
    location: { asset: 'eval/street' },
    persistStage: true,
    flatCamera: true,
    lockedStage: true,
    cast: {
      hero: { asset: 'eval/hero', faceStyle: 'detailed', name: 'Minh' },
      rival: { asset: 'eval/rival', faceStyle: 'detailed', name: 'Phong' },
    },
    beats,
  };
}

describe('Episode 8 visual, readability, media, signature-FX & action-guard upgrades', () => {
  it('clips actor lower body behind foreground prop (behindProp & clipBottom), removes floating shadow, and warns when unclipped', async () => {
    const planBehind = basePlan([{
      id: 'b1',
      quote: 'Minh ngồi sau bàn gỗ.',
      frames: 60,
      shot: 'medium',
      actors: [
        { who: 'hero', pose: '站立', face: '认真', at: 'center', yOffset: -90, behindProp: 'table1' },
        { who: 'rival', pose: '站立', face: '严肃', at: 'right', clipBottom: 0.25 },
      ],
      props: [
        { id: 'table1', prop: 'eval/amulet', at: 'center', y: 960, height: 340, z: 540 },
      ],
    }]);

    const res = await buildScene(planBehind, {
      catalog: EVAL_CATALOG,
      prepareSelections: EVAL_PREPARE_SELECTIONS,
      prepareAudioPreset: STUB_AUDIO,
    });

    const clips = (res.source.polish ?? []).filter(fx => fx.kind === 'actorClip');
    assert.equal(clips.length, 2, 'Expected actorClip for both behindProp and clipBottom actors');
    assert.ok(clips.every(c => c.clipBottomPct > 1 && c.clipBottomPct <= 85));

    const shadows = (res.source.polish ?? []).filter(fx => fx.kind === 'contactShadow');
    assert.equal(shadows.length, 0, 'Clipped actors behind props must not keep floating contactShadow');

    // Without behindProp / clipBottom, warn cleanly about unclipped legs under table
    const planUnclipped = basePlan([{
      id: 'b1',
      quote: 'Minh ngồi sau bàn gỗ mà chưa cắt chân.',
      frames: 60,
      shot: 'medium',
      actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center', yOffset: -90 }],
      props: [{ id: 'table1', prop: 'eval/amulet', at: 'center', y: 960, height: 340, z: 540 }],
    }]);
    const warnRes = await buildScene(planUnclipped, {
      catalog: EVAL_CATALOG,
      prepareSelections: EVAL_PREPARE_SELECTIONS,
      prepareAudioPreset: STUB_AUDIO,
    });
    assert.ok(
      warnRes.warnings.some(w => w.includes('behindProp') && w.includes('table1')),
      `Expected behindProp warning, got: ${JSON.stringify(warnRes.warnings)}`,
    );
  });

  it('merges too-fast speech chunks into readable spans, extends tail hold, and supports whisper + highlightWords', async () => {
    const spans = computeReadableSpeechSpans(
      ['Này cậu!', 'Dừng lại ngay.', 'Đừng bước thêm nữa!'],
      0,
      70,
      { fps: 30, minChunkFrames: 42, holdTailFrames: 14, gapFrames: 2, windowMaxTo: 84 },
    );
    assert.equal(spans.length, 1, 'Expected rapid sub-42f chunks to merge into one readable span');
    assert.equal(spans[0].text, 'Này cậu! Dừng lại ngay. Đừng bước thêm nữa!');
    assert.equal(spans[0].to, 84, 'Expected tail hold extension up to windowMaxTo');

    const plan = basePlan([{
      id: 'b1',
      quote: 'Minh thì thầm: "Cẩn thận phía sau..."',
      frames: 90,
      shot: 'close',
      speech: { who: 'hero', fromQuote: true, variant: 'whisper', highlightWords: false, title: 'Minh' },
      actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }],
    }]);
    const built = await buildScene(plan, {
      catalog: EVAL_CATALOG,
      prepareSelections: EVAL_PREPARE_SELECTIONS,
      prepareAudioPreset: STUB_AUDIO,
    });
    assert.equal(built.source.panels.length, 1);
    assert.equal(built.source.panels[0].variant, 'whisper');
    assert.equal(built.source.panels[0].highlightWords, false);
    assert.equal(built.source.panels[0].title, 'Minh');
  });

  it('validates, compiles, and hashes video/GIF clips (fullscreen, pip, overlay) in productionInputsDigest', async () => {
    assert.throws(() => validatePlan(basePlan([{
      id: 'b1',
      quote: 'Invalid traversal path.',
      frames: 60,
      clips: [{ src: 'clips/../secret.mp4' }],
      actors: [],
    }])), /clip\.src/);

    const plan = basePlan([{
      id: 'b1',
      quote: 'Chèn video kéo khóa và GIF hiệu ứng.',
      frames: 72,
      shot: 'medium',
      actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }],
      clips: [
        { src: 'clips/zipper-demo.mp4', mode: 'pip', side: 'top-right', label: 'Cận cảnh kéo khóa', at: 6, frames: 48 },
        { src: 'media/fx/chakra.gif', mode: 'overlay', blendMode: 'screen', opacity: 0.75 },
      ],
    }]);
    const built = await buildScene(plan, {
      catalog: EVAL_CATALOG,
      prepareSelections: EVAL_PREPARE_SELECTIONS,
      prepareAudioPreset: STUB_AUDIO,
    });
    const mediaEffects = built.source.effects.filter(e => e.kind === 'mediaClip');
    assert.equal(mediaEffects.length, 2);
    assert.equal(mediaEffects[0].isGif, false);
    assert.equal(mediaEffects[0].mode, 'pip');
    assert.equal(mediaEffects[0].border, true);
    assert.equal(mediaEffects[1].isGif, true);
    assert.equal(mediaEffects[1].blendMode, 'screen');
    assert.equal(mediaEffects[1].muted, true);

    // Check productionInputsDigest scans mediaClip srcs (and enforces hash/root safety)
    const tmpMedia = mkdtempSync(join(tmpdir(), 'clip-digest-'));
    try {
      mkdirSync(join(tmpMedia, 'clips'), { recursive: true });
      mkdirSync(join(tmpMedia, 'media', 'fx'), { recursive: true });
      writeFileSync(join(tmpMedia, 'clips', 'zipper-demo.mp4'), 'FAKE_MP4');
      writeFileSync(join(tmpMedia, 'media', 'fx', 'chakra.gif'), 'GIF89a');
      const project = {
        id: 'p1',
        scenes: [{
          id: 's1',
          kind: 'created',
          document: { version: 1, revision: 0, layers: {} },
          cues: [],
          audioTracks: [],
          effects: mediaEffects,
        }],
      };
      const digest1 = productionInputsDigest(project, tmpMedia);
      assert.match(digest1, /^[a-f0-9]{64}$/);
      writeFileSync(join(tmpMedia, 'clips', 'zipper-demo.mp4'), 'FAKE_MP4_CHANGED');
      const digest2 = productionInputsDigest(project, tmpMedia);
      assert.notEqual(digest1, digest2, 'productionInputsDigest must react when a video clip file changes');
    } finally {
      rmSync(tmpMedia, { recursive: true, force: true });
    }
  });

  it('validates and compiles all extensible signatureFx presets (sharingan, mangekyou, genjutsu)', async () => {
    for (const preset of SIGNATURE_FX_NAMES) {
      const plan = basePlan([{
        id: 'b1',
        quote: `Kích hoạt hiệu ứng ${preset}.`,
        frames: 60,
        shot: 'close',
        signatureFx: { type: preset, at: 4, frames: 42, intensity: 1.2, text: 'Ảo thuật!' },
        actors: [{ who: 'rival', pose: '站立', face: '冷笑', at: 'center' }],
      }]);
      const built = await buildScene(plan, {
        catalog: EVAL_CATALOG,
        prepareSelections: EVAL_PREPARE_SELECTIONS,
        prepareAudioPreset: STUB_AUDIO,
      });
      const sig = built.source.effects.find(e => e.kind === 'signatureFx');
      assert.ok(sig, `Expected signatureFx compiled for ${preset}`);
      assert.equal(sig.preset, preset);
      assert.equal(sig.from, 4);
      assert.equal(sig.to, 46);
    }
    const targeted = await buildScene(basePlan([{
      id: 'b1',
      quote: 'Sharingan nhắm thẳng vào đối thủ đứng bên phải.',
      frames: 60,
      shot: 'medium',
      signatureFx: { type: 'sharingan', who: 'rival', at: 2, frames: 40 },
      actors: [
        { who: 'hero', pose: '站立', at: 'left' },
        { who: 'rival', pose: '站立', at: 'right' },
      ],
    }]), {
      catalog: EVAL_CATALOG,
      prepareSelections: EVAL_PREPARE_SELECTIONS,
      prepareAudioPreset: STUB_AUDIO,
    });
    const targetedFx = targeted.source.effects.find(e => e.kind === 'signatureFx');
    assert.equal(targetedFx.who, 'rival');
    assert.ok(targetedFx.x > 1100, `Expected targeted sharingan x right-aligned to rival, got ${targetedFx.x}`);

    assert.throws(() => validatePlan(basePlan([{
      id: 'b1',
      quote: 'Bad preset.',
      frames: 60,
      signatureFx: 'unknown-jutsu',
      actors: [{ who: 'hero', pose: '站立', at: 'center' }],
    }])), /signatureFx/);
  });

  it('warns via [C9] when reactionCorner duplicates an actor already visible in main frame, and stays quiet for off-screen reactors', () => {
    const dupPlan = basePlan([{
      id: 'b1',
      quote: 'Hai người đứng nói chuyện.',
      frames: 60,
      shot: 'medium',
      reactionCorner: { who: 'rival' },
      actors: [
        { who: 'hero', pose: '站立', at: 'left' },
        { who: 'rival', pose: '站立', at: 'right' },
      ],
    }]);
    const dupRes = ruleChecks(dupPlan, [{ beat: dupPlan.beats[0], cut: dupPlan.beats[0], label: 'beat b1' }], 960);
    assert.ok(dupRes.warnings.some(w => w.includes('[C9]') && w.includes('rival')), 'Expected [C9] duplicate reactionCorner warning');

    const offPlan = basePlan([{
      id: 'b1',
      quote: 'Chỉ có Minh trên sân khấu, Phong phản ứng từ ngoài khung.',
      frames: 60,
      shot: 'medium',
      reactionCorner: { who: 'rival' },
      actors: [{ who: 'hero', pose: '站立', at: 'center' }],
    }]);
    const offRes = ruleChecks(offPlan, [{ beat: offPlan.beats[0], cut: offPlan.beats[0], label: 'beat b1' }], 960);
    assert.equal(offRes.warnings.some(w => w.includes('[C9]')), false, 'Off-screen reactor must not trigger [C9]');
  });

  it('detects omitted physical actions like "kéo khóa áo" via [A5-action-gap] until staged', () => {
    assert.ok(detectPhysicalActions('Minh từ từ kéo khóa áo trước khi quay đi.').includes('kéo/mở khóa'));

    const staticPlan = basePlan([{
      id: 'b1',
      quote: 'Minh từ từ kéo khóa áo trước khi quay đi.',
      frames: 60,
      shot: 'medium',
      actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }],
    }]);
    const flatStatic = [{ beat: staticPlan.beats[0], cut: { ...staticPlan.beats[0], actors: staticPlan.beats[0].actors }, label: 'beat b1' }];
    const warnOut = ruleChecks(staticPlan, flatStatic, 960);
    assert.ok(warnOut.warnings.some(w => w.includes('[A5-action-gap]') && w.includes('kéo/mở khóa')));

    // Staging via SFX + close-up or video clip resolves the action gap warning
    const stagedPlan = basePlan([{
      id: 'b1',
      quote: 'Minh từ từ kéo khóa áo trước khi quay đi.',
      frames: 60,
      shot: 'close',
      sfx: 'cloth-rustle',
      clips: [{ src: 'clips/zipper.mp4', mode: 'pip' }],
      actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }],
    }]);
    const flatStaged = [{ beat: stagedPlan.beats[0], cut: stagedPlan.beats[0], label: 'beat b1' }];
    const cleanOut = ruleChecks(stagedPlan, flatStaged, 960);
    assert.equal(cleanOut.warnings.some(w => w.includes('[A5-action-gap]')), false);
  });
});
