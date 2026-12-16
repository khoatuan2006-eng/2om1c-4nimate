// P3.1 Critic Engine: deterministic QA on compiled Stage IR + Document (no VLM/LLM required).
// Returns structured issues { code, cut, layer, frame, message } and reviewCuts for VLM sampling.
import { expandBeatCuts } from '../scene-compiler/beats.mjs';
import { auditLayout, extractScreenElements } from '../layout/index.mjs';
import { resolveAnchor } from '../pose-anchors.mjs';
import { computeAlphaOverlapStats } from './alpha-mask.mjs';

const SCREEN_W = 1920;
const SCREEN_H = 1080;
const HIGH_SEVERITY_CODES = new Set(['FACE_OCCLUDED', 'ACTOR_OUT_OF_FRAME', 'BUBBLE_OCCLUDES_FACE', 'BUBBLE_OVERLAP', 'ORPHAN_CHILD_LAYER', 'TEXT_OVER_FACE', 'TEXT_OVER_TEXT', 'TEXT_OUT_OF_SAFE']);
const MOVE_MOTIONS = new Set(['dash-left', 'dash-right', 'run-left', 'run-right', 'slide-in-left', 'slide-in-right', 'step-in', 'leap-out-left', 'leap-out-right', 'drop-in', 'walk-in-left', 'walk-in-right']);

const cutIdOf = c => `${c.beatId}.${c.cutIndex + 1}`;
const layerOfActor = a => a.pieces?.[0]?.layerId ?? a.who ?? null;

function buildPlanCutMap(plan) {
  const map = new Map();
  if (!plan?.beats) return map;
  for (const beat of plan.beats) {
    const normalized = { ...beat, frames: Number.isFinite(beat.frames) ? beat.frames : 90 };
    for (const cut of expandBeatCuts(normalized)) {
      map.set(`${beat.id}.${cut.index + 1}`, cut);
    }
  }
  return map;
}

function intersectRect(a, b) {
  const x1 = Math.max(a.left, b.left);
  const y1 = Math.max(a.top, b.top);
  const x2 = Math.min(a.left + a.width, b.left + b.width);
  const y2 = Math.min(a.top + a.height, b.top + b.height);
  const w = Math.max(0, x2 - x1);
  const h = Math.max(0, y2 - y1);
  return { w, h, area: w * h };
}

export function actorStageRect(a) {
  const cx = Number.isFinite(a.pieces?.[0]?.x) ? a.pieces[0].x : a.x;
  const w = a.pieces?.[0]?.w ?? Math.max(120, Math.round(a.h * 0.45));
  return { left: cx - w / 2, top: a.y - a.h, width: w, height: a.h };
}

export function resolveActorFaceStageRect(a, document = null) {
  const sr = actorStageRect(a);
  const layerId = a.pieces?.[0]?.layerId;
  const layer = layerId ? document?.layers?.[layerId] : null;
  const asset = layer?.asset;
  if (asset?.parts?.length >= 2 && asset.width > 0 && asset.height > 0) {
    const fp = asset.parts[asset.parts.length - 1];
    if (fp && fp.width > 0 && fp.height > 0) {
      const scaleX = sr.width / asset.width;
      const scaleY = sr.height / asset.height;
      const localLeft = a.flipX ? (asset.width - ((fp.left ?? 0) + fp.width)) : (fp.left ?? 0);
      return {
        left: sr.left + localLeft * scaleX,
        top: sr.top + (fp.top ?? 0) * scaleY,
        width: fp.width * scaleX,
        height: fp.height * scaleY,
        source: 'asset.parts[1]',
      };
    }
  }
  const assetName = layer?.asset?.name?.split(' · ')?.[0] ?? a.asset;
  if (assetName && a.pose) {
    const head = resolveAnchor({
      asset: assetName,
      pose: a.pose,
      x: a.x,
      placeX: sr.left + sr.width / 2,
      y: a.y,
      h: a.h,
      flipX: Boolean(a.flipX),
    }, 'head');
    if (head?.calibrated) {
      const fw = Math.round(a.h * 0.24);
      const fh = Math.round(a.h * 0.22);
      return {
        left: head.x - fw / 2,
        top: head.y - fh * 0.55,
        width: fw,
        height: fh,
        source: 'pose-anchors',
      };
    }
  }
  const fw = Math.min(sr.width, Math.round(a.h * 0.24));
  const fh = Math.round(a.h * 0.22);
  return {
    left: sr.left + (sr.width - fw) / 2,
    top: sr.top + Math.round(a.h * 0.04),
    width: fw,
    height: fh,
    source: 'estimated',
  };
}

