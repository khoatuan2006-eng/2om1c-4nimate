import {editorRoot} from '../../workspace-paths.mjs';
import {resolve} from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
// Prop attachment points per character pose (see pose-anchors.json for the unit convention).
import { readFileSync, statSync } from 'node:fs';

export const ANCHOR_POINTS = Object.freeze(['hand', 'hand2', 'eye', 'eye2', 'head', 'chest']);
// Fallbacks are relative to the torso centre (the actor's `at`), valid for the chibi sprites in the library.
const FALLBACK = Object.freeze({ eye: [0.035, 0.8], eye2: [-0.035, 0.8], head: [0, 0.9], chest: [0, 0.55] });
// Cached per file and re-read when its mtime/size changes, so `pose-anchor-cli.mjs --set` (another process)
// shows up in the running Studio's next compile without a restart.
let cache;
const stamp = path => { try { const st = statSync(path); return `${st.mtimeMs}:${st.size}`; } catch { return 'missing'; } };
export function loadPoseAnchors(file = pathToFileURL(resolve(editorRoot, 'pose-anchors.json'))) {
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

/** Group emitted estimate warnings by asset, pose and point, keeping the count per scene. */
export function estimatedAnchorCoverage(scenes) {
  const groups = new Map(), affected = new Set();
  let warnings = 0;
  for (const { scene, warnings: messages } of scenes) {
    for (const message of messages ?? []) {
      const match = /: điểm "([^"]+)" của (.+)\/([^/]+) dùng vị trí ước lượng — nên hiệu chỉnh trong pose-anchors\.json$/.exec(message);
      if (!match) continue;
      const [, point, asset, pose] = match;
      if (!ANCHOR_POINTS.includes(point)) continue;
      const key = JSON.stringify([asset, pose, point]);
      let group = groups.get(key);
      if (!group) groups.set(key, group = { asset, pose, point, count: 0, scenes: new Map() });
      group.count++;
      group.scenes.set(scene, (group.scenes.get(scene) ?? 0) + 1);
      affected.add(scene);
      warnings++;
    }
  }
  const rows = [...groups.values()].map(row => ({ ...row, scenes: Object.fromEntries([...row.scenes].sort(([a], [b]) => a.localeCompare(b))) }));
  rows.sort((a, b) => b.count - a.count || a.asset.localeCompare(b.asset) || a.pose.localeCompare(b.pose) || a.point.localeCompare(b.point));
  return { combinations: rows.length, warnings, scenes: affected.size, rows };
}
