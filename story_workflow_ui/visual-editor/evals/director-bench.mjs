// Director Bench: how often the director walks into a defect that was already seen, and what each run costs.
//   node visual-editor/evals/director-bench.mjs                         # $0: the gold directions (must score 100)
//   node visual-editor/evals/director-bench.mjs --director=bad          # $0: the known-bad directions (every trap must spring)
//   node visual-editor/evals/director-bench.mjs --director=bad-then-gold   # $0: bad first, gold on repair (the loop works)
//   node visual-editor/evals/director-bench.mjs --director=replay       # $0: review-label cases replay the plan that was reviewed
//   node visual-editor/evals/director-bench.mjs --director=<provider> --model=<id> --real-api --cases=<one id> [--max-cost=0.2]
//   options: --cases=DB01,label-ep08-S01 · --rounds=2 · --json · --out=<file.json> · --compare=<prev.json> · --no-history
//            · --no-save (a model run is otherwise saved whole, every round's JSON included, keys redacted)
//
// Each case runs the director loop of agent:run without Studio: brief → direction → compose → Auto-Guard → compile
// (Stage IR, stand-in art) → guard on the compiled stage (critic) → draft review on every camera key → repair with the
// blocking findings. The final scene is then checked for the case's traps: the defect it was built around.
//
// Per case: clean (no blocking finding), traps sprung, traps that only warn (they would reach the render), attempts,
// tokens, cost, and time split into model / compile / checks. The run gets a score (0–100), totals, and an estimate of
// what a real model run would cost from the brief size. Runs are appended to scratch/director-bench/history.jsonl.
// Score: a direction that does not compile scores 0 and its traps are "not measured" (no finding on a scene that was
// never staged is not a pass). A repair round that adds errors or breaks a compiled scene is rolled back to the best
// attempt (the orchestrator's rule) and listed under regressions.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { composePlan, guardDirection, guardScene, renderBrief } from '../pipeline/stage4-direct.mjs';
import { draftReview } from '../pipeline/draft-review.mjs';
import { assetInventory } from '../pipeline/stage2-casting.mjs';
import { buildScene } from '../scene-plan.mjs';
import { directorOutputSchema } from '../agent-runtime/output-schemas.mjs';
import { castPalettes, resolveProvider } from '../agent-runtime/providers.mjs';
import { keepBestAttempt } from '../agent-runtime/orchestrator.mjs';
import { BudgetTracker, estimateCostUsd, loadModelRates } from '../agent-runtime/budget.mjs';
import { fail, nowIso, readJson, runCli, writeJson } from '../pipeline/common.mjs';
import { DIRECTOR_BENCH_CASES, DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG, directorBenchSelections } from './director-bench-cases.mjs';
import { LABELED_DIR } from './labels.mjs';
import { checkPaidRun } from './agent-bench.mjs';

export const DIRECTOR_BENCH_OUT_DIR = resolve(import.meta.dirname, '../../scratch/director-bench');
export const OFFLINE_DIRECTORS = Object.freeze(['gold', 'bad', 'bad-then-gold', 'replay']);
// what a direction answer usually weighs, for the cost estimate of a real run (output tokens per call)
const EST_OUTPUT_TOKENS = 1800;
const EST_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gpt-4.1'];

// ---------- cases from human review labels ----------

const hashId = s => createHash('sha256').update(s).digest('hex');

