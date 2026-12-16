#!/usr/bin/env node
// Team Cloud 2 evaluation CLI (offline). Run from story_workflow_ui/:
//   node visual-editor/experiments/s06-evaluation/cli.mjs build --take <take.json> --label <name> [--out <dir>] [--agent <name>]
//   node visual-editor/experiments/s06-evaluation/cli.mjs grade <dir> [<dir>...] [--blind --key <file>] [--report <file>]
//   node visual-editor/experiments/s06-evaluation/cli.mjs mutants [--set dev|holdout|all] [--report <file>]
//   node visual-editor/experiments/s06-evaluation/cli.mjs feedback [--report <file>] [--write-patched <dir>]
// No model, key, TTS or video is used. Frames come from the Studio's Remotion capture of the take.
import fs from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { abs, ROOT, BASE_SHA, INPUTS, OUT_ROOT, readJson, sha256, sha256File, checkTimeline, allFrames, assetHashes, templateCuts, cutFrames } from './contract.mjs';
import { loadContext, auditTake, auditImages, disagreements, summarize } from './audit.mjs';
import { CRITERIA_VERSION } from './criteria.mjs';
import { renderTake, makeBoard } from './render.mjs';
import { buildCases, scoreCases } from './mutants.mjs';
import { evaluateFeedback, runLoop, toFeedback } from './feedback.mjs';

const HERE = 'visual-editor/experiments/s06-evaluation';
const args = process.argv.slice(2), cmd = args[0];
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const flag = k => args.includes(`--${k}`);
const positional = () => { const out = []; for (let i = 1; i < args.length; i++) { if (args[i].startsWith('--')) { if (!['--blind'].includes(args[i])) i++; continue; } out.push(args[i]); } return out; };
const writeJson = (f, v) => { fs.mkdirSync(resolve(f, '..'), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; } };
const rendererVersion = () => { try { return createRequire(abs('../motion_intro/package.json'))('@remotion/renderer/package.json').version; } catch { return 'UNKNOWN'; } };
const toolHash = () => sha256(['contract', 'adapter', 'geometry', 'criteria', 'audit', 'render'].map(n => fs.readFileSync(abs(`${HERE}/${n}.mjs`))).join('\n'));

async function build() {
  const takeFile = opt('take'), label = opt('label');
  if (!takeFile || !label) throw new Error('build needs --take and --label');
  const out = resolve(opt('out', abs(`${OUT_ROOT}/variants/${label}`))), agent = opt('agent', 'leader');
  const t0 = new Date();
  const take = readJson(resolve(takeFile)), template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
  const contract = checkTimeline(take, template, assets);
  if (!contract.ok) throw new Error(`contract: ${contract.errors.join('; ')}`);
  fs.mkdirSync(join(out, 'frames'), { recursive: true });
  writeJson(join(out, 'timeline.json'), take);
  const frames = allFrames(take.cuts);
  const files = await renderTake(take, frames.map(f => f.frame), { outDir: join(out, 'frames'), workDir: abs(`${OUT_ROOT}/cache/${agent}/work`) });
  const ctx = await loadContext({ template, assets });
  const geo = auditTake(take, ctx);
  const img = await auditImages(frames.map((f, i) => ({ ...f, buffer: fs.readFileSync(files[i]) })), ctx);
  const failCuts = new Map();
  for (const f of geo.findings.filter(x => x.status === 'fail')) failCuts.set(f.cutId, [...(failCuts.get(f.cutId) ?? []), f.rule]);
  await makeBoard(files, frames.map(f => `${f.cutId} f${f.frame}${failCuts.has(f.cutId) ? ' ✗ ' + [...new Set(failCuts.get(f.cutId))].join(',') : ''}`), join(out, 'board.jpg'), { marks: frames.map(f => failCuts.has(f.cutId)) });
  const findings = [...geo.findings, ...img.findings];
  writeJson(join(out, 'findings.json'), findings);
  const t1 = new Date();
  writeJson(join(out, 'manifest.json'), {
    contract: 'S06 Team Cloud 2 output folder v1', variant: label, variantCode: sha256(JSON.stringify(take)).slice(0, 16), idSet: contract.idSet,
    repoSha: git('rev-parse', 'HEAD'), baseSha: BASE_SHA, dirty: Boolean(git('status', '--porcelain', '--', HERE)),
    inputs: { take: relative(ROOT, resolve(takeFile)), takeSha256: sha256(fs.readFileSync(resolve(takeFile))), template: INPUTS.template, templateSha256: sha256File(INPUTS.template), assets: INPUTS.assets, assetsSha256: sha256File(INPUTS.assets) },
    assetHashes: assetHashes(assets), criteria: CRITERIA_VERSION, toolSha256: toolHash(), renderer: { mode: 'remotion', remotionRenderer: rendererVersion(), scale: 2 / 3, jpegQuality: 90 },
    frames: frames.map(f => ({ ...f, file: `frames/${f.frame}.jpg` })), impactFrame: geo.impactFrame, summary: summarize(findings), disagreements: disagreements(geo.findings, img.findings),
    startedAt: t0.toISOString(), finishedAt: t1.toISOString(), seconds: (t1 - t0) / 1000, agent,
    repro: `cd story_workflow_ui && node ${HERE}/cli.mjs build --take ${relative(ROOT, resolve(takeFile))} --label ${label} --out ${relative(ROOT, out)} --agent ${agent}`,
  });
  console.log(`${label}: ${files.length} frames, ${findings.filter(f => f.status === 'fail').length} fail, ${findings.filter(f => f.status === 'UNKNOWN').length} UNKNOWN -> ${relative(ROOT, out)}`);
}

