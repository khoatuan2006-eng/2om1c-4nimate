// Agent E — Studio path (execution path B): take3 timeline <-> Studio document, through the existing adapter
// (s06-evaluation/adapter.mjs buildScene) and the Studio's own authoring operations (authoring-operations.mjs).
// The inverse mapping (document -> take3) is written here and tested by a round trip (studio.test.mjs).
import { buildScene } from '../../../s06-evaluation/adapter.mjs';
import { applyAuthoringOperations } from '../../../../authoring-operations.mjs';
import { valueAt } from '../../../../model.mjs';

export const TAG = 'T2';
const ID_RE = /^(.*)\/shot-(\d+)\/op-([A-Za-z0-9]+)-(\d+)$/;
const r3 = v => Math.round(v * 1000) / 1000;

/** Studio scene + document of a take (the exact mapping the evaluator and the renderer use). */
export function takeToStudio(take, { template, assets }) {
  const built = buildScene(take, { template, assets, tag: TAG });
  if (built.problems.length) throw new Error('adapter: ' + built.problems.join('; '));
  built.adapterRepairs = repairBeats(built.scene.document);
  return built;
}
/**
 * Adapter defect found by the Studio validator: buildScene copies the template's document.beats, whose layerIds point to
 * the template's own layers (op-b0c0-kisame, ...), which the adapter replaced. validateDocument (run by every authoring
 * operation) rejects such a document, so no Studio operation can run on it. Repair: keep only layer ids that exist.
 * Beats are not drawn and not part of take3, so this changes no pixel and no tuple. Returns the number of ids dropped.
 */
export function repairBeats(document) {
  let dropped = 0;
  for (const b of document.beats?.items ?? []) {
    if (!Array.isArray(b.layerIds)) continue;
    const keep = b.layerIds.filter(id => document.layers[id]);
    dropped += b.layerIds.length - keep.length; b.layerIds = keep;
  }
  return dropped;
}

/** Asset id of a document layer: the first part's image file identifies the library asset (also after replace-asset). */
export function assetIdOfLayer(layer, assets) {
  const srcs = (layer.asset.parts ?? []).map(p => p.src).join('|');
  for (const [id, a] of Object.entries(assets)) if ((a.parts ?? []).map(p => p.src).join('|') === srcs && a.type === layer.asset.type) return Number(id);
  return null;
}

/**
 * Screen tuple of one document layer at a frame, in take3 terms {cx, cy, h, rot, flip, op}. Handles a layer whose
 * asset was swapped by the Studio's replace-asset: replaceStoryboardAsset keeps the OLD box (width/height) and fits the
 * new parts inside it (bottom-aligned for characters), so the image centre is not the box centre any more.
 */
export function layerTuple(layer, asset, frame) {
  const v = valueAt(layer, frame), a = layer.asset, W = a.width, H = a.height;
  const p0 = a.parts[0], s0 = asset.parts[0];
  const factor = p0.width / s0.width, dx = p0.left - s0.left * factor, dy = p0.top - s0.top * factor;
  const icx = dx + asset.width * factor / 2, icy = dy + asset.height * factor / 2;
  const r = v.rotation * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), sx = v.scale * (v.flipX ? -1 : 1), sy = v.scale * (v.flipY ? -1 : 1);
  const ux = icx - W / 2, uy = icy - H / 2;
  const Cx = (a.left ?? 0) + W / 2 + v.x, Cy = (a.top ?? 0) + H / 2 + v.y;
  return { cx: r3(Cx + c * sx * ux - s * sy * uy), cy: r3(Cy + s * sx * ux + c * sy * uy), h: r3(v.scale * asset.height * factor), rot: r3(v.rotation), flip: v.flipX ? 1 : 0, op: r3(v.opacity) };
}

/**
 * Inverse mapping: Studio document (+ scene effects) -> take3 timeline. `base` is the take the document was built from:
 * cut ids, frames, review text and any fx object that was not touched are copied from it so an untouched cut maps back
 * byte-identical. Layers keep their listing order (op-<tag>-<j+1>); z is read from base.z.
 */
