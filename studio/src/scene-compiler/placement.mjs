// Stage horizontal placement, anti-overlap spacing, and prop-over-feet checks.
import { boxArea, intersectionArea, stageBox } from './boxes.mjs';
import { PLACEMENT_DEPTH } from './constants.mjs';

/** Check overlap of anchored sprite rectangles in stage space, before any camera transform. */
export function blockingCollisions(actors, props) {
  const hits = new Map();
  const check = (front, back, region, kind) => {
    const area = intersectionArea(front.box, region), cover = area / boxArea(region);
    if (!(cover >= 0.25)) return;
    const key = JSON.stringify([kind, front.id, back.id]);
    if ((hits.get(key)?.cover ?? 0) < cover) hits.set(key, { key, kind, front: front.id, back: back.id, area, cover });
  };
  for (const [i, a] of actors.entries()) {
    for (const b of actors.slice(i + 1)) {
      if (a.id === b.id || a.to <= b.from || b.to <= a.from) continue;
      const [front, back] = a.z > b.z ? [a, b] : [b, a];
      check(front, back, back.box, 'actor');
    }
    // Feet retain their existing check. Compare here against the upper half of the actor.
    const upper = { ...a.box, y1: (a.box.y0 + a.box.y1) / 2 };
    for (const p of props) {
      if (!p.held && p.z > a.z && p.id !== a.behindProp) check(p, a, upper, 'prop');
    }
  }
  return [...hits.values()];
}

/**
 * Free-standing props (not attached to a hand) painted over the feet of an actor who stands level with or in front
 * of them: the actor's layer is behind the prop (lower z) while the feet are on the prop's ground line or nearer the
 * camera, e.g. a dice table at z 520 over a player standing beside it. An actor whose feet are clearly above the
 * prop's base (yOffset < 0, standing behind a counter) is meant to be hidden and is not reported.
 * Pure; units are stage pixels. props: [{id, x (centre), y (bottom), h, w?, z, held?}]; actors: [{who, x, y (feet), h, z}].
 * The prop width is unknown at plan time, so it is estimated as 1.2×height unless `w` is given.
 */
const FEET_BAND = 0.15; // lowest share of the actor's height counted as "feet"
export function propsOverFeet(props, actors) {
  const hits = [];
  for (const p of props ?? []) {
    if (p.held || !Number.isFinite(p.z) || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !(p.h > 0)) continue;
    const bounds = stageBox(p.x, p.y, Number.isFinite(p.w) ? p.w : p.h * 1.2, p.h);
    for (const a of actors ?? []) {
      if (!Number.isFinite(a.z) || p.z <= a.z || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !(a.h > 0)) continue;
      const feet = stageBox(a.x, a.y, a.h * 0.24, a.h * FEET_BAND);
      const tol = Math.max(12, p.h * 0.1);
      // Feet on/below the prop's base line (level or in front of it) and the prop box reaches into the feet band.
      // Small props on a table top (base well above the feet) cover the torso by design and are not reported.
      if (a.y >= p.y - tol && intersectionArea(bounds, feet) > 0) hits.push({ prop: p.id, who: a.who, propZ: p.z, actorZ: a.z });
    }
  }
  return hits;
}

export const propOverFeetMessage = (label, hit) => `${label}: đạo cụ "${hit.prop}" (z ${hit.propZ}) đè lên vùng chân của "${hit.who}" (z ${hit.actorZ}) đang đứng ngang/trước đạo cụ — hạ z đạo cụ xuống dưới lớp diễn viên (< ${hit.actorZ}), dời x, hoặc nếu người này phải đứng sau quầy thì lùi họ ra sau bằng yOffset âm`;

export function walkableRanges({ walkableX = [180, 1740], forbiddenZones = [] }) {
  const [min, max] = walkableX;
  let ranges = [[Math.ceil(min), Math.floor(max)]];
  for (const { xMin, xMax } of forbiddenZones) {
    ranges = ranges.flatMap(([left, right]) => xMin > right || xMax < left ? [[left, right]] : [
      [left, Math.ceil(xMin) - 1], [Math.floor(xMax) + 1, right],
    ].filter(([a, b]) => a <= b));
  }
  return ranges;
}