/** Grade one output folder against the contract; recompute geometry from timeline.json and image checks from frames/. */
async function gradeDir(dir, ctx) {
  const problems = [];
  const need = ['timeline.json', 'board.jpg', 'findings.json', 'manifest.json'];
  for (const f of need) if (!fs.existsSync(join(dir, f))) problems.push(`thiếu ${f}`);
  if (!fs.existsSync(join(dir, 'timeline.json'))) return { problems, contract: null };
  const take = JSON.parse(fs.readFileSync(join(dir, 'timeline.json'), 'utf8').replace(/^﻿/, ''));
  const contract = checkTimeline(take, ctx.template, ctx.assets);
  if (!contract.ok) problems.push(...contract.errors);
  const frames = allFrames(templateCuts(ctx.template));
  const missing = frames.filter(f => !fs.existsSync(join(dir, 'frames', `${f.frame}.jpg`))).map(f => f.frame);
  if (missing.length) problems.push(`thiếu ${missing.length}/42 ảnh: ${missing.slice(0, 8).join(', ')}`);
  const geo = contract.ok ? auditTake(take, ctx) : { findings: [], impactFrame: null };
  const img = await auditImages(frames.map(f => { const p = join(dir, 'frames', `${f.frame}.jpg`); return { ...f, buffer: fs.existsSync(p) ? fs.readFileSync(p) : null }; }), ctx);
  let stored = null;
  try { stored = JSON.parse(fs.readFileSync(join(dir, 'findings.json'), 'utf8')); } catch { problems.push('findings.json đọc không được'); }
  const badShape = (stored ?? []).filter(f => !['cutId', 'frame', 'rule', 'observed', 'evidence', 'status'].every(k => k in f));
  if (badShape.length) problems.push(`${badShape.length} finding thiếu trường bắt buộc`);
  let manifest = null; try { manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8')); } catch { /* reported above */ }
  if (manifest) for (const k of ['repoSha', 'assetHashes', 'variant', 'repro']) if (!(k in manifest)) problems.push(`manifest thiếu ${k}`);
  // stored findings vs recomputed geometry (another tool's findings may differ in wording; compare status per cut+rule)
  const key = f => `${f.cutId}|${f.rule}|${f.evidence?.kind ?? ''}`;
  const rec = new Map(geo.findings.map(f => [key(f), f.status]));
  const storedDiff = (stored ?? []).filter(f => f.evidence?.kind === 'geometry' && rec.has(key(f)) && rec.get(key(f)) !== f.status).map(f => `${f.cutId} ${f.rule}: lưu ${f.status}, tính lại ${rec.get(key(f))}`);
  return { problems, contract: { ok: contract.ok, idSet: contract.idSet }, impactFrame: geo.impactFrame, findings: [...geo.findings, ...img.findings], summary: summarize([...geo.findings, ...img.findings]),
    disagreements: disagreements(geo.findings, img.findings), storedDiff, variant: manifest?.variant ?? null };
}

async function grade() {
  const dirs = positional();
  if (!dirs.length) throw new Error('grade needs at least one output folder');
  const ctx = await loadContext({});
  const blind = flag('blind');
  const ids = dirs.map((d, i) => blind ? `V-${randomBytes(2).toString('hex')}` : (readManifestVariant(d) ?? `dir${i}`));
  if (blind) { const order = ids.map((id, i) => [id, dirs[i]]).sort(() => Math.random() - 0.5); writeJson(resolve(opt('key', abs(`${OUT_ROOT}/blind-key.json`))), Object.fromEntries(order)); }
  const results = [];
  for (const [i, d] of dirs.entries()) {
    const g = await gradeDir(resolve(d), ctx);
    if (blind) delete g.variant;
    results.push({ id: ids[i], ...g });
  }
  if (blind) results.sort((a, b) => a.id.localeCompare(b.id));
  const report = { criteria: CRITERIA_VERSION, repoSha: git('rev-parse', 'HEAD'), blind, gradedAt: new Date().toISOString(), results };
  const out = resolve(opt('report', abs(`${OUT_ROOT}/grade-${blind ? 'blind' : 'open'}.json`)));
  writeJson(out, report);
  for (const r of results) {
    const fails = r.findings?.filter(f => f.status === 'fail') ?? [], unk = r.findings?.filter(f => f.status === 'UNKNOWN') ?? [];
    console.log(`${r.id}: contract ${r.contract?.ok ? 'ok' : 'FAIL'} (${r.contract?.idSet ?? '-'}), ${fails.length} fail, ${unk.length} UNKNOWN, ${r.disagreements?.length ?? 0} metric/image disagreements${r.problems.length ? ', problems: ' + r.problems.join('; ') : ''}`);
    for (const f of fails) console.log(`   ✗ ${f.cutId} f${f.frame} ${f.rule} [${f.evidence?.kind}] ${f.observed}`);
    for (const f of unk) console.log(`   ? ${f.cutId} f${f.frame} ${f.rule} ${f.observed}`);
    for (const x of r.disagreements ?? []) console.log(`   ≠ ${x.cutId} ${x.rule}: hình học ${x.geometry.status} / ảnh ${x.image.status} (${x.image.observed})`);
  }
  console.log(`report -> ${relative(ROOT, out)}`);
}
function readManifestVariant(d) { try { return JSON.parse(fs.readFileSync(join(d, 'manifest.json'), 'utf8')).variant; } catch { return null; } }

async function mutants() {
  const set = opt('set', 'dev');
  const ctx = await loadContext({});
  const all = buildCases();
  const cases = all.filter(c => set === 'all' || (set === 'holdout' ? c.holdout : !c.holdout));
  const { table, rows } = scoreCases(cases, t => auditTake(t, ctx).findings);
  const out = resolve(opt('report', abs(`${OUT_ROOT}/mutants-${set}.json`)));
  writeJson(out, { criteria: CRITERIA_VERSION, set, cases: cases.length, table, rows, notes: Object.fromEntries(cases.map(c => [c.id, c.note])) });
  console.log(`set ${set}: ${cases.length} cases`);
  console.log('category      TP  FP  FN  TN  UNK  defects valids');
  for (const [k, t] of Object.entries(table)) console.log(`${k.padEnd(12)} ${String(t.TP).padStart(3)} ${String(t.FP).padStart(3)} ${String(t.FN).padStart(3)} ${String(t.TN).padStart(3)} ${String(t.UNKNOWN).padStart(4)}  ${String(t.defects).padStart(7)} ${String(t.valids).padStart(6)}`);
  for (const r of rows.filter(r => !['TP', 'TN'].includes(r.outcome))) console.log(`   ${r.outcome} ${r.case} (${r.category}, ${r.cutId}): ${r.findings.join(' | ')}`);
  console.log(`report -> ${relative(ROOT, out)}`);
}

async function feedback() {
  const ctx = await loadContext({});
  const auditFn = t => auditTake(t, ctx).findings, base = { auditFn, template: ctx.template, assets: ctx.assets };
  const all = buildCases();
  const rows = evaluateFeedback(all.filter(c => c.label === 'defect'), { ...base, twins: all });
  const takes = {};
  for (const [name, f] of [['C3', INPUTS.baseline], ['E2', INPUTS.e2]]) for (const scope of ['cut', 'beat']) {
    const take = readJson(f), res = runLoop(take, { ...base, scope });
    takes[`${name}-${scope}`] = { failsBefore: res.before.filter(x => x.status === 'fail').map(x => `${x.cutId} ${x.rule}`), failsAfter: res.after.filter(x => x.status === 'fail').map(x => `${x.cutId} ${x.rule}`),
      log: res.log.map(l => ({ round: l.round, result: l.result, cutId: l.item.cutId, rule: l.item.rule, text: l.item.text, reasons: l.reasons })), cutsTouched: res.cutsTouched, recapture: res.recapture,
      directorItems: toFeedback(res.after, res.take).filter(i => !i.allowedOps.length).map(i => i.text) };
    const dir = opt('write-patched');
    if (dir) writeJson(resolve(dir, `${name}-patched-${scope}.json`), res.take);
  }
  const agg = {};
  for (const r of rows) {
    const a = agg[`${r.scope}|${r.holdout ? 'holdout' : 'dev'}`] ??= { cases: 0, fixable: 0, fixedByAudit: 0, withTwin: 0, matchesTwin: 0, rolledBackAttempts: 0, newFails: 0, cutsTouched: 0, recapture: 0 };
    a.cases++; if (r.applied || r.rollbacks.length) a.fixable++; if (r.fixedByAudit) a.fixedByAudit++;
    if (r.twin) { a.withTwin++; if (r.matchesTwin) a.matchesTwin++; }
    a.rolledBackAttempts += r.rollbacks.length; a.newFails += r.newFails.length; a.cutsTouched += r.cutsTouched.length; a.recapture += r.recapture;
  }
  const out = resolve(opt('report', abs(`${OUT_ROOT}/feedback.json`)));
  writeJson(out, { criteria: CRITERIA_VERSION, aggregate: agg, cases: rows, takes });
  console.log('scope|set      cases fixable fixed  twin-ok/with-twin  rollbacks newFails cutsTouched recapture');
  for (const [k, a] of Object.entries(agg)) console.log(`${k.padEnd(13)} ${String(a.cases).padStart(5)} ${String(a.fixable).padStart(7)} ${String(a.fixedByAudit).padStart(5)}  ${String(a.matchesTwin).padStart(7)}/${a.withTwin}          ${String(a.rolledBackAttempts).padStart(5)} ${String(a.newFails).padStart(8)} ${String(a.cutsTouched).padStart(11)} ${String(a.recapture).padStart(9)}`);
  for (const [k, v] of Object.entries(takes)) console.log(`${k}: fail ${v.failsBefore.length} -> ${v.failsAfter.length}, ${v.log.filter(l => l.result === 'rollback').length} rollbacks, ${v.cutsTouched.length} cuts, ${v.recapture.length} images to recapture; left: ${v.failsAfter.join(', ')}`);
  console.log(`report -> ${relative(ROOT, out)}`);
}

const cmds = { build, grade, mutants, feedback };
if (!cmds[cmd]) { console.error('usage: cli.mjs build|grade|mutants|feedback ...'); process.exit(2); }
cmds[cmd]().catch(e => { console.error(e.stack || String(e)); process.exit(1); });
