// Each attachment follows a character's pose socket(s) or a point on its parent prop. Emit one child per parent piece
// so the attachment inherits motion and is visible over that piece's frame range.
import { ANCHOR_POINTS, resolveAnchor } from '../../../assets/src/pose-anchors.mjs';
import { inverse, worldMatrix } from '../composition/scene-graph.mjs';
import { Z } from './constants.mjs';
import { spriteWidth } from './boxes.mjs';
import { fail } from './context.mjs';

export const ATTACH_KEYS = Object.freeze(['who', 'prop', 'point', 'points', 'grips', 'dx', 'dy', 'pivot']);
export const ATTACH_PIVOTS = Object.freeze(['center', 'bottom']);
export const ATTACH_OFFSET_MAX = 600;
const PROP_ANCHORS = Object.freeze({ center: [0, 0], top: [0, -0.5], bottom: [0, 0.5], left: [-0.5, 0], right: [0.5, 0] });
export const PROP_ANCHOR_POINTS = Object.freeze(Object.keys(PROP_ANCHORS));

/** Schema of `prop.attach` (called by validate.mjs with its own fail/keys so messages stay the plan validator's). */
export function validateAttach(p, plan, where, { fail: reject, keys }) {
  const a = p.attach;
  if (!a || typeof a !== 'object' || Array.isArray(a)) reject(where + ': prop.attach phải là object');
  keys(a, ATTACH_KEYS, where + '.prop.attach');
  if ((a.who === undefined) === (a.prop === undefined)) reject(where + ': prop.attach cần đúng một trong who hoặc prop');
  if (a.who !== undefined && !(a.who in plan.cast)) reject(where + ': prop.attach.who "' + a.who + '" không có trong cast');
  if (a.prop !== undefined && (typeof a.prop !== 'string' || !a.prop.trim())) reject(where + ': prop.attach.prop cần id đạo cụ cha');
  if (a.prop !== undefined && a.prop === (p.id ?? `${p.prop}:${p.item ?? 0}`)) reject(where + ': prop.attach.prop không thể trỏ vào chính nó');
  const allowedPoints = a.prop === undefined ? ANCHOR_POINTS : PROP_ANCHOR_POINTS;
  if (a.points !== undefined) {
    if (a.point !== undefined || a.prop !== undefined || !Array.isArray(a.points) || a.points.length !== 2 ||
        a.points[0] === a.points[1] || ![...a.points].every(point => allowedPoints.includes(point))) {
      reject(where + ': prop.attach.points cần hai điểm neo khác nhau trên cùng nhân vật');
    }
    if (a.dx !== undefined || a.dy !== undefined || a.pivot !== undefined) reject(where + ': prop.attach.points không dùng cùng dx/dy/pivot');
    if (a.grips !== undefined && (!Array.isArray(a.grips) || a.grips.length !== 2 ||
        ![...a.grips].every(t => Number.isFinite(t) && t >= 0 && t <= 1) || a.grips[0] >= a.grips[1])) {
      reject(where + ': prop.attach.grips cần hai tỉ lệ tăng dần trong [0, 1]');
    }
  } else {
    if (!allowedPoints.includes(a.point)) reject(where + ': prop.attach.point phải thuộc ' + allowedPoints.join('/'));
    if (a.grips !== undefined) reject(where + ': prop.attach.grips cần points');
  }
  for (const k of ['dx', 'dy']) if (p.attach[k] !== undefined && (!Number.isFinite(p.attach[k]) || Math.abs(p.attach[k]) > ATTACH_OFFSET_MAX)) reject(where + ': prop.attach.' + k + ` cần trong [-${ATTACH_OFFSET_MAX}, ${ATTACH_OFFSET_MAX}]`);
  if (p.attach.pivot !== undefined && !ATTACH_PIVOTS.includes(p.attach.pivot)) reject(where + ': prop.attach.pivot ' + ATTACH_PIVOTS.join('|'));
  if (p.at !== undefined || p.y !== undefined) reject(where + ': prop có attach thì bỏ at/y (vị trí lấy từ điểm neo)');
  if (p.motion !== undefined) reject(where + ': prop có attach không dùng motion');
  if (p.path !== undefined) reject(where + ': prop có attach không dùng path');
}

/** The holder of an attached prop in this cut (never the out-of-focus OTS shoulder), or null for a free prop. */
export function holderOf(c, p, propHolders) {
  if (!p.attach) return null;
  if (p.attach.prop !== undefined) return propHolders.get(p.attach.prop);
  return c.cutActorLayers.find(a => a.who === p.attach.who && !a.isOtsShoulder);
}

function actorAnchor(ctx, cutLabel, holder, piece, point, warnedAnchors) {
  const { asset, pose } = piece.use;
  const pt = resolveAnchor({
    asset, pose, x: holder.x, placeX: piece.x ?? holder.placeX, y: holder.y, h: holder.h, flipX: holder.flipX,
  }, point, ctx.poseAnchors);
  if (!pt) fail(`${cutLabel}: pose "${pose}" của ${asset} chưa hiệu chỉnh điểm "${point}" trong pose-anchors.json (node visual-editor/pose-anchor-cli.mjs)`);
  if (!pt.calibrated) {
    const warning = `${cutLabel}: điểm "${point}" của ${asset}/${pose} dùng vị trí ước lượng — nên hiệu chỉnh trong pose-anchors.json`;
    if (!warnedAnchors?.has(warning)) {
      ctx.planWarnings.push(warning);
      warnedAnchors?.add(warning);
    }
  }
  return { x: pt.x, y: pt.y, estimated: !pt.calibrated };
}

