// Stage horizontal placement, anti-overlap spacing, and prop-over-feet checks.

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
    const halfW = (Number.isFinite(p.w) ? p.w : p.h * 1.2) / 2, top = p.y - p.h;
    for (const a of actors ?? []) {
      if (!Number.isFinite(a.z) || p.z <= a.z || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !(a.h > 0)) continue;
      const feetHalfW = a.h * 0.12;
      if (Math.abs(a.x - p.x) >= halfW + feetHalfW) continue;
      const tol = Math.max(12, p.h * 0.1), feetTop = a.y - a.h * FEET_BAND;
      // Feet on/below the prop's base line (level or in front of it) and the prop box reaches into the feet band.
      // Small props on a table top (base well above the feet) cover the torso by design and are not reported.
      if (a.y >= p.y - tol && p.y > feetTop && top < a.y) hits.push({ prop: p.id, who: a.who, propZ: p.z, actorZ: a.z });
    }
  }
  return hits;
}

export const propOverFeetMessage = (label, hit) => `${label}: đạo cụ "${hit.prop}" (z ${hit.propZ}) đè lên vùng chân của "${hit.who}" (z ${hit.actorZ}) đang đứng ngang/trước đạo cụ — hạ z đạo cụ xuống dưới lớp diễn viên (< ${hit.actorZ}), dời x, hoặc nếu người này phải đứng sau quầy thì lùi họ ra sau bằng yOffset âm`;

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
