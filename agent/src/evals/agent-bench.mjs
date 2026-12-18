import {scratchRoot} from '../../../workspace-paths.mjs';
// Agent Bench: the director loop of the real agent on REAL scenes, offline, scored on what the scene must show.
//   node visual-editor/evals/agent-bench.mjs                                   # replay: approved scenes as the "model" ($0)
//   node visual-editor/evals/agent-bench.mjs --provider=anthropic --model=<id> --real-api [--repair-model=<id>]
//   options: --cases=ep09-S06,ep09-S07 · --attempts=3 · --max-cost=1 · --out=<file.json> · --compare=<prev.json> · --json
//   node visual-editor/evals/agent-bench.mjs --resources                      # story → resources per beat only ($0, no model)
//
// Each case runs in a temp copy of its series (preproduction/ is never written): the target scene and every later
// scene of its episode are removed, the scene is scaffolded like `stage4 --prepare`, then the same steps as
// orchestrator.directScene run without Studio: brief → directScene → Auto-Guard → auto-fix → layout-fix → repair
// (best attempt kept). Apply, capture and the vision review need Studio and are not part of this bench.
//
// Scores per case: guard pass, action coverage (agent-bench-cases.mjs), speech coverage, locked props of the scene
// that were used, attempts, tokens, cost. Results go to scratch/agent-bench/ (not in git).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PREPRODUCTION_ROOT, episodePaths, fail, loadSeriesBible, nowIso, readJson, runCli, writeJson, writeText } from '../pipeline/common.mjs';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import { scenePropsFor, isFxProp } from '../pipeline/scene-props.mjs';
import { fixLayout, groupCFindings, layoutFixHelps } from '../pipeline/layout-fixer.mjs';
import { autoFixDirection } from '../agent-runtime/auto-fix.mjs';
import { keepBestAttempt } from '../agent-runtime/orchestrator.mjs';
import { castPalettes, resolveProvider } from '../agent-runtime/providers.mjs';
import { BudgetTracker, loadModelRates } from '../agent-runtime/budget.mjs';
import { BENCH_CASES, BENCH_SERIES, RESOURCE_CASES } from './agent-bench-cases.mjs';
import { openPsdArchive, resolveSceneResources, resourceProposals, withArchiveMeta } from '../pipeline/resource-resolver.mjs';

export const BENCH_OUT_DIR = resolve(scratchRoot, 'agent-bench');
const sceneNum = id => Number(String(id).match(/\d+/)?.[0] ?? NaN);
const epNum = id => Number(String(id).match(/\d+/)?.[0] ?? NaN);
const silent = () => {};

// ---------- temp workspace ----------

/** Cast and sets locked for the scene: the case's own `casting`, else what the approved scene actually uses. */
export function castingFor(benchCase, { sourceRoot = PREPRODUCTION_ROOT, series = BENCH_SERIES } = {}) {
  if (!benchCase) return null;
  if (benchCase.casting) return { cast: [...benchCase.casting.cast], locations: [...benchCase.casting.locations] };
  if (!benchCase.gold) return null;
  const gold = readJson(join(sourceRoot, series, benchCase.episode, 'scenes', `${benchCase.scene}.json`), null);
  if (!gold) return null;
  const cast = new Set(gold.cast ?? []), locations = new Set();
  JSON.stringify(gold, (k, v) => { if (k === 'who' && typeof v === 'string') cast.add(v); if (k === 'location' && typeof v === 'string') locations.add(v); return v; });
  return { cast: [...cast], locations: [...locations] };
}

/** Copy what the director loop reads: series-level files, earlier episodes' scene docs (set continuity) and the
 *  target episode without boards/assets, minus the target scene and everything after it. */