/** Stand-in catalog for a frozen labeled scene: every cast pose/face, set and prop of its casting lock, as plain items. */
export function standInCatalog(castingLock) {
  const item = (asset, name) => ({ id: hashId(`${asset}|${name}`), name, width: 100, height: 100, bbox: [0, 0, 100, 100] });
  const out = [];
  for (const c of Object.values(castingLock.cast ?? {})) {
    out.push({ id: c.asset, name: c.assetName ?? c.asset, type: 'characters', collection: 'bench', canvas: [400, 1100],
      groups: { poses: Object.keys(c.posePalette ?? { '站立': '' }).map(n => item(c.asset, n)), faces: Object.keys(c.facePalette ?? {}).map(n => item(c.asset, n)) } });
  }
  const seen = new Set(out.map(a => a.id));
  for (const l of Object.values(castingLock.locations ?? {})) if (!seen.has(l.asset)) { seen.add(l.asset); out.push({ id: l.asset, name: l.assetName ?? l.asset, type: 'backgrounds', collection: 'bench', canvas: [1920, 1080], groups: { layers: [item(l.asset, 'bg')] } }); }
  for (const p of Object.values(castingLock.props ?? {})) if (p?.asset && !seen.has(p.asset)) { seen.add(p.asset); out.push({ id: p.asset, name: p.assetName ?? p.asset, type: 'props', collection: 'bench', canvas: [300, 300], groups: { props: [item(p.asset, 'prop')] } }); }
  return out;
}
export function standInSelections(catalog) {
  return async requests => Object.fromEntries(Object.entries(requests).map(([key, r]) => {
    const owner = catalog.find(a => a.id === r.catalogId), type = owner?.type ?? 'characters';
    const id = r.itemIds?.[0] ?? hashId(key), part = (w, h, left = 0, top = 0) => ({ src: `library-assets/${id}.png`, left, top, width: w, height: h });
    const sel = type === 'backgrounds' ? { width: 1920, height: 1080, parts: [part(1920, 1080)] }
      : type === 'props' ? { width: 160, height: 160, parts: [part(160, 160)] }
        : { width: 400, height: 1100, parts: [part(400, 1100), part(180, 160, 110, 90)] };
    return [key, { name: owner?.name ?? key, type, ...sel }];
  }));
}

/** Review labels (evals/labeled/) with a "revise" verdict and director-owned defects become bench cases. */
export function labeledCases(dir = LABELED_DIR) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const fz = readJson(join(dir, f), null);
    const defects = (fz?.labels?.defects ?? []).filter(d => (d.owner ?? 'director') === 'director');
    if (!fz?.plan || fz.labels?.verdict !== 'revise' || !defects.length) continue;
    const rules = [...new Set(defects.map(d => d.ruleId))];
    const quotes = Object.fromEntries(fz.plan.beats.map(b => [b.id, b.quote]));
    const catalog = standInCatalog(fz.castingLock);
    out.push({
      id: `label-${fz.episode}-${fz.scene}`,
      title: `${fz.episode} ${fz.scene} (cảnh đã duyệt)`,
      seen: `${fz.labels.labeler ? `${fz.labels.labeler} duyệt` : 'Người duyệt'}: ${String(defects[0].note ?? '').slice(0, 140)}`,
      quotes, sceneId: fz.scene, episode: fz.episode, series: fz.series,
      castingLock: fz.castingLock, timingLock: fz.timingLock, seriesBible: fz.seriesBible ?? null,
      catalog, prepareSelections: standInSelections(catalog),
      traps: rules.map(rule => ({ rule, cuts: defects.filter(d => d.ruleId === rule).map(d => d.cutId), what: `lỗi người duyệt đánh dấu (${defects.filter(d => d.ruleId === rule).length} cut)` })),
      replayPlan: fz.plan, gold: null, bad: null, standIn: true,
    });
  }
  return out;
}

export function allCases({ labeledDir = LABELED_DIR } = {}) {
  return [...DIRECTOR_BENCH_CASES, ...labeledCases(labeledDir)];
}

// ---------- one scene through the loop ----------

/** The casting lock as stage2 writes it in production: each character carries the inventory of its asset (every pose
 *  and face it really has), so the resource check knows what exists before compile. */
export function withInventory(castingLock, catalog) {
  const byId = new Map(catalog.map(a => [a.id, a]));
  const cast = Object.fromEntries(Object.entries(castingLock.cast ?? {}).map(([k, e]) => [k, e.inventory || !byId.has(e.asset) ? e : { ...e, inventory: assetInventory(byId.get(e.asset), { faceStyle: e.faceStyle, omitFace: e.omitFace }) }]));
  return { ...castingLock, cast };
}

