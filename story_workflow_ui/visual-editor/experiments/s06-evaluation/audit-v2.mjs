// Evaluator V2 (A semantic/source + B visibility + D temporal). V1 (audit.mjs) is imported, not modified: the rules V2 keeps
// unchanged (D1, D2, F1, F2, M1, M2, M3) come from V1's own run; S1, P1 and T1 are replaced; FXV, A1 and T3–T6 are new.
// Finding: { cutId, frame, rule, status: pass|fail|UNKNOWN, observed, evidence:{kind, ...}, tier }.
// Inputs read: the timeline layers/fx, the asset table, alpha masks, the narration expectations. Never `intent`/`review`.
import { buildScene } from './adapter.mjs';
import { cutFrames } from './contract.mjs';
import { auditTake as auditTakeV1, loadContext } from './audit.mjs';
import { frameElements, opaqueOverlap, alphaAt, activeEffects } from './geometry.mjs';
import { EXPECT, BEAT_EXPECT, IMPACT_WINDOW, VIS, SRC, TIME, TIER_OF_RULE, CRITERIA_V2_VERSION } from './criteria-v2.mjs';
import { visibilityAt, meetsVisibility } from './visibility-v2.mjs';
import { whoOf, NATIVE_FACING } from './assets-verified.mjs';

export { loadContext };
export const V1_KEPT = Object.freeze(['D1', 'D2', 'F1', 'F2', 'M1', 'M2', 'M3']);
const r1 = v => Math.round(v), r2 = v => +v.toFixed(2), r3 = v => +v.toFixed(3);
const beatOf = id => id.split('.')[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const norm = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0]; };

/** Frames sampled inside a cut: the 3 contract frames plus every VIS.sampleStep frames. */
export const sampleFrames = (c, step = VIS.sampleStep) => [...new Set([...cutFrames(c), ...Array.from({ length: Math.ceil((c.to - c.from) / step) }, (_, i) => c.from + i * step)])].sort((a, b) => a - b);

function finding(cutId, frame, rule, status, observed, evidence, kind = 'geometry') {
  return { cutId, frame, rule, status, observed, evidence: { kind: status === 'UNKNOWN' && !evidence ? 'none' : kind, ...(evidence ?? {}) }, tier: TIER_OF_RULE[rule] ?? 9 };
}

/** One finding per (cut, rule) from a list of per-frame results: fail at its first failing frame, else UNKNOWN, else pass. */
function fold(cutId, rule, list) {
  if (!list.length) return null;
  const fail = list.find(x => x.status === 'fail'), unk = list.find(x => x.status === 'UNKNOWN');
  const pick = fail ?? unk ?? list[0];
  const f = finding(cutId, pick.f, rule, fail ? 'fail' : unk ? 'UNKNOWN' : 'pass', pick.obs, { ...pick.ev, checkedFrames: [...new Set(list.map(x => x.f))].length, failFrames: list.filter(x => x.status === 'fail').map(x => x.f).slice(0, 12) });
  return f;
}

/** Character instances that can act at a frame: drawn, opaque enough and actually visible on the raster. */
function actors(els, vis) {
  return els.filter(e => e.role === 'character' && e.face && e.opacity >= 0.5 && (vis.get(e.layerId)?.frameShare ?? 0) >= VIS.slivers)
    .map(e => ({ ...e, whoV: whoOf(e.assetId, e.asset), facingX: (NATIVE_FACING[e.assetId] ?? 0) * Math.sign(e.matrix[0] || 1) }));
}

/** Source point and flight direction of a stream instance; ambiguous strips take the end nearer to a mouth. */
function streamSource(s, chars) {
  if (!s.axis) return null;
  if (!s.axis.ambiguous) return { src: s.axis.tail, front: s.axis.front, ambiguous: false };
  const d = p => Math.min(Infinity, ...chars.map(ch => Math.hypot(p[0] - ch.mouth[0], p[1] - ch.mouth[1]) / ch.faceH));
  const [a, b] = s.axis.ends, useA = d(a) <= d(b);
  return { src: useA ? a : b, front: norm(sub(useA ? b : a, useA ? a : b)), ambiguous: true };
}

/** Topmost opaque element at a screen point, skipping `skip`. */
function topAt(els, masks, p, skip) {
  let best = null;
  for (const e of els) if (e !== skip && e.opacity >= VIS.occluderMin && alphaAt(e, masks.get(e.assetId), p[0], p[1]) >= 128 && (!best || e.order > best.order)) best = e;
  return best;
}

