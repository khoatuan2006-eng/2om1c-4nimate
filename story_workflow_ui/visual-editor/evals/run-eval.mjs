// Golden Eval & Real-Episode Harness Runner for Studio 3022 Agent Pipeline.
//   node visual-editor/evals/run-eval.mjs [--out=eval-latest.json] [--compare=eval-prev.json]
//   node visual-editor/evals/run-eval.mjs --series=naruto-hac-hoa --episode=ep07 [--out=...] [--compare=...]
import { sceneInputs } from '../pipeline/scene-scope.mjs';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, loadSeriesBible, nowIso, readJson, runCli, writeJson } from '../pipeline/common.mjs';
import { readMetrics, summarizeMetrics } from '../pipeline/metrics.mjs';
import { ruleChecks } from '../pipeline/rule-guards.mjs';
import { composePlan, guardDirection, guardScene, listSceneFiles } from '../pipeline/stage4-direct.mjs';
import { validateReviewReport } from '../pipeline/stage5-qa.mjs';
import { storyboardPath, validateStoryboard } from '../pipeline/storyboard.mjs';
import { buildScene, validatePlan } from '../scene-plan.mjs';
import { EVAL_CASTING_LOCK, EVAL_CATALOG, EVAL_PREPARE_SELECTIONS, GOLDEN_SCENES, NEGATIVE_MUTANTS } from './golden-scenes.mjs';

/** Golden scenes check compile and guards, not media: audio presets resolve to stand-ins, so the eval copies no
 *  music into Studio's media folder and runs on a machine without motion_intro/public (CI). */
const EVAL_AUDIO_PRESET = async (preset, { kind = 'sfx' } = {}) => ({ publicPath: `audio/eval-${kind}-${preset}.mp3`, contentHash: `eval-${kind}-${preset}`, durationSec: 1.2 });