function propAnchor(piece, point, dx, dy) {
  const [nx, ny] = PROP_ANCHORS[point];
  const r = (piece.rotation ?? 0) * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
  const px = (nx * piece.w + dx) * (piece.flipX ? -1 : 1), py = ny * piece.h + dy;
  return { x: piece.x + px * cs - py * sn, y: piece.y - piece.h / 2 + px * sn + py * cs };
}

/** Resolve the socket geometry and the bottom-centre placement of one child piece. */
export function attachPoint(ctx, c, { p, pKey, h, holder, piece = holder?.pieces[0], warnedAnchors, selection }) {
  const { cutLabel } = c;
  const { point, points, grips = [0, 1], dx = 0, dy = 0, pivot = 'center' } = p.attach;
  if (!holder) fail(`${cutLabel}: prop "${pKey}" gắn vào ${p.attach.who} nhưng nhân vật này không đứng trong cut`);
  if (holder.propId !== undefined) {
    const { x, y } = propAnchor(piece, point, dx, dy);
    return { x: Math.round(x), y: Math.round(y + (pivot === 'center' ? h / 2 : 0)), anchor: { ...propAnchor(piece, point, 0, 0), estimated: false } };
  }
  if (!points) {
    const anchor = actorAnchor(ctx, cutLabel, holder, piece, point, warnedAnchors);
    return {
      x: Math.round(anchor.x + dx * (holder.flipX ? -1 : 1)),
      y: Math.round(anchor.y + dy + (pivot === 'center' ? h / 2 : 0)),
      anchor,
    };
  }
  const anchors = points.map(point => ({ point, ...actorAnchor(ctx, cutLabel, holder, piece, point, warnedAnchors) }));
  const [a, b] = anchors, vx = b.x - a.x, vy = b.y - a.y;
  const width = spriteWidth(selection, h), gripGap = grips[1] - grips[0];
  const height = h * Math.hypot(vx, vy) / (width * gripGap);
  const scale = height / selection?.height;
  if (!Number.isFinite(scale) || scale < 0.01 || scale > 100) fail(`${cutLabel}: prop "${pKey}" không thể đặt theo hai điểm neo với tỉ lệ sprite trong [0.01, 100]`);
  const centre = (0.5 - grips[0]) / gripGap;
  const rotation = Math.atan2(vy, vx) * 180 / Math.PI + (p.flip ? 180 : 0);
  const firstAnchor = { x: a.x, y: a.y, estimated: a.estimated };
  return { x: a.x + centre * vx, y: a.y + centre * vy + height / 2, height, rotation, anchor: firstAnchor, anchors };
}

/** An attached prop without its own grade or depth takes the holder's light; undefined = grade it like a free prop. */
export function attachmentGrade(c, p, holder) {
  if (p.attach && p.ambientGrade === undefined && p.depth === undefined) {
    return holder?.propId === undefined ? c.gradeByWho.get(p.attach.who) ?? null : holder.grade;
  }
  return undefined;
}

/** One child layer per piece of the holder, retaining geometry if the child itself holds other props. */
export function emitAttachedLayers(ctx, b, c, { pi, p, pKey, use, name, holder, placement, firstPoint, warnedAnchors, grade }) {
  const { plan, commands, attachments, layerOf } = ctx, { beat, beatLayerIds } = b, { ci, propPolish } = c;
  const selection = ctx.selections[use.key];
  return holder.pieces.map((piece, k) => {
    const id = k ? `${name}-p${k}` : name, childLayer = layerOf(piece.from, id);
    const point = k === 0 ? firstPoint : attachPoint(ctx, c, { p, pKey, h: placement.height, holder, piece, warnedAnchors, selection });
    const { x, y, anchor, anchors, height = placement.height, rotation } = point;
    commands.push({ op: 'add-asset', id, asset: use.key, from: piece.from, to: piece.to, placement: { ...placement, x, y, height } });
    attachments.push({
      layer: childLayer, holderLayer: piece.layer,
      ...(holder.propId !== undefined ? { parentProp: holder.propId } : {}),
      ...(rotation !== undefined ? { rotation } : {}),
      segment: {
        from: piece.from, to: piece.to,
        ...(piece.use ? { pose: piece.use.pose } : {}),
        point: p.attach.point ?? p.attach.points[0], ...anchor,
        ...(anchors ? { anchors, grips: p.attach.grips ?? [0, 1] } : {}),
        placement: { x, y, ...(rotation !== undefined ? { rotation, height } : {}) },
      },
    });
    if (grade) propPolish.push({ id: `${plan.id}-${beat.id}-c${ci}-prop${pi}-grade${k ? `-p${k}` : ''}`, kind: 'actorGrade', layerId: childLayer, ...grade, from: piece.from, to: piece.to, z: Z.POLISH });
    beatLayerIds.add(childLayer);
    return { layer: childLayer, from: piece.from, to: piece.to, x, y, h: height, w: spriteWidth(selection, height), flipX: placement.flipX, rotation };
  });
}

/** Attached props become real children of the character layer. parentInverse cancels the holder's upright rest
 *  placement, which is what the anchor was read from. */
export function parentAttachments(document, attachments) {
  for (const hp of attachments) {
    const prop = document.layers[hp.layer], holder = document.layers[hp.holderLayer];
    if (!prop || !holder) continue;
    if (hp.rotation !== undefined) prop.base.rotation = hp.rotation;
    prop.parentId = hp.holderLayer;
    const rotation = hp.parentProp === undefined ? 0 : holder.base?.rotation ?? 0;
    prop.parentInverse = inverse(worldMatrix({ rest: { asset: holder.asset, base: { ...holder.base, rotation } } }, 'rest', holder.asset.from));
  }
}