function actorFaceStageRect(a, document = null) {
  return resolveActorFaceStageRect(a, document);
}

function propStageRect(p) {
  const w = p.w ?? Math.max(80, Math.round(p.h * 0.8));
  return { left: p.x - w / 2, top: p.y - p.h, width: w, height: p.h };
}

function findPropLayerEntry(p, cut, document) {
  if (p.pieces?.[0]?.layerId) {
    const id = p.pieces[0].layerId;
    return [id, document?.layers?.[id] ?? null];
  }
  const layers = document?.layers;
  if (!layers) return [null, null];
  let best = null;
  let bestDist = Infinity;
  for (const [id, layer] of Object.entries(layers)) {
    const a = layer?.asset;
    if (!a || a.type !== 'props') continue;
    if ((a.from ?? 0) > cut.from || (a.to ?? 0) < cut.to) continue;
    const lz = layer.base?.z ?? 100;
    if (Math.abs(lz - (p.z ?? 100)) > 2) continue;
    const cx = (a.left ?? 0) + (a.width ?? 0) / 2 + (layer.base?.x ?? 0);
    const d = Math.abs(cx - p.x);
    if (d <= 40 && d < bestDist) {
      bestDist = d;
      best = [id, layer];
    }
  }
  return best ?? [null, null];
}

function projectRect(rect, cam) {
  const s = cam?.scale ?? 1;
  const cx = cam?.x ?? 0;
  const cy = cam?.y ?? 0;
  const px = X => 960 + s * (X - 960) - cx;
  const py = Y => 540 + s * (Y - 540) - cy;
  return {
    left: px(rect.left),
    top: py(rect.top),
    width: rect.width * s,
    height: rect.height * s,
  };
}

function bubbleScreenRect(b) {
  const width = Math.max(80, b.width ?? 280);
  const charsPerLine = Math.max(12, Math.floor((width - 28) / 11));
  const lines = Math.max(1, Math.ceil(String(b.text ?? '').length / charsPerLine));
  const height = Math.max(70, lines * 32 + 26);
  return { left: b.left ?? 0, top: b.top ?? 0, width, height };
}

const FLYING_MOTION = /^throw-/;
function isFlying(planCut, p) {
  const pp = (planCut?.props ?? []).find(x => (x.id ?? x.prop) === p.id);
  const mt = typeof pp?.motion === 'string' ? pp.motion : pp?.motion?.type;
  return Boolean(pp && (FLYING_MOTION.test(mt ?? '') || pp.path));
}

