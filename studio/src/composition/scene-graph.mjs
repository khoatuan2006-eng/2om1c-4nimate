import { socketFor, socketMatrix, validateSockets } from '../../../assets/src/assets/attachment-sockets.mjs';
import { validateParallax } from './parallax.mjs';
import { valueAt } from '../model.mjs';
export const identity = () => [1, 0, 0, 1, 0, 0];
export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
export function inverse(m) {
  const d = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) throw Error('Hệ tọa độ không khả nghịch');
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d,
  ];
}
function localMatrix(layer, frame) {
  const a = layer.asset,
    v = valueAt(layer, frame),
    r = (v.rotation * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r),
    sx = v.scale * (v.flipX ? -1 : 1),
    sy = v.scale * (v.flipY ? -1 : 1),
    m = [c * sx, s * sx, -s * sy, c * sy, 0, 0];
  m[4] = a.left + a.width / 2 + v.x - (m[0] * a.width) / 2 - (m[2] * a.height) / 2;
  m[5] = a.top + a.height / 2 + v.y - (m[1] * a.width) / 2 - (m[3] * a.height) / 2;
  return m;
}
export function inheritedMatrix(layers, id, frame) {
  const l = layers[id];
  if (!l?.parentId) return identity();
  let inherited = worldMatrix(layers, l.parentId, frame);
  if (l.socketBinding) {
    const parent = layers[l.parentId],
      binding = l.socketBinding,
      point = socketFor(parent, binding.name) ?? binding.reference;
    inherited = multiply(
      inherited,
      multiply(socketMatrix(point, parent.asset), inverse(socketMatrix(binding.reference, parent.asset))),
    );
  }
  return multiply(inherited, l.parentInverse);
}
export function worldMatrix(layers, id, frame) {
  const l = layers[id];
  if (!l?.asset) throw Error('Đối tượng thiếu tài nguyên');
  return multiply(inheritedMatrix(layers, id, frame), localMatrix(l, frame));
}
export function hierarchy(layers, id) {
  const chain = [],
    seen = new Set();
  while (id) {
    if (seen.has(id) || chain.length >= 16) throw Error('Nhóm bị vòng lặp hoặc sâu quá 16 cấp');
    seen.add(id);
    const l = layers[id];
    if (!l) throw Error('Đối tượng cha không tồn tại');
    chain.push(id);
    id = l.parentId;
  }
  return chain;
}
export const visibleInHierarchy = (layers, id, frame) =>
  hierarchy(layers, id).every((key) => {
    const a = layers[key].asset;
    return a && frame >= a.from && frame < a.to;
  });
export const layoutLocked = (layers, id) =>
  !!layers[id] &&
  hierarchy(layers, id)
    .slice(1)
    .some((key) => layers[key].layoutLocked);
