// Director Harness V3 — candidate contract (agreed with Team Cloud 2; field names are fixed).
// Shared, dependency-free helpers: JSON Patch (RFC 6902, add/remove/replace only), the visual hash used to drop
// duplicate candidates, and the strategy interface every candidate generator implements.
//
// Strategy interface (strategies/<name>.mjs):
//   export const STRATEGY = 'source' | 'trajectory' | 'visibility';
//   export function generate(ctx) → Array<{ id, cut, assumptions: string[], limitations: string[], changes?: object[] }>
//   ctx = { cut, cutIndex, ref: {id, from, to}, timeline, anchors, assets, masks, targets, allowedIds, fps }
//   - ctx objects are frozen: never mutate them; return a new cut (structuredClone first).
//   - only `cut.layers` and `cut.fx` may differ from ctx.cut; `id`, `from`, `to`, `intent` stay as they are.
//   - deterministic: same ctx → same output, same order. At most MAX_PER_STRATEGY items. [] when nothing applies.
//   - ids are `<strategy>-NN` (e.g. source-01), stable for the same input.
//   - no asset outside ctx.allowedIds, no NaN/Infinity, opacity in [0,1], h > 0; never delete a needed effect,
//     never hide one (opacity < 0.35 or scale < 0.6× its original), never push it out of frame, never drop or swap an actor.
//   - when an anchor is missing, say so in `limitations` and return no candidate for that item.

export const SCHEMA = Object.freeze({ manifest: 'director-candidates-v1', patch: 'director-patch-v1' });
export const MAX_PER_CUT = 6;
export const MAX_PER_STRATEGY = 3;
export const STRATEGIES = Object.freeze(['original', 'bc', 'source', 'trajectory', 'visibility', 'combined']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const esc = k => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const unesc = k => k.replace(/~1/g, '/').replace(/~0/g, '~');

/** Minimal RFC 6902 diff (add/remove/replace) that turns `a` into `b`. Array removals run from the end. */
export function diff(a, b, path = '') {
  if (Object.is(a, b)) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    const ops = [], n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) ops.push(...diff(a[i], b[i], `${path}/${i}`));
    for (let i = n; i < b.length; i++) ops.push({ op: 'add', path: `${path}/${i}`, value: structuredClone(b[i]) });
    for (let i = a.length - 1; i >= n; i--) ops.push({ op: 'remove', path: `${path}/${i}` });
    return ops;
  }
  if (isObj(a) && isObj(b)) {
    const ops = [];
    for (const k of Object.keys(a)) if (!(k in b)) ops.push({ op: 'remove', path: `${path}/${esc(k)}` });
    for (const k of Object.keys(b)) {
      if (!(k in a)) ops.push({ op: 'add', path: `${path}/${esc(k)}`, value: structuredClone(b[k]) });
      else ops.push(...diff(a[k], b[k], `${path}/${esc(k)}`));
    }
    return ops;
  }
  if (typeof a === 'number' && typeof b === 'number' && a === b) return [];
  return [{ op: 'replace', path, value: structuredClone(b) }];
}

/** Apply add/remove/replace operations to a copy of `doc`. Throws on any other op or a bad path. */
export function applyPatch(doc, ops) {
  let root = structuredClone(doc);
  for (const o of ops) {
    if (!['add', 'remove', 'replace'].includes(o.op)) throw Error(`op ${o.op} not allowed`);
    if (o.path === '') { if (o.op === 'remove') throw Error('cannot remove root'); root = structuredClone(o.value); continue; }
    const keys = o.path.split('/').slice(1).map(unesc), last = keys.pop();
    let parent = root;
    for (const k of keys) { parent = Array.isArray(parent) ? parent[Number(k)] : parent?.[k]; if (parent === undefined) throw Error(`bad path ${o.path}`); }
    if (Array.isArray(parent)) {
      const i = last === '-' ? parent.length : Number(last);
      if (!Number.isInteger(i) || i < 0 || i > parent.length || (o.op !== 'add' && i >= parent.length)) throw Error(`bad index ${o.path}`);
      if (o.op === 'add') parent.splice(i, 0, structuredClone(o.value));
      else if (o.op === 'remove') parent.splice(i, 1);
      else parent[i] = structuredClone(o.value);
    } else {
      if (!isObj(parent)) throw Error(`bad path ${o.path}`);
      if (o.op !== 'add' && !(last in parent)) throw Error(`missing ${o.path}`);
      if (o.op === 'remove') delete parent[last]; else parent[last] = structuredClone(o.value);
    }
  }
  return root;
}

/** Stable JSON with sorted keys and numbers rounded to 0.01 (what can change a pixel, not float noise). */
export function canonical(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : 'NaN';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
/** FNV-1a 64-bit hex of a string (no crypto dependency, same on Windows and Linux). */
export function hash(s) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(s, 'utf8')) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, '0');
}
/** Hash of what a cut draws: layers (tuple defaults filled) and fx. Text such as intent is ignored. */
export function visualHash(cut) {
  const layers = (cut.layers ?? []).map((l, j) => { const [a, cx, cy, h, rot = 0, z = j, flip = 0, op = 1, end = null] = l; return [Number(a), cx, cy, h, rot, z, flip ? 1 : 0, op, end]; });
  return hash(canonical({ layers, fx: cut.fx ?? [] }));
}

/** Every number in a cut's layers and fx is finite, sizes positive, opacity in [0,1]. Returns problems. */
export function geometryProblems(cut) {
  const p = [];
  const walk = (v, path) => { if (typeof v === 'number' && !Number.isFinite(v)) p.push(`${path} = ${v}`); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}/${k}`); };
  walk(cut.layers ?? [], 'layers'); walk(cut.fx ?? [], 'fx');
  (cut.layers ?? []).forEach((l, j) => {
    const [, , , h, , , , op = 1, end] = l;
    if (!(h > 0)) p.push(`layers/${j} h ${h}`);
    if (!(op >= 0 && op <= 1)) p.push(`layers/${j} opacity ${op}`);
    if (end && typeof end === 'object') { if (end.h !== undefined && !(end.h > 0)) p.push(`layers/${j} end.h ${end.h}`); if (end.o !== undefined && !(end.o >= 0 && end.o <= 1)) p.push(`layers/${j} end.o ${end.o}`); }
  });
  return p;
}

export function deepFreeze(o) { if (o && typeof o === 'object' && !ArrayBuffer.isView(o) && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; }
