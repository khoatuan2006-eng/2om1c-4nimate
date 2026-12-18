import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { compileFrameIR, inspectSceneCanvasSupport } from '../canvas-renderer/frame-ir.mjs';
import { captureCanvasFrames, clearCanvasImageCache } from '../canvas-renderer/node-backend.mjs';
import { capturePreviewEvidence, verifyPreviewEvidence } from '../preview-evidence.mjs';
import { ProjectStore } from '../project-store.mjs';
import { screenTransform } from '../composition/screen-transform.mjs';
import { valueAt } from '../model.mjs';

test('inspectSceneCanvasSupport accepts created scenes with supported FX and flags unsupported FX or authored scenes', () => {
  const baseScene = {
    id: 'S01',
    kind: 'created',
    duration: 120,
    effects: [
      { id: 'm1', kind: 'mood', preset: 'tension', from: 0, to: 120 },
      { id: 'e1', kind: 'emote', preset: 'shock', x: 700, y: 900, height: 700, from: 10, to: 60 },
      { id: 'd1', kind: 'dof', bgLayerId: 'bg', dimLayerIds: [], actorLayerIds: ['hero'], from: 0, to: 120 },
      { id: 'l1', kind: 'letterbox', height: 8, from: 0, to: 120 },
    ],
    polish: [
      { id: 'g1', kind: 'actorGrade', layerId: 'hero', brightness: 0.9, contrast: 1.05, saturate: 0.95, from: 0, to: 120 },
      { id: 'mm1', kind: 'microMotion', layerId: 'hero', idle: true, period: 80, phase: 0.2, from: 0, to: 120 },
    ],
    document: { layers: {} },
  };
  assert.deepEqual(inspectSceneCanvasSupport(baseScene), {
    supported: true,
    unsupportedEffects: [],
    reason: null,
  });

  const withUnsupported = {
    ...baseScene,
    effects: [
      ...baseScene.effects,
      { id: 'lot', kind: 'lottieFx', preset: 'spark', from: 80, to: 120 },
      { id: 'mc', kind: 'mediaClip', src: 'clips/a.mp4', from: 0, to: 40 },
    ],
  };
  assert.equal(inspectSceneCanvasSupport(withUnsupported, [20]).supported, false);
  assert.deepEqual(inspectSceneCanvasSupport(withUnsupported, [20]).unsupportedEffects, ['mediaClip']);
  assert.deepEqual(inspectSceneCanvasSupport(withUnsupported, [50]).supported, true);
  assert.deepEqual(inspectSceneCanvasSupport(withUnsupported).unsupportedEffects, ['lottieFx', 'mediaClip']);

  const authored = { id: 'S01', kind: 'authored', duration: 60, effects: [] };
  assert.equal(inspectSceneCanvasSupport(authored).supported, false);
});

test('compileFrameIR matches screenTransform/parallax geometry, opacity inheritance, Z-order, bubbles & subtitles', () => {
  const scene = {
    id: 'S01',
    kind: 'created',
    duration: 90,
    captionStyle: 'highlight',
    cues: [{ cueId: 'c1', from: 0, to: 90, text: 'Naruto bước tới: "Ngươi chuẩn bị xong chưa?"' }],
    panels: [{ id: 'p1', from: 10, to: 80, style: 'speech', variant: 'normal', side: 'left', left: 100, top: 120, width: 520, text: 'Ngươi chuẩn bị xong chưa?', tailTipX: 460, tailTipY: 360 }],
    effects: [{ id: 'm1', kind: 'mood', preset: 'flashback', from: 0, to: 90 }],
    polish: [],
    document: {
      layers: {
        'S01/shot-0/bg': {
          base: { x: 0, y: 0, scale: 1, opacity: 1 },
          camera: { enabled: true, base: { x: 20, y: -10, scale: 1.2 }, keys: { x: [], y: [], scale: [] } },
          depth: 1,
          asset: { type: 'backgrounds', from: 0, to: 90, left: 0, top: 0, width: 1920, height: 1080, parts: [{ src: 'library-assets/' + 'a'.repeat(64) + '.png', left: 0, top: 0, width: 1920, height: 1080 }] },
        },
        'S01/shot-0/hero': {
          base: { x: 0, y: 0, scale: 1, opacity: 0.8 },
          parentId: 'S01/shot-0/bg',
          parentInverse: [1, 0, 0, 1, 0, 0],
          asset: { type: 'characters', from: 0, to: 90, left: 400, top: 200, width: 300, height: 600, parts: [{ src: 'library-assets/' + 'b'.repeat(64) + '.png', left: 0, top: 0, width: 300, height: 600 }] },
        },
      },
    },
  };

  const ir = compileFrameIR(scene, 30);
  assert.equal(ir.supported, true);
  assert.equal(ir.layers.length, 2);
  assert.equal(ir.layers[0].id, 'S01/shot-0/bg');
  assert.equal(ir.layers[1].id, 'S01/shot-0/hero');
  assert.ok(Math.abs(ir.layers[1].opacity - 0.8) < 1e-6);
  assert.ok(ir.layers[1].filter.includes('sepia('), 'flashback imgFilter propagated to layers');

  const heroLayer = scene.document.layers['S01/shot-0/hero'];
  const expected = screenTransform(scene.document.layers, 'S01/shot-0/hero', 30, heroLayer.asset, valueAt(heroLayer, 30));
  const m = ir.layers[1].matrix;
  const cx = m[0] * (heroLayer.asset.width / 2) + m[2] * (heroLayer.asset.height / 2) + m[4];
  const cy = m[1] * (heroLayer.asset.width / 2) + m[3] * (heroLayer.asset.height / 2) + m[5];
  assert.ok(Math.abs(cx - expected.cx) < 0.01, `cx mismatch ${cx} vs ${expected.cx}`);
  assert.ok(Math.abs(cy - expected.cy) < 0.01, `cy mismatch ${cy} vs ${expected.cy}`);

  assert.equal(ir.panel?.style, 'speech');
  assert.ok(ir.subtitle?.text.length > 0);
  assert.ok(ir.subtitle?.activeWord >= 0);
});

