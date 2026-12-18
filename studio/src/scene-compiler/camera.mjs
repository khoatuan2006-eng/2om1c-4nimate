// Camera framing, preset parsing, and camera keyframe span compilation.
import { steppedJitter } from '../composition/fx-presets.mjs';
import { valueAt } from '../model.mjs';
import { CAMERA_PRESETS, Z } from './constants.mjs';
import { characterMetaFor } from '../../../assets/src/semantic-catalog.mjs';

const fail = message => { throw Error('Kế hoạch cảnh: ' + message); };
const keys = (object, allowed, where) => { for (const key of Object.keys(object)) if (!allowed.includes(key)) fail(where + ' có trường lạ: ' + key); };

export function parseCamera(cam, where) {
  if (cam === undefined || cam === null) return null;
  if (typeof cam === 'string') {
    if (!CAMERA_PRESETS.includes(cam)) fail(where + ': camera phải thuộc ' + CAMERA_PRESETS.join('/'));
    return { type: cam, intensity: 1 };
  }
  if (typeof cam === 'object' && !Array.isArray(cam)) {
    keys(cam, ['type', 'intensity'], where + '.camera');
    if (!CAMERA_PRESETS.includes(cam.type)) fail(where + ': camera.type phải thuộc ' + CAMERA_PRESETS.join('/'));
    const intensity = cam.intensity ?? 1;
    if (!Number.isFinite(intensity) || intensity <= 0 || intensity > 3) fail(where + ': camera.intensity cần trong (0, 3]');
    return { type: cam.type, intensity };
  }
  fail(where + ': camera không hợp lệ');
}

/**
 * lockedStage: cast, props and background keep one size and place per location; shot size is made by the camera over the
 * whole frame. Returns {X, Y, tx, ty, scale}: world point (X, Y) is brought to screen point (tx, ty) at that scale.
 */
/**
 * A bystander whose face would sit half on a frame edge in a close shot (layout probe L2) is pushed fully out instead:
 * returns a horizontal shift (≤ maxShift px) for the screen anchor, 0 when nobody is cut.
 */
/** Half a face's width as a fraction of figure height: the face layer's own box when its art is wider than the default
 * 0.12 (big-headed figures, face art drawn on a wide sheet), so a bystander's face is never left half on a frame edge. */
export const faceHalfRatio = sel => {
  const f = sel?.parts?.length > 1 ? sel.parts.at(-1) : null;
  return f && sel.height > 0 ? Math.max(0.12, Math.min(0.25, f.width / 2 / sel.height)) : 0.12;
};

export function edgeFaceNudge({ X, tx, scale, others = [], maxShift = 140 }) {
  let shift = 0;
  for (const e of others) {
    if (!Number.isFinite(e.x) || !Number.isFinite(e.h)) continue;
    const sx = tx + shift + scale * (e.x - X), w = e.h * (e.face ?? 0.12) * scale;
    if (sx > -w && sx < w) shift -= sx + w;                     // left edge: push out to the left
    else if (sx > 1920 - w && sx < 1920 + w) shift += 1920 + w - sx; // right edge: push out to the right
  }
  return Math.abs(shift) <= maxShift ? Math.round(shift) : 0;
}

export function lockedFraming({ shot = 'medium', angle = 'standard', entities, targets, prop = null, setXs = [], targetFraming = false }) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const list = targets.length ? targets : entities, xs = list.map(e => e.x);
  const span = xs.length ? Math.max(...xs) - Math.min(...xs) : 0, midX = xs.length ? (Math.max(...xs) + Math.min(...xs)) / 2 : 960;
  // Explicit focusProp: close on a kneeling figure / set piece, but wide enough that cast standing beside it keep their heads.
  if (prop?.focus && shot === 'close') return { X: prop.x, Y: prop.h < 600 ? prop.y - prop.h * 0.72 : prop.y - prop.h * 0.5, tx: 960, ty: prop.h < 600 ? 400 : 540, scale: prop.h <= 800 ? 1.6 : 1.45 };
  if (prop) return { X: prop.x, Y: prop.y - prop.h * 0.72, tx: 960, ty: 400, scale: shot === 'wide' ? 1 : shot === 'close' ? 1.45 : 1.25 };
  if (!list.length || (shot === 'wide' && angle === 'standard')) return { X: 960, Y: 540, tx: 960, ty: 540, scale: 1 };
  const h = Math.max(...list.map(e => e.h)), top = Math.min(...list.map(e => e.y - e.h));
  const ex = entities.map(e => e.x), castW = Math.max(...ex) - Math.min(...ex), castX = (Math.max(...ex) + Math.min(...ex)) / 2;
  if (angle === 'ots' && entities.length > 1 && !targetFraming) return { X: castX, Y: top + h * 0.3, tx: 960, ty: 430, scale: clamp(1500 / (castW + 420), 1.15, 1.5) };
  if (shot === 'close' || angle === 'reverse') {
    const scale = clamp(Math.min(1060 / h, 1560 / (span + 420)), targetFraming ? 1 : 1.45, 2.2);
    // Leave looking room in front of a single face; bubbles use that space too.
    let tx = list.length > 1 ? 960 : list[0].look === 'left' ? 1080 : list[0].look === 'right' ? 840 : 960;
    tx += edgeFaceNudge({ X: midX, tx, scale: Math.min(MAX_CAMERA_SCALE, scale), others: entities.filter(e => !list.includes(e)) });
    return { X: midX, Y: top + h * 0.22, tx, ty: 380, scale };
  }
  if (targetFraming && targets.length) {
    const scale = clamp(Math.min(1050 / h, 1600 / (span + Math.max(330, h * 0.5))), 1, angle === 'hero-low' ? 1.55 : 1.42);
    const lead = list.length === 1 ? (list[0].look === 'left' ? 85 : list[0].look === 'right' ? -85 : 0) : 0;
    return { X: midX, Y: top + h * 0.32, tx: 960 + lead, ty: 460, scale };
  }
  // Medium = Douyin waist-up / 70-85% height framing so characters and expressions fill the screen.
  const feet = Math.max(...entities.map(e => e.y)), eh = Math.max(...entities.map(e => e.h));
  const ax = [...ex, ...setXs]; // big set creatures/props (a caged beast) belong to the master framing too
  // a cast spread wide would leave the outer faces on the frame edge at the Douyin scale: pull back just enough that
  // every face is fully in frame (never past a wide); a tight group keeps 1.42
  const faceSpan = Math.max(...entities.map(e => e.x + e.h * (e.face ?? 0.12))) - Math.min(...entities.map(e => e.x - e.h * (e.face ?? 0.12)));
  const fit = entities.length > 1 ? (1920 - 2 * MEDIUM_FACE_MARGIN) / faceSpan : Infinity;
  // faces: frameSpan keeps them in frame on every key of a camera move (push-in, whip, pan) laid over this framing
  const faces = entities.length > 1 ? entities.map(e => ({ x: e.x, half: e.h * (e.face ?? 0.12) })) : undefined;
  return { X: (Math.max(...ax) + Math.min(...ax)) / 2, Y: feet - eh * 0.66, tx: 960, ty: 470, scale: Math.max(1, Math.min(angle === 'hero-low' ? 1.55 : 1.42, fit)), ...(faces ? { faces } : {}) };
}