function checkFaceOccluded(cut, cutLabel, issues, planCut, document = null, alphaMasks = null) {
  if (cut.angle === 'ots' || cut.angle === 'reverse') return;
  const actors = cut.actors ?? [];
  const props = (cut.props ?? []).filter(p => !p.held);
  for (const a of actors) {
    const planActor = planCut?.actors?.find(pa => pa.who === a.who);
    const intentionalBehindProp = Boolean(planActor?.behindProp || planActor?.clipBottom);
    const face = actorFaceStageRect(a, document);
    const faceArea = face.width * face.height;
    if (faceArea <= 0) continue;
    const layer = layerOfActor(a);
    for (const other of actors) {
      if (other === a || (other.z ?? 0) <= (a.z ?? 0)) continue;
      const occRect = actorStageRect(other);
      const bboxRatio = intersectRect(face, occRect).area / faceArea;
      if (bboxRatio < 0.35) continue;
      const occLayerId = other.pieces?.[0]?.layerId;
      const occLayer = occLayerId ? document?.layers?.[occLayerId] : null;
      if ((occLayer?.base?.opacity ?? 1) < 0.7) continue;
      const mask = occLayerId ? alphaMasks?.get(occLayerId) : null;
      const occluderMethod = mask ? 'alpha-mask' : 'bbox';
      const stats = mask
        ? computeAlphaOverlapStats(face, occRect, mask, { flipX: Boolean(other.flipX) })
        : { opaqueRatio: bboxRatio, meanAlpha: 255 };
      const ratio = stats.opaqueRatio;
      if (ratio >= 0.35) {
        issues.push({
          code: 'FACE_OCCLUDED',
          cut: cutLabel,
          layer,
          frame: cut.from,
          ratio: +ratio.toFixed(3),
          meanAlpha: +stats.meanAlpha.toFixed(1),
          faceSource: face.source,
          occluderMethod,
          who: a.who,
          occluder: other.who,
          occluderKind: 'actor',
          occluderLayer: occLayerId ?? null,
          message: `${cutLabel}: mặt "${a.who}" bị "${other.who}" (z ${other.z} > ${a.z}) che ${Math.round(ratio * 100)}% [${face.source}/${occluderMethod}]`,
        });
      }
    }
    if (intentionalBehindProp) continue;
    for (const p of props) {
      if ((p.z ?? 0) <= (a.z ?? 0)) continue;
      // a projectile in flight crosses faces for a few frames (the hit lands on the target's face): not a framing defect
      if (isFlying(planCut, p)) continue;
      const occRect = propStageRect(p);
      const bboxRatio = intersectRect(face, occRect).area / faceArea;
      if (bboxRatio < 0.35) continue;
      const [occLayerId, occLayer] = findPropLayerEntry(p, cut, document);
      if (occLayer?.asset?.type === 'effects' || (occLayer?.base?.opacity ?? 1) < 0.7) continue;
      const mask = occLayerId ? alphaMasks?.get(occLayerId) : null;
      const occluderMethod = mask ? 'alpha-mask' : 'bbox';
      const stats = mask
        ? computeAlphaOverlapStats(face, occRect, mask, { flipX: Boolean(occLayer?.base?.flipX) })
        : { opaqueRatio: bboxRatio, meanAlpha: 255 };
      const ratio = stats.opaqueRatio;
      if (ratio >= 0.35) {
        issues.push({
          code: 'FACE_OCCLUDED',
          cut: cutLabel,
          layer,
          frame: cut.from,
          ratio: +ratio.toFixed(3),
          meanAlpha: +stats.meanAlpha.toFixed(1),
          faceSource: face.source,
          occluderMethod,
          occluder: p.id,
          occluderLayer: occLayerId ?? null,
          message: `${cutLabel}: mặt "${a.who}" bị đạo cụ "${p.id}" (z ${p.z} > ${a.z}) che ${Math.round(ratio * 100)}% [${face.source}/${occluderMethod}]`,
        });
      }
    }
  }
}

function checkActorOutOfFrame(cut, cutLabel, issues, planCut, document = null) {
  if (cut.angle === 'ots' || cut.angle === 'reverse') return;
  const cams = [cut.camera?.a, cut.camera?.b].filter(Boolean);
  if (!cams.length) cams.push({ x: 0, y: 0, scale: 1 });
  const focusList = planCut?.focus ? (Array.isArray(planCut.focus) ? planCut.focus : [planCut.focus]) : null;
  for (const a of cut.actors ?? []) {
    if (focusList && !focusList.includes(a.who)) continue;
    const planActor = planCut?.actors?.find(pa => pa.who === a.who);
    const motionType = typeof planActor?.motion === 'string' ? planActor.motion : planActor?.motion?.type;
    if (planActor?.enter || planActor?.exit || MOVE_MOTIONS.has(motionType)) continue;

    const stageRect = cut.shot === 'close' ? actorFaceStageRect(a, document) : actorStageRect(a);
    let worstRatio = 0;
    let worstCenterOut = false;
    for (const cam of cams) {
      const sr = projectRect(stageRect, cam);
      if (sr.width <= 0) continue;
      const visibleW = Math.max(0, Math.min(SCREEN_W, sr.left + sr.width) - Math.max(0, sr.left));
      const outRatio = 1 - visibleW / sr.width;
      const cx = sr.left + sr.width / 2;
      const centerOut = cut.shot === 'close'
        ? (cx < 0 || cx > SCREEN_W || sr.top + sr.height < 0 || sr.top > SCREEN_H)
        : (cx < 0 || cx > SCREEN_W || sr.top + sr.height < 0 || sr.top > SCREEN_H);
      if (outRatio > worstRatio) worstRatio = outRatio;
      if (centerOut) worstCenterOut = true;
    }
    if (worstCenterOut || worstRatio > 0.6) {
      issues.push({
        code: 'ACTOR_OUT_OF_FRAME',
        cut: cutLabel,
        layer: layerOfActor(a),
        frame: cut.from,
        message: `${cutLabel}: nhân vật "${a.who}" ra ngoài khung hình (${Math.round(worstRatio * 100)}% chiều rộng ngoài màn hình)`,
      });
    }
  }
}