function caseEnv(c, workDir) {
  const sceneId = c.sceneId ?? 'S01', episode = c.episode ?? 'ep01';
  const storyBeats = { episode, scenes: [{ id: sceneId, beats: Object.entries(c.quotes).map(([id, quote]) => ({ id, quote })) }] };
  const frames = id => c.timingLock?.beats?.[id]?.frames ?? 120;
  const timingLock = c.timingLock ?? { fps: 30, beats: Object.fromEntries(Object.keys(c.quotes).map(id => [id, { frames: 120, scene: sceneId }])), scenes: { [sceneId]: {} } };
  const timingFile = join(workDir, `${c.id}.timing-lock.json`);
  writeJson(timingFile, timingLock);
  const catalog = c.catalog ?? DIRECTOR_BENCH_CATALOG;
  return { sceneId, episode, series: c.series ?? 'director-bench', storyBeats, timingLock, timingFile, frames,
    castingLock: withInventory(c.castingLock ?? DIRECTOR_BENCH_CASTING, catalog), catalog,
    prepareSelections: c.prepareSelections ?? directorBenchSelections, seriesBible: c.seriesBible ?? null };
}

/** The picture only: sound, voice and the timing lock's audio are stripped; each beat keeps its locked length. */
function picturePlan(plan, env) {
  const p = structuredClone(plan);
  delete p.timing; delete p.bgm; delete p.ambience;
  for (const b of p.beats ?? []) { b.frames = env.frames(b.id); delete b.voice; delete b.sfx; for (const c of b.cuts ?? []) delete c.sfx; }
  return p;
}

/** Everything the loop measures on one direction (or a frozen plan): blocking errors and every finding, with timings. */
export async function evaluateDirection(env, { direction = null, plan = null }) {
  const t0 = Date.now();
  let composed = null;
  if (!plan) {
    composed = composePlan({ direction, storyBeats: env.storyBeats, castingLock: env.castingLock, timingLock: env.timingLock, paths: { timingLock: env.timingFile }, config: {} });
    plan = composed.plan;
  }
  const errors = [...(direction ? guardDirection(direction).errors : []), ...(composed?.errors ?? [])], warnings = [...(composed?.warnings ?? [])];
  if (!plan) return { errors: errors.length ? errors : ['không dựng được kế hoạch'], warnings, compiled: false, checkMs: Date.now() - t0, compileMs: 0 };
  const g0 = guardScene({ plan, timingLock: env.timingLock, castingLock: env.castingLock, seriesBible: env.seriesBible });
  errors.push(...g0.errors);
  // a valid plan is compiled even when the guard blocks it: the traps are measured on what the compiler would stage
  if ((composed?.errors?.length ?? 0) || g0.planErrors?.length) return { errors, warnings: [...warnings, ...g0.warnings], plan, compiled: false, checkMs: Date.now() - t0, compileMs: 0 };
  const t1 = Date.now();
  let built;
  try {
    built = await buildScene(picturePlan(plan, env), { catalog: env.catalog, prepareSelections: env.prepareSelections, includeStageIR: true });
  } catch (err) {
    return { errors: [`biên dịch hỏng: ${err.message}`], warnings: [...warnings, ...g0.warnings], plan, compiled: false, checkMs: Date.now() - t1, compileMs: Date.now() - t1 };
  }
  const compileMs = Date.now() - t1, t2 = Date.now();
  // the guard again on what the compiler staged (critic, camera on the stage), then the draft review of every camera key
  const g1 = guardScene({ plan, timingLock: env.timingLock, castingLock: env.castingLock, seriesBible: env.seriesBible, stageIR: built.stageIR, document: built.document });
  const dr = draftReview({ stageIR: built.stageIR, document: built.document, plan });
  return {
    errors: [...new Set([...errors.filter(e => !g0.errors.includes(e)), ...g1.errors, ...dr.errors])],
    warnings: [...new Set([...warnings, ...g1.warnings, ...dr.warnings])],
    plan, compiled: true, draftScore: dr.score, compileMs, checkMs: (t1 - t0) + (Date.now() - t2),
  };
}