export function makeWorkspace({ series, episode, scene, sourceRoot = PREPRODUCTION_ROOT, benchCase = null }) {
  const src = join(sourceRoot, series);
  if (!existsSync(src)) fail(`Không có ${src} (preproduction chỉ có trên máy dựng)`);
  const root = mkdtempSync(join(tmpdir(), 'agent-bench-'));
  const dst = join(root, series);
  mkdirSync(dst, { recursive: true });
  for (const f of readdirSync(src)) {
    const p = join(src, f);
    if (statSync(p).isFile() && !/^ch\d+.*source|\.before-/.test(f)) cpSync(p, join(dst, f));
  }
  const target = epNum(episode);
  for (const ep of readdirSync(src).filter(d => /^ep\d+$/i.test(d) && epNum(d) <= target)) {
    const scenesSrc = join(src, ep, 'scenes');
    if (ep !== episode) {
      if (!existsSync(scenesSrc)) continue;
      mkdirSync(join(dst, ep, 'scenes'), { recursive: true });
      for (const f of readdirSync(scenesSrc)) if (statSync(join(scenesSrc, f)).isFile() && f.endsWith('.json')) cpSync(join(scenesSrc, f), join(dst, ep, 'scenes', f));
      continue;
    }
    const epSrc = join(src, ep), epDst = join(dst, ep);
    mkdirSync(join(epDst, 'scenes'), { recursive: true });
    for (const f of readdirSync(epSrc)) if (statSync(join(epSrc, f)).isFile() && !/^agent-(run|events)/.test(f)) cpSync(join(epSrc, f), join(epDst, f));
    for (const f of readdirSync(scenesSrc)) {
      const p = join(scenesSrc, f), id = f.match(/^(S\d+)/)?.[1];
      if (!id || sceneNum(id) >= sceneNum(scene)) continue;
      cpSync(p, join(epDst, 'scenes', f), { recursive: true });
    }
    // the target starts as a new scene: scoped locks (its own if it had them, else the episode's)
    const scoped = join(epDst, 'scenes', scene);
    mkdirSync(scoped, { recursive: true });
    for (const lock of ['casting-lock.json', 'timing-lock.json']) {
      const own = join(scenesSrc, scene, lock);
      cpSync(existsSync(own) ? own : join(epSrc, lock), join(scoped, lock));
    }
    // the director sees what casting locked for THIS scene, as in production (stage2), not the whole episode's
    // 28 characters / 42 sets — with every Naruto variant on the menu the model mixed variants ([W1])
    const casting = castingFor(benchCase, { sourceRoot, series });
    if (casting) {
      const file = join(scoped, 'casting-lock.json'), lock = readJson(file);
      const pick = (table, keep) => Object.fromEntries(Object.entries(table ?? {}).filter(([k]) => keep.includes(k)));
      const missing = [...casting.cast.filter(k => !lock.cast?.[k]), ...casting.locations.filter(k => !lock.locations?.[k])];
      if (missing.length) fail(`${benchCase.id}: casting của case có alias không có trong lock: ${missing.join(', ')}`);
      writeJson(file, { ...lock, cast: pick(lock.cast, casting.cast), locations: pick(lock.locations, casting.locations) });
    }
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// ---------- scoring ----------

const glob = pattern => new RegExp('^' + String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
const motionNames = m => m == null ? [] : typeof m === 'string' ? [m] : Array.isArray(m) ? m.flatMap(motionNames) : [m.type, m.preset, m.name].filter(Boolean);
const isMovingProp = p => Boolean((p.motion && p.motion !== 'none') || p.path || /slide|fly|throw|zoom|arc/i.test(String(p.enter ?? '')));

/** Every on-screen unit of one beat: the beat object itself and each of its cuts. */
const beatUnits = beat => [beat, ...(beat?.cuts ?? [])];

export function matchRequirement(direction, req) {
  const beat = (direction?.beats ?? []).find(b => b.ref === req.beat);
  if (!beat) return { ok: false, by: null };
  const stageProps = Object.keys(direction?.stage?.props ?? {});
  for (const m of req.any ?? []) {
    for (const u of beatUnits(beat)) {
      if (m.prop) {
        const hit = (u.props ?? []).find(p => m.prop.includes(p.prop) && (!m.moving || isMovingProp(p)));
        if (hit) return { ok: true, by: `prop ${hit.prop}${m.moving ? ' (chuyển động)' : ''}` };
        if (!m.moving && stageProps.some(k => m.prop.includes(direction.stage.props[k]?.prop ?? k))) return { ok: true, by: 'stage prop' };
      }
      if (m.motion) {
        for (const a of u.actors ?? []) {
          const name = motionNames(a.motion).find(n => m.motion.some(p => glob(p).test(n)));
          if (name) return { ok: true, by: `motion ${a.who}:${name}` };
        }
      }
      if (m.fx) { const k = m.fx.find(key => u[key] !== undefined && u[key] !== null && u[key] !== false); if (k) return { ok: true, by: `fx ${k}` }; }
      if (m.particles && m.particles.includes(u.particles)) return { ok: true, by: `particles ${u.particles}` };
      if (m.emote) { const a = (u.actors ?? []).find(x => m.emote.includes(x.emote)); if (a) return { ok: true, by: `emote ${a.who}:${a.emote}` }; }
      if (m.exit) {
        if ((u.leave ?? []).length || (u.actors ?? []).some(a => a.exit)) return { ok: true, by: 'exit' };
        const a = (u.actors ?? []).find(x => motionNames(x.motion).some(n => /-out\b|exit/i.test(n)));
        if (a) return { ok: true, by: `exit motion ${a.who}` };
      }
    }
  }
  return { ok: false, by: null };
}

/** A beat with a quoted line needs a speech somewhere; a beat without one must not speak its narration. */
export function speechChecks(direction, sceneStory) {
  const out = [];
  for (const sb of sceneStory?.beats ?? []) {
    const beat = (direction?.beats ?? []).find(b => b.ref === sb.id);
    const quoted = (sb.dialogue ?? []).filter(d => d.quoted).length;
    const speeches = beat ? beatUnits(beat).filter(u => u.speech) : [];
    if (quoted) out.push({ beat: sb.id, ok: speeches.length > 0, need: 'thoại' });
    else out.push({ beat: sb.id, ok: !speeches.some(u => u.speech?.fromQuote), need: 'không đọc lời dẫn thành thoại' });
  }
  return out;
}

export function scoreBench({ benchCase, direction, sceneStory, castingLock, seriesBible, guard }) {
  const actions = benchCase.actions.map(req => ({ beat: req.beat, what: req.what, ...matchRequirement(direction, req) }));
  const speech = speechChecks(direction, sceneStory);
  const text = (sceneStory?.beats ?? []).map(b => b.quote).join(' ');
  const relevant = scenePropsFor({ text, castingLock, seriesBible }).map(([k]) => k);
  const used = new Set();
  for (const b of direction?.beats ?? []) for (const u of beatUnits(b)) for (const p of u.props ?? []) used.add(p.prop);
  for (const [k, v] of Object.entries(direction?.stage?.props ?? {})) used.add(v?.prop ?? k);
  const ratio = (ok, n) => n ? +(ok / n).toFixed(3) : null;
  const actionCoverage = ratio(actions.filter(a => a.ok).length, actions.length);
  const speechCoverage = ratio(speech.filter(s => s.ok).length, speech.length);
  const propUsage = ratio(relevant.filter(k => used.has(k)).length, relevant.length);
  const guardOk = Boolean(direction) && guard.errors.length === 0;
  return {
    guardOk, actionCoverage, speechCoverage, propUsage,
    passed: guardOk && (actionCoverage ?? 1) === 1 && (speechCoverage ?? 1) === 1,
    actions, speechMisses: speech.filter(s => !s.ok), relevantProps: relevant, unusedProps: relevant.filter(k => !used.has(k)),
  };
}

// ---------- resources (story → what can put it on screen) ----------

/** Did the resolver find what the case expects, and stay away from figurative words? */
export function scoreResources({ resources, expect = [], forbid = [] }) {
  const rowsOf = (beat, need) => (resources ?? []).filter(r => !beat || r.beat === beat).flatMap(r => r.needs.filter(n => n.key === need).map(n => ({ beat: r.beat, ...n })));
  const misses = [];
  for (const e of expect) {
    const rows = rowsOf(e.beat, e.need);
    const ok = rows.some(n => (!e.lock || e.lock.every(a => n.lock.includes(a))) && (!e.near || e.near.every(a => n.near.includes(a)))
      && (!e.status || n.status === e.status) && (!e.archive || [...n.library, ...n.archive].some(h => new RegExp(e.archive).test(h.name))));
    if (!ok) misses.push({ ...e, got: rows.map(n => ({ status: n.status, lock: n.lock, near: n.near, candidates: [...n.library, ...n.archive].map(h => h.name) })) });
  }
  const falseHits = forbid.flatMap(f => rowsOf(f.beat, f.need).map(n => ({ beat: n.beat, need: n.key })));
  return { resourceRecall: expect.length ? +((expect.length - misses.length) / expect.length).toFixed(3) : null, resourceMisses: misses, resourceFalse: falseHits };
}

/** Technique props on screen in a beat that its story (or the previous beat's) does not ask for: wind blades drawn as
 *  shurikens, a chakra head in a fireball clash. Report-only: it measures wrong-meaning borrowing, not a guard rule. */
const MOOD_PROP = /^(sweat)/i; // mood overlays (nervous sweat) are acting, not a technique the story must name
export function offStoryProps({ direction, resources }) {
  const allowed = new Map((resources ?? []).map(r => [r.beat, new Set(r.needs.flatMap(n => [...n.lock, ...n.near]))]));
  const order = (resources ?? []).map(r => r.beat);
  const out = [];
  for (const b of direction?.beats ?? []) {
    const i = order.indexOf(b.ref);
    const ok = new Set([...(allowed.get(b.ref) ?? []), ...(i > 0 ? allowed.get(order[i - 1]) ?? [] : [])]);
    for (const u of beatUnits(b)) for (const p of u.props ?? []) if (isFxProp(p.prop) && !MOOD_PROP.test(p.prop) && !ok.has(p.prop) && !out.some(o => o.beat === b.ref && o.prop === p.prop)) out.push({ beat: b.ref, prop: p.prop });
  }
  return out;
}

/** Resolver only, every case, read-only on preproduction: no workspace, no model. */
export function resourceReport({ cases = BENCH_CASES, sourceRoot = PREPRODUCTION_ROOT, archive = null } = {}) {
  const results = cases.map(c => {
    const paths = episodePaths({ series: BENCH_SERIES, episode: c.episode, root: sourceRoot });
    const castingLock = readJson(join(paths.episodeDir, 'casting-lock.json'));
    const scene = readJson(paths.storyBeats).scenes.find(s => s.id === c.scene);
    const resources = resolveSceneResources({ beats: scene?.beats ?? [], castingLock, seriesBible: loadSeriesBible(paths), archive });
    const rc = RESOURCE_CASES[c.id] ?? { expect: [], forbid: [] };
    return { id: c.id, kind: c.kind, ...scoreResources({ resources, ...rc }), proposals: resourceProposals(resources), resources };
  });
  const scored = results.filter(r => r.resourceRecall !== null);
  return { mode: 'resources', archive: Boolean(archive), cases: results.length, recall: scored.length ? +(scored.reduce((s, r) => s + r.resourceRecall, 0) / scored.length).toFixed(3) : null, falseHits: results.reduce((s, r) => s + r.resourceFalse.length, 0), results };
}

export function formatResourceReport(rep) {
  const L = [`# Agent Bench · tài nguyên theo truyện${rep.archive ? '' : ' (không có kho PSD)'}`, '', `Tìm đúng ${pct(rep.recall)} · báo nhầm ${rep.falseHits} · ${rep.cases} cảnh`, '', '| Cảnh | Tìm đúng | Báo nhầm | Đề xuất tách / thêm |', '|---|--:|--:|---|'];
  for (const r of rep.results) L.push(`| ${r.id} | ${pct(r.resourceRecall)} | ${r.resourceFalse.length} | ${r.proposals.map(p => `${p.beats.join('/')} ${p.label}: ${p.candidates.slice(0, 2).map(c => c.name.slice(0, 18) + (c.extracted ? '' : ' (chưa tách)')).join(', ')}`).join('; ') || '—'} |`);
  for (const r of rep.results.filter(x => x.resourceMisses.length || x.resourceFalse.length)) {
    L.push('', `**${r.id}**`);
    for (const m of r.resourceMisses) L.push(`- thiếu ${m.beat} ${m.need}: mong ${JSON.stringify({ lock: m.lock, near: m.near, archive: m.archive, status: m.status })} · được ${JSON.stringify(m.got)}`);
    for (const f of r.resourceFalse) L.push(`- báo nhầm ${f.beat} ${f.need}`);
  }
  return L.join('\n');
}

// ---------- one case ----------

/** A "model" that reads finished directions from disk: replay (the scenes in preproduction) or an IDE agent's folder
 *  (<dir>/<case>/direction.json, then direction.r2.json, direction.r3.json for its fixes after reading guard errors). */
export function filesProvider({ name, fileFor }) {
  return {
    name, model: name,
    async directScene({ benchCase, sceneId, currentDirection, attempt }) {
      const file = fileFor(benchCase, attempt);
      const direction = file ? readJson(file, null) : null;
      if (!direction && attempt >= 2) return { direction: currentDirection, usage: { inputTokens: 0, outputTokens: 0 }, model: name, noop: true };
      if (!direction) fail(`${name}: chưa có direction cho ${benchCase.id} (${file ?? sceneId})`);
      return { direction, usage: { inputTokens: 0, outputTokens: 0 }, model: name };
    },
  };
}
const replayProvider = ({ series, sourceRoot = PREPRODUCTION_ROOT }) => filesProvider({ name: 'replay', fileFor: (c, attempt) => attempt === 1 ? join(sourceRoot, series, c.episode, 'scenes', `${c.scene}.json`) : null });
const ideProvider = dir => filesProvider({ name: 'ide-files', fileFor: (c, attempt) => join(dir, c.id, attempt === 1 ? 'direction.json' : `direction.r${attempt}.json`) });

/** Temp workspace + the inputs the director loop needs, with the scene scaffolded like `stage4 --prepare`. */
async function openCase(benchCase, { series = BENCH_SERIES, sourceRoot = PREPRODUCTION_ROOT, archive = null } = {}) {
  const { episode, scene } = benchCase;
  const ws = makeWorkspace({ series, episode, scene, sourceRoot, benchCase });
  try {
    const flags = extra => ({ series, episode, root: ws.root, ...extra });
    const base = episodePaths({ series, episode, root: ws.root });
    const storyBeats = readJson(base.storyBeats);
    const sceneStory = storyBeats.scenes.find(s => s.id === scene);
    if (!sceneStory) fail(`${episode} không có ${scene}`);
    const castingLock = readJson(join(base.scenesDir, scene, 'casting-lock.json'));
    const timingLock = readJson(join(base.scenesDir, scene, 'timing-lock.json'));
    const seriesBible = loadSeriesBible(base);
    const dirFile = join(base.scenesDir, `${scene}.json`);
    writeJson(dirFile, stage4.scaffoldDirection({
      storyBeats, sceneId: scene, planId: `${episode.toUpperCase()}-${scene}`, castingLock, timingLock, seriesBible,
      previousCast: stage4.previousSceneResources(base, scene).cast, previousLocation: stage4.previousSceneLocation(base, scene), fps: timingLock.fps ?? 30,
    }));
    const brief = () => stage4.main({ flags: flags({ brief: scene, recipes: true, 'ignore-review': true }) }, { log: silent, archive });
    return { ws, flags, base, storyBeats, sceneStory, castingLock, timingLock, seriesBible, dirFile, brief };
  } catch (err) { ws.cleanup(); throw err; }
}

/** IDE agents (no API): write each case's brief and scaffold to <dir>/<case>/ — the agent answers with
 *  direction.json there, then `--provider=files --dir=<dir>` scores it and leaves guard.md for its next fix. */
export async function exportBriefs({ dir, cases = BENCH_CASES, sourceRoot, log = console.log, archive = null }) {
  for (const c of cases) {
    const k = await openCase(c, { sourceRoot, archive });
    try {
      const b = await k.brief(), out = join(dir, c.id);
      mkdirSync(out, { recursive: true });
      writeText(join(out, 'brief.md'), [`# ${c.id} — ${k.sceneStory.title ?? ''}`, '', 'Viết JSON đạo diễn đầy đủ cho cảnh này vào `direction.json` (cùng thư mục). `scaffold.json` là bản khung bắt đầu. Sau khi chấm, sửa theo `guard.md` vào `direction.r2.json`, `direction.r3.json`.', '', b.systemGuide ?? '', '', b.dynamicMarkdown ?? b.markdown].join('\n'));
      writeJson(join(out, 'scaffold.json'), readJson(k.dirFile));
      log(`✓ ${c.id} → ${out}`);
    } finally { k.ws.cleanup(); }
  }
}

export async function runBenchCase(benchCase, { provider, budget, maxAttempts = 3, sourceRoot = PREPRODUCTION_ROOT, log = silent, noFix = false, archive = null }) {
  const { scene } = benchCase;
  const k = await openCase(benchCase, { sourceRoot, archive });
  const { ws, flags, base, storyBeats, sceneStory, castingLock, timingLock, seriesBible, dirFile } = k;
  const t0 = Date.now();
  const calls = [], trace = [];
  const inputsHash = sha256(JSON.stringify({ sceneStory, castingLock, seriesBible, timingLock: timingLock.beats ? Object.fromEntries(sceneStory.beats.map(b => [b.id, timingLock.beats[b.id]])) : null }));
  try {
    const storyQuotes = Object.fromEntries(sceneStory.beats.map(b => [b.id, b.quote]));

    const runGuard = async () => {
      const res = await stage4.main({ flags: flags({ scene }) }, { log: silent });
      process.exitCode = 0;
      return { errors: res?.[0]?.errors ?? [], warnings: res?.[0]?.warnings ?? [], planInvalid: Boolean(res?.[0]?.planInvalid) };
    };

    let best = null, guardErrors = [], guard = { errors: ['chưa chạy'], warnings: [] }, firstErrors = null, steps = [], resources = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const brief = await k.brief();
      resources ??= brief.resources ?? [];
      const currentDirection = readJson(dirFile, null);
      const role = attempt >= 2 ? 'director-repair' : 'director';
      const promptChars = (brief.dynamicMarkdown ?? brief.markdown ?? '').length + (brief.systemGuide ?? '').length + JSON.stringify(currentDirection ?? '').length;
      const model = role === 'director-repair' ? (provider.repairModel ?? provider.model) : provider.model;
      const ticket = budget.reserve({ model: model ?? 'default', scene: benchCase.id, inputTokens: Math.ceil(promptChars / 3), outputTokens: 4000 });
      let out;
      try {
        out = await provider.directScene({
          benchCase, sceneId: scene, briefMarkdown: brief.dynamicMarkdown ?? brief.markdown, systemGuide: brief.systemGuide, outputSchema: brief.outputSchema,
          currentDirection, storyboard: null, guardErrors, reviewDefects: [], palettes: castPalettes(currentDirection, castingLock), storyQuotes, round: 1, attempt,
        });
      } catch (err) {
        budget.release(ticket);
        trace.push({ attempt, role, providerError: String(err.message ?? err).slice(0, 500) });
        if (attempt === 1) throw Object.assign(err, { trace, calls });
        break; // keep the best attempt so far; the error stays in the trace
      }
      if (out.noop) { budget.release(ticket); break; }
      const call = budget.settle(ticket, { role, scene: benchCase.id, model: out.model ?? model ?? 'default', ...(out.usage ?? {}), durationMs: out.durationMs ?? 0 });
      calls.push(call);
      let direction = out.direction;
      const modelOutput = structuredClone(direction);
      writeJson(dirFile, direction);
      guard = await runGuard();
      const fixes = [];
      const rawErrors = guard.errors.slice();
      const auto = !noFix && guard.errors.length ? autoFixDirection(direction, guard.errors) : { fixed: [] };
      if (auto.fixed.length) {
        writeJson(dirFile, auto.direction);
        const after = await runGuard();
        if (after.errors.length < guard.errors.length) { direction = auto.direction; guard = after; fixes.push('auto-fix'); } else writeJson(dirFile, direction);
      }
      if (!noFix && groupCFindings([...guard.errors, ...guard.warnings]).length) {
        const lf = fixLayout(direction);
        if (lf.fixed.length) {
          writeJson(dirFile, lf.direction);
          const after = await runGuard();
          if (layoutFixHelps({ errors: guard.errors, warnings: guard.warnings }, after)) { direction = lf.direction; guard = after; fixes.push('layout-fix'); } else writeJson(dirFile, direction);
        }
      }
      if (firstErrors === null) firstErrors = guard.errors.length;
      steps.push({ attempt, role, errors: guard.errors.length, planInvalid: guard.planInvalid, warnings: guard.warnings.length, fixes });
      trace.push({ attempt, role, model: call.model, inputTokens: call.inputTokens, outputTokens: call.outputTokens, costUsd: call.costUsd, durationMs: call.durationMs,
        structured: out.structured ?? null, modelOutput, guardErrorsBeforeFix: rawErrors, fixes, guardErrorsAfterFix: guard.errors.slice(), warnings: guard.warnings.length });
      const step = keepBestAttempt(best, { attempt, errors: guard.errors, direction, planInvalid: guard.planInvalid });
      if (step.regressed) writeJson(dirFile, step.best.direction);
      best = step.best;
      guardErrors = best.errors;
      log(`  ${benchCase.id} lượt ${attempt}: ${guard.errors.length} lỗi guard`);
      if (guard.errors.length === 0) break;
    }
    if (best && best.errors.length < guard.errors.length) guard = await runGuard();
    // score the scene as the compiler sees it (recipes and stage DSL expanded)
    let expanded = null;
    try { expanded = stage4.readDirection(base, scene, { castingLock, storyBeats, timingLock }, null); } catch { expanded = readJson(dirFile, null); }
    const scores = scoreBench({ benchCase, direction: expanded, sceneStory, castingLock, seriesBible, guard });
    const resourceScores = scoreResources({ resources, ...(RESOURCE_CASES[benchCase.id] ?? {}) });
    return {
      id: benchCase.id, kind: benchCase.kind, gold: benchCase.gold, ...scores,
      resourceRecall: resourceScores.resourceRecall, offStoryProps: offStoryProps({ direction: expanded, resources }), resourceProposals: resourceProposals(resources ?? []),
      attempts: steps.length, firstGuardErrors: firstErrors, finalGuardErrors: guard.errors.length, guardErrors: guard.errors.slice(0, 12), guardWarnings: guard.warnings, steps,
      tokens: { input: calls.reduce((s, c) => s + c.inputTokens, 0), output: calls.reduce((s, c) => s + c.outputTokens, 0) },
      costUsd: +calls.reduce((s, c) => s + c.costUsd, 0).toFixed(6), durationMs: Date.now() - t0,
      inputsHash, direction: readJson(dirFile, null), trace,
    };
  } finally {
    ws.cleanup();
  }
}

// ---------- run integrity (results come back from another IDE: they must be checkable here) ----------

const sha256 = text => createHash('sha256').update(text).digest('hex');
const HERE = import.meta.dirname;
/** Code that decides what the bench measures. A result made with different code is flagged by --verify. */
export const BENCH_CODE_FILES = Object.freeze([
  'evals/agent-bench.mjs', 'evals/agent-bench-cases.mjs', 'pipeline/stage4-direct.mjs', 'pipeline/scene-props.mjs', 'pipeline/resource-resolver.mjs', 'pipeline/author-names.mjs', 'pipeline/layout-fixer.mjs',
  'agent-runtime/providers.mjs', 'agent-runtime/auto-fix.mjs', 'agent-runtime/output-schemas.mjs', '../../studio/src/scene-plan.mjs',
]);
export function codeHash() {
  const h = createHash('sha256');
  for (const f of BENCH_CODE_FILES) { const p = resolve(HERE, '..', f); h.update(f + '\0' + (existsSync(p) ? readFileSync(p) : 'missing') + '\0'); }
  return h.digest('hex');
}
function gitState() {
  try {
    const cwd = resolve(HERE, '../../..');
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'studio/src', 'agent/src', 'assets/src', 'projects/src', 'workspace-paths.mjs', 'story_workflow_ui/visual-editor'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().length > 0;
    return { head, dirty };
  } catch { return { head: null, dirty: null }; }
}
const urlHost = u => { try { return new URL(u).host; } catch { return null; } };
export function runFingerprint({ maxAttempts, maxCostUsd, baseUrl } = {}) {
  return { benchVersion: 2, codeHash: codeHash(), git: gitState(), node: process.version, startedBy: process.env.BENCH_RUNNER ?? null, maxAttempts, maxCostUsd, gatewayHost: urlHost(baseUrl ?? process.env.ANTHROPIC_BASE_URL ?? '') };
}

export const PAID_DEFAULT_MAX_COST = 0.2;
/** A paid run: one scene, an explicit model, an explicit HTTPS gateway for the anthropic shape (a key from
 *  OPENAI_API_KEY must never fall through to api.anthropic.com), a budget cap. Returns what will be used, never the key. */
export function checkPaidRun({ providerName, flags, cases, env = process.env }) {
  const problems = [];
  if (cases.length !== 1) problems.push(`gọi API chỉ chạy MỘT cảnh mỗi lần: thêm --cases=<một mã> (đang chọn ${cases.length})`);
  if (!flags.model) problems.push('thiếu --model=<id model>');
  const baseUrl = flags['base-url'] ?? (providerName.startsWith('anthropic') ? env.ANTHROPIC_BASE_URL : providerName.startsWith('openai') ? env.OPENAI_BASE_URL : undefined);
  let host = null;
  if (providerName.startsWith('anthropic') || providerName.startsWith('openai')) {
    if (!baseUrl) problems.push(`thiếu gateway: đặt ${providerName.startsWith('anthropic') ? 'ANTHROPIC_BASE_URL' : 'OPENAI_BASE_URL'} hoặc --base-url`);
    else {
      try {
        const u = new URL(baseUrl);
        if (u.protocol !== 'https:') problems.push('gateway phải là https');
        if (u.username || u.password || u.search) problems.push('gateway không được chứa tài khoản hoặc tham số');
        host = u.host;
      } catch { problems.push('gateway không phải URL hợp lệ'); }
    }
  }
  const keyVar = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY'].find(k => env[k]);
  if (!keyVar) problems.push('không thấy khóa trong ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / OPENAI_API_KEY / GEMINI_API_KEY');
  const maxCost = flags['max-cost'] !== undefined ? Number(flags['max-cost']) : PAID_DEFAULT_MAX_COST;
  if (!(maxCost > 0 && maxCost <= 1)) problems.push('--max-cost phải trong (0, 1] USD cho một cảnh');
  return { ok: problems.length === 0, problems, baseUrl, host, keyVar, maxCost };
}

/** `--show=C13,C11`: the guard findings that carry one of these rule codes, marked ✗ (error) / ⚠ (warning). */
export function ruleFindings({ errors = [], warnings = [] } = {}, codes = []) {
  const tags = codes.map(c => `[${String(c).trim().replace(/^\[|\]$/g, '')}]`).filter(t => t !== '[]');
  if (!tags.length) return [];
  const hit = m => tags.some(t => String(m).includes(t));
  return [...errors.filter(hit).map(m => `✗ ${m}`), ...warnings.filter(hit).map(m => `⚠ ${m}`)];
}
const showCodes = flags => String(flags.show ?? '').split(',').map(x => x.trim()).filter(Boolean);

/** Re-check a result file sent back by another IDE: same code, and the recorded final direction re-guards and
 *  re-scores to the same numbers here (no model call). `show` prints today's guard findings for those rule codes. */
export async function verifyResult(file, { sourceRoot, log = console.log, show = [] } = {}) {
  const report = readJson(file);
  const issues = [];
  if (report?.mode !== 'agent-bench') fail(`${file} không phải kết quả agent-bench`);
  const here = codeHash();
  if (report.run?.codeHash !== here) issues.push(`mã bộ đo khác lúc chạy (${String(report.run?.codeHash).slice(0, 10)}… ≠ ${here.slice(0, 10)}…) — so sánh điểm có thể lệch`);
  for (const r of report.results ?? []) {
    const c = BENCH_CASES.find(x => x.id === r.id);
    if (!c) { issues.push(`${r.id}: case không còn trong agent-bench-cases.mjs`); continue; }
    if (r.error) { log(`- ${r.id}: lỗi chạy lúc đó (${r.error.slice(0, 100)})`); continue; }
    const calls = (r.trace ?? []).filter(t => t.modelOutput);
    if (calls.length !== r.attempts) issues.push(`${r.id}: ${r.attempts} lượt nhưng trace có ${calls.length} đầu ra model`);
    const cost = +calls.reduce((s, t) => s + (t.costUsd ?? 0), 0).toFixed(6);
    if (Math.abs(cost - r.costUsd) > 1e-6) issues.push(`${r.id}: tổng chi phí ${r.costUsd} ≠ cộng từng lượt ${cost}`);
    const replay = filesProvider({ name: 'verify', fileFor: () => null });
    replay.directScene = async ({ attempt, currentDirection }) => attempt === 1 ? { direction: structuredClone(r.direction), usage: {}, model: 'verify' } : { direction: currentDirection, noop: true };
    const budget = new BudgetTracker({ maxCostUsd: 1, maxTotalCalls: 3, rates: loadModelRates() });
    const again = await runBenchCase(c, { provider: replay, budget, maxAttempts: 1, sourceRoot, noFix: true });
    if (again.inputsHash !== r.inputsHash) issues.push(`${r.id}: dữ liệu truyện/khóa tài nguyên đã đổi so với lúc chạy`);
    for (const k of ['finalGuardErrors', 'actionCoverage', 'speechCoverage', 'passed']) {
      const v = k === 'finalGuardErrors' ? again.finalGuardErrors : again[k];
      if (v !== r[k]) issues.push(`${r.id}: ${k} ghi ${r[k]} nhưng chấm lại ra ${v}`);
    }
    log(`- ${r.id}: chấm lại guard ${again.finalGuardErrors} lỗi · hành động ${pct(again.actionCoverage)} · thoại ${pct(again.speechCoverage)}`);
    if (show.length) {
      const lines = ruleFindings({ errors: again.guardErrors, warnings: again.guardWarnings }, show);
      log(lines.length ? lines.map(l => `    ${l}`).join('\n') : `    (không có ${show.join(', ')})`);
    }
  }
  log(issues.length ? `✗ ${issues.length} điểm không khớp:\n${issues.map(i => '  - ' + i).join('\n')}` : '✓ Kết quả khớp: cùng mã bộ đo, chấm lại ra đúng số đã ghi.');
  if (issues.length) process.exitCode = 1;
  return { ok: issues.length === 0, issues };
}

export const HELP = `Agent Bench — đo vòng đạo diễn của agent trên cảnh thật, từng cảnh một.

Không gọi API (miễn phí):
  node visual-editor/evals/agent-bench.mjs                         chạy lại các cảnh đã duyệt (tự kiểm bộ đo)
  node visual-editor/evals/agent-bench.mjs --cases=ep09-S06 --preflight --provider=anthropic --model=<id>
                                                                   kiểm tra mọi điều kiện, ước chi phí, KHÔNG gọi model
  node visual-editor/evals/agent-bench.mjs --resources             chỉ chấm bộ phân giải tài nguyên (lời kể → casting-lock / kho PSD)
  --no-archive                                                     không tra kho PSD (máy không có kho)

Gọi API (một cảnh mỗi lần, trần mặc định ${PAID_DEFAULT_MAX_COST} USD):
  node visual-editor/evals/agent-bench.mjs --cases=ep09-S06 --provider=anthropic --model=<id> --real-api [--max-cost=0.2]

Kiểm lại kết quả nhận được:
  node visual-editor/evals/agent-bench.mjs --verify=<file .json> [--show=C13]
  --show=C13,C11                                                   in thêm phát hiện của guard hôm nay mang các mã luật này

Quy tắc cho agent chạy hộ:
  1. Chạy --preflight trước. Không đạt thì dừng và báo nguyên văn, không tự sửa cấu hình.
  2. Mỗi lần đúng MỘT cảnh. Chạy xong thì dừng, gửi đường dẫn file .json và .md. Không tự chạy cảnh tiếp theo.
  3. Không sửa code, case, preproduction hay file kết quả. Không in khóa API.
  4. Lỗi giữa chừng: gửi nguyên văn lỗi và file kết quả (nếu có), không chạy lại khi chưa được đồng ý.
Các cảnh: ${BENCH_CASES.map(c => c.id).join(', ')}`;

// ---------- whole bench ----------

export async function runAgentBench({ providerName = 'replay', model, repairModel, apiKey, baseUrl, dir, cases = BENCH_CASES, maxAttempts = 3, maxCostUsd = 1, provider = null, log = console.log, sourceRoot, noFix = false, archive = null } = {}) {
  const active = provider
    ?? (providerName === 'replay' ? replayProvider({ series: BENCH_SERIES, sourceRoot })
      : providerName === 'files' ? ideProvider(dir ?? fail('--provider=files cần --dir=<thư mục đã --export>'))
        : resolveProvider({ provider: providerName, model, repairModel, apiKey, baseUrl }));
  const budget = new BudgetTracker({ maxCostUsd, maxTotalCalls: cases.length * maxAttempts + 2, rates: loadModelRates() });
  const results = [];
  for (const c of cases) {
    log(`▶ ${c.id} (${c.kind})`);
    try { results.push(await runBenchCase(c, { provider: active, budget, maxAttempts, sourceRoot, log, noFix, archive })); }
    catch (err) { results.push({ id: c.id, kind: c.kind, gold: c.gold, passed: false, error: err.message, trace: err.trace ?? [] }); log(`  ✗ ${err.message}`); }
  }
  const ok = results.filter(r => !r.error);
  const avg = key => { const v = ok.map(r => r[key]).filter(x => typeof x === 'number'); return v.length ? +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(3) : null; };
  return {
    version: 1, mode: 'agent-bench', generatedAt: nowIso(), run: { ...runFingerprint({ maxAttempts, maxCostUsd, baseUrl }), archivePsd: archive?.count?.() ?? null }, provider: active.name ?? providerName, model: active.model ?? model ?? null, repairModel: active.repairModel ?? repairModel ?? null,
    summary: {
      cases: results.length, passed: results.filter(r => r.passed).length, errored: results.length - ok.length,
      guardPassed: ok.filter(r => r.guardOk).length,
      avgActionCoverage: avg('actionCoverage'), avgSpeechCoverage: avg('speechCoverage'), avgPropUsage: avg('propUsage'), avgResourceRecall: avg('resourceRecall'), offStoryProps: ok.reduce((n, r) => n + (r.offStoryProps?.length ?? 0), 0), avgAttempts: avg('attempts'),
      totalCalls: budget.totalCalls, inputTokens: budget.inputTokens, outputTokens: budget.outputTokens, estimatedCostUsd: +budget.estimatedCostUsd.toFixed(6),
    },
    results,
  };
}

export function compareBench(current, baseline) {
  if (current?.mode !== 'agent-bench' || baseline?.mode !== 'agent-bench') return null;
  const prev = new Map(baseline.results.map(r => [r.id, r]));
  const rows = current.results.map(r => ({ id: r.id, before: prev.get(r.id)?.actionCoverage ?? null, after: r.actionCoverage ?? null, passedBefore: prev.get(r.id)?.passed ?? null, passedAfter: r.passed }));
  const d = k => current.summary[k] !== null && baseline.summary[k] !== null ? +(current.summary[k] - baseline.summary[k]).toFixed(3) : null;
  return { actionCoverageDelta: d('avgActionCoverage'), speechCoverageDelta: d('avgSpeechCoverage'), propUsageDelta: d('avgPropUsage'), passedDelta: current.summary.passed - baseline.summary.passed, rows };
}

const pct = v => v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`;
export function formatBench(report, comparison = null) {
  const s = report.summary;
  const L = [
    `# Agent Bench · ${report.provider}${report.model && report.model !== report.provider ? ` (${report.model}${report.repairModel && report.repairModel !== report.model ? ` / sửa: ${report.repairModel}` : ''})` : ''}`,
    '',
    `Đạt ${s.passed}/${s.cases} · qua guard ${s.guardPassed}/${s.cases}${s.errored ? ` · lỗi chạy ${s.errored}` : ''} · hành động ${pct(s.avgActionCoverage)} · thoại ${pct(s.avgSpeechCoverage)} · dùng đạo cụ ${pct(s.avgPropUsage)} · ${s.totalCalls} lượt gọi · ${s.estimatedCostUsd.toFixed(4)} USD`,
    '',
    '| Cảnh | Loại | Đạt | Guard (đầu → cuối) | Lượt | Hành động | Thoại | Đạo cụ | USD |',
    '|---|---|:-:|---|--:|--:|--:|--:|--:|',
  ];
  for (const r of report.results) {
    if (r.error) { L.push(`| ${r.id} | ${r.kind} | ✗ | lỗi chạy: ${r.error.slice(0, 80)} | | | | | |`); continue; }
    L.push(`| ${r.id}${r.gold ? '' : ' *'} | ${r.kind} | ${r.passed ? '✓' : '✗'} | ${r.firstGuardErrors} → ${r.finalGuardErrors} | ${r.attempts} | ${pct(r.actionCoverage)} | ${pct(r.speechCoverage)} | ${pct(r.propUsage)} | ${r.costUsd.toFixed(4)} |`);
  }
  L.push('', '\\* chưa có bản đã duyệt để đối chiếu.', '');
  for (const r of report.results.filter(x => !x.error)) {
    const miss = r.actions.filter(a => !a.ok);
    if (!miss.length && !r.speechMisses.length && r.guardOk && !r.offStoryProps?.length && !r.resourceProposals?.length) continue;
    L.push(`**${r.id}**`);
    for (const a of miss) L.push(`- thiếu hành động ${a.beat}: ${a.what}`);
    for (const m of r.speechMisses) L.push(`- ${m.beat}: ${m.need}`);
    if (r.unusedProps.length) L.push(`- đạo cụ liên quan chưa dùng: ${r.unusedProps.join(', ')}`);
    if (r.offStoryProps?.length) L.push(`- đạo cụ chiêu thức ngoài lời kể (mượn sai nghĩa?): ${r.offStoryProps.map(o => `${o.beat} ${o.prop}`).join(', ')}`);
    for (const p of r.resourceProposals ?? []) L.push(`- đề xuất tài nguyên ${p.beats.join('/')} ${p.label}: ${p.candidates.slice(0, 3).map(c => `「${c.name.slice(0, 20)}」${c.extracted ? '' : ' chưa tách'}`).join(', ')}${p.near.length ? ` · tạm dùng ${p.near.join('/')}` : ''}`);
    for (const e of r.guardErrors.slice(0, 3)) L.push(`- guard: ${String(e).slice(0, 160)}`);
    L.push('');
  }
  if (comparison) {
    L.push(`## So với lần trước: hành động ${comparison.actionCoverageDelta >= 0 ? '+' : ''}${pct(comparison.actionCoverageDelta)} · thoại ${pct(comparison.speechCoverageDelta)} · đạt ${comparison.passedDelta >= 0 ? '+' : ''}${comparison.passedDelta}`);
    for (const r of comparison.rows.filter(x => x.before !== x.after || x.passedBefore !== x.passedAfter)) L.push(`- ${r.id}: ${pct(r.before)} → ${pct(r.after)}${r.passedBefore !== r.passedAfter ? ` (${r.passedAfter ? 'đạt' : 'trượt'})` : ''}`);
  }
  return L.join('\n');
}

