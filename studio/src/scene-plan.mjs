// Scene plan: one declarative file per scene (who stands where, which pose/face, which effect) that compiles
// into the existing authoring operations. The agent names things the way contact sheets show them
// (Chinese pose/face names or cell numbers); the compiler computes placement, keyframes and beats.
//
//   {version:1,id:'ep02-s03',title,
//    location:{asset:'Phòng vệ sinh'},                         // catalog name or id
//    cast:{hero:{asset:'Nhật Thành · nguồn cơ thể/face S05',faceStyle:'detailed'}},
//    transitions:{in:{type:'fade-black',frames:10},out:{type:'wipe-left',frames:14}},
//    beats:[{id:'b1',quote:'…',frames:84,shot:'medium',
//            actors:[{who:'hero',pose:'逃跑',face:'惊吓',at:'left',enter:'pop-in'}],
//            fx:[{effect:'Hiệu ứng va chạm',at:50,frames:10}],shake:true}]}
import { createHash } from 'node:crypto';
import { applyAuthoringOperations } from './authoring/authoring-operations.mjs';
import { validateDocument } from './model.mjs';
import { matchCatalogItem, characterMetaFor, loadSemanticRegistry, loadTranslations, poseBlacklistFor } from '../../assets/src/semantic-catalog.mjs';
import { resolvePlanTiming } from './audio/timing-resolver.mjs';
import { PLAN_VERSION, CAMERA_PRESETS, MOTION_PRESETS, PROP_MOTION_PRESETS, BACKDROP_NAMES, ACTION_MARK_NAMES, MANGA_PANEL_SIDES, MANGA_PANEL_ENTERS, POP_TEXT_COLORS, LOTTIE_FX_NAMES, FRONT_PROP_Z, DEFAULT_STAGE } from './scene-compiler/constants.mjs';
import { propsOverFeet, propOverFeetMessage } from './scene-compiler/placement.mjs';
import { parseCamera, lockedFraming, cameraGrammarOn } from './scene-compiler/camera.mjs';
import { cameraFaceEdgeActors, cameraFaceEdgeDiagnostics, cameraFaceSamples, faceEdgeFramingOn, faceEdgeWarnings, invalidFaceEdgePans, proposeFaceEdgePans } from './scene-compiler/camera-framing.mjs';
import { faceEdgeOverrideWarnings, solveFaceEdgeTracks } from './scene-compiler/camera-face-solver.mjs';
import { expandBeatCuts } from './scene-compiler/beats.mjs';
import { prepareScenePlan, validatePlan, validatePlanAll } from './scene-compiler/validate.mjs';
import { buildAudioTracks } from './scene-compiler/audio.mjs';
import { backgroundSegments, createStageResolver, createStageState, emitBackgrounds, enterSegment, flattenCuts } from './scene-compiler/context.mjs';
import { beatSpeech, beatWindow, emitBeatDialogue, subtitleCues } from './scene-compiler/dialogue.mjs';
import { resolveEmoteSides } from './scene-compiler/fx.mjs';
import { applyLayerPasses } from './scene-compiler/layering.mjs';
import { applyLayoutToCompiled } from './layout/index.mjs';
import { finishStageIR } from './scene-compiler/stage-ir.mjs';
import { createCutRun } from './scene-compiler/incremental.mjs';
import { compileCut, createCutInspection, inspectCutIndex } from './scene-compiler/passes.mjs';
import { migrateScenePlan } from './scene-compiler/migrations.mjs';
import { DOCUMENT_VERSION } from './composition/ir-versions.mjs';
import { loadPoseAnchors } from '../../assets/src/pose-anchors.mjs';

export {
  PLAN_VERSION, CAMERA_PRESETS, MOTION_PRESETS, PROP_MOTION_PRESETS, BACKDROP_NAMES, ACTION_MARK_NAMES,
  MANGA_PANEL_SIDES, MANGA_PANEL_ENTERS, POP_TEXT_COLORS, LOTTIE_FX_NAMES, FRONT_PROP_Z, DEFAULT_STAGE,
  propsOverFeet, propOverFeetMessage, lockedFraming, expandBeatCuts, validatePlan, validatePlanAll, buildAudioTracks,
};

const fail = message => { throw Error('Kế hoạch cảnh: ' + message); };
export const planDigest = plan => createHash('sha256').update(JSON.stringify(plan)).digest('hex');