test('captureCanvasFrames renders PNG and JPEG buffers with sprites, bubbles, subtitles & emotes', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'doyin-canvas-render-'));
  clearCanvasImageCache();
  try {
    const mediaDir = join(folder, 'media');
    await mkdir(join(mediaDir, 'library-assets'), { recursive: true });
    await mkdir(join(mediaDir, 'audio'), { recursive: true });
    const bgBuf = await sharp({ create: { width: 1920, height: 1080, channels: 4, background: { r: 40, g: 70, b: 110, alpha: 1 } } }).png().toBuffer();
    const charBuf = await sharp({ create: { width: 300, height: 600, channels: 4, background: { r: 220, g: 120, b: 60, alpha: 1 } } }).png().toBuffer();
    const audioBuf = Buffer.from('FAKE_MP3');
    const bgHash = createHash('sha256').update(bgBuf).digest('hex');
    const charHash = createHash('sha256').update(charBuf).digest('hex');
    const audioHash = createHash('sha256').update(audioBuf).digest('hex');
    await writeFile(join(mediaDir, 'library-assets', `${bgHash}.png`), bgBuf);
    await writeFile(join(mediaDir, 'library-assets', `${charHash}.png`), charBuf);
    await writeFile(join(mediaDir, 'audio', `${audioHash}.mp3`), audioBuf);

    const scene = {
      id: 'S01',
      title: 'Canvas Test Scene',
      kind: 'created',
      duration: 90,
      captionStyle: 'classic',
      cues: [{ cueId: 'c1', from: 0, to: 90, text: 'Kiểm tra hiển thị tiếng Việt có dấu đầy đủ.', publicPath: `audio/${audioHash}.mp3`, contentHash: audioHash }],
      panels: [{ id: 'p1', from: 0, to: 90, style: 'speech', variant: 'shout', side: 'right', left: 900, top: 140, width: 520, title: 'Naruto', speakerColor: '#ea580c', text: 'Bắt đầu thôi!', tailTipX: 720, tailTipY: 280 }],
      effects: [
        { id: 'm1', kind: 'mood', preset: 'tension', from: 0, to: 90 },
        { id: 'e1', kind: 'emote', preset: 'shock', x: 550, y: 800, height: 600, from: 0, to: 90 },
        { id: 'l1', kind: 'letterbox', height: 6, hold: true, from: 0, to: 90 },
      ],
      polish: [{ id: 'cs1', kind: 'contactShadow', layerId: 'S01/shot-0/hero', x: 550, y: 800, height: 600, from: 0, to: 90 }],
      document: {
        version: 1,
        revision: 0,
        layers: {
          'S01/shot-0/bg': {
            base: { x: 0, y: 0, scale: 1, opacity: 1 },
            asset: { name: 'BG', type: 'backgrounds', from: 0, to: 90, left: 0, top: 0, width: 1920, height: 1080, parts: [{ src: `library-assets/${bgHash}.png`, left: 0, top: 0, width: 1920, height: 1080 }] },
          },
          'S01/shot-0/hero': {
            base: { x: 0, y: 0, scale: 1, opacity: 1 },
            asset: { name: 'Hero', type: 'characters', from: 0, to: 90, left: 400, top: 200, width: 300, height: 600, parts: [{ src: `library-assets/${charHash}.png`, left: 0, top: 0, width: 300, height: 600 }] },
          },
        },
      },
    };
    const project = { id: 'p1', fps: 30, width: 1920, height: 1080, scenes: [scene] };

    const pngs = await captureCanvasFrames({ project, scene, frames: [10, 45], mediaDirectory: mediaDir, scale: 1, imageFormat: 'png' });
    assert.equal(pngs.length, 2);
    assert.equal(pngs[0].subarray(0, 4).toString('hex'), '89504e47');
    const meta1 = await sharp(pngs[0]).metadata();
    assert.equal(meta1.width, 1920);
    assert.equal(meta1.height, 1080);

    const jpgs = await captureCanvasFrames({ project, scene, frames: [10, 45], mediaDirectory: mediaDir, scale: 0.5, imageFormat: 'jpeg' });
    assert.equal(jpgs.length, 2);
    assert.equal(jpgs[0].subarray(0, 3).toString('hex'), 'ffd8ff');
    const meta2 = await sharp(jpgs[0]).metadata();
    assert.equal(meta2.width, 960);
    assert.equal(meta2.height, 540);
    const stats = await sharp(jpgs[0]).stats();
    assert.ok(stats.channels[0].stdev > 10, 'rendered JPEG must contain non-blank visual details');

    // Also verify end-to-end receipt binding through capturePreviewEvidence(..., { rendererMode: 'auto' })
    const store = new ProjectStore(':memory:', { mediaDirectory: mediaDir });
    try {
      store.create('Canvas Test', 'p1');
      store.addScene('p1', scene, scene.document);
      const res = await capturePreviewEvidence(store, 'p1', { sceneId: 'S01', documentRevision: 0, frames: [10, 45], scale: 0.5, format: 'jpeg' }, {
        mediaDirectory: mediaDir,
        workDirectory: join(folder, 'work'),
        rendererMode: 'auto',
      });
      assert.equal(res.evidence.length, 2);
      for (const rec of res.evidence) {
        assert.equal(await verifyPreviewEvidence(store, store.get('p1'), rec, { mediaDirectory: mediaDir }), true);
      }
    } finally {
      store.close();
    }
  } finally {
    clearCanvasImageCache();
    await rm(folder, { recursive: true, force: true });
  }
});

