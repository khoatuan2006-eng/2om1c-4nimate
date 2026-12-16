// Semantic Bench (offline): does the audit find the actions a direction leaves out, without crying wolf?
//
// Every number is reported as numerator/denominator, and the metrics stay separate (no composite score): a direction
// that hides a defect cannot buy it back with a clean compile. Nothing here calls a model, Studio, SQLite or media,
// and nothing here changes Director Bench or its scores.
//
// Inputs:
//   fixtures/cases.mjs                 short stories on Director Bench's eval casting, gold + defect variants,
//                                      and EP08_MUTANTS (one edit each of the EP08-S01 gold direction)
//   fixtures/ep08-s01.intents.json     intents of EP08-S01, labeled by hand
//   fixtures/ep08-s01.gold.direction.json   a hand-written direction that shows them with today's DSL and assets
//   fixtures/ep08-s01.frozen.expected.json  hand reading of the reviewed plan (agreement, not an independent label)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS } from './contracts.mjs';
import { checkIntentDocument, flattenIntents } from './action-intent.mjs';
import { viewDirection } from './direction-view.mjs';
import { auditDirection, checkSuggestions } from './semantic-audit.mjs';
import { buildRepairRequest, applyRepairPatch, compareRepair, issueSignature, directorIssues } from './repair-feedback.mjs';
import { buildDirectorContext, renderDirectorContext, sizeOf } from './director-context.mjs';
import { CASES, CASTING, EP08_MUTANTS } from './fixtures/cases.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VE = join(HERE, '..');
const readJson = p => JSON.parse(readFileSync(p, 'utf8'));
const clone = x => JSON.parse(JSON.stringify(x));
const LOUD = new Set(['error', 'warning']);

/** Acceptance targets from the spec. Kept here, not tuned per run. */
export const TARGETS = Object.freeze({ missingActionDetection: 0.9, falsePositiveRate: 0.1, visualPassWithoutObservation: 0, unsupportedSuggestions: 0 });

export function loadEp08() {
  const fz = readJson(join(VE, 'evals/labeled/naruto-hac-hoa__ep08__S01.json'));
  return {
    castingLock: fz.castingLock,
    quotes: Object.fromEntries(fz.plan.beats.map(b => [b.id, b.quote])),
    frames: Object.fromEntries(Object.entries(fz.timingLock.beats).map(([k, v]) => [k, v.frames])),
    frozenPlan: fz.plan,
    intents: readJson(join(HERE, 'fixtures/ep08-s01.intents.json')),
    gold: readJson(join(HERE, 'fixtures/ep08-s01.gold.direction.json')),
    frozenExpected: readJson(join(HERE, 'fixtures/ep08-s01.frozen.expected.json')),
  };
}

const ratio = (n, d) => ({ n, d, value: d ? +(n / d).toFixed(4) : null, text: `${n}/${d}${d ? ` (${(100 * n / d).toFixed(1)}%)` : ''}` });

/** Audit one direction. */
export function runOne({ intents, direction, castingLock, quotes, frames = {}, observations = null, sceneId = 'S01', episode = 'ep01' }) {
  const view = viewDirection(direction, { castingLock, quotes, frames, sceneId, episode });
  const audit = auditDirection(intents, view, { castingLock, observations });
  return { view, audit, request: buildRepairRequest(audit) };
}

/**
 * Score one variant against its labels.
 * defects:     [{intentId, codes}]   must each get a loud (error|warning) director issue; `codes` says which are right
 * sceneDefects:[{beatId, codes}]     scene-level (S08) issues expected on a beat
 * collateral:  [intentId]            may fail too (depend on a defect), neither hit nor false alarm
 * blocked:     [intentId]            must be S09 owned by resource/engine, with no loud director issue
 */
