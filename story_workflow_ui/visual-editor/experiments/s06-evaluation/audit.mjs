// A: geometric audit of one S06 timeline + separate image observations. Owns no fix and approves nothing.
// Every finding: { cutId, frame, rule, observed, evidence:{kind:'geometry'|'image'|'none', ...}, status:'pass'|'fail'|'UNKNOWN' }.
// Intent text of a cut is never read.
import { createRequire } from 'node:module';
import { ROOT, INPUTS, readJson, templateCuts, cutFrames } from './contract.mjs';
import { buildScene } from './adapter.mjs';
import { NARRATION, THRESHOLDS as TH, RULES } from './criteria.mjs';
import { W, H, FACE_CUT_MIN, FACE_OCCLUDED_MIN, OCCLUDER_OPACITY_MIN, loadMasks, projectileAxis, frameElements, faceCoverage,
  opaqueOverlap, screenCoverage, activeEffects, angleDeg } from './geometry.mjs';

const sharp = createRequire(ROOT + '/package.json')('sharp');
const r1 = v => Math.round(v), r2 = v => +v.toFixed(2), r3 = v => +v.toFixed(3);
const beatOf = id => id.split('.')[0];

export async function loadContext({ template = readJson(INPUTS.template), assets = readJson(INPUTS.assets), mediaDir } = {}) {
  const masks = await loadMasks(assets, mediaDir);
  const axes = new Map();
  for (const [id, a] of Object.entries(assets)) if (a.type !== 'characters' && a.type !== 'backgrounds') axes.set(Number(id), projectileAxis(a, masks.get(Number(id))));
  return { template, assets, masks, axes, cuts: templateCuts(template) };
}

function makeFinding(cutId, frame, rule, status, observed, evidence) {
  return { cutId, frame, rule, status, observed, evidence: { kind: status === 'UNKNOWN' && !evidence ? 'none' : 'geometry', ...evidence } };
}

/** Which side the fire should fly to: from Naruto's median x toward Kisame's median x, measured over all contract frames. */
function sides(cache, cuts) {
  const xs = { naruto: [], kisame: [] };
  for (const c of cuts) for (const f of cutFrames(c)) for (const e of cache(f)) if (e.role === 'character' && xs[e.who] && e.opacity >= TH.visibleOpacity) xs[e.who].push(e.center[0]);
  const med = a => a.length ? a.sort((p, q) => p - q)[Math.floor(a.length / 2)] : null;
  const n = med(xs.naruto), k = med(xs.kisame);
  if (n == null || k == null || Math.abs(k - n) < 50) return { fire: null, water: null, naruto: n, kisame: k };
  const s = Math.sign(k - n);
  return { fire: s, water: -s, naruto: r1(n), kisame: r1(k) };
}

const shown = e => e.opacity >= TH.visibleOpacity;
const inFrame = p => p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H;
const emitterOf = el => el === 'fire' ? 'naruto' : 'kisame';

function mistAt(scene, els, frame, masks) {
  const fx = activeEffects(scene, frame);
  const mistLow = fx.some(f => f.kind === 'foreground' && f.preset === 'mist-low' && (f.opacity ?? 0.9) >= 0.3);
  const smoke = Math.max(0, ...fx.filter(f => f.kind === 'particles' && f.preset === 'smoke').map(f => f.opacity ?? 1));
  let steam = 0, steamCov = 0;
  for (const e of els) if (e.role === 'steam' && e.opacity >= TH.visibleOpacity) {
    const cov = screenCoverage(e, masks.get(e.assetId));
    steamCov = Math.max(steamCov, cov);
    steam = Math.max(steam, e.opacity * Math.min(1, cov / 0.5));
  }
  const density = Math.max(smoke, steam) + (mistLow ? 0.3 : 0);
  const present = mistLow || smoke >= TH.smokeMistOpacity || steamCov >= TH.steamCoverage;
  return { present, density: r2(density), mistLow, smoke: r2(smoke), steamCov: r3(steamCov) };
}

