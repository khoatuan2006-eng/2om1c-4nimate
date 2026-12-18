/**
 * Layout probe: where every character actually lands on screen, from the COMPILED document (no rendering).
 * Uses the same screen transform as the renderer (camera/parallax × hierarchy × keys), so it sees shot sizes.
 *
 *   [L1] one face covered by another character drawn on top
 *   [L2] a face cut by the frame edge (partly visible; a face fully outside the frame is fine)
 *   [L3] the whole group slides sideways between two cuts of the same size (reads as everyone moving)
 *
 * Sources: the compiled document Studio returns for a plan (preview with probe: true) or the snapshot kept
 * after apply (scenes/<S>.applied-doc.json).
 *   node visual-editor/pipeline/layout-probe.mjs --series=… --episode=… --scene=S01   (applied snapshot)
 */
import { MANGA_PANEL_BOXES, Z } from '../../../studio/src/scene-compiler/constants.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { valueAt } from '../../../studio/src/model.mjs';
import { visibleInHierarchy } from '../../../studio/src/composition/scene-graph.mjs';
import { effectiveZ } from '../../../studio/src/authoring/layer-order.mjs';
import { screenTransform } from '../../../studio/src/composition/screen-transform.mjs';
import { episodePaths, readJson, runCli } from './common.mjs';

const W = 1920, H = 1080;
export const DEFAULT_MEDIA = existsSync(join(import.meta.dirname, '../../../story_workflow_ui/visual-editor/data/media')) ? join(import.meta.dirname, '../../../story_workflow_ui/visual-editor/data/media') : null;
const ACTOR_RE = /op-b(\d+)c(\d+)-([A-Za-z0-9_]+)$/;
// A layer whose own x/y keys travel more than 100px is entering/leaving/passing: not a framing problem.
const isMoving = layer => ['x', 'y'].some(k => { const v = (layer?.keys?.[k] ?? []).map(p => p.value); return v.length > 1 && Math.max(...v) - Math.min(...v) > 100; });
const area = b => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/** Character boxes at one frame: full box, body core (central 64%) and head (top 26%, central 50%). */
export function actorsAt(document, frame) {
  const layers = document?.layers ?? {}, out = [];
  let order = 0;
  for (const [id, layer] of Object.entries(layers)) {
    order++;
    const a = layer?.asset, m = ACTOR_RE.exec(id);
    if (!a || a.type !== 'characters' || !m) continue;
    if (!visibleInHierarchy(layers, id, frame)) continue;
    const v = valueAt(layer, frame);
    if (v.opacity <= 0.05 || v.scale <= 0.001) continue;
    const s = screenTransform(layers, id, frame, a, v);
    const w = a.width * s.scale, h = a.height * s.scale;
    const box = [s.cx - w / 2, s.cy - h / 2, s.cx + w / 2, s.cy + h / 2];
    out.push({
      id, who: m[3], beat: +m[1], cut: +m[2], order,
      z: effectiveZ('object', layer, v.z, Z.ACTOR_BASE),
      box: box.map(Math.round),
      body: [s.cx - w * 0.32, box[1], s.cx + w * 0.32, box[3]],
      head: [s.cx - w * 0.25, box[1], s.cx + w * 0.25, box[1] + h * 0.26],
      cx: Math.round(s.cx), h: Math.round(h), flipX: s.flipX,
      moving: isMoving(layer),
    });
  }
  return out;
}

/** One probe frame per cut: the middle of each beat×cut group of character layers. */
export function cutFrames(document) {
  const groups = new Map();
  for (const [id, layer] of Object.entries(document?.layers ?? {})) {
    const m = ACTOR_RE.exec(id), a = layer?.asset;
    if (!m || !a) continue;
    const key = `${m[1]}:${m[2]}`;
    const g = groups.get(key) ?? { beat: +m[1], cut: +m[2], from: a.from, to: a.to };
    g.from = Math.min(g.from, a.from); g.to = Math.max(g.to, a.to);
    groups.set(key, g);
  }
  return [...groups.values()].sort((p, q) => p.from - q.from).map(g => ({ ...g, frame: Math.floor((g.from + g.to) / 2) }));
}

