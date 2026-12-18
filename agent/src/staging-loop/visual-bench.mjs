#!/usr/bin/env node
// Visual bench: compile a scene plan against the real catalog (the scene-plan-cli path, no Studio data written), audit
// the first, middle and last frame of every cut, and optionally render those frames through Studio's Remotion
// composition. With --repair it runs the bounded geometric repair loop on a COPY of the plan and audits the result.
//   node visual-editor/staging-loop/visual-bench.mjs --plan <plan.json> --marks tanzaku-tavern.stage
//        --out <dir> [--relations <staging.json>] [--render] [--repair] [--rounds 3]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { catalog, catalogFilePath } from '../../../assets/src/library-server.mjs';
import { prepareLibraryImage } from '../../../studio/src/audio/prepared-media.mjs';
import { prepareCatalogSelections } from '../../../assets/src/assets/catalog-selection.mjs';
import { buildScene } from '../../../studio/src/scene-plan.mjs';
import { loadSetMarks } from './set-marks.mjs';
import { auditScene } from './visual-audit.mjs';

export const PROP_SIZES = JSON.parse(readFileSync(join(import.meta.dirname, 'prop-sizes.json'), 'utf8'));

/** Compile like scene-plan-cli: real catalog, artwork copied into <mediaDirectory>/library-assets. */
export async function compilePlan(plan, mediaDirectory) {
  mkdirSync(resolve(mediaDirectory, 'library-assets'), { recursive: true });
  const current = await catalog();
  const built = await buildScene(plan, {
    catalog: current,
    mediaDirectory,
    includeStageIR: true,
    prepareSelections: (requests) =>
      prepareCatalogSelections(requests, {
        catalogReader: async () => current,
        prepare: async (id) => {
          const file = catalogFilePath(id);
          if (!file) throw Error('Ảnh không thuộc kho: ' + id);
          return prepareLibraryImage(file, id, mediaDirectory);
        },
      }),
  });
  return {
    source: built.source,
    document: built.document,
    stageIR: built.stageIR,
    warnings: built.warnings ?? [],
  };
}

/** First, middle and last frame of every cut. */
export const cutFrames = (stageIR) =>
  stageIR.cuts.map((c) => ({
    cut: `${c.beatId}.${c.cutIndex + 1}`,
    from: c.from,
    to: c.to,
    f: [c.from, c.from + Math.floor((c.to - c.from) / 2), c.to - 1],
  }));

/** Interactions the director declared in the plan itself: an actor who steps in (motion step-in) toward the one they
 * face must end that cut close to them. Only DSL fields are read, never free text. */
export const APPROACH_GAP = Object.freeze([0.25, 0.65]);
export function relationsFromPlan(plan) {
  const byBeat = new Map();
  for (const b of plan.beats)
    for (const [ci, c] of (b.cuts ?? []).entries())
      for (const a of c.actors ?? []) {
        const motion = typeof a.motion === 'string' ? a.motion : a.motion?.type;
        if (motion === 'step-in' && a.faceTo)
          byBeat.set(b.id, [
            ...(byBeat.get(b.id) ?? []),
            {
              type: 'approach',
              a: a.who,
              b: a.faceTo,
              gap: [...APPROACH_GAP],
              cutIndex: ci,
              phase: 'end',
              source: `${b.id}.${ci + 1} motion step-in + faceTo`,
            },
          ]);
      }
  return (beatId) => byBeat.get(beatId) ?? [];
}

/** Interactions declared per beat in a staging file (staging-loop format), tagged with their provenance. */
export function relationsFrom(stagingFile) {
  if (!stagingFile) return () => [];
  const s = JSON.parse(readFileSync(stagingFile, 'utf8'));
  const byBeat = new Map(
    s.beats.map((b) => [b.id, b.relations.map((r) => ({ ...r, source: 'staging-loop' }))]),
  );
  return (beatId) => byBeat.get(beatId) ?? [];
}

export async function renderFrames({ built, frames, out }) {
  const { captureCompositionFrames, closeCaptureBrowser } =
    await import('../../../studio/src/preview-evidence.mjs');
  const full = { ...built.source, document: built.document, from: 0, to: built.source.duration };
  const project = {
    id: 'visual-bench',
    title: full.title ?? full.id,
    revision: 0,
    fps: 30,
    width: 1920,
    height: 1080,
    sceneOrder: [full.id],
    lockedPrefix: [],
    duration: full.duration,
    scenes: [full],
  };
  mkdirSync(resolve(out, 'work'), { recursive: true });
  let images;
  try {
    images = await captureCompositionFrames({
      project,
      scene: full,
      frames,
      workDirectory: resolve(out, 'work'),
      mediaDirectory: resolve(out, 'media'),
    });
  } finally {
    await closeCaptureBrowser();
  }
  frames.forEach((f, i) => writeFileSync(resolve(out, `frame-${String(f).padStart(4, '0')}.png`), images[i]));
}