export function scoreVariant(intents, run, { defects = [], sceneDefects = [], collateral = [], blocked = [] }) {
  const { issues, coverage } = run.audit;
  const loudDirector = id => issues.filter(i => i.intentId === id && i.owner === 'director' && LOUD.has(i.severity));
  const hits = defects.map(d => {
    const loud = loudDirector(d.intentId);
    return { ...d, detected: loud.length > 0, rightCode: loud.some(i => d.codes.includes(i.code)), got: loud.map(i => i.code) };
  });
  const sceneHits = sceneDefects.map(d => ({ ...d, detected: issues.some(i => i.beatId === d.beatId && d.codes.includes(i.code)) }));
  const skip = new Set([...defects.map(d => d.intentId), ...collateral, ...blocked]);
  const all = flattenIntents(intents);
  const clean = all.filter(i => !skip.has(i.id));
  const falseAlarms = clean.filter(i => loudDirector(i.id).length).map(i => ({ intentId: i.id, got: loudDirector(i.id).map(x => `${x.code}:${x.observed}`) }));
  const sceneFalseAlarms = sceneDefects.length ? [] : issues.filter(i => i.code === 'S08');
  const blockedHits = blocked.map(id => ({ intentId: id, ok: issues.some(i => i.intentId === id && i.code === 'S09' && ['resource', 'engine'].includes(i.owner)) && !loudDirector(id).length }));
  // repair feedback: scope = beats of the defects (+ collateral), problems = exactly the defect/collateral intents
  const req = run.request;
  const expectedIds = new Set([...defects.map(d => d.intentId), ...collateral]);
  const byId = new Map(all.map(i => [i.id, i]));
  const defectBeats = new Set([...defects.map(d => byId.get(d.intentId)?.beatId), ...sceneDefects.map(d => d.beatId)].filter(Boolean));
  const allowedBeats = new Set([...defectBeats, ...collateral.map(id => byId.get(id)?.beatId)]);
  const probIds = req.problems.map(p => p.intentId).filter(Boolean);
  const repairOk = defects.length || sceneDefects.length
    ? [...defectBeats].every(b => req.repairScope.beatIds.includes(b)) && req.repairScope.beatIds.every(b => allowedBeats.has(b))
      && defects.every(d => probIds.includes(d.intentId)) && probIds.every(id => expectedIds.has(id))
    : req.stop === 'nothing-to-fix' && !req.problems.length;
  return {
    hits, sceneHits, falseAlarms, sceneFalseAlarms, blockedHits, cleanCount: clean.length,
    repairOk, repairScope: req.repairScope.beatIds, problems: probIds,
    unsupported: checkSuggestions(issues, run.audit.caps),
    coverage: coverage.summary,
    visualPassNoObs: coverage.items.filter(i => i.visual.status === STATUS.COVERED).length,
  };
}

/** A perfect repair for a mutant: put back the gold JSON of each beat in scope, as PATCHes (cut by cut). */
export function goldRestorePatch(mutated, gold, beatIds) {
  const patches = [];
  for (const ref of beatIds) {
    const g = gold.beats.find(b => b.ref === ref), m = mutated.beats.find(b => b.ref === ref);
    if (!g || !m) continue;
    (g.cuts ?? [g]).forEach((gc, i) => {
      const mc = (m.cuts ?? [m])[i] ?? {};
      patches.push({ ref, ...(g.cuts ? { cutIndex: i } : {}), set: clone(gc), remove: Object.keys(mc).filter(k => !(k in gc)) });
    });
  }
  return { patches };
}

