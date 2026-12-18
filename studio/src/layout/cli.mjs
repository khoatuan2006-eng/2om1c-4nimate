// CLI for P2.2 Layout Solver:
//   node visual-editor/layout/cli.mjs --stats [--render-review] [--render-real] [--render-real2] [--parity]
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import { compilePlan, resolvePlan } from '../scene-plan.mjs';
import { buildAudioTracks } from '../scene-compiler/audio.mjs';
import { migrateScenePlan } from '../scene-compiler/migrations.mjs';
import { fakeAudioPreset, fakeSelections, loadSnapshot, SNAPSHOT_DIR } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';
import { prepareCatalogSelections } from '../../../assets/src/assets/catalog-selection.mjs';
import { captureCanvasFrames } from '../canvas-renderer/node-backend.mjs';
import { captureCompositionFrames, closeCaptureBrowser } from '../../../story_workflow_ui/visual-editor/preview-evidence.mjs';
import { compareImageBuffers } from '../../../agent/src/evals/renderer-parity.mjs';
import { renderFastFrames } from '../../../story_workflow_ui/visual-editor/fast-preview.mjs';
import { catalog as loadRealCatalog } from '../../../assets/src/library-server.mjs';
import { mediaRoot } from '../../../projects/src/project-store.mjs';
import { applyLayoutToCompiled, auditLayout, extractScreenElements, measureRendererDrift, SAFE_ZONE, solve } from './index.mjs';

const FONT_PATH = resolve(import.meta.dirname, '../../../story_workflow_ui/visual-editor/fonts/baloo2-variable.ttf');
if (existsSync(FONT_PATH)) GlobalFonts.registerFromPath(FONT_PATH, 'Baloo2');
const FONT_FAMILY = existsSync(FONT_PATH) ? 'Baloo2, sans-serif' : 'sans-serif';

const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : 0;

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapLines(ctx, text, maxW, maxLines = 3) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (ctx.measureText(next).width <= maxW) {
      cur = next;
    } else {
      lines.push(cur);
      cur = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [cur, ...words.slice(i + 1)].join(' ');
        let clipped = rest;
        while (clipped.length > 1 && ctx.measureText(`${clipped}...`).width > maxW) clipped = clipped.slice(0, -1);
        lines.push(clipped.length < rest.length ? `${clipped}...` : clipped);
        return lines;
      }
    }
  }
  lines.push(cur);
  return lines;
}

