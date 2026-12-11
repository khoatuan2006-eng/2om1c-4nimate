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
import { bubbleBox, faceBox, solveBubble } from './scene-compiler/bubble-solver.mjs';
import { createHash } from 'node:crypto';
import { applyAuthoringOperations } from './authoring-operations.mjs';
import { validateDocument } from './model.mjs';
import { validateParallax, parallaxMatrix } from './parallax.mjs';
import { inverse, multiply, worldMatrix } from './scene-graph.mjs';
import { matchCatalogItem, resolveActorFlip, locationStageFor, characterMetaFor, fxMetaFor, propMetaFor, loadSemanticRegistry, loadTranslations, ambientGradeFor, foregroundPresetFor, poseBlacklistFor } from './semantic-catalog.mjs';
import { resolvePlanTiming } from './timing-resolver.mjs';
import { resolveAnchor } from './pose-anchors.mjs';
import { SWARM_EXITS } from './bug-swarm.mjs';
import { prepareAudioPreset } from './audio-presets.mjs';
import { CUT_TRANSITION_DEFAULTS, splitSpeechChunks, computeReadableSpeechSpans, allocateChunkSpans, locateQuoteSpan, extractQuotedDialogueSegments, FOREGROUND_NAMES, STRONG_MOTIONS, ambientGradeError, resolveAmbientGrade, applyDepthAtmosphere, idleParamsFor, SIGNATURE_FX_PRESETS } from './fx-presets.mjs';
import { PLAN_VERSION, CAMERA_PRESETS, MOTION_PRESETS, PROP_MOTION_PRESETS, BACKDROP_NAMES, ACTION_MARK_NAMES, MANGA_PANEL_SIDES, MANGA_PANEL_ENTERS, MANGA_PANEL_BOXES, POP_TEXT_COLORS, LOTTIE_FX_NAMES, FRONT_PROP_Z, DEFAULT_STAGE } from './scene-compiler/constants.mjs';
import { propsOverFeet, propOverFeetMessage, resolveStagePositions } from './scene-compiler/placement.mjs';
import { parseCamera, lockedFraming, frameSpan, cameraSpan } from './scene-compiler/camera.mjs';
import { applyActorMotion, applyPropEnter, applyPropMotion, motionEndX } from './scene-compiler/motions.mjs';
import { expandBeatCuts } from './scene-compiler/beats.mjs';
import { validatePlan, validatePlanAll } from './scene-compiler/validate.mjs';
import { buildAudioTracks } from './scene-compiler/audio.mjs';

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
export function resolvePlan(plan, catalog, { translations = loadTranslations(), registry = loadSemanticRegistry() } = {}) {
  validatePlan(plan);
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
  const cast = {};
  for (const [alias, c] of Object.entries(plan.cast)) {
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
    const cuts = expandBeatCuts(beat);
    cuts.forEach((cut, ci) => {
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

/** Phase 2: compile with prepared selections (from prepareCatalogSelections) into a saved-document shape. */
export function compilePlan(plan, resolved, selections, { stage, registry = loadSemanticRegistry(), cues = [], timingMode = 'draft', audioTracks = [] } = {}) {
  const customStage = stage ?? {};
  const stageFor = locName => {
    const locStage = locationStageFor(locName, registry) ?? {};
    return {
      ...DEFAULT_STAGE, ...locStage, ...customStage,
      shots: { ...DEFAULT_STAGE.shots, ...locStage.shots, ...customStage.shots },
      slots: { ...DEFAULT_STAGE.slots, ...locStage.slots, ...customStage.slots },
      depth: { ...DEFAULT_STAGE.depth, ...locStage.depth, ...customStage.depth },
      parallax: { ...DEFAULT_STAGE.parallax, ...locStage.parallax, ...customStage.parallax },
    };
  };
  const duration = plan.beats.reduce((n, b) => n + b.frames, 0), source = { id: plan.id, duration };
  const layerOf = (from, name) => plan.id + '/shot-' + from + '/op-' + name;

  // Flatten all beats into visual cuts while keeping beat boundaries intact
  const flatCuts = []; let segCursor = 0;
  const cutLocs = resolved.cutLocations ?? [];
  plan.beats.forEach((beat, bi) => {
    const beatFrom = segCursor;
    const cuts = expandBeatCuts(beat);
    cuts.forEach((cut, ci) => {
      const from = segCursor, to = from + cut.frames; segCursor = to;
      const loc = cutLocs.find(l => l.beat === bi && l.cut === ci) ?? { key: 'bg', name: resolved.location };
      flatCuts.push({ beat, bi, cut, ci, beatFrom, from, to, loc });
    });
  });

  // Build contiguous background segments across all visual cuts
  const bgSegments = [];
  flatCuts.forEach((fc, fi) => {
    const prev = bgSegments.at(-1);
    if (prev && prev.key === fc.loc.key && prev.to === fc.from) { prev.to = fc.to; prev.cutIndices.push(fi); }
    else {
      const opId = bgSegments.length === 0 ? 'bg' : 'bg' + bgSegments.length;
      bgSegments.push({ opId, layerId: layerOf(fc.from, opId), key: fc.loc.key, name: fc.loc.name, from: fc.from, to: fc.to, cutIndices: [fi], camSpans: [], anyCamera: false, actors: [] });
    }
  });

  const commands = [];
  for (const seg of bgSegments) {
    const bg = selections[seg.key], bgHeight = Math.max(1080, Math.ceil(1920 * bg.height / bg.width));
    commands.push({ op: 'add-asset', id: seg.opId, asset: seg.key, from: seg.from, to: seg.to, placement: { anchor: 'center', x: 960, y: 540, height: bgHeight } });
  }

  // `polish` holds the automatic, default-on layers (ambient grade, contact shadow, idle/pop). It stays separate from the
  // authored `effects` so existing scenes and their assertions keep the exact effect list they always had.
  const beats = [], panels = [], effects = [], polish = [], planWarnings = [], overFeetSeen = new Set(), actorMotions = [], actorTilts = [], propEnters = [], propMotions = [], heldProps = [];
  const defaultCam = parseCamera(plan.camera, 'kế hoạch') ?? { type: 'off', intensity: 1 };
  const persistStage = Boolean(plan.persistStage);
  // Track each actor & prop within the current background segment for spatial & presence continuity.
  let lastSegKey = null, lastActorX = new Map(), stageActors = new Map(), stageProps = new Map(), prevCutActors = new Set(), prevPoseMap = new Map();
  const hiddenEyeLayers = [];

  plan.beats.forEach((beat, bi) => {
    const beatCuts = flatCuts.filter(fc => fc.bi === bi);
    const beatFrom = beatCuts[0].from, beatTo = beatCuts.at(-1).to;
    const beatCue = cues[bi] ?? null;
    const beatAudioStart = beatCue ? beatCue.from : beatFrom, beatAudioEnd = beatCue ? beatCue.to : beatTo;
    const hasCutSpeech = Boolean(beat.cuts?.some(c => c.speech !== undefined));
    const beatSpeechSpec = (beat.cuts?.length && !hasCutSpeech && beat.speech)
      ? (typeof beat.speech === 'string' ? { text: beat.speech } : beat.speech)
      : null;
    const beatCutStages = [];
    const beatLayerIds = new Set(), lines = [], actorSet = new Set();

    const beatQuotedSegs = extractQuotedDialogueSegments(beat.quote).filter(s => s.quoted);
    const spanToAudioFrames = (startRatio, endRatio, winFrom, winTo) => {
      const audioFrom = beatAudioStart + Math.round((beatAudioEnd - beatAudioStart) * startRatio);
      let audioTo = beatAudioStart + Math.round((beatAudioEnd - beatAudioStart) * endRatio);
      if (endRatio >= 0.96 && winTo === beatTo) audioTo = beatTo;
      return [Math.max(winFrom, audioFrom), Math.min(winTo, audioTo)];
    };
    const emitSpeechPanels = ({ spec, windowFrom, windowTo, stages, idPrefix, seedBase }) => {
      const segInputs = spec.chunks?.length
        ? [{ rawText: spec.chunks.join(' '), presetChunks: spec.chunks, located: locateQuoteSpan(beat.quote, spec.chunks.join(' ')) }]
        : spec.fromQuote
          ? extractQuotedDialogueSegments(beat.quote).map(seg => ({
              rawText: seg.text,
              quoted: seg.quoted,
              startRatio: seg.startRatio,
              endRatio: seg.endRatio,
            }))
          : [{ rawText: spec.text, located: locateQuoteSpan(beat.quote, spec.text) }];

      const turnSpans = [];
      for (let itemIdx = 0; itemIdx < segInputs.length; itemIdx++) {
        const item = segInputs[itemIdx];
        const rawChunks = item.presetChunks ?? splitSpeechChunks(item.rawText, spec.maxChars ?? 78);
        if (!rawChunks.length || windowTo <= windowFrom) continue;
        let sFrom = windowFrom, sTo = windowTo;
        if (spec.fromQuote && !item.presetChunks) {
          if (item.quoted) {
            const [iFrom, iTo] = spanToAudioFrames(item.startRatio, item.endRatio, windowFrom, windowTo);
            if (iTo - iFrom < 4) continue;
            sFrom = iFrom;
            sTo = iTo;
          }
        } else if (item.located) {
          const [iFrom, iTo] = spanToAudioFrames(item.located.startRatio, item.located.endRatio, windowFrom, windowTo);
          if (iTo - iFrom >= Math.max(12, rawChunks.length * 6)) {
            sFrom = iFrom;
            sTo = iTo;
          }
        }
        if (sTo <= sFrom) continue;
        const maxHoldTo = itemIdx === segInputs.length - 1 ? windowTo : sTo;
        turnSpans.push(...computeReadableSpeechSpans(rawChunks, sFrom, sTo, {
          fps: plan.timing?.fps ?? 30,
          minChunkFrames: 42,
          holdTailFrames: 14,
          gapFrames: 2,
          windowMaxTo: maxHoldTo,
        }));
      }
      if (!turnSpans.length) return;
      const totalTurns = turnSpans.length;
      turnSpans.forEach((sp, ti) => {
        sp.turnIndex = ti;
        sp.turnTotal = totalTurns;
      });
      const multiCut = stages.length > 1;
      let segCounter = 0;
      for (const span of turnSpans) {
        const overlapping = stages.filter(st => st.to > span.from && st.from < span.to);
        const rawTargets = overlapping.length ? overlapping : [stages[0]];
        const hasRealSeg = overlapping.length > 1 && rawTargets.some(st => Math.min(span.to, st.to) - Math.max(span.from, st.from) >= 4);
        for (const st of rawTargets) {
          const subFrom = overlapping.length ? Math.max(span.from, st.from) : span.from;
          const subTo = overlapping.length ? Math.min(span.to, st.to) : span.to;
          if (hasRealSeg && subTo - subFrom < 4) continue;
          const targetWho = spec.who ?? spec.speaker ?? st.cut.speaker
            ?? (st.focusSet?.size === 1 ? [...st.focusSet][0] : st.cutActorLayers.find(a => !a.dimmed && !a.isOtsShoulder)?.who ?? st.cutActorLayers[0]?.who);
          let mouthX, headTopY, mouthY, isCloseHead = false, speakerObj = null, anchored = false;
          if (spec.prop) {
            const propObj = st.cutPropPlacements.find(p => p.id === spec.prop);
            if (propObj) {
              mouthX = Math.max(180, Math.min(1740, Math.round(propObj.x)));
              headTopY = Math.round(propObj.y - propObj.h);
              mouthY = Math.round(Math.max(120, Math.min(720, propObj.y - propObj.h * 0.68)));
              isCloseHead = headTopY < 185;
              anchored = true;
            }
          } else {
            speakerObj = (targetWho ? st.cutActorLayers.find(a => a.who === targetWho && !a.isOtsShoulder) : null)
              ?? (!spec.who && !spec.speaker ? st.cutActorLayers.find(a => !a.isOtsShoulder) : null);
            if (speakerObj) {
              mouthX = Math.max(180, Math.min(1740, Math.round(speakerObj.x)));
              const speakerH = speakerObj.h ?? 750;
              headTopY = Math.round(speakerObj.y - speakerH);
              mouthY = Math.round(Math.max(120, Math.min(720, speakerObj.y - speakerH * 0.78)));
              isCloseHead = headTopY < 185 || speakerObj.framing === 'portrait' || Boolean(st.otsShoulderSide);
              anchored = true;
            }
          }
          if (!anchored) {
            mouthX = spec.side === 'left' ? 560 : spec.side === 'right' ? 1360 : 960;
            headTopY = 250;
            mouthY = 380;
          }
          const otherEntities = [
            ...st.cutActorLayers
              .filter(a => !a.isOtsShoulder && (spec.prop ? true : a.who !== targetWho))
              .map(a => ({ x: a.x, halfW: 115 })),
            ...st.cutPropPlacements
              .filter(p => p.h >= (p.held ? 240 : 380) && p.id !== spec.prop)
              .map(p => ({ x: p.x, halfW: Math.min(260, Math.round(p.h * 0.36)) })),
          ];
          const castMeta = !spec.prop && targetWho ? plan.cast[targetWho] : null;
          // E4: bubbles carry no speaker name; only an explicit speech.title (e.g. an off-screen prop voice) shows one
          const resolvedTitle = typeof spec.title === 'string' && spec.title.trim() ? spec.title : null;
          const resolvedColor = spec.color ?? castMeta?.color ?? null;

          const maxLen = span.text.length;
          const hasOthers = anchored && !st.otsShoulderSide && otherEntities.length > 0;
          const rawW = maxLen <= 28 ? maxLen * 17 + 84 : Math.round((maxLen / 2) * 19 + 110);
          const maxAllowedW = st.otsShoulderSide ? 500 : hasOthers ? 540 : 620;
          let bubbleW = Math.min(maxAllowedW, Math.max(340, rawW));
          let left;
          let top;
          const MIN_L = 64, MAX_R = 1856;

          if (!anchored) {
            if (spec.side) {
              left = spec.side === 'left' ? MIN_L : spec.side === 'right' ? MAX_R - bubbleW : Math.round(960 - bubbleW / 2);
            } else if (otherEntities.length > 0) {
              const minOX = Math.min(...otherEntities.map(o => o.x - o.halfW));
              const maxOX = Math.max(...otherEntities.map(o => o.x + o.halfW));
              const openLeft = minOX - 55 - MIN_L;
              const openRight = MAX_R - (maxOX + 55);
              if (openRight >= openLeft && openRight >= 340) {
                bubbleW = Math.min(bubbleW, Math.max(340, Math.floor(openRight)));
                left = MAX_R - bubbleW;
              } else if (openLeft >= 340) {
                bubbleW = Math.min(bubbleW, Math.max(340, Math.floor(openLeft)));
                left = MIN_L;
              } else {
                left = Math.round(960 - bubbleW / 2);
              }
            } else {
              left = Math.round(960 - bubbleW / 2);
            }
            top = 46;
          } else if (st.otsShoulderSide === 'left') {
            left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - 200 - bubbleW)));
            top = Math.max(46, Math.min(190, Math.round(mouthY - 210)));
          } else if (st.otsShoulderSide === 'right') {
            left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX + 200)));
            top = Math.max(46, Math.min(190, Math.round(mouthY - 210)));
          } else if (hasOthers && !spec.side) {
            const leftOthers = otherEntities.filter(o => o.x < mouthX - 40);
            const rightOthers = otherEntities.filter(o => o.x > mouthX + 40);
            const safeMinLeft = leftOthers.length ? Math.max(...leftOthers.map(o => o.x + o.halfW + 38)) : MIN_L;
            const safeMaxRight = rightOthers.length ? Math.min(...rightOthers.map(o => o.x - o.halfW - 38)) : MAX_R;
            const corridorW = Math.max(0, safeMaxRight - safeMinLeft);

            if (isCloseHead) {
              const faceClear = 188;
              const gapLeft = Math.max(0, (mouthX - faceClear) - safeMinLeft);
              const gapRight = Math.max(0, safeMaxRight - (mouthX + faceClear));
              if (gapLeft >= 310 && gapLeft >= gapRight) {
                bubbleW = Math.min(bubbleW, Math.floor(gapLeft));
                left = Math.round(Math.max(safeMinLeft, mouthX - faceClear - bubbleW));
                top = Math.max(54, Math.min(205, Math.round(mouthY - 205)));
              } else if (gapRight >= 310) {
                bubbleW = Math.min(bubbleW, Math.floor(gapRight));
                left = Math.round(Math.min(safeMaxRight - bubbleW, mouthX + faceClear));
                top = Math.max(54, Math.min(205, Math.round(mouthY - 205)));
              } else {
                if (corridorW >= 320) bubbleW = Math.min(bubbleW, Math.floor(corridorW));
                const desired = mouthX >= 960 ? mouthX - bubbleW * 0.55 : mouthX - bubbleW * 0.45;
                left = Math.round(Math.max(safeMinLeft, Math.min(safeMaxRight - bubbleW, desired)));
                left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, left));
                top = 34;
              }
            } else {
              if (corridorW >= 320) bubbleW = Math.min(bubbleW, Math.floor(corridorW));
              const desired = mouthX < 760
                ? mouthX - bubbleW * 0.36
                : mouthX > 1160
                  ? mouthX - bubbleW * 0.64
                  : mouthX - bubbleW * 0.50;
              left = Math.round(Math.max(safeMinLeft, Math.min(safeMaxRight - bubbleW, desired)));
              left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, left));
              top = Math.max(26, Math.min(200, Math.round(headTopY - 190)));
            }
          } else if (isCloseHead) {
            const onLeft = spec.side ? spec.side === 'left' : mouthX >= 960;
            left = onLeft
              ? Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - 205 - bubbleW)))
              : Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX + 205)));
            top = Math.max(54, Math.min(205, Math.round(mouthY - 210)));
          } else {
            const frac = spec.side === 'left' ? 0.72 : spec.side === 'right' ? 0.28 : mouthX < 760 ? 0.34 : mouthX > 1160 ? 0.66 : 0.50;
            left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - bubbleW * frac)));
            top = Math.max(26, Math.min(200, Math.round(headTopY - 190)));
          }
          let tailTipX = null, tailTipY = null;
          if (anchored) {
            if (left + bubbleW <= mouthX - 110) {
              tailTipX = Math.round(Math.max(left + bubbleW + 24, Math.min(mouthX - 142, left + bubbleW + 38)));
              tailTipY = Math.round(mouthY);
            } else if (left >= mouthX + 110) {
              tailTipX = Math.round(Math.min(left - 24, Math.max(mouthX + 142, left - 38)));
              tailTipY = Math.round(mouthY);
            } else {
              tailTipX = mouthX;
              tailTipY = Math.round(Math.max(top + 100, headTopY - 24));
            }
          }
          if (speakerObj) {
            const emoteFx = effects.find(fx => fx.kind === 'emote' && fx.layerId === speakerObj.layer);
            if (emoteFx && emoteFx.side === 'auto') {
              const bubbleCenter = left + bubbleW / 2;
              emoteFx.side = bubbleCenter <= mouthX ? 'right' : 'left';
            }
          }
          // C6: final 2D pass — move the bubble (never a character) off every visible face and concurrent bubble
          {
            const faces = st.cutActorLayers.filter(a => !a.isOtsShoulder && Number.isFinite(a.x) && Number.isFinite(a.y)).map(faceBox);
            const others = panels.filter(pn => pn.style === 'speech' && pn.from < subTo && pn.to > subFrom && Number.isFinite(pn.left)).map(pn => bubbleBox({ left: pn.left, top: pn.top, width: pn.width, text: pn.text }));
            // A manga inset in this cut is an obstacle too: a bubble under it is unreadable (probe L5).
            for (const mp of st.cut?.mangaPanels ?? []) { const b = MANGA_PANEL_BOXES[mp.side ?? 'left']; if (b) others.push({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }); }
            const solved = solveBubble({ left, top, width: bubbleW, text: span.text }, faces, others);
            if (solved.moved) {
              left = solved.left; top = solved.top;
              if (anchored && tailTipX !== null) {
                if (left + bubbleW <= mouthX - 110) { tailTipX = Math.round(Math.max(left + bubbleW + 24, Math.min(mouthX - 142, left + bubbleW + 38))); tailTipY = Math.round(mouthY); }
                else if (left >= mouthX + 110) { tailTipX = Math.round(Math.min(left - 24, Math.max(mouthX + 142, left - 38))); tailTipY = Math.round(mouthY); }
                else { tailTipX = mouthX; tailTipY = Math.round(Math.max(top + 100, headTopY - 24)); }
              }
            }
          }
          panels.push({
            id: multiCut ? `${idPrefix}-speech-${span.turnIndex}-${segCounter++}` : `${idPrefix}-speech-${span.turnIndex}`,
            from: subFrom,
            to: subTo,
            title: resolvedTitle,
            ...(resolvedColor ? { speakerColor: resolvedColor } : {}),
            text: span.text,
            style: 'speech',
            variant: spec.variant ?? 'normal',
            highlightWords: spec.highlightWords ?? false, // karaoke word highlight is opt-in (user: bỏ kiểu karaoke)
            side: spec.side ?? (mouthX >= 960 ? 'right' : 'left'),
            left,
            top,
            width: bubbleW,
            tailTipX,
            tailTipY,
            noTail: !anchored,
            speakerLayerId: speakerObj?.layer ?? null,
            turnIndex: span.turnIndex,
            turnTotal: span.turnTotal,
            seed: seedBase + span.turnIndex * 3 + 3,
          });
        }
      }
    };

    for (const fc of beatCuts) {
      const { cut, ci, from, to } = fc;
      const seg = bgSegments.find(s => s.cutIndices.includes(flatCuts.indexOf(fc)));
      if (seg.layerId !== lastSegKey) {
        lastSegKey = seg.layerId;
        lastActorX = new Map();
        stageActors = new Map();
        stageProps = new Map();
        prevCutActors = new Set();
        prevPoseMap = new Map();
      }
      const S = stageFor(seg.name);
      beatLayerIds.add(seg.layerId);
      if (cut.frames > 90) {
        planWarnings.push(`beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}: kéo dài ${cut.frames}f (> 90f / 3s) trong một bố cục; nên chia beat.cuts[] hoặc thêm chuyển động để tránh đứng hình lâu`);
      }

      // Handle explicit exits from the current stage before carrying over persistent actors/props
      const leaveSet = new Set(cut.leave ? (Array.isArray(cut.leave) ? cut.leave : [cut.leave]) : []);
      for (const w of leaveSet) stageActors.delete(w);
      const leavePropSet = new Set(cut.leaveProps ?? []);
      for (const pid of leavePropSet) stageProps.delete(pid);

      const cutAngle = cut.angle ?? 'standard';
      const locked = plan.lockedStage === true && !cut.solo;
      const speechSpec = cut.speech
        ? (typeof cut.speech === 'string' ? { text: cut.speech } : cut.speech)
        : (!beatSpeechSpec && cut.panel && typeof cut.panel === 'object' && cut.panel.style === 'speech' ? cut.panel : null);
      const effectiveSpeech = speechSpec ?? beatSpeechSpec;
      const speechWho = (typeof cut.speech === 'object' ? cut.speech?.who : null)
        ?? (typeof cut.panel === 'object' ? cut.panel?.speaker : null)
        ?? (typeof beatSpeechSpec === 'object' ? beatSpeechSpec?.who : null)
        ?? cut.speaker
        ?? null;
      const speechExcited = Boolean(effectiveSpeech?.variant === 'shout');

      const explicitActors = cut.actors ?? [];
      const explicitWho = new Set(explicitActors.map(a => a.who));
      const focusSet = cut.focus ? new Set(Array.isArray(cut.focus) ? cut.focus : [cut.focus]) : null;
      const primaryWho = speechWho ?? (focusSet?.size === 1 ? [...focusSet][0] : explicitActors[0]?.who ?? null);

      // Build effective actor list: explicit actors + auto-carried stage actors (skip auto-carry on solo reverse shots)
      let effectiveActors = explicitActors.map(a => ({ actor: a, carried: false, use: resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === a.who) }));
      if (persistStage && !cut.solo && (cutAngle !== 'reverse' || locked)) {
        for (const [who, saved] of stageActors) {
          if (!explicitWho.has(who)) {
            effectiveActors.push({
              actor: { who, pose: saved.actor.pose, face: saved.actor.face, at: 'keep', depth: saved.depth, look: saved.look, height: saved.actor.height, scale: saved.actor.scale, framing: saved.actor.framing, yOffset: saved.actor.yOffset, ...(saved.actor.silhouette !== undefined ? { silhouette: saved.actor.silhouette } : {}), ...(saved.actor.rotate !== undefined ? { rotate: saved.actor.rotate } : {}) },
              carried: true,
              use: saved.use,
            });
          }
        }
      } else if (!cut.solo && cutAngle !== 'reverse') {
        for (const w of prevCutActors) {
          if (!explicitWho.has(w) && !leaveSet.has(w)) {
            planWarnings.push(`beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}: nhân vật "${w}" biến mất đột ngột trên cùng nền "${seg.name}" (nên bật persistStage: true, giữ nhân vật trong cut, hoặc đánh dấu leave/solo)`);
          }
        }
      }

      if (cutAngle === 'reverse' && !locked && primaryWho && effectiveActors.some(e => e.actor.who === primaryWho)) {
        effectiveActors = effectiveActors.filter(e => e.actor.who === primaryWho);
      }

      let otsShoulderWho = null;
      if (cutAngle === 'ots' && !locked && primaryWho && effectiveActors.length >= 2) {
        const peer = effectiveActors.find(e => e.actor.who !== primaryWho);
        if (peer) {
          otsShoulderWho = peer.actor.who;
          effectiveActors = effectiveActors.filter(e => e.actor.who === primaryWho || e.actor.who === otsShoulderWho);
        }
      }

      const lockedH = S.actorHeight ?? Math.round(S.shots.medium / 1.15);
      const height = locked ? lockedH : S.shots[cut.shot ?? 'medium'];
      const actorEntries = effectiveActors.map(entry => {
        const a = entry.actor;
        let x;
        const atSpec = (a.at === undefined && persistStage && lastActorX.has(a.who)) ? 'keep' : a.at;
        if (atSpec === 'keep') { x = lastActorX.has(a.who) ? lastActorX.get(a.who) : S.slots.center; }
        else { x = typeof atSpec === 'number' ? atSpec : S.slots[atSpec ?? 'center']; }
        const effDepth = !locked && entry.carried && focusSet && !focusSet.has(a.who) ? (a.depth === 'near' ? 'mid' : a.depth ?? 'mid') : (a.depth ?? 'near');
        return { ...entry, rawX: Math.max(120, Math.min(1800, Math.round(x))), effDepth, pinned: atSpec === 'keep' };
      });
      const cutLabel = `beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}`;
      const beatPositions = resolveStagePositions(actorEntries, S, planWarnings, cutLabel);
      const flipPositions = new Map([...lastActorX, ...beatPositions]);

      // Compute bold camera-angle framing & stage overrides without corrupting lastActorX
      let camOffset = null;
      let otsShoulderSide = null;
      let primaryFacesRight = true;
      let primaryOnRight = false;
      if (locked) {
        // Angles are camera framings of the same stage: see lockedFraming().
      } else if (primaryWho && (cutAngle === 'reverse' || cutAngle === 'ots')) {
        const primaryEntry = actorEntries.find(e => e.actor.who === primaryWho);
        const rawPrimaryX = beatPositions.get(primaryWho) ?? lastActorX.get(primaryWho) ?? 960;
        if (primaryEntry?.actor.look) {
          primaryFacesRight = primaryEntry.actor.look === 'right';
        } else {
          const peerKey = otsShoulderWho ?? primaryEntry?.actor.faceTo ?? [...lastActorX.keys()].find(k => k !== primaryWho);
          const peerX = peerKey ? flipPositions.get(peerKey) : undefined;
          primaryFacesRight = Number.isFinite(peerX) && peerX !== rawPrimaryX ? peerX > rawPrimaryX : rawPrimaryX < 960;
        }
        primaryOnRight = !primaryFacesRight;
        if (cutAngle === 'ots' && otsShoulderWho) {
          otsShoulderSide = primaryOnRight ? 'left' : 'right';
          camOffset = { scale: 1.22, x: primaryOnRight ? 135 : -135, y: -22 };
        } else {
          camOffset = { scale: 1.24, x: primaryFacesRight ? -150 : 150, y: -24 };
        }
      } else if (cutAngle === 'hero-low') {
        camOffset = { scale: 1.18, x: 0, y: 20 };
      } else if (cutAngle === 'dutch-left' || cutAngle === 'dutch-right') {
        camOffset = { scale: 1.14, x: 0, y: 0 };
      }

      const cutCam = cut.camera !== undefined ? parseCamera(cut.camera, `beat ${beat.id}`) : defaultCam;
      if ((cutCam && cutCam.type !== 'off') || camOffset || cut.cameraShake || locked) seg.anyCamera = true;
      let camSpan = cameraSpan(cutCam ?? { type: 'off', intensity: 1 }, from, to, camOffset);
      if (locked) {
        const entities = actorEntries.map(({ actor: a, use, effDepth }) => ({
          who: a.who, x: beatPositions.get(a.who), y: S.groundY + (a.yOffset ?? 0), look: a.look,
          h: a.height ?? Math.round(lockedH * S.depth[effDepth] * (characterMetaFor(use.asset, registry)?.heightScale ?? 1) * (plan.cast[a.who]?.scale ?? 1) * (a.scale ?? 1)),
        }));
        const spId = cut.focusProp ?? (focusSet ? null : effectiveSpeech?.prop), sp = spId ? (cut.props ?? []).find(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === spId) ?? stageProps.get(spId)?.p : null;
        if (cut.focusProp && !sp) fail(`${cutLabel}: focusProp "${cut.focusProp}" không có trong cut`);
        const targetSet = focusSet ?? new Set(primaryWho ? [primaryWho] : []);
        const setProps = [...(cut.props ?? []), ...[...stageProps.values()].map(v => v.p).filter(q => !(cut.props ?? []).some(p => (p.id ?? p.prop) === (q.id ?? q.prop)))];
        camSpan = frameSpan(camSpan, lockedFraming({
          setXs: setProps.filter(p => typeof p.at === 'number' && (p.height ?? 0) >= 600 && (p.z ?? 0) < FRONT_PROP_Z).map(p => p.at),
          shot: cut.shot ?? 'medium', angle: cutAngle, entities, targets: entities.filter(e => targetSet.has(e.who)),
          prop: sp && typeof sp.at === 'number' ? { x: sp.at, y: sp.y ?? S.groundY, h: sp.height ?? 280, focus: Boolean(cut.focusProp) } : null,
        }), cut.cameraShake ? 24 : 0);
      }
      seg.camSpans.push({ ...camSpan, cameraShake: cut.cameraShake });
      // World to screen for overlays that live above the camera (bubbles, emotes, auras, lights, full-frame fx).
      const view = { s: (camSpan.a.scale + camSpan.b.scale) / 2, x: (camSpan.a.x + camSpan.b.x) / 2, y: (camSpan.a.y + camSpan.b.y) / 2 };
      const px = X => locked ? Math.round(960 + view.s * (X - 960) - view.x) : X;
      const py = Y => locked ? Math.round(540 + view.s * (Y - 540) - view.y) : Y;
      const ps = v => locked ? Math.round(v * view.s) : v;

      const cutActorLayers = [];
      const gradeByWho = new Map();
      const rackWho = new Set([...(cut.focusRack?.from ?? []), ...(cut.focusRack?.to ?? [])]);
      const stageGrade = (S.ambientGrade && !ambientGradeError(S.ambientGrade)) ? S.ambientGrade : undefined;
      const dimLayerIds = [];
      const silhouetteLayerIds = new Set();
      for (const { actor, carried, use, effDepth } of actorEntries) {
        const name = beat.cuts ? `b${bi}c${ci}-${actor.who}` : `b${bi}-${actor.who}`, layer = layerOf(from, name);
        const isPrimary = actor.who === primaryWho;
        const isOtsShoulder = cutAngle === 'ots' && actor.who === otsShoulderWho;
        let x = beatPositions.get(actor.who);
        const charMeta = characterMetaFor(use.asset, registry);
        const castScale = plan.cast[actor.who]?.scale ?? 1;
        const charScale = (charMeta?.heightScale ?? 1) * castScale * (actor.scale ?? 1);
        const motionType = typeof actor.motion === 'string' ? actor.motion : actor.motion?.type;
        const isLocomotion = motionType === 'run-left' || motionType === 'run-right' || motionType === 'dash-left' || motionType === 'dash-right';
        const autoFraming = (cut.shot === 'close' && !isLocomotion && !locked) ? 'portrait' : (S.defaultFraming ?? 'full');
        let framing = locked ? autoFraming : actor.framing ?? cut.framing ?? autoFraming;
        const depthScale = S.depth[effDepth] ?? 1;
        let angleCustomDepth;

        if (locked) {
          // no per-cut reframing of the cast
        } else if (cutAngle === 'reverse' && isPrimary) {
          x = primaryFacesRight ? 620 : 1300;
          framing = actor.framing ?? cut.framing ?? 'portrait';
          angleCustomDepth = 0.12;
        } else if (cutAngle === 'ots' && isPrimary) {
          x = primaryOnRight ? 1250 : 670;
          framing = actor.framing ?? cut.framing ?? 'portrait';
          angleCustomDepth = 0.14;
        } else if (isOtsShoulder) {
          x = primaryOnRight ? 175 : 1745;
          framing = 'full';
          angleCustomDepth = 0.28;
        } else if (cutAngle === 'hero-low' && effDepth !== 'far') {
          angleCustomDepth = 0.16;
        }

        const rawBaseY = isOtsShoulder ? 2020 : framing === 'portrait' ? (S.portraitY ?? 1520) : framing === 'bust' ? (S.bustY ?? 1240) : S.groundY;
        const baseY = (framing === 'full' && !isOtsShoulder) ? S.groundY : Math.round(S.groundY + (rawBaseY - S.groundY) * depthScale);
        const actorY = Math.round(baseY + (actor.yOffset ?? 0));
        let h = actor.height ?? (
          isOtsShoulder
            ? Math.round(1750 * charScale)
            : framing === 'portrait'
              ? Math.round((S.portraitHeight ?? 1320) * S.depth[effDepth] * charScale)
              : framing === 'bust'
                ? Math.round(height * S.depth[effDepth] * charScale * (S.bustScale ?? 1.24))
                : Math.round(height * S.depth[effDepth] * charScale)
        );
        if (!actor.height && !locked && !isOtsShoulder && isPrimary && (cutAngle === 'reverse' || cutAngle === 'hero-low')) {
          h = Math.round(h * 1.12);
        } else if (!actor.height && !locked && cutAngle === 'ots' && isPrimary) {
          h = Math.round(h * 1.06);
        }

        let flipActor = actor;
        if (isOtsShoulder) {
          flipActor = { ...actor, look: primaryOnRight ? 'right' : 'left' };
        } else if ((cutAngle === 'ots' || cutAngle === 'reverse') && isPrimary && typeof actor.flip !== 'boolean' && !actor.look) {
          flipActor = { ...actor, look: primaryFacesRight ? 'right' : 'left' };
        } else if (typeof actor.flip !== 'boolean' && !actor.look && !actor.faceTo && !isLocomotion) {
          if (primaryWho && primaryWho !== actor.who && flipPositions.has(primaryWho)) {
            flipActor = { ...actor, faceTo: primaryWho };
          } else {
            const peer = actorEntries.find(e => e.actor.who !== actor.who && !(cutAngle === 'ots' && e.actor.who === otsShoulderWho));
            if (peer) {
              flipActor = { ...actor, faceTo: peer.actor.who };
            } else if (effectiveSpeech?.prop) {
              const spId = effectiveSpeech.prop;
              const pSpec = (cut.props ?? []).find(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === spId) ?? stageProps.get(spId)?.p;
              if (pSpec) {
                const propX = typeof pSpec.at === 'number' ? pSpec.at : S.slots[pSpec.at ?? 'center'];
                if (Number.isFinite(propX) && propX !== x) flipActor = { ...actor, look: propX < x ? 'left' : 'right' };
              }
            }
          }
        }
        const flipX = resolveActorFlip({ actor: flipActor, poseName: use.pose, x, beatPositions: flipPositions, assetName: use.asset, registry });
        if (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots' && !isOtsShoulder)) {
          lastActorX.set(actor.who, motionEndX(x, actor.motion, flipX));
        }

        // lockedStage: focus is camera work only. Nobody on the stage is blurred, darkened or made see-through for it.
        const isDimmed = !locked && !rackWho.has(actor.who) && (isOtsShoulder || (focusSet && !focusSet.has(actor.who)) || (carried && cut.shot === 'close' && explicitWho.size > 0));
        const actorZ = isOtsShoulder
          ? 152
          : (cutAngle === 'ots' && isPrimary && !locked)
            ? 120
            : (isDimmed ? 95 : 100) + (effDepth === 'far' ? 0 : effDepth === 'mid' ? 10 : 20);
        // faceSteps: consecutive layers inside this cut that share placement/motion and only swap pose/face.
        const pieces = [{ from, to, use, name, layer, emote: null, step: null }];
        if (!carried && !isOtsShoulder && actor.faceSteps?.length) {
          actor.faceSteps.forEach((st, si) => {
            const b = from + Math.round(cut.frames * st.atRatio);
            const prevPiece = pieces.at(-1);
            if (b - prevPiece.from < 6 || to - b < 6) { planWarnings.push(`${cutLabel}: faceSteps[${si}] của "${actor.who}" bị bỏ vì mỗi đoạn mặt cần >= 6f`); return; }
            const stepUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === actor.who && u.step === si);
            prevPiece.to = b;
            const pname = `${name}-f${pieces.length}`;
            pieces.push({ from: b, to, use: stepUse, name: pname, layer: layerOf(b, pname), emote: st.emote ?? null, step: st });
          });
        }
        for (const piece of pieces) {
          const placeX = Math.round(x + (piece.use.poseOffsetX ?? 0) * h * (flipX ? -1 : 1));
          commands.push({ op: 'add-character', id: piece.name, asset: piece.use.key, from: piece.from, to: piece.to, placement: { x: placeX, y: actorY, height: h, anchor: 'bottom-center', flipX, z: actorZ } });
          seg.actors.push({ layer: piece.layer, depthKey: effDepth, parallax: S.parallax, ...(angleCustomDepth !== undefined ? { customDepth: angleCustomDepth } : {}) });
        }
        const pieceLayers = pieces.map(pc => pc.layer), alsoLayers = pieceLayers.slice(1);
        const placeX = Math.round(x + (use.poseOffsetX ?? 0) * h * (flipX ? -1 : 1));
        cutActorLayers.push({ layer, layers: pieceLayers, pieces, depth: effDepth, who: actor.who, dimmed: isDimmed, x, placeX, y: actorY, h, z: actorZ, framing, isOtsShoulder, flipX, clipBottom: actor.clipBottom, behindProp: actor.behindProp });
        if (isDimmed && !actor.silhouette) dimLayerIds.push(...pieceLayers);

        const baseTilt = (locked ? 0 : cutAngle === 'dutch-left' ? -4.5 : cutAngle === 'dutch-right' ? 4.5 : 0) + (actor.rotate ?? 0);
        if (baseTilt) {
          for (const pl of pieceLayers) actorTilts.push({ layer: pl, rotation: baseTilt });
        }

        const isActorSpeaking = Boolean(actor.speaking) || (speechWho && actor.who === speechWho);
        if (actor.motion) {
          actorMotions.push({ locked, layer, also: alsoLayers, motion: actor.motion, from, to, flipX, x });
        } else if (isActorSpeaking && !isOtsShoulder) {
          const excited = actor.speaking === 'excited' || speechExcited;
          const mType = excited ? 'talk-excited' : 'talk';
          let activeSpans = null;
          if (effectiveSpeech?.fromQuote && beatQuotedSegs.length) {
            activeSpans = beatQuotedSegs
              .map(seg => spanToAudioFrames(seg.startRatio, seg.endRatio, from, to))
              .filter(([a, b]) => b - a >= 6);
          } else if (effectiveSpeech?.text && beatQuotedSegs.length) {
            const loc = locateQuoteSpan(beat.quote, effectiveSpeech.text);
            if (loc) {
              const [a, b] = spanToAudioFrames(loc.startRatio, loc.endRatio, from, to);
              activeSpans = b - a >= 6 ? [[a, b]] : [];
            }
          } else if (actor.speaking && beatQuotedSegs.length && beatQuotedSegs.reduce((s, seg) => s + (seg.endRatio - seg.startRatio), 0) < 0.92) {
            activeSpans = beatQuotedSegs
              .map(seg => spanToAudioFrames(seg.startRatio, seg.endRatio, from, to))
              .filter(([a, b]) => b - a >= 6);
          }
          if (activeSpans) {
            for (const [spFrom, spTo] of activeSpans) {
              actorMotions.push({ locked, layer, also: alsoLayers, motion: mType, from: spFrom, to: spTo, flipX, x });
            }
          } else {
            actorMotions.push({ locked, layer, also: alsoLayers, motion: mType, from, to, flipX, x });
          }
        }

        if (!carried && actor.emote && !isOtsShoulder) {
          const em = typeof actor.emote === 'string' ? { type: actor.emote } : actor.emote;
          const emFrom = from + Math.min(em.at ?? 0, Math.max(0, cut.frames - 4));
          const emTo = em.frames ? Math.min(to, emFrom + em.frames) : to;
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-emote-${actor.who}`,
            kind: 'emote', layerId: layer, preset: em.type,
            x: px(x), y: py(actorY), height: ps(h), flipX, side: em.side ?? 'auto',
            from: emFrom, to: emTo, z: 9100,
          });
        }
        if (!carried && actor.actionMark && !isOtsShoulder) {
          const am = typeof actor.actionMark === 'string' ? { type: actor.actionMark } : actor.actionMark;
          const amFrames = am.frames ?? cut.frames;
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-actionmark-${actor.who}`,
            kind: 'actionMark', layerId: layer, preset: am.type,
            x: px(x), y: py(actorY), height: ps(h), flipX, side: am.side ?? 'auto',
            from, to: Math.min(to, from + amFrames), z: 9500,
          });
        }
        if (!carried && actor.aura && !isOtsShoulder) {
          const aSpec = typeof actor.aura === 'string' ? { type: actor.aura } : actor.aura;
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-aura-${actor.who}`, kind: 'aura', layerId: layer, preset: aSpec.type, style: aSpec.style ?? 'classic', intensity: aSpec.intensity ?? 1, from, to, x: px(x), y: py(actorY), height: ps(h), z: actorZ - 5 });
        }
        if (!carried && actor.trail && !isOtsShoulder) {
          const tSpec = actor.trail === true ? {} : typeof actor.trail === 'string' ? { color: actor.trail } : actor.trail;
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-trail-${actor.who}`, kind: 'trail', layerId: layer, color: tSpec.color ?? 'cyan', copies: tSpec.copies ?? 3, step: tSpec.step ?? 2, from, to, z: actorZ - 2 });
        }
        if (actor.silhouette && !isOtsShoulder) {
          for (const pl of pieceLayers) silhouetteLayerIds.add(pl);
          pieces.forEach((piece, k) => effects.push({ id: `${plan.id}-${beat.id}-c${ci}-silhouette-${actor.who}${k ? `-f${k}` : ''}`, kind: 'silhouette', layerId: piece.layer, style: actor.silhouette === 'crimson' ? 'crimson' : 'black', from: piece.from, to: piece.to, z: 8060 }));
        }
        // Trục A polish: ambient grade (+ atmospheric depth), contact shadow, idle breathing and pose-pop settle.
        const rawGrade = resolveAmbientGrade(stageGrade, plan.ambientGrade, cut.ambientGrade, actor.ambientGrade);
        const grade = applyDepthAtmosphere(rawGrade, effDepth);
        if (grade) gradeByWho.set(actor.who, grade);
        if (grade && !actor.silhouette) {
          pieces.forEach((piece, k) => polish.push({ id: `${plan.id}-${beat.id}-c${ci}-grade-${actor.who}${k ? `-f${k}` : ''}`, kind: 'actorGrade', layerId: piece.layer, ...grade, from: piece.from, to: piece.to, z: 1 }));
        }
        const wantsShadow = actor.contactShadow ?? cut.contactShadow ?? true;
        if (wantsShadow && framing === 'full' && !actor.silhouette && !isOtsShoulder && !/hologram|全息|ảo ảnh/i.test(use.asset ?? '')) {
          polish.push({ id: `${plan.id}-${beat.id}-c${ci}-shadow-${actor.who}`, kind: 'contactShadow', layerId: layer, x, y: actorY, height: h, opacity: grade?.shadowOpacity ?? 0.3, dimmed: isDimmed, from, to, z: Math.max(2, actorZ - 1) });
        }
        const idleOn = !isOtsShoulder && (actor.idle ?? 'breathe') === 'breathe' && !STRONG_MOTIONS.includes(motionType) && motionType !== 'breathe' && cut.frames >= 12;
        const popAllowed = !isOtsShoulder && (actor.posePop ?? true);
        if (idleOn || popAllowed) {
          const idleParams = idleParamsFor(actor.who);
          pieces.forEach((piece, k) => {
            const popHere = popAllowed && (k === 0 ? (!prevPoseMap.has(actor.who) || prevPoseMap.get(actor.who) !== piece.use.pose) : piece.use.pose !== pieces[k - 1].use.pose);
            if (!idleOn && !popHere) return;
            polish.push({ id: `${plan.id}-${beat.id}-c${ci}-micro-${actor.who}${k ? `-f${k}` : ''}`, kind: 'microMotion', layerId: piece.layer, idle: idleOn, pop: popHere, popFrames: 6, amp: 0.012, ...idleParams, from: piece.from, to: piece.to, z: 1 });
          });
        }
        pieces.forEach((piece, k) => {
          if (!k || !piece.emote) return;
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-emote-${actor.who}-f${k}`, kind: 'emote', layerId: layer, preset: piece.emote, x: px(x), y: py(actorY), height: ps(h), flipX, side: 'auto', from: piece.from, to: Math.min(to, piece.from + 45), z: 9100 });
        });
        prevPoseMap.set(actor.who, pieces.at(-1).use.pose);
        if (!carried && !isOtsShoulder && actor.enter === 'pop-in' && cut.frames >= 12) commands.push({ op: 'pop-in', layerId: layer, from, frames: 8 });
        if (!carried && !isOtsShoulder && actor.enter === 'fade-in' && cut.frames >= 12) commands.push({ op: 'fade', layerId: layer, from, to: from + 10, opacity: [0, 1] });
        if (!carried && !isOtsShoulder && actor.exit === 'fade-out' && cut.frames >= 12) {
          const lastPiece = pieces.at(-1), exitFrom = Math.max(lastPiece.from, to - 10);
          if (to - exitFrom >= 2) commands.push({ op: 'fade', layerId: lastPiece.layer, from: exitFrom, to, opacity: [1, 0] });
        }
        if (!carried && cut.shake && cut.frames >= 12) {
          const sh = typeof cut.shake === 'object' ? cut.shake : {};
          const shFrom = sh.at !== undefined ? from + Math.min(sh.at, cut.frames - 4) : Math.max(from, to - Math.min(20, cut.frames - 2));
          const shTo = sh.frames !== undefined ? Math.min(to, shFrom + sh.frames) : to;
          for (const piece of pieces) {
            const a0 = Math.max(shFrom, piece.from), b0 = Math.min(shTo, piece.to);
            if (b0 - a0 >= 2) commands.push({ op: 'shake', layerId: piece.layer, from: a0, to: b0, amplitude: sh.intensity ?? 14, step: 2 });
          }
        }
        if (!carried) {
          const lastStep = pieces.at(-1).step;
          stageActors.set(actor.who, { actor: lastStep ? { ...actor, pose: lastStep.pose ?? actor.pose, face: lastStep.face ?? actor.face } : actor, use: pieces.at(-1).use, depth: actor.depth ?? 'near', look: actor.look });
          for (const pl of pieceLayers) beatLayerIds.add(pl); actorSet.add(actor.who); lines.push(actor.who + ': ' + use.pose + (use.face ? ' + ' + use.face : '') + (pieces.length > 1 ? ' → ' + pieces.slice(1).map(pc => pc.use.face ?? pc.use.pose).join(' → ') : ''));
        } else {
          for (const pl of pieceLayers) beatLayerIds.add(pl);
        }
      }
      if (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots')) {
        prevCutActors = new Set(effectiveActors.map(e => e.actor.who));
      }

      // Effective props: explicit props + auto-carried stage props (skip carry in solo/reverse closeup shots)
      const explicitProps = cut.props ?? [];
      const seenPropKeys = new Set();
      const effectiveProps = [];
      explicitProps.forEach((p, pi) => {
        const use = (resolved.propUses ?? []).find(u => u.beat === bi && (u.cut ?? 0) === ci && u.index === pi);
        const pKey = p.id ?? `${p.prop}:${p.item ?? 0}`;
        seenPropKeys.add(pKey);
        effectiveProps.push({ p, pi, use, pKey, carried: false });
      });
      if (persistStage && !cut.solo && (locked || (cutAngle !== 'reverse' && cutAngle !== 'ots'))) {
        let carryIdx = explicitProps.length;
        for (const [pKey, saved] of stageProps) {
          if (!seenPropKeys.has(pKey)) {
            effectiveProps.push({ p: saved.p, pi: carryIdx++, use: saved.use, pKey, carried: true });
          }
        }
      }
      const cutPropPlacements = [];
      for (const { p, pi, use, pKey, carried } of effectiveProps) {
        const name = beat.cuts ? `b${bi}c${ci}-prop${pi}` : `b${bi}-prop${pi}`, layer = layerOf(from, name);
        const pMeta = propMetaFor(use?.name, registry);
        const h = p.height ?? pMeta?.defaultHeight ?? 280;
        let x = typeof p.at === 'number' ? p.at : S.slots[p.at ?? 'center'];
        let y = p.y ?? pMeta?.defaultY ?? S.groundY;
        const holder = p.attach ? cutActorLayers.find(a => a.who === p.attach.who && !a.isOtsShoulder) : null;
        if (p.attach) {
          if (!holder) fail(`${cutLabel}: prop "${pKey}" gắn vào ${p.attach.who} nhưng nhân vật này không đứng trong cut`);
          const hu = holder.pieces[0].use;
          const pt = resolveAnchor({ asset: hu.asset, pose: hu.pose, x: holder.x, placeX: holder.placeX, y: holder.y, h: holder.h, flipX: holder.flipX }, p.attach.point);
          if (!pt) fail(`${cutLabel}: pose "${hu.pose}" của ${hu.asset} chưa hiệu chỉnh điểm "${p.attach.point}" trong pose-anchors.json (node visual-editor/pose-anchor-cli.mjs)`);
          if (!pt.calibrated) planWarnings.push(`${cutLabel}: điểm "${p.attach.point}" của ${hu.asset}/${hu.pose} dùng vị trí ước lượng — nên hiệu chỉnh trong pose-anchors.json`);
          x = Math.round(pt.x + (p.attach.dx ?? 0) * (holder.flipX ? -1 : 1));
          y = Math.round(pt.y + (p.attach.dy ?? 0) + ((p.attach.pivot ?? 'center') === 'center' ? h / 2 : 0));
        }
        const propDepth = p.depth ?? holder?.depth ?? 'near';
        const propGrade = p.ambientGrade === false
          ? null
          : (p.attach && p.ambientGrade === undefined && p.depth === undefined)
            ? (gradeByWho.get(p.attach.who) ?? null)
            : applyDepthAtmosphere(resolveAmbientGrade(stageGrade, plan.ambientGrade, cut.ambientGrade, p.ambientGrade), propDepth);
        const hasPropMotion = !carried && Boolean(p.motion && p.motion !== 'none');
        const overlapsActor = cutActorLayers.some(a => Math.abs((a.x ?? 0) - x) < 210);
        const defaultPropZ = p.depth === 'far' ? 92 : p.depth === 'mid' ? 106 : (overlapsActor ? 92 : 150);
        const basePropZ = p.z !== undefined ? p.z : (pMeta?.defaultZ !== undefined ? pMeta.defaultZ : defaultPropZ);
        const propDimmed = !locked && !hasPropMotion && basePropZ < FRONT_PROP_Z && (Boolean(focusSet) || (carried && cut.shot === 'close'));
        const propZ = propDimmed ? Math.min(basePropZ, 90) : basePropZ;
        cutPropPlacements.push({ id: pKey, x, y, h, z: propZ, held: Boolean(p.attach) });
        if (!p.attach) {
          for (const hit of propsOverFeet([cutPropPlacements.at(-1)], cutActorLayers.filter(a => !a.isOtsShoulder))) {
            const key = hit.prop + '>' + hit.who;
            if (!overFeetSeen.has(key)) { overFeetSeen.add(key); planWarnings.push(propOverFeetMessage(cutLabel, hit)); }
          }
        }
        const placement = { x, y, height: h, anchor: 'bottom-center', flipX: !!p.flip, z: propZ };
        if (p.attach) {
          // Child layers: one per pose/face piece of the holder, because a child is only drawn while its parent is.
          holder.pieces.forEach((piece, k) => {
            const id = k ? `${name}-p${k}` : name, childLayer = layerOf(piece.from, id);
            commands.push({ op: 'add-asset', id, asset: use.key, from: piece.from, to: piece.to, placement });
            heldProps.push({ layer: childLayer, holderLayer: piece.layer });
            if (propGrade) polish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-grade${k ? `-p${k}` : ''}`, kind: 'actorGrade', layerId: childLayer, ...propGrade, from: piece.from, to: piece.to, z: 1 });
            beatLayerIds.add(childLayer);
          });
        } else {
          commands.push({ op: 'add-asset', id: name, asset: use.key, from, to, placement });
          seg.actors.push({ layer, depthKey: p.depth ?? (hasPropMotion ? 'near' : 'bg'), parallax: S.parallax });
          if (propGrade) polish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-grade`, kind: 'actorGrade', layerId: layer, ...propGrade, from, to, z: 1 });
          if (p.contactShadow === true) polish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-shadow`, kind: 'contactShadow', layerId: layer, x, y, height: h, opacity: propGrade?.shadowOpacity ?? 0.3, dimmed: propDimmed, from, to, z: Math.max(2, propZ - 1) });
        }
        if (propDimmed) dimLayerIds.push(layer);
        const lastLayer = p.attach ? heldProps.at(-1).layer : layer;
        if (!carried && p.enter === 'pop-in' && cut.frames >= 12) commands.push({ op: 'pop-in', layerId: layer, from, frames: 8 });
        if (!carried && p.enter === 'fade-in' && cut.frames >= 12) commands.push({ op: 'fade', layerId: layer, from, to: from + 10, opacity: [0, 1] });
        if (!carried && p.enter === 'drop-in' && cut.frames >= 10) propEnters.push({ layer, type: 'drop-in', from, to, finalY: y });
        if (hasPropMotion) propMotions.push({ layer, motion: p.motion, from, to, startX: x, startY: y, defaultGroundY: S.groundY });
        if (!carried && p.trail) {
          const tSpec = p.trail === true ? {} : typeof p.trail === 'string' ? { color: p.trail } : p.trail;
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-trail`, kind: 'trail', layerId: layer, color: tSpec.color ?? 'white', copies: tSpec.copies ?? 3, step: tSpec.step ?? 1, from, to, z: Math.max(1, propZ - 2) });
        }
        if (!carried && p.exit === 'fade-out' && cut.frames >= 12) commands.push({ op: 'fade', layerId: lastLayer, from: to - 10, to, opacity: [1, 0] });
        if (!carried) { stageProps.set(pKey, { p, use }); lines.push('prop: ' + use.name); }
        // A held prop exists only as its child layers (added above); its base id may name no layer when the holder's
        // first pose piece starts after the cut does.
        if (!p.attach) beatLayerIds.add(layer);
      }

      // Actor lower-body clipping when seated/standing behind foreground set pieces (table/counter)
      for (const ae of cutActorLayers) {
        if (ae.isOtsShoulder) continue;
        let clipBottomPct = 0;
        if (ae.clipBottom !== undefined) {
          clipBottomPct = Math.min(85, Math.max(0, +(ae.clipBottom * 100).toFixed(2)));
        } else if (ae.behindProp) {
          const bp = typeof ae.behindProp === 'string' ? { prop: ae.behindProp } : ae.behindProp;
          const hitProp = cutPropPlacements.find(cp => cp.id === bp.prop);
          if (!hitProp) {
            planWarnings.push(`${cutLabel}: behindProp "${bp.prop}" của "${ae.who}" không khớp đạo cụ nào trong cut`);
          } else {
            const margin = bp.margin ?? Math.round(hitProp.h * 0.12);
            const surfaceY = hitProp.y - hitProp.h + margin;
            const clippedPx = Math.max(0, ae.y - surfaceY);
            clipBottomPct = Math.min(82, Math.max(0, +((clippedPx / Math.max(1, ae.h)) * 100).toFixed(2)));
          }
        } else {
          for (const cp of cutPropPlacements) {
            if (cp.held || cp.z <= ae.z) continue;
            const halfW = (Number.isFinite(cp.w) ? cp.w : cp.h * 1.2) / 2;
            if (Math.abs(ae.x - cp.x) >= halfW + ae.h * 0.12) continue;
            if (ae.y < cp.y - 10 && ae.y > cp.y - cp.h * 0.72) {
              planWarnings.push(`${cutLabel}: "${ae.who}" đứng sau đạo cụ "${cp.id}" (z ${cp.z} > ${ae.z}) nhưng chân có thể lộ dưới gầm — thêm "behindProp": "${cp.id}" hoặc "clipBottom": 0.25`);
              break;
            }
          }
        }
        if (clipBottomPct > 1) {
          for (const pc of ae.pieces) {
            polish.push({ id: `${plan.id}-${beat.id}-c${ci}-clip-${ae.who}-${pc.name}`, kind: 'actorClip', layerId: pc.layer, clipBottomPct, from: pc.from, to: pc.to, z: 1 });
          }
          for (let si = polish.length - 1; si >= 0; si--) {
            if (polish[si].kind === 'contactShadow' && polish[si].layerId === ae.layer && polish[si].from === from) {
              polish.splice(si, 1);
            }
          }
        }
      }

      if (cut.signatureFx) {
        const sf = typeof cut.signatureFx === 'string' ? { type: cut.signatureFx } : cut.signatureFx;
        const sfMeta = SIGNATURE_FX_PRESETS[sf.type];
        if (sfMeta) {
          const sfFrom = from + Math.min(sf.at ?? 0, Math.max(0, cut.frames - 4));
          const sfTo = sf.frames ? Math.min(to, sfFrom + sf.frames) : to;
          if (sfTo - sfFrom >= 4) {
            const targetWho = sf.who ?? (sfMeta.kind === 'eye' && sf.x === undefined ? (primaryWho ?? speechWho) : null);
            const targetActor = targetWho ? (cutActorLayers.find(a => a.who === targetWho && !a.isOtsShoulder) ?? cutActorLayers.find(a => !a.isOtsShoulder)) : null;
            const sigX = sf.x !== undefined
              ? px(sf.x)
              : targetActor
                ? Math.max(220, Math.min(1700, Math.round(px(targetActor.x))))
                : 960;
            const sigY = sf.y !== undefined
              ? py(sf.y)
              : targetActor
                ? Math.max(180, Math.min(820, Math.round(py(targetActor.y - targetActor.h * 0.78))))
                : 440;
            effects.push({
              id: `${plan.id}-${beat.id}-c${ci}-sigfx-${sf.type}`,
              kind: 'signatureFx',
              preset: sf.type,
              ...(targetWho ? { who: targetWho } : {}),
              intensity: sf.intensity ?? 1,
              x: sigX,
              y: sigY,
              ...(sf.color ? { color: sf.color } : {}),
              ...(sf.text ? { text: sf.text } : {}),
              from: sfFrom,
              to: sfTo,
              z: sf.z ?? 8960,
            });
          }
        }
      }

      for (const [cli, c] of (cut.clips ?? []).entries()) {
        const cFrom = Number.isInteger(c.from) ? Math.max(from, c.from) : from + Math.min(c.at ?? 0, Math.max(0, cut.frames - 4));
        const cTo = Number.isInteger(c.to) ? Math.min(to, c.to) : c.frames ? Math.min(to, cFrom + c.frames) : to;
        if (cTo - cFrom < 4) continue;
        const isGif = /\.(?:gif|webp)$/i.test(c.src);
        const mode = c.mode ?? 'fullscreen';
        const blendMode = c.blendMode ?? (mode === 'overlay' ? 'screen' : 'normal');
        const defaultZ = mode === 'pip' ? 8930 : mode === 'overlay' ? 8750 : 8500;
        effects.push({
          id: c.id ?? `${plan.id}-${beat.id}-c${ci}-clip${cli}`,
          kind: 'mediaClip',
          src: c.src,
          isGif,
          from: cFrom,
          to: cTo,
          startFrom: c.startFrom ?? 0,
          playbackRate: c.playbackRate ?? 1,
          volume: c.volume ?? 0.85,
          muted: c.muted ?? (mode === 'overlay'),
          loop: c.loop ?? false,
          mode,
          side: c.side ?? 'top-right',
          ...(c.width !== undefined ? { width: c.width } : {}),
          ...(c.height !== undefined ? { height: c.height } : {}),
          ...(c.x !== undefined ? { x: c.x } : {}),
          ...(c.y !== undefined ? { y: c.y } : {}),
          fit: c.fit ?? 'cover',
          blendMode,
          opacity: c.opacity ?? 1,
          border: c.border ?? (mode === 'pip'),
          z: c.z ?? defaultZ,
          ...(c.label ? { label: c.label } : {}),
        });
      }

      if (cut.dof || dimLayerIds.length || cut.focusRack || (!locked && (cutAngle === 'reverse' || cutAngle === 'ots'))) {
        const defaultDof = (cutAngle === 'ots' || cutAngle === 'reverse') ? { blur: 4.2, dim: 0.90, shadow: true } : { blur: 2.8, dim: 0.94, shadow: true };
        const dSpec = cut.dof === true || cut.dof === 'soft' ? { blur: 3.5, dim: 0.92, shadow: true } : cut.dof === 'strong' ? { blur: 7, dim: 0.85, shadow: true } : (cut.dof && typeof cut.dof === 'object' ? cut.dof : defaultDof);
        effects.push({
          id: `${plan.id}-${beat.id}-c${ci}-dof`, kind: 'dof',
          bgLayerId: seg.layerId,
          actorLayerIds: cutActorLayers.filter(a => !a.dimmed && a.depth !== 'far' && !silhouetteLayerIds.has(a.layer) && !rackWho.has(a.who)).flatMap(a => a.layers),
          ...(dimLayerIds.length ? { dimLayerIds } : {}),
          ...(cutAngle === 'ots' && !locked ? { dimBlur: 6.2, dimBrightness: 0.44, dimSaturate: 0.65 } : {}),
          blur: dSpec.blur ?? 3.5, dim: dSpec.dim ?? 0.92, shadow: dSpec.shadow ?? true, from, to, z: 8000,
        });
      }
      if (cut.focusRack) {
        const fr = cut.focusRack, layersOf = who => cutActorLayers.filter(a => a.who === who).flatMap(a => a.layers);
        const fromIds = fr.from.flatMap(layersOf), toIds = fr.to.flatMap(layersOf);
        if (!fromIds.length || !toIds.length) {
          planWarnings.push(`${cutLabel}: focusRack bị bỏ vì nhóm ${!fromIds.length ? 'from' : 'to'} không có nhân vật nào đứng trong cut này`);
        } else {
          const rackFrom = from + Math.round(cut.frames * (fr.atRatio ?? 0.5)), rackTo = Math.min(to - 1, rackFrom + (fr.spanFrames ?? 18));
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-focusrack`, kind: 'focusRack', fromLayerIds: fromIds, toLayerIds: toIds, rackFrom, rackTo, blur: 3.6, dim: 0.74, saturate: 0.82, from, to, z: 8001 });
        }
      }
      const fgRaw = cut.foreground === false ? null : cut.foreground !== undefined ? cut.foreground : (FOREGROUND_NAMES.includes(S.foregroundPreset) ? S.foregroundPreset : null);
      if (fgRaw) {
        const fg = typeof fgRaw === 'string' ? { preset: fgRaw } : fgRaw;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-foreground`, kind: 'foreground', preset: fg.preset, opacity: fg.opacity ?? 0.9, bgLayerId: seg.layerId, from, to, z: 8300 });
      }
      if (cut.eyeCut) {
        const ec = cut.eyeCut, entry = cutActorLayers.find(a => a.who === ec.who);
        const eFrom = from + Math.round(cut.frames * (ec.atRatio ?? 0.4)), eTo = Math.min(to, eFrom + (ec.durationFrames ?? 24));
        if (!entry) planWarnings.push(`${cutLabel}: eyeCut bị bỏ vì "${ec.who}" không đứng trong cut này`);
        else if (eTo - eFrom < 12) planWarnings.push(`${cutLabel}: eyeCut bị bỏ vì cut còn quá ngắn (< 12f) sau mốc atRatio`);
        else {
          let eyeLayer = (entry.pieces.find(pc => eFrom >= pc.from && eFrom < pc.to) ?? entry.pieces[0]).layer;
          if (ec.face !== undefined) {
            const eyeUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === ec.who && u.step === 'eye');
            const eyeName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-eye-${ec.who}`;
            commands.push({ op: 'add-character', id: eyeName, asset: eyeUse.key, from: eFrom, to: eTo, placement: { x: entry.placeX ?? entry.x, y: entry.y, height: entry.h, anchor: 'bottom-center', flipX: entry.flipX, z: 1 } });
            eyeLayer = layerOf(eFrom, eyeName);
            hiddenEyeLayers.push(eyeLayer);
          }
          effects.push({ id: `${plan.id}-${beat.id}-c${ci}-eyecut`, kind: 'eyeCut', who: ec.who, layerId: eyeLayer, side: ec.side ?? 'top', style: ec.style ?? 'slash', flipX: entry.flipX, actorX: px(entry.x), ...(gradeByWho.get(ec.who)?.rimLight ? { accent: gradeByWho.get(ec.who).rimLight.replace(/,\s*[\d.]+\)\s*$/, ', 0.95)') } : {}), from: eFrom, to: eTo, z: 8940 });
        }
      }
      if (cut.reactionCorner) {
        const rc = cut.reactionCorner;
        const rcFrom = from + Math.round(cut.frames * (rc.atRatio ?? 0.25));
        const rcTo = Math.min(to, rcFrom + (rc.durationFrames ?? 36));
        if (rcTo - rcFrom < 12) {
          planWarnings.push(`${cutLabel}: reactionCorner bị bỏ vì cut còn quá ngắn (< 12f) sau mốc atRatio`);
        } else {
          const entry = cutActorLayers.find(a => a.who === rc.who && !a.isOtsShoulder);
          const rcUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === rc.who && u.step === 'rc');
          const anchorEntry = cutActorLayers.find(a => a.who === (primaryWho ?? speechWho) && !a.isOtsShoulder) ?? entry;
          const corner = rc.corner ?? ((anchorEntry && px(anchorEntry.x) >= 960) ? 'top-left' : 'top-right');
          const rcFlipX = rc.flipX !== undefined ? rc.flipX : (entry ? entry.flipX : corner.endsWith('right'));
          let rcLayer = null;
          if (rcUse) {
            const rcName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-rc-${rc.who}`;
            commands.push({
              op: 'add-character', id: rcName, asset: rcUse.key, from: rcFrom, to: rcTo,
              placement: { x: entry?.placeX ?? entry?.x ?? 960, y: entry?.y ?? S.groundY, height: entry?.h ?? 750, anchor: 'bottom-center', flipX: Boolean(rcFlipX), z: 1 },
            });
            rcLayer = layerOf(rcFrom, rcName);
            hiddenEyeLayers.push(rcLayer);
          } else if (entry) {
            rcLayer = (entry.pieces.find(pc => rcFrom >= pc.from && rcFrom < pc.to) ?? entry.pieces[0]).layer;
          }
          if (!rcLayer) {
            planWarnings.push(`${cutLabel}: reactionCorner bị bỏ vì không tạo được layer cho "${rc.who}"`);
          } else {
            effects.push({
              id: `${plan.id}-${beat.id}-c${ci}-reactioncorner`,
              kind: 'reactionCorner',
              who: rc.who,
              layerId: rcLayer,
              corner,
              style: rc.style ?? 'comic',
              flipX: Boolean(rcFlipX),
              ...(rc.label?.trim() ? { label: rc.label.trim() } : {}),
              ...(rc.accent ? { accent: rc.accent } : gradeByWho.get(rc.who)?.rimLight ? { accent: gradeByWho.get(rc.who).rimLight.replace(/,\s*[\d.]+\)\s*$/, ', 0.95)') } : {}),
              from: rcFrom,
              to: rcTo,
              z: 8935,
            });
          }
        }
      }
      if (cut.portalGlow) {
        const pg = cut.portalGlow === true ? {} : cut.portalGlow;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-portalglow`, kind: 'portalGlow', x: px(pg.x ?? 960), y: py(pg.y ?? 540), color: pg.color ?? '#38bdf8', size: pg.size ?? 620, opacity: pg.opacity ?? 0.85, from, to, z: 90 });
      }
      for (const [si, sw] of (cut.swarm ? [cut.swarm].flat() : []).entries()) {
        const host = sw.who ? cutActorLayers.find(a => a.who === sw.who && !a.isOtsShoulder) : null;
        if (sw.who && !host) fail(`${cutLabel}: swarm của "${sw.who}" nhưng nhân vật này không đứng trong cut`);
        const body = host ? { x: host.x, y: host.y - host.h * 0.47 } : sw;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-swarm${si || ''}`, kind: 'swarm', mode: sw.mode, x: px(body.x), y: py(body.y), targets: (sw.targets ?? SWARM_EXITS).map(([x, y]) => [px(x), py(y)]), size: (sw.size ?? 1) * (locked ? view.s : 1), ...(sw.count !== undefined ? { count: sw.count } : {}), ...(sw.progress ? { progress: sw.progress } : {}), from, to, z: sw.layer === 'behind' ? 92 : 8380 });
      }
      if (cut.halftone) {
        const ht = cut.halftone === true ? {} : cut.halftone;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-halftone`, kind: 'halftone', opacity: ht.opacity ?? 0.38, from, to, z: 8150 });
      }
      if (cut.mood) {
        const mSpec = typeof cut.mood === 'string' ? { type: cut.mood } : cut.mood;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-mood`, kind: 'mood', preset: mSpec.type, opacity: mSpec.opacity ?? 1, from, to, z: 8200 });
      }
      if (cut.backdrop) {
        const bp = typeof cut.backdrop === 'string' ? { preset: cut.backdrop } : cut.backdrop;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-backdrop`, kind: 'backdrop', preset: bp.preset, from, to, z: 80 });
      }
      if (cut.mangaPanels?.length) {
        cut.mangaPanels.forEach((mp, mi) => {
          const mpFrom = from + Math.round(cut.frames * (mp.atRatio ?? 0));
          const mpTo = mp.durationFrames ? Math.min(to, mpFrom + mp.durationFrames) : to;
          if (mpTo - mpFrom < 6) return;
          const mpUse = resolved.uses.find(u => u.beat === bi && (u.cut ?? 0) === ci && u.who === mp.who && u.step === 'mp' + mi);
          if (!mpUse) return;
          const mpName = `${beat.cuts ? `b${bi}c${ci}` : `b${bi}`}-mp${mi}-${mp.who}`;
          commands.push({ op: 'add-character', id: mpName, asset: mpUse.key, from: mpFrom, to: mpTo, placement: { x: 960, y: 960, height: 750, anchor: 'bottom-center', flipX: Boolean(mp.flipX), z: 1 } });
          const mpLayer = layerOf(mpFrom, mpName);
          hiddenEyeLayers.push(mpLayer);
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-mangapanel-${mi}`, kind: 'mangaPanel', index: mi,
            who: mp.who, layerId: mpLayer, side: mp.side ?? (mi % 2 === 0 ? 'left' : 'right'),
            slant: mp.slant ?? (mi % 2 === 0 ? 7 : -7), backdrop: mp.backdrop ?? (mi % 2 === 0 ? 'speed-blue' : 'speed-crimson'),
            enter: mp.enter ?? (mi % 2 === 0 ? 'slam-left' : 'slam-right'), label: mp.label ?? null, badge: mp.badge ?? null,
            strike: Boolean(mp.strike), flipX: Boolean(mp.flipX), from: mpFrom, to: mpTo, z: 8920 + mi,
          });
        });
      }
      if (cut.hitstop) {
        const hs = cut.hitstop === true ? {} : cut.hitstop;
        const hFrom = from + Math.round(cut.frames * (hs.atRatio ?? 0.25));
        const hFrames = Math.min(hs.frames ?? 3, Math.max(2, to - hFrom - 2));
        if (to - hFrom >= 6) {
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-hitstop`, kind: 'hitstop',
            hitFrom: hFrom, hitFrames: hFrames, zoom: hs.zoom ?? 1.09, flash: hs.flash ?? 'bw', shake: hs.shake ?? 24,
            from: hFrom, to: Math.min(to, hFrom + hFrames + 12), z: 28000,
          });
        }
      }
      if (cut.popText) {
        const pt = typeof cut.popText === 'string' ? { text: cut.popText } : cut.popText;
        const pFrom = from + Math.round(cut.frames * (pt.atRatio ?? 0));
        const pTo = pt.frames ? Math.min(to, pFrom + pt.frames) : to;
        if (pTo - pFrom >= 6) {
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-poptext`, kind: 'popText',
            text: pt.text, subtext: pt.subtext ?? null, color: pt.color ?? 'gold',
            at: pt.at ?? 'top-right', rotate: pt.rotate ?? -6,
            from: pFrom, to: pTo, z: 9600,
          });
        }
      }
      if (cut.lottieFx) {
        const lf = typeof cut.lottieFx === 'string' ? { preset: cut.lottieFx } : cut.lottieFx;
        const lFrom = from + Math.round(cut.frames * (lf.atRatio ?? 0));
        const lTo = Math.min(to, lFrom + (lf.frames ?? 24));
        if (lTo - lFrom >= 6) {
          effects.push({
            id: `${plan.id}-${beat.id}-c${ci}-lottiefx`, kind: 'lottieFx',
            preset: lf.preset ?? 'burst', x: lf.x ?? 960, y: lf.y ?? 480, size: lf.size ?? 720,
            from: lFrom, to: lTo, z: 8750,
          });
        }
      }
      if (cut.lighting) {
        const lg = typeof cut.lighting === 'string' ? { type: cut.lighting } : cut.lighting;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lighting`, kind: 'lighting', preset: lg.type, ...(lg.x !== undefined ? { x: px(lg.x) } : {}), ...(lg.y !== undefined ? { y: py(lg.y) } : {}), ...(lg.radius !== undefined ? { radius: ps(lg.radius) } : {}), ...(lg.color !== undefined ? { color: lg.color } : {}), intensity: lg.intensity ?? 1, ...(lg.darkness !== undefined ? { darkness: lg.darkness } : {}), from, to, z: 8250 });
      }
      if (cut.particles) {
        const pSpec = typeof cut.particles === 'string' ? { type: cut.particles } : cut.particles;
        const pZ = (pSpec.type === 'smoke' || pSpec.type === 'rain') ? 8420 : 8400;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-particles`, kind: 'particles', preset: pSpec.type, ...(pSpec.x !== undefined ? { x: pSpec.x } : {}), ...(pSpec.y !== undefined ? { y: pSpec.y } : {}), opacity: pSpec.opacity ?? 1, from, to, z: pZ });
      }
      if (cut.filmBurn) {
        const fb = cut.filmBurn === true ? { preset: 'warm' } : typeof cut.filmBurn === 'string' ? { preset: cut.filmBurn } : cut.filmBurn;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-filmburn`, kind: 'filmBurn', preset: fb.preset ?? 'warm', opacity: fb.opacity ?? 0.82, from, to, z: 8450 });
      }
      if (cut.lines) {
        const lSpec = typeof cut.lines === 'string' ? { type: cut.lines } : cut.lines;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lines`, kind: 'lines', preset: lSpec.type, color: lSpec.color ?? null, opacity: lSpec.opacity ?? 1, from, to, z: 8500 });
      }
      if (cut.lightning) {
        const ln = cut.lightning === true ? {} : cut.lightning;
        const lnTo = ln.frames ? Math.min(to, from + ln.frames) : to;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-lightning`, kind: 'lightning', x: ln.x ?? 960, color: ln.color ?? '#93c5fd', from, to: lnTo, z: 8600 });
      }
      if (cut.impact) {
        const im = cut.impact === true ? {} : typeof cut.impact === 'string' ? { color: cut.impact } : cut.impact;
        const imFrom = from + Math.min(im.at ?? 0, Math.max(0, cut.frames - 3));
        const imTo = Math.min(to, imFrom + (im.frames ?? 10));
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-impact`, kind: 'impact', x: im.x ?? 960, y: im.y ?? 540, color: im.color ?? 'white', from: imFrom, to: imTo, z: 8700 });
      }
      if (cut.letterbox) {
        const lb = cut.letterbox === true ? {} : cut.letterbox;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-letterbox`, kind: 'letterbox', height: lb.height ?? 8, ...(lb.hold ? { hold: true } : {}), from, to, z: 8800 });
      }
      if (cut.splitPanel) {
        const sp = cut.splitPanel === true ? {} : cut.splitPanel;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-split`, kind: 'splitPanel', slant: sp.slant ?? 9, gutter: sp.gutter ?? 14, ...(sp.jagged ? { jagged: true } : {}), ...(sp.leftTint ? { leftTint: sp.leftTint } : {}), ...(sp.rightTint ? { rightTint: sp.rightTint } : {}), ...(sp.borderColor ? { borderColor: sp.borderColor } : {}), ...(sp.accentColor ? { accentColor: sp.accentColor } : {}), from, to, z: 8850 });
      }
      if (cut.sfxText) {
        const sx = typeof cut.sfxText === 'string' ? { text: cut.sfxText } : cut.sfxText;
        const sxFrom = from + Math.min(sx.start ?? 0, Math.max(0, cut.frames - 4));
        const sxTo = sx.frames ? Math.min(to, sxFrom + sx.frames) : to;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-sfxtext`, kind: 'sfxText', text: sx.text, style: sx.style ?? 'impact', at: sx.at ?? 'top-right', rotate: sx.rotate ?? -8, from: sxFrom, to: sxTo, z: 9200 });
      }
      if (cut.cutTransition) {
        const ct = typeof cut.cutTransition === 'string' ? { type: cut.cutTransition } : cut.cutTransition;
        const ctDur = Math.min(cut.frames, ct.frames ?? CUT_TRANSITION_DEFAULTS[ct.type].frames);
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-cuttrans`, kind: 'cutTransition', preset: ct.type, color: ct.color ?? null, from, to: from + ctDur, z: 8950 });
      }
      if (cut.impactFrame) {
        const imf = cut.impactFrame === true ? {} : typeof cut.impactFrame === 'string' ? { style: cut.impactFrame } : cut.impactFrame;
        const ifFrom = from + Math.min(imf.at ?? 0, Math.max(0, cut.frames - 2));
        const ifTo = Math.min(to, ifFrom + (imf.frames ?? 2));
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-impactframe`, kind: 'impactFrame', style: imf.style ?? 'invert', from: ifFrom, to: ifTo, z: 8960 });
      }
      if (cut.flash) {
        const fSpec = cut.flash === true ? {} : typeof cut.flash === 'string' ? { color: cut.flash } : cut.flash;
        const fFrom = from + Math.min(fSpec.at ?? 0, Math.max(0, cut.frames - 2));
        const fTo = Math.min(to, fFrom + (fSpec.frames ?? 3));
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-flash`, kind: 'flash', color: fSpec.color ?? 'white', from: fFrom, to: fTo, z: 25000 });
      }
      if (cut.slashWave) {
        const sw = typeof cut.slashWave === 'string' ? { style: cut.slashWave } : cut.slashWave;
        const swFrom = from + Math.min(sw.at ?? 0, Math.max(0, cut.frames - 4));
        const swTo = Math.min(to, swFrom + (sw.frames ?? 18));
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-slashwave`, kind: 'slashWave', style: sw.style ?? 'diagonal-slash', color: sw.color ?? 'crimson', x: sw.x ?? 960, y: sw.y ?? 540, ...(sw.angle !== undefined ? { angle: sw.angle } : {}), from: swFrom, to: swTo, z: 8740 });
      }
      if (cut.beatPulse) {
        const bp = cut.beatPulse === true ? {} : typeof cut.beatPulse === 'string' ? { color: cut.beatPulse } : cut.beatPulse;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-beatpulse`, kind: 'beatPulse', color: bp.color ?? 'crimson', interval: bp.interval ?? 15, intensity: bp.intensity ?? 0.85, style: bp.style ?? 'edge-glow', from, to, z: 8360 });
      }
      if (cut.beatPunch) {
        const { hits, ...look } = cut.beatPunch;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-beatpunch`, kind: 'beatPunch', ...look, hits: hits.map(h => Array.isArray(h) ? [from + h[0], h[1]] : [from + h, 1]), from, to, z: 1 });
      }
      if (cut.titleCard) {
        const tc = cut.titleCard;
        const tcFrom = from + Math.min(tc.at ?? 0, Math.max(0, cut.frames - 6));
        const tcTo = tc.frames ? Math.min(to, tcFrom + tc.frames) : to;
        effects.push({ id: `${plan.id}-${beat.id}-c${ci}-titlecard`, kind: 'titleCard', style: tc.style ?? 'hero-title', title: tc.title, ...(tc.subtitle !== undefined ? { subtitle: tc.subtitle } : {}), ...(tc.kicker !== undefined ? { kicker: tc.kicker } : {}), theme: tc.theme ?? 'crimson', ...(tc.side !== undefined ? { side: tc.side } : {}), ...(tc.y !== undefined ? { y: tc.y } : {}), ...(tc.crest !== undefined ? { crest: tc.crest } : {}), from: tcFrom, to: tcTo, z: 9350 });
      }
      const inView = e => e.x > -60 && e.x < 1980;
      const cutStage = {
        ci, from, to, otsShoulderSide, focusSet, cut,
        cutActorLayers: locked ? cutActorLayers.map(a => ({ ...a, x: px(a.x), y: py(a.y), h: ps(a.h) })).filter(inView) : cutActorLayers,
        cutPropPlacements: locked ? cutPropPlacements.map(p => ({ ...p, x: px(p.x), y: py(p.y), h: ps(p.h) })) : cutPropPlacements,
      };
      beatCutStages.push(cutStage);
      if (speechSpec) {
        emitSpeechPanels({
          spec: speechSpec,
          windowFrom: from,
          windowTo: to,
          stages: [cutStage],
          idPrefix: `${plan.id}-${beat.id}-c${ci}`,
          seedBase: bi * 17 + ci * 5,
        });
      } else if (cut.panel) {
        const spec = typeof cut.panel === 'string' ? { text: cut.panel } : cut.panel;
        panels.push({ id: `${plan.id}-${beat.id}-c${ci}-panel`, from, to, title: spec.title ?? null, text: spec.text, side: spec.side ?? 'right', style: spec.style ?? 'system', seed: bi * 17 + ci * 5 + 3 });
      }
      (cut.fx ?? []).forEach((fx, i) => {
        const meta = fxMetaFor(fx.effect, registry);
        if (meta?.scope === 'full-screen' && (cut.actors?.length ?? 0) > 0) {
          planWarnings.push(`beat ${beat.id}: FX "${fx.effect}" là hiệu ứng toàn màn hình (full-screen)${meta.note ? ' — ' + meta.note : ''}`);
        }
        const start = from + Math.min(fx.at ?? 0, cut.frames - 3), end = Math.min(to, start + (fx.frames ?? 10)), name = beat.cuts ? `b${bi}c${ci}-fx${i}` : `b${bi}-fx${i}`;
        const span = end - start, outFrames = Math.max(0, Math.min(6, span - 3)), inFrames = Math.max(0, Math.min(2, span - outFrames - 1));
        const fp = fx.placement, placed = locked && fp ? { ...fp, ...(Number.isFinite(fp.x) ? { x: px(fp.x) } : {}), ...(Number.isFinite(fp.y) ? { y: py(fp.y) } : {}), ...(Number.isFinite(fp.height) ? { height: ps(fp.height) } : {}) } : fp;
        const fxPlacement = fx.layer ? { ...(placed ?? {}), z: fx.layer === 'behind' ? 80 : 200 } : placed;
        commands.push({ op: 'effect', id: name, asset: resolved.effects[fx.effect], from: start, to: end, inFrames, outFrames, ...(fxPlacement ? { placement: fxPlacement } : {}) });
        beatLayerIds.add(layerOf(start, name)); lines.push('fx: ' + fx.effect);
      });
    }
    if (beatSpeechSpec && beatCutStages.length) {
      emitSpeechPanels({
        spec: beatSpeechSpec,
        windowFrom: beatFrom,
        windowTo: beatTo,
        stages: beatCutStages,
        idPrefix: `${plan.id}-${beat.id}`,
        seedBase: bi * 17,
      });
    }

    beats.push({
      id: beat.id, quote: beat.quote, actor: [...actorSet].join(', ') || '(không có nhân vật)', action: beat.action ?? ([...new Set(lines)].join(' · ').slice(0, 1000) || 'cảnh trống'),
      ...(beat.before ? { before: beat.before } : {}), ...(beat.after ? { after: beat.after } : {}), from: beatFrom, to: beatTo, layerIds: [...beatLayerIds], review: { status: 'pending' }
    });
  });

  const built = applyAuthoringOperations(source, { version: 1, revision: 0, layers: {} }, commands, selections);
  const document = built.document; document.beats = { version: 1, items: beats };
  if (plan.transitions) document.transitions = structuredClone(plan.transitions);

  for (const t of actorTilts) {
    const layer = document.layers[t.layer];
    if (layer) {
      layer.base ??= {};
      layer.base.rotation = t.rotation;
    }
  }

  for (const id of hiddenEyeLayers) {
    const layer = document.layers[id];
    if (layer) { layer.base ??= {}; layer.base.opacity = 0; }
  }

  for (const m of actorMotions) {
    for (const id of [m.layer, ...(m.also ?? [])]) {
      const layer = document.layers[id];
      if (layer) applyActorMotion(layer, m.motion, m.from, m.to, m.flipX, m.x, m.locked);
    }
  }

  // Attached props (a held item, blood, a wound) are real children of the character layer: they inherit its walk, tilt,
  // nod and breathing. parentInverse cancels the holder's upright rest placement, which is what the anchor was read from.
  for (const hp of heldProps) {
    const prop = document.layers[hp.layer], holder = document.layers[hp.holderLayer];
    if (!prop || !holder) continue;
    prop.parentId = hp.holderLayer;
    prop.parentInverse = inverse(worldMatrix({ rest: { asset: holder.asset, base: { ...holder.base, rotation: 0 } } }, 'rest', holder.asset.from));
  }

  for (const pe of propEnters) {
    const layer = document.layers[pe.layer];
    if (layer) applyPropEnter(layer, pe);
  }

  for (const pm of propMotions) {
    const layer = document.layers[pm.layer];
    if (layer) applyPropMotion(layer, pm.motion, pm.from, pm.to, pm.startX, pm.startY, pm.defaultGroundY);
  }

  for (const seg of bgSegments) {
    if (!seg.anyCamera) continue;
    const bgLayer = document.layers[seg.layerId];
    const keyMaps = { x: new Map(), y: new Map(), scale: new Map() };
    for (const sp of seg.camSpans) {
      for (const f of ['x', 'y', 'scale']) {
        keyMaps[f].set(sp.from, { frame: sp.from, value: sp.a[f], easing: 'smooth' });
        for (const mk of sp.midKeys ?? []) keyMaps[f].set(mk.frame, { frame: mk.frame, value: mk[f], easing: mk.easing ?? 'ease-out' });
        if (sp.endFrame > sp.from) keyMaps[f].set(sp.endFrame, { frame: sp.endFrame, value: sp.b[f], easing: 'smooth' });
      }
      if (sp.cameraShake && sp.endFrame - sp.from >= 4) {
        const cs = typeof sp.cameraShake === 'object' ? sp.cameraShake : {};
        const shFrom = sp.from + Math.min(cs.at ?? 0, Math.max(0, sp.endFrame - sp.from - 3));
        const shTo = Math.min(sp.endFrame, shFrom + (cs.frames ?? 12));
        const amp = cs.intensity ?? 16, dur = Math.max(1, shTo - shFrom);
        let hitEnd = false;
        for (let f = shFrom; f <= shTo; f += 2) {
          if (f === shTo) hitEnd = true;
          const p = (f - shFrom) / dur;
          const t = sp.endFrame > sp.from ? (f - sp.from) / (sp.endFrame - sp.from) : 0;
          const bx = sp.a.x + (sp.b.x - sp.a.x) * t, by = sp.a.y + (sp.b.y - sp.a.y) * t, bs = Math.max(1.04, sp.a.scale + (sp.b.scale - sp.a.scale) * t);
          const decay = f === shTo ? 0 : Math.pow(1 - p, 1.5);
          const dx = Math.round(Math.sin(p * Math.PI * 10 + 0.9) * amp * decay);
          const dy = Math.round(Math.cos(p * Math.PI * 7.5 + 0.4) * amp * 0.65 * decay);
          const punchScale = +Math.max(bs, Math.min(1.5, bs + 0.03 * decay)).toFixed(4);
          keyMaps.x.set(f, { frame: f, value: bx + dx, easing: 'linear' });
          keyMaps.y.set(f, { frame: f, value: by + dy, easing: 'linear' });
          keyMaps.scale.set(f, { frame: f, value: punchScale, easing: 'linear' });
        }
        if (!hitEnd) {
          const t = sp.endFrame > sp.from ? (shTo - sp.from) / (sp.endFrame - sp.from) : 0;
          const bx = sp.a.x + (sp.b.x - sp.a.x) * t, by = sp.a.y + (sp.b.y - sp.a.y) * t, bs = Math.max(1.04, sp.a.scale + (sp.b.scale - sp.a.scale) * t);
          keyMaps.x.set(shTo, { frame: shTo, value: bx, easing: 'linear' });
          keyMaps.y.set(shTo, { frame: shTo, value: by, easing: 'linear' });
          keyMaps.scale.set(shTo, { frame: shTo, value: +bs.toFixed(4), easing: 'linear' });
        }
      }
    }
    const camKeys = Object.fromEntries(['x', 'y', 'scale'].map(f => [f, [...keyMaps[f].values()].sort((a, b) => a.frame - b.frame)]));
    // flatCamera: every layer follows the camera exactly (no parallax drift between background, props and actors).
    // Angle shots (reverse/ots/hero-low) are framed in screen space: under flatCamera they also get depth 1, and their
    // parentInverse cancels the camera state at the layer's first frame, so they keep their framing yet move with any
    // camera change inside the cut instead of sliding against the background.
    const flat = plan.flatCamera === true || plan.lockedStage === true;
    bgLayer.depth = flat ? 1 : stageFor(seg.name).parallax.bg;
    bgLayer.camera = { enabled: true, base: { x: 0, y: 0, scale: 1 }, keys: camKeys };
    validateParallax(bgLayer);
    for (const { layer, depthKey, parallax, customDepth } of seg.actors) {
      const actorLayer = document.layers[layer];
      if (actorLayer) {
        const from = actorLayer.asset.from;
        actorLayer.parentId = seg.layerId;
        if (flat && customDepth !== undefined) {
          actorLayer.depth = 1;
          actorLayer.parentInverse = inverse(multiply(parallaxMatrix(document.layers, layer, from), worldMatrix(document.layers, seg.layerId, from)));
        } else {
          actorLayer.parentInverse = inverse(worldMatrix(document.layers, seg.layerId, from));
          actorLayer.depth = customDepth ?? (flat ? 1 : parallax[depthKey] ?? 1);
        }
        validateParallax(actorLayer);
      }
    }
  }

  validateDocument(document, duration);
  const subtitleCues = plan.hideSubtitles === true ? [] : (cues.length ? cues : beats).map((entry, bi) => {
    const b = plan.beats[bi];
    const beatSp = typeof b?.speech === 'object' ? b.speech : null;
    const cutSp = (b?.cuts ?? []).map(c => (typeof c.speech === 'object' ? c.speech : null)).find(Boolean) ?? null;
    const spAlias = b?.speaker ?? beatSp?.who ?? (b?.cuts ?? []).find(c => c.speaker)?.speaker ?? cutSp?.who ?? null;
    const castInfo = spAlias ? plan.cast[spAlias] : null;
    const hasQuotedSpeech = extractQuotedDialogueSegments(b?.quote).some(s => s.quoted);
    const speakerName = hasQuotedSpeech ? (beatSp?.title ?? cutSp?.title ?? castInfo?.name ?? null) : null;
    const speakerColor = hasQuotedSpeech ? (beatSp?.color ?? cutSp?.color ?? castInfo?.color ?? null) : null;
    return {
      ...(cues.length ? structuredClone(entry) : { cueId: `${plan.id}-${entry.id}`, from: entry.from, to: entry.to, text: entry.quote }),
      ...(speakerName ? { speakerName } : {}),
      ...(speakerColor ? { speakerColor } : {}),
      ...(b?.highlightColor ? { highlightColor: b.highlightColor } : {}),
    };
  });
  return {
    source: {
      id: plan.id, title: plan.title ?? plan.id, duration, kind: 'created', fps: plan.timing?.fps ?? 30,
      cues: structuredClone(cues),
      subtitleCues,
      ...(plan.captionStyle ? { captionStyle: plan.captionStyle } : {}),
      ...(audioTracks.length ? { audioTracks } : {}),
      ...(panels.length ? { panels } : {}),
      ...(effects.length ? { effects } : {}),
      ...(polish.length ? { polish } : {}),
      shots: flatCuts.map(fc => ({ from: fc.from, to: fc.to, label: fc.beat.cuts ? `${fc.beat.id}.${fc.ci + 1}` : fc.beat.id })),
      scenePlan: { version: PLAN_VERSION, digest: planDigest(plan), timingMode, plan: structuredClone(plan) },
    },
    document,
    warnings: [...built.warnings, ...planWarnings],
    authoringOps: commands.length,
  };
}