/**
 * Audit one take-schema timeline. Returns { findings, impactFrame, sides }.
 * findings has one entry per applicable (cut, rule): fail at its worst frame, otherwise pass, or UNKNOWN when it cannot be measured.
 */
export function auditTake(take, ctx) {
  const { template, assets, masks, axes, cuts } = ctx;
  const { scene, layerMeta } = buildScene(take, { template, assets, tag: 'A' });
  const memo = new Map();
  const at = f => { if (!memo.has(f)) memo.set(f, frameElements(scene, layerMeta, assets, f, axes)); return memo.get(f); };
  const side = sides(at, cuts);
  const findings = [];
  const push = (...a) => findings.push(makeFinding(...a));

  // ---- T1 impact: first frame where a shown fire layer and a shown water layer overlap opaquely -------------------
  const [w0, w1] = NARRATION.impact.window;
  let impactFrame = null, waterSeen = null, fireGoneBeforeWater = null;
  const scanFrom = cuts.find(c => c.id === 'b26.2')?.from ?? 692;
  for (let f = scanFrom; f < w1; f++) {
    const els = at(f);
    const fire = els.filter(e => e.element === 'fire' && e.role === 'projectile' && shown(e));
    const water = els.filter(e => e.element === 'water' && e.role === 'projectile' && shown(e));
    if (water.length && waterSeen == null) { waterSeen = f; if (!fire.length) fireGoneBeforeWater = f; }
    if (fire.length && water.length && fire.some(a => water.some(b => opaqueOverlap(a, b, masks.get(a.assetId), masks.get(b.assetId)) > 0))) { impactFrame = f; break; }
    if (f % 2 === 1) memo.delete(f); // keep memory flat; contract frames are recomputed on demand
  }
  const impactCut = f => cuts.find(c => c.from <= f && f < c.to)?.id;
  const cyanFxInWindow = (scene.effects ?? []).some(fx => fx.to > w0 && fx.from < w1 && (fx.color === 'cyan' || fx.preset === 'cyan'));
  if (impactFrame != null) {
    const ok = impactFrame >= w0;
    push(impactCut(impactFrame), impactFrame, 'T1', ok ? 'pass' : 'fail', ok ? `lửa và nước chạm nhau ở frame ${impactFrame}` : `lửa và nước chạm nhau ở frame ${impactFrame}, trước câu "thủy hỏa tương ngộ" (từ ${w0})`, { impactFrame, window: [w0, w1] });
  } else if (fireGoneBeforeWater != null) {
    push(impactCut(fireGoneBeforeWater), fireGoneBeforeWater, 'T1', 'fail', `nước xuất hiện ở frame ${fireGoneBeforeWater} khi không còn lửa trong khung: không có va chạm`, { waterFirst: waterSeen, window: [w0, w1] });
  } else if (waterSeen != null) {
    push(impactCut(waterSeen), waterSeen, 'T1', 'fail', `có nước từ frame ${waterSeen} nhưng lửa và nước không chạm nhau trước frame ${w1}`, { waterFirst: waterSeen, window: [w0, w1] });
  } else if (cyanFxInWindow) {
    push(impactCut(w0), w0, 'T1', 'UNKNOWN', 'nước chỉ là hiệu ứng cyan (aura/slashWave), không đo được điểm chạm bằng hình học', null);
  } else {
    push(impactCut(w0), w0, 'T1', 'fail', `không có hình nước nào trong frame ${scanFrom}-${w1 - 1}`, { window: [w0, w1] });
  }
  const mistBoundary = impactFrame ?? w0;

  // ---- per cut rules ------------------------------------------------------------------------------------------------
  for (const c of cuts) {
    const frames = cutFrames(c);
    const per = { S1: [], D: [], F1: [], F2: [] };
    // S1 source, F1 face cover, F2 face cut at the three contract frames
    for (const f of frames) {
      const els = at(f);
      const chars = els.filter(e => e.role === 'character' && e.face && shown(e));
      for (const s of els.filter(e => e.role === 'projectile' && e.shape === 'stream' && shown(e) && e.axis)) {
        const want = emitterOf(s.element);
        let src = s.axis.tail;
        if (s.axis.ambiguous) { // symmetric strip: take the end nearer to any shown character's mouth (benefit of the doubt)
          const d = p => Math.min(Infinity, ...chars.map(ch => Math.hypot(p[0] - ch.mouth[0], p[1] - ch.mouth[1]) / ch.faceH));
          src = d(s.axis.ends[0]) <= d(s.axis.ends[1]) ? s.axis.ends[0] : s.axis.ends[1];
        }
        if (!inFrame(src)) { per.S1.push({ f, status: 'UNKNOWN', obs: `đầu phát của ${s.element} (asset ${s.assetId}) nằm ngoài khung`, ev: { source: src.map(r1) } }); continue; }
        const ranked = chars.map(ch => ({ ch, d: Math.hypot(src[0] - ch.mouth[0], src[1] - ch.mouth[1]) / ch.faceH })).sort((a, b) => a.d - b.d);
        const best = ranked.find(r => r.ch.who === want), any = ranked[0];
        const ev = { layer: s.index, asset: s.assetId, source: src.map(r1), mouth: best?.ch.mouth.map(r1) ?? null, distFaceH: best ? r2(best.d) : null, limitFaceH: TH.sourceMaxFaceH, ambiguousShape: s.axis.ambiguous };
        if (best && best.d <= TH.sourceMaxFaceH) per.S1.push({ f, status: 'pass', obs: `${s.element} phát từ miệng ${want} (${r2(best.d)} lần cao mặt)`, ev });
        else if (any && any.d <= TH.sourceMaxFaceH && any.ch.who !== want) per.S1.push({ f, status: 'fail', obs: `${s.element} phát từ miệng ${any.ch.who} (asset ${any.ch.assetId}), lời dẫn nói từ ${want}`, ev: { ...ev, wrongEmitter: any.ch.assetId } });
        else if (!best) per.S1.push({ f, status: 'fail', obs: `${s.element} không có ${want} nào trong khung làm nguồn phát${any ? ` (miệng gần nhất là ${any.ch.who}, asset ${any.ch.assetId}, ${r2(any.d)} lần cao mặt)` : ''}`, ev });
        else per.S1.push({ f, status: 'fail', obs: `đầu ${s.element} cách miệng ${want} ${r2(best.d)} lần cao mặt (giới hạn ${TH.sourceMaxFaceH})`, ev, delta: [r1(best.ch.mouth[0] - src[0]), r1(best.ch.mouth[1] - src[1])] });
      }
      for (const ch of chars) {
        // F2 face cut
        const xs = ch.faceCorners.map(p => p[0]), ys = ch.faceCorners.map(p => p[1]);
        const fl = Math.min(...xs), fr = Math.max(...xs), ft = Math.min(...ys), fb = Math.max(...ys), fw = fr - fl, fh = fb - ft;
        const hOut = 1 - Math.max(0, Math.min(W, fr) - Math.max(0, fl)) / fw;
        const topOut = Math.max(0, Math.min(fh, -ft)) / fh, botOut = Math.max(0, Math.min(fh, fb - H)) / fh;
        const ev = { layer: ch.index, asset: ch.assetId, face: [r1(fl), r1(ft), r1(fr), r1(fb)], hOut: r2(hOut), topOut: r2(topOut), botOut: r2(botOut), screenH: r1(ch.screenH) };
        const closeCrop = ch.screenH >= TH.closeCropMinH && topOut > 0 && topOut <= TH.closeCropMaxTop && hOut < FACE_CUT_MIN && botOut < FACE_CUT_MIN;
        if (hOut >= FACE_CUT_MIN) per.F2.push({ f, status: 'fail', obs: `mặt ${ch.who} (asset ${ch.assetId}) ra ngoài mép ngang ${r1(hOut * 100)}%`, ev, delta: [fl < 0 ? r1(-fl + 10) : r1(W - fr - 10), 0] });
        else if (closeCrop) per.F2.push({ f, status: 'pass', obs: `cắt trán ${r1(topOut * 100)}% ở cận cảnh cao ${r1(ch.screenH)} px: cắt cận có chủ ý`, ev });
        else if (topOut >= FACE_CUT_MIN || botOut >= FACE_CUT_MIN) per.F2.push({ f, status: 'fail', obs: `mặt ${ch.who} (asset ${ch.assetId}) bị cắt ${topOut >= botOut ? 'mép trên' : 'mép dưới'} ${r1(Math.max(topOut, botOut) * 100)}%`, ev, delta: [0, topOut >= botOut ? r1(-ft + 10) : r1(H - fb - 10)] });
        else per.F2.push({ f, status: 'pass', obs: 'mặt trong khung', ev });
        // F1 face cover by any layer drawn later (in front)
        let worst = null;
        for (const o of els) {
          if (o === ch || o.order <= ch.order || o.role === 'background' || o.opacity < OCCLUDER_OPACITY_MIN) continue;
          if (o.role === 'steam' && f >= mistBoundary) continue; // narrated steam covering the slope after the impact
          const cov = faceCoverage(ch, o, masks.get(o.assetId));
          if (!worst || cov > worst.cov) worst = { o, cov };
        }
        const fev = { face: ch.index, faceAsset: ch.assetId, occluder: worst?.o.index ?? null, occluderAsset: worst?.o.assetId ?? null, covered: worst ? r3(worst.cov) : 0, limit: FACE_OCCLUDED_MIN };
        if (worst && worst.cov >= FACE_OCCLUDED_MIN) per.F1.push({ f, status: 'fail', obs: `mặt ${ch.who} (asset ${ch.assetId}) bị asset ${worst.o.assetId} che ${r1(worst.cov * 100)}%`, ev: fev });
        else per.F1.push({ f, status: 'pass', obs: 'mặt không bị che quá ngưỡng', ev: fev });
      }
    }
    // D direction: flight over the cut, else the shape's front when static
    const [fa, fb] = [at(c.from), at(c.to - 1)];
    for (const p of fa.filter(e => e.role === 'projectile' && shown(e))) {
      const q = fb.find(e => e.layerId === p.layerId);
      const want = side[p.element];
      const d = q ? [q.center[0] - p.center[0], q.center[1] - p.center[1]] : [0, 0];
      const moving = Math.hypot(...d) >= TH.moveMinPx;
      const ev = { layer: p.index, asset: p.assetId, motion: d.map(r1), front: p.axis ? p.axis.front.map(r2) : null, ambiguousShape: p.axis?.ambiguous ?? null, expectedSide: want, sides: { naruto: side.naruto, kisame: side.kisame } };
      if (want == null) { per.D.push({ f: c.from, status: 'UNKNOWN', obs: 'không xác định được phía Naruto/Kisame trong cảnh', ev }); continue; }
      if (moving && Math.abs(d[0]) >= TH.moveMinPx && Math.sign(d[0]) !== want) per.D.push({ f: c.from, rule: 'D1', status: 'fail', obs: `${p.element} (asset ${p.assetId}) bay ${d[0] < 0 ? 'sang trái' : 'sang phải'} ${r1(Math.abs(d[0]))} px, ngược phía ${p.element === 'fire' ? 'Kisame' : 'Naruto'}`, ev });
      else if (moving && p.axis && !p.axis.ambiguous && angleDeg(p.axis.front, d) > TH.headVsFlightMaxDeg) per.D.push({ f: c.to - 1, rule: 'D2', status: 'fail', obs: `đầu ${p.element} (asset ${p.assetId}) lệch hướng bay ${r1(angleDeg(p.axis.front, d))}°`, ev: { ...ev, angle: r1(angleDeg(p.axis.front, d)) } });
      else if (!moving && p.axis && !p.axis.ambiguous && Math.abs(p.axis.front[0]) > 0.5 && Math.sign(p.axis.front[0]) !== want) per.D.push({ f: c.from, rule: 'D1', status: 'fail', obs: `${p.element} (asset ${p.assetId}) đứng yên, hướng ${p.axis.front[0] < 0 ? 'sang trái' : 'sang phải'}, ngược phía ${p.element === 'fire' ? 'Kisame' : 'Naruto'}`, ev });
      else if (!moving && (!p.axis || p.axis.ambiguous || Math.abs(p.axis.front[0]) <= 0.5)) per.D.push({ f: c.from, status: 'UNKNOWN', obs: `${p.element} (asset ${p.assetId}) đứng yên và hình không chỉ hướng`, ev });
      else per.D.push({ f: c.from, status: 'pass', obs: `${p.element} (asset ${p.assetId}) hướng về đúng phía`, ev });
    }
    const fold = (rule, list) => {
      if (!list.length) return;
      const fail = list.find(x => x.status === 'fail');
      const pick = fail ?? list.find(x => x.status === 'UNKNOWN') ?? list[0];
      const ruleId = pick.rule ?? rule;
      const status = fail ? 'fail' : list.every(x => x.status === 'pass') ? 'pass' : 'UNKNOWN';
      const fnd = makeFinding(c.id, pick.f, ruleId, status, pick.obs, pick.ev);
      if (pick.delta) fnd.evidence.delta = pick.delta;
      fnd.evidence.checkedFrames = [...new Set(list.map(x => x.f))];
      findings.push(fnd);
    };
    fold('S1', per.S1); fold('D1', per.D); fold('F1', per.F1); fold('F2', per.F2);

    // P1 presence of the narrated action image
    const needs = [];
    if (NARRATION.fireEmit.cuts.includes(c.id)) needs.push({ element: 'fire', shape: 'stream', alt: 'fire' });
    if (NARRATION.waterEmit.cuts.includes(c.id)) needs.push({ element: 'water' });
    for (const n of needs) {
      const hit = frames.find(f => at(f).some(e => e.role === 'projectile' && e.element === n.element && shown(e) && (!n.shape || e.shape === n.shape)));
      const cyan = n.element === 'water' && (scene.effects ?? []).some(fx => fx.from < c.to && fx.to > c.from && (fx.color === 'cyan' || fx.preset === 'cyan'));
      if (hit != null) push(c.id, hit, 'P1', 'pass', `có hình ${n.element}${n.shape ? ' dạng luồng' : ''}`, { need: n });
      else if (cyan) push(c.id, c.from, 'P1', 'UNKNOWN', `${n.element} chỉ thể hiện bằng hiệu ứng cyan, không có hình nước`, null);
      else push(c.id, c.from, 'P1', 'fail', `lời dẫn có ${n.element === 'fire' ? 'luồng lửa phun' : 'dòng nước phun'} nhưng cut không có hình đó`, { need: n });
    }
    // M2/M3 dense mist and the secondary fight seen through it
    if (NARRATION.steam.cuts.includes(c.id)) {
      const f = frames[1], m = mistAt(scene, at(f), f, masks);
      push(c.id, f, 'M2', m.density >= TH.denseMist ? 'pass' : 'fail', m.density >= TH.denseMist ? `sương dày (điểm ${m.density})` : `sương mỏng (điểm ${m.density} < ${TH.denseMist}) khi lời dẫn nói phủ kín sườn núi`, { mist: m });
      const ghosts = NARRATION.secondaryFight.who.map(who => {
        const e = at(f).filter(x => x.role === 'character' && x.who === who).sort((a, b) => b.opacity - a.opacity)[0];
        return { who, opacity: e ? r2(e.opacity) : 0 };
      });
      const ok = ghosts.every(g => g.opacity >= TH.ghostMin && (g.opacity <= TH.ghostMax || m.density >= TH.denseMist));
      push(c.id, f, 'M3', ok ? 'pass' : 'fail', ok ? 'Naruto và Itachi còn thấy mờ qua sương' : `trận phụ không thấy qua sương: ${ghosts.map(g => `${g.who} ${g.opacity}`).join(', ')}`, { ghosts, mistDensity: m.density });
    }
  }
  // P1 beat-level: some fire projectile flies in b25
  {
    const b25 = cuts.filter(c => beatOf(c.id) === NARRATION.fireFlight.beat);
    const hit = b25.flatMap(c => cutFrames(c).map(f => ({ c, f }))).find(({ f }) => at(f).some(e => e.role === 'projectile' && e.element === 'fire' && shown(e)));
    if (hit) push(hit.c.id, hit.f, 'P1', 'pass', 'có quả cầu lửa trong nhịp b25', { beat: 'b25' });
    else push(b25[0].id, b25[0].from, 'P1', 'fail', 'nhịp b25 không có hình lửa bay về phía Kisame', { beat: 'b25' });
  }
  // M1 early mist: any mist before the impact (or before the narrated window when no impact was measured)
  {
    let first = null;
    for (let f = 0; f < mistBoundary; f += TH.mistBeforeImpactStep) {
      const m = mistAt(scene, at(f), f, masks);
      if (f % 2 === 1) memo.delete(f);
      if (m.present) { first = { f, m }; break; }
    }
    const cutAt = f => cuts.find(c => c.from <= f && f < c.to).id;
    if (first) {
      // report each cut that has mist before the boundary
      const hitCuts = cuts.filter(c => c.from < mistBoundary).map(c => {
        for (let f = Math.max(c.from, first.f); f < Math.min(c.to, mistBoundary); f += TH.mistBeforeImpactStep) { const m = mistAt(scene, at(f), f, masks); if (m.present) return { c, f, m }; }
        return null;
      }).filter(Boolean);
      for (const h of hitCuts) push(h.c.id, h.f, 'M1', 'fail', `có sương/khói ở frame ${h.f}, trước va chạm (frame ${mistBoundary}${impactFrame == null ? ', mốc lời dẫn' : ''})`, { mist: h.m, boundary: mistBoundary, boundaryFromImpact: impactFrame != null });
    } else push(cutAt(Math.max(0, mistBoundary - 1)), Math.max(0, mistBoundary - 1), 'M1', 'pass', `không có sương trước frame ${mistBoundary}`, { boundary: mistBoundary, boundaryFromImpact: impactFrame != null });
  }
  findings.sort((a, b) => a.frame - b.frame || a.rule.localeCompare(b.rule));
  return { findings, impactFrame, sides: side, rules: RULES };
}

