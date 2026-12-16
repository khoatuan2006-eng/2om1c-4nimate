#!/usr/bin/env node
// Director Intelligence CLI (offline; no model, no Studio, no SQLite, no media).
//
//   node visual-editor/director-intelligence/cli.mjs --bench [--json]
//       run the Semantic Bench; exit 1 if an acceptance target is missed
//   node visual-editor/director-intelligence/cli.mjs --audit <direction.json> --intents <intents.json> \
//        --labeled <evals/labeled/....json> [--observations <obs.json|staging report.json>] [--json]
//       audit one direction against an intent document (casting, quotes and timing taken from the labeled file)
//   node visual-editor/director-intelligence/cli.mjs --context <intents.json> --labeled <...json>
//       print the compact per-beat director context and its size
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runSemanticBench, acceptance, TARGETS } from './semantic-bench.mjs';
import { viewDirection } from './direction-view.mjs';
import { auditDirection } from './semantic-audit.mjs';
import { buildRepairRequest, renderRepairPrompt } from './repair-feedback.mjs';
import { adaptObservations } from './contracts.mjs';
import { buildDirectorContext, renderDirectorContext, sizeOf } from './director-context.mjs';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const readJson = p => JSON.parse(readFileSync(resolve(p), 'utf8'));

function labeledInputs(path) {
  const fz = readJson(path);
  return {
    castingLock: fz.castingLock,
    quotes: Object.fromEntries((fz.plan?.beats ?? []).map(b => [b.id ?? b.ref, b.quote])),
    frames: Object.fromEntries(Object.entries(fz.timingLock?.beats ?? {}).map(([k, v]) => [k, v.frames])),
    sceneId: fz.scene ?? 'S01', episode: fz.episode ?? 'ep01',
  };
}

function printBench(r) {
  const m = r.metrics, ok = acceptance(m);
  const line = (name, v, pass) => console.log(`${pass === undefined ? ' ' : pass ? '✓' : '✗'} ${name.padEnd(42)} ${v}`);
  console.log('Semantic Bench (offline) — mỗi số là tử/mẫu, không gộp điểm\n');
  line('Phát hiện lỗi ngữ nghĩa (mọi lỗi cài vào)', m.semanticErrorDetection.text);
  line('  …và đúng mã S0x', m.rightCode.text);
  line('Phát hiện hành động bị xoá (mutant missing)', `${m.missingActionDetection.text}  mục tiêu ≥ ${TARGETS.missingActionDetection * 100}%`, ok.missingActionDetection);
  line('Tỉ lệ bỏ sót (FN)', m.falseNegativeRate.text);
  line('Tỉ lệ báo nhầm (FP, intent sạch)', `${m.falsePositiveRate.text}  mục tiêu ≤ ${TARGETS.falsePositiveRate * 100}%`, ok.falsePositiveRate);
  line('Báo nhầm cấp cảnh (S08 ở bản không lỗi)', String(m.sceneFalseAlarms));
  line('Bản gold sạch hoàn toàn', m.goldClean.text);
  line('Thiếu tài nguyên giao đúng resource/engine', m.resourceAttribution.text);
  line('Repair feedback đúng phạm vi + đúng lỗi', m.repairFeedbackAccuracy.text);
  line('Vòng sửa mô phỏng: lỗi được sửa', `${m.repairRoundFixes.text}, hồi quy ${m.repairRoundRegressions}`);
  line('Gợi ý thứ không có (pose/asset/field)', String(m.unsupportedCapabilityCount), ok.unsupportedSuggestions);
  line('Hình chưa đo mà được PASS', String(m.visualPassWithoutObservation), ok.visualPassWithoutObservation);
  line('Visual Verification Coverage (không có dữ liệu)', m.visualVerificationCoverage.withoutObservations.text);
  line('Visual Verification Coverage (dữ liệu giả lập)', m.visualVerificationCoverage.withSyntheticObservations.text);
  line('Bắt được hình trái với JSON (S10, engine)', String(m.visualContradictionCaught));
  line('Plan đã duyệt EP08-S01: khớp cách đọc tay', m.frozenPlanAgreement.text);
  line('Context đạo diễn EP08-S01', `${m.contextSize.chars} ký tự / ${m.contextSize.bytes} byte`);
  console.log(`\nRepair guard: hồi quy bị bắt=${r.guard.regressionCaught}, ngoài phạm vi bị từ chối=${r.guard.outOfScopeRejected}, không tiến triển thì dừng=${r.guard.noProgressStops}, quá 2 vòng thì dừng=${r.guard.maxRoundsStops}`);
  const fs = r.frozen.summary;
  console.log(`EP08-S01 plan đã duyệt: hành động bắt buộc thể hiện ${fs.requiredCovered}/${fs.requiredActual}, bị chặn vì tài nguyên ${fs.requiredBlocked}/${fs.requiredActual}`);
  const bad = r.intentChecks.filter(c => !c.ok);
  if (bad.length) console.log('Intent fixture lỗi:', JSON.stringify(bad));
  if (m.misses.length) { console.log('\nBỏ sót / sai mã:'); for (const x of m.misses) console.log(`  ${x.row} ${x.intentId}: cần ${x.want.join('|')}, được ${x.got.join('|') || 'không báo'}`); }
  if (m.falseAlarmList.length) { console.log('\nBáo nhầm:'); for (const x of m.falseAlarmList) console.log(`  ${x.row} ${x.intentId}: ${x.got.join('; ')}`); }
  console.log('\nTừng biến thể:');
  for (const row of r.rows) console.log(`  ${(row.case + '/' + row.variant).padEnd(44)} ${row.kind.padEnd(12)} bắt ${row.hits.filter(h => h.detected).length + row.sceneHits.filter(h => h.detected).length}/${row.hits.length + row.sceneHits.length}  nhầm ${row.falseAlarms.length}  repair ${row.repairOk ? 'đúng' : 'SAI'}  bắt buộc thể hiện ${row.coverage.requiredCovered}/${row.coverage.requiredActual}`);
  return Object.values(ok).every(Boolean) && !bad.length;
}