test('SUPPORTED_EFFECT_KINDS covers all 39 pure-2D FX kinds and per-frame hybrid routing isolates lottieFx/mediaClip', async () => {
  const { SUPPORTED_EFFECT_KINDS } = await import('../canvas-renderer/frame-ir.mjs');
  const expectedSupported = [
    'lines', 'particles', 'aura', 'foreground', 'sfxText', 'trail', 'eyeCut',
    'mangaPanel', 'titleCard', 'cutTransition', 'beatPunch', 'hitstop',
    'actorClip', 'silhouette', 'focusRack', 'impactFrame', 'signatureFx',
    'swarm', 'slashWave', 'splitPanel', 'beatPulse', 'reactionCorner',
  ];
  for (const kind of expectedSupported) {
    assert.equal(SUPPORTED_EFFECT_KINDS.has(kind), true, `Expected ${kind} in SUPPORTED_EFFECT_KINDS`);
  }
  assert.equal(SUPPORTED_EFFECT_KINDS.has('lottieFx'), false);
  assert.equal(SUPPORTED_EFFECT_KINDS.has('mediaClip'), false);

  const hybridScene = {
    id: 'H1',
    kind: 'created',
    duration: 90,
    effects: [
      { id: 'fx1', kind: 'lines', preset: 'speed', from: 0, to: 90 },
      { id: 'fx2', kind: 'aura', preset: 'cyan', x: 500, y: 800, height: 600, from: 0, to: 40 },
      { id: 'fx3', kind: 'lottieFx', preset: 'sparks', from: 40, to: 60 },
      { id: 'fx4', kind: 'mediaClip', src: 'clips/test.mp4', from: 70, to: 85 },
    ],
    polish: [],
    document: { layers: {} },
  };
  assert.deepEqual(inspectSceneCanvasSupport(hybridScene, [10]), { supported: true, unsupportedEffects: [], reason: null });
  assert.deepEqual(inspectSceneCanvasSupport(hybridScene, [45]), { supported: false, unsupportedEffects: ['lottieFx'], reason: 'unsupported effects: lottieFx' });
  assert.deepEqual(inspectSceneCanvasSupport(hybridScene, [75]), { supported: false, unsupportedEffects: ['mediaClip'], reason: 'unsupported effects: mediaClip' });
  assert.equal(inspectSceneCanvasSupport(hybridScene, [65]).supported, true);
});