/** Room kept between an outer face and the frame edge in a group medium (the head outline runs past the features). */
export const MEDIUM_FACE_MARGIN = 100;
/** Studio's camera validator accepts scale 1..2; a close shot plus push-in must stay inside it. */
export const MAX_CAMERA_SCALE = 2;
export const CAMERA_JUMP_PX = 250;
export const CAMERA_DRIFT_SAME_SHOT_PX = 120;
export const cameraGrammarOn = plan => plan.stage?.camera === 'grammar';

/** Static camera that frameSpan renders for a lockedFraming at its own scale: {x, scale}, x kept inside the set. */
export function framedCamera(fr) {
  const scale = +Math.min(MAX_CAMERA_SCALE, Math.max(1, fr.scale)).toFixed(4), m = Math.floor(960 * (scale - 1));
  return { scale, x: Math.max(-m, Math.min(m, Math.round(960 + scale * (fr.X - 960) - fr.tx))) };
}
/** Screen x of a world x under a locked-stage camera {x, scale}. */
export const cameraScreenX = (camera, x) => 960 + camera.scale * (x - 960) - camera.x;
/**
 * [C2] How far the cut moves what the eye is on: same size, the whole frame slides (|Δx|); new size, the subject of the
 * tighter shot (its framing centre X) moves on screen. previous = {x, scale, X}.
 */
export function eyeTraceJump(camera, X, previous, sameShot) {
  if (sameShot) return Math.round(Math.abs(camera.x - previous.x));
  const poi = camera.scale >= previous.scale ? X : previous.X ?? X;
  return Math.round(Math.abs(cameraScreenX(camera, poi) - cameraScreenX(previous, poi)));
}
const EYE_SLACK = 0.9;
/**
 * [C2] Eye trace (Murch): on one locked stage, a cut with no reason to re-frame (shot/reverse-shot, insert, solo, new
 * subject, transition) keeps the point of interest where the viewer's eye already is — a cut-in lands the subject near
 * where it stood in the wider shot instead of snapping it to the centre, so the cast reads as anchored. Moves only the
 * screen anchor (tx), never the scale, and only as far as a lone subject keeps its looking room (rule-of-thirds band on
 * the side it faces) and a group stays in frame; when both cannot hold it gets as close as it can.
 * previous = {x, scale, X} (last camera and its framing centre), or null for a cut that may re-frame (new subject, first
 * cut on the set): it then keeps only the master anchor. list = who the framing must keep; look = lone subject's gaze.
 */
