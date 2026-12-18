// CLI for P3.5 Typography Engine:
//   node visual-editor/typography/cli.mjs --stats [--render-review] [--parity]
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import {
  auditSubtitleSync,
  auditTextLines,
  getTypographyPreset,
  panelTypographyRole,
  wrapVietnamese,
} from './index.mjs';
import { readEpisodeSubtitleTimings, wordsForSubtitleCue } from './episode-timings.mjs';
import { splitSubtitleSegments } from '../composition/fx-presets.mjs';
import { compilePlan, resolvePlan } from '../scene-plan.mjs';
import { buildAudioTracks } from '../scene-compiler/audio.mjs';
import { migrateScenePlan } from '../scene-compiler/migrations.mjs';
import { fakeAudioPreset, fakeSelections, loadSnapshot, SNAPSHOT_DIR } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';
import { prepareCatalogSelections } from '../../../assets/src/assets/catalog-selection.mjs';
import { compileContinuityEpisode } from '../../../agent/src/continuity/index.mjs';
import { captureCanvasFrames } from '../canvas-renderer/node-backend.mjs';
import { compileFrameIR } from '../canvas-renderer/frame-ir.mjs';
import { captureCompositionFrames, closeCaptureBrowser } from '../../../story_workflow_ui/visual-editor/preview-evidence.mjs';
import { compareImageBuffers } from '../../../agent/src/evals/renderer-parity.mjs';
import { catalog as loadRealCatalog } from '../../../assets/src/library-server.mjs';
import { mediaRoot } from '../../../projects/src/project-store.mjs';

const FONT_PATH = resolve(import.meta.dirname, '../../../story_workflow_ui/visual-editor/fonts/baloo2-variable.ttf');
if (existsSync(FONT_PATH)) GlobalFonts.registerFromPath(FONT_PATH, 'Baloo2');
const HEADER_FONT = existsSync(FONT_PATH) ? 'Baloo2, sans-serif' : 'sans-serif';
const HEADER_H = 112;
const REVIEW_SPECS = [
  { scene: 'naruto-hac-hoa__ep03__S02', cut: 'b6.4', frame: 378 },
  { scene: 'naruto-hac-hoa__ep02__S04', cut: 'b27.1', frame: 196 },
  { scene: 'naruto-hac-hoa__ep05__S06', cut: 'b28.1', frame: 1015 },
  { scene: 'naruto-hac-hoa__ep01__S05', cut: 'b26.3', frame: 417 },
];

async function compileVariant(fixture, catalog, enabled, prepareSelections = fakeSelections) {
  const input = f => enabled ? { ...f.plan, stage: { ...f.plan.stage, typography: 'v2' } } : f.plan;
  const rows = [...(fixture.continuity?.before ?? []), fixture];
  const variants = rows.map(input);
  const compile = async (effective, authored) => {
    const row = rows[variants.indexOf(authored)];
    const { plan } = migrateScenePlan(effective);
    const { typography, ...baseStage } = plan.stage ?? {};
    const resolutionPlan = typography ? { ...plan, stage: Object.keys(baseStage).length ? baseStage : undefined } : plan;
    const resolved = resolvePlan(resolutionPlan, catalog);
    const selections = await prepareSelections(resolved.requests, catalog);
    const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
    return compilePlan(effective, resolved, selections, { cues: row.cues ?? [], timingMode: row.timingMode, audioTracks,
      includeStageIR: rows.length > 1 });
  };
  if (rows.length === 1) return compile(variants[0], variants[0]);
  const compiled = await compileContinuityEpisode(variants, { catalog, castingLock: fixture.continuity.castingLock, compile });
  return compiled.at(-1).result;
}

async function prepareReviewSelections(requests, realCatalog) {
  const all = {}, entries = Object.entries(requests);
  for (let i = 0; i < entries.length; i += 50) {
    Object.assign(all, await prepareCatalogSelections(Object.fromEntries(entries.slice(i, i + 50)), { catalogReader: async () => realCatalog }));
  }
  return all;
}

