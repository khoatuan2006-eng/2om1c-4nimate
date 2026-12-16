import { actCut } from './acting.mjs';
import { angleFraming, cutCamera, viewTransform } from './camera.mjs';
import { cutLabelOf, fail } from './context.mjs';
import { cutSpeech, emitCutDialogue } from './dialogue.mjs';
import { ambientGradeError } from '../fx-presets.mjs';
import { emitCutFx, emitEffectLayers } from './fx.mjs';
import { emitCutPolish } from './polish.mjs';
import { stageProps, clipBehindProps } from './props.mjs';
import { snapshotStageCut } from './stage-ir.mjs';
import { applyLeaves, castCut, blockCut, rememberCast, warnStageCollisions } from './staging.mjs';

export function validatePassOrder(passes, inputs = ['cut', 'ci', 'from', 'to', 'seg']) {
  const available = new Set(inputs), names = new Set();
  for (const pass of passes) {
    if (names.has(pass.name)) throw Error(`Duplicate compiler pass: ${pass.name}`);
    names.add(pass.name);
    for (const field of pass.reads) {
      if (!available.has(field)) throw Error(`Compiler pass ${pass.name} reads ${field} before it is written`);
    }
    for (const field of pass.writes) available.add(field);
  }
}

function prepareCut(ctx, b, c) {
  const { cut, ci, seg } = c, { beat } = b;
  const S = ctx.stageFor(seg.name), cutLabel = cutLabelOf(beat, ci);
  if (cut.frames > 90) {
    ctx.planWarnings.push(`${cutLabel}: kéo dài ${cut.frames}f (> 90f / 3s) trong một bố cục; nên chia beat.cuts[] hoặc thêm chuyển động để tránh đứng hình lâu`);
  }
  const locked = ctx.plan.lockedStage === true && !cut.solo;
  Object.assign(c, {
    S, cutLabel, locked, leaveSet: applyLeaves(ctx.stage, cut),
    cutAngle: cut.angle ?? 'standard', stableStage: locked && ctx.plan.stageContinuity === true,
    ...cutSpeech(cut, b.beatSpeechSpec),
    rackWho: new Set([...(cut.focusRack?.from ?? []), ...(cut.focusRack?.to ?? [])]),
    stageGrade: (S.ambientGrade && !ambientGradeError(S.ambientGrade)) ? S.ambientGrade : undefined,
  });
}

const cutPass = (name, reads, writes, run) => Object.freeze({
  name, level: 'cut', reads: Object.freeze(reads), writes: Object.freeze(writes), run,
});

// Dependencies describe fields produced within the cut. Scene and beat inputs are supplied to every pass.
export const CUT_PASSES = Object.freeze([
  cutPass('prepare', ['cut', 'ci', 'seg'], ['S', 'cutLabel', 'locked', 'leaveSet', 'cutAngle', 'stableStage', 'speechSpec', 'effectiveSpeech', 'speechWho', 'speechExcited', 'rackWho', 'stageGrade'], prepareCut),
  cutPass('staging', ['cut', 'S', 'leaveSet', 'speechWho', 'cutAngle', 'locked', 'stableStage', 'cutLabel'],
    ['actorEntries', 'effectiveActors', 'explicitWho', 'beatPositions', 'flipPositions', 'height', 'lockedH', 'focusSet', 'primaryWho', 'otsShoulderWho'], (ctx, b, c) => {
    Object.assign(c, castCut(ctx, b, c));
    Object.assign(c, blockCut(ctx, c));
  }),
  cutPass('camera', ['cut', 'from', 'to', 'seg', 'S', 'cutLabel', 'locked', 'stableStage', 'cutAngle', 'lockedH', 'actorEntries', 'beatPositions', 'flipPositions', 'primaryWho', 'otsShoulderWho', 'focusSet', 'effectiveSpeech', 'speechWho'],
    ['camSpan', 'camOffset', 'otsShoulderSide', 'primaryFacesRight', 'primaryOnRight', 'view', 'px', 'py', 'ps'], (ctx, b, c) => {
    Object.assign(c, angleFraming(c, ctx.stage));
    c.camSpan = cutCamera(ctx, b, c);
    Object.assign(c, viewTransform(c.camSpan, c.locked));
  }),
  cutPass('acting', ['cut', 'ci', 'from', 'to', 'seg', 'S', 'locked', 'stableStage', 'cutAngle', 'cutLabel', 'primaryWho', 'otsShoulderWho', 'beatPositions', 'flipPositions', 'height', 'primaryFacesRight', 'primaryOnRight', 'actorEntries', 'effectiveActors', 'explicitWho', 'focusSet', 'effectiveSpeech', 'speechWho', 'speechExcited', 'rackWho', 'stageGrade', 'px', 'py', 'ps'],
    ['cutActorLayers', 'actorPolish', 'gradeByWho', 'dimLayerIds', 'silhouetteLayerIds'], (ctx, b, c) => {
    Object.assign(c, { cutActorLayers: [], actorPolish: [], gradeByWho: new Map(), dimLayerIds: [], silhouetteLayerIds: new Set() });
    actCut(ctx, b, c);
    rememberCast(ctx, c);
  }),
  cutPass('props', ['cut', 'ci', 'from', 'to', 'seg', 'S', 'locked', 'stableStage', 'cutAngle', 'cutLabel', 'focusSet', 'stageGrade', 'cutActorLayers', 'gradeByWho', 'dimLayerIds'],
    ['clippedLayers', 'cutAttachments', 'cutPropPlacements', 'propPolish', 'dimLayerIds'], (ctx, b, c) => {
    Object.assign(c, { cutPropPlacements: [], propPolish: [] });
    const start = ctx.attachments.length;
    stageProps(ctx, b, c);
    c.cutAttachments = ctx.attachments.slice(start);
    c.clippedLayers = clipBehindProps(ctx, b, c);
  }),
  cutPass('polish', ['clippedLayers', 'actorPolish', 'propPolish'], [], (ctx, b, c) => emitCutPolish(ctx, c, c.clippedLayers)),
  cutPass('stage-ir', ['cut', 'ci', 'from', 'to', 'seg', 'S', 'cutAngle', 'stableStage', 'cutActorLayers', 'cutPropPlacements', 'camSpan', 'cutAttachments'], ['stageIR'], (ctx, b, c) => {
    if (!ctx.stageCuts && !c.stableStage) return;
    c.stageIR = snapshotStageCut(c, b.beat.id, ctx.selections, c.cutAttachments);
    if (ctx.stageCuts) ctx.stageCuts.push(c.stageIR);
  }),
  cutPass('collision', ['stageIR', 'cutActorLayers', 'stableStage', 'cutLabel'], [], (ctx, b, c) => {
    if (c.stableStage) warnStageCollisions(ctx, c);
  }),
  cutPass('fx', ['cut', 'ci', 'from', 'to', 'seg', 'S', 'locked', 'cutAngle', 'cutLabel', 'primaryWho', 'speechWho', 'cutActorLayers', 'px', 'py', 'ps', 'view', 'gradeByWho', 'dimLayerIds', 'silhouetteLayerIds', 'rackWho'], [], emitCutFx),
  cutPass('dialogue', ['cut', 'ci', 'from', 'to', 'locked', 'cutActorLayers', 'cutPropPlacements', 'focusSet', 'speechSpec', 'otsShoulderSide', 'px', 'py', 'ps'], [], emitCutDialogue),
  cutPass('catalog-fx', ['cut', 'ci', 'from', 'to', 'locked', 'px', 'py', 'ps', 'cutActorLayers', 'cutLabel'], [], emitEffectLayers),
]);
validatePassOrder(CUT_PASSES);

