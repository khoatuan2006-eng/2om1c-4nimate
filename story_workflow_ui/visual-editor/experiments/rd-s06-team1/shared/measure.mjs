#!/usr/bin/env node
// Shared measurement CLI (leader-owned): validate + grade (cc10aaf composed path) + compare with V3 [+ stills].
//   node visual-editor/experiments/rd-s06-team1/shared/measure.mjs --dir scratch/rd-s06-team1/results/<agent>/<SRC> --source <SRC> [--frames --workDir <dir>]
// Reads <dir>/timeline.json; writes <dir>/findings.json and <dir>/validation.json (and <dir>/frames/<frame>.jpg with --frames).
import fs from 'node:fs';
import path from 'node:path';
import { abs, readJson, writeJson, grade, summarize, compare, severityKey, validate, changeSize, contentHash, SOURCES, INPUTS, OUT, EVAL_COMMIT, frameList } from './common.mjs';

const args = process.argv.slice(2), opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
export async function measure(dir, source, { frames = false, workDir = null } = {}) {
  const take = readJson(path.join(dir, 'timeline.json')), v3 = readJson(SOURCES[source].v3), template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
  const val = validate(take, source, { template, assets, v3 });
  writeJson(path.join(dir, 'validation.json'), val);
  if (!val.ok) { console.log(`${dir}: KHÔNG HỢP LỆ: ${val.errors.join('; ')}`); return { ok: false, val }; }
  const t0 = performance.now();
  const f = await grade(take), fv3 = await grade(v3);
  const s = summarize(f), c = compare(fv3, f), key = (await severityKey(f)).bad, keyV3 = (await severityKey(fv3)).bad;
  const out = { evaluatorCommit: EVAL_COMMIT, source, timelineSha256: (await contentHash(take)), summary: { FAIL: s.FAIL, UNKNOWN: s.UNKNOWN, key, byCut: s.byCut, byRule: s.byRule, boundary: s.boundary },
    v3: { FAIL: summarize(fv3).FAIL, UNKNOWN: summarize(fv3).UNKNOWN, key: keyV3 }, vsV3: c, changeSizeVsV3: await changeSize(v3, take), warnings: val.warnings, gradeMs: Math.round(performance.now() - t0), composed: f };
  writeJson(path.join(dir, 'findings.json'), out);
  console.log(`${dir}: ${s.FAIL} FAIL / ${s.UNKNOWN} UNKNOWN (V3 ${out.v3.FAIL}/${out.v3.UNKNOWN}); sửa ${c.fixed.length}, mới ${c.new.length}, còn ${c.remaining.length}; cảnh báo ${val.warnings.length}`);
  if (frames) {
    const { captureFrames, closeCapture } = await import('./capture.mjs');
    const r = await captureFrames(take, frameList(template), { outDir: path.join(dir, 'frames'), workDir: workDir ?? path.join(dir, '..', '..', '..', 'cache', 'measure', path.basename(path.dirname(dir)), 'render'), cacheDir: `${OUT}/cache/frames` });
    await closeCapture();
    out.frames = { captured: r.captured, reused: r.reused, ms: r.ms };
    writeJson(path.join(dir, 'findings.json'), out);
    console.log(`  ảnh: ${r.captured} chụp mới, ${r.reused} dùng lại, ${r.ms} ms`);
  }
  return { ok: true, out };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  if (!opt('dir') || !opt('source')) { console.log('cần --dir và --source'); process.exitCode = 1; }
  else await measure(opt('dir'), opt('source'), { frames: !!opt('frames'), workDir: typeof opt('workDir') === 'string' ? opt('workDir') : null });
}