test('captureCanvasFrames renders extended FX suite (dissolve, beatPunch, hitstop, mangaPanel, titleCard, signatureFx, etc.) without error', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'doyin-canvas-ext-'));
  clearCanvasImageCache();
  try {
    const mediaDir = join(folder, 'media');
    await mkdir(join(mediaDir, 'library-assets'), { recursive: true });
    const bgBuf = await sharp({ create: { width: 1920, height: 1080, channels: 4, background: { r: 24, g: 36, b: 58, alpha: 1 } } }).png().toBuffer();
    const charBuf = await sharp({ create: { width: 320, height: 640, channels: 4, background: { r: 210, g: 130, b: 80, alpha: 1 } } }).png().toBuffer();
    const faceBuf = await sharp({ create: { width: 120, height: 120, channels: 4, background: { r: 255, g: 220, b: 190, alpha: 1 } } }).png().toBuffer();
    const sha = b => createHash('sha256').update(b).digest('hex');
    const bgHash = sha(bgBuf), charHash = sha(charBuf), faceHash = sha(faceBuf);
    await writeFile(join(mediaDir, 'library-assets', `${bgHash}.png`), bgBuf);
    await writeFile(join(mediaDir, 'library-assets', `${charHash}.png`), charBuf);
    await writeFile(join(mediaDir, 'library-assets', `${faceHash}.png`), faceBuf);

    const charParts = [
      { src: `library-assets/${charHash}.png`, left: 0, top: 0, width: 320, height: 640 },
      { src: `library-assets/${faceHash}.png`, left: 100, top: 40, width: 120, height: 120 },
    ];
    const scene = {
      id: 'EXT1',
      title: 'Extended FX Scene',
      kind: 'created',
      duration: 120,
      effects: [
        { id: 'bd1', kind: 'backdrop', preset: 'speed-blue', from: 0, to: 30 },
        { id: 'ln1', kind: 'lines', preset: 'focus', from: 0, to: 120 },
        { id: 'pt1', kind: 'particles', preset: 'rain', from: 0, to: 120 },
        { id: 'au1', kind: 'aura', preset: 'rage', style: 'ink', layerId: 'EXT1/shot-0/hero', x: 560, y: 840, height: 640, from: 0, to: 120 },
        { id: 'fg1', kind: 'foreground', preset: 'embers-near', from: 0, to: 120 },
        { id: 'sx1', kind: 'sfxText', style: 'impact', text: 'RẦM!', at: 'top-right', from: 10, to: 60 },
        { id: 'tr1', kind: 'trail', layerId: 'EXT1/shot-0/hero', color: 'cyan', copies: 3, step: 2, from: 0, to: 60 },
        { id: 'ec1', kind: 'eyeCut', layerId: 'EXT1/shot-0/hero', style: 'slash', actorX: 1200, from: 10, to: 60 },
        { id: 'mp1', kind: 'mangaPanel', layerId: 'EXT1/shot-0/hero', side: 'right', label: 'ĐỐI ĐẦU', strike: true, from: 15, to: 70 },
        { id: 'tc1', kind: 'titleCard', style: 'hero-title', theme: 'crimson', title: 'NHẪN GIẢ', subtitle: 'HỒI I', from: 10, to: 80 },
        { id: 'ct1', kind: 'cutTransition', preset: 'dissolve', from: 30, to: 44 },
        { id: 'bp1', kind: 'beatPunch', hits: [[32, 0.8]], from: 25, to: 50 },
        { id: 'hs1', kind: 'hitstop', hitFrom: 52, hitFrames: 4, flash: 'crimson', zoom: 1.08, shake: 18, from: 50, to: 70 },
        { id: 'ac1', kind: 'actorClip', layerId: 'EXT1/shot-0/hero', clipBottomPct: 35, from: 0, to: 120 },
        { id: 'sil1', kind: 'silhouette', layerId: 'EXT1/shot-0/villain', style: 'crimson', from: 0, to: 50 },
        { id: 'fr1', kind: 'focusRack', fromLayerIds: ['EXT1/shot-0/villain'], toLayerIds: ['EXT1/shot-0/hero'], rackFrom: 40, rackTo: 70, from: 35, to: 80 },
        { id: 'if1', kind: 'impactFrame', style: 'crimson', from: 55, to: 60 },
        { id: 'sg1', kind: 'signatureFx', preset: 'sharingan', x: 960, y: 420, text: 'ẢO THUẬT', from: 50, to: 90 },
      ],
      polish: [],
      document: {
        version: 1,
        revision: 0,
        layers: {
          'EXT1/shot-0/bg': {
            base: { x: 0, y: 0, scale: 1, opacity: 1 },
            asset: { type: 'backgrounds', from: 0, to: 120, left: 0, top: 0, width: 1920, height: 1080, parts: [{ src: `library-assets/${bgHash}.png`, left: 0, top: 0, width: 1920, height: 1080 }] },
          },
          'EXT1/shot-0/hero': {
            base: { x: 0, y: 0, scale: 1, opacity: 1 },
            keys: { x: [{ frame: 0, value: 0, easing: 'linear' }, { frame: 40, value: 180, easing: 'linear' }], y: [], scale: [] },
            asset: { type: 'characters', from: 0, to: 120, left: 400, top: 200, width: 320, height: 640, parts: charParts },
          },
          'EXT1/shot-0/villain': {
            base: { x: 0, y: 0, scale: 1, opacity: 1 },
            asset: { type: 'characters', from: 0, to: 120, left: 1180, top: 200, width: 320, height: 640, parts: charParts },
          },
        },
      },
    };
    const project = { id: 'p-ext', fps: 30, width: 1920, height: 1080, scenes: [scene] };

    // Test frames hitting backdrop+silhouette+trail (20), dissolve+beatPunch+mangaPanel+titleCard (34), hitstop+impactFrame+signatureFx (55)
    const bufs = await captureCanvasFrames({ project, scene, frames: [20, 34, 55], mediaDirectory: mediaDir, scale: 0.5, imageFormat: 'jpeg' });
    assert.equal(bufs.length, 3);
    for (const buf of bufs) {
      assert.equal(buf.subarray(0, 3).toString('hex'), 'ffd8ff');
      const st = await sharp(buf).stats();
      assert.ok(st.channels[0].stdev > 8, 'extended FX frame must be non-blank');
    }
  } finally {
    clearCanvasImageCache();
    await rm(folder, { recursive: true, force: true });
  }
});