export function validateHierarchy(layers) {
  for (const [id, l] of Object.entries(layers)) {
    validateSockets(l);
    validateParallax(l);
    if (l.layoutLocked !== undefined && typeof l.layoutLocked !== 'boolean')
      throw Error('Khóa thiết kế không hợp lệ');
    if (l.parentId !== undefined) {
      if (
        typeof l.parentId !== 'string' ||
        !l.asset ||
        !layers[l.parentId]?.asset ||
        id.split('/shot-')[0] !== l.parentId.split('/shot-')[0]
      )
        throw Error('Cha và con phải là tài nguyên cùng cảnh');
      hierarchy(layers, id);
      if (
        !Array.isArray(l.parentInverse) ||
        l.parentInverse.length !== 6 ||
        !l.parentInverse.every(Number.isFinite)
      )
        throw Error('Hệ tọa độ cha không hợp lệ');
      inverse(l.parentInverse);
    }
  }
}
export function attachLayer(document, id, parentId, frame) {
  const next = structuredClone(document),
    l = next.layers[id];
  if (!l?.asset || !next.layers[parentId]?.asset) throw Error('Chọn hai tài nguyên trong cảnh');
  if (l.parentId) throw Error('Tách khỏi cha hiện tại trước khi gắn lại');
  if (l.camera?.enabled) throw Error('Tắt máy quay của đối tượng trước khi gắn vào cha');
  delete l.camera;
  if (
    layoutLocked(next.layers, id) ||
    next.layers[parentId].layoutLocked ||
    layoutLocked(next.layers, parentId)
  )
    throw Error('Mở khóa thiết kế trước khi gắn');
  if (hierarchy(next.layers, parentId).includes(id))
    throw Error('Không thể gắn cha vào chính nó hoặc con của nó');
  if (!visibleInHierarchy(next.layers, id, frame) || !visibleInHierarchy(next.layers, parentId, frame))
    throw Error('Cha và con phải cùng xuất hiện tại mốc gắn');
  l.parentId = parentId;
  l.parentInverse = inverse(worldMatrix(document.layers, parentId, frame));
  validateHierarchy(next.layers);
  return next;
}
export function subtree(layers, id) {
  return Object.keys(layers).filter((key) => hierarchy(layers, key).includes(id));
}
export function duplicateAssembly(document, id, scene, newId) {
  const next = structuredClone(document),
    ids = subtree(next.layers, id),
    map = new Map(ids.map((key) => [key, scene + '/shot-0/user-' + newId()]));
  for (const key of ids) {
    const l = structuredClone(next.layers[key]);
    if (map.has(l.parentId)) l.parentId = map.get(l.parentId);
    next.layers[map.get(key)] = l;
  }
  const root = next.layers[map.get(id)];
  root.base ??= {};
  root.base.x = (root.base.x ?? 0) + 40;
  for (const k of root.keys?.x ?? []) k.value += 40;
  return { document: next, id: map.get(id) ?? id };
}
export function deleteAssembly(document, id) {
  const next = structuredClone(document);
  for (const key of subtree(next.layers, id)) delete next.layers[key];
  return next;
}
/** Bake the visible interval to integer-frame keys before releasing the parent. */
export function detachLayer(document, id) {
  const next = structuredClone(document),
    l = next.layers[id];
  if (!l?.parentId) return next;
  if (layoutLocked(next.layers, id)) throw Error('Mở khóa thiết kế của cha trước khi tách');
  const chain = hierarchy(document.layers, id),
    from = Math.max(...chain.map((k) => document.layers[k].asset.from)),
    to = Math.min(...chain.map((k) => document.layers[k].asset.to));
  if (from >= to) throw Error('Nhóm không có khoảng hiển thị chung');
  const keys = { x: [], y: [], rotation: [], scale: [], flipX: [], flipY: [] };
  for (let frame = from; frame < to; frame++) {
    const m = worldMatrix(document.layers, id, frame),
      a = l.asset,
      scale = Math.hypot(m[0], m[1]),
      values = {
        x: m[4] + (m[0] * a.width) / 2 + (m[2] * a.height) / 2 - a.left - a.width / 2,
        y: m[5] + (m[1] * a.width) / 2 + (m[3] * a.height) / 2 - a.top - a.height / 2,
        scale,
        rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI,
        flipX: false,
        flipY: m[0] * m[3] - m[1] * m[2] < 0,
      };
    for (const field of Object.keys(keys))
      keys[field].push({ frame, value: values[field], easing: 'linear' });
  }
  l.keys = { ...l.keys, ...keys };
  l.asset.from = from;
  l.asset.to = to;
  const root = document.layers[chain.at(-1)];
  if (root.camera) {
    l.camera = structuredClone(root.camera);
    for (const field of ['x', 'y', 'scale']) {
      l.camera.keys[field] = Array.from({ length: to - from }, (_, i) => ({
        frame: from + i,
        value: valueAt({ base: root.camera.base, keys: root.camera.keys }, from + i)[field],
        easing: 'linear',
      }));
    }
    const depthSource = chain.find((key) => document.layers[key].depth !== undefined);
    l.depth = depthSource ? document.layers[depthSource].depth : 1;
  }
  delete l.parentId;
  delete l.parentInverse;
  delete l.socketBinding;
  return next;
}