function wrapLegacyCanvas(ctx, text, maxW, fontCss) {
  ctx.font = fontCss;
  const paragraphs = String(text ?? '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const cand = `${cur} ${words[i]}`;
      if (ctx.measureText(cand).width <= maxW) cur = cand;
      else { lines.push(cur); cur = words[i]; }
    }
    lines.push(cur);
  }
  return lines;
}

function renderHeaderStrip(title, timingLabel, spokenText) {
  const canvas = createCanvas(1920, HEADER_H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1920, HEADER_H);
  ctx.fillStyle = '#334155';
  ctx.fillRect(959, 62, 2, 50);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 18px ${HEADER_FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, 16, 19);
  ctx.font = `500 18px ${HEADER_FONT}`;
  const lines = wrapLegacyCanvas(ctx, `${timingLabel}: ${spokenText}`, 1888, ctx.font);
  for (const [i, line] of lines.entries()) ctx.fillText(line, 16, 41 + i * 19);
  ctx.fillText('Tắt typography v2', 16, 91);
  ctx.fillStyle = '#fde047';
  ctx.fillText('Bật typography v2', 976, 91);
  return canvas.toBuffer('image/png');
}

function measureCompiledTypography(compiled, ctx, isV2) {
  const subPreset = getTypographyPreset('subtitle');
  const subFont = `${subPreset.fontWeight} ${subPreset.fontSize}px ${subPreset.fontFamily}`;
  const metrics = {
    rawSubCues: 0,
    rawSubOver2Lines: 0,
    segSubTotal: 0,
    segSubOver2Lines: 0,
    segSubEllipsisRisk: 0,
    subEllipsis: 0,
    subOrphans: 0,
    subBadBreaks: 0,
    bubbles: 0,
    bubbleOrphans: 0,
    bubbleBadBreaks: 0,
    cjkErrors: 0,
  };
  const examples = [];

  for (const q of compiled.source.subtitleCues ?? []) {
    metrics.rawSubCues++;
    const rawLines = isV2
      ? wrapVietnamese(String(q.text ?? '').trim(), subPreset.maxWidth, { ...subPreset, ctx })
      : wrapLegacyCanvas(ctx, q.text ?? '', subPreset.maxWidth, subFont);
    if (rawLines.length > 2) metrics.rawSubOver2Lines++;

    const segs = isV2
      ? [{ text: String(q.text ?? '').trim() }]
      : splitSubtitleSegments(q.text ?? '', 84);
    for (const s of segs) {
      metrics.segSubTotal++;
      const lines = isV2
        ? wrapVietnamese(s.text, subPreset.maxWidth, { ...subPreset, ctx })
        : wrapLegacyCanvas(ctx, s.text, subPreset.maxWidth, subFont);
      const a = auditTextLines(lines, { maxLines: 2, originalText: q.text ?? '' });
      metrics.segSubOver2Lines += a.overMaxLines;
      if (lines.some(line => line.includes('…'))) metrics.subEllipsis++;
      metrics.subOrphans += a.orphan;
      metrics.subBadBreaks += a.numberUnitBreak + a.leadingPunct + a.detachedDiacritic;
      if (a.cjkError) metrics.cjkErrors++;
      if ((a.orphan || a.overMaxLines || a.numberUnitBreak || a.leadingPunct || a.detachedDiacritic) && examples.length < 12) {
        examples.push({ kind: 'sub', cueId: q.cueId, lines, from: q.from, to: q.to });
      }
    }
  }
  metrics.segSubEllipsisRisk = isV2 ? metrics.segSubOver2Lines : metrics.rawSubOver2Lines;

  for (const p of compiled.source.panels ?? []) {
    metrics.bubbles++;
    const role = panelTypographyRole(p.style ?? 'system', p.variant ?? 'normal');
    const preset = getTypographyPreset(role);
    const maxW = Math.max(80, (p.width ?? 880) - preset.padX * 2);
    const fontCss = `${preset.italic ? 'italic ' : ''}${preset.fontWeight} ${preset.fontSize}px ${preset.fontFamily}`;
    const lines = isV2
      ? wrapVietnamese(p.text ?? '', maxW, { ...preset, ctx })
      : wrapLegacyCanvas(ctx, p.text ?? '', maxW, fontCss);
    const a = auditTextLines(lines, { originalText: p.text ?? '' });
    metrics.bubbleOrphans += a.orphan;
    metrics.bubbleBadBreaks += a.numberUnitBreak + a.leadingPunct + a.detachedDiacritic;
    if (a.cjkError) metrics.cjkErrors++;
    if (a.orphan && examples.length < 16) {
      examples.push({ kind: 'bubble', id: p.id, lines, from: p.from, to: p.to });
    }
  }

  return { metrics, examples };
}