const cutRef = fc => `${fc.beat.id}.${fc.ci + 1}`;

export function inspectCutIndex(beats, onlyCut) {
  if (onlyCut === undefined) return null;
  const [id, number] = typeof onlyCut === 'string' ? onlyCut.split('.') : [];
  const bi = beats.findIndex(beat => beat.id === id);
  const ci = Number(number) - 1;
  if (bi < 0 || !Number.isInteger(ci) || ci < 0 || ci >= (beats[bi].cuts?.length ?? 1) || onlyCut !== `${id}.${ci + 1}`) {
    fail(`không tìm thấy cut "${onlyCut}", dùng <beat.id>.<số cut từ 1>`);
  }
  return { bi, ci };
}

export function createCutInspection(options, cuts) {
  const { dumpAfter, onlyCut, timePasses } = options;
  if ((dumpAfter !== undefined && !CUT_PASSES.some(pass => pass.name === dumpAfter)) ||
      (timePasses !== undefined && typeof timePasses !== 'boolean')) fail('tùy chọn kiểm tra pass không hợp lệ');
  const selected = onlyCut === undefined ? null : cuts.find(fc => cutRef(fc) === onlyCut);
  if (onlyCut !== undefined && !selected) fail(`không tìm thấy cut "${onlyCut}", dùng <beat.id>.<số cut từ 1>`);
  if (!dumpAfter && !selected && !timePasses) fail('cần dumpAfter, onlyCut hoặc timePasses');
  return { selected, lastCut: selected ?? cuts.at(-1), dumpAfter: dumpAfter ?? (selected && !timePasses ? 'stage-ir' : null), timePasses, cuts: [] };
}

/** Run the registered passes, or replay the whole cut when its inputs match a cached result. */
export function compileCut(ctx, b, fc, seg, inspect, cutRun) {
  const traced = inspect && (!inspect.selected || inspect.selected === fc);
  if (cutRun && !traced) cutRun.run(b, fc, seg, () => runCutPasses(ctx, b, fc, seg));
  else runCutPasses(ctx, b, fc, seg, traced ? inspect : null);
}

function runCutPasses(ctx, b, fc, seg, inspect) {
  const { cut, ci, from, to } = fc, c = { cut, ci, from, to, seg };
  const trace = inspect ? { cut: cutRef(fc), from, to } : null;
  if (trace && inspect.timePasses) trace.passes = {};
  for (const pass of CUT_PASSES) {
    const start = trace?.passes ? performance.now() : null;
    pass.run(ctx, b, c);
    if (start !== null) trace.passes[pass.name] = performance.now() - start;
    if (trace && inspect.dumpAfter === pass.name) {
      const { seg, px, py, ps, ...state } = c;
      trace.after = pass.name;
      trace.context = JSON.parse(JSON.stringify(state, (_, value) =>
        value instanceof Map ? Object.fromEntries(value) : value instanceof Set ? [...value] : value));
    }
  }
  if (trace) inspect.cuts.push(trace);
}