export function nearestStageX(x, ranges, min = -Infinity, max = Infinity) {
  let best;
  for (const [a, b] of ranges) {
    const left = Math.max(a, min), right = Math.min(b, max);
    if (left > right) continue;
    const candidate = Math.max(left, Math.min(right, Math.round(x)));
    if (best === undefined || Math.abs(candidate - x) < Math.abs(best - x)) best = candidate;
  }
  return best;
}

// Keep the specified left-to-right order. Reserve space from the right before choosing each mark.
export function resolveBlocking(entries, ranges) {
  const sorted = [...entries].sort((a, b) => a.x - b.x);
  const latest = [], positions = new Map();
  const gap = 175;
  const rightEdge = Math.max(...ranges.map(([, end]) => end));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const { x, pinned } = sorted[i];
    const limit = i + 1 < sorted.length ? latest[i + 1] - gap : rightEdge;
    latest[i] = pinned ? nearestStageX(x, ranges, x, Math.min(x, limit)) : nearestStageX(limit, ranges, -Infinity, limit);
    if (latest[i] === undefined) return null;
  }
  let min = -Infinity;
  for (const [i, item] of sorted.entries()) {
    const x = nearestStageX(item.x, ranges, item.pinned ? Math.max(min, item.x) : min, latest[i]);
    if (x === undefined) return null;
    positions.set(item.who, x);
    min = x + gap;
  }
  return positions;
}

/**
 * Resolve horizontal positions for all actors in a cut:
 * 1. Respect per-location walkableX corridor & forbiddenZones (e.g. stone well, flowerbeds, water rocks).
 * 2. Separate overlapping actors horizontally while preserving left-to-right order so no actor eclipses another.
 */
export function resolveStagePositions(entries, S, warnings, where) {
  const [minX, maxX] = Array.isArray(S.walkableX) && S.walkableX.length === 2 ? S.walkableX : [180, 1740];
  const zones = Array.isArray(S.forbiddenZones) ? S.forbiddenZones : [];
  const clamp = x => Math.max(minX, Math.min(maxX, Math.round(x)));
  const avoidZones = (x, who, explicitNumeric) => {
    let nx = clamp(x);
    for (const z of zones) {
      if (nx >= z.xMin && nx <= z.xMax) {
        const leftCand = z.xMin - 24, rightCand = z.xMax + 24;
        const pickLeft = leftCand >= minX && (rightCand > maxX || Math.abs(nx - leftCand) < Math.abs(rightCand - nx));
        const nudged = clamp(pickLeft ? leftCand : rightCand);
        if (explicitNumeric) {
          warnings.push(`${where}: nhân vật "${who}" ở x=${Math.round(x)} rơi vào vùng cấm "${z.label ?? 'vật cản'}" [${z.xMin}..${z.xMax}] -> tự dời sang x=${nudged}`);
        }
        nx = nudged;
      }
    }
    return nx;
  };
  const items = entries.map((e, idx) => ({
    idx, who: e.actor.who, depth: e.effDepth,
    x: avoidZones(e.rawX, e.actor.who, typeof e.actor.at === 'number'),
    pinned: e.pinned,
  }));
  // Iterative deterministic anti-overlap solver (preserves left-to-right order)
  if (items.length >= 2) {
    const sorted = [...items].sort((a, b) => a.x - b.x || a.idx - b.idx);
    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i], b = sorted[i + 1];
        const sameDepth = a.depth === b.depth;
        const minGap = sameDepth ? (a.depth === 'near' ? 220 : 175) : 140;
        const gap = b.x - a.x;
        if (gap < minGap) {
          const need = minGap - gap;
          const pushA = Math.floor(need / 2), pushB = need - pushA;
          a.x -= pushA; b.x += pushB;
          moved = true;
        }
      }
      // Re-clamp inside walkable corridor without collapsing order
      if (sorted[0].x < minX) {
        const shift = minX - sorted[0].x;
        for (const it of sorted) it.x += shift;
      }
      if (sorted.at(-1).x > maxX) {
        const shift = sorted.at(-1).x - maxX;
        for (const it of sorted) it.x -= shift;
      }
      for (const it of sorted) it.x = clamp(it.x);
      if (!moved) break;
    }
  }
  return new Map(items.map(it => [it.who, Math.round(it.x)]));
}

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const DEPTH_RISE = 240, HEAD_MARGIN = 54;
const STANDING_GAP = 160, COMPARE_DEPTH_WITHIN = 450, GROUND_TOLERANCE = 48, SCALE_TOLERANCE = 0.12;
export const depthPlacementOn = plan => plan.stage?.placement === 'depth';
export const validStageDepth = depth => Number.isFinite(depth) && depth >= 0 && depth <= 1;
export const depthBand = depth => depth < 0.25 ? 'near' : depth < 0.75 ? 'mid' : 'far';