/** Is a screen point inside the head zone of a character (face part widened 25% each side and 60% upward for hair)? */
function inHead(ch, p) {
  const inv = ch.inv ?? (ch.inv = invertM(ch.matrix));
  const lx = inv[0] * p[0] + inv[2] * p[1] + inv[4], ly = inv[1] * p[0] + inv[3] * p[1] + inv[5], f = ch.face;
  return lx >= f.left - 0.25 * f.width && lx <= f.left + 1.25 * f.width && ly >= f.top - 0.6 * f.height && ly <= f.top + f.height;
}
function invertM(m) { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; }

/**
 * S1path: a stream that runs under another character's head and shows again past it reads as fire coming out of that
 * head. Samples the stream's own axis; a run of points inside a non-emitter's head zone hidden by that character (drawn
 * in front), followed by visible stream further along, fails.
 */
function pathBehindHead(x, chars, emitterId, masks, els) {
  const len = Math.hypot(...sub(x.s.axis.ends[1], x.s.axis.ends[0]));
  let hiddenBy = null, reappear = false;
  for (let t = 0.04; t <= 0.98; t += 0.02) {
    const p = [x.src[0] + x.front[0] * len * t, x.src[1] + x.front[1] * len * t];
    if (alphaAt(x.s, masks.get(x.s.assetId), p[0], p[1]) < 128) continue;
    const head = chars.find(ch => ch.layerId !== emitterId && ch.order > x.s.order && inHead(ch, p) && alphaAt(ch, masks.get(ch.assetId), p[0], p[1]) >= 128);
    if (head) { hiddenBy ??= head; continue; }
    if (hiddenBy && p[0] >= 0 && p[0] <= 1920 && p[1] >= 0 && p[1] <= 1080 && topAt(els, masks, p, null) === x.s) { reappear = true; break; }
  }
  return hiddenBy && reappear ? hiddenBy : null;
}

/** Relation of one source to one emitter instance. */
function relation(s, ch, masks) {
  const v = sub(s.src, ch.mouth), d = Math.hypot(...v) / ch.faceH, along = dot(v, s.front) / ch.faceH;
  // behind the head: the source sits behind the mouth along the flight AND the emitter, drawn in front, hides it,
  // so the visible fire starts at the back/side of the head; or the source is far behind the mouth whatever the order
  const hiddenByHead = ch.order > s.s.order && alphaAt(ch, masks.get(ch.assetId), s.src[0], s.src[1]) >= 128;
  const behind = (along < -SRC.behindMaxFaceH && hiddenByHead) || along < -SRC.maxFaceH;
  const facingJudged = Math.abs(s.front[0]) >= SRC.facingMinX && ch.facingX !== 0;
  const facingBad = facingJudged && Math.sign(s.front[0]) !== ch.facingX;
  return { d, along, behind, facingBad, near: d <= SRC.maxFaceH };
}

/**
 * Best assignment of sources to emitter instances: maximise matched pairs, then minimise total distance.
 * capacity: max sources per emitter (null = unlimited). Exhaustive over small sets (≤6 sources).
 */
export function assignSources(rel, nS, nE, capacity) {
  let best = { matched: -1, cost: Infinity, pick: [] };
  const pick = new Array(nS).fill(-1), load = new Array(nE).fill(0);
  const rec = i => {
    if (i === nS) {
      const matched = pick.filter(p => p >= 0).length, cost = pick.reduce((s, p, k) => s + (p >= 0 ? rel[k][p].d : 0), 0);
      if (matched > best.matched || (matched === best.matched && cost < best.cost - 1e-9)) best = { matched, cost, pick: [...pick] };
      return;
    }
    pick[i] = -1; rec(i + 1);
    for (let e = 0; e < nE; e++) {
      const r = rel[i][e];
      if (!r.ok || (capacity != null && load[e] >= capacity)) continue;
      pick[i] = e; load[e]++; rec(i + 1); load[e]--; pick[i] = -1;
    }
  };
  rec(0);
  return best;
}