/** Run every case and every mutant; return per-variant rows and the separate metrics. */
export function runSemanticBench() {
  const rows = [];
  const intentChecks = [];
  // synthetic + Director Bench cases
  for (const c of CASES) {
    const chk = checkIntentDocument(c.intents, { quotes: c.quotes, cast: Object.keys(CASTING.cast) });
    intentChecks.push({ case: c.id, ok: chk.ok, errors: chk.errors });
    for (const v of c.variants) {
      const run = runOne({ intents: c.intents, direction: v.direction, castingLock: CASTING, quotes: c.quotes });
      rows.push({ case: c.id, variant: v.id, kind: v.kind, compileErrors: run.view.errors, ...scoreVariant(c.intents, run, v) });
    }
  }
  // EP08-S01
  const ep = loadEp08();
  const base = { intents: ep.intents, castingLock: ep.castingLock, quotes: ep.quotes, frames: ep.frames, sceneId: 'S01', episode: 'ep08' };
  const chk = checkIntentDocument(ep.intents, { quotes: ep.quotes, cast: Object.keys(ep.castingLock.cast) });
  intentChecks.push({ case: 'EP08-S01', ok: chk.ok, errors: chk.errors });
  const blockedEp = ['b1.towel', 'b1.wipe', 'b4.unzip', 'b5.sit'];
  const goldRun = runOne({ ...base, direction: ep.gold });
  rows.push({ case: 'EP08-S01', variant: 'gold', kind: 'gold', compileErrors: goldRun.view.errors, ...scoreVariant(ep.intents, goldRun, { blocked: blockedEp }) });
  const repairs = [];
  for (const m of EP08_MUTANTS) {
    const direction = clone(ep.gold); m.edit(direction);
    const run = runOne({ ...base, direction });
    rows.push({ case: 'EP08-S01', variant: m.id, kind: m.kind, compileErrors: run.view.errors, ...scoreVariant(ep.intents, run, { defects: m.defects, collateral: m.collateral ?? [], blocked: blockedEp }) });
    // one simulated repair round: the director sends back exactly the gold beats in scope
    if (!run.request.stop) {
      const patch = goldRestorePatch(direction, ep.gold, run.request.repairScope.beatIds);
      const applied = applyRepairPatch(direction, patch, run.request);
      const after = runOne({ ...base, direction: applied.direction });
      const cmp = compareRepair(run.audit, after.audit, { request: run.request, beforeDirection: direction, afterDirection: applied.direction });
      repairs.push({ mutant: m.id, patchOk: applied.ok, fixed: cmp.fixed.length, open: directorIssues(run.audit.issues).length, introduced: cmp.introduced.length, regressions: cmp.regressions.length, untouchedChanged: cmp.untouchedChanged.length, stop: cmp.stop });
    }
  }
  // repair guard rails on one mutant: regression, out of scope, no progress
  const guard = (() => {
    const m = EP08_MUTANTS.find(x => x.id === 'del-speech-b2');
    const direction = clone(ep.gold); m.edit(direction);
    const run = runOne({ ...base, direction });
    const fixBreak = { patches: [{ ref: 'b2', cutIndex: 0, set: { speech: clone(ep.gold.beats[1].cuts[0].speech) }, remove: ['move'] }] };
    const a1 = applyRepairPatch(direction, fixBreak, run.request);
    const after1 = runOne({ ...base, direction: a1.direction });
    const cmp1 = compareRepair(run.audit, after1.audit, { request: run.request, beforeDirection: direction, afterDirection: a1.direction });
    const outside = applyRepairPatch(direction, { patches: [{ ref: 'b7', cutIndex: 0, set: { shot: 'wide' } }] }, run.request);
    const same = runOne({ ...base, direction });
    const cmpSame = compareRepair(run.audit, same.audit, { request: run.request, beforeDirection: direction, afterDirection: direction });
    const round3 = buildRepairRequest(run.audit, { round: 3 });
    const loop = buildRepairRequest(run.audit, { round: 2, history: [issueSignature(run.audit.issues)] });
    return {
      regressionCaught: cmp1.regressions.some(r => r.intentId === 'b2.step') && !cmp1.progress,
      outOfScopeRejected: outside.outOfScope === 1 && !outside.ok,
      noProgressStops: cmpSame.stop === 'no-progress' && loop.stop === 'no-progress',
      maxRoundsStops: round3.stop === 'max-rounds',
    };
  })();
  // frozen reviewed plan: agreement with the hand reading
  const frozenRun = runOne({ ...base, direction: ep.frozenPlan });
  const statusOf = new Map(frozenRun.audit.coverage.items.map(i => [i.intent.id, i.direction.status]));
  const frozenAgree = Object.entries(ep.frozenExpected.direction).map(([id, want]) => ({ id, want, got: statusOf.get(id), ok: statusOf.get(id) === want }));
  // visual layer: gold with no observations, with observations that agree, with one that contradicts
  const visual = visualChecks(base, ep.gold);
  // context size
  const ctxText = renderDirectorContext(buildDirectorContext(ep.intents, ep.castingLock));

  return { rows, intentChecks, repairs, guard, frozen: { summary: frozenRun.audit.coverage.summary, agree: frozenAgree, issues: frozenRun.audit.issues }, visual, context: { text: sizeOf(ctxText), json: sizeOf(JSON.stringify(buildDirectorContext(ep.intents, ep.castingLock))) }, metrics: metricsOf(rows, repairs, frozenAgree, visual, ctxText) };
}