// ---- image observations, kept apart from geometry ------------------------------------------------------------------
/** Pixel shares of one captured frame: fire orange, water cyan, white haze; luma spread. */
export async function observeImage(buffer) {
  const { data, info } = await sharp(buffer).resize(320, 180, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let fire = 0, cyan = 0, white = 0, sum = 0, sum2 = 0;
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) {
    const r = data[3 * i] / 255, g = data[3 * i + 1] / 255, b = data[3 * i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, s = mx ? d / mx : 0;
    let h = 0;
    if (d) h = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    if (h >= 15 && h <= 42 && s >= 0.6 && mx >= 0.7) fire++;
    if (h >= 175 && h <= 215 && s >= 0.45 && mx >= 0.5) cyan++;
    if (s <= 0.12 && mx >= 0.78) white++;
    const y = 0.299 * r + 0.587 * g + 0.114 * b; sum += y; sum2 += y * y;
  }
  const mean = sum / n;
  return { fire: r3(fire / n), cyan: r3(cyan / n), white: r3(white / n), lumaStd: r3(Math.sqrt(Math.max(0, sum2 / n - mean * mean))) };
}

/**
 * Image checks on the 42 contract frames ({cutId, frame, buffer}). Same rule ids with evidence.kind 'image'.
 * Returns { findings, observations } — observations are raw numbers per frame.
 */
export async function auditImages(frames, ctx) {
  const obs = [];
  for (const fr of frames) obs.push({ cutId: fr.cutId, frame: fr.frame, ...(fr.buffer ? await observeImage(fr.buffer) : { missing: true }) });
  const findings = [], byCut = id => obs.filter(o => o.cutId === id && !o.missing);
  const push = (cutId, frame, rule, status, observed, ev) => findings.push({ cutId, frame, rule, status, observed, evidence: { kind: 'image', ...ev } });
  for (const id of NARRATION.fireEmit.cuts) { const o = byCut(id); const best = o.sort((a, b) => b.fire - a.fire)[0]; if (!best) push(id, null, 'P1', 'UNKNOWN', 'thiếu ảnh', {}); else push(id, best.frame, 'P1', best.fire >= TH.imageFire ? 'pass' : 'fail', `điểm ảnh cam lửa ${r1(best.fire * 1000) / 10}%`, { fire: best.fire, limit: TH.imageFire }); }
  for (const id of NARRATION.waterEmit.cuts) { const o = byCut(id); const best = o.sort((a, b) => b.cyan - a.cyan)[0]; if (!best) push(id, null, 'P1', 'UNKNOWN', 'thiếu ảnh', {}); else push(id, best.frame, 'P1', best.cyan >= TH.imageWater ? 'pass' : 'fail', `điểm ảnh cyan nước ${r1(best.cyan * 1000) / 10}%`, { cyan: best.cyan, limit: TH.imageWater }); }
  const [w0, w1] = NARRATION.impact.window;
  const win = obs.filter(o => !o.missing && o.frame >= w0 && o.frame < w1);
  const both = win.find(o => o.fire >= TH.imageFire && o.cyan >= TH.imageWater);
  push(both?.cutId ?? win[0]?.cutId ?? null, both?.frame ?? null, 'T1', both ? 'pass' : win.length ? 'fail' : 'UNKNOWN', both ? `khung ${both.frame} có cả lửa và nước` : 'không khung nào trong cửa sổ va chạm có cả lửa và nước (chỉ xét 3 khung/cut)', { sampled: win.map(o => [o.frame, o.fire, o.cyan]) });
  const ref = obs.filter(o => !o.missing && /^b2[45]\./.test(o.cutId)).map(o => o.lumaStd).sort((a, b) => a - b);
  const refStd = ref.length ? ref[Math.floor(ref.length / 2)] : null;
  for (const id of NARRATION.steam.cuts) {
    const o = byCut(id).find(x => x.frame === Math.max(...byCut(id).map(y => y.frame)) - 0) ?? byCut(id)[1];
    const mid = byCut(id)[1] ?? o;
    if (!mid || refStd == null) { push(id, null, 'M2', 'UNKNOWN', 'thiếu ảnh', {}); continue; }
    const hazy = mid.white >= TH.imageHazeWhite || mid.lumaStd <= TH.imageHazeStdRatio * refStd;
    push(id, mid.frame, 'M2', hazy ? 'pass' : 'fail', `trắng mờ ${r1(mid.white * 100)}%, độ lệch sáng ${mid.lumaStd} (mốc b24–b25 ${refStd})`, { white: mid.white, lumaStd: mid.lumaStd, refStd });
  }
  return { findings, observations: obs };
}

/** Pairs where the geometric metric and the image observation disagree (both measured). */
export function disagreements(geo, img) {
  const out = [];
  for (const i of img) {
    if (i.status === 'UNKNOWN') continue;
    const g = geo.filter(x => x.rule === i.rule && (i.rule === 'T1' || x.cutId === i.cutId) && x.status !== 'UNKNOWN');
    for (const x of g) if (x.status !== i.status) out.push({ cutId: i.cutId ?? x.cutId, rule: i.rule, geometry: { status: x.status, observed: x.observed }, image: { status: i.status, observed: i.observed } });
  }
  return out;
}

export function summarize(findings) {
  const s = {};
  for (const f of findings) { const k = f.rule; s[k] ??= { pass: 0, fail: 0, UNKNOWN: 0 }; s[k][f.status]++; }
  return s;
}
