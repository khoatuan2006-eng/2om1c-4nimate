import { valueAt } from '../model.mjs';
import { DEFAULT_STAGE } from './constants.mjs';
import { CAMERA_DRIFT_SAME_SHOT_PX, CAMERA_JUMP_PX, cameraEditReason } from './camera.mjs';

const HALF_WIDTH = 960, HALF_HEIGHT = 540, MARGIN = 8;
export const MAX_FACE_EDGE_ZOOM_OUT = 0.15;
export const LEGACY_FACE_EDGE_NUDGE = 160;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const intersection = (ranges, allowed) => ranges.flatMap(([a, b]) => allowed.flatMap(([c, d]) => {
  const start = Math.max(a, c), end = Math.min(b, d);
  return end < start ? [] : [[start, end]];
}));
const closest = (ranges, target) => ranges.map(([left, right]) => clamp(target, left, right))
  .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
const anywhere = [[-Infinity, Infinity]];

export const grammarCameraJumpLimit = (previous, current) => {
  if (!previous?.locked || !current.locked || cameraEditReason(previous.intent, current.intent)) return Infinity;
  return previous.shot === current.shot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX;
};

export function faceEdgeScaleFloor(shot) {
  const { wide, medium, close } = DEFAULT_STAGE.shots;
  const band = shot === 'close' ? (close + medium) / (2 * close)
    : shot === 'medium' ? (medium + wide) / (2 * medium) : 1;
  return Math.max(band, 1 - MAX_FACE_EDGE_ZOOM_OUT);
}

function cameraSamples(cut) {
  const byFrame = Map.groupBy(cut.faces, mark => mark.frame);
  return Array.from({ length: cut.to - cut.from }, (_, i) => {
    const frame = cut.from + i;
    const { x, y, scale } = cut.track?.enabled ? valueAt(cut.track, frame) : { x: 0, y: 0, scale: 1 };
    return { frame, camera: { x, y, scale }, faces: byFrame.get(frame) ?? [] };
  });
}

// Intersect the set of camera centers that keep the subjects and clear the side edges.
function panRanges(sample, next, affected, eject) {
  const travel = HALF_WIDTH * (next.scale - 1);
  let ranges = [[-travel, travel]];
  for (const face of sample.faces) {
    const { depth, full, core, subject } = face;
    const affectedFace = !subject && affected.has(face.who);
    const initiallyVisible = full.bottom > 0 && full.top < HALF_HEIGHT * 2 && full.right > 0 && full.left < HALF_WIDTH * 2;
    if (!depth || (subject && !initiallyVisible)) continue;
    const originallyOff = core.right <= 0 || core.left >= HALF_WIDTH * 2;
    const box = subject || affectedFace ? face.worldFull : face.worldCore;
    const scale = 1 + (next.scale - 1) * depth;
    const y = value => HALF_HEIGHT + (value - HALF_HEIGHT) * scale - next.y * depth;
    if (subject && full.top >= 0 && full.bottom <= HALF_HEIGHT * 2 &&
        (y(box.top) < -1e-6 || y(box.bottom) > HALF_HEIGHT * 2 + 1e-6)) return [];
    if (y(box.bottom) <= 0 || y(box.top) >= HALF_HEIGHT * 2) continue;
    const x = value => HALF_WIDTH + (value - HALF_WIDTH) * scale;
    const left = x(box.left), right = x(box.right);
    const margin = subject ? 0 : affectedFace ? MARGIN : 0.5;
    const inside = [(right - HALF_WIDTH * 2 + margin) / depth, (left - margin) / depth];
    const outside = [[-Infinity, (left - HALF_WIDTH * 2 - margin) / depth], [(right + margin) / depth, Infinity]];
    const allowed = subject ? [inside]
      : affectedFace ? (eject ? outside : [inside, ...outside])
        : originallyOff ? outside : [inside];
    ranges = intersection(ranges, allowed);
    if (!ranges.length) return [];
  }
  return ranges;
}

function joinTargets(previous, cut, next, fixed, legacy) {
  const limit = (a, b) => {
    if (!a || !b) return Infinity;
    if (!legacy) return grammarCameraJumpLimit(a, b);
    if (a.backgroundLayerId !== b.backgroundLayerId) return Infinity;
    return a.shot === b.shot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX;
  };
  const limitBefore = limit(previous, cut);
  const limitAfter = limit(cut, next);
  const before = previous ? (fixed.get(previous.from)?.at(-1)?.x ?? previous.camera.b.x) : 0;
  const after = next?.camera.a.x ?? 0;
  return [[before - limitBefore, before + limitBefore], [after - limitAfter, after + limitAfter]];
}