/** S1 family at one frame for a cut with an emit expectation. Returns per-rule results. */
function sourcesAt(f, els, vis, masks, exp) {
  const out = { S1: [], S1count: [], S1shared: [], S1behind: [], S1facing: [], S1actor: [], S1path: [] }, push = (r, status, obs, ev) => out[r].push({ f, status, obs, ev });
  const chars = actors(els, vis);
  const streams = els.filter(e => e.role === 'projectile' && e.element === exp.element && (!exp.shape || e.shape === exp.shape) && e.axis && e.shape !== 'ball' && e.shape !== 'shield'
    && (vis.get(e.layerId)?.frameShare ?? 0) >= VIS.slivers);
  if (!streams.length) return { out, links: [], nothing: true };
  // real sources: a stream whose source end lies on another stream of the same element is a continuation
  const srcs = [];
  for (const s of streams) {
    const so = streamSource(s, chars);
    if (!so) continue;
    // continuation only when the other stream is what is SEEN at that point (not hidden under a character) and no
    // expected emitter's mouth is near: a jet passing behind clone B's head does not turn clone B's own jet into a piece of it
    const top = topAt(els, masks, so.src, s);
    const onOther = top && top !== s && streams.includes(top);
    const mouthNear = chars.some(ch => ch.whoV.who === exp.emitter && Math.hypot(so.src[0] - ch.mouth[0], so.src[1] - ch.mouth[1]) / ch.faceH <= SRC.maxFaceH);
    srcs.push({ s, ...so, continuation: onOther && !mouthNear });
  }
  const real = srcs.filter(x => !x.continuation);
  const inFrame = p => p[0] >= 0 && p[0] <= 1920 && p[1] >= 0 && p[1] <= 1080;
  const rel = real.map(x => chars.map(ch => { const r = relation(x, ch, masks); return { ...r, ok: r.near && !r.behind && !r.facingBad && ch.whoV.who === exp.emitter && inFrame(x.src) }; }));
  const cap = exp.perEmitterMax ?? null;
  const best = assignSources(rel, real.length, chars.length, cap);
  const links = [];
  const unmatched = [];
  real.forEach((x, i) => {
    const e = best.pick[i];
    const ev = { layer: x.s.index, asset: x.s.assetId, source: x.src.map(r1), ambiguousShape: x.ambiguous };
    if (e >= 0) { links.push({ stream: x.s.layerId, emitter: chars[e].layerId }); return; }
    // why not matched: look at its nearest mouth
    const cand = chars.map((ch, k) => ({ ch, r: rel[i][k] })).sort((a, b) => a.r.d - b.r.d);
    const near = cand[0];
    const evN = near ? { ...ev, mouth: near.ch.mouth.map(r1), emitterLayer: near.ch.index, emitterAsset: near.ch.assetId, distFaceH: r2(near.r.d), alongFaceH: r2(near.r.along), limitFaceH: SRC.maxFaceH } : ev;
    if (!inFrame(x.src)) unmatched.push(['S1', 'fail', `đầu phát ${exp.element} (layer ${x.s.index}) nằm ngoài khung, không thấy được phát từ đâu`, ev]);
    else if (!near) unmatched.push(['S1count', 'fail', `${exp.element} (layer ${x.s.index}) không có nhân vật nào trong khung làm nguồn phát`, ev]);
    else if (near.r.near && near.ch.whoV.who !== exp.emitter) unmatched.push(['S1actor', 'fail', `${exp.element} (layer ${x.s.index}) phát từ miệng ${near.ch.whoV.who} (asset ${near.ch.assetId}), lời dẫn nói ${exp.emitter}`, evN]);
    else if (near.r.behind && near.ch.whoV.who === exp.emitter) unmatched.push(['S1behind', 'fail', `đầu ${exp.element} (layer ${x.s.index}) nằm sau miệng ${near.ch.whoV.who} (layer ${near.ch.index}) ${r2(-near.r.along)} lần cao mặt theo hướng bay: phát từ phía sau đầu`, evN]);
    else if (near.r.near && near.r.facingBad) unmatched.push(['S1facing', 'fail', `${exp.element} (layer ${x.s.index}) bay ngược hướng mặt của ${near.ch.whoV.who} (layer ${near.ch.index})`, evN]);
    else if (rel[i].some(r => r.ok)) unmatched.push(['S1shared', 'fail', `${exp.element} (layer ${x.s.index}) chỉ có thể ghép vào miệng đã có luồng khác (layer ${near.ch.index}); mỗi người phát tối đa ${cap} nguồn`, evN]);
    else unmatched.push(['S1', 'fail', `đầu ${exp.element} (layer ${x.s.index}) cách miệng ${near.ch.whoV.who} gần nhất ${r2(near.r.d)} lần cao mặt (giới hạn ${SRC.maxFaceH})`, evN]);
  });
  for (const [rule, st, obs, ev] of unmatched) push(rule, st, obs, ev);
  real.forEach((x, i) => {
    const e = best.pick[i], h = pathBehindHead(x, chars, e >= 0 ? chars[e].layerId : null, masks, els);
    if (h) push('S1path', 'fail', `luồng ${exp.element} (layer ${x.s.index}) chui sau đầu layer ${h.index} (asset ${h.assetId}) rồi lộ ra phía trước: nhìn như phát từ sau đầu người đó`, { layer: x.s.index, head: h.index, headAsset: h.assetId });
  });
  const emitters = new Set(best.pick.filter(p => p >= 0)), want = exp.emitterCount;
  const cEv = { realSources: real.length, continuations: srcs.length - real.length, streams: streams.length, emittingInstances: emitters.size, expected: want, capacity: cap, links };
  if (emitters.size < want) {
    const shared = unmatched.some(u => u[0] === 'S1shared');
    if (real.length < want) push('S1count', 'fail', `chỉ có ${real.length} nguồn phát thật (${streams.length} luồng), lời dẫn cần ${want} người cùng phát`, cEv);
    // the count result always goes under S1count (one key per cut), so swapping one cause for another is never a "fix"
    else if (shared) push('S1count', 'fail', `${real.length} luồng nhưng chỉ ${emitters.size} người phát: nhiều luồng dồn vào cùng một miệng`, cEv);
    else push('S1count', 'fail', `chỉ ${emitters.size}/${want} ${exp.emitter} thật sự phát ${exp.element}`, cEv);
  } else push('S1count', 'pass', `${emitters.size} ${exp.emitter} phát ${exp.element}, mỗi luồng một nguồn`, cEv);
  for (const r of ['S1', 'S1shared', 'S1behind', 'S1facing', 'S1actor', 'S1path']) if (!out[r].length) push(r, 'pass', 'đạt', { realSources: real.length });
  return { out, links };
}