const norm = text => String(text ?? '').normalize('NFC').trim().toLowerCase();
function findAsset(catalog, ref, types, label) {
  const matches = catalog.filter(a => types.includes(a.type) && (a.id === ref || norm(a.name) === norm(ref)));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) fail(label + ' "' + ref + '" khớp ' + matches.length + ' asset; dùng id: ' + matches.map(a => a.id).join(', '));
  const near = catalog.filter(a => types.includes(a.type) && norm(a.name).includes(norm(ref))).slice(0, 6).map(a => a.name);
  fail(label + ' "' + ref + '" không có trong catalog' + (near.length ? '. Gần giống: ' + near.join(' | ') : ''));
}
function pick(list, ref, label, assetName, translations) {
  const { item, ambiguous } = matchCatalogItem(list, ref, { translations });
  if (item) return item;
  if (ambiguous.length) fail(label + ' "' + ref + '" khớp nhiều mục trong ' + assetName + ': ' + ambiguous.slice(0, 12).map(i => i.name).join(' | ') + ' (chọn tên cụ thể hoặc số ô)');
  fail(label + ' "' + ref + '" không có trong ' + assetName + '. Có: ' + list.slice(0, 40).map((i, n) => (n + 1) + ':' + i.name).join(' ') + (list.length > 40 ? ' …' : ''));
}

/** Some PSDs ship two face sets with the same names, one drawn for another head. `faceCenterY` (registry) keeps the set that lands on this head. */
export function facesOnHead(faces, centerY) {
  if (!Number.isFinite(centerY)) return faces;
  const off = f => Array.isArray(f.bbox) ? Math.abs((f.bbox[1] + f.bbox[3]) / 2 - centerY) : 0;
  return faces.filter(f => off(f) <= 70 && !faces.some(g => g !== f && g.name === f.name && off(g) < off(f)));
}

/** Phase 1: resolve every name to catalog ids. Returns the prepare requests plus per-actor choices. */
export function resolvePlan(plan, catalog, options) {
  return resolvePreparedPlan(prepareScenePlan(plan).plan, catalog, options);
}

