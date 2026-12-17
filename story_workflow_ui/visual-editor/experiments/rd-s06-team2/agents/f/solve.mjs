// Agent F solver: casting ledger (story <-> asset identity reconciliation) + FX binding to the ledger's emitters.
// Offline, deterministic, no capture needed. Run through leader/run.mjs --agent f.
import { buildLedger, loadTranslations, loadFacing, loadCastingData } from './ledger.mjs';
import { recastTake } from './recast.mjs';
import { bindCut, gateAftermath, carryIntoCollision } from './fxbind.mjs';
import { makeProbe } from './probe.mjs';

export const AGENT = Object.freeze({
  id: 'f',
  name: 'Sổ phân vai: đối chiếu lời dẫn với danh tính asset (recast) + gắn FX vào người phát',
  mechanism: 'casting-ledger',
});

/** Declared manual inputs (no timeline edit by hand). */
export const MANUAL = Object.freeze([
  'lexicon.mjs: bảng từ khóa tiếng Việt cho động từ phun, nguyên tố, giới từ đích, va chạm, số đếm, đồng tham chiếu "… của X" (~20 phút, viết một lần, không chứa tên nhân vật/id cut/tọa độ)',
  'dữ liệu nhân vật dùng lại từ repo (không viết mới): castingLock trong visual-editor/evals/labeled/*.json (tên lời dẫn ↔ tiền tố tên asset), asset-name-translations.txt (nghĩa token tư thế/mặt), semantic-registry.json (hướng mặt gốc)',
]);

export async function solve(input, opts = {}) {
  const { take, story, assets, allowedIds, template, mediaDir } = input;
  const log = [], unsolved = [];
  const cast = loadCastingData(), tr = loadTranslations(), facingMeta = loadFacing();
  const L = buildLedger({ story, assets, allowedIds, take, cast });
  log.push(`sổ: thực thể ${L.entities.map(e => e.entity).join(', ')}; phát ${JSON.stringify(L.emitter)}; đích ${JSON.stringify(L.target)}; phía ${JSON.stringify(L.side)}; va chạm frame ${L.collisionFrame}; bí danh ${JSON.stringify(L.parse.aliases)}`);
  const probe = await makeProbe({ template, assets, mediaDir, allowedIds });
  const streamsOf = cut => cut.layers.map(l => probe.classify(l[0])).filter(c => c.role === 'projectile' && c.shape === 'stream');

  // 1) core: casting reconciliation (off in the ablation)
  let cur = structuredClone(take), edits = [];
  if (!opts.ablate) {
    const r = recastTake(cur, { L, assets, allowedIds, tr, facingMeta, streamsOf, story });
    cur = r.take; edits = r.edits;
    for (const e of edits) log.push(`recast ${e.cutId} L${e.index}: ${e.from}→${e.to} [${e.rule}] ${e.why}`);
  } else log.push('ablation: bỏ bước recast, giữ nguyên người trên hình');

  // 2) FX binding per cut (same in both modes)
  const bound = [];
  for (const c0 of cur.cuts) {
    const k = carryIntoCollision(bound[bound.length - 1], c0, { probe, L, collisionFrame: L.collisionFrame });
    log.push(...k.notes);
    const r = bindCut(k.cut, { probe, L, collisionFrame: L.collisionFrame, assets }); log.push(...r.notes); bound.push(r.cut);
  }
  cur.cuts = bound;

  // 3) aftermath after the collision clause (same in both modes)
  const g = gateAftermath(cur, L.collisionFrame);
  cur = g.take; log.push(...g.notes);

  // cuts whose stream has no emitter on screen stay unsolved for the record
  for (const n of log) { const m = /^(\S+) L\d+: không có người phát/.exec(n); if (m && !unsolved.includes(m[1])) unsolved.push(m[1]); }
  return { timeline: cur, log, manual: [...MANUAL], unsolved, extra: { recast: edits, side: L.side, emitter: L.emitter, target: L.target, collisionFrame: L.collisionFrame, ablate: Boolean(opts.ablate) } };
}