/** Run all in-memory Golden Scenes (including real buildScene compilation) and Negative Mutants. */
export async function runGoldenEval() {
  const tempDir = mkdtempSync(join(tmpdir(), 'doyin-eval-'));
  const goldenResults = [];
  const mutantResults = [];
  try {
    for (const g of GOLDEN_SCENES) {
      const timingPath = join(tempDir, `${g.id}.timing.json`);
      writeJson(timingPath, g.timingLock);
      const storyScene = g.storyBeats.scenes[0];
      const sbRes = validateStoryboard(g.storyboard, storyScene);
      const dirRes = guardDirection(g.direction);
      const composed = composePlan({
        direction: g.direction,
        storyBeats: g.storyBeats,
        castingLock: EVAL_CASTING_LOCK,
        timingLock: g.timingLock,
        paths: { timingLock: timingPath },
        config: {},
      });
      const guard = composed.plan
        ? guardScene({ plan: composed.plan, timingLock: g.timingLock, castingLock: EVAL_CASTING_LOCK, seriesBible: g.seriesBible })
        : { errors: [], warnings: [], stats: {} };

      let compileOk = false;
      let compileError = null;
      if (composed.plan) {
        try {
          const compilePlan = {
            ...composed.plan,
            timing: { mode: 'draft', fps: g.timingLock.fps ?? 30 },
            beats: composed.plan.beats.map(b => ({ ...b, frames: g.timingLock.beats[b.id].frames })),
          };
          validatePlan(compilePlan);
          await buildScene(compilePlan, { catalog: EVAL_CATALOG, prepareSelections: EVAL_PREPARE_SELECTIONS, prepareAudioPreset: EVAL_AUDIO_PRESET });
          compileOk = true;
        } catch (err) {
          compileError = err.message;
        }
      }

      const errors = [...sbRes.errors, ...dirRes.errors, ...composed.errors, ...guard.errors, ...(compileError ? [compileError] : [])];
      const warnings = [...sbRes.warnings, ...guard.warnings];
      const withinWarnBudget = warnings.length <= (g.maxWarnings ?? 0);
      const passed = errors.length === 0 && compileOk && withinWarnBudget;
      goldenResults.push({
        id: g.id,
        category: g.category,
        passed,
        compileOk,
        errors,
        warnings,
        maxWarnings: g.maxWarnings ?? 0,
        cuts: guard.stats?.cuts ?? 0,
        authoringOps: guard.stats?.authoringOps ?? 0,
      });
    }

    for (const m of NEGATIVE_MUTANTS) {
      let messages = [];
      if (m.kind === 'guard') {
        const res = ruleChecks(m.plan, m.flat, 960, { seriesBible: m.seriesBible });
        messages = [...res.errors, ...res.warnings];
      } else if (m.kind === 'stage4-guard') {
        const composed = composePlan({
          direction: m.direction,
          storyBeats: m.storyBeats,
          castingLock: EVAL_CASTING_LOCK,
          timingLock: m.timingLock,
          paths: { timingLock: join(tempDir, `${m.id}.timing.json`) },
          config: {},
        });
        const guard = composed.plan ? guardScene({ plan: composed.plan, timingLock: m.timingLock, castingLock: EVAL_CASTING_LOCK }) : { errors: [], warnings: [] };
        messages = [...composed.errors, ...guard.errors, ...guard.warnings];
      } else if (m.kind === 'storyboard') {
        const res = validateStoryboard(m.storyboard, m.sceneStory);
        messages = [...res.errors, ...res.warnings];
      } else if (m.kind === 'review') {
        const res = validateReviewReport(m.review, { packet: m.packet });
        messages = res.errors;
      }
      const caught = messages.some(msg => m.expectMatch.test(msg));
      mutantResults.push({ id: m.id, kind: m.kind, caught, messages });
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  const goldenPassed = goldenResults.filter(r => r.passed).length;
  const compilePassed = goldenResults.filter(r => r.compileOk).length;
  const mutantCaught = mutantResults.filter(r => r.caught).length;
  const totalWarnings = goldenResults.reduce((n, r) => n + r.warnings.length, 0);

  return {
    version: 1,
    generatedAt: nowIso(),
    mode: 'golden',
    summary: {
      goldenTotal: goldenResults.length,
      goldenPassed,
      goldenPassRate: goldenResults.length ? +(goldenPassed / goldenResults.length).toFixed(3) : 1,
      compilePassed,
      mutantTotal: mutantResults.length,
      mutantCaught,
      mutantCatchRate: mutantResults.length ? +(mutantCaught / mutantResults.length).toFixed(3) : 1,
      totalWarnings,
    },
    goldenResults,
    mutantResults,
  };
}

/** Evaluate an actual preproduction episode directory offline (Stage 3.5 + Stage 4 + Stage 5 review + metrics). */
export function runEpisodeEval({ series, episode, root }) {
  const paths = episodePaths({ series, episode, root });
  const storyBeats = readJson(paths.storyBeats);
  const seriesBible = loadSeriesBible(paths);
  const sceneFiles = listSceneFiles(paths);
  const scenes = [];
  const warningRuleCounts = {};

  for (const file of sceneFiles) {
    const direction = readJson(join(paths.scenesDir, file));
    const sceneStory = storyBeats.scenes.find(s => s.id === direction.scene);
    const inputs = sceneInputs(paths, direction.scene);
    const castingLock = readJson(inputs.castingLock);
    const timingLock = readJson(inputs.timingLock);
    const composed = composePlan({ direction, storyBeats, castingLock, timingLock, paths: inputs, config: {} });
    const guard = composed.plan ? guardScene({ plan: composed.plan, timingLock, castingLock, seriesBible }) : { errors: [], warnings: [], stats: {} };
    const sbFile = storyboardPath(paths, direction.scene);
    const hasStoryboard = existsSync(sbFile);
    const sbRes = hasStoryboard ? validateStoryboard(readJson(sbFile), sceneStory) : { ok: false, errors: [], warnings: [] };
    const revFile = join(paths.scenesDir, `${direction.scene}.review.json`);
    const review = existsSync(revFile) ? readJson(revFile) : null;
    const errors = [...guardDirection(direction).errors, ...composed.errors, ...(hasStoryboard ? sbRes.errors : []), ...guard.errors];
    const warnings = [...(hasStoryboard ? sbRes.warnings : []), ...guard.warnings];
    for (const w of warnings) {
      const m = /\[([A-Za-z0-9_-]+)\]/.exec(w);
      if (m) warningRuleCounts[m[1]] = (warningRuleCounts[m[1]] ?? 0) + 1;
    }
    scenes.push({
      id: direction.scene,
      passed: errors.length === 0,
      errorsCount: errors.length,
      warningsCount: warnings.length,
      hasStoryboard,
      storyboardOk: sbRes.ok,
      reviewVerdict: review?.verdict ?? null,
      errors,
      warnings,
    });
  }

  const metricsSummary = summarizeMetrics(readMetrics(paths, { episode }));
  const guardCleanCount = scenes.filter(s => s.passed).length;
  return {
    version: 1,
    generatedAt: nowIso(),
    mode: 'episode',
    series,
    episode,
    summary: {
      scenesTotal: scenes.length,
      guardCleanCount,
      guardPassRate: scenes.length ? +(guardCleanCount / scenes.length).toFixed(3) : null,
      storyboardCoveredCount: scenes.filter(s => s.hasStoryboard && s.storyboardOk).length,
      reviewPassCount: scenes.filter(s => s.reviewVerdict === 'pass').length,
      totalErrors: scenes.reduce((n, s) => n + s.errorsCount, 0),
      totalWarnings: scenes.reduce((n, s) => n + s.warningsCount, 0),
      warningRuleCounts,
      metrics: metricsSummary,
    },
    scenes,
  };
}

/** Compare current golden/episode eval report against a baseline report. */
export function compareEvalReports(current, baseline) {
  if (!baseline || current.mode !== baseline.mode) return null;
  if (current.mode === 'golden') {
    const prevMap = new Map((baseline.goldenResults ?? []).map(r => [r.id, r]));
    const regressedCases = [], improvedCases = [];
    for (const cur of current.goldenResults ?? []) {
      const prev = prevMap.get(cur.id);
      if (!prev) continue;
      if (prev.passed && !cur.passed) regressedCases.push(cur.id);
      else if (!prev.passed && cur.passed) improvedCases.push(cur.id);
    }
    return {
      goldenPassDelta: +(current.summary.goldenPassRate - baseline.summary.goldenPassRate).toFixed(3),
      mutantCatchDelta: +(current.summary.mutantCatchRate - baseline.summary.mutantCatchRate).toFixed(3),
      warningDelta: current.summary.totalWarnings - baseline.summary.totalWarnings,
      regressedCases,
      improvedCases,
    };
  }
  const prevMap = new Map((baseline.scenes ?? []).map(s => [s.id, s]));
  const regressedCases = [], improvedCases = [];
  for (const cur of current.scenes ?? []) {
    const prev = prevMap.get(cur.id);
    if (!prev) continue;
    if (prev.passed && !cur.passed) regressedCases.push(cur.id);
    else if (!prev.passed && cur.passed) improvedCases.push(cur.id);
  }
  return {
    guardPassDelta: current.summary.guardPassRate !== null && baseline.summary.guardPassRate !== null
      ? +(current.summary.guardPassRate - baseline.summary.guardPassRate).toFixed(3) : null,
    warningDelta: current.summary.totalWarnings - baseline.summary.totalWarnings,
    regressedCases,
    improvedCases,
  };
}

export function formatEvalReport(report, comparison = null) {
  const lines = [];
  if (report.mode === 'golden') {
    const s = report.summary;
    lines.push(
      `# Golden Eval Report`,
      '',
      `- **Golden Scenes:** ${s.goldenPassed}/${s.goldenTotal} pass (${Math.round(s.goldenPassRate * 100)}%) · compile: ${s.compilePassed}/${s.goldenTotal} · warnings: ${s.totalWarnings}`,
      `- **Negative Mutants:** ${s.mutantCaught}/${s.mutantTotal} caught (${Math.round(s.mutantCatchRate * 100)}%)`,
      '',
    );
    for (const g of report.goldenResults) {
      lines.push(`- ${g.passed ? '✓' : '✗'} ${g.id} (${g.category}) — ${g.cuts} cuts, ~${g.authoringOps} ops, ${g.errors.length} errors, ${g.warnings.length} warnings`);
      for (const e of g.errors) lines.push(`    ✗ ${e}`);
      for (const w of g.warnings) lines.push(`    ⚠ ${w}`);
    }
    for (const m of report.mutantResults) {
      lines.push(`- ${m.caught ? '✓' : '✗'} mutant ${m.id} (${m.kind}) — ${m.caught ? 'caught' : 'MISSED'}`);
    }
    if (comparison) {
      lines.push('', `## So sánh baseline: passDelta=${comparison.goldenPassDelta}, mutantDelta=${comparison.mutantCatchDelta}, warnDelta=${comparison.warningDelta}`);
      if (comparison.regressedCases.length) lines.push(`- ✗ Tụt hạng: ${comparison.regressedCases.join(', ')}`);
      if (comparison.improvedCases.length) lines.push(`- ✓ Cải thiện: ${comparison.improvedCases.join(', ')}`);
    }
  } else {
    const s = report.summary;
    lines.push(
      `# Episode Eval · ${report.series} / ${report.episode}`,
      '',
      `- **Scenes clean:** ${s.guardCleanCount}/${s.scenesTotal} · **Storyboards:** ${s.storyboardCoveredCount}/${s.scenesTotal} · **Review pass:** ${s.reviewPassCount}/${s.scenesTotal}`,
      `- **Totals:** ${s.totalErrors} errors, ${s.totalWarnings} warnings`,
    );
    if (comparison) {
      lines.push(`- **So sánh baseline:** guardPassDelta=${comparison.guardPassDelta ?? '—'}, warnDelta=${comparison.warningDelta}`);
    }
  }
  return lines.join('\n');
}

export async function main({ flags }, { log = console.log } = {}) {
  const report = flags.series && flags.episode
    ? runEpisodeEval({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined })
    : await runGoldenEval();
  const baseline = flags.compare ? readJson(resolve(String(flags.compare)), null) : null;
  const comparison = compareEvalReports(report, baseline);
  if (flags.out) writeJson(resolve(String(flags.out)), report);
  log(flags.json ? JSON.stringify({ report, comparison }, null, 2) : formatEvalReport(report, comparison));
  if (report.mode === 'golden') {
    if (report.summary.goldenPassed < report.summary.goldenTotal || report.summary.mutantCaught < report.summary.mutantTotal) {
      process.exitCode = 1;
    }
  } else if (report.summary.totalErrors > 0) {
    process.exitCode = 1;
  }
  return { report, comparison };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