export function depthGeometry(stage, depth, baseHeight, yOffset) {
  const [near, far, t] = depth <= 0.5 ? ['near', 'mid', depth * 2] : ['mid', 'far', depth * 2 - 1];
  const scale = stage.depth[near] + (stage.depth[far] - stage.depth[near]) * t;
  return { depth, h: Math.round(baseHeight * scale), y: Math.round(stage.groundY - DEPTH_RISE * depth + yOffset) };
}

// Invert the existing camera at every authored camera key. Keeping the head inside each bound also
// keeps static marks inside under ordinary camera interpolation.
function depthViews(mark, actor, stage, camera) {
  const weight = actor.flat ? 1 : actor.customDepth ?? stage.parallax[depthBand(mark.depth)] ?? 1;
  return camera.map(key => {
    const s = 1 + (key.scale - 1) * weight;
    return { s, x: 960 * (1 - s) - key.x * weight, y: 540 * (1 - s) - key.y * weight };
  });
}

const headTop = views => Math.max(...views.map(v => (HEAD_MARGIN - v.y) / v.s));

function fitHead(mark, actor, stage, camera, shrink = true) {
  const views = depthViews(mark, actor, stage, camera);
  const h = !shrink || actor.enforceHead === false ? mark.h : Math.min(mark.h, Math.max(Math.round(mark.h * 0.35), Math.floor(mark.y - headTop(views)), 1));
  const halfHead = Math.min(150, h * Math.min(actor.widthRatio / 2, 0.28));
  return {
    ...mark, h, w: h * actor.widthRatio,
    left: actor.enforceHead === false ? -Infinity : Math.ceil(Math.max(...views.map(v => (HEAD_MARGIN - v.x) / v.s)) + halfHead),
    right: actor.enforceHead === false ? Infinity : Math.floor(Math.min(...views.map(v => (1920 - HEAD_MARGIN - v.x) / v.s)) - halfHead),
    thirdLeft: (640 - views[0].x) / views[0].s, thirdRight: (1280 - views[0].x) / views[0].s,
  };
}

// Keep the layer's scale. Reduce an automatic lift rather than let it push the head through the frame.
function placeAtDepth(stage, actor, depth, camera) {
  const mark = depthGeometry(stage, depth, actor.baseHeight, actor.yOffset);
  if (!camera) return mark;
  const floorForHeadroom = Math.ceil(headTop(depthViews(mark, actor, stage, camera)) + mark.h);
  return { ...mark, y: Math.max(mark.y, Math.min(actor.legacy.y, floorForHeadroom)) };
}

/** Assess standing actors in stage space, using bbox coverage and the same floor/scale model as placement. */
export function depthPairIssues(a, b, stage, camera) {
  const gap = Math.abs(a.x - b.x), samePlane = depthBand(a.depth) === depthBand(b.depth);
  if (samePlane) return { gap: gap < STANDING_GAP, overlap: false, ground: false, scale: false };
  const [front, back] = a.depth < b.depth ? [a, b] : [b, a];
  let overlap = false;
  for (const f of front.boxes) for (const r of back.boxes) {
    if (f.to <= r.from || r.to <= f.from) continue;
    const head = { ...r.box, y1: r.box.y0 + (r.box.y1 - r.box.y0) / 3 };
    if (boxArea(r.box) > 0 && (intersectionArea(f.box, r.box) >= 0.25 * boxArea(r.box) || intersectionArea(f.box, head) >= 0.25 * boxArea(head))) overlap = true;
  }
  if (gap >= COMPARE_DEPTH_WITHIN || !front.full || !back.full || (front.manualPlane && back.manualPlane)) {
    return { gap: false, overlap, ground: false, scale: false };
  }
  const f = placeAtDepth(stage, front, front.depth, camera);
  const r = placeAtDepth(stage, back, back.depth, camera);
  return {
    gap: false, overlap,
    ground: Math.abs((back.y - front.y) - (r.y - f.y)) > GROUND_TOLERANCE,
    scale: Math.abs((back.h - r.h) / back.baseHeight - (front.h - f.h) / front.baseHeight) > SCALE_TOLERANCE,
  };
}

