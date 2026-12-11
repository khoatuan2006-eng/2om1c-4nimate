// Camera framing, preset parsing, and camera keyframe span compilation.
import { steppedJitter } from '../fx-presets.mjs';
import { CAMERA_PRESETS } from './constants.mjs';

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
export function edgeFaceNudge({ X, tx, scale, others = [], maxShift = 140 }) {
  let shift = 0;
  for (const e of others) {
    if (!Number.isFinite(e.x) || !Number.isFinite(e.h)) continue;
    const sx = tx + shift + scale * (e.x - X), w = e.h * 0.12 * scale;
    if (sx > -w && sx < w) shift -= sx + w;                     // left edge: push out to the left
    else if (sx > 1920 - w && sx < 1920 + w) shift += 1920 + w - sx; // right edge: push out to the right
  }
  return Math.abs(shift) <= maxShift ? Math.round(shift) : 0;
}

export function lockedFraming({ shot = 'medium', angle = 'standard', entities, targets, prop = null, setXs = [] }) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const list = targets.length ? targets : entities, xs = list.map(e => e.x);
  const span = xs.length ? Math.max(...xs) - Math.min(...xs) : 0, midX = xs.length ? (Math.max(...xs) + Math.min(...xs)) / 2 : 960;
  // Explicit focusProp: close on a kneeling figure / set piece, but wide enough that cast standing beside it keep their heads.
  if (prop?.focus && shot === 'close') return { X: prop.x, Y: prop.h < 600 ? prop.y - prop.h * 0.72 : prop.y - prop.h * 0.5, tx: 960, ty: prop.h < 600 ? 400 : 540, scale: prop.h <= 800 ? 1.6 : 1.45 };
  if (prop) return { X: prop.x, Y: prop.y - prop.h * 0.72, tx: 960, ty: 400, scale: shot === 'wide' ? 1 : shot === 'close' ? 1.45 : 1.25 };
  if (!list.length || (shot === 'wide' && angle === 'standard')) return { X: 960, Y: 540, tx: 960, ty: 540, scale: 1 };
  const h = Math.max(...list.map(e => e.h)), top = Math.min(...list.map(e => e.y - e.h));
  const ex = entities.map(e => e.x), castW = Math.max(...ex) - Math.min(...ex), castX = (Math.max(...ex) + Math.min(...ex)) / 2;
  if (angle === 'ots' && entities.length > 1) return { X: castX, Y: top + h * 0.3, tx: 960, ty: 430, scale: clamp(1500 / (castW + 420), 1.15, 1.5) };
  if (shot === 'close' || angle === 'reverse') {
    const scale = clamp(Math.min(1060 / h, 1560 / (span + 420)), 1.45, 2.2);
    // Leave looking room in front of a single face; bubbles use that space too.
    let tx = list.length > 1 ? 960 : list[0].look === 'left' ? 1080 : list[0].look === 'right' ? 840 : 960;
    tx += edgeFaceNudge({ X: midX, tx, scale: Math.min(MAX_CAMERA_SCALE, scale), others: entities.filter(e => !list.includes(e)) });
    return { X: midX, Y: top + h * 0.22, tx, ty: 380, scale };
  }
  // Medium = Douyin waist-up / 70-85% height framing so characters and expressions fill the screen.
  const feet = Math.max(...entities.map(e => e.y)), eh = Math.max(...entities.map(e => e.h));
  const ax = [...ex, ...setXs]; // big set creatures/props (a caged beast) belong to the master framing too
  return { X: (Math.max(...ax) + Math.min(...ax)) / 2, Y: feet - eh * 0.66, tx: 960, ty: 470, scale: angle === 'hero-low' ? 1.55 : 1.42 };
}

/** Studio's camera validator accepts scale 1..2; a close shot plus push-in must stay inside it. */
export const MAX_CAMERA_SCALE = 2;
export function frameSpan(span, fr, margin = 0) {
  const put = pt => {
    const s = +Math.min(MAX_CAMERA_SCALE, Math.max(1, pt.scale * fr.scale)).toFixed(4); // Studio rejects camera scale > 2 (parallax.mjs)
    const c = (v, half) => { const m = Math.max(0, Math.floor(half * (s - 1)) - margin); return Math.max(-m, Math.min(m, Math.round(v))); };
    return { ...pt, scale: s, x: c(960 + s * (fr.X - 960) - fr.tx + pt.x, 960), y: c(540 + s * (fr.Y - 540) - fr.ty + pt.y, 540) };
  };
  return { ...span, a: put(span.a), b: put(span.b), midKeys: (span.midKeys ?? []).map(put) };
}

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