/** Alpha mask of a character sprite (decoded once per asset), for pixel-accurate cover checks. */
async function alphaOf(asset, mediaDirectory, cache) {
  const key = 'alpha|' + asset.width + 'x' + asset.height + '|' + (asset.parts ?? []).map(p => p.src).join(';');
  if (cache.has(key)) return cache.get(key);
  const [{ buildAssetBuffer }, sharp] = await Promise.all([import('../../../story_workflow_ui/visual-editor/fast-preview.mjs'), import('sharp').then(m => m.default)]);
  const buf = await buildAssetBuffer(asset, mediaDirectory, cache);
  const { data, info } = await sharp(buf).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const mask = { data, w: info.width, h: info.height };
  cache.set(key, mask);
  return mask;
}
const opaqueAt = (actor, mask, x, y) => {
  let u = (x - actor.box[0]) / (actor.box[2] - actor.box[0]), v = (y - actor.box[1]) / (actor.box[3] - actor.box[1]);
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
  if (actor.flipX) u = 1 - u;
  return mask.data[Math.floor(v * mask.h) * mask.w + Math.floor(u * mask.w)] > 128;
};
/** Share of the back actor's own head pixels that the front actor's pixels cover (grid-sampled). */
async function pixelCover(document, back, front, mediaDirectory, cache) {
  const layers = document.layers, mb = await alphaOf(layers[back.id].asset, mediaDirectory, cache), mf = await alphaOf(layers[front.id].asset, mediaDirectory, cache);
  let own = 0, hit = 0;
  const [x0, y0, x1, y1] = back.head;
  for (let i = 0; i < 32; i++) for (let j = 0; j < 16; j++) {
    const x = x0 + (i + 0.5) * (x1 - x0) / 32, y = y0 + (j + 0.5) * (y1 - y0) / 16;
    if (!opaqueAt(back, mb, x, y)) continue;
    own++;
    if (opaqueAt(front, mf, x, y)) hit++;
  }
  return own ? hit / own : 0;
}

/**
 * With `mediaDirectory`, a face cover found by the coarse box test is confirmed on real sprite pixels (alpha);
 * without it, box hits are reported as "có thể" so the agent knows to look.
 */
export { MANGA_PANEL_BOXES };
/** Rough bubble box from the compiled speech panel (height estimated from text length; good enough to spot overlaps). */
export function speechBox(p) {
  const w = p.width ?? 520, perLine = Math.max(8, Math.floor((w - 48) / 17)), lines = Math.max(1, Math.ceil(String(p.text ?? '').length / perLine));
  return [p.left ?? 0, p.top ?? 0, (p.left ?? 0) + w, (p.top ?? 0) + 44 + lines * 38];
}

/**
 * [L4] an overlay (manga inset, speech bubble) sits on a visible face; [L5] a bubble is hidden under a manga inset.
 * `overlays`: [{ kind: 'mangaPanel', side, who, from, to }] and [{ kind: 'speech', left, top, width, text, from, to }].
 */
export function overlayFindings(document, overlays = [], { beatIds = [], faceCover = 0.2 } = {}) {
  const findings = [], groups = cutFrames(document);
  const labelAt = f => { const g = groups.find(x => f >= x.from && f < x.to); return g ? `beat ${beatIds[g.beat] ?? `b${g.beat + 1}`}[${g.cut}]` : `frame ${f}`; };
  const boxed = overlays.map(o => ({ ...o, box: o.kind === 'mangaPanel' ? MANGA_PANEL_BOXES[o.side ?? 'left'] ?? MANGA_PANEL_BOXES.left : speechBox(o) })).filter(o => o.box && o.to > o.from);
  const seen = new Set();
  for (const o of boxed) {
    const f = Math.floor((o.from + o.to) / 2), label = labelAt(f);
    for (const a of actorsAt(document, f).filter(x => !x.moving)) {
      const cover = area(inter(a.head, o.box)) / Math.max(1, area(a.head)), limit = o.kind === 'speech' ? 0.35 : faceCover;
      const key = `${label}|${o.kind}|${a.who}`;
      if (cover >= limit && !seen.has(key)) {
        seen.add(key);
        findings.push({ code: 'L4', label, message: o.kind === 'mangaPanel'
          ? `${label}: [L4] ô truyện ${o.who ?? ''} (side ${o.side}) che ~${Math.round(cover * 100)}% mặt ${a.who} — đặt ô ở phía trống (side khác) hoặc cắt cận để mặt nằm ngoài ô`
          : `${label}: [L4] bong bóng "${String(o.text).slice(0, 24)}…" có thể che ~${Math.round(cover * 100)}% mặt ${a.who} (ước theo khung chữ)` });
      }
    }
    if (o.kind !== 'speech') continue;
    for (const m of boxed.filter(x => x.kind === 'mangaPanel' && x.from < o.to && o.from < x.to)) {
      const hidden = area(inter(o.box, m.box)) / Math.max(1, area(o.box)), key = `${label}|L5|${m.side}`;
      if (hidden >= 0.25 && !seen.has(key)) { seen.add(key); findings.push({ code: 'L5', label, message: `${label}: [L5] bong bóng "${String(o.text).slice(0, 24)}…" bị ô truyện ${m.who ?? ''} đè ~${Math.round(hidden * 100)}% — đổi side của ô hoặc để ô xuất hiện khi không có thoại` }); }
    }
  }
  return findings;
}