function resolvePreparedPlan(plan, catalog, { translations = loadTranslations(), registry = loadSemanticRegistry(), throughCut } = {}) {
  const requests = {}, uses = [];
  const resolveBg = (loc, label) => {
    const asset = findAsset(catalog, loc.asset, ['backgrounds'], label), group = Object.keys(asset.groups).find(k => asset.groups[k].length);
    const bgItem = loc.item !== undefined ? pick(asset.groups[group], loc.item, 'item nền', asset.name, translations) : asset.groups[group][0];
    return { asset, item: bgItem };
  };
  const rootBg = resolveBg(plan.location, 'location');
  requests.bg = { catalogId: rootBg.asset.id, itemIds: [rootBg.item.id] };
  const bgMap = new Map([[`${rootBg.asset.id}:${rootBg.item.id}`, { key: 'bg', name: rootBg.asset.name }]]);
  const cutLocations = [];
  const cutsByBeat = plan.beats.map((beat, index) => {
    const cuts = expandBeatCuts(beat);
    return index === throughCut?.bi ? cuts.slice(0, throughCut.ci + 1) : cuts;
  });
  const usedActors = throughCut ? new Set(cutsByBeat.flat().flatMap(cut => [
    ...(cut.actors ?? []).map(actor => actor.who), ...(cut.mangaPanels ?? []).map(panel => panel.who),
    cut.eyeCut?.who, cut.reactionCorner?.who,
  ])) : null;
  const cast = {};
  for (const [alias, c] of Object.entries(plan.cast)) {
    if (usedActors && !usedActors.has(alias)) continue;
    const asset = findAsset(catalog, c.asset, ['characters'], 'cast.' + alias), styles = [...new Set((asset.groups.faces ?? []).map(f => f.style).filter(Boolean))];
    if (styles.length > 1 && !c.faceStyle) fail('cast.' + alias + ' (' + asset.name + ') có 2 kiểu mặt (' + styles.join('/') + '): chọn faceStyle và giữ cả tập');
    const poseCenters = (asset.groups.poses ?? [])
      .filter(p => Array.isArray(p.bbox) && p.bbox.length === 4 && p.bbox[2] > p.bbox[0] && p.bbox[3] > p.bbox[1])
      .map(p => (p.bbox[0] + p.bbox[2]) / 2)
      .sort((a, b) => a - b);
    const torsoCenterX = poseCenters.length ? poseCenters[Math.floor(poseCenters.length / 2)] : null;
    cast[alias] = { asset, style: c.faceStyle ?? styles[0], torsoCenterX };
    if (c.faceStyle && styles.length && !styles.includes(c.faceStyle)) fail('cast.' + alias + ': ' + asset.name + ' không có kiểu mặt ' + c.faceStyle + ' (có ' + styles.join('/') + ')');
  }
  const pairs = new Map(), effects = {}, props = new Map(), propUses = [];
  plan.beats.forEach((beat, bi) => {
    cutsByBeat[bi].forEach((cut, ci) => {
      if (cut.location) {
        const bbg = resolveBg(cut.location, `beat ${beat.id}.location`);
        const sig = `${bbg.asset.id}:${bbg.item.id}`;
        if (!bgMap.has(sig)) { const key = 'bg' + bgMap.size; bgMap.set(sig, { key, name: bbg.asset.name }); requests[key] = { catalogId: bbg.asset.id, itemIds: [bbg.item.id] }; }
        cutLocations.push({ beat: bi, cut: ci, ...bgMap.get(sig) });
      } else {
        cutLocations.push({ beat: bi, cut: ci, key: 'bg', name: rootBg.asset.name });
      }
      const lookFor = (who, poseRef, faceRef, extra = {}) => {
        const { asset, style, torsoCenterX } = cast[who], pose = pick(asset.groups.poses ?? [], poseRef, 'pose ' + poseRef, asset.name, translations);
        if (poseBlacklistFor(asset.name, registry).includes(pose.name)) fail(`beat ${beat.id}${beat.cuts ? `.cuts[${ci}]` : ''}: pose "${pose.name}" của ${who} (${asset.name}) nằm trong poseBlacklist (ảnh lỗi đã biết); chọn pose khác`);
        let face = null; if (faceRef !== undefined) {
          const all = asset.groups.faces ?? [], numeric = /^\d+$/.test(String(faceRef));
          face = pick(numeric ? all : facesOnHead(all.filter(f => !style || f.style === style), characterMetaFor(asset.name, registry)?.faceCenterY), faceRef, 'mặt ' + faceRef + (style ? ' (' + style + ')' : ''), asset.name, translations);
          if (style && face.style && face.style !== style) fail('mặt ' + faceRef + ' của ' + who + ' thuộc kiểu ' + face.style + ' nhưng cast chọn ' + style + ' (số ô trên tờ ảnh là vị trí trong cả nhóm mặt)');
        }
        const poseOffsetX = (torsoCenterX !== null && Array.isArray(pose.bbox) && pose.bbox.length === 4 && pose.bbox[3] > pose.bbox[1])
          ? (((pose.bbox[0] + pose.bbox[2]) / 2) - torsoCenterX) / (pose.bbox[3] - pose.bbox[1])
          : 0;
        const key = 'c' + pairs.size, hit = [...pairs].find(([, v]) => v.catalogId === asset.id && v.itemIds.join() === [pose.id, face?.id].filter(Boolean).join());
        const useKey = hit ? hit[0] : key; if (!hit) { pairs.set(key, { catalogId: asset.id, itemIds: [pose.id, face?.id].filter(Boolean) }); requests[key] = pairs.get(key); }
        uses.push({ beat: bi, cut: ci, who, key: useKey, pose: pose.name, face: face?.name ?? null, asset: asset.name, poseOffsetX, ...extra });
      };
      for (const actor of cut.actors ?? []) {
        lookFor(actor.who, actor.pose, actor.face);
        (actor.faceSteps ?? []).forEach((st, si) => lookFor(actor.who, st.pose ?? actor.pose, st.face ?? actor.face, { step: si }));
      }
      if (cut.eyeCut?.face !== undefined) {
        const base = (cut.actors ?? []).find(a => a.who === cut.eyeCut.who);
        if (!base) fail(`beat ${beat.id}${beat.cuts ? `.cuts[${ci}]` : ''}: eyeCut.face cần nhân vật "${cut.eyeCut.who}" khai báo trong actors của cùng cut (để biết pose)`);
        lookFor(base.who, base.pose, cut.eyeCut.face, { step: 'eye' });
      }
      if (cut.reactionCorner) {
        const rc = cut.reactionCorner;
        const baseActor = (cut.actors ?? []).find(a => a.who === rc.who);
        if (rc.face !== undefined || rc.pose !== undefined || !baseActor) {
          const poses = cast[rc.who]?.asset?.groups?.poses ?? [];
          const fallbackPose = poses.find(p => p.name === '站立' || p.name === '双手抱胸')?.name ?? poses[0]?.name;
          const poseRef = rc.pose ?? baseActor?.pose ?? fallbackPose;
          if (!poseRef) fail(`beat ${beat.id}${beat.cuts ? `.cuts[${ci}]` : ''}: reactionCorner không tìm thấy pose cho "${rc.who}"`);
          lookFor(rc.who, poseRef, rc.face ?? baseActor?.face, { step: 'rc' });
        }
      }
      (cut.mangaPanels ?? []).forEach((mp, mi) => {
        const poses = cast[mp.who]?.asset?.groups?.poses ?? [];
        const fallbackPose = poses.find(p => p.name === '站立' || p.name === '双手抱胸')?.name ?? poses[0]?.name;
        const baseActor = (cut.actors ?? []).find(a => a.who === mp.who);
        const poseRef = mp.pose ?? baseActor?.pose ?? fallbackPose;
        if (!poseRef) fail(`beat ${beat.id}${beat.cuts ? `.cuts[${ci}]` : ''}: mangaPanels[${mi}] không tìm thấy pose cho "${mp.who}"`);
        lookFor(mp.who, poseRef, mp.face ?? baseActor?.face, { step: 'mp' + mi });
      });
      (cut.props ?? []).forEach((p, pi) => {
        const asset = findAsset(catalog, p.prop, ['props'], 'prop');
        const group = Object.keys(asset.groups).find(k => asset.groups[k].length);
        const propItem = p.item !== undefined ? pick(asset.groups[group], p.item, 'item prop', asset.name, translations) : asset.groups[group][0];
        const sig = `${asset.id}:${propItem.id}`;
        let key = props.get(sig);
        if (!key) { key = 'p' + props.size; props.set(sig, key); requests[key] = { catalogId: asset.id, itemIds: [propItem.id] }; }
        propUses.push({ beat: bi, cut: ci, index: pi, key, name: asset.name });
      });
      for (const fx of cut.fx ?? []) {
        if (!effects[fx.effect]) { const asset = findAsset(catalog, fx.effect, ['effects'], 'effect'), key = 'fx' + Object.keys(effects).length; effects[fx.effect] = key; requests[key] = { catalogId: asset.id, itemIds: [asset.groups.props[0].id] }; }
      }
    });
  });
  return { requests, uses, propUses, effects, location: rootBg.asset.name, cutLocations };
}