/** Synthetic observations in the contract format (not measured on a render: they test the plumbing, see REPORT). */
export function visualChecks(base, gold) {
  const obs = (contact, facing) => ({ schemaVersion: 1, sceneId: 'S01', observations: [
    { beatId: 'b2', subjects: ['tsunade', 'narutoCoat'], kind: 'contact', value: contact, unit: 'bool', source: 'synthetic-test' },
    { beatId: 'b3', subjects: ['tsunade', 'narutoCoat'], kind: 'facing', value: facing, unit: 'bool', source: 'synthetic-test' },
  ] });
  const none = runOne({ ...base, direction: gold });
  const agree = runOne({ ...base, direction: gold, observations: obs(true, true) });
  const contra = runOne({ ...base, direction: gold, observations: obs(false, true) });
  const s10 = contra.audit.issues.find(i => i.code === 'S10' && i.intentId === 'b2.grab' && i.owner === 'engine' && i.severity === 'error');
  return {
    noObs: { visualCovered: none.audit.coverage.summary.visual.COVERED, verified: none.audit.coverage.summary.visualVerified, required: none.audit.coverage.summary.requiredActual },
    agree: { verified: agree.audit.coverage.summary.visualVerified, covered: agree.audit.coverage.summary.visual.COVERED, required: agree.audit.coverage.summary.requiredActual },
    contradiction: { caught: Boolean(s10), notForDirector: Boolean(s10) && !contra.request.problems.some(p => p.intentId === 'b2.grab') },
  };
}

function metricsOf(rows, repairs, frozenAgree, visual, ctxText) {
  const hits = rows.flatMap(r => r.hits.map(h => ({ ...h, row: `${r.case}/${r.variant}`, kind: r.kind })));
  const sceneHits = rows.flatMap(r => r.sceneHits);
  const missingKind = hits.filter(h => h.kind === 'missing');
  const clean = rows.reduce((s, r) => s + r.cleanCount, 0);
  const fa = rows.reduce((s, r) => s + r.falseAlarms.length, 0);
  const goldRows = rows.filter(r => r.kind === 'gold');
  const repairRows = rows;
  const blocked = rows.flatMap(r => r.blockedHits);
  const detected = hits.filter(h => h.detected).length + sceneHits.filter(h => h.detected).length;
  const totalDefects = hits.length + sceneHits.length;
  return {
    semanticErrorDetection: ratio(detected, totalDefects),
    rightCode: ratio(hits.filter(h => h.rightCode).length + sceneHits.filter(h => h.detected).length, totalDefects),
    missingActionDetection: ratio(missingKind.filter(h => h.detected).length, missingKind.length),
    falseNegativeRate: ratio(totalDefects - detected, totalDefects),
    falsePositiveRate: ratio(fa, clean),
    sceneFalseAlarms: rows.reduce((s, r) => s + r.sceneFalseAlarms.length, 0),
    goldClean: ratio(goldRows.filter(r => !r.falseAlarms.length && !r.sceneFalseAlarms.length).length, goldRows.length),
    resourceAttribution: ratio(blocked.filter(b => b.ok).length, blocked.length),
    repairFeedbackAccuracy: ratio(repairRows.filter(r => r.repairOk).length, repairRows.length),
    repairRoundFixes: ratio(repairs.reduce((s, r) => s + r.fixed, 0), repairs.reduce((s, r) => s + r.open, 0)),
    repairRoundRegressions: repairs.reduce((s, r) => s + r.regressions, 0),
    unsupportedCapabilityCount: rows.reduce((s, r) => s + r.unsupported.length, 0),
    visualPassWithoutObservation: rows.reduce((s, r) => s + r.visualPassNoObs, 0),
    visualVerificationCoverage: { withoutObservations: ratio(visual.noObs.verified, visual.noObs.required), withSyntheticObservations: ratio(visual.agree.verified, visual.agree.required) },
    visualContradictionCaught: visual.contradiction.caught && visual.contradiction.notForDirector,
    frozenPlanAgreement: ratio(frozenAgree.filter(a => a.ok).length, frozenAgree.length),
    contextSize: sizeOf(ctxText),
    misses: hits.filter(h => !h.detected || !h.rightCode).map(h => ({ row: h.row, intentId: h.intentId, want: h.codes, got: h.got })),
    falseAlarmList: rows.flatMap(r => r.falseAlarms.map(f => ({ row: `${r.case}/${r.variant}`, ...f }))),
  };
}

/** Pass/fail against TARGETS (each separately). */
export function acceptance(m) {
  return {
    missingActionDetection: m.missingActionDetection.value >= TARGETS.missingActionDetection,
    falsePositiveRate: m.falsePositiveRate.value <= TARGETS.falsePositiveRate,
    visualPassWithoutObservation: m.visualPassWithoutObservation === TARGETS.visualPassWithoutObservation,
    unsupportedSuggestions: m.unsupportedCapabilityCount === TARGETS.unsupportedSuggestions,
  };
}