/**
 * Audit one take with V2. opts.v1 = precomputed V1 result (optional).
 * Returns { version, findings, impactFrame, sides, visibility: per cut summary }.
 */
export function auditTakeV2(take, ctx, opts = {}) {
  const { template, assets, masks, axes, cuts } = ctx;
  const { scene, layerMeta } = buildScene(take, { template, assets, tag: 'V2' });
  const v1 = opts.v1 ?? auditTakeV1(take, ctx);
  const memo = new Map(), vmemo = new Map();
  const at = f => { if (!memo.has(f)) memo.set(f, frameElements(scene, layerMeta, assets, f, axes)); return memo.get(f); };
  const visAt = f => { if (!vmemo.has(f)) vmemo.set(f, visibilityAt(at(f), masks)); return vmemo.get(f); };
  const findings = v1.findings.filter(x => V1_KEPT.includes(x.rule)).map(x => ({ ...x, tier: TIER_OF_RULE[x.rule] ?? 9, evidence: { ...x.evidence, from: 'V1' } }));
  const push = f => f && findings.push(f);
  const side = v1.sides;
  const visSummary = {};

  // ---- per cut: required visibility (FXV), sources (S1*), actors (A1) ------------------------------------------------
  for (const c of cuts) {
    const exp = EXPECT[c.id], frames = sampleFrames(c);
    const tcut = take.cuts.find(x => x.id === c.id) ?? { fx: [] };
    // FXV required elements
    for (const req of exp?.required ?? []) {
      const rows = [];
      let anyLayer = false;
      for (const f of frames) {
        const els = at(f), vis = visAt(f);
        const inst = els.filter(e => (e.role === 'projectile' || e.role === 'steam') && e.element === req.element && (!req.shape || e.shape === req.shape));
        if (inst.length) anyLayer = true;
        const vs = inst.map(e => ({ e, v: vis.get(e.layerId), m: meetsVisibility(vis.get(e.layerId)) }));
        const ok = vs.filter(x => x.m.ok);
        const worst = vs.filter(x => !x.m.ok).sort((a, b) => a.v.frameShare - b.v.frameShare)[0];
        rows.push({ f, ok: ok.length >= req.minVisibleInstances, n: ok.length, of: inst.length, worst: worst ? { layer: worst.e.index, asset: worst.e.assetId, reason: worst.m.reason, frameShare: r3(worst.v.frameShare), ownShare: r2(worst.v.ownShare), inFrame: r2(worst.v.inFrameShare), occluded: r2(worst.v.occludedShare), opacity: r2(worst.v.opacity) } : null,
          shares: vs.map(x => ({ layer: x.e.index, asset: x.e.assetId, frameShare: r3(x.v.frameShare), ownShare: r2(x.v.ownShare), ok: x.m.ok })) });
      }
      const share = rows.filter(r => r.ok).length / rows.length;
      visSummary[`${c.id}|${req.element}${req.shape ? '-' + req.shape : ''}`] = { share: r2(share), rows: rows.map(r => ({ f: r.f, n: r.n, of: r.of })) };
      const cyan = req.element === 'water' && (tcut.fx ?? []).some(fx => fx.color === 'cyan' || fx.preset === 'cyan');
      const bad = rows.find(r => !r.ok);
      const ev = { required: req, visibleShare: r2(share), limit: VIS.timeShareMin, sample: rows.length, worst: bad?.worst ?? null, frameRows: rows.filter((_, i) => i % 3 === 0).map(r => ({ f: r.f, n: r.n, of: r.of })) };
      if (!anyLayer && cyan) push(finding(c.id, c.from, 'FXV', 'UNKNOWN', `${req.element} chỉ thể hiện bằng hiệu ứng cyan của Studio, không đo được bằng hình`, null));
      else if (!anyLayer) push(finding(c.id, c.from, 'FXV', 'fail', `lời dẫn cần ${req.element}${req.shape === 'stream' ? ' dạng luồng' : req.shape === 'ball' ? ' (cầu lửa)' : ''} nhưng cut không có layer đó`, ev));
      else if (share >= VIS.timeShareMin) push(finding(c.id, frames[Math.floor(frames.length / 2)], 'FXV', 'pass', `${req.element} nhìn thấy đủ ${req.minVisibleInstances} instance ở ${r1(share * 100)}% frame mẫu`, ev));
      else push(finding(c.id, bad.f, 'FXV', 'fail', `${req.element} cần ${req.minVisibleInstances} instance nhìn thấy, chỉ đạt ở ${r1(share * 100)}% frame mẫu; ${bad.worst ? `layer ${bad.worst.layer} ${bad.worst.reason}` : `chỉ ${bad.n}/${bad.of} instance`}`, ev));
    }
    // FXH: an action FX layer placed in the cut but never visible in any sampled frame (off frame, behind a body, faint, a
    // few pixels). It does not count as the action and is reported, so a hidden layer cannot stand in for a shown one.
    // Only before the meeting window: from "thủy hỏa tương ngộ" on, fire swallowed by water and steam is the narrated
    // picture (seen on E2 b27.2, development data).
    if (c.from < IMPACT_WINDOW[0]) {
      const seen = new Map();
      for (const f of frames) {
        const vis = visAt(f);
        for (const e of at(f)) {
          if (e.role !== 'projectile') continue;
          const v = vis.get(e.layerId), m = meetsVisibility(v);
          const s = seen.get(e.layerId) ?? { e, ok: false, reasons: new Map() };
          if (m.ok) s.ok = true; else s.reasons.set(m.reason, (s.reasons.get(m.reason) ?? 0) + 1);
          seen.set(e.layerId, s);
        }
      }
      const hidden = [...seen.values()].filter(s => !s.ok);
      if (seen.size) push(finding(c.id, c.from, 'FXH', hidden.length ? 'fail' : 'pass', hidden.length
        ? hidden.map(s => `layer ${s.e.index} (asset ${s.e.assetId}) không lúc nào nhìn thấy: ${[...s.reasons.entries()].sort((a, b) => b[1] - a[1])[0][0]}`).join('; ')
        : 'mọi layer FX hành động đều nhìn thấy ở ít nhất một frame mẫu', { hidden: hidden.map(s => ({ layer: s.e.index, asset: s.e.assetId, reasons: Object.fromEntries(s.reasons) })) }));
    }
    // S1 family
    if (exp?.emit) {
      const per = { S1: [], S1count: [], S1shared: [], S1behind: [], S1facing: [], S1actor: [], S1path: [] };
      const linkHist = new Map();
      let drawn = false;
      for (const f of frames) {
        const res = sourcesAt(f, at(f), visAt(f), masks, exp.emit);
        if (res.nothing) {
          const cyanOnly = exp.emit.element === 'water' && (tcut.fx ?? []).some(fx => fx.color === 'cyan' || fx.preset === 'cyan');
          if (!exp.emit.onlyIfDrawn) per.S1count.push(cyanOnly ? { f, status: 'UNKNOWN', obs: 'nước chỉ là hiệu ứng cyan của Studio: không đo được người phát', ev: {} } : { f, status: 'fail', obs: `không có luồng ${exp.emit.element} nào nhìn thấy để làm nguồn phát`, ev: {} });
          continue;
        }
        drawn = true;
        for (const k of Object.keys(per)) per[k].push(...res.out[k]);
        for (const l of res.links) linkHist.set(l.stream, [...(linkHist.get(l.stream) ?? []), l.emitter]);
      }
      if (drawn || !exp.emit.onlyIfDrawn) {
        for (const k of Object.keys(per)) push(fold(c.id, k, per[k]));
        const unstable = [...linkHist.entries()].filter(([, v]) => new Set(v).size > 1);
        push(finding(c.id, c.from, 'S1unstable', unstable.length ? 'fail' : 'pass', unstable.length ? `luồng ${unstable.map(([s]) => layerMeta.get(s)?.index).join(', ')} đổi người phát giữa các frame` : 'mỗi luồng giữ cùng một người phát qua các frame', { history: Object.fromEntries([...linkHist.entries()].map(([k, v]) => [layerMeta.get(k)?.index, [...new Set(v.map(x => layerMeta.get(x)?.index))]])) }));
      }
    } else {
      // streams in a cut without an expected relation: UNKNOWN, never pass by element
      const fr = cutFrames(c).find(f => at(f).some(e => e.role === 'projectile' && e.shape === 'stream' && e.opacity >= 0.5 && (visAt(f).get(e.layerId)?.frameShare ?? 0) >= VIS.slivers));
      if (fr != null) push(finding(c.id, fr, 'S1', 'UNKNOWN', 'có luồng phun nhưng lời dẫn không nói ai phát ở cut này: không suy ra quan hệ', null));
    }
    // A1 actors
    const presentReq = [...(exp?.present ?? [])];
    if (exp?.presentIfEmitting) {
      const em = frames.some(f => at(f).some(e => e.role === 'projectile' && e.element === exp.emit.element && e.shape !== 'ball' && (visAt(f).get(e.layerId)?.frameShare ?? 0) >= VIS.slivers));
      if (em) presentReq.push(...exp.presentIfEmitting);
    }
    for (const p of presentReq) {
      const rows = frames.map(f => {
        const ch = actors(at(f), visAt(f));
        const good = ch.filter(x => x.whoV.who === p.who), others = ch.filter(x => x.whoV.who !== p.who);
        return { f, n: good.length, others: others.map(o => ({ layer: o.index, asset: o.assetId, who: o.whoV.who, x: r1(o.center[0]) })) };
      });
      const okShare = rows.filter(r => r.n >= p.count).length / rows.length;
      const bad = rows.find(r => r.n < p.count);
      if (okShare >= VIS.timeShareMin) push(finding(c.id, rows[0].f, 'A1', 'pass', `có ${p.count} ${p.who} nhìn thấy ở ${r1(okShare * 100)}% frame mẫu`, { need: p, share: r2(okShare) }));
      else {
        const stand = bad.others.filter(o => o.who !== p.who);
        push(finding(c.id, bad.f, 'A1', 'fail', stand.length ? `cảnh cần ${p.who} nhưng trên hình là ${stand.map(o => `${o.who} (asset ${o.asset}, x ${o.x})`).join(', ')}` : `cảnh cần ${p.count} ${p.who} nhìn thấy, chỉ có ${bad.n}`, { need: p, share: r2(okShare), others: bad.others }));
      }
    }
  }
  // beat-level fireball visibility (b25)
  for (const [beat, b] of Object.entries(BEAT_EXPECT)) {
    const bc = cuts.filter(c => beatOf(c.id) === beat);
    const per = bc.map(c => { const fr = sampleFrames(c); const ok = fr.filter(f => at(f).some(e => e.role === 'projectile' && e.element === b.element && e.shape === b.shape && meetsVisibility(visAt(f).get(e.layerId)).ok)).length; return { c, share: ok / fr.length }; });
    const good = per.filter(p => p.share >= VIS.timeShareMin);
    push(finding(good[0]?.c.id ?? bc[0].id, (good[0]?.c ?? bc[0]).from, 'FXV', good.length >= b.minCutsVisible ? 'pass' : 'fail', good.length >= b.minCutsVisible ? `cầu lửa nhìn thấy trong ${good.length} cut của ${beat}` : `nhịp ${beat} không có cut nào thấy rõ cầu lửa`, { beat, perCut: per.map(p => ({ cut: p.c.id, share: r2(p.share) })) }));
  }

  // ---- temporal: visible impact (T1), early collision (T3), impact place (T4), penetration (T5), water emerges first (T6)
  const [w0, w1] = IMPACT_WINDOW;
  const scanFrom = cuts.find(c => c.id === 'b26.2')?.from ?? 692;
  const shownVis = (e, f) => e.opacity >= 0.5 && meetsVisibility(visAt(f).get(e.layerId)).ok;
  let impact = null, waterFirst = null, fireAtWater = null, fireFirstX = null, waterFirstX = null;
  for (let f = scanFrom; f < w1; f++) {
    const els = at(f);
    const fire = els.filter(e => e.element === 'fire' && e.role === 'projectile' && shownVis(e, f));
    const water = els.filter(e => e.element === 'water' && e.role === 'projectile' && shownVis(e, f));
    if (water.length && waterFirst == null) { waterFirst = f; fireAtWater = fire.length > 0; waterFirstX = water[0].center[0]; }
    if (fire.length && fireFirstX == null) fireFirstX = fire[0].center[0];
    const pair = fire.flatMap(a => water.map(b => ({ a, b, o: opaqueOverlap(a, b, masks.get(a.assetId), masks.get(b.assetId)) }))).find(p => p.o > 0);
    if (pair) { impact = { f, at: [r1((pair.a.center[0] + pair.b.center[0]) / 2), r1((pair.a.center[1] + pair.b.center[1]) / 2)], fire: pair.a.layerId, water: pair.b.layerId }; break; }
    if (f % 3) { memo.delete(f); vmemo.delete(f); }
  }
  const cutAt = f => cuts.find(c => c.from <= f && f < c.to)?.id;
  const cyanWin = (scene.effects ?? []).some(fx => fx.to > w0 && fx.from < w1 && (fx.color === 'cyan' || fx.preset === 'cyan'));
  if (impact) push(finding(cutAt(impact.f), impact.f, 'T1', impact.f >= w0 ? 'pass' : 'fail', impact.f >= w0 ? `lửa và nước nhìn thấy chạm nhau ở frame ${impact.f}` : `lửa và nước chạm nhau ở frame ${impact.f}, trước câu "thủy hỏa tương ngộ" (từ ${w0})`, { impact, window: IMPACT_WINDOW }));
  else if (waterFirst != null) push(finding(cutAt(waterFirst), waterFirst, 'T1', 'fail', fireAtWater ? `nước và lửa cùng nhìn thấy từ frame ${waterFirst} nhưng không chạm nhau trước ${w1}` : `nước nhìn thấy từ frame ${waterFirst} khi không còn lửa nhìn thấy: không có va chạm`, { waterFirst, window: IMPACT_WINDOW }));
  else if (cyanWin) push(finding(cutAt(w0), w0, 'T1', 'UNKNOWN', 'nước chỉ là hiệu ứng cyan, không đo được điểm chạm', null));
  else push(finding(cutAt(w0), w0, 'T1', 'fail', `không có hình nước nhìn thấy trong frame ${scanFrom}-${w1 - 1}`, { window: IMPACT_WINDOW }));
  const boundary = impact?.f ?? w0;
  // T6 water visible before the impact frame (it must travel out of the mouth first)
  if (impact) push(finding(cutAt(impact.f), impact.f, 'T6', impact.f - waterFirst >= TIME.emergeBeforeImpact ? 'pass' : 'fail', impact.f - waterFirst >= TIME.emergeBeforeImpact ? `nước xuất hiện từ frame ${waterFirst}, chạm lửa ở ${impact.f}` : `nước vừa xuất hiện đã chạm lửa (frame ${waterFirst} → ${impact.f}): không thấy nước phát ra trước va chạm`, { waterFirst, impact: impact.f }));
  // T3 collision effects before the streams meet: shockwave next to a visible fireball, or a steam burst image
  {
    const hits = [];
    for (const c of cuts.filter(x => x.from < boundary)) {
      for (const f of sampleFrames(c).filter(f => f < boundary)) {
        const els = at(f);
        const balls = els.filter(e => e.element === 'fire' && e.role === 'projectile' && shownVis(e, f));
        const shock = activeEffects(scene, f).filter(fx => fx.kind === 'slashWave' && fx.style === 'shockwave' && Number.isFinite(fx.x) && balls.some(b => Math.hypot(b.center[0] - fx.x, b.center[1] - (fx.y ?? 540)) <= TIME.shockNearFirePx));
        const burst = els.filter(e => e.role === 'steam' && shownVis(e, f));
        if (shock.length || burst.length) { hits.push({ c, f, shock: shock.length, burst: burst.map(b => b.assetId) }); break; }
      }
    }
    if (hits.length) for (const h of hits) push(finding(h.c.id, h.f, 'T3', 'fail', `hiệu ứng va chạm (${h.shock ? 'sóng xung kích sát cầu lửa' : 'mây hơi nước'}) ở frame ${h.f}, trước khi lửa và nước gặp nhau (frame ${boundary}${impact ? '' : ', mốc lời dẫn'})`, { boundary, ...h, c: undefined }));
    else push(finding(cutAt(Math.max(0, boundary - 1)), Math.max(0, boundary - 1), 'T3', 'pass', `không có hiệu ứng va chạm trước frame ${boundary}`, { boundary }));
  }
  // T4 impact between the two sides; T5 fire does not pass through the water after the impact
  if (impact && side.fire != null) {
    // the two sides AT the meeting: where the fire was first seen in the impact cut, and Kisame (the water's emitter) in the
    // impact frame, else where the water was first seen. (V2.0 used the whole-take medians; changed after the leader's
    // adversarial valid case adv-meet-clean showed Naruto's median x from other cuts says nothing about b27.)
    const kis = actors(at(impact.f), visAt(impact.f)).find(ch => ch.whoV.who === 'kisame');
    const icut = cuts.find(c => c.from <= impact.f && impact.f < c.to);
    let fireSide = null;
    for (let f = icut.from; f <= impact.f && fireSide == null; f++) { const fe = at(f).find(e => e.element === 'fire' && e.role === 'projectile' && shownVis(e, f)); if (fe) fireSide = fe.center[0]; }
    fireSide ??= fireFirstX;
    const waterSide = kis ? kis.mouth[0] : waterFirstX;
    const lo = Math.min(fireSide, waterSide) + TIME.impactSideMarginPx, hi = Math.max(fireSide, waterSide) - TIME.impactSideMarginPx;
    const ok = fireSide != null && waterSide != null && impact.at[0] >= lo && impact.at[0] <= hi;
    push(finding(cutAt(impact.f), impact.f, 'T4', ok ? 'pass' : 'fail', ok ? `điểm va chạm x ${impact.at[0]} nằm giữa phía lửa (x ${r1(fireSide)}) và phía nước (x ${r1(waterSide)})` : `điểm va chạm x ${impact.at[0]} không nằm giữa phía lửa (x ${r1(fireSide ?? NaN)}) và phía nước (x ${r1(waterSide ?? NaN)}) với lề ${TIME.impactSideMarginPx}px`, { impact: impact.at, fireSide, waterSide, by: kis ? 'kisame-mouth' : 'water-first-seen' }));
    const ic = cuts.findIndex(c => c.from <= impact.f && impact.f < c.to);
    const after = cuts.slice(ic, ic + 2).flatMap(c => sampleFrames(c).filter(f => f >= impact.f));
    let pen = null;
    for (const f of after) {
      const els = at(f);
      const water = els.filter(e => e.element === 'water' && e.role === 'projectile' && shownVis(e, f));
      const fire = els.filter(e => e.element === 'fire' && e.role === 'projectile' && shownVis(e, f));
      if (!water.length || !fire.length) continue;
      const srcX = side.fire > 0 ? Math.max(...water.flatMap(w => w.corners.map(p => p[0]))) : Math.min(...water.flatMap(w => w.corners.map(p => p[0])));
      const lead = side.fire > 0 ? Math.max(...fire.map(e => e.center[0])) : Math.min(...fire.map(e => e.center[0]));
      if ((lead - srcX) * side.fire > TIME.penetrationPx) { pen = { f, fireX: r1(lead), waterEndX: r1(srcX) }; break; }
    }
    push(finding(cutAt(pen?.f ?? impact.f), pen?.f ?? impact.f, 'T5', pen ? 'fail' : 'pass', pen ? `sau va chạm, tâm lửa (x ${pen.fireX}) đã vượt qua đầu nguồn nước (x ${pen.waterEndX}): lửa xuyên qua nước` : 'lửa không xuyên qua dòng nước sau va chạm', { impact: impact.f, ...(pen ?? {}) }));
  } else if (impact) push(finding(cutAt(impact.f), impact.f, 'T4', 'UNKNOWN', 'không xác định được phía hai bên', null));

  findings.sort((a, b) => a.frame - b.frame || a.rule.localeCompare(b.rule));
  return { version: CRITERIA_V2_VERSION, findings, impactFrame: impact?.f ?? null, impact, sides: side, visibility: visSummary, v1 };
}

export function summarizeV2(findings) {
  const s = {};
  for (const f of findings) { s[f.rule] ??= { pass: 0, fail: 0, UNKNOWN: 0 }; s[f.rule][f.status]++; }
  return s;
}
