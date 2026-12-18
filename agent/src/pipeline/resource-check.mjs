// Resource check before compile: every pose, face, prop and location a direction names must exist for that character
// or in the casting lock. Run on the raw direction (both the actors[] form and the stage DSL), so a missing face is
// reported in the same round as the structure errors, not one round later when the compiler or Studio rejects it.
import { isDslStage } from './direction-dsl.mjs';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keysOf = o => Object.keys(o ?? {});

/** The names a character can take for `kind` ('pose' | 'face'), or null when nothing is known (no palette, no inventory). */
export function allowedNames(entry, kind) {
  if (!entry) return null;
  if (kind === 'face' && entry.omitFace) return null; // the guard's omitFace rule owns this case
  const palette = kind === 'pose' ? entry.posePalette : entry.facePalette;
  const inventory = kind === 'pose' ? entry.inventory?.poses : entry.inventory?.faces;
  // only a known inventory says what the asset really has; a palette alone is a curated subset
  if (!Array.isArray(inventory) || !inventory.length) return null;
  return [...new Set([...keysOf(palette), ...inventory])];
}

function nameOk(value, entry, kind) {
  if (typeof value !== 'string' || !value.trim()) return true;
  const v = value.trim(), palette = kind === 'pose' ? entry?.posePalette : entry?.facePalette;
  if (Object.entries(palette ?? {}).some(([k, gloss]) => k === v || String(gloss).toLowerCase() === v.toLowerCase())) return true;
  const allowed = allowedNames(entry, kind);
  return allowed === null || allowed.includes(v);
}

const list = names => names.length > 24 ? `${names.slice(0, 24).join(', ')}, …` : names.join(', ');

/**
 * Every pose/face/prop/location in `direction` checked against `castingLock`. Returns blocking errors, each with the
 * names that exist and the way to fix it in a patch.
 */
export function checkDirectionResources(direction, castingLock) {
  const errors = [];
  if (!isRecord(direction) || !isRecord(castingLock)) return { errors };
  const cast = castingLock.cast ?? {}, propAliases = keysOf(castingLock.props), locations = keysOf(castingLock.locations);
  const propAssets = new Set(Object.values(castingLock.props ?? {}).map(p => p?.asset).filter(Boolean));
  const locAssets = new Set(Object.values(castingLock.locations ?? {}).map(l => l?.asset).filter(Boolean));
  const declaredIds = new Set();

  const checkName = (where, who, kind, value, how) => {
    const entry = cast[who];
    if (!entry || nameOk(value, entry, kind)) return;
    const allowed = allowedNames(entry, kind) ?? [];
    errors.push(`${where}: ${kind} "${value}" không có ở ${who} (có: ${list(allowed)}) — ${how(`đổi sang một ${kind} trong danh sách`)}`);
  };
  const checkActor = (a, where, how) => {
    if (!isRecord(a) || typeof a.who !== 'string') return;
    if (!cast[a.who]) { errors.push(`${where}: diễn viên "${a.who}" chưa có trong casting-lock (có: ${list(keysOf(cast))})`); return; }
    checkName(where, a.who, 'pose', a.pose, how);
    checkName(where, a.who, 'face', a.face, how);
    for (const [i, step] of (Array.isArray(a.faceSteps) ? a.faceSteps : []).entries()) {
      checkName(`${where}.faceSteps[${i}]`, a.who, 'pose', step?.pose, how);
      checkName(`${where}.faceSteps[${i}]`, a.who, 'face', step?.face, how);
    }
  };
  const checkProps = (props, where, how) => {
    for (const [i, p] of (Array.isArray(props) ? props : []).entries()) {
      if (!isRecord(p)) continue;
      if (typeof p.prop === 'string' && !Object.hasOwn(castingLock.props ?? {}, p.prop) && !propAssets.has(p.prop) && !declaredIds.has(p.prop)) {
        errors.push(`${where}.props[${i}]: đạo cụ "${p.prop}" chưa có trong casting-lock (có: ${list(propAliases) || 'không có'}) — ${how}`);
      }
      if (typeof p.id === 'string') declaredIds.add(p.id);
    }
  };
  const checkLocation = (loc, where) => {
    const key = typeof loc === 'string' ? loc : loc?.asset;
    if (typeof key === 'string' && !locations.includes(key) && !locAssets.has(key)) errors.push(`${where}: bối cảnh "${key}" chưa có trong casting-lock (có: ${list(locations) || 'không có'})`);
  };

  const staged = isDslStage(direction);
  if (staged && isRecord(direction.stage)) {
    for (const [id, spec] of Object.entries(isRecord(direction.stage.props) ? direction.stage.props : {})) declaredIds.add(isRecord(spec) && spec.id ? spec.id : id);
  } else checkLocation(direction.location, 'location');

  for (const beat of Array.isArray(direction.beats) ? direction.beats : []) {
    if (!isRecord(beat)) continue;
    const ref = beat.ref ?? '?';
    // a recipe's own poses: {alias: {pose, face}}
    if (isRecord(beat.poses)) for (const [who, pf] of Object.entries(beat.poses)) {
      const how = fix => `${fix}: patch {"ref":"${ref}","set":{"poses":{…}}} gửi lại cả "poses"`;
      if (isRecord(pf)) { checkName(`beat ${ref}.poses.${who}`, who, 'pose', pf.pose, how); checkName(`beat ${ref}.poses.${who}`, who, 'face', pf.face, how); }
    }
    const cuts = Array.isArray(beat.cuts) && beat.cuts.length ? beat.cuts.map((c, i) => [c, i]) : [[beat, undefined]];
    for (const [cut, i] of cuts) {
      if (!isRecord(cut)) continue;
      const where = i === undefined ? `beat ${ref}` : `beat ${ref}[${i}]`;
      const at = i === undefined ? `{"ref":"${ref}"` : `{"ref":"${ref}","cutIndex":${i}`;
      if (cut.location !== undefined && !staged) checkLocation(cut.location, `${where}.location`);
      for (const [ai, a] of (Array.isArray(cut.actors) ? cut.actors : []).entries()) checkActor(a, `${where}.actors[${ai}]`, fix => `${fix}: patch ${at},"set":{"actors":[…]}} gửi lại CẢ mảng actors của ${i === undefined ? 'beat' : 'cut'} này`);
      checkProps(cut.props, where, `đổi alias, hoặc bỏ phần tử đó: patch ${at},"set":{"props":[…]}} gửi lại cả mảng props (hoặc "remove":["props"])`);
      if (staged && isRecord(cut.act)) for (const [who, value] of Object.entries(cut.act)) {
        const how = fix => `${fix}: patch ${at},"set":{"act":{…}}} gửi lại cả "act" của cut này`;
        const pf = typeof value === 'string' ? (([pose, face]) => ({ pose, face }))(value.split('/').map(x => x.trim())) : isRecord(value) ? value : {};
        checkName(`${where}.act.${who}`, who, 'pose', pf.pose, how);
        checkName(`${where}.act.${who}`, who, 'face', pf.face, how);
      }
    }
  }
  return { errors };
}