function checkBubbles(cut, cutLabel, issues, document = null) {
  const bubbles = cut.bubbles ?? [];
  if (!bubbles.length) return;
  const cam = cut.camera?.a ?? { x: 0, y: 0, scale: 1 };
  const actors = cut.actors ?? [];

  for (const b of bubbles) {
    const br = bubbleScreenRect(b);
    for (const a of actors) {
      const faceScreen = projectRect(actorFaceStageRect(a, document), cam);
      const faceArea = faceScreen.width * faceScreen.height;
      if (faceArea <= 0) continue;
      const ratio = intersectRect(br, faceScreen).area / faceArea;
      if (ratio >= 0.25) {
        issues.push({
          code: 'BUBBLE_OCCLUDES_FACE',
          cut: cutLabel,
          layer: b.id ?? null,
          frame: b.from ?? cut.from,
          message: `${cutLabel}: bubble "${b.id}" đè ${Math.round(ratio * 100)}% mặt của "${a.who}"`,
        });
      }
    }
  }

  for (let i = 0; i < bubbles.length; i++) {
    for (let j = i + 1; j < bubbles.length; j++) {
      const b1 = bubbles[i], b2 = bubbles[j];
      if ((b1.from ?? cut.from) >= (b2.to ?? cut.to) || (b2.from ?? cut.from) >= (b1.to ?? cut.to)) continue;
      const inter = intersectRect(bubbleScreenRect(b1), bubbleScreenRect(b2));
      if (inter.w > 10 && inter.h > 10) {
        issues.push({
          code: 'BUBBLE_OVERLAP',
          cut: cutLabel,
          layer: b1.id ?? null,
          frame: Math.max(b1.from ?? cut.from, b2.from ?? cut.from),
          message: `${cutLabel}: bubble "${b1.id}" và "${b2.id}" đè nhau (${Math.round(inter.w)}×${Math.round(inter.h)}px)`,
        });
      }
    }
  }
}

function checkOrphanChildren(stageIR, document, issues) {
  const layers = document?.layers ?? {};
  const cuts = stageIR?.cuts ?? [];
  const cutAt = frame => {
    const found = cuts.find(c => frame >= c.from && frame < c.to) ?? cuts[0];
    return found ? cutIdOf(found) : null;
  };

  for (const [id, layer] of Object.entries(layers)) {
    const parentKey = layer?.parentId ?? layer?.parent;
    if (!parentKey) continue;
    const parent = layers[parentKey];
    const from = layer?.asset?.from ?? layer?.from ?? 0;
    const to = layer?.asset?.to ?? layer?.to ?? 0;
    if (!parent) {
      issues.push({
        code: 'ORPHAN_CHILD_LAYER',
        cut: cutAt(from),
        layer: id,
        frame: from,
        message: `layer "${id}" trỏ tới cha "${parentKey}" không tồn tại trong document.layers`,
      });
      continue;
    }
    const pFrom = parent?.asset?.from ?? parent?.from;
    const pTo = parent?.asset?.to ?? parent?.to;
    if (Number.isFinite(pFrom) && Number.isFinite(pTo) && (from < pFrom || to > pTo)) {
      issues.push({
        code: 'ORPHAN_CHILD_LAYER',
        cut: cutAt(from),
        layer: id,
        frame: from,
        message: `layer con "${id}" [${from}, ${to}) vượt ngoài khoảng tồn tại của cha "${parentKey}" [${pFrom}, ${pTo})`,
      });
    }
  }

  for (const cut of cuts) {
    const cutLabel = cutIdOf(cut);
    for (const att of cut.attachments ?? []) {
      if (att.parentLayerId && !layers[att.parentLayerId]) {
        issues.push({
          code: 'ORPHAN_CHILD_LAYER',
          cut: cutLabel,
          layer: att.layerId ?? null,
          frame: att.segment?.from ?? cut.from,
          message: `${cutLabel}: attachment "${att.layerId}" mất layer cha "${att.parentLayerId}"`,
        });
      }
    }
  }
}

