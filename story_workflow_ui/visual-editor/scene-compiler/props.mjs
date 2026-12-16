// Props: explicit + carried set pieces of a cut, held props (child layers of the holder's pose pieces, at a calibrated
// hand/head anchor), depth/z against the cast, entrances/motions/exits, and lower-body clipping of actors behind them.
import { propMetaFor } from '../semantic-catalog.mjs';
import { applyDepthAtmosphere, resolveAmbientGrade } from '../fx-presets.mjs';
import { Z } from './constants.mjs';
import { spriteWidth } from './boxes.mjs';
import { propsOverFeet, propOverFeetMessage } from './placement.mjs';
import { attachPoint, attachmentGrade, emitAttachedLayers, holderOf } from './attachment.mjs';
import { fail } from './context.mjs';

// only throw-* (projectiles: from/toward, recipes) is spent; arc is also used to set a prop down or crawl, which stays
const THROWN_MOTION = /^throw-/;

/** Explicit props of the cut, then props carried on the persistent stage. */
function effectivePropsOf(ctx, b, c) {
  const { resolved, persistStage, stage: state } = ctx, { bi } = b, { cut, ci, locked, cutAngle } = c;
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
    for (const [pKey, saved] of state.stageProps) {
      if (!seenPropKeys.has(pKey)) {
        effectiveProps.push({ p: saved.p, pi: carryIdx++, use: saved.use, pKey, carried: true });
      }
    }
  }
  return effectiveProps;
}

function propsInParentOrder(entries, parentIds, state, cutLabel) {
  if (!parentIds.size) return entries;
  const byId = new Map();
  for (const entry of entries) {
    if (byId.has(entry.pKey) && parentIds.has(entry.pKey)) fail(`${cutLabel}: id đạo cụ cha "${entry.pKey}" bị trùng`);
    byId.set(entry.pKey, entry);
  }
  const ordered = [], visiting = new Set(), placed = new Set();
  function visit(entry) {
    if (placed.has(entry)) return true;
    if (visiting.has(entry)) fail(`${cutLabel}: vòng lặp attach.prop tại "${entry.pKey}"`);
    const parentId = entry.p.attach?.prop;
    if (parentId !== undefined) {
      const parent = byId.get(parentId);
      visiting.add(entry);
      const available = parent && visit(parent);
      visiting.delete(entry);
      if (!available) {
        if (!entry.carried) fail(`${cutLabel}: prop "${entry.pKey}" không tìm thấy đạo cụ cha "${parentId}" trong cut`);
        state.stageProps.delete(entry.pKey);
        return false;
      }
    }
    placed.add(entry);
    ordered.push(entry);
    return true;
  }
  entries.forEach(visit);
  return ordered;
}

