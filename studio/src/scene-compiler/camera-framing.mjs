import { valueAt } from '../model.mjs';
import { parallaxMatrix } from '../composition/parallax.mjs';
import { multiply, worldMatrix } from '../composition/scene-graph.mjs';
import { expandBeatCuts } from './beats.mjs';
import { CAMERA_DRIFT_SAME_SHOT_PX, CAMERA_JUMP_PX, cameraGrammarOn, facesInCamera } from './camera.mjs';
import { LEGACY_FACE_EDGE_NUDGE } from './camera-face-solver.mjs';
import { beatSpeech, cutSpeech } from './dialogue.mjs';

const WIDTH = 1920, HEIGHT = 1080;
const MARGIN = 8;
const FACE_INSET = 1 / 6; // Ignore the fringe of a face overlay, which can include hair and transparent padding.
const CHEEK_PADDING = 0.8; // Expression overlays may cover only the inner face; reserve room for cheeks and bandages.

export const faceEdgeFramingOn = plan => plan.stage?.continuity === 'episode' || plan.stage?.placement === 'depth' || cameraGrammarOn(plan);

function bounds(matrix, { left, top, width, height }) {
  const [a, b, c, d, x, y] = matrix;
  const corners = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]];
  const xs = corners.map(([px, py]) => a * px + c * py + x);
  const ys = corners.map(([px, py]) => b * px + d * py + y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function subjects(beat, cut, framing) {
  const speech = cutSpeech(cut, beatSpeech(beat)).speechWho;
  if (framing && (cut.focus || speech)) return [...[cut.focus ?? []].flat(), speech].filter(Boolean);
  if (cut.focusProp) return [];
  const primary = speech ?? cut.actors[0]?.who;
  return [cut.focus ?? primary].flat().filter(Boolean);
}

/** Read actual face parts on the solved layers. Inspect every frame so a pose or move can't enter the edge between keys. */
export function cameraFaceSamples(plan, result) {
  const { document: { layers }, stageIR } = result;
  const grammar = cameraGrammarOn(plan);
  const framing = faceEdgeFramingOn(plan);
  const authored = plan.beats.flatMap(beat => expandBeatCuts(beat).map(cut => ({ beat, cut })));
  return stageIR.cuts.map((cut, index) => {
    const { beat, cut: spec } = authored[index];
    const protectedWho = new Set(subjects(beat, spec, framing));
    const faces = [];
    if (['medium', 'close'].includes(cut.shot) && (protectedWho.size || spec.focusProp)) {
      for (const actor of cut.actors) for (const piece of actor.pieces) {
        const layer = layers[piece.layerId], { asset } = layer;
        const subject = protectedWho.has(actor.who);
        const overlay = asset.parts?.[1];
        const face = overlay ?? { left: asset.width / 4, top: 0, width: asset.width / 2, height: asset.height / 3 };
        const core = { ...face, left: face.left + face.width * FACE_INSET, width: face.width * (1 - 2 * FACE_INSET) };
        const pad = overlay ? overlay.width * CHEEK_PADDING : 0;
        const left = Math.max(0, face.left - pad);
        const fullFace = { ...face, left, width: Math.min(asset.width, face.left + face.width + pad) - left };
        const depth = layer.depth ?? 0;
        for (let frame = piece.from; frame < piece.to; frame++) {
          if (valueAt(layer, frame).opacity <= 0.001) continue;
          const world = worldMatrix(layers, piece.layerId, frame);
          const matrix = multiply(parallaxMatrix(layers, piece.layerId, frame), world);
          const full = bounds(matrix, fullFace);
          if (!grammar && (full.bottom <= 0 || full.top >= HEIGHT)) continue;
          faces.push({ who: actor.who, subject, frame, full, core: bounds(matrix, core), depth,
            ...(framing ? { worldFull: bounds(world, fullFace), worldCore: bounds(world, core) } : {}),
          });
        }
      }
    }
    const sample = { ...cut, faces, shake: Boolean(spec.cameraShake), label: result.source.shots[index].label };
    if (!framing) return sample;
    const speech = cutSpeech(spec, beatSpeech(beat));
    return { ...sample, track: layers[cut.backgroundLayerId]?.camera, locked: plan.lockedStage === true && !spec.solo, intent: {
      background: cut.backgroundLayerId, angle: cut.angle, focus: spec.focus, focusProp: spec.focusProp,
      speaker: speech.speechWho, propSpeaker: speech.effectiveSpeech?.prop, solo: spec.solo, actors: spec.actors,
      transition: spec.cutTransition ?? (spec.index === 0 ? beat.cutTransition : undefined), mood: spec.mood, cameraSpec: spec.camera,
      visibleFaces: facesInCamera(cut.actors.map(actor => [actor.who, actor.x, actor.y, actor.h]), cut.camera.b),
    } };
  });
}

function faceClass(box, delta = 0, margin = 0) {
  const left = box.left - delta, right = box.right - delta;
  if (right <= -margin || left >= WIDTH + margin) return 'off';
  if (left >= margin && right <= WIDTH - margin) return 'in';
  return 'edge';
}

export function partialFaces(cut) {
  return new Set(edgeFaces(cut, false).map(face => face.who));
}

function edgeFaces(cut, includeSubjects) {
  return cut.faces.filter(face => (includeSubjects || !face.subject) && face.full.bottom > 0 && face.full.top < HEIGHT &&
    faceClass(face.core) === 'edge');
}

export function cameraFaceEdgeActors(cut) {
  return new Set(edgeFaces(cut, true).map(face => face.who));
}

export function cameraFaceEdgeDiagnostics(scene, cuts, grammar) {
  return cuts.flatMap(cut => [...Map.groupBy(edgeFaces(cut, grammar), face => face.who)].map(([who, marks]) => ({
    code: 'FACE_EDGE_CUT', severity: 'warning', reason: 'NO_LEGAL_FRAMING', keptOriginal: true,
    scene, cut: cut.label, beatId: cut.beatId, cutIndex: cut.cutIndex, who, subject: marks[0].subject,
    firstFrame: Math.min(...marks.map(mark => mark.frame)), lastFrame: Math.max(...marks.map(mark => mark.frame)),
  })));
}

function withinCameraLimits(cut, delta) {
  return [cut.camera.a, ...cut.camera.midKeys, cut.camera.b].every(key => {
    const margin = cut.shake ? 24 : 0;
    return Math.abs(key.x + delta) <= Math.max(0, Math.floor(WIDTH / 2 * (key.scale - 1)) - margin);
  });
}

function c2Joint(a, b, offsets) {
  if (!a || !b || a.backgroundLayerId !== b.backgroundLayerId) return true;
  const limit = a.shot === b.shot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX;
  return Math.abs(a.camera.b.x + (offsets.get(a.from) ?? 0) - b.camera.a.x - (offsets.get(b.from) ?? 0)) <= limit;
}

/** Find the smallest legal constant pan. Protect camera joins on both sides and keep the authored subject. */
export function proposeFaceEdgePans(cuts) {
  const offsets = new Map();
  for (const [i, cut] of cuts.entries()) {
    const affected = partialFaces(cut);
    if (!affected.size) continue;
    const legal = (delta, eject) => {
      if (!withinCameraLimits(cut, delta)) return false;
      offsets.set(cut.from, delta);
      if (!c2Joint(cuts[i - 1], cut, offsets) || !c2Joint(cut, cuts[i + 1], offsets)) return false;
      const resolvedSides = new Map();
      for (const face of cut.faces) {
        const x = delta * face.depth;
        if (face.subject && faceClass(face.full) === 'in' && faceClass(face.full, x) !== 'in') return false;
        if (face.subject) continue;
        if (!affected.has(face.who)) {
          if (faceClass(face.core, x) === 'edge') return false;
          continue;
        }
        const side = faceClass(face.full, x, MARGIN);
        if (side === 'edge' || (eject && side !== 'off') ||
            (resolvedSides.has(face.who) && resolvedSides.get(face.who) !== side)) return false;
        resolvedSides.set(face.who, side);
      }
      return true;
    };
    let found = false;
    for (const eject of [true, false]) {
      for (let step = 1; step <= LEGACY_FACE_EDGE_NUDGE && !found; step++) found = legal(step, eject) || legal(-step, eject);
    }
    if (!found) offsets.delete(cut.from);
  }
  return offsets;
}

/** Recheck solved camera and depth geometry after recompilation. Keep the original framing if a proposal fails. */
export function invalidFaceEdgePans(original, revised, offsets) {
  const baseline = original.map(partialFaces);
  const invalid = new Set(), finalCamera = new Map();
  for (const [i, cut] of revised.entries()) {
    const issues = partialFaces(cut);
    if (offsets.has(cut.from)) {
      const stillClipped = cut.faces.some(face => baseline[i].has(face.who) && faceClass(face.full) === 'edge');
      const subjectsInFrame = new Set(original[i].faces.filter(face => face.subject && faceClass(face.full) === 'in')
        .map(face => `${face.who}:${face.frame}`));
      const cutSubject = cut.faces.some(face => face.subject && subjectsInFrame.has(`${face.who}:${face.frame}`) && faceClass(face.full) !== 'in');
      if (issues.size || stillClipped || cutSubject || !withinCameraLimits(cut, 0) ||
          !c2Joint(revised[i - 1], cut, finalCamera) || !c2Joint(cut, revised[i + 1], finalCamera)) invalid.add(cut.from);
    }
    if ([...issues].some(who => !baseline[i].has(who)) && !offsets.has(cut.from)) {
      // A locked transition may blend into the next cut. If that adds a new defect, drop its source pan.
      const previous = revised[i - 1];
      if (previous && offsets.has(previous.from)) invalid.add(previous.from);
    }
  }
  return invalid;
}

export function faceEdgeWarnings(cuts, grammar = false) {
  return cuts.flatMap(cut => [...(grammar ? cameraFaceEdgeActors(cut) : partialFaces(cut))].map(who =>
    `[CRITIC:FACE_EDGE_CUT] ${cut.label}: mặt "${who}" nằm một phần ở mép khung. ${grammar
      ? 'Chưa có khung hợp lệ giữ trọn mặt và chủ thể.'
      : 'Giữ khung vì chưa có vị trí thỏa bố cục và C2.'}`));
}