/** Phase 2: compile with prepared selections (from prepareCatalogSelections) into a saved-document shape.
 *  A sequence of passes over scene → beat → cut contexts (scene-compiler/context.mjs); each pass lives in its own module. */
export function compilePlan(inputPlan, resolved, selections, options) {
  return compilePreparedPlan(migrateScenePlan(inputPlan).plan, inputPlan, resolved, selections, options);
}

function compilePreparedPlan(plan, inputPlan, resolved, selections, options = {}) {
  if (options.passOptions) return compileScenePasses(plan, inputPlan, resolved, selections, options);
  const layoutSolveOn = plan.stage?.layout === 'solve';
  const framingOn = faceEdgeFramingOn(plan);
  let result;
  if (!framingOn) {
    result = compileScenePasses(plan, inputPlan, resolved, selections, layoutSolveOn ? { ...options, includeStageIR: true } : options);
  } else {
    // Measure the emitted face geometry, then replay the normal passes with the selected camera marks.
    // Dialogue and screen-space effects consequently use the same camera as the actor layers.
    const compile = faceEdgePans => compileScenePasses(plan, inputPlan, resolved, selections, { ...options, includeStageIR: true, faceEdgePans });
    const original = compile();
    const baseline = cameraFaceSamples(plan, original);
    const grammar = cameraGrammarOn(plan);
    result = original;
    let samples = baseline, overrides = [];
    const replayTracks = (corrections, offsets = new Map()) => {
      while (corrections.size) {
        const candidate = compile(new Map([...offsets, ...corrections]));
        const revised = cameraFaceSamples(plan, candidate);
        const invalid = revised.filter(cut => corrections.has(cut.from) && cameraFaceEdgeActors(cut).size);
        if (!invalid.length) {
          result = candidate;
          samples = revised;
          break;
        }
        for (const cut of invalid) corrections.delete(cut.from);
      }
    };
    if (grammar) {
      const corrections = solveFaceEdgeTracks(baseline, cameraFaceEdgeActors);
      replayTracks(corrections);
      overrides = faceEdgeOverrideWarnings(baseline, samples, corrections);
    } else {
      const offsets = proposeFaceEdgePans(baseline);
      while (offsets.size) {
        result = compile(offsets);
        samples = cameraFaceSamples(plan, result);
        const invalid = invalidFaceEdgePans(baseline, samples, offsets);
        if (!invalid.size) break;
        for (const from of invalid) offsets.delete(from);
        if (!offsets.size) { result = original; samples = baseline; }
      }
      const corrections = solveFaceEdgeTracks(samples, cameraFaceEdgeActors, { legacy: true });
      replayTracks(corrections, offsets);
    }
    const diagnostics = cameraFaceEdgeDiagnostics(plan.id, samples, true);
    result = { ...result, warnings: [...result.warnings, ...overrides, ...faceEdgeWarnings(samples, grammar)],
      ...(diagnostics.length ? { stageIR: { ...result.stageIR, diagnostics } } : {}) };
  }
  if (layoutSolveOn) result = applyLayoutToCompiled(result).compiled;
  if (options.includeStageIR || (!framingOn && !layoutSolveOn)) return result;
  const { stageIR, ...output } = result;
  return output;
}