if (flag('--bench')) {
  const r = runSemanticBench();
  if (flag('--json')) { console.log(JSON.stringify({ metrics: r.metrics, acceptance: acceptance(r.metrics), guard: r.guard, repairs: r.repairs, rows: r.rows.map(({ unsupported, ...x }) => ({ ...x, unsupported: unsupported.length })) }, null, 2)); process.exit(Object.values(acceptance(r.metrics)).every(Boolean) ? 0 : 1); }
  process.exit(printBench(r) ? 0 : 1);
} else if (value('--audit')) {
  const inputs = labeledInputs(value('--labeled'));
  const intents = readJson(value('--intents'));
  const direction = readJson(value('--audit'));
  const obsIn = value('--observations') ? readJson(value('--observations')) : null;
  const adapted = adaptObservations(obsIn, { sceneId: inputs.sceneId, cast: Object.keys(inputs.castingLock.cast ?? {}) });
  if (adapted.errors.length) console.error('Dữ liệu hình không dùng được:', adapted.errors.join('; '));
  const view = viewDirection(direction, inputs);
  const audit = auditDirection(intents, view, { castingLock: inputs.castingLock, observations: adapted.doc });
  const request = buildRepairRequest(audit);
  if (flag('--json')) console.log(JSON.stringify({ summary: audit.coverage.summary, issues: audit.issues, repair: request }, null, 2));
  else {
    console.log(JSON.stringify(audit.coverage.summary));
    for (const i of audit.issues) console.log(`${i.code} ${i.severity.padEnd(7)} ${i.owner.padEnd(8)} ${i.beatId ?? '-'} ${i.intentId ?? ''}: ${i.observed ?? ''}${i.suggestion ? `\n    → ${i.suggestion.text}` : ''}`);
    const prompt = renderRepairPrompt(request);
    console.log(prompt ? `\n${prompt}` : `\n(không cần vòng sửa: ${request.stop})`);
  }
} else if (value('--context')) {
  const inputs = labeledInputs(value('--labeled'));
  const text = renderDirectorContext(buildDirectorContext(readJson(value('--context')), inputs.castingLock));
  console.log(text); console.log(JSON.stringify(sizeOf(text)));
} else {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 12).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
}