export async function probeDocument(document, { beatIds = [], faceCover = 0.4, driftPx = 120, mediaDirectory = null, overlays = [] } = {}) {
  const cache = new Map();
  const findings = [], cuts = [];
  let prev = null;
  for (const c of cutFrames(document)) {
    const label = `beat ${beatIds[c.beat] ?? `b${c.beat + 1}`}[${c.cut}]`;
    const actors = actorsAt(document, c.frame).filter(a => a.beat === c.beat && a.cut === c.cut);
    cuts.push({ label, frame: c.frame, actors: actors.map(a => ({ who: a.who, cx: a.cx, top: a.box[1], h: a.h, z: a.z })) });
    for (const back of actors) for (const front of actors) {
      if (back === front) continue;
      const above = front.z > back.z || (front.z === back.z && front.order > back.order);
      if (!above) continue;
      const boxCover = area(inter(back.head, front.box)) / Math.max(1, area(back.head));
      if (boxCover < 0.15) continue;
      if (mediaDirectory) {
        let covered = null;
        try { covered = await pixelCover(document, back, front, mediaDirectory, cache); } catch { covered = null; }
        if (covered === null) findings.push({ code: 'L1', label, certain: false, message: `${label}: [L1] ${front.who} có thể che mặt ${back.who} (không đọc được sprite để xác nhận)` });
        else if (covered >= faceCover * 0.5) findings.push({ code: 'L1', label, certain: true, message: `${label}: [L1] ${front.who} che ~${Math.round(covered * 100)}% mặt ${back.who} (đo trên pixel) — giãn hai người ra, đổi bên, hoặc đổi thứ tự lớp` });
      } else {
        const covered = area(inter(back.head, front.body)) / Math.max(1, area(back.head));
        if (covered >= faceCover) findings.push({ code: 'L1', label, certain: false, message: `${label}: [L1] ${front.who} có thể che ~${Math.round(covered * 100)}% mặt ${back.who} (ước theo khung, chưa đo pixel)` });
      }
    }
    for (const a of actors.filter(x => !x.moving)) {
      const head = a.head, visible = area(inter(head, [0, 0, W, H])) / Math.max(1, area(head));
      if (visible >= 0.08 && visible < 0.6) // fully off-frame is a framing choice; half a face on the edge is the defect
         findings.push({ code: 'L2', label, message: `${label}: [L2] mặt ${a.who} bị cắt khung (chỉ thấy ~${Math.round(visible * 100)}%) — đổi cỡ cảnh hoặc dời khung` });
    }
    if (prev && actors.length) {
      const shared = actors.filter(a => !a.moving && prev.byWho.has(a.who) && !prev.byWho.get(a.who).moving);
      const sizeRatio = shared.length ? shared.reduce((s, a) => s + a.h / prev.byWho.get(a.who).h, 0) / shared.length : 0;
      if (shared.length >= 2 && Math.abs(sizeRatio - 1) < 0.08) {
        const shift = Math.round(shared.reduce((s, a) => s + a.cx - prev.byWho.get(a.who).cx, 0) / shared.length);
        if (Math.abs(shift) > driftPx) findings.push({ code: 'L3', label, message: `${label}: [L3] cả nhóm trượt ${shift > 0 ? 'sang phải' : 'sang trái'} ~${Math.abs(shift)}px so với cut trước cùng cỡ — trông như mọi người đổi chỗ; giữ nguyên khung chính` });
      }
    }
    prev = actors.length ? { byWho: new Map(actors.map(a => [a.who, a])) } : prev;
  }
  findings.push(...overlayFindings(document, overlays, { beatIds }));
  return { cuts, findings };
}

/** Probe the snapshot kept after the last apply (offline, instant). */
export async function probeApplied(paths, sceneId, { mediaDirectory = DEFAULT_MEDIA } = {}) {
  const snap = readJson(join(paths.scenesDir, `${sceneId}.applied-doc.json`), null);
  if (!snap) return null;
  const plan = readJson(join(paths.scenesDir, '_composed', `${sceneId}.plan.json`), null);
  return { revision: snap.revision ?? snap.document?.revision ?? null, ...(await probeDocument(snap.document ?? snap, { beatIds: (plan?.beats ?? []).map(b => b.id), mediaDirectory })) };
}

export async function main({ flags }, { log = console.log } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode });
  const res = await probeApplied(paths, String(flags.scene), flags.media ? { mediaDirectory: flags.media } : {});
  if (!res) throw Error(`Chưa có scenes/${flags.scene}.applied-doc.json — apply cảnh trước, hoặc dùng stage4 --probe để probe bản nháp qua Studio`);
  log(`Layout probe ${flags.scene} (rev ${res.revision}): ${res.cuts.length} cut · ${res.findings.length} phát hiện`);
  for (const c of res.cuts) log(`  ${c.label.padEnd(14)} ${c.actors.map(a => `${a.who}@${a.cx}`).join('  ')}`);
  for (const f of res.findings) log(`  ⚠ ${f.message}`);
  return res;
}

if (import.meta.main) runCli(main);
