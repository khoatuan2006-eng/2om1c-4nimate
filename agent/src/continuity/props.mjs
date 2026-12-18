import { boxArea, intersectionArea, stageBox } from '../../../studio/src/scene-compiler/boxes.mjs';
import { matchCatalogItem } from '../../../assets/src/semantic-catalog.mjs';
import { propId } from './world.mjs';

const normalize = name => name.normalize('NFC').trim().toLowerCase();

export function propIdentity(catalog = []) {
  const byRef = new Map(catalog.filter(asset => asset.type === 'props').flatMap(asset => [[asset.id, asset], [normalize(asset.name), asset]]));
  return prop => {
    const asset = byRef.get(prop.prop) ?? byRef.get(normalize(prop.prop));
    const group = asset && Object.values(asset.groups).find(items => items.length);
    const item = group && (prop.item === undefined ? group[0] : matchCatalogItem(group, prop.item).item);
    return JSON.stringify([asset?.id ?? prop.prop, item?.id ?? prop.item ?? 0, prop.attach?.who ?? null, prop.attach?.prop ?? null]);
  };
}

export const sameProp = (a, b, identity) => propId(a) === propId(b) || identity(a) === identity(b);

// An insert can use a combined sprite instead of the separate pieces from the previous scene.
// Only retire a carried free prop when a similarly sized, explicitly authored prop occupies its footprint.
export function substitutesProp(oldMark, newMark) {
  if (!oldMark || !newMark || oldMark.held || newMark.held || !(oldMark.w > 0 && newMark.w > 0) ||
      Math.abs(oldMark.z - newMark.z) > 48 || Math.min(oldMark.h, newMark.h) < 0.5 * Math.max(oldMark.h, newMark.h)) return false;
  const oldBox = stageBox(oldMark.x, oldMark.y, oldMark.w, oldMark.h);
  const newBox = stageBox(newMark.x, newMark.y, newMark.w, newMark.h);
  return intersectionArea(oldBox, newBox) >= 0.6 * Math.min(boxArea(oldBox), boxArea(newBox));
}

export function authoredProps(readings) {
  return readings.flatMap(({ cut, ir }) => cut.props.map(prop => ({ prop, mark: ir?.props.find(p => p.id === propId(prop)) })));
}

export function sourcePosition(prop, saved) {
  if (!saved || prop.attach || prop.path) return prop;
  const position = {};
  if (prop.at === undefined && Number.isFinite(saved.at)) position.at = saved.at;
  if (prop.y === undefined && Number.isFinite(saved.y)) position.y = saved.y;
  return Object.keys(position).length ? { ...prop, ...position } : prop;
}