function activeCue(compiled, frame) {
  return (compiled.source.subtitleCues ?? []).find(cue => frame >= cue.from && frame < cue.to);
}

function timingLabel(source) {
  if (source === 'word-timing') return 'Câu đang nói theo mốc từ';
  if (source === 'word-timing-bound') return 'Câu đang nói theo mốc từ lân cận';
  return 'Câu ở frame theo tỉ lệ số chữ (thiếu mốc từ)';
}

export async function runStats({ renderReview = false } = {}) {
  const { catalog, scenes } = loadSnapshot(SNAPSHOT_DIR);
  const ctx = createCanvas(1920, 1080).getContext('2d');
  const before = {}, after = { crossSentence: 0, earlyReveal: 0, unmapped: 0, missingWords: 0, timedCues: 0, estimatedCues: 0 };
  const reviewFrames = [], reviewPaths = [], examples = [];

  for (const { name, fixture } of scenes) {
    const sceneCatalog = fixture.catalog ?? catalog;
    const compiledOff = await compileVariant(fixture, sceneCatalog, false);
    const compiledOn = await compileVariant(fixture, sceneCatalog, true);
    for (const [target, compiled, enabled] of [[before, compiledOff, false], [after, compiledOn, true]]) {
      const result = measureCompiledTypography(compiled, ctx, enabled);
      if (enabled) examples.push(...result.examples.map(example => ({ scene: name, ...example })));
      for (const [key, count] of Object.entries(result.metrics)) {
        target[key] = (target[key] ?? 0) + count;
      }
    }
    const offCues = compiledOff.source.subtitleCues ?? [];
    const onCues = compiledOn.source.subtitleCues ?? [];
    const plan = fixture.plan, fps = plan.timing?.fps ?? 30;
    const episodeTimings = readEpisodeSubtitleTimings(plan);
    for (const q of offCues) {
      const children = onCues.filter(c => c.cueId === q.cueId || String(c.cueId).startsWith(q.cueId + '-t'));
      const sync = auditSubtitleSync(q.text ?? '', children, { from: q.from, to: q.to, fps,
        words: wordsForSubtitleCue(plan, q, episodeTimings) });
      for (const [key, count] of Object.entries(sync)) after[key] += count;
    }
    const spec = REVIEW_SPECS.find(r => r.scene === name);
    if (spec) {
      const cue = activeCue(compiledOn, spec.frame);
      reviewFrames.push({ ...spec, timingSource: cue?.timingSource ?? null,
        shownFrom: cue?.from ?? null, shownTo: cue?.to ?? null, spokenText: cue?.text.trim().replace(/\n/g, ' ') ?? '' });
    }
  }

  if (renderReview) {
    const outDir = resolve(import.meta.dirname, '../../../story_workflow_ui/scratch/review-typography');
    mkdirSync(outDir, { recursive: true });
    const realCatalog = await loadRealCatalog();
    for (const spec of REVIEW_SPECS) {
      const { fixture } = scenes.find(row => row.name === spec.scene);
      const [off, on] = await Promise.all([false, true].map(enabled => compileVariant(fixture, realCatalog, enabled, prepareReviewSelections)));
      const shot = on.source.shots.find(s => s.label === spec.cut);
      if (!shot || spec.frame < shot.from || spec.frame >= shot.to) throw new Error('Frame nằm ngoài cut ' + spec.scene + ' ' + spec.cut);
      const cue = activeCue(on, spec.frame);
      const spokenText = cue?.text.trim().replace(/\n/g, ' ') ?? '(không có cue)';
      const [left, right] = await Promise.all([off, on].map(compiled => captureCanvasFrames({
        project: { fps: compiled.source.fps ?? 30 },
        scene: { ...compiled.source, document: compiled.document },
        frames: [spec.frame], mediaDirectory: mediaRoot, scale: 0.5,
      }).then(([buffer]) => buffer)));
      const label = spec.scene + ' ' + spec.cut + ' @f' + spec.frame;
      const header = renderHeaderStrip(label, timingLabel(cue?.timingSource), spokenText);
      const outFile = join(outDir, spec.scene + '__' + spec.cut.replace('.', '_') + '.png');
      await sharp({ create: { width: 1920, height: 540 + HEADER_H, channels: 4, background: '#0f172a' } })
        .composite([{ input: header, left: 0, top: 0 }, { input: left, left: 0, top: HEADER_H }, { input: right, left: 960, top: HEADER_H }])
        .png().toFile(outFile);
      reviewPaths.push({ ...spec, outFile, timingSource: cue?.timingSource ?? null, spokenText });
    }
  }
  return { scenes: scenes.length, before, after, examples, reviewFrames, reviewPaths };
}