const cutPrefixes = cutId => { const [beat, n] = String(cutId).split('.'); return [`beat ${beat}[${Number(n) - 1}]`, `beat ${beat}:`, `${beat}.${n}`]; };
/** A trap springs when a finding carries its rule code (or its pattern), in one of its cuts when the trap names cuts. */
export function trapHits(trap, findings) {
  const hit = trap.match ? m => trap.match.test(m) : m => m.includes(`[${trap.rule}]`);
  const where = trap.cuts?.length ? m => trap.cuts.some(c => cutPrefixes(c).some(p => m.startsWith(p) || m.includes(` ${p}`))) : () => true;
  return findings.filter(m => hit(m) && where(m));
}

// ---------- directors ----------

function offlineDirector(kind, c) {
  if (kind === 'replay' && c.replayPlan) return { plan: () => c.replayPlan };
  const gold = c.gold, bad = c.bad ?? c.gold;
  const pick = attempt => kind === 'bad' ? bad : kind === 'bad-then-gold' ? (attempt === 1 ? bad : gold) : gold;
  return { direct: async ({ attempt }) => ({ direction: structuredClone(pick(attempt)), usage: { inputTokens: 0, outputTokens: 0 }, durationMs: 0, model: `offline-${kind}` }) };
}

/** Runs one case: the director loop (up to `rounds` attempts), then the traps on the final scene. */
export async function runCase(c, { director = 'gold', provider = null, model, rounds = 2, budget, workDir, rates }) {
  const env = caseEnv(c, workDir), t0 = Date.now();
  const offline = OFFLINE_DIRECTORS.includes(director);
  if (offline && !c.gold && !(director === 'replay' && c.replayPlan)) return { id: c.id, skipped: director === 'replay' ? 'không có bản để phát lại' : 'chỉ có bản đã duyệt để phát lại (--director=replay) hoặc chạy model thật' };
  const outputSchema = directorOutputSchema({ sceneId: env.sceneId, storyBeats: env.storyBeats, castingLock: env.castingLock });
  const brief = renderBrief({ sceneId: env.sceneId, episode: env.episode, series: env.series, storyBeats: env.storyBeats, castingLock: env.castingLock, timingLock: env.timingLock, seriesBible: env.seriesBible, includeRecipes: true });
  const briefTokens = Math.ceil(brief.length / 4);
  const dir = offline ? offlineDirector(director, c) : { direct: input => provider.directScene(input) };
  const calls = [], regressions = [], roundLog = [];
  const storyQuotes = Object.fromEntries(env.storyBeats.scenes[0].beats.map(b => [b.id, b.quote]));
  let evalRes = null, first = null, direction = null, best = null, attempts = 0, modelMs = 0, compileMs = 0, checkMs = 0;
  if (dir.plan) {
    evalRes = first = await evaluateDirection(env, { plan: dir.plan() });
    attempts = 1; compileMs += evalRes.compileMs; checkMs += evalRes.checkMs;
  } else {
    for (let attempt = 1; attempt <= Math.max(1, rounds); attempt++) {
      budget.assertWithinBudget(c.id);
      attempts = attempt;
      const t = Date.now();
      // the repair gets what the production loop gives it: the best direction so far, its exact errors, palettes, quotes
      const repairFrom = best?.attempt ?? null, sentErrors = attempt === 1 ? [] : best.evalRes.errors;
      const out = await dir.direct({ briefMarkdown: brief, ragContext: null, outputSchema, currentDirection: best?.direction ?? null, guardErrors: sentErrors, attempt, round: attempt, palettes: castPalettes(best?.direction, env.castingLock), storyQuotes });
      const ms = out.durationMs || (Date.now() - t);
      modelMs += ms;
      const call = budget.recordCall({ role: attempt === 1 ? 'director' : 'director-repair', scene: c.id, model: out.model ?? model ?? director, ...(out.usage ?? {}), durationMs: ms });
      direction = out.direction;
      const res = await evaluateDirection(env, { direction });
      first ??= res;
      compileMs += res.compileMs; checkMs += res.checkMs;
      // keep the best attempt (the orchestrator's rule): a repair that adds errors, or breaks a scene that compiled, is
      // rolled back and recorded, so a worse fix round never replaces a better one unnoticed
      const step = keepBestAttempt(best && { ...best, planInvalid: !best.evalRes.compiled }, { attempt, errors: res.errors, direction, evalRes: res, planInvalid: !res.compiled });
      calls.push({ attempt, model: call.model, inputTokens: call.inputTokens, outputTokens: call.outputTokens, costUsd: call.costUsd, ms, errors: res.errors.length, compiled: res.compiled, ...(step.regressed ? { regressed: true } : {}) });
      // what the model wrote this round (its JSON as returned: the full direction, or the patch on a repair), what it was
      // given to fix, and what came out: the record needed to see where a model writes the DSL wrong
      roundLog.push({ attempt, from: repairFrom, mode: out.mode ?? (attempt === 1 ? 'full' : 'patch'), sentErrors, raw: out.raw ?? null, direction: structuredClone(direction), compiled: res.compiled, errors: res.errors, warnings: res.warnings, ...(step.regressed ? { regressed: true, keptAttempt: step.best.attempt } : {}) });
      if (step.regressed) regressions.push({ attempt, errors: res.errors.length, compiled: res.compiled, keptAttempt: step.best.attempt, keptErrors: step.best.errors.length, sample: res.errors.slice(0, 3) });
      best = step.best;
      evalRes = best.evalRes;
      if (!evalRes.errors.length) break;
    }
  }
  const findings = [...evalRes.errors, ...evalRes.warnings];
  // a trap is measured only on a compiled scene: with nothing staged, "no finding" means "not checked", never "avoided"
  const compiled = Boolean(evalRes.compiled);
  const traps = c.traps.map(t => {
    const hits = trapHits(t, findings), blocking = hits.some(h => evalRes.errors.includes(h));
    return { rule: t.rule, what: t.what, sprung: hits.length > 0, measured: compiled || hits.length > 0, blocking, hits: hits.slice(0, 3) };
  });
  const clean = evalRes.errors.length === 0 && compiled;
  const avoided = traps.filter(t => t.measured && !t.sprung).length;
  // a scene that does not compile scores 0: there is no scene to judge (AGENTS: never score a plan as if it ran)
  const score = compiled ? Math.round((clean ? 50 : 0) + 40 * (traps.length ? avoided / traps.length : 1) + (first.errors.length === 0 ? 10 : 0)) : 0;
  const costUsd = +calls.reduce((s, x) => s + x.costUsd, 0).toFixed(6);
  return {
    id: c.id, title: c.title, seen: c.seen, standIn: Boolean(c.standIn), heldBy: c.heldBy ?? null,
    clean, compiled, score, attempts, keptAttempt: best?.attempt ?? attempts, firstErrors: first.errors.length, finalErrors: evalRes.errors.length,
    regressions,
    rounds: roundLog,
    traps, slipped: traps.filter(t => t.sprung && !t.blocking).map(t => t.rule),
    draftScore: evalRes.draftScore ?? null,
    errors: evalRes.errors.slice(0, 8),
    tokens: { input: calls.reduce((s, x) => s + x.inputTokens, 0), output: calls.reduce((s, x) => s + x.outputTokens, 0), brief: briefTokens },
    costUsd, ms: { total: Date.now() - t0, model: modelMs, compile: compileMs, checks: checkMs },
    estimate: Object.fromEntries(EST_MODELS.map(m => [m, estimateCostUsd(m, { inputTokens: briefTokens * Math.max(1, attempts), outputTokens: EST_OUTPUT_TOKENS * Math.max(1, attempts) }, rates)])),
    calls,
  };
}