export async function auditPlan({ plan, out, marks, relationsFor, reuse = false }) {
  const cached = resolve(out, 'compiled.json');
  const built =
    reuse && existsSync(cached)
      ? JSON.parse(readFileSync(cached, 'utf8'))
      : await compilePlan(plan, resolve(out, 'media'));
  const cuts = cutFrames(built.stageIR),
    frames = cuts.flatMap((c) => c.f);
  const audit = await auditScene({
    document: built.document,
    stageIR: built.stageIR,
    plan,
    frames,
    mediaDirectory: resolve(out, 'media'),
    marks,
    sizes: PROP_SIZES,
    relationsFor,
  });
  return { built, cuts, frames, audit };
}

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0
    ? process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined
      ? true
      : process.argv[i + 1]
    : dflt;
};

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const t0 = Date.now();
  const out = resolve(arg('out')),
    plan = JSON.parse(readFileSync(resolve(arg('plan')), 'utf8'));
  const marks = loadSetMarks(arg('marks'));
  const relationsFor =
    arg('relations') && arg('relations') !== true ? relationsFrom(arg('relations')) : relationsFromPlan(plan);
  mkdirSync(out, { recursive: true });
  if (arg('repair')) {
    const { repairLoop } = await import('./plan-repair.mjs');
    let baseline;
    if (arg('baseline')) {
      baseline = await auditPlan({ plan, out: resolve(arg('baseline')), marks, relationsFor, reuse: true });
      baseline.out = resolve(arg('baseline'));
    }
    const res = await repairLoop({
      plan,
      out,
      marks,
      sizes: PROP_SIZES,
      relationsFor,
      rounds: Number(arg('rounds', 3)),
      auditPlan,
      baseline,
      strict: Boolean(arg('strict')),
      skip: arg('skip') && arg('skip') !== true ? String(arg('skip')).split(',') : [],
    });
    writeFileSync(join(out, 'audit.json'), JSON.stringify(res.best.audit, null, 1));
    writeFileSync(
      join(out, 'compiled.json'),
      JSON.stringify({
        document: res.best.built.document,
        stageIR: res.best.built.stageIR,
        source: res.best.built.source,
      }),
    );
    writeFileSync(join(out, 'staging-overlay.json'), JSON.stringify(res.overlay, null, 1));
    if (arg('render')) {
      const frames = res.best.audit.perFrame.map((p) => p.frame);
      await renderFrames({ built: res.best.built, frames, out: res.best.out });
      console.log('rendered', frames.length, 'frames into', res.best.out);
    }
    writeFileSync(join(out, 'repair-log.json'), JSON.stringify(res.log, null, 1));
    writeFileSync(join(out, 'plan.repaired.json'), JSON.stringify(res.plan, null, 1));
    console.log(
      JSON.stringify({
        kept: res.log.kept,
        rounds: res.log.rounds.map((r) => ({
          round: r.round,
          fixes: r.fixes,
          ops: r.ops,
          before: r.before,
          after: r.after,
          newErrors: r.newErrors.length,
          decision: r.decision,
        })),
      }),
    );
  } else {
    const { built, cuts, frames, audit } = await auditPlan({
      plan,
      out,
      marks,
      relationsFor,
      reuse: Boolean(arg('reuse')),
    });
    writeFileSync(
      join(out, 'compiled.json'),
      JSON.stringify({ document: built.document, stageIR: built.stageIR, source: built.source }),
    );
    writeFileSync(join(out, 'cuts.json'), JSON.stringify(cuts));
    writeFileSync(join(out, 'audit.json'), JSON.stringify(audit, null, 1));
    console.log(
      JSON.stringify({
        frames: audit.frames,
        instances: audit.instances,
        unique: audit.uniqueDefects,
        errors: audit.errorsUnique,
        byCodeUnique: audit.byCodeUnique,
        compileAndAuditMs: Date.now() - t0,
      }),
    );
    if (arg('render')) {
      await renderFrames({ built, frames, out });
      console.log('rendered', frames.length, 'frames in', Date.now() - t0, 'ms');
    }
  }
}
