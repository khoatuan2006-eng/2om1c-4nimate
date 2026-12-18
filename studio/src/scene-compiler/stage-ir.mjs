import { spriteWidth } from './boxes.mjs';
import { STAGE_IR_VERSION } from '../composition/ir-versions.mjs';
import { ANCHOR_POINTS } from '../../../assets/src/pose-anchors.mjs';
import { PROP_ANCHOR_POINTS } from './attachment.mjs';

const validAnchor = (anchor, allowed) => allowed.includes(anchor?.point) && typeof anchor.estimated === 'boolean' &&
  [anchor.x, anchor.y].every(Number.isFinite);

function validGrips(segment) {
  const { anchors, grips, placement } = segment;
  if (anchors === undefined) return grips === undefined;
  return Array.isArray(anchors) && anchors.length === 2 && [...anchors].every(a => validAnchor(a, ANCHOR_POINTS)) &&
    anchors[0].point === segment.point && anchors[0].x === segment.x && anchors[0].y === segment.y &&
    anchors[0].estimated === segment.estimated && anchors[0].point !== anchors[1].point &&
    Array.isArray(grips) && grips.length === 2 && [...grips].every(g => Number.isFinite(g) && g >= 0 && g <= 1) && grips[0] < grips[1] &&
    Number.isFinite(placement?.rotation) && Number.isFinite(placement.height) && placement.height > 0;
}

export function validateStageIR(ir) {
  if (ir?.version !== STAGE_IR_VERSION || typeof ir.sceneId !== 'string' || !Array.isArray(ir.cuts)) {
    throw Error(`Stage IR cần version ${STAGE_IR_VERSION}, sceneId và cuts`);
  }
  let end = 0;
  for (const cut of ir.cuts) {
    if (!cut || typeof cut.beatId !== 'string' || !Number.isInteger(cut.cutIndex) ||
        !Number.isInteger(cut.from) || !Number.isInteger(cut.to) || cut.from < end || cut.to <= cut.from ||
        ![cut.actors, cut.props, cut.attachments, cut.bubbles, cut.camera?.midKeys].every(Array.isArray) ||
        ![cut.camera.a, cut.camera.b, ...cut.camera.midKeys].every(key =>
          key && [key.x, key.y, key.scale].every(Number.isFinite) && key.scale > 0)) {
      throw Error(`Stage IR ${ir.sceneId}: cut không hợp lệ tại frame ${cut?.from}`);
    }
    if (cut.attachments.length) {
      const parentPieces = new Map(cut.actors.flatMap(actor => (actor?.pieces ?? []).map(piece => [piece?.layerId, piece])));
      const propPieces = new Map(cut.props.flatMap(prop => (prop?.pieces ?? []).map(piece => [piece.layerId, { ...piece, propId: prop.id }])));
      for (const attachment of cut.attachments) {
        const segment = attachment?.segment, propParent = attachment?.parentProp !== undefined;
        const parent = (propParent ? propPieces : parentPieces).get(attachment?.parentLayerId);
        if (typeof attachment?.layerId !== 'string' || !parent || !segment ||
            !Number.isInteger(segment.from) || !Number.isInteger(segment.to) ||
            segment.from < cut.from || segment.to > cut.to || segment.to <= segment.from ||
            segment.from !== parent.from || segment.to !== parent.to ||
            (propParent ? attachment.parentProp !== parent.propId || segment.pose !== undefined || segment.anchors !== undefined
              : typeof segment.pose !== 'string' || segment.pose !== parent.pose) ||
            !validAnchor(segment, propParent ? PROP_ANCHOR_POINTS : ANCHOR_POINTS) || !validGrips(segment) ||
            ![segment.placement?.x, segment.placement?.y].every(Number.isFinite)) {
          throw Error(`Stage IR ${ir.sceneId}: attachment không hợp lệ tại frame ${cut.from}`);
        }
      }
    }
    end = cut.to;
  }
  return ir;
}

/** Where the face sits on a figure, as fractions of its height: [centre offset from the figure's centre line (before
 * flipX), half width, top and bottom above the feet]. From the face part of the selection; null without one. */
export function faceBoxOf(sel) {
  const f = sel?.parts?.length > 1 ? sel.parts.at(-1) : null;
  if (!f || !(sel.height > 0) || !(f.width > 0)) return null;
  const r = v => +(v / sel.height).toFixed(4);
  return [r(f.left + f.width / 2 - sel.width / 2), r(f.width / 2), r(sel.height - f.top), r(sel.height - f.top - f.height)];
}

// Stage-space placement before motion and projection. Bubble rectangles are already in screen space.
export function snapshotStageCut(cut, beatId, selections, attachments) {
  const { ci, from, to, seg, S, camSpan, cutActorLayers, cutPropPlacements } = cut;
  return {
    beatId, cutIndex: ci, from, to,
    location: seg.name,
    backgroundLayerId: seg.layerId,
    groundY: S.groundY,
    shot: cut.cut.shot ?? 'medium',
    angle: cut.cutAngle,
    camera: { a: { ...camSpan.a }, b: { ...camSpan.b }, midKeys: camSpan.midKeys.map(key => ({ ...key })) },
    actors: cutActorLayers.map(a => ({
      who: a.who, x: a.x, y: a.y, h: a.h, z: a.z, flipX: a.flipX, depth: a.depth, framing: a.framing,
      pose: a.pieces[0].use.pose, face: a.pieces[0].use.face ?? null,
      ...(faceBoxOf(selections?.[a.pieces[0].use.key]) ? { faceBox: faceBoxOf(selections[a.pieces[0].use.key]) } : {}),
      pieces: a.pieces.map(p => ({
        layerId: p.layer, from: p.from, to: p.to, x: p.x, w: spriteWidth(selections[p.use.key], a.h),
        pose: p.use.pose, face: p.use.face ?? null,
      })),
    })),
    props: cutPropPlacements.map(p => ({
      id: p.id, x: p.x, y: p.y, h: p.h, z: p.z, held: p.held,
      w: spriteWidth(selections[p.selectionKey], p.h),
      ...(p.pieces ? { pieces: p.pieces.map(({ layer, from, to }) => ({ layerId: layer, from, to })) } : {}),
    })),
    attachments: attachments.map(({ layer, holderLayer, segment, parentProp }) => ({
      layerId: layer, parentLayerId: holderLayer, segment, ...(parentProp !== undefined ? { parentProp } : {}),
    })),
  };
}

// Beat-level dialogue may emit bubbles after all of its cuts have been compiled.
export function finishStageIR(sceneId, cuts, panels) {
  const speech = panels.filter(p => p.style === 'speech');
  return validateStageIR({
    version: STAGE_IR_VERSION, sceneId,
    cuts: cuts.map(c => ({
      ...c,
      bubbles: speech.filter(p => p.from < c.to && p.to > c.from).map(p => ({
        id: p.id, from: Math.max(c.from, p.from), to: Math.min(c.to, p.to), text: p.text,
        left: p.left, top: p.top, width: p.width, tailTipX: p.tailTipX, tailTipY: p.tailTipY,
        speakerLayerId: p.speakerLayerId,
      })),
    })),
  });
}