function placementMark(actor, x, geometry, useDepth) {
  const { depth, h, y } = geometry;
  const boxes = actor.poses.map(pose => ({ from: pose.from, to: pose.to, box: stageBox(x + pose.offset * h, y, pose.ratio * h, h) }));
  return { ...actor, x, y, h, depth, boxes, useDepth };
}

function compositionTarget(mark, actor, stage, camera, solo) {
  if (!actor.enforceHead || actor.moving) return { h: mark.h, x: mark.x };
  const fitted = fitHead(mark, actor, stage, camera);
  const badEdge = mark.x < fitted.left || mark.x > fitted.right;
  // Use thirds only when a known gaze has too little space in front of the face.
  const lacksLead = actor.primary && (actor.look === 'left' ? mark.x < fitted.thirdLeft : actor.look === 'right' && mark.x > fitted.thirdRight);
  const x = solo ? mark.x : lacksLead ? (actor.look === 'left' ? fitted.thirdRight : fitted.thirdLeft) : badEdge ? clamp(mark.x, fitted.left, fitted.right) : mark.x;
  return { h: fitted.h, x };
}

/** Keep the existing composition unless a standing pair or frame boundary needs repair. */
export function resolveDepthPlacements(actors, stage, camera) {
  const ranges = walkableRanges(stage);
  const placed = actors.map(actor => {
    const geometry = actor.explicitDepth ? placeAtDepth(stage, actor, actor.depth, camera) : actor.legacy;
    return placementMark(actor, actor.x, geometry, actor.explicitDepth);
  });
  const targets = placed.map(mark => compositionTarget(mark, mark, stage, camera, actors.length === 1));
  const initial = [...placed];
  const issuesBetween = (a, b) => a.moving || b.moving ? {} : depthPairIssues(a, b, stage, camera);
  const cost = (candidate, origin, target, peers) => {
    let value = Math.abs(candidate.x - origin.x) * (origin.pinned ? 3 : 1) + 0.3 * Math.abs(candidate.y - origin.y) + 0.4 * Math.abs(candidate.h - origin.h) + 200 * Math.abs(candidate.depth - origin.depth);
    value += 2 * Math.abs(candidate.x - target.x) + 2 * Math.max(0, candidate.h - target.h);
    for (const peer of peers) {
      if (peer.moving) continue;
      const issues = depthPairIssues(candidate, peer, stage, camera);
      value += 1000000 * Number(issues.gap) + 10000 * (Number(issues.overlap) + Number(issues.ground) + Number(issues.scale));
      const originalPeer = initial[peer.index];
      if ((origin.x - originalPeer.x) * (candidate.x - peer.x) < 0) value += 500;
    }
    return value;
  };
  const totalCost = marks => marks.reduce((sum, mark, i) => sum + (mark.moving ? 0 : cost(mark, initial[i], targets[i], marks.filter((_, j) => j !== i))), 0);
  const floorGroups = actors.map((_, i) => new Set([i]));
  for (const [i, mark] of placed.entries()) for (let j = i + 1; j < placed.length; j++) {
    const { ground, scale } = issuesBetween(mark, placed[j]);
    if (!(ground || scale) || floorGroups[i] === floorGroups[j]) continue;
    const group = floorGroups[i];
    for (const k of floorGroups[j]) { group.add(k); floorGroups[k] = group; }
  }
  const normalize = (mark, x = mark.x, depth = mark.depth) => placementMark(mark, x, placeAtDepth(stage, mark, depth, camera), true);
  for (const group of new Set(floorGroups)) {
    if (group.size < 2) continue;
    const trial = placed.map((mark, i) => group.has(i) && !mark.protected ? normalize(mark) : mark);
    if (totalCost(trial) < totalCost(placed)) for (const i of group) placed[i] = trial[i];
  }
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    const order = pass % 2 === 0 ? actors.keys() : [...actors.keys()].reverse();
    for (const i of order) {
      const actor = actors[i], origin = initial[i], target = targets[i];
      if (actor.moving || actor.protected) continue;
      const peers = placed.filter((_, j) => j !== i);
      let best = placed[i], bestCost = cost(best, origin, target, peers);
      if (bestCost === 0) continue;
      const options = [{ ...actor.legacy, useDepth: false }];
      if (!actor.explicitDepth && target.h < actor.legacy.h) options.push({ ...actor.legacy, h: target.h, useDepth: false });
      const depths = actor.fixedDepth ? [actor.depth] : [...new Set([actor.depth, ...Object.values(PLACEMENT_DEPTH)])];
      if (actor.explicitDepth) options.length = 0;
      if (peers.length || actor.explicitDepth) for (const depth of depths) {
        options.push({ ...placeAtDepth(stage, actor, depth, camera), useDepth: true });
      }
      for (const option of options) {
        const desired = [origin.x, target.x, placed[i].x];
        for (const peer of peers) {
          const widthGap = (peer.widthRatio * peer.h + actor.widthRatio * option.h) / 2;
          for (const gap of [STANDING_GAP, COMPARE_DEPTH_WITHIN, Math.ceil(widthGap * 0.75), Math.ceil(widthGap) + 12]) {
            desired.push(peer.x - gap, peer.x + gap);
          }
          for (const box of peer.boxes) for (const pose of actor.poses) {
            const half = pose.ratio * option.h / 2, offset = pose.offset * option.h;
            desired.push(Math.floor(box.box.x0 - half * 0.55 - offset), Math.ceil(box.box.x1 + half * 0.55 - offset));
          }
        }
        const base = nearestStageX(origin.x, ranges) ?? origin.x;
        const legal = new Set(desired.map(x => x === origin.x ? x : nearestStageX(x, ranges, base - 320, base + 320) ?? base));
        for (const x of legal) {
          const candidate = placementMark(actor, x, option, option.useDepth);
          const value = cost(candidate, origin, target, peers);
          if (value < bestCost) { best = candidate; bestCost = value; }
        }
      }
      if (placed[i] !== best) { placed[i] = best; changed = true; }
    }
    if (!changed) break;
  }
  // A packed cast can need two actors to yield space at once. Single-actor moves would introduce
  // a collision with the adjacent actor before resolving the original pair.
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = placed[i], b = placed[j], issues = issuesBetween(a, b);
    if (!Object.values(issues).some(Boolean)) continue;
    const direction = a.x <= b.x ? 1 : -1, trial = [...placed];
    let best = totalCost(placed), winner;
    const variants = (mark, outward) => {
      if (mark.protected) return [mark];
      const base = nearestStageX(initial[mark.index].x, ranges) ?? initial[mark.index].x;
      const proposals = [20, 40, 50, 60, 80, 120, 160, 220, 300].map(move => mark.x + outward * move);
      for (const peer of placed) if (peer !== a && peer !== b && depthBand(peer.depth) === depthBand(mark.depth)) {
        const limit = peer.x - outward * STANDING_GAP;
        if ((limit - mark.x) * outward > 0) proposals.push(limit);
      }
      const samples = [mark.x, ...proposals.map(x => nearestStageX(x, ranges, base - 320, base + 320) ?? mark.x)];
      return [...new Set(samples)].flatMap(x => [placementMark(mark, x, mark, mark.useDepth), normalize(mark, x)]);
    };
    for (const left of variants(a, -direction)) for (const right of variants(b, direction)) {
      trial[i] = left;
      trial[j] = right;
      const value = totalCost(trial);
      if (value < best) { winner = [left, right]; best = value; }
    }
    if (winner) [placed[i], placed[j]] = winner;
  }
  return new Map(placed.map(mark => [mark.who, mark]));
}

export function depthRoute(points, initial, stage, actor, camera) {
  const ranges = walkableRanges(stage);
  const range = ranges.find(([left, right]) => initial.x >= left && initial.x <= right);
  let depth = initial.depth;
  const marks = points.map(point => {
    depth = point.depth ?? depth;
    const mark = placeAtDepth(stage, actor, depth, camera);
    if (point.y !== undefined) mark.y = point.y;
    const fitted = fitHead(mark, actor, stage, camera, false);
    const corridor = range ? [range] : ranges;
    const x = nearestStageX(point.x, corridor, fitted.left, fitted.right) ?? nearestStageX(point.x, corridor) ?? point.x;
    return { at: point.at, depth, h: fitted.h, x, y: mark.y };
  });
  if (marks[0].at !== 0) marks.unshift({ ...initial, at: 0 });
  return marks;
}
