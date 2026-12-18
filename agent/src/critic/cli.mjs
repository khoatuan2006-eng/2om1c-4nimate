// CLI for P3.1 Critic Engine:
//   node visual-editor/critic/cli.mjs --stats [--real-masks] [--render-top-occluded]
//   node visual-editor/critic/cli.mjs --eval-labels
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { compilePlan, resolvePlan } from '../../../studio/src/scene-plan.mjs';
import { buildAudioTracks } from '../../../studio/src/scene-compiler/audio.mjs';
import { migrateScenePlan } from '../../../studio/src/scene-compiler/migrations.mjs';
import { fakeAudioPreset, fakeSelections, loadSnapshot, SNAPSHOT_DIR } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';
import { prepareCatalogSelections } from '../../../assets/src/assets/catalog-selection.mjs';
import { renderFastFrames } from '../../../story_workflow_ui/visual-editor/fast-preview.mjs';
import { catalog as loadRealCatalog } from '../../../assets/src/library-server.mjs';
import { mediaRoot } from '../../../projects/src/project-store.mjs';
import { preloadAlphaMasks } from './alpha-mask.mjs';
import { critiqueScene, resolveActorFaceStageRect } from './index.mjs';

const LABELED_DIR = resolve(import.meta.dirname, '../evals/labeled');

const RULE_COMPATIBLE_CODES = Object.freeze({
  C2: ['CAMERA_JUMP'],
  C6: ['BUBBLE_OCCLUDES_FACE', 'BUBBLE_OVERLAP'],
  C10: ['FACE_OCCLUDED', 'ACTOR_OUT_OF_FRAME'],
  C12: ['CAMERA_JUMP'],
  D1: ['EMPTY_FRAME_TOO_LONG'],
  A1: ['ORPHAN_CHILD_LAYER'],
});

async function compileWithStageIR(planInput, catalog, { cues = [], timingMode = 'draft' } = {}) {
  const { plan } = migrateScenePlan(planInput);
  const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
  const resolved = resolvePlan(plan, catalog);
  const selections = await fakeSelections(resolved.requests, catalog);
  return compilePlan(planInput, resolved, selections, { cues, timingMode, audioTracks, includeStageIR: true });
}

async function compileWithRealCatalog(planInput, realCatalog, { cues = [], timingMode = 'draft' } = {}) {
  const { plan } = migrateScenePlan(planInput);
  const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
  const resolved = resolvePlan(plan, realCatalog);
  const selections = {};
  const reqEntries = Object.entries(resolved.requests);
  for (let i = 0; i < Math.max(1, reqEntries.length); i += 50) {
    Object.assign(selections, await prepareCatalogSelections(Object.fromEntries(reqEntries.slice(i, i + 50)), {
      catalogReader: async () => realCatalog,
    }));
  }
  return compilePlan(planInput, resolved, selections, { cues, timingMode, audioTracks, includeStageIR: true });
}

function headerBannerBuffer(text, width = 960, height = 42) {
  const fontPath = resolve(import.meta.dirname, '../../../story_workflow_ui/visual-editor/fonts/baloo2-variable.ttf');
  if (existsSync(fontPath)) GlobalFonts.registerFromPath(fontPath, 'Baloo2');
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f8fafc';
  ctx.font = existsSync(fontPath) ? '700 18px Baloo2, sans-serif' : '700 18px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, 14, height / 2);
  return canvas.toBuffer('image/png');
}