export function studioToTake(document, effects, base, { template, assets }) {
  const out = { ...structuredClone(base), cuts: [] };
  const byFrom = new Map();
  for (const [id, layer] of Object.entries(document.layers)) {
    const m = ID_RE.exec(id); if (!m) continue;
    const from = Number(m[2]), j = Number(m[4]) - 1;
    (byFrom.get(from) ?? byFrom.set(from, []).get(from)).push({ j, layer });
  }
  for (const bc of base.cuts) {
    const rows = (byFrom.get(bc.from) ?? []).sort((a, b) => a.j - b.j);
    const layers = rows.map(({ j, layer }) => {
      const aid = assetIdOfLayer(layer, assets), asset = assets[aid];
      if (aid === null) throw new Error(`${bc.id}: không nhận ra asset của layer ${j}`);
      const st = layerTuple(layer, asset, bc.from), en = layerTuple(layer, asset, bc.to - 1);
      const z = layer.base?.z ?? j;
      const t = [aid, st.cx, st.cy, st.h, st.rot, z, st.flip, st.op];
      const keyed = Object.values(layer.keys ?? {}).some(k => k?.length);
      const orig = bc.layers?.[j];
      if (keyed) t.push({ x: en.cx, y: en.cy, h: en.h, r: en.rot, o: en.op });
      // an untouched tuple maps back to itself exactly (no float noise)
      if (orig && orig[0] === aid && near(orig, t)) return structuredClone(orig);
      return t;
    });
    const fx = effects.filter(e => e._cut === bc.id).map(e => e._orig ? structuredClone(e._orig) : stripFx(e, bc));
    out.cuts.push({ ...structuredClone(bc), layers, fx });
  }
  return out;
}
function near(a, b) {
  for (let i = 1; i < 8; i++) if (Math.abs((a[i] ?? (i === 7 ? 1 : 0)) - (b[i] ?? 0)) > 0.01) return false;
  const ea = a[8], eb = b[8];
  if (!ea !== !eb) return false;
  if (ea) for (const [k, d] of [['x', a[1]], ['y', a[2]], ['h', a[3]], ['r', a[4]], ['o', a[7] ?? 1]]) if (Math.abs((ea[k] ?? d) - eb[k]) > 0.01) return false;
  return true;
}
function stripFx(e, cut) {
  const { _cut, _orig, _moved, id, z, from, to, ...fx } = e;
  if (from > cut.from) fx.from = from;
  if (to < cut.to) fx.to = to;
  return fx;
}

/** Scene effects tagged with the cut they belong to (from the adapter id `${tag}-${cutId}-${k}`) and their source fx. */
export function taggedEffects(scene, take) {
  return scene.effects.map(e => {
    const cut = take.cuts.find(c => e.id.startsWith(`${TAG}-${c.id}-`));
    const k = Number(e.id.slice(`${TAG}-${cut.id}-`.length));
    return { ...e, _cut: cut.id, _orig: structuredClone(cut.fx[k]) };
  });
}

/** Document layer id of take layer j in a cut. */
export const layerIdOf = (cut, j) => `EP09-S06/shot-${cut.from}/op-${TAG}-${j + 1}`;

/**
 * Apply Studio authoring operations to a document (the Studio's own validator runs inside). Returns
 * { document, changes, warnings } or throws with the Studio's own message.
 */
export function applyOps(scene, document, commands, selections = {}) {
  const source = { id: 'EP09-S06', duration: scene.duration };
  return applyAuthoringOperations(source, document, commands, selections);
}

/** Studio selection (asset record) for replace-asset: the library asset itself. */
export const selectionOf = (assets, aid) => ({ ...structuredClone(assets[aid]) });

/**
 * Commands that set a layer's screen tuple at the start (and, for keyed layers, the end) of its cut through `transform`
 * (base when the layer has no tracks; keyed at from and to-1 with smooth easing otherwise, as the adapter writes them).
 * Values are Studio document values (x,y top-left of the box, scale), computed for the layer's current box.
 */
export function transformCommands(layerId, layer, asset, cut, start, end = null) {
  const toDoc = t => {
    const a = layer.asset, W = a.width, H = a.height, p0 = a.parts[0], s0 = asset.parts[0];
    const factor = p0.width / s0.width, dx = p0.left - s0.left * factor, dy = p0.top - s0.top * factor;
    const scale = t.h / (asset.height * factor), r = t.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const sx = scale * (t.flip ? -1 : 1), sy = scale;
    const ux = dx + asset.width * factor / 2 - W / 2, uy = dy + asset.height * factor / 2 - H / 2;
    const Cx = t.cx - (c * sx * ux - s * sy * uy), Cy = t.cy - (s * sx * ux + c * sy * uy);
    return { x: Cx - W / 2 - (a.left ?? 0), y: Cy - H / 2 - (a.top ?? 0), scale, rotation: t.rot, flipX: Boolean(t.flip) };
  };
  const keyed = Object.values(layer.keys ?? {}).some(k => k?.length);
  const s = toDoc(start);
  if (!keyed && !end) return [{ op: 'transform', layerId, values: s }];
  const e = toDoc(end ?? start);
  const { flipX, ...sk } = s, { flipX: _f, ...ek } = e;
  const cmds = [];
  // flipX is not a keyed field here: base transform only when the layer has no flipX track
  if (!layer.keys?.flipX?.length) cmds.push({ op: 'transform', layerId, values: { flipX } });
  cmds.push({ op: 'transform', layerId, frame: cut.from, values: sk, easing: 'smooth', replaceKeys: true });
  cmds.push({ op: 'transform', layerId, frame: cut.to - 1, values: ek, easing: 'smooth', replaceKeys: true });
  return cmds;
}