export function stageProps(ctx, b, c) {
  const { plan, registry, commands, effects, planWarnings, overFeetSeen, propEnters, propMotions, layerOf, stage: state } = ctx;
  const { beat, bi, beatLayerIds, lines } = b;
  const { cut, ci, from, to, seg, S, locked, stableStage, focusSet, cutActorLayers, stageGrade, dimLayerIds, cutPropPlacements, cutLabel, propPolish } = c;
  const entries = effectivePropsOf(ctx, b, c);
  const parentIds = new Set(entries.flatMap(({ p }) => p.attach?.prop === undefined ? [] : [p.attach.prop]));
  const propHolders = new Map();
  for (const { p, pi, use, pKey, carried } of propsInParentOrder(entries, parentIds, state, cutLabel)) {
    const name = beat.cuts ? `b${bi}c${ci}-prop${pi}` : `b${bi}-prop${pi}`, layer = layerOf(from, name);
    const pMeta = propMetaFor(use?.name, registry);
    const h = p.height ?? pMeta?.defaultHeight ?? 280;
    let x = typeof p.at === 'number' ? p.at : S.slots[p.at ?? 'center'];
    let y = p.y ?? pMeta?.defaultY ?? S.groundY;
    const holder = holderOf(c, p, propHolders);
    // Keep the first piece as the prop's cut-level mark. Each child also gets its own pose anchor.
    const warnedAnchors = p.attach ? new Set() : null;
    const selection = ctx.selections[use?.key];
    const firstPoint = p.attach ? attachPoint(ctx, c, { p, pKey, h, holder, warnedAnchors, selection }) : null;
    if (firstPoint) ({ x, y } = firstPoint);
    const placedHeight = firstPoint?.height ?? h;
    const propDepth = p.depth ?? holder?.depth ?? 'near';
    const heldGrade = attachmentGrade(c, p, holder);
    const propGrade = p.ambientGrade === false
      ? null
      : heldGrade !== undefined
        ? heldGrade
        : applyDepthAtmosphere(resolveAmbientGrade(stageGrade, plan.ambientGrade, cut.ambientGrade, p.ambientGrade), propDepth);
    const hasPropMotion = !carried && Boolean(p.path || (p.motion && p.motion !== 'none'));
    const overlapsActor = cutActorLayers.some(a => Math.abs((a.x ?? 0) - x) < 210);
    const defaultPropZ = p.depth === 'mid' ? Z.PROP_MID : (p.depth === 'far' || overlapsActor ? Z.PROP_BEHIND_CAST : Z.PROP_FREE);
    const basePropZ = p.z !== undefined ? p.z : (pMeta?.defaultZ !== undefined ? pMeta.defaultZ : defaultPropZ);
    const propDimmed = !locked && !hasPropMotion && basePropZ < Z.FRONT_PROP_MIN && (Boolean(focusSet) || (carried && cut.shot === 'close'));
    const propZ = propDimmed ? Math.min(basePropZ, Z.PROP_DIMMED_MAX) : basePropZ;
    const w = stableStage ? spriteWidth(selection, placedHeight) : undefined;
    const mark = { id: pKey, x, y, h: placedHeight, z: propZ, held: Boolean(p.attach), selectionKey: use?.key, ...(w > 0 ? { w } : {}) };
    cutPropPlacements.push(mark);
    if (!p.attach) {
      const actors = cutActorLayers.filter(a => !a.isOtsShoulder && (!stableStage || (a.behindProp?.prop ?? a.behindProp) !== pKey));
      for (const hit of propsOverFeet([cutPropPlacements.at(-1)], actors)) {
        const key = hit.prop + '>' + hit.who;
        if (!overFeetSeen.has(key)) { overFeetSeen.add(key); planWarnings.push(propOverFeetMessage(cutLabel, hit)); }
      }
    }
    const placement = { x, y, height: h, anchor: 'bottom-center', flipX: !!p.flip, z: propZ };
    let pieces;
    if (p.attach) {
      pieces = emitAttachedLayers(ctx, b, c, { pi, p, pKey, use, name, holder, placement, firstPoint, warnedAnchors, grade: propGrade });
    } else {
      commands.push({ op: 'add-asset', id: name, asset: use.key, from, to, placement });
      seg.actors.push({ layer, depthKey: p.depth ?? (hasPropMotion ? 'near' : 'bg'), parallax: S.parallax });
      if (propGrade) propPolish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-grade`, kind: 'actorGrade', layerId: layer, ...propGrade, from, to, z: Z.POLISH });
      if (p.contactShadow === true) propPolish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-shadow`, kind: 'contactShadow', layerId: layer, x, y, height: h, opacity: propGrade?.shadowOpacity ?? 0.3, dimmed: propDimmed, from, to, z: Math.max(Z.CONTACT_SHADOW_MIN, propZ + Z.CONTACT_SHADOW_OFFSET) });
    }
    if (parentIds.has(pKey)) {
      mark.pieces = pieces ?? [{ layer, from, to, x, y, h, w: spriteWidth(selection, h), flipX: placement.flipX }];
      propHolders.set(pKey, { propId: pKey, pieces: mark.pieces, depth: propDepth, grade: propGrade });
    }
    if (propDimmed) dimLayerIds.push(layer);
    if (!carried && p.enter === 'pop-in' && cut.frames >= 12) commands.push({ op: 'pop-in', layerId: layer, from, frames: 8 });
    if (!carried && p.enter === 'fade-in' && cut.frames >= 12) commands.push({ op: 'fade', layerId: layer, from, to: from + 10, opacity: [0, 1] });
    if (!carried && p.enter === 'drop-in' && cut.frames >= 10) propEnters.push({ layer, type: 'drop-in', from, to, finalY: y });
    if (hasPropMotion) propMotions.push({ layer, motion: p.path ? { path: p.path } : p.motion, from, to, startX: x, startY: y, defaultGroundY: S.groundY });
    if (!carried && p.trail) {
      const tSpec = p.trail === true ? {} : typeof p.trail === 'string' ? { color: p.trail } : p.trail;
      effects.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-trail`, kind: 'trail', layerId: layer, color: tSpec.color ?? 'white', copies: tSpec.copies ?? 3, step: tSpec.step ?? 1, from, to, z: Math.max(Z.PROP_TRAIL_MIN, propZ + Z.TRAIL_OFFSET) });
    }
    if (!carried && p.exit === 'fade-out' && cut.frames >= 12) commands.push({ op: 'fade', layerId: pieces?.at(-1).layer ?? layer, from: to - 10, to, opacity: [1, 0] });
    // a thrown prop is spent when its flight ends: carrying it would replay the throw in every later cut
    const thrown = THROWN_MOTION.test((typeof p.motion === 'string' ? p.motion : p.motion?.type) ?? '');
    if (!carried && thrown) state.stageProps.delete(pKey);
    if (!carried && !thrown) {
      const end = p.path?.at(-1);
      state.stageProps.set(pKey, { p: end ? { ...p, at: end.x, y: end.y } : p, use });
      lines.push('prop: ' + use.name);
    }
    // A held prop exists only as its child layers (added above); its base id may name no layer when the holder's
    // first pose piece starts after the cut does.
    if (!p.attach) beatLayerIds.add(layer);
  }
}

/** Emit lower-body clips and report the clipped layer IDs to Polish. */
export function clipBehindProps(ctx, b, c) {
  const { plan, planWarnings } = ctx, { beat } = b, { ci, cutActorLayers, cutPropPlacements, cutLabel, propPolish } = c;
  const clippedLayers = new Set();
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
        propPolish.push({ id: `${plan.id}-${beat.id}-c${ci}-clip-${ae.who}-${pc.name}`, kind: 'actorClip', layerId: pc.layer, clipBottomPct, from: pc.from, to: pc.to, z: Z.POLISH });
        clippedLayers.add(pc.layer);
      }
    }
  }
  return clippedLayers;
}
