// Agent E — solve(): one action plan (plan.mjs) executed through the Studio's own operations (path B) with the
// read -> minimal edit -> check -> rollback loop on compileFrameIR; path A (the director DSL) is run on the same plan for
// comparison only (dsl-path.mjs) and never writes the output timeline.
import { loadMasks, projectileAxis } from '../../../s06-evaluation/geometry.mjs';
import { buildPlan } from './plan.mjs';
import * as LEX from './lexicon.mjs';
import * as X from './execute.mjs';
import { identityPass, emissionPass, travelPass, fxTimingPass } from './passes.mjs';
import { runDslPath } from './dsl-path.mjs';

export const AGENT = Object.freeze({
  id: 'e', name: 'Agent E: một kế hoạch hành động, thực thi qua thao tác Studio + vòng đọc/kiểm/rollback trên IR (so với DSL)',
  mechanism: 'plan(story,assets) → Studio authoring operations on buildScene(take) → inverse mapping to take3; read/check/rollback on compileFrameIR; ablation = DSL declared anchors, no read/check/rollback',
});

export async function solve(input, opts = {}) {
  const declared = Boolean(opts.ablate);
  const ctxBase = { template: input.template, assets: input.assets };
  const plan = buildPlan(input);
  const masks = await loadMasks(input.assets, input.mediaDir);
  const axes = new Map(), flows = new Map(), declaredFlows = new Map();
  for (const id of input.allowedIds) {
    const a = input.assets[id]; if (a?.type !== 'props') continue;
    const ax = projectileAxis(a, masks.get(id)); if (ax) axes.set(id, ax);
    const f = X.nativeFlow(a, masks.get(id)); flows.set(id, f); declaredFlows.set(id, X.declaredFlow(a, f));
  }
  const ctx = { ...ctxBase, plan, masks, axes, flows, declaredFlows, lexicon: LEX, log: [], unsolved: new Set(), changed: new Set(), rollbacks: [], commandLog: [], debug: Boolean(opts.debug) };
  ctx.log.push(`kế hoạch: ${plan.cuts.length} cut, chủ phân thân ${plan.cloneOwner ?? '-'}, mốc va chạm ${plan.contactFrom}; ${declared ? 'ABLATION: neo khai báo của DSL, không đọc/kiểm/rollback' : 'vòng đọc/kiểm/rollback bật'}`);
  for (const c of plan.cuts) ctx.log.push(`plan ${c.cutId}: ${c.dominant}; cần ${JSON.stringify(c.required)}; phát ${JSON.stringify(c.emit.map(e => [e.who, e.count, e.element, e.point]))}; đích ${c.target ? (c.target.kind === 'projectile' ? c.target.element : c.target.who) : '-'} | ${c.provenance.join(' ; ')}`);
  let take = structuredClone(input.take);
  take = identityPass(ctx, take);
  const afterIdentity = structuredClone(take);
  take = emissionPass(ctx, take, { declared });
  take = travelPass(ctx, take, { declared });
  take = fxTimingPass(ctx, take);
  let dsl = null;
  try { dsl = runDslPath({ ...input, take: afterIdentity }, plan); } catch (err) { dsl = { error: String(err?.message ?? err) }; }
  const manual = [
    { kind: 'lexicon', file: 'agents/e/lexicon.mjs', what: 'từ vựng lời dẫn tiếng Việt → pha/phần tử/điểm phát, 1 bí danh tên nhân vật (xem lexicon.mjs NAME_ALIASES)', effortMin: 20, perCut: false },
  ];
  return {
    timeline: take, log: ctx.log, manual, unsolved: [...ctx.unsolved],
    extra: { plan: plan.cuts, changed: [...ctx.changed], rollbacks: ctx.rollbacks, studioCommands: ctx.commandLog, dsl, ablate: declared },
  };
}