/** Both phases with injected catalog, timing resolver, audio presets and prepare function. */
export async function buildScene(plan, { catalog, prepareSelections, prepareAudio, prepareAudioPreset: customAudioPreset, mediaDirectory, stage, registry, translations }) {
  validatePlan(plan);
  const timed = plan.timing ? await resolvePlanTiming(plan, { prepareAudio, ...(mediaDirectory ? { mediaDirectory } : {}) }) : { plan, cues: [], timingMode: 'draft' };
  const audioTracks = await buildAudioTracks(timed.plan, { ...(customAudioPreset ? { prepareAudioPreset: customAudioPreset } : {}), mediaDirectory });
  const resolved = resolvePlan(timed.plan, catalog, { translations, ...(registry ? { registry } : {}) }), selections = {};
  // Bộ chọn tài nguyên nhận tối đa 50 mục mỗi lượt: cảnh nhiều tài nguyên được chia thành nhiều lượt.
  const requestList = Object.entries(resolved.requests);
  for (let i = 0; i < Math.max(1, requestList.length); i += 50) Object.assign(selections, await prepareSelections(Object.fromEntries(requestList.slice(i, i + 50))));
  return { ...compilePlan(timed.plan, resolved, selections, { stage, registry, cues: timed.cues, timingMode: timed.timingMode, audioTracks }), resolved, timingMode: timed.timingMode };
}