function constantTrack(ranges, camera, relative) {
  const values = ranges.reduce((valid, current, i) => {
    const shift = relative ? camera[i].x : 0;
    return intersection(valid, current.map(([from, to]) => [from - shift, to - shift]));
  }, anywhere);
  const aim = relative ? 0 : camera[Math.floor(camera.length / 2)].x;
  const chosen = closest(values, aim);
  return chosen === undefined ? null : camera.map(c => chosen + (relative ? c.x : 0));
}

// If an entrance or preset move makes a single pan infeasible, walk a connected
// sequence of allowed ranges so the face fix itself cannot make a one-frame jump.
function trackAcrossFrames(ranges, camera) {
  const step = i => Math.max(36, Math.abs(camera[i].x - camera[i - 1].x));
  const reachable = ranges.slice();
  for (let i = reachable.length - 1; i > 0; i--) {
    const maxStep = step(i);
    reachable[i - 1] = intersection(reachable[i - 1], reachable[i].map(([a, b]) => [a - maxStep, b + maxStep]));
    if (!reachable[i - 1].length) return null;
  }
  const keys = [closest(reachable[0], camera[0].x)];
  for (let i = 1; i < reachable.length; i++) {
    const prev = keys.at(-1), maxStep = step(i);
    keys.push(closest(intersection(reachable[i], [[prev - maxStep, prev + maxStep]]), camera[i].x));
  }
  return keys.every(Number.isFinite) ? keys : null;
}

function solveFraming(samples, affected, joins, ratio, eject, legacy) {
  const camera = samples.map(({ camera }) => {
    if (ratio === 1) return camera;
    const scale = Math.max(1, camera.scale * ratio);
    const height = HALF_HEIGHT * (scale - 1);
    return { ...camera, scale, y: clamp(camera.y, -height, height) };
  });
  const ranges = samples.map((sample, i) => {
    const ranges = panRanges(sample, camera[i], affected, eject);
    const x = sample.camera.x;
    return legacy ? intersection(ranges, [[x - LEGACY_FACE_EDGE_NUDGE, x + LEGACY_FACE_EDGE_NUDGE]]) : ranges;
  });
  if (ranges.some(range => !range.length)) return null;
  const budgets = legacy ? [joins] : [joins, [joins[0], anywhere[0]], [anywhere[0], joins[1]], [anywhere[0], anywhere[0]]];
  for (const [before, after] of budgets) {
    const candidate = ranges.slice(), last = candidate.length - 1;
    candidate[0] = intersection(candidate[0], [before]);
    candidate[last] = intersection(candidate[last], [after]);
    if (!candidate[0].length || !candidate[last].length) continue;
    const pans = constantTrack(candidate, camera, true) ?? constantTrack(candidate, camera, false) ?? trackAcrossFrames(candidate, camera);
    if (pans) return samples.map((sample, i) => ({ frame: sample.frame, ...camera[i], x: pans[i], easing: 'linear' }));
  }
  return null;
}

export function solveFaceEdgeTracks(cuts, faceEdgeActors, { legacy = false } = {}) {
  const corrections = new Map();
  for (const [i, cut] of cuts.entries()) {
    const affected = faceEdgeActors(cut);
    if (!affected.size) continue;
    const samples = cameraSamples(cut);
    const joins = joinTargets(cuts[i - 1], cut, cuts[i + 1], corrections, legacy);
    const floor = faceEdgeScaleFloor(cut.shot);
    const ratios = [...Array.from({ length: 15 }, (_, n) => 1 - (n + 1) / 100).filter(r => r > floor), floor];
    // An ejection at the authored scale wins even if it needs more pan at the edit.
    // If none exists, try showing the complete face before considering a bounded pull-out.
    const solve = (ratio, eject) => solveFraming(samples, affected, joins, ratio, eject, legacy);
    let keys = solve(1, true) ?? solve(1, false);
    for (const ratio of ratios) {
      if (keys || ratio === 1) break;
      keys = solve(ratio, true) ?? solve(ratio, false);
    }
    if (keys) corrections.set(cut.from, keys);
  }
  return corrections;
}

export function faceEdgeOverrideWarnings(before, after, corrections) {
  return after.flatMap((cut, i) => {
    const previous = after[i - 1], limit = grammarCameraJumpLimit(before[i - 1], before[i]);
    if (!Number.isFinite(limit) || !(corrections.has(previous.from) || corrections.has(cut.from))) return [];
    const jump = Math.abs(previous.camera.b.x - cut.camera.a.x);
    const original = Math.abs(before[i - 1].camera.b.x - before[i].camera.a.x);
    if (jump <= limit + 0.001 || jump <= original + 0.001) return [];
    return [`[CAMERA:FACE_EDGE_C2] ${previous.label} → ${cut.label}: ${jump.toFixed(1)} px, vượt ${(jump - limit).toFixed(1)} px (ngưỡng ${limit} px) để giữ trọn mặt ở mép.`];
  });
}