export function keepEyeTrace(fr, previous, { sameShot = false, list = [], look, others = [] } = {}) {
  const camera = framedCamera(fr);
  const s = camera.scale, m = Math.floor(960 * (s - 1)), k = x => 960 + s * (x - 960);
  let eye = [-Infinity, Infinity];
  if (previous) {
    const poi = s >= previous.scale ? fr.X : previous.X ?? fr.X;
    const slack = (sameShot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX) * EYE_SLACK;
    const centre = sameShot ? previous.x : k(poi) - cameraScreenX(previous, poi);
    eye = [centre - slack, centre + slack];
  }
  // the master anchor ("cận cùng một phía"): the framing centre stays near where it stands in the wide, so a close keeps
  // its person on their own side of the screen and a chain of cuts never drifts far from what the next wide shows
  const L = CAMERA_JUMP_PX * EYE_SLACK, home = [k(fr.X) - fr.X - L, k(fr.X) - fr.X + L];
  const inside = (r, x) => x >= r[0] && x <= r[1];
  if (inside(eye, camera.x) && inside(home, camera.x)) return { fr, camera };
  // where the framed people may sit: a lone face keeps looking room (soft: rule-of-thirds band on the side it faces;
  // hard: never within 300px of an edge), a group stays in frame
  const xs = list.map(e => e.x).filter(Number.isFinite), lone = xs.length === 1;
  const span = ([lo, hi]) => xs.length ? [k(Math.max(...xs)) - hi, k(Math.min(...xs)) - lo] : [-Infinity, Infinity];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
  const room = meet([-m, m], span(lone ? [300, 1620] : [150, 1770]));
  if (room[0] > room[1]) return { fr, camera };
  const band = span(lone ? (look === 'right' ? [480, 1100] : look === 'left' ? [820, 1440] : [560, 1360]) : [150, 1770]);
  // a bystander's face never sits half on a frame edge (layout probe L2): fully in or fully out
  const faces = others.filter(e => Number.isFinite(e.x) && Number.isFinite(e.h)).map(e => ({ at: k(e.x), w: e.h * (e.face ?? 0.12) * s }));
  const halfFace = x => faces.some(({ at, w }) => { const sx = at - x; return (sx > -w && sx < w) || (sx > 1920 - w && sx < 1920 + w); });
  const dist = (r, x) => x < r[0] ? r[0] - x : x > r[1] ? x - r[1] : 0;
  const clip = x => Math.round(Math.max(room[0], Math.min(room[1], x)));
  const edges = [eye, home, band, meet(eye, home), meet(eye, band), meet(meet(eye, home), band)].flatMap(r => r[0] <= r[1] ? r : []);
  const candidates = [camera.x, ...edges, ...faces.flatMap(({ at, w }) => [at - w - 1, at + w + 1, at - 1920 + w + 1, at - 1920 - w - 1])].filter(Number.isFinite).map(clip);
  // a real jump (past the C2 limit) is worst, then a half face, then the rest of the eye-trace slack, the looking room, the master
  const over = (CAMERA_JUMP_PX - CAMERA_JUMP_PX * EYE_SLACK) * (sameShot ? CAMERA_DRIFT_SAME_SHOT_PX / CAMERA_JUMP_PX : 1);
  const score = x => [dist(eye, x) > over ? 1 : 0, halfFace(x) ? 1 : 0, dist(eye, x), dist(band, x), dist(home, x), Math.abs(x - camera.x)];
  const better = (a, b) => { for (let n = 0; n < a.length; n++) if (Math.abs(a[n] - b[n]) > 0.5) return a[n] < b[n]; return false; };
  let x = camera.x, best = score(x);
  for (const c of candidates) { const sc = score(c); if (better(sc, best)) { x = c; best = sc; } }
  if (x === camera.x) return { fr, camera };
  return { fr: { ...fr, tx: k(fr.X) - x }, camera: { scale: s, x } };
}

const byIntent = edit => [edit.focus ?? edit.speaker ?? []].flat();
const cameraType = spec => spec?.type ?? spec;
const shotReverse = angle => angle === 'ots' || angle === 'reverse';
const stylizedAngle = angle => ['dutch-left', 'dutch-right', 'hero-low'].includes(angle);
const isFlashback = mood => mood === 'flashback' || mood === 'flashback-cold';
const halfFaceWidth = height => Math.min(120, height * 0.15);

export function facesInCamera(marks, camera) {
  return marks.filter(([, x, , h]) => {
    const middle = 960 + camera.scale * (x - 960) - camera.x;
    const half = camera.scale * halfFaceWidth(h);
    return middle + half > 0 && middle - half < 1920;
  }).map(([who]) => who);
}

/** An authored reason to start a new framing, shared by the compiler and the camera audit. */
export function cameraEditReason(previous, current) {
  if (!previous || previous.background !== current.background) return 'location';
  if (current.transition || isFlashback(previous.mood) !== isFlashback(current.mood)) return 'transition';
  if (shotReverse(previous.angle) || shotReverse(current.angle) ||
      (previous.angle !== current.angle && (stylizedAngle(previous.angle) || stylizedAngle(current.angle)))) return 'angle';
  if (previous.focusProp || current.focusProp || previous.propSpeaker || current.propSpeaker) return 'insert';
  if (previous.solo || current.solo) return 'solo';
  const oldSubjects = byIntent(previous), newSubjects = byIntent(current);
  if (oldSubjects.length && newSubjects.length && !newSubjects.some(who => oldSubjects.includes(who))) return 'subject';
  const previousFaces = previous.visibleFaces ?? (previous.who && previous.camera ? facesInCamera(previous.who, previous.camera.b) : null);
  if (previousFaces && oldSubjects.length && Array.isArray(current.focus) &&
      newSubjects.some(who => !oldSubjects.includes(who) && !previousFaces.includes(who))) return 'reveal';
  if ([previous.cameraSpec, current.cameraSpec].some(spec => /^(?:whip|pan)-(?:left|right)$/.test(cameraType(spec) ?? ''))) return 'pan';
  const travelling = (current.actors ?? []).some(actor => newSubjects.includes(actor.who) && (
    actor.enter || (actor.path && Math.abs(actor.path.at(-1).x - actor.path[0].x) >= 160) ||
    [actor.motion ?? []].flat().some(motion => /^(?:dash|run|walk-in|slide-in|leap-out)-(?:left|right)$/.test(cameraType(motion) ?? ''))
  ));
  return travelling ? 'movement' : null;
}