export async function runParityChecks() {
  const { scenes } = loadSnapshot(SNAPSHOT_DIR);
  const realCatalog = await loadRealCatalog();
  const workDir = join(tmpdir(), 'doyin-typography-parity-cache', 'req');
  mkdirSync(workDir, { recursive: true });
  const results = [];
  try {
    for (const spec of REVIEW_SPECS) {
      const { fixture } = scenes.find(s => s.name === spec.scene);
      const compiled = await compileVariant(fixture, realCatalog, true, prepareReviewSelections);
      const cue = activeCue(compiled, spec.frame);
      const scene = { ...compiled.source, cues: [], audioTracks: [], document: compiled.document };
      const { subtitle } = compileFrameIR(scene, spec.frame, { fps: compiled.source.fps, skipWrapper: true });
      const remotionCues = splitSubtitleSegments(cue?.text ?? '', 84);
      const expected = subtitle?.text ?? '';
      const sameCaption = cue ? remotionCues.length === 1 && remotionCues[0].text === expected : !expected;
      const project = { id: 'typography-parity', fps: scene.fps ?? 30, width: 1920, height: 1080 };
      const opts = { project, scene, frames: [spec.frame], mediaDirectory: mediaRoot, scale: 0.5, imageFormat: 'png' };
      const [remotion] = await captureCompositionFrames({ ...opts, workDirectory: workDir, rendererMode: 'remotion' });
      const [canvas] = await captureCanvasFrames(opts);
      const { similarity, mae, rmse, pctWithin15 } = await compareImageBuffers(remotion, canvas);
      results.push({ ...spec, sameCaption, similarity, mae, rmse, pctWithin15 });
    }
  } finally {
    await closeCaptureBrowser();
  }
  return results;
}

if (import.meta.main) {
  const args = new Set(process.argv.slice(2));
  const doParity = args.has('--parity');
  const doStats = args.has('--stats') || !doParity;
  const renderReview = args.has('--render-review');
  if (doStats) {
    const res = await runStats({ renderReview });
    console.log(JSON.stringify(res, null, 2));
  }
  if (doParity) {
    const parity = await runParityChecks();
    console.log('TYPOGRAPHY_PARITY:', JSON.stringify(parity, null, 2));
    if (parity.some(r => !r.sameCaption || r.similarity < 0.92)) process.exitCode = 1;
  }
}