function compileScenePasses(plan, inputPlan, resolved, selections, { stage, registry = loadSemanticRegistry(), poseAnchors = loadPoseAnchors(), cues = [], timingMode = 'draft', audioTracks = [], includeStageIR = false, cutCache, passOptions, faceEdgePans } = {}) {
  const duration = plan.beats.reduce((n, b) => n + b.frames, 0), source = { id: plan.id, duration };
  const layerOf = (from, name) => plan.id + '/shot-' + from + '/op-' + name;
  const flatCuts = flattenCuts(plan, resolved);
  const bgSegments = backgroundSegments(flatCuts, layerOf);
  const inspect = passOptions && createCutInspection(passOptions, flatCuts);
  // `polish` holds the automatic, default-on layers (ambient grade, contact shadow, idle/pop). It stays separate from the
  // authored `effects` so existing scenes and their assertions keep the exact effect list they always had.
  const ctx = {
    plan, resolved, selections, registry, poseAnchors, layerOf, flatCuts, bgSegments, faceEdgePans,
    stageFor: createStageResolver(registry, stage),
    defaultCam: parseCamera(plan.camera, 'kế hoạch') ?? { type: 'off', intensity: 1 },
    persistStage: Boolean(plan.persistStage),
    // Each actor & prop within the current background segment, for spatial & presence continuity.
    stage: createStageState(),
    commands: [], beats: [], panels: [], effects: [], polish: [], planWarnings: [], overFeetSeen: new Set(), collisionSeen: new Set(),
    bubbleSideByLayer: new Map(),
    actorMotions: [], actorTilts: [], propEnters: [], propMotions: [], attachments: [], hiddenEyeLayers: [],
    stageCuts: includeStageIR || inspect ? [] : null,
  };
  emitBackgrounds(ctx);
  const cutRun = cutCache ? createCutRun(ctx, cutCache, stage) : null;
  for (const [bi, beat] of plan.beats.entries()) {
    if (compileBeat(ctx, beat, bi, cues[bi] ?? null, cutRun, inspect)) break;
  }
  if (inspect) return { passReport: { sceneId: plan.id, cuts: inspect.cuts } };

  const { commands, beats, panels, polish, planWarnings } = ctx;
  const effects = resolveEmoteSides(ctx.effects, ctx.bubbleSideByLayer);
  const built = applyAuthoringOperations(source, { version: DOCUMENT_VERSION, revision: 0, layers: {} }, commands, selections);
  const document = built.document; document.beats = { version: 1, items: beats };
  if (plan.transitions) document.transitions = structuredClone(plan.transitions);
  applyLayerPasses(ctx, document);

  validateDocument(document, duration);
  return {
    source: {
      id: plan.id, title: plan.title ?? plan.id, duration, kind: 'created', fps: plan.timing?.fps ?? 30,
      cues: structuredClone(cues),
      subtitleCues: subtitleCues(plan, cues, beats),
      ...(plan.captions?.style ? { captionStyle: plan.captions.style } : {}),
      ...(audioTracks.length ? { audioTracks } : {}),
      ...(panels.length ? { panels } : {}),
      ...(effects.length ? { effects } : {}),
      ...(polish.length ? { polish } : {}),
      shots: flatCuts.map(fc => ({ from: fc.from, to: fc.to, label: fc.beat.cuts ? `${fc.beat.id}.${fc.ci + 1}` : fc.beat.id })),
      scenePlan: { version: inputPlan.version, digest: planDigest(inputPlan), timingMode, plan: structuredClone(inputPlan) },
    },
    document,
    warnings: [...built.warnings, ...planWarnings],
    authoringOps: commands.length,
    ...(ctx.stageCuts ? { stageIR: finishStageIR(plan.id, ctx.stageCuts, panels) } : {}),
    ...(cutRun ? { incremental: cutRun.stats } : {}),
  };
}

