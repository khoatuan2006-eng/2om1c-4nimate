// Prop attachment points per character pose (see pose-anchors.json for the unit convention).
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ANCHOR_POINTS = Object.freeze(['hand', 'hand2', 'eye', 'eye2', 'head', 'chest']);
// Fallbacks are relative to the torso centre (the actor's `at`), valid for the chibi sprites in the library.
const FALLBACK = Object.freeze({ eye: [0.035, 0.8], eye2: [-0.035, 0.8], head: [0, 0.9], chest: [0, 0.55] });
// Cached per file and re-read when its mtime/size changes, so `pose-anchor-cli.mjs --set` (another process)
// shows up in the running Studio's next compile without a restart.
let cache;
const stamp = path => { try { const st = statSync(path); return `${st.mtimeMs}:${st.size}`; } catch { return 'missing'; } };
export function loadPoseAnchors(file = new URL('./pose-anchors.json', import.meta.url)) {
  const path = file instanceof URL ? fileURLToPath(file) : String(file), key = stamp(path);
  if (!cache || cache.path !== path || cache.key !== key) {
    let data;
    try { data = JSON.parse(readFileSync(path, 'utf8')); } catch { data = cache?.path === path && key !== 'missing' ? cache.data : {}; }
    cache = { path, key, data };
  }
  return cache.data;
}
export function resetPoseAnchors() { cache = undefined; }

/** Screen position of an anchor. actor: {asset, pose, x (torso), placeX (image centre), y (feet), h, flipX}. */
export function resolveAnchor(actor, point, anchors = loadPoseAnchors()) {
  const s = actor.flipX ? -1 : 1;
  const own = anchors[actor.asset]?.[actor.pose]?.[point];
  if (own) return { x: actor.placeX + s * own[0] * actor.h, y: actor.y - own[1] * actor.h, calibrated: true };
  const fb = FALLBACK[point];
  if (!fb) return null;
  return { x: actor.x + s * fb[0] * actor.h, y: actor.y - fb[1] * actor.h, calibrated: false };
}