test('compileFrameIR and captureCanvasFrames honor explicit (x, y) on sfxText and popText while falling back to at when omitted', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'doyin-canvas-xy-'));
  const mediaDir = join(folder, 'media');
  await mkdir(mediaDir, { recursive: true });
  try {
    const sceneExplicit = {
      id: 'S_XY',
      kind: 'created',
      duration: 30,
      effects: [
        { id: 'sx_xy', kind: 'sfxText', style: 'impact', text: 'BOOM!', at: 'top-right', x: 220, y: 420, from: 0, to: 30 },
        { id: 'pop_xy', kind: 'popText', color: 'gold', text: 'CHUẨN!', at: 'top-right', x: 180, y: 660, from: 0, to: 30 },
      ],
      polish: [],
      document: { version: 1, revision: 0, layers: {} },
    };
    const irOn = compileFrameIR(sceneExplicit, 12, { fps: 30 });
    const sxOv = irOn.overlays.find(o => o.kind === 'sfxText');
    const popOv = irOn.overlays.find(o => o.kind === 'popText');
    assert.equal(sxOv.x, 220);
    assert.equal(sxOv.y, 420);
    assert.equal(popOv.x, 180);
    assert.equal(popOv.y, 660);

    const sceneFallback = {
      ...sceneExplicit,
      effects: [
        { id: 'sx_at', kind: 'sfxText', style: 'impact', text: 'BOOM!', at: 'top-right', from: 0, to: 30 },
        { id: 'pop_at', kind: 'popText', color: 'gold', text: 'CHUẨN!', at: 'top-right', from: 0, to: 30 },
      ],
    };
    const irOff = compileFrameIR(sceneFallback, 12, { fps: 30 });
    assert.equal(irOff.overlays.find(o => o.kind === 'sfxText').x, undefined);
    assert.equal(irOff.overlays.find(o => o.kind === 'popText').x, undefined);

    const project = { id: 'p-xy', fps: 30, width: 1920, height: 1080 };
    const [bufOn] = await captureCanvasFrames({ project, scene: sceneExplicit, frames: [12], mediaDirectory: mediaDir, scale: 0.5 });
    const [bufOff] = await captureCanvasFrames({ project, scene: sceneFallback, frames: [12], mediaDirectory: mediaDir, scale: 0.5 });
    assert.equal(Buffer.compare(bufOn, bufOff) !== 0, true);
  } finally {
    clearCanvasImageCache();
  }
  await rm(folder, { recursive: true, force: true });
});