/** Limit the sideways edit, then reach the intended framing without flattening its camera preset. */
export function limitGrammarCameraCut(span, previous, sameShot, margin = 0, subjects = []) {
  if (!previous) return span;
  const limit = sameShot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX;
  const { a: target } = span;
  const dx = target.x - previous.x;
  if (Math.abs(dx) <= limit) return span;
  const x = previous.x + Math.sign(dx) * limit;
  // A pull-out needs temporary overscan. Check the opposite constraint too, so a smoother edit can't start off-subject.
  const minScale = 1 + (Math.abs(x) + margin) / 960;
  let maxScale = MAX_CAMERA_SCALE;
  for (const subject of subjects) {
    const halfFace = halfFaceWidth(subject.h), relative = subject.x - 960;
    const left = halfFace - relative, right = halfFace + relative;
    if (left > 0) maxScale = Math.min(maxScale, (920 - x) / left);
    if (right > 0) maxScale = Math.min(maxScale, (920 + x) / right);
  }
  if (minScale > maxScale) return span;
  const scale = Math.max(minScale, Math.min(target.scale, maxScale));
  const yLimit = Math.max(0, 540 * (scale - 1) - margin);
  const a = { ...target, x, y: Math.max(-yLimit, Math.min(yLimit, target.y)), scale };
  const settle = Math.min(span.from + 12, span.midKeys[0]?.frame ?? Infinity, span.endFrame);
  if (span.endFrame === span.from) return { ...span, a, b: a };
  if (settle === span.endFrame || settle === span.midKeys[0]?.frame) return { ...span, a };
  const ratio = (settle - span.from) / (span.endFrame - span.from);
  const mark = Object.fromEntries(['x', 'y', 'scale'].map(key => [key, target[key] + (span.b[key] - target[key]) * ratio]));
  return { ...span, a, midKeys: [{ frame: settle, ...mark, easing: 'smooth' }, ...span.midKeys] };
}

export const MAX_CAMERA_GRAMMAR_SHAKE_PX = 24;
export const CAMERA_GRAMMAR_SHAKE_GAP_FRAMES = 3;
const fxSpec = value => value && typeof value === 'object' ? value : {};

/** Each authored source requests a window on the same camera shake track. */
export function cameraShakeWindows(cut, from, endFrame) {
  const windows = [];
  const add = (start, length, amp) => {
    const first = Math.max(from, Math.round(start));
    const end = Math.min(endFrame, Math.round(start + length));
    if (end > first && Number.isFinite(amp) && amp > 0) windows.push({ from: first, to: end, amp });
  };
  if (cut.cameraShake && endFrame - from >= 4) {
    const shake = fxSpec(cut.cameraShake);
    add(from + Math.min(shake.at ?? 0, Math.max(0, endFrame - from - 3)), shake.frames ?? 12, shake.intensity ?? 16);
  }
  if (cut.hitstop) {
    const hs = fxSpec(cut.hitstop);
    const hit = from + Math.round(cut.frames * (hs.atRatio ?? 0.25));
    const remaining = endFrame + 1 - hit;
    if (remaining >= 6) add(hit + Math.min(hs.frames ?? 3, Math.max(2, remaining - 2)), 10, hs.shake ?? 24);
  }
  if (cut.impact) {
    const impact = fxSpec(cut.impact);
    add(from + Math.min(impact.at ?? 0, Math.max(0, cut.frames - 3)), impact.frames ?? 10, 10);
  }
  if (cut.impactFrame) {
    const flash = fxSpec(cut.impactFrame);
    add(from + Math.min(flash.at ?? 0, Math.max(0, cut.frames - 2)), (flash.frames ?? 2) + 6, 12);
  }
  return windows;
}

export function groupCameraShakeWindows(windows) {
  const groups = [];
  for (const window of [...windows].sort((a, b) => a.from - b.from)) {
    const last = groups.at(-1);
    if (last && window.from <= last.to + CAMERA_GRAMMAR_SHAKE_GAP_FRAMES) {
      last.to = Math.max(last.to, window.to);
      last.windows.push(window);
    } else groups.push({ from: window.from, to: window.to, windows: [window] });
  }
  return groups;
}

function bakeGrammarShake(keyMaps, spans) {
  const windows = spans.flatMap(span => span.shakeWindows ?? []);
  if (!windows.length) return;
  const base = { base: { x: 0, y: 0, scale: 1 }, keys: Object.fromEntries(Object.entries(keyMaps).map(([field, keys]) => [field, [...keys.values()]])) };
  const editFrames = new Set(spans.flatMap(span => [span.from, span.endFrame]));
  for (const group of groupCameraShakeWindows(windows)) for (let frame = group.from; frame <= group.to; frame++) {
    const amp = editFrames.has(frame) ? 0 : Math.min(MAX_CAMERA_GRAMMAR_SHAKE_PX, Math.max(0, ...group.windows.map(window => {
      if (frame < window.from || frame >= window.to) return 0;
      const t = frame - window.from, rise = Math.min(2, (window.to - window.from) / 2);
      return window.amp * Math.min(1, t / rise) * (1 - t / (window.to - window.from));
    })));
    const original = valueAt(base, frame);
    const phase = (frame - group.from) * 1.91;
    const scale = Math.min(MAX_CAMERA_SCALE, original.scale + 0.05 * amp / MAX_CAMERA_GRAMMAR_SHAKE_PX);
    const move = (v, wave, limit) => Math.min(Math.max(v, limit), Math.max(Math.min(v, -limit), v + amp * wave));
    const values = { x: move(original.x, Math.sin(phase), 960 * (scale - 1)),
      y: move(original.y, 0.65 * Math.cos(phase), 540 * (scale - 1)), scale };
    for (const [field, value] of Object.entries(values)) {
      keyMaps[field].set(frame, { frame, value, easing: !amp && base.keys[field].find(key => key.frame === frame)?.easing || 'linear' });
    }
  }
}