function compileBeat(ctx, beat, bi, beatCue, cutRun, inspect) {
  const beatCuts = ctx.flatCuts.filter(fc => fc.bi === bi);
  const b = {
    beat, bi, ...beatWindow(beat, beatCuts, beatCue),
    beatSpeechSpec: beatSpeech(beat),
    beatCutStages: [], beatLayerIds: new Set(), lines: [], actorSet: new Set(),
  };
  for (const fc of beatCuts) {
    const seg = ctx.bgSegments.find(s => s.cutIndices.includes(ctx.flatCuts.indexOf(fc)));
    enterSegment(ctx.stage, seg);
    b.beatLayerIds.add(seg.layerId);
    compileCut(ctx, b, fc, seg, inspect, cutRun);
    if (fc === inspect?.lastCut) return true;
  }
  emitBeatDialogue(ctx, b);
  ctx.beats.push({
    id: beat.id, quote: beat.quote, actor: [...b.actorSet].join(', ') || '(không có nhân vật)', action: beat.action ?? ([...new Set(b.lines)].join(' · ').slice(0, 1000) || 'cảnh trống'),
    ...(beat.before ? { before: beat.before } : {}), ...(beat.after ? { after: beat.after } : {}), from: b.beatFrom, to: b.beatTo, layerIds: [...b.beatLayerIds], review: { status: 'pending' }
  });
}

/** Both phases with injected catalog, timing resolver, audio presets and prepare function. */
export async function buildScene(inputPlan, { catalog, prepareSelections, prepareAudio, prepareAudioPreset: customAudioPreset, mediaDirectory, stage, registry, translations, poseAnchors, includeStageIR, cutCache, passOptions }) {
  const { plan, warnings: migrationWarnings } = prepareScenePlan(inputPlan);
  const throughCut = inspectCutIndex(plan.beats, passOptions?.onlyCut);
  // Keep all cuts of the selected beat for ratio and dialogue timing.
  const scope = throughCut ? { ...plan, beats: plan.beats.slice(0, throughCut.bi + 1) } : plan;
  const timed = scope.timing ? await resolvePlanTiming(scope, { prepareAudio, ...(mediaDirectory ? { mediaDirectory } : {}) }) : { plan: scope, cues: [], timingMode: 'draft' };
  const audioTracks = passOptions ? [] : await buildAudioTracks(timed.plan, { ...(customAudioPreset ? { prepareAudioPreset: customAudioPreset } : {}), mediaDirectory });
  const resolution = { translations, registry, throughCut };
  const resolved = throughCut ? resolvePreparedPlan(timed.plan, catalog, resolution) : resolvePlan(timed.plan, catalog, resolution);
  const selections = {};
  // Bộ chọn tài nguyên nhận tối đa 50 mục mỗi lượt: cảnh nhiều tài nguyên được chia thành nhiều lượt.
  const requestList = Object.entries(resolved.requests);
  for (let i = 0; i < Math.max(1, requestList.length); i += 50) Object.assign(selections, await prepareSelections(Object.fromEntries(requestList.slice(i, i + 50))));
  // Timing assigns frames to the beats. Keep the submitted schema and captions in saved provenance.
  const authoredPlan = timed.plan === plan ? inputPlan : { ...inputPlan, beats: timed.plan.beats };
  return {
    ...compilePreparedPlan(timed.plan, authoredPlan, resolved, selections, { stage, registry, poseAnchors, cues: timed.cues, timingMode: timed.timingMode, audioTracks, includeStageIR, cutCache, passOptions }),
    resolved, timingMode: timed.timingMode,
    ...(migrationWarnings.length ? { migrationWarnings } : {}),
  };
}