export { openPsdArchive as openArchive } from '../pipeline/resource-resolver.mjs';

export async function main({ flags }, { log = console.log, provider = null } = {}) {
  if (flags.help || flags.h) { log(HELP); return { help: true }; }
  if (flags.verify) return verifyResult(resolve(String(flags.verify)), { log, show: showCodes(flags) });
  const archive = flags['no-archive'] ? null : await openPsdArchive();
  const providerName = String(flags.provider ?? 'replay').toLowerCase();
  const wantedCases = flags.cases ? String(flags.cases).split(',').map(x => x.trim()) : null;
  const cases = wantedCases ? BENCH_CASES.filter(c => wantedCases.includes(c.id)) : BENCH_CASES;
  if (!cases.length || (wantedCases && cases.length !== wantedCases.length)) fail(`--cases có mã không tồn tại (có: ${BENCH_CASES.map(c => c.id).join(', ')})`);
  if (flags.resources) {
    const rep = resourceReport({ cases, archive });
    const out = flags.out ? resolve(String(flags.out)) : join(BENCH_OUT_DIR, `${nowIso().replace(/[:.]/g, '-')}-resources.json`);
    writeJson(out, rep);
    const md = formatResourceReport(rep);
    writeText(out.replace(/\.json$/, '.md'), md);
    log(flags.json ? JSON.stringify(rep, null, 2) : `${md}\n\n→ ${out}`);
    return rep;
  }
  if (flags.export) {
    const dir = resolve(String(flags.export));
    await exportBriefs({ dir, cases, log, archive });
    log(`Agent viết direction.json vào từng thư mục, rồi chạy: node visual-editor/evals/agent-bench.mjs --provider=files --dir=${dir}`);
    return { exported: dir };
  }
  const paid = !['replay', 'files'].includes(providerName) && !provider;
  let paidCheck = null;
  if (paid || flags.preflight) {
    paidCheck = checkPaidRun({ providerName, flags, cases });
    if (flags.preflight) {
      log(`Preflight ${cases.map(c => c.id).join(', ')} · provider ${providerName} · model ${flags.model ?? '—'} · gateway ${paidCheck.host ?? '—'} · khóa từ ${paidCheck.keyVar ?? '—'} · trần ${paidCheck.maxCost} USD`);
      for (const c of cases) {
        const k = await openCase(c, { archive });
        try {
          const b = await k.brief();
          const inTok = Math.ceil(((b.dynamicMarkdown ?? '').length + (b.systemGuide ?? '').length) / 3);
          const rates = loadModelRates(), rate = rates[flags.model] ?? rates.default;
          const worst = (inTok * 1.3 * rate.inputPer1M + 4000 * rate.outputPer1M) / 1e6 * 3;
          log(`  ${c.id}: brief ~${inTok} token vào · tối đa 3 lượt ≈ ${worst.toFixed(4)} USD${rates[flags.model] ? '' : ' (model chưa có đơn giá, dùng mức mặc định)'}`);
        } finally { k.ws.cleanup(); }
      }
      if (!paidCheck.ok) { log(`✗ Chưa chạy được:\n${paidCheck.problems.map(x => '  - ' + x).join('\n')}`); process.exitCode = 1; }
      else log(`✓ Sẵn sàng. Lệnh chạy:\n  node visual-editor/evals/agent-bench.mjs --cases=${cases[0].id} --provider=${providerName} --model=${flags.model} --real-api${flags['max-cost'] ? ` --max-cost=${flags['max-cost']}` : ''}`);
      return { preflight: paidCheck };
    }
    if (!flags['real-api']) fail(`Provider "${providerName}" gọi model trả phí — thêm --real-api để xác nhận (chạy --preflight trước).`, { code: 'REAL_API_NOT_ALLOWED' });
    if (!paidCheck.ok) fail(`Không chạy:\n${paidCheck.problems.map(x => '  - ' + x).join('\n')}`, { code: 'PAID_RUN_REFUSED' });
  }
  const report = await runAgentBench({
    providerName, provider, cases, dir: flags.dir ? resolve(String(flags.dir)) : undefined, model: flags.model, repairModel: flags['repair-model'],
    baseUrl: paidCheck?.baseUrl ?? flags['base-url'],
    archive, maxAttempts: flags.attempts ? Number(flags.attempts) : 3, maxCostUsd: paidCheck?.maxCost ?? (flags['max-cost'] ? Number(flags['max-cost']) : 1), log: flags.json ? silent : log,
  });
  const baseline = flags.compare ? readJson(resolve(String(flags.compare)), null) : null;
  const comparison = compareBench(report, baseline);
  const out = flags.out ? resolve(String(flags.out)) : join(BENCH_OUT_DIR, `${report.generatedAt.replace(/[:.]/g, '-')}-${String(report.model ?? report.provider).replace(/[^a-z0-9.-]+/gi, '_')}${wantedCases ? '-' + cases.map(c => c.id).join('_') : ''}.json`);
  writeJson(out, { ...report, comparison });
  if (showCodes(flags).length) for (const r of report.results) {
    const lines = ruleFindings({ errors: r.guardErrors, warnings: r.guardWarnings }, showCodes(flags));
    log(`${r.id} · ${showCodes(flags).join(', ')}:${lines.length ? '\n' + lines.map(l => `  ${l}`).join('\n') : ' không có'}`);
  }
  const md = formatBench(report, comparison);
  writeText(out.replace(/\.json$/, '.md'), md);
  if (providerName === 'files') for (const r of report.results) {
    const lines = [`# ${r.id} — ${r.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}`, ''];
    if (r.error) lines.push(`Lỗi chạy: ${r.error}`);
    else {
      lines.push(`Guard: ${r.finalGuardErrors} lỗi · hành động ${pct(r.actionCoverage)} · thoại ${pct(r.speechCoverage)}`, '');
      for (const e of r.guardErrors) lines.push(`- ✗ ${e}`);
      for (const a of r.actions.filter(x => !x.ok)) lines.push(`- thiếu hành động ${a.beat}: ${a.what}`);
      for (const m of r.speechMisses) lines.push(`- ${m.beat}: ${m.need}`);
    }
    writeText(join(resolve(String(flags.dir)), r.id, 'guard.md'), lines.join('\n'));
  }
  log(flags.json ? JSON.stringify({ report, comparison }, null, 2) : `${md}\n\n→ ${out}\n→ ${out.replace(/\.json$/, '.md')}${paid ? '\nDừng ở đây: gửi hai file trên, không tự chạy cảnh tiếp theo.' : ''}`);
  return { report, comparison, out };
}

if (import.meta.main) await runCli(args => main(args));