function renderOverlayPng(elements, label, frame) {
  const canvas = createCanvas(960, 540);
  const ctx = canvas.getContext('2d');
  ctx.scale(0.5, 0.5);

  ctx.save();
  ctx.setLineDash([12, 8]);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.strokeRect(SAFE_ZONE.left, SAFE_ZONE.top, SAFE_ZONE.right - SAFE_ZONE.left, SAFE_ZONE.bottom - SAFE_ZONE.top);
  ctx.restore();

  const overlays = elements.filter(e => e.kind !== 'face' && frame >= (e.from ?? 0) && frame < (e.to ?? Infinity));
  for (const e of overlays) {
    const x = Math.round(e.left), y = Math.round(e.top), w = Math.round(e.width), h = Math.round(e.height);
    if (e.kind === 'bubble') {
      if (e.speakerFace) {
        const bx = x + w / 2, by = y + h / 2;
        const tx = e.speakerFace.left + e.speakerFace.width / 2;
        const ty = e.speakerFace.top + e.speakerFace.height * 0.45;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(bx - 16, by);
        ctx.lineTo(tx * 0.35 + bx * 0.65, ty * 0.35 + by * 0.65);
        ctx.lineTo(bx + 16, by);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      roundRectPath(ctx, x, y, w, h, 20);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 22px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      const lines = wrapLines(ctx, e.label ?? '...', Math.max(80, w - 28), 3);
      lines.forEach((ln, idx) => ctx.fillText(ln, x + 14, y + 14 + idx * 28));
    } else if (e.kind === 'subtitle') {
      roundRectPath(ctx, x, y, w, h, 10);
      ctx.fillStyle = 'rgba(15,23,42,0.82)';
      ctx.fill();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#fef3c7';
      ctx.font = `700 26px ${FONT_FAMILY}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      const lines = wrapLines(ctx, e.label ?? '', Math.max(120, w - 32), 2);
      const startY = y + h / 2 - ((lines.length - 1) * 16);
      lines.forEach((ln, idx) => ctx.fillText(ln, x + w / 2, startY + idx * 32));
    } else {
      roundRectPath(ctx, x, y, w, h, 8);
      ctx.fillStyle = 'rgba(236,72,153,0.34)';
      ctx.fill();
      ctx.strokeStyle = '#ec4899';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 22px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      const lines = wrapLines(ctx, e.label ?? e.kind, Math.max(80, w - 20), 2);
      lines.forEach((ln, idx) => ctx.fillText(ln, x + 10, y + 10 + idx * 26));
    }
  }

  ctx.fillStyle = 'rgba(15,23,42,0.86)';
  ctx.fillRect(0, 0, 1920, 48);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 24px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, 24, 24);

  return canvas.toBuffer('image/png');
}

function renderHeaderStrip(leftText, rightText) {
  const canvas = createCanvas(1920, 42);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1920, 42);
  ctx.fillStyle = '#334155';
  ctx.fillRect(959, 0, 2, 42);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 20px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(leftText, 18, 21);
  ctx.fillStyle = '#fde047';
  ctx.fillText(rightText, 978, 21);
  return canvas.toBuffer('image/png');
}

export async function runStats({ renderReview = false, renderReal = false, renderReal2 = false } = {}) {
  const { catalog, scenes } = loadSnapshot(SNAPSHOT_DIR);
  const before = { textOverFace: [], textOverText: [], textOutOfSafe: [] };
  const after = { textOverFace: [], textOverText: [], textOutOfSafe: [] };
  const movedAll = [];
  const warningsAll = [];
  const sceneScores = [];
  const driftTotal = { checked: { bubble: 0, popText: 0, sfxText: 0 }, drifts: [] };
  let bubblesBelowSpeakerFace = 0;

  for (const { name, fixture } of scenes) {
    const { plan } = migrateScenePlan(fixture.plan);
    const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
    const resolved = resolvePlan(plan, catalog);
    const selections = await fakeSelections(resolved.requests, catalog);
    const compiled = compilePlan(fixture.plan, resolved, selections, {
      cues: fixture.cues ?? [],
      timingMode: fixture.timingMode ?? 'draft',
      audioTracks,
      includeStageIR: true,
    });

    const applied = applyLayoutToCompiled(compiled);
    const elements = applied.elementsBefore;
    const solved = applied.solved;
    const bAudit = solved.stats.before;
    const aAudit = solved.stats.after;
    bubblesBelowSpeakerFace += solved.stats.bubblesBelowSpeakerFace;
    warningsAll.push(...solved.warnings.map(w => `${name} :: ${w}`));

    {
      const sceneOn = { ...applied.compiled.source, document: applied.compiled.document };
      const driftRes = measureRendererDrift(solved.elements, sceneOn);
      for (const k of ['bubble', 'popText', 'sfxText']) driftTotal.checked[k] += driftRes.checked[k];
      driftTotal.drifts.push(...driftRes.drifts.map(d => ({ scene: name, ...d })));
    }

    const pushHits = (dst, src) => {
      for (const k of ['textOverFace', 'textOverText', 'textOutOfSafe']) {
        for (const h of src[k]) dst[k].push({ scene: name, ...h });
      }
    };
    pushHits(before, bAudit);
    pushHits(after, aAudit);
    movedAll.push(...solved.moved.map(m => ({ scene: name, ...m })));

    const fixedFace = bAudit.textOverFace.length - aAudit.textOverFace.length;
    const fixedText = bAudit.textOverText.length - aAudit.textOverText.length;
    const totalBefore = bAudit.textOverFace.length + bAudit.textOverText.length + bAudit.textOutOfSafe.length;
    const totalAfter = aAudit.textOverFace.length + aAudit.textOverText.length + aAudit.textOutOfSafe.length;
    if (solved.moved.length > 0) {
      const cutFixedText = c => bAudit.textOverText.some(h => h.cut === c) && !aAudit.textOverText.some(h => h.cut === c);
      const cutFixedFace = c => bAudit.textOverFace.some(h => h.cut === c) && !aAudit.textOverFace.some(h => h.cut === c);
      const priorityCuts = new Set([
        ...bAudit.textOverText.map(h => h.cut),
        ...bAudit.textOverFace.map(h => h.cut),
      ].filter(Boolean));
      const sortedMoves = [...solved.moved].sort((a, b) =>
        ((cutFixedText(b.cut) ? 2 : 0) + (cutFixedFace(b.cut) ? 1 : 0)) - ((cutFixedText(a.cut) ? 2 : 0) + (cutFixedFace(a.cut) ? 1 : 0))
        || (priorityCuts.has(b.cut) ? 1 : 0) - (priorityCuts.has(a.cut) ? 1 : 0)
        || (b.costBefore - b.costAfter) - (a.costBefore - a.costAfter)
        || b.shiftPx - a.shiftPx
      );
      const topMove = sortedMoves[0];
      const targetEl = solved.elements.find(e => e.id === topMove.id);
      const midFrame = Math.max((targetEl?.from ?? 0) + 6, Math.floor(((targetEl?.from ?? 0) + (targetEl?.to ?? 30)) / 2));
      sceneScores.push({
        scene: name,
        fixture,
        cutFixedMajor: (cutFixedText(topMove.cut) ? 1 : 0) + (cutFixedFace(topMove.cut) ? 1 : 0),
        fixedMajor: fixedFace + fixedText,
        fixedText,
        fixedFace,
        fixedCount: totalBefore - totalAfter,
        movedCount: solved.moved.length,
        maxShift: topMove.shiftPx,
        elementsBefore: elements,
        elementsAfter: solved.elements,
        topCut: topMove.cut,
        midFrame,
      });
    }
  }

  let reviewPaths = [];
  if (renderReview) {
    const outDir = resolve(import.meta.dirname, '../../../story_workflow_ui/scratch/review-layout');
    mkdirSync(outDir, { recursive: true });
    const realCatalog = await loadRealCatalog();
    sceneScores.sort((a, b) => b.fixedCount - a.fixedCount || b.maxShift - a.maxShift || b.movedCount - a.movedCount);
    const picks = sceneScores.slice(0, 3);

    for (const pick of picks) {
      const { plan } = migrateScenePlan(pick.fixture.plan);
      const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
      const resolved = resolvePlan(plan, realCatalog);
      const realSelections = {};
      const reqEntries = Object.entries(resolved.requests);
      for (let i = 0; i < Math.max(1, reqEntries.length); i += 50) {
        Object.assign(realSelections, await prepareCatalogSelections(Object.fromEntries(reqEntries.slice(i, i + 50)), {
          catalogReader: async () => realCatalog,
        }));
      }
      const compiledReal = compilePlan(pick.fixture.plan, resolved, realSelections, {
        cues: pick.fixture.cues ?? [],
        timingMode: pick.fixture.timingMode ?? 'draft',
        audioTracks,
        includeStageIR: true,
      });

      const { buffers } = await renderFastFrames({
        document: compiledReal.document,
        frames: [pick.midFrame],
        mediaDirectory: mediaRoot,
        watermark: false,
      });

      const base960 = await sharp(buffers[0]).resize(960, 540, { fit: 'fill' }).png().toBuffer();
      const cutBefore = pick.elementsBefore.filter(e => e.cut === pick.topCut);
      const cutAfter = pick.elementsAfter.filter(e => e.cut === pick.topCut);
      const leftPng = renderOverlayPng(cutBefore, `${pick.scene} ${pick.topCut} @f${pick.midFrame} — OFF`, pick.midFrame);
      const rightPng = renderOverlayPng(cutAfter, `${pick.scene} ${pick.topCut} @f${pick.midFrame} — stage.layout="solve"`, pick.midFrame);
      const leftFull = await sharp(base960).composite([{ input: leftPng, left: 0, top: 0 }]).png().toBuffer();
      const rightFull = await sharp(base960).composite([{ input: rightPng, left: 0, top: 0 }]).png().toBuffer();

      const outFile = join(outDir, `${pick.scene}__${pick.topCut.replace('.', '_')}.png`);
      await sharp({ create: { width: 1920, height: 540, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } } })
        .composite([{ input: leftFull, left: 0, top: 0 }, { input: rightFull, left: 960, top: 0 }])
        .png()
        .toFile(outFile);
      reviewPaths.push(outFile);
    }
  }

  let realReviewPaths = [];
  if (renderReal) {
    const outDir = resolve(import.meta.dirname, '../../../story_workflow_ui/scratch/review-layout/real');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const realCatalog = await loadRealCatalog();
    const realRanked = [...sceneScores].sort((a, b) =>
      b.fixedMajor - a.fixedMajor
      || b.fixedText - a.fixedText
      || b.fixedFace - a.fixedFace
      || b.fixedCount - a.fixedCount
      || b.maxShift - a.maxShift
    );
    const picks = realRanked.slice(0, 3);

    for (const pick of picks) {
      const { plan } = migrateScenePlan(pick.fixture.plan);
      const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
      const resolved = resolvePlan(plan, realCatalog);
      const realSelections = {};
      const reqEntries = Object.entries(resolved.requests);
      for (let i = 0; i < Math.max(1, reqEntries.length); i += 50) {
        Object.assign(realSelections, await prepareCatalogSelections(Object.fromEntries(reqEntries.slice(i, i + 50)), {
          catalogReader: async () => realCatalog,
        }));
      }
      const compiledReal = compilePlan(pick.fixture.plan, resolved, realSelections, {
        cues: pick.fixture.cues ?? [],
        timingMode: pick.fixture.timingMode ?? 'draft',
        audioTracks,
        includeStageIR: true,
      });

      const sceneOff = { ...compiledReal.source, document: compiledReal.document };
      const appliedReal = applyLayoutToCompiled(compiledReal);
      const sceneOn = { ...appliedReal.compiled.source, document: appliedReal.compiled.document };

      const [leftBuf] = await captureCanvasFrames({
        project: { fps: 30 },
        scene: sceneOff,
        frames: [pick.midFrame],
        mediaDirectory: mediaRoot,
        scale: 0.5,
      });
      const [rightBuf] = await captureCanvasFrames({
        project: { fps: 30 },
        scene: sceneOn,
        frames: [pick.midFrame],
        mediaDirectory: mediaRoot,
        scale: 0.5,
      });

      const header = renderHeaderStrip(
        `${pick.scene} ${pick.topCut} @f${pick.midFrame} — OFF (fixed face:${pick.fixedFace}, text:${pick.fixedText}, total:${pick.fixedCount})`,
        `${pick.scene} ${pick.topCut} @f${pick.midFrame} — stage.layout="solve" (renderer thật)`
      );
      const outFile = join(outDir, `${pick.scene}__${pick.topCut.replace('.', '_')}.png`);
      await sharp({ create: { width: 1920, height: 582, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } } })
        .composite([
          { input: header, left: 0, top: 0 },
          { input: leftBuf, left: 0, top: 42 },
          { input: rightBuf, left: 960, top: 42 },
        ])
        .png()
        .toFile(outFile);
      realReviewPaths.push({
        outFile,
        scene: pick.scene,
        cut: pick.topCut,
        midFrame: pick.midFrame,
        fixedFace: pick.fixedFace,
        fixedText: pick.fixedText,
        fixedCount: pick.fixedCount,
        maxShift: pick.maxShift,
      });
    }
  }

  let real2ReviewPaths = [];
  if (renderReal2) {
    const outDir = resolve(import.meta.dirname, '../../../story_workflow_ui/scratch/review-layout/real2');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const realCatalog = await loadRealCatalog();
    const real2Ranked = [...sceneScores].sort((a, b) =>
      b.cutFixedMajor - a.cutFixedMajor
      || b.fixedMajor - a.fixedMajor
      || b.maxShift - a.maxShift
      || b.fixedCount - a.fixedCount
    );
    const picks = real2Ranked.slice(0, 3);

    for (const pick of picks) {
      const { plan } = migrateScenePlan(pick.fixture.plan);
      const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
      const resolved = resolvePlan(plan, realCatalog);
      const realSelections = {};
      const reqEntries = Object.entries(resolved.requests);
      for (let i = 0; i < Math.max(1, reqEntries.length); i += 50) {
        Object.assign(realSelections, await prepareCatalogSelections(Object.fromEntries(reqEntries.slice(i, i + 50)), {
          catalogReader: async () => realCatalog,
        }));
      }
      const compiledReal = compilePlan(pick.fixture.plan, resolved, realSelections, {
        cues: pick.fixture.cues ?? [],
        timingMode: pick.fixture.timingMode ?? 'draft',
        audioTracks,
        includeStageIR: true,
      });

      const sceneOff = { ...compiledReal.source, document: compiledReal.document };
      const appliedReal = applyLayoutToCompiled(compiledReal);
      const sceneOn = { ...appliedReal.compiled.source, document: appliedReal.compiled.document };

      const [leftBuf] = await captureCanvasFrames({
        project: { fps: 30 },
        scene: sceneOff,
        frames: [pick.midFrame],
        mediaDirectory: mediaRoot,
        scale: 0.5,
      });
      const [rightBuf] = await captureCanvasFrames({
        project: { fps: 30 },
        scene: sceneOn,
        frames: [pick.midFrame],
        mediaDirectory: mediaRoot,
        scale: 0.5,
      });

      const header = renderHeaderStrip(
        `${pick.scene} ${pick.topCut} @f${pick.midFrame} — OFF (fixed face:${pick.fixedFace}, text:${pick.fixedText}, shift:${pick.maxShift}px)`,
        `${pick.scene} ${pick.topCut} @f${pick.midFrame} — stage.layout="solve" (tọa độ x/y thật)`
      );
      const outFile = join(outDir, `${pick.scene}__${pick.topCut.replace('.', '_')}.png`);
      await sharp({ create: { width: 1920, height: 582, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } } })
        .composite([
          { input: header, left: 0, top: 0 },
          { input: leftBuf, left: 0, top: 42 },
          { input: rightBuf, left: 960, top: 42 },
        ])
        .png()
        .toFile(outFile);
      real2ReviewPaths.push({
        outFile,
        scene: pick.scene,
        cut: pick.topCut,
        midFrame: pick.midFrame,
        fixedFace: pick.fixedFace,
        fixedText: pick.fixedText,
        fixedCount: pick.fixedCount,
        maxShift: pick.maxShift,
      });
    }
  }

  const shifts = movedAll.map(m => m.shiftPx).sort((a, b) => a - b);
  return {
    scenes: scenes.length,
    beforeCounts: { textOverFace: before.textOverFace.length, textOverText: before.textOverText.length, textOutOfSafe: before.textOutOfSafe.length },
    afterCounts: { textOverFace: after.textOverFace.length, textOverText: after.textOverText.length, textOutOfSafe: after.textOutOfSafe.length },
    movedCount: movedAll.length,
    p50ShiftPx: pct(shifts, 0.5),
    p90ShiftPx: pct(shifts, 0.9),
    maxShiftPx: shifts.length ? shifts[shifts.length - 1] : 0,
    bubblesBelowSpeakerFace,
    warningsCount: warningsAll.length,
    warningsSample: warningsAll.slice(0, 5),
    reviewPaths,
    realReviewPaths,
    real2ReviewPaths,
    driftTotal,
  };
}

export async function runParityChecks() {
  const { scenes } = loadSnapshot(SNAPSHOT_DIR);
  const realCatalog = await loadRealCatalog();
  const targets = [
    { sceneName: 'naruto-hac-hoa__ep02__S01', cutLabel: 'b8.1', kind: 'sfxText' },
    { sceneName: 'naruto-hac-hoa__ep08__S03', cutLabel: 'b19.1', kind: 'sfxText' },
    { sceneName: 'naruto-hac-hoa__ep09__S03', cutLabel: 'b12.5', kind: 'popText' },
  ];
  const workDir = join(tmpdir(), 'doyin-layout-parity-cache', 'req');
  mkdirSync(workDir, { recursive: true });
  const results = [];
  try {
    for (const t of targets) {
      const entry = scenes.find(s => s.name === t.sceneName);
      if (!entry) continue;
      const { plan } = migrateScenePlan(entry.fixture.plan);
      const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
      const resolved = resolvePlan(plan, realCatalog);
      const realSelections = {};
      const reqEntries = Object.entries(resolved.requests);
      for (let i = 0; i < Math.max(1, reqEntries.length); i += 50) {
        Object.assign(realSelections, await prepareCatalogSelections(Object.fromEntries(reqEntries.slice(i, i + 50)), {
          catalogReader: async () => realCatalog,
        }));
      }
      const compiledReal = compilePlan(entry.fixture.plan, resolved, realSelections, {
        cues: entry.fixture.cues ?? [],
        timingMode: entry.fixture.timingMode ?? 'draft',
        audioTracks,
        includeStageIR: true,
      });
      const applied = applyLayoutToCompiled(compiledReal);
      const el = applied.elementsAfter.find(e => e.cut === t.cutLabel && e.kind === t.kind);
      const frame = el ? Math.floor((el.from + el.to) / 2) : 0;
      const sceneOn = { ...applied.compiled.source, document: applied.compiled.document };
      const project = { id: 'layout-parity', fps: sceneOn.fps ?? 30, width: 1920, height: 1080 };

      const [remBuf] = await captureCompositionFrames({
        project,
        scene: sceneOn,
        frames: [frame],
        workDirectory: workDir,
        mediaDirectory: mediaRoot,
        scale: 0.5,
        imageFormat: 'png',
        rendererMode: 'remotion',
      });
      const [canBuf] = await captureCanvasFrames({
        project,
        scene: sceneOn,
        frames: [frame],
        mediaDirectory: mediaRoot,
        scale: 0.5,
        imageFormat: 'png',
      });
      const cmp = await compareImageBuffers(remBuf, canBuf);
      results.push({
        scene: t.sceneName,
        cut: t.cutLabel,
        kind: t.kind,
        frame,
        x: Math.round(el?.left ?? 0),
        y: Math.round(el?.top ?? 0),
        similarityPct: +(cmp.similarity * 100).toFixed(2),
        mae: cmp.mae,
        rmse: cmp.rmse,
        pctWithin15: cmp.pctWithin15,
      });
    }
  } finally {
    await closeCaptureBrowser();
  }
  return results;
}

if (import.meta.main) {
  if (process.argv.includes('--parity')) {
    const res = await runParityChecks();
    console.log(`Canvas vs Remotion parity on explicit (x, y) cuts (${res.length} cuts):`);
    for (const r of res) {
      console.log(`  - ${r.scene} ${r.cut} @f${r.frame} [${r.kind} x=${r.x}, y=${r.y}]: sim=${r.similarityPct}% | MAE=${r.mae} | RMSE=${r.rmse} | <=15px=${r.pctWithin15}%`);
    }
  } else {
    const renderReview = process.argv.includes('--render-review');
    const renderReal = process.argv.includes('--render-real');
    const renderReal2 = process.argv.includes('--render-real2');
    const r = await runStats({ renderReview, renderReal, renderReal2 });
    console.log(`Layout stats over ${r.scenes} scenes:`);
    console.log('Before:', JSON.stringify(r.beforeCounts));
    console.log('After :', JSON.stringify(r.afterCounts));
    console.log(`Moved : ${r.movedCount} elements (p50=${r.p50ShiftPx}px, p90=${r.p90ShiftPx}px, max=${r.maxShiftPx}px)`);
    console.log(`bubblesBelowSpeakerFace=${r.bubblesBelowSpeakerFace}, warnings=${r.warningsCount}`);
    for (const w of r.warningsSample) console.log('  warn:', w);
    console.log(`Renderer drift check (> 8px): checked ${JSON.stringify(r.driftTotal.checked)}, drifts=${r.driftTotal.drifts.length}`);
    for (const d of r.driftTotal.drifts) {
      console.log(`  * ${d.scene} ${d.cut} @f${d.frame} [${d.kind}:${d.id}] ${d.note ?? `dx=${d.dx}, dy=${d.dy}, dw=${d.dw}, dh=${d.dh}`}`);
    }
    if (r.reviewPaths.length) {
      console.log('\nReview boards (fast-preview):');
      for (const p of r.reviewPaths) console.log('  -', p);
    }
    if (r.realReviewPaths.length) {
      console.log('\nReal-renderer review boards (scratch/review-layout/real):');
      for (const p of r.realReviewPaths) {
        console.log(`  - ${p.outFile} (fixed face:${p.fixedFace}, text:${p.fixedText}, total:${p.fixedCount}, maxShift:${p.maxShift}px)`);
      }
    }
    if (r.real2ReviewPaths.length) {
      console.log('\nReal-renderer review boards (scratch/review-layout/real2):');
      for (const p of r.real2ReviewPaths) {
        console.log(`  - ${p.outFile} (fixed face:${p.fixedFace}, text:${p.fixedText}, total:${p.fixedCount}, maxShift:${p.maxShift}px)`);
      }
    }
  }
}