// ---------- the run ----------

export async function runDirectorBench({ director = 'gold', providerName, model, repairModel, apiKey, baseUrl, cases = allCases(), rounds = 2, maxCostUsd = 1, provider = null, fetchImpl } = {}) {
  const rates = loadModelRates();
  const offline = OFFLINE_DIRECTORS.includes(director);
  const prov = offline ? null : provider ?? resolveProvider({ provider: providerName ?? director, model, repairModel, apiKey, baseUrl, fetchImpl });
  const budget = new BudgetTracker({ maxCostUsd, maxTotalCalls: Math.max(10, cases.length * (rounds + 1)), rates });
  const workDir = mkdtempSync(join(tmpdir(), 'director-bench-'));
  const t0 = Date.now(), results = [];
  try {
    for (const c of cases) results.push(await runCase(c, { director, provider: prov, model, rounds, budget, workDir, rates }));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
  const ran = results.filter(r => !r.skipped);
  const sum = f => ran.reduce((s, r) => s + f(r), 0);
  return {
    version: 1, at: nowIso(), director, model: model ?? null,
    summary: {
      cases: ran.length, skipped: results.length - ran.length,
      clean: ran.filter(r => r.clean).length,
      score: ran.length ? Math.round(sum(r => r.score) / ran.length) : null,
      notCompiled: ran.filter(r => !r.compiled).length,
      trapsSprung: sum(r => r.traps.filter(t => t.sprung).length), trapsTotal: sum(r => r.traps.length),
      trapsUnmeasured: sum(r => r.traps.filter(t => !t.measured).length),
      regressions: sum(r => r.regressions.length),
      slipped: sum(r => r.slipped.length),
      attempts: sum(r => r.attempts),
      costUsd: +sum(r => r.costUsd).toFixed(6),
      tokens: { input: sum(r => r.tokens.input), output: sum(r => r.tokens.output) },
      ms: { total: Date.now() - t0, model: sum(r => r.ms.model), compile: sum(r => r.ms.compile), checks: sum(r => r.ms.checks) },
      estimate: Object.fromEntries(EST_MODELS.map(m => [m, +sum(r => r.estimate[m]).toFixed(4)])),
    },
    results,
  };
}

export function compareDirectorBench(current, baseline) {
  if (!baseline?.results) return null;
  const prev = new Map(baseline.results.map(r => [r.id, r]));
  return {
    scoreDelta: (current.summary.score ?? 0) - (baseline.summary.score ?? 0),
    costDelta: +(current.summary.costUsd - baseline.summary.costUsd).toFixed(6),
    cases: current.results.filter(r => !r.skipped && prev.has(r.id)).map(r => ({ id: r.id, before: prev.get(r.id).score, after: r.score })).filter(x => x.before !== x.after),
  };
}

export function formatDirectorBench(report, comparison = null) {
  const s = report.summary, sec = ms => `${(ms / 1000).toFixed(1)}s`;
  const L = [`# Bench đạo diễn — ${report.director}${report.model ? ` (${report.model})` : ''}`, '',
    `Điểm ${s.score}/100 · ${s.clean}/${s.cases} cảnh sạch${s.notCompiled ? ` · ${s.notCompiled} cảnh không biên dịch được (0 điểm)` : ''} · bẫy dính ${s.trapsSprung}/${s.trapsTotal}${s.trapsUnmeasured ? `, chưa đo ${s.trapsUnmeasured}` : ''} (lọt qua guard ${s.slipped}) · ${s.attempts} lượt${s.regressions ? ` (${s.regressions} lượt sửa tệ hơn, đã giữ bản trước)` : ''} · $${s.costUsd.toFixed(4)} · ${sec(s.ms.total)} (model ${sec(s.ms.model)}, dựng ${sec(s.ms.compile)}, kiểm ${sec(s.ms.checks)})`,
    `Ước tính một lượt chạy thật: ${Object.entries(s.estimate).map(([m, v]) => `${m} ~$${v.toFixed(4)}`).join(' · ')}`, '',
    '| Ca | Sạch | Điểm | Bẫy dính | Lọt | Lượt | Lỗi đầu → cuối | Khung nháp | $ | Thời gian |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of report.results) {
    if (r.skipped) { L.push(`| ${r.id} | – | – | – | – | – | – | – | – | bỏ qua: ${r.skipped} |`); continue; }
    const trapCell = [r.traps.filter(t => t.sprung).map(t => t.rule).join(', '), r.traps.some(t => !t.measured) ? `chưa đo ${r.traps.filter(t => !t.measured).map(t => t.rule).join(', ')}` : ''].filter(Boolean).join(' · ') || '–';
    const keptCell = r.regressions.length ? ` (giữ lượt ${r.keptAttempt})` : '';
    L.push(`| ${r.id}${r.standIn ? ' *' : ''}${r.heldBy ? ' †' : ''} | ${r.clean ? '✓' : r.compiled ? '✗' : '✗ không biên dịch'} | ${r.score} | ${trapCell} | ${r.slipped.join(', ') || '–'} | ${r.attempts}${keptCell} | ${r.firstErrors} → ${r.finalErrors} | ${r.draftScore ?? '–'} | ${r.costUsd.toFixed(4)} | ${sec(r.ms.total)} |`);
  }
  if (report.results.some(r => r.standIn && !r.skipped)) L.push('', '* hình nhân vật giả lập (cảnh lấy từ nhãn duyệt, không có PSD thật): đo vị trí và máy, không đo nét vẽ.');
  if (report.results.some(r => r.heldBy && !r.skipped)) L.push('† máy dựng tự giữ lỗi này (không có bản sai để thử): ca này canh cho máy dựng không lùi lại.');
  if (s.slipped) L.push('Lọt: bẫy đã dính nhưng guard chỉ cảnh báo, cảnh vẫn được apply và render.');
  if (s.notCompiled) L.push('Không biên dịch: file đạo diễn sai cấu trúc DSL nên không dựng được cảnh; cảnh nhận 0 điểm và bẫy "chưa đo" (không tính là tránh được).');
  if (s.regressions) L.push('Giữ lượt: một lượt tự sửa làm nhiều lỗi hơn hoặc làm hỏng cảnh đã dựng được, nên bench (như pipeline thật) giữ lại bản tốt nhất trước đó.');
  if (!OFFLINE_DIRECTORS.includes(report.director)) {
    const withRounds = report.results.filter(r => r.rounds?.length);
    if (withRounds.length) L.push('', 'Từng lượt (JSON model trả về ở mỗi lượt nằm trong file kết quả, mục results[].rounds[].raw):');
    for (const r of withRounds) for (const x of r.rounds) L.push(`- ${r.id} lượt ${x.attempt}${x.from ? ` (sửa từ lượt ${x.from}, ${x.sentErrors.length} lỗi gửi kèm)` : ''}: ${x.mode === 'patch' ? 'bản vá' : 'bản đầy đủ'} → ${x.errors.length} lỗi, ${x.compiled ? 'biên dịch được' : 'không biên dịch'}${x.regressed ? `, tệ hơn nên giữ lượt ${x.keptAttempt}` : ''}${x.errors.length ? ` · ${x.errors.slice(0, 2).map(e => e.length > 160 ? `${e.slice(0, 157)}…` : e).join(' | ')}` : ''}`);
    if (report.savedTo) L.push(`File kết quả: ${report.savedTo}`);
  }
  if (comparison) L.push('', `So với lần trước: điểm ${comparison.scoreDelta >= 0 ? '+' : ''}${comparison.scoreDelta}, chi phí ${comparison.costDelta >= 0 ? '+' : ''}$${comparison.costDelta.toFixed(4)}${comparison.cases.length ? ` · ${comparison.cases.map(c => `${c.id} ${c.before}→${c.after}`).join(', ')}` : ''}`);
  return L.join('\n');
}

const SECRET_ENV = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;
const SECRET_SHAPES = [/\bsk-[A-Za-z0-9_-]{16,}/g, /\bAIza[0-9A-Za-z_-]{30,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bBearer\s+[A-Za-z0-9._-]{16,}/g];
/** A copy of `value` safe to save: every API key value from the environment (or given) and anything shaped like a key
 *  is replaced. Model output and prompts never need a key, so a match can only be a leak. */
export function redactSecrets(value, { env = process.env, extra = [] } = {}) {
  const known = [...Object.entries(env).filter(([k, v]) => SECRET_ENV.test(k) && typeof v === 'string' && v.length >= 12).map(([, v]) => v), ...extra.filter(v => typeof v === 'string' && v.length >= 8)];
  const clean = str => SECRET_SHAPES.reduce((t, re) => t.replace(re, '[đã ẩn]'), known.reduce((t, k) => t.split(k).join('[đã ẩn]'), str));
  const walk = v => typeof v === 'string' ? clean(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  return walk(value);
}

/** Where a real-model run is saved in full (every round's JSON): scratch/director-bench/<time>-<model>-<cases>.json. */
export function runFileName(report) {
  const ids = report.results.map(r => r.id.split('-')[0]).join('_').slice(0, 60);
  return `${String(report.at).replace(/[:.]/g, '-')}-${String(report.model ?? report.director).replace(/[^\w.-]+/g, '_')}-${ids}.json`;
}

export function historyRow(report) {
  const s = report.summary;
  return { at: report.at, director: report.director, model: report.model, score: s.score, clean: s.clean, cases: s.cases, notCompiled: s.notCompiled, regressions: s.regressions, trapsSprung: s.trapsSprung, slipped: s.slipped, attempts: s.attempts, costUsd: s.costUsd, ms: s.ms.total, perCase: Object.fromEntries(report.results.filter(r => !r.skipped).map(r => [r.id, { score: r.score, costUsd: r.costUsd, ms: r.ms.total }])) };
}

export async function main({ flags }, { log = console.log, provider = null } = {}) {
  const director = typeof flags.director === 'string' ? flags.director : typeof flags.provider === 'string' ? flags.provider : 'gold';
  let cases = allCases();
  if (flags.cases) {
    const want = String(flags.cases).split(',').map(s => s.trim()).filter(Boolean);
    cases = cases.filter(c => want.some(w => c.id === w || c.id.startsWith(`${w}-`)));
    if (!cases.length) fail(`Không có ca nào khớp --cases=${flags.cases} (có: ${allCases().map(c => c.id).join(', ')})`);
  }
  let maxCostUsd = flags['max-cost'] ? Number(flags['max-cost']) : 1;
  if (!OFFLINE_DIRECTORS.includes(director) && !provider) {
    if (!flags['real-api']) fail(`Người đạo diễn "${director}" gọi model trả phí — thêm --real-api để xác nhận. Chạy miễn phí: --director=gold | bad | bad-then-gold | replay`, { code: 'REAL_API_NOT_ALLOWED' });
    const paid = checkPaidRun({ providerName: director, flags, cases });
    if (!paid.ok) fail(`Chưa chạy được với model thật:\n- ${paid.problems.join('\n- ')}`);
    maxCostUsd = paid.maxCost;
  }
  const report = await runDirectorBench({ director, model: flags.model, repairModel: flags['repair-model'], baseUrl: flags['base-url'], cases, rounds: flags.rounds ? Number(flags.rounds) : 2, maxCostUsd, provider });
  const baseline = flags.compare ? readJson(resolve(String(flags.compare)), null) : null;
  const comparison = compareDirectorBench(report, baseline);
  const saved = redactSecrets(report, { extra: [flags['api-key']] });
  if (flags.out) writeJson(resolve(String(flags.out)), saved);
  // a real-model run is always kept whole: what the model wrote each round is the evidence, the errors alone are not
  if (!OFFLINE_DIRECTORS.includes(director) && !flags['no-save']) {
    mkdirSync(DIRECTOR_BENCH_OUT_DIR, { recursive: true });
    const file = join(DIRECTOR_BENCH_OUT_DIR, runFileName(report));
    writeJson(file, saved);
    report.savedTo = file;
  }
  if (!flags['no-history']) {
    mkdirSync(DIRECTOR_BENCH_OUT_DIR, { recursive: true });
    appendFileSync(join(DIRECTOR_BENCH_OUT_DIR, 'history.jsonl'), `${JSON.stringify(historyRow(report))}\n`);
  }
  log(flags.json ? JSON.stringify({ report: { ...saved, ...(report.savedTo ? { savedTo: report.savedTo } : {}) }, comparison }, null, 2) : formatDirectorBench(report, comparison));
  return { report, comparison };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await runCli(args => main(args));
}