export async function runStats({ realMasks = false, renderTopOccluded = false } = {}) {
  const { catalog, scenes } = loadSnapshot(SNAPSHOT_DIR);
  const counts = {};
  const examples = {};
  const faceSourceCounts = {};
  const estimatedActors = new Set();
  const occludedIssues = [];
  let totalIssues = 0;
  let maskCheckedScenes = 0;

  const realCatalog = (realMasks || renderTopOccluded) ? await loadRealCatalog() : null;
  const maskCache = new Map();
  const realCompiledByScene = new Map();

  for (const { name, fixture } of scenes) {
    const compiled = await compileWithStageIR(fixture.plan, catalog, {
      cues: fixture.cues ?? [],
      timingMode: fixture.timingMode ?? 'draft',
    });

    for (const cut of compiled.stageIR?.cuts ?? []) {
      for (const a of cut.actors ?? []) {
        const fr = resolveActorFaceStageRect(a, compiled.document);
        faceSourceCounts[fr.source] = (faceSourceCounts[fr.source] ?? 0) + 1;
        if (fr.source === 'estimated') {
          const layName = compiled.document?.layers?.[a.pieces?.[0]?.layerId]?.asset?.name?.split(' · ')?.[0];
          estimatedActors.add(`${a.who} (${layName ?? a.pieces?.[0]?.layerId ?? 'unknown'})`);
        }
      }
    }

    let res = critiqueScene(compiled, { plan: fixture.plan });
    if (realCatalog && (countsBeforeScene(res.issues, 'FACE_OCCLUDED') > 0 || name === 'naruto-hac-hoa__ep02__S01')) {
      const compiledReal = await compileWithRealCatalog(fixture.plan, realCatalog, {
        cues: fixture.cues ?? [],
        timingMode: fixture.timingMode ?? 'draft',
      });
      realCompiledByScene.set(name, compiledReal);
      const resRealPre = critiqueScene(compiledReal, { plan: fixture.plan });
      const occLayerIds = new Set();
      for (const it of resRealPre.issues) {
        if (it.code === 'FACE_OCCLUDED' && it.occluderLayer) occLayerIds.add(it.occluderLayer);
      }
      if (occLayerIds.size > 0) {
        maskCheckedScenes++;
        const alphaMasks = await preloadAlphaMasks(compiledReal.document, mediaRoot, { layerIds: occLayerIds, cache: maskCache });
        res = critiqueScene(compiledReal, { plan: fixture.plan, alphaMasks });
      } else {
        res = resRealPre;
      }
    }

    for (const issue of res.issues) {
      totalIssues++;
      counts[issue.code] = (counts[issue.code] ?? 0) + 1;
      (examples[issue.code] ??= []).push({ scene: name, ...issue });
      if (issue.code === 'FACE_OCCLUDED') {
        occludedIssues.push({ scene: name, fixture, ...issue });
      }
    }
  }

  occludedIssues.sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));

  const topOccluded = [];
  const seenKey = new Set();
  for (const item of occludedIssues) {
    const key = `${item.scene}|${item.cut}|${item.layer}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    topOccluded.push(item);
    if (topOccluded.length >= 5) break;
  }

  const reviewImages = [];
  if (renderTopOccluded && topOccluded.length) {
    const outDir = resolve(import.meta.dirname, '../../../story_workflow_ui/scratch/review-critic');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    for (let idx = 0; idx < topOccluded.length; idx++) {
      const item = topOccluded[idx];
      let compiledReal = realCompiledByScene.get(item.scene);
      if (!compiledReal) {
        compiledReal = await compileWithRealCatalog(item.fixture.plan, realCatalog, {
          cues: item.fixture.cues ?? [],
          timingMode: item.fixture.timingMode ?? 'draft',
        });
      }
      const cut = compiledReal.stageIR?.cuts?.find(c => `${c.beatId}.${c.cutIndex + 1}` === item.cut);
      const midFrame = cut ? Math.floor((cut.from + cut.to) / 2) : (item.frame ?? 0);
      const { buffers } = await renderFastFrames({
        document: compiledReal.document,
        frames: [midFrame],
        mediaDirectory: mediaRoot,
        watermark: false,
      });
      const frame960 = await sharp(buffers[0]).resize(960, 540, { fit: 'fill' }).png().toBuffer();
      const pctStr = Math.round((item.ratio ?? 0) * 100);
      const banner = headerBannerBuffer(`#${idx + 1} ${item.scene} ${item.cut} @f${midFrame} | ${pctStr}% (${item.faceSource}/${item.occluderMethod}) | occluder: ${item.occluder}`);
      const outPath = join(outDir, `top${idx + 1}_${item.scene}__${item.cut.replace('.', '_')}.png`);
      await sharp({ create: { width: 960, height: 582, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } } })
        .composite([{ input: banner, left: 0, top: 0 }, { input: frame960, left: 0, top: 42 }])
        .png()
        .toFile(outPath);
      reviewImages.push({ rank: idx + 1, ...item, midFrame, outPath });
    }
  }

  return {
    scenes: scenes.length,
    totalIssues,
    counts,
    examples,
    faceSourceCounts,
    estimatedActors: [...estimatedActors].sort(),
    maskCheckedScenes,
    topOccluded,
    reviewImages,
  };
}