function checkEmptyAndCamera(cuts, issues, { emptyFrameThreshold = 90, cameraJumpPx = 250, skipCameraJump = false } = {}) {
  let emptyStart = null;
  let emptySpan = 0;
  let emptyCut = null;
  let prev = null;

  const flushEmpty = () => {
    if (emptySpan >= emptyFrameThreshold && emptyCut) {
      issues.push({
        code: 'EMPTY_FRAME_TOO_LONG',
        cut: emptyCut,
        layer: null,
        frame: emptyStart,
        message: `${emptyCut}: khung trống kéo dài ${emptySpan}f (≥ ${emptyFrameThreshold}f) không có diễn viên/đạo cụ/bubble`,
      });
    }
    emptyStart = null;
    emptySpan = 0;
    emptyCut = null;
  };

  for (const cut of cuts) {
    const cutLabel = cutIdOf(cut);
    const isEmpty = !(cut.actors?.length) && !(cut.props?.length) && !(cut.bubbles?.length);
    if (isEmpty) {
      if (emptyStart === null) { emptyStart = cut.from; emptyCut = cutLabel; }
      emptySpan += Math.max(0, cut.to - cut.from);
    } else {
      flushEmpty();
    }

    const angled = cut.angle === 'ots' || cut.angle === 'reverse';
    if (!skipCameraJump && prev && prev.location === cut.location && !angled && !prev.angled && cut.camera?.a && prev.camera?.b) {
      const dx = Math.round(Math.abs(cut.camera.a.x - prev.camera.b.x));
      if (dx > cameraJumpPx) {
        issues.push({
          code: 'CAMERA_JUMP',
          cut: cutLabel,
          layer: cut.backgroundLayerId ?? null,
          frame: cut.from,
          message: `${cutLabel}: camera nhảy ngang ~${dx}px (${prev.shot} → ${cut.shot}) trên cùng bối cảnh "${cut.location}"`,
        });
      }
    }
    prev = { ...cut, angled };
  }
  flushEmpty();
}

function selectReviewCuts(issues, maxReviewCuts = 5) {
  if (maxReviewCuts <= 0) return [];
  const byCut = new Map();
  for (const it of issues) {
    if (!it.cut || !HIGH_SEVERITY_CODES.has(it.code)) continue;
    const entry = byCut.get(it.cut) ?? { cut: it.cut, count: 0, frame: it.frame ?? 0 };
    entry.count++;
    if ((it.frame ?? 0) < entry.frame) entry.frame = it.frame ?? 0;
    byCut.set(it.cut, entry);
  }
  return [...byCut.values()]
    .sort((a, b) => b.count - a.count || a.frame - b.frame)
    .slice(0, maxReviewCuts)
    .map(e => e.cut);
}

/**
 * Run deterministic P3.1 Critic checks over Stage IR and compiled Document.
 * Returns { ok, issues, counts, reviewCuts } where each issue is { code, cut, layer, frame, message }.
 */
export function critiqueScene({ stageIR, document, source } = {}, options = {}) {
  const issues = [];
  const cuts = stageIR?.cuts ?? [];
  const planCutMap = buildPlanCutMap(options.plan);

  for (const cut of cuts) {
    const cutLabel = cutIdOf(cut);
    const planCut = planCutMap.get(cutLabel);
    checkFaceOccluded(cut, cutLabel, issues, planCut, document, options.alphaMasks ?? null);
    checkActorOutOfFrame(cut, cutLabel, issues, planCut, document);
    checkBubbles(cut, cutLabel, issues, document);
  }
  checkOrphanChildren(stageIR, document, issues);
  checkEmptyAndCamera(cuts, issues, options);

  if (source && options.checkLayout !== false) {
    const layoutAudit = auditLayout(extractScreenElements({ stageIR, source, document }));
    for (const hit of layoutAudit.textOverFace) {
      issues.push({
        code: 'TEXT_OVER_FACE',
        cut: hit.cut,
        layer: hit.a.id ?? null,
        frame: hit.frame,
        message: `${hit.cut}: chữ "${hit.a.kind}" đè lên mặt "${hit.b.label}" (${hit.area} px²)`,
      });
    }
    for (const hit of layoutAudit.textOverText) {
      issues.push({
        code: 'TEXT_OVER_TEXT',
        cut: hit.cut,
        layer: hit.a.id ?? null,
        frame: hit.frame,
        message: `${hit.cut}: "${hit.a.kind}" và "${hit.b.kind}" đè lên nhau (${hit.area} px²)`,
      });
    }
    for (const hit of layoutAudit.textOutOfSafe) {
      issues.push({
        code: 'TEXT_OUT_OF_SAFE',
        cut: hit.cut,
        layer: hit.a.id ?? null,
        frame: hit.frame,
        message: `${hit.cut}: "${hit.a.kind}" vượt vùng an toàn ${hit.overflow}px`,
      });
    }
  }

  const counts = {};
  for (const it of issues) counts[it.code] = (counts[it.code] ?? 0) + 1;
  const reviewCuts = selectReviewCuts(issues, options.maxReviewCuts ?? 5);
  return { ok: issues.length === 0, issues, counts, reviewCuts };
}