/** Share of a face's width a cut's first frame may leave past the frame edge: half of what the draft review already
 *  calls a cut face (FACE_CUT_MIN 0.1 in pipeline/draft-review.mjs), so a start the review reads as clean stays as it is. */
export const CUT_START_FACE_SLACK = 0.05;
/** True when every face in `faces` ({x, h, face?}: world x, figure height, half face width as a share of height) is
 *  inside the frame of camera {x, scale}, at most CUT_START_FACE_SLACK of its width past an edge. */
export const facesFitCamera = (faces, camera) => faces.every(f => {
  const sx = cameraScreenX(camera, f.x), w = camera.scale * f.h * (f.face ?? 0.12), slack = 2 * w * CUT_START_FACE_SLACK;
  return sx - w >= -slack && sx + w <= 1920 + slack;
});

/**
 * Bound the projected displacement at the edit, then reach the current framing within the cut. The bounded start is a
 * blend of the previous cut's last framing and this cut's own, so it shows part of the old view; `keep` are the faces
 * this cut is about ({x, h, face?}), and the start never leaves one of them cut by the frame edge: the blend moves on
 * toward this cut's framing until they all fit (all the way when they only fit there).
 */
export function limitCameraCut(span, previous, sameShot, keep = []) {
  if (!previous) return span;
  const start = span.a;
  const zoom = Math.abs(start.scale - previous.scale);
  const shift = Math.max(Math.abs(start.x - previous.x) + 960 * zoom, Math.abs(start.y - previous.y) + 540 * zoom);
  const limit = sameShot ? CAMERA_DRIFT_SAME_SHOT_PX : CAMERA_JUMP_PX;
  if (shift <= limit) return span;
  const blend = (a, b, ratio) => a + (b - a) * ratio;
  const mix = (a, b, ratio) => ({
    x: blend(a.x, b.x, ratio), y: blend(a.y, b.y, ratio),
    scale: blend(a.scale, b.scale, ratio),
  });
  let t = (limit - 2) / shift;
  const fits = ratio => facesFitCamera(keep, mix(previous, start, ratio));
  if (keep.length && !fits(t)) {
    // the faces fit at this cut's own framing (or nowhere: then the cut simply starts on its framing)
    if (!fits(1)) return span;
    let lo = t, hi = 1;
    for (let n = 0; n < 16; n++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    if (hi >= 0.999) return span;
    t = hi;
  }
  const a = mix(previous, start, t);
  // An early preset key already brings the camera to the new framing.
  const settle = Math.min(span.from + 12, span.endFrame, span.midKeys[0]?.frame ?? Infinity);
  if (span.endFrame === span.from) return { ...span, a, b: a };
  if (settle === span.endFrame || settle === span.midKeys[0]?.frame) return { ...span, a };
  const point = mix(start, span.b, (settle - span.from) / (span.endFrame - span.from));
  return { ...span, a, midKeys: [{ frame: settle, ...point, easing: 'smooth' }, ...span.midKeys] };
}
export function frameSpan(span, fr, margin = 0) {
  const put = pt => frameSpan.put(fr, pt, margin);
  // a group medium (fr.faces): a move laid on top (push-in, whip, pan) may zoom past or swing off the faces the framing
  // fits. First pull the whole cut back toward a wider medium so the move keeps its full swing; only if even that is
  // not enough, ease the keys that still cut a face back toward the plain framing (the move keeps its direction)
  if (!fr.faces?.length) return { ...span, a: put(span.a), b: put(span.b), midKeys: (span.midKeys ?? []).map(put) };
  const fits = cam => fr.faces.every(f => { const sx = 960 + cam.scale * (f.x - 960) - cam.x, w = f.half * cam.scale; return sx - w >= MEDIUM_FACE_MARGIN - 1 && sx + w <= 1920 - MEDIUM_FACE_MARGIN + 1; });
  const all = [span.a, span.b, ...(span.midKeys ?? [])];
  const at = base => all.every(pt => fits(frameSpan.put({ ...fr, scale: base }, pt, margin)));
  let base = fr.scale;
  if (!at(base)) {
    let lo = 1, hi = fr.scale;
    for (let n = 0; n < 12; n++) { const mid = (lo + hi) / 2; if (at(mid)) lo = mid; else hi = mid; }
    base = lo;
  }
  const f = { ...fr, scale: base }, place = pt => frameSpan.put(f, pt, margin);
  const keep = pt => {
    if (fits(place(pt))) return place(pt);
    const towards = t => place({ ...pt, x: pt.x * t, y: pt.y * t, scale: 1 + (pt.scale - 1) * t });
    let lo = 0, hi = 1;
    for (let n = 0; n < 12; n++) { const mid = (lo + hi) / 2; if (fits(towards(mid))) lo = mid; else hi = mid; }
    return towards(lo);
  };
  return { ...span, a: keep(span.a), b: keep(span.b), midKeys: (span.midKeys ?? []).map(keep) };
}
/** One camera key of a framed cut: the preset move laid over the framing, inside the set and Studio's scale range. */
frameSpan.put = (fr, pt, margin = 0) => {
  const s = +Math.min(MAX_CAMERA_SCALE, Math.max(1, pt.scale * fr.scale)).toFixed(4); // Studio rejects camera scale > 2 (parallax.mjs)
  const c = (v, half) => { const m = Math.max(0, Math.floor(half * (s - 1)) - margin); return Math.max(-m, Math.min(m, Math.round(v))); };
  return { ...pt, scale: s, x: c(960 + s * (fr.X - 960) - fr.tx + pt.x, 960), y: c(540 + s * (fr.Y - 540) - fr.ty + pt.y, 540) };
};

export function cameraSpan(spec, from, to, offset = null) {
  const k = spec.intensity ?? 1, endFrame = Math.max(from, to - 1), snap = Math.min(endFrame, from + 8);
  let a = { x: 0, y: 0, scale: 1 }, b = { x: 0, y: 0, scale: 1 }, midKeys = [];
  if (spec.type === 'push-in') { a = { x: 0, y: 0, scale: 1 }; b = { x: 0, y: 0, scale: Math.min(1.5, 1 + 0.08 * k) }; }
  else if (spec.type === 'pull-out') { a = { x: 0, y: 0, scale: Math.min(1.5, 1 + 0.08 * k) }; b = { x: 0, y: 0, scale: 1 }; }
  else if (spec.type === 'pan-left') { a = { x: 0, y: 0, scale: Math.min(1.5, 1 + 0.06 * k) }; b = { x: -90 * k, y: 0, scale: Math.min(1.5, 1 + 0.06 * k) }; }
  else if (spec.type === 'pan-right') { a = { x: 0, y: 0, scale: Math.min(1.5, 1 + 0.06 * k) }; b = { x: 90 * k, y: 0, scale: Math.min(1.5, 1 + 0.06 * k) }; }
  else if (spec.type === 'drift') { a = { x: -18 * k, y: 0, scale: Math.min(1.5, 1 + 0.02 * k) }; b = { x: 18 * k, y: 0, scale: Math.min(1.5, 1 + 0.05 * k) }; }
  else if (spec.type === 'zoom-punch') {
    a = { x: 0, y: 0, scale: 1 }; b = { x: 0, y: 0, scale: Math.min(1.5, +(1 + 0.10 * k).toFixed(4)) };
    if (snap > from && snap < endFrame) midKeys = [{ frame: snap, x: 0, y: 0, scale: Math.min(1.5, +(1 + 0.15 * k).toFixed(4)), easing: 'ease-out' }];
  } else if (spec.type === 'push-snap') {
    // Anime-style punch: fast push past the target, then settle back on it.
    const dur = Math.max(1, endFrame - from), settleTo = Math.min(1.5, +(1 + 0.07 * k).toFixed(4)), peak = Math.min(1.5, +(1 + 0.13 * k).toFixed(4));
    a = { x: 0, y: 0, scale: 1 }; b = { x: 0, y: 0, scale: settleTo };
    const f1 = from + Math.max(3, Math.round(dur * 0.2)), f2 = f1 + Math.max(3, Math.round(dur * 0.18));
    if (f1 < endFrame) midKeys.push({ frame: f1, x: 0, y: 0, scale: peak, easing: 'ease-out' });
    if (f2 < endFrame && f2 > f1) midKeys.push({ frame: f2, x: 0, y: 0, scale: settleTo, easing: 'smooth' });
  } else if (spec.type === 'handheld') {
    // Organic micro-shake for tense scenes: small stepped jitter on a slightly pushed-in frame.
    const amp = 6 * k;
    a = { x: 0, y: 0, scale: Math.min(1.5, +(1.05 + 0.01 * k).toFixed(4)) }; b = { ...a };
    for (let f = from + 4; f < endFrame; f += 4) {
      midKeys.push({ frame: f, x: Math.round(steppedJitter(7, f, 4) * amp), y: Math.round(steppedJitter(19, f, 4) * amp * 0.7), scale: +(a.scale + steppedJitter(31, f, 8) * 0.004).toFixed(4), easing: 'smooth' });
    }
  } else if (spec.type === 'whip-left' || spec.type === 'whip-right') {
    const dir = spec.type === 'whip-left' ? -1 : 1;
    a = { x: Math.round(-dir * 140 * k), y: 0, scale: 1.08 };
    b = { x: Math.round(dir * 85 * k), y: 0, scale: 1.05 };
    if (snap > from && snap < endFrame) midKeys = [{ frame: snap, x: Math.round(dir * 55 * k), y: 0, scale: 1.06, easing: 'ease-out' }];
  }
  const ox = offset?.x ?? 0, oy = offset?.y ?? 0, os = offset?.scale ?? 1;
  if (!ox && !oy && os === 1) return { from, endFrame, a, b, midKeys };
  const combine = pt => {
    const s = Math.min(1.6, Math.max(1, +(pt.scale * os).toFixed(4)));
    const maxX = Math.floor(960 * (s - 1) * 0.90);
    const maxY = Math.floor(540 * (s - 1) * 0.90);
    return {
      ...(pt.frame !== undefined ? { frame: pt.frame } : {}),
      x: Math.max(-maxX, Math.min(maxX, Math.round(pt.x + ox))),
      y: Math.max(-maxY, Math.min(maxY, Math.round(pt.y + oy))),
      scale: s,
      ...(pt.easing ? { easing: pt.easing } : {}),
    };
  };
  return { from, endFrame, a: combine(a), b: combine(b), midKeys: midKeys.map(combine) };
}

// ── Camera pass: per cut (angle offsets, framing, cut-to-cut limit) and per background segment (keyframes) ──

/** Unlocked angle shots (reverse/ots/hero-low/dutch) as a camera offset plus which way the primary faces. */
export function angleFraming(c, state) {
  const { locked, primaryWho, cutAngle, actorEntries, beatPositions, flipPositions, otsShoulderWho } = c;
  let camOffset = null;
  let otsShoulderSide = null;
  let primaryFacesRight = true;
  let primaryOnRight = false;
  if (locked) {
    // Angles are camera framings of the same stage: see lockedFraming().
  } else if (primaryWho && (cutAngle === 'reverse' || cutAngle === 'ots')) {
    const primaryEntry = actorEntries.find(e => e.actor.who === primaryWho);
    const rawPrimaryX = beatPositions.get(primaryWho) ?? state.lastActorX.get(primaryWho) ?? 960;
    if (primaryEntry?.actor.look) {
      primaryFacesRight = primaryEntry.actor.look === 'right';
    } else {
      const peerKey = otsShoulderWho ?? primaryEntry?.actor.faceTo ?? [...state.lastActorX.keys()].find(k => k !== primaryWho);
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
  return { camOffset, otsShoulderSide, primaryFacesRight, primaryOnRight };
}

/** Who a locked-stage cut is about: its focus; else its speaker (and, in a wider shot, everyone with them); else the
 *  person a close frames; else everyone on stage. Entities are {who, x, h, face}. */
export function cutSubjects(entities, { focusSet = null, speaker = null, closeUp = false, primaryWho = null } = {}) {
  if (focusSet) return entities.filter(e => focusSet.has(e.who) || (!closeUp && e.who === speaker));
  if (speaker && entities.some(e => e.who === speaker)) return entities.filter(e => e.who === speaker);
  if (closeUp) return entities.filter(e => e.who === primaryWho);
  return entities;
}

/** Camera span of one cut: preset move, then (lockedStage) framed on its targets and limited against the previous cut. */
export function cutCamera(ctx, b, c) {
  const { plan, registry, defaultCam, stage: state } = ctx, { beat } = b;
  const { cut, from, to, seg, S, locked, stableStage, cutAngle, camOffset, actorEntries, beatPositions, lockedH, focusSet, primaryWho, effectiveSpeech, cutLabel } = c;
  const cutCam = cut.camera !== undefined ? parseCamera(cut.camera, `beat ${beat.id}`) : defaultCam;
  const grammar = cameraGrammarOn(plan);
  const shakeWindows = grammar ? cameraShakeWindows(cut, from, to - 1) : [];
  let subjects = [];
  let visibleMarks = [];
  if ((cutCam && cutCam.type !== 'off') || camOffset || cut.cameraShake || locked || shakeWindows.length) seg.anyCamera = true;
  let camSpan = cameraSpan(cutCam ?? { type: 'off', intensity: 1 }, from, to, camOffset);
  if (locked) {
    const entities = actorEntries.map(({ actor: a, use, effDepth }) => ({
      who: a.who, x: beatPositions.get(a.who), y: S.groundY + (a.yOffset ?? 0),
      look: a.look ?? (stableStage && beatPositions.has(a.faceTo) ? (beatPositions.get(a.faceTo) < beatPositions.get(a.who) ? 'left' : 'right') : undefined),
      h: a.height ?? Math.round(lockedH * S.depth[effDepth] * (characterMetaFor(use.asset, registry)?.heightScale ?? 1) * (plan.cast[a.who]?.scale ?? 1) * (a.scale ?? 1)),
      face: faceHalfRatio(ctx.selections?.[use?.key]),
    }));
    const spId = cut.focusProp ?? (focusSet ? null : effectiveSpeech?.prop), sp = spId ? (cut.props ?? []).find(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === spId) ?? state.stageProps.get(spId)?.p : null;
    if (cut.focusProp && !sp) fail(`${cutLabel}: focusProp "${cut.focusProp}" không có trong cut`);
    const targetSet = focusSet ?? new Set(primaryWho ? [primaryWho] : []);
    const targets = entities.filter(e => targetSet.has(e.who));
    if (grammar) {
      visibleMarks = entities.map(({ who, x, y, h }) => [who, x, y, h]);
      if (cut.focus || c.speechWho) subjects = targets;
    }
    const setProps = [...(cut.props ?? []), ...[...state.stageProps.values()].map(v => v.p).filter(q => !(cut.props ?? []).some(p => (p.id ?? p.prop) === (q.id ?? q.prop)))];
    let framing = lockedFraming({
      setXs: setProps.filter(p => typeof p.at === 'number' && (p.height ?? 0) >= 600 && (p.z ?? 0) < Z.FRONT_PROP_MIN).map(p => p.at),
      shot: cut.shot ?? 'medium', angle: cutAngle, entities, targets,
      targetFraming: stableStage && Boolean(focusSet),
      prop: sp && typeof sp.at === 'number' ? { x: sp.at, y: sp.y ?? S.groundY, h: sp.height ?? 280, focus: Boolean(cut.focusProp) } : null,
    });
    // [C2] recipes run lockedStage without stageContinuity or grammar: no later limiter, so the cut keeps the eye trace here
    // a close is about one person: without focus or speech it frames the first actor listed (primaryWho)
    const closeUp = (cut.shot ?? 'medium') === 'close' || cutAngle === 'reverse';
    const subject = focusSet ? (focusSet.size === 1 ? [...focusSet][0] : null) : (c.speechWho ?? (closeUp ? primaryWho : null));
    const eye = { X: framing.X, subject, solo: Boolean(cut.solo), reframe: ['ots', 'reverse'].includes(cutAngle) || Boolean(sp) };
    // continuity/depth/grammar plans have their own C2 solver (face-edge pans, grammar limiter): leave the camera to them
    const solverOwnsCamera = plan.stage?.continuity === 'episode' || plan.stage?.placement === 'depth';
    if (!stableStage && !grammar && !solverOwnsCamera) {
      const previous = seg.camSpans.at(-1), last = previous?.eye, pb = (previous?.faceBaseSpan ?? previous)?.b;
      const transition = cut.cutTransition ?? (cut.index === 0 ? beat.cutTransition : undefined);
      // shot/reverse-shot, insert, solo and transitions re-frame freely; a new subject (or the first cut on the set)
      // keeps only the master anchor; any other cut also keeps the eye trace from the previous one
      const reframe = last?.reframe || eye.reframe || last?.solo || eye.solo || transition;
      const fresh = !last || !pb || (last.subject && subject && last.subject !== subject);
      if (!reframe) {
        const list = closeUp && targets.length ? targets : entities;
        framing = keepEyeTrace(framing, fresh ? null : { x: pb.x, scale: pb.scale, X: last.X }, { sameShot: last?.shot === (cut.shot ?? 'medium'), list, look: list.length === 1 ? list[0].look : undefined, others: entities.filter(e => !list.includes(e)) }).fr;
      }
    }
    camSpan = { ...frameSpan(camSpan, framing, cut.cameraShake ? 24 : 0), eye: { ...eye, shot: cut.shot ?? 'medium' } };
    if (stableStage) {
      // bounded against the previous cut, never with the people this cut is about off the edge at its first frame
      const previous = seg.camSpans.at(-1), shot = cut.shot ?? 'medium';
      const keep = cutSubjects(entities, { focusSet, speaker: c.speechWho, closeUp, primaryWho });
      camSpan = { ...limitCameraCut(camSpan, (previous?.faceBaseSpan ?? previous)?.b, previous?.shot === shot, keep), shot };
    }
  }
  const edgePan = ctx.faceEdgePans?.get(from);
  const faceKeys = Array.isArray(edgePan) ? edgePan : null;
  if (typeof edgePan === 'number') {
    const shift = key => ({ ...key, x: key.x + edgePan });
    camSpan = { ...camSpan, a: shift(camSpan.a), b: shift(camSpan.b), midKeys: camSpan.midKeys.map(shift) };
  }
  let base;
  if (grammar) {
    const previous = seg.camSpans.at(-1);
    const intent = { background: seg.layerId, shot: cut.shot ?? 'medium', angle: cutAngle, focus: cut.focus, focusProp: cut.focusProp,
      speaker: c.speechWho, propSpeaker: effectiveSpeech?.prop, solo: cut.solo, actors: cut.actors,
      transition: cut.cutTransition ?? (cut.index === 0 ? beat.cutTransition : undefined), mood: cut.mood, cameraSpec: cut.camera };
    if (locked && previous?.locked && !cameraEditReason(previous.intent, intent)) {
      camSpan = limitGrammarCameraCut(camSpan, (previous.faceBaseSpan ?? previous).b, previous.intent.shot === intent.shot,
        shakeWindows.length ? MAX_CAMERA_GRAMMAR_SHAKE_PX : 0, subjects);
    }
    intent.visibleFaces = facesInCamera(visibleMarks, camSpan.b);
    base = { ...camSpan, intent, locked, shakeWindows };
  } else base = { ...camSpan, cameraShake: cut.cameraShake };
  if (faceKeys) {
    const endpoint = ({ x, y, scale }) => ({ x, y, scale });
    camSpan = { ...camSpan, a: endpoint(faceKeys[0]), b: endpoint(faceKeys.at(-1)), midKeys: faceKeys.slice(1, -1) };
    seg.anyCamera = true;
  }
  seg.camSpans.push(faceKeys ? { ...base, ...camSpan, faceBaseSpan: base, faceKeys } : base);
  return camSpan;
}

/** World to screen for overlays that live above the camera (bubbles, emotes, auras, lights, full-frame fx). */
export function viewTransform(camSpan, locked) {
  const view = { s: (camSpan.a.scale + camSpan.b.scale) / 2, x: (camSpan.a.x + camSpan.b.x) / 2, y: (camSpan.a.y + camSpan.b.y) / 2 };
  const px = X => locked ? Math.round(960 + view.s * (X - 960) - view.x) : X;
  const py = Y => locked ? Math.round(540 + view.s * (Y - 540) - view.y) : Y;
  const ps = v => locked ? Math.round(v * view.s) : v;
  return { view, px, py, ps };
}

/** Camera keyframes of one background segment: every cut span, with camera shakes baked in. */
export function segmentCameraKeys(seg) {
  const keyMaps = { x: new Map(), y: new Map(), scale: new Map() };
  const spans = seg.camSpans.map(span => span.faceBaseSpan ?? span);
  for (const sp of spans) {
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
  bakeGrammarShake(keyMaps, spans);
  for (const span of seg.camSpans) for (const key of span.faceKeys ?? []) {
    for (const field of ['x', 'y', 'scale']) keyMaps[field].set(key.frame, { frame: key.frame, value: key[field], easing: key.easing });
  }
  return Object.fromEntries(['x', 'y', 'scale'].map(f => [f, [...keyMaps[f].values()].sort((a, b) => a.frame - b.frame)]));
}