function countsBeforeScene(issues, code) {
  let n = 0;
  for (const it of issues) if (it.code === code) n++;
  return n;
}

export async function runEvalLabels() {
  const { catalog } = loadSnapshot(SNAPSHOT_DIR);
  const files = existsSync(LABELED_DIR) ? readdirSync(LABELED_DIR).filter(f => f.endsWith('.json')).sort() : [];
  let totalDefects = 0;
  let caughtDefects = 0;
  const details = [];

  for (const f of files) {
    const data = JSON.parse(readFileSync(join(LABELED_DIR, f), 'utf8'));
    const defects = data.labels?.defects ?? [];
    const timingBeats = data.timingLock?.beats ?? {};
    const timedPlan = {
      ...data.plan,
      beats: (data.plan?.beats ?? []).map(b => ({
        ...b,
        frames: Number.isFinite(b.frames) ? b.frames : (timingBeats[b.id]?.frames ?? 90),
      })),
    };
    const compiled = await compileWithStageIR(timedPlan, catalog);
    const res = critiqueScene(compiled, { plan: timedPlan });

    for (const d of defects) {
      totalDefects++;
      const allowedCodes = RULE_COMPATIBLE_CODES[d.ruleId];
      const matches = res.issues.filter(i => {
        const sameCut = i.cut === d.cutId || (!i.cut && !d.cutId);
        if (!sameCut) return false;
        return !allowedCodes || allowedCodes.includes(i.code);
      });
      const caught = matches.length > 0;
      if (caught) caughtDefects++;
      details.push({
        scene: basename(f, '.json'),
        cutId: d.cutId,
        ruleId: d.ruleId,
        caught,
        matchedCodes: matches.map(m => m.code),
      });
    }
  }

  const recallPct = totalDefects ? +((caughtDefects / totalDefects) * 100).toFixed(1) : 100;
  return { files: files.length, totalDefects, caughtDefects, recallPct, details };
}

if (import.meta.main) {
  if (process.argv.includes('--eval-labels')) {
    const r = await runEvalLabels();
    console.log(`Labeled scenes: ${r.files} · Caught: ${r.caughtDefects}/${r.totalDefects} (${r.recallPct}%)`);
    for (const d of r.details) console.log(`  ${d.caught ? '✓' : '✗'} ${d.scene} ${d.cutId} [${d.ruleId}] → ${d.matchedCodes.join(', ') || 'miss'}`);
  } else {
    const realMasks = process.argv.includes('--real-masks');
    const renderTopOccluded = process.argv.includes('--render-top-occluded');
    const r = await runStats({ realMasks, renderTopOccluded });
    console.log(`Critic stats over ${r.scenes} scenes · total issues=${r.totalIssues} · realMasks=${realMasks} (${r.maskCheckedScenes} scenes checked)`);
    console.log('Face sources:', JSON.stringify(r.faceSourceCounts));
    if (r.estimatedActors.length) console.log('Estimated actors:', r.estimatedActors.join(', '));
    for (const [code, n] of Object.entries(r.counts).sort((a, b) => b[1] - a[1])) {
      console.log(`\n[${code}] count=${n}`);
      for (const ex of (r.examples[code] ?? []).slice(0, 5)) {
        console.log(`  - ${ex.scene} · cut=${ex.cut ?? '-'} · frame=${ex.frame} · ${ex.message}`);
      }
    }
    if (r.topOccluded.length) {
      console.log('\nTop 5 FACE_OCCLUDED:');
      r.topOccluded.forEach((it, idx) => {
        console.log(`  #${idx + 1}: ${it.scene} ${it.cut} (${Math.round((it.ratio ?? 0) * 100)}%, ${it.faceSource}/${it.occluderMethod}) — ${it.message}`);
      });
    }
    if (r.reviewImages.length) {
      console.log('\nReview images (fast-preview):');
      for (const img of r.reviewImages) console.log(`  - #${img.rank}: ${img.outPath}`);
    }
  }
}
