// P2.2 Layout Solver: unified screen-space constraint solver & audit over faces, bubbles, subtitles,
// popText, sfxText, titleCard, reactionCorner, and mangaPanel.
import { compileFrameIR } from '../canvas-renderer/frame-ir.mjs';
import { getTypographyPreset, measureTextBox, measureTextWidth, panelTypographyRole } from '../typography/index.mjs';

export const SAFE_ZONE = Object.freeze({ left: 64, top: 36, right: 1856, bottom: 1020 });

export const LAYOUT_PRIORITY = Object.freeze({
  face: 100,
  subtitle: 90,
  bubble: 80,
  titleCard: 60,
  reactionCorner: 50,
  mangaPanel: 45,
  popText: 40,
  sfxText: 35,
});

const TEXT_KINDS = new Set(['bubble', 'subtitle', 'popText', 'sfxText', 'titleCard']);
const OVERLAY_KINDS = new Set(['bubble', 'subtitle', 'popText', 'sfxText', 'titleCard', 'reactionCorner', 'mangaPanel']);

function rectIntersectionArea(a, b) {
  const x1 = Math.max(a.left, b.left);
  const y1 = Math.max(a.top, b.top);
  const x2 = Math.min(a.left + a.width, b.left + b.width);
  const y2 = Math.min(a.top + a.height, b.top + b.height);
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
}

function projectStageBox(rect, cam) {
  const s = cam?.scale ?? 1;
  const cx = cam?.x ?? 0;
  const cy = cam?.y ?? 0;
  return {
    left: Math.round(960 + s * (rect.left - 960) - cx),
    top: Math.round(540 + s * (rect.top - 540) - cy),
    width: Math.round(rect.width * s),
    height: Math.round(rect.height * s),
  };
}

function bubbleBoxScreen(b) {
  const width = Math.max(80, b.width ?? 280);
  if (b.typography === 'v2') {
    const role = panelTypographyRole(b.style ?? 'speech', b.variant ?? 'normal');
    const preset = getTypographyPreset(role);
    const box = measureTextBox(b.text ?? '', { role, maxWidth: Math.max(80, width - preset.padX * 2) });
    return { left: b.left ?? 0, top: b.top ?? 0, width, height: Math.max(96, box.height) };
  }
  const perLine = Math.max(8, Math.floor((width - 60) / 17));
  const lines = Math.max(1, Math.ceil(String(b.text ?? '').length / perLine));
  return { left: b.left ?? 0, top: b.top ?? 0, width, height: 56 + lines * 40 };
}

function effectScreenBox(e) {
  const isV2 = e.typography === 'v2';
  if (e.kind === 'popText') {
    const popPreset = isV2 ? getTypographyPreset('popText') : null;
    const w = isV2
      ? Math.max(measureTextWidth(e.text ?? '', popPreset), e.subtext ? measureTextWidth(e.subtext, { ...popPreset, fontSize: popPreset.subFontSize, fontWeight: popPreset.subFontWeight }) : 0) + 20
      : Math.min(540, Math.max(200, String(e.text ?? '').length * 24 + 60));
    const h = 84 + (e.subtext ? 45 : 0);
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) return { left: e.x, top: e.y, width: Math.round(w), height: h };
    const at = String(e.at ?? 'top-right');
    const left = at === 'top-left' || at === 'bottom-left' ? 86 : at === 'top-right' || at === 'bottom-right' ? 1920 - 86 - w : Math.round(960 - w / 2);
    const top = at === 'bottom-left' || at === 'bottom-right' ? 1080 - 165 - h : (at === 'top-left' || at === 'top-right' ? 88 : 120);
    return { left: Math.round(left), top, width: Math.round(w), height: h };
  }
  if (e.kind === 'sfxText') {
    const sfxPreset = isV2 ? getTypographyPreset('sfxText') : null;
    const w = isV2
      ? Math.round(measureTextWidth(e.text ?? '', sfxPreset) + 24)
      : Math.min(460, Math.max(180, String(e.text ?? '').length * 28 + 48));
    const h = 88;
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) return { left: e.x, top: e.y, width: w, height: h };
    const at = String(e.at ?? 'top-right');
    const left = at === 'top-left' ? 72 : at === 'left' ? 64 : at === 'top-right' ? 1920 - 72 - w : at === 'right' ? 1920 - 64 - w : Math.round(960 - w / 2);
    const top = at === 'left' || at === 'right' ? 260 : at === 'center' ? 96 : 78;
    return { left, top, width: w, height: h };
  }
  if (e.kind === 'titleCard') {
    const w = e.style === 'soft-title' || e.style === 'hero-title' ? 920 : 540;
    const h = e.style === 'soft-title' || e.style === 'hero-title' ? 180 : 120;
    const left = e.side === 'left' ? 90 : e.side === 'right' ? 1920 - 90 - w : Math.round(960 - w / 2);
    const top = Number.isFinite(e.y) ? e.y : (e.style === 'soft-tag' ? 110 : 180);
    return { left, top, width: w, height: h };
  }
  if (e.kind === 'reactionCorner') {
    const w = 280, h = 280;
    const c = String(e.corner ?? 'bottom-right');
    const left = c.includes('left') ? 48 : 1920 - 48 - w;
    const top = c.includes('top') ? 48 : 1080 - 48 - h;
    return { left, top, width: w, height: h };
  }
  if (e.kind === 'mangaPanels' || e.kind === 'mangaPanel') {
    return {
      left: e.x ?? 80,
      top: e.y ?? 100,
      width: e.width ?? 420,
      height: e.height ?? 320,
    };
  }
  return null;
}

/**
 * Extract screen-space layout elements per cut from compiled Stage IR + source.
 */
export function extractScreenElements({ stageIR, source } = {}) {
  const out = [];
  const cuts = stageIR?.cuts ?? [];
  const cues = source?.cues ?? [];
  const hideSubtitles = source?.captions?.hidden === true || source?.hideSubtitles === true;
  const effects = source?.effects ?? [];

  for (const cut of cuts) {
    const cutLabel = `${cut.beatId}.${cut.cutIndex + 1}`;
    const cam = cut.camera?.a ?? { x: 0, y: 0, scale: 1 };

    const cutFaces = [];
    for (const a of cut.actors ?? []) {
      const h = a.h ?? 750;
      const portrait = a.framing === 'portrait';
      const fw = h * (portrait ? 0.34 : 0.2);
      const fh = h * (portrait ? 0.36 : 0.22);
      const top = a.y - h + h * (portrait ? 0.08 : 0.02);
      const box = projectStageBox({ left: a.x - fw / 2, top, width: fw, height: fh }, cam);
      const faceEl = {
        id: `${cutLabel}:face:${a.who}`,
        kind: 'face',
        cut: cutLabel,
        from: cut.from,
        to: cut.to,
        fixed: true,
        priority: LAYOUT_PRIORITY.face,
        ...box,
        label: a.who,
        layerIds: (a.pieces ?? []).map(p => p.layerId).filter(Boolean),
      };
      cutFaces.push(faceEl);
      out.push(faceEl);
    }

    (cut.bubbles ?? []).forEach((b, bi) => {
      const box = bubbleBoxScreen(b);
      const speakerFace = (b.speakerLayerId ? cutFaces.find(f => f.layerIds.includes(b.speakerLayerId)) : null)
        ?? (cutFaces.length ? cutFaces.reduce((best, f) => {
          const dBest = Math.abs(best.left + best.width / 2 - (box.left + box.width / 2));
          const dCurr = Math.abs(f.left + f.width / 2 - (box.left + box.width / 2));
          return dCurr < dBest ? f : best;
        }) : null);
      out.push({
        id: b.id ?? `${cutLabel}:bubble`,
        kind: 'bubble',
        cut: cutLabel,
        from: Math.max(cut.from, b.from ?? cut.from),
        to: Math.min(cut.to, b.to ?? cut.to),
        fixed: false,
        priority: LAYOUT_PRIORITY.bubble,
        orderIndex: bi,
        speakerFace: speakerFace ? { left: speakerFace.left, top: speakerFace.top, width: speakerFace.width, height: speakerFace.height } : null,
        ...box,
        label: b.text ?? '',
      });
    });

    if (!hideSubtitles) {
      const hasV2Subs = (source?.subtitleCues ?? []).some(q => q.typography === 'v2');
      const subSource = hasV2Subs ? source.subtitleCues : cues;
      for (const q of subSource) {
        if ((q.from ?? 0) >= cut.to || (q.to ?? 0) <= cut.from || !q.text) continue;
        const subBox = hasV2Subs
          ? measureTextBox(q.text.trim(), { role: 'subtitle', maxWidth: 1684 })
          : { height: 92 };
        const subH = hasV2Subs ? Math.min(130, Math.max(68, subBox.height)) : 92;
        out.push({
          id: `${cutLabel}:sub:${q.cueId ?? q.from}`,
          kind: 'subtitle',
          cut: cutLabel,
          from: Math.max(cut.from, q.from),
          to: Math.min(cut.to, q.to),
          fixed: true,
          priority: LAYOUT_PRIORITY.subtitle,
          left: 240,
          top: hasV2Subs ? 1080 - 42 - subH : 916,
          width: 1440,
          height: subH,
          label: q.text,
        });
      }
    }

    for (const e of effects) {
      if ((e.from ?? 0) >= cut.to || (e.to ?? 0) <= cut.from) continue;
      const kind = e.kind === 'mangaPanels' ? 'mangaPanel' : e.kind;
      if (!OVERLAY_KINDS.has(kind)) continue;
      const box = effectScreenBox(e);
      if (!box) continue;
      out.push({
        id: e.id ?? `${cutLabel}:${kind}:${e.from}`,
        kind,
        cut: cutLabel,
        from: Math.max(cut.from, e.from),
        to: Math.min(cut.to, e.to),
        fixed: false,
        priority: LAYOUT_PRIORITY[kind] ?? 40,
        ...box,
        label: e.text ?? e.title ?? e.who ?? kind,
      });
    }
  }
  return out;
}

const timeOverlaps = (a, b) => (a.from ?? 0) < (b.to ?? 1) && (b.from ?? 0) < (a.to ?? 1);

/**
 * Audit screen-space elements for text-over-face, text-over-text, and out-of-safe-zone violations.
 */
export function auditLayout(elements, safeZone = SAFE_ZONE) {
  const textOverFace = [];
  const textOverText = [];
  const textOutOfSafe = [];

  for (let i = 0; i < elements.length; i++) {
    const a = elements[i];
    if (OVERLAY_KINDS.has(a.kind)) {
      const outLeft = Math.max(0, safeZone.left - a.left);
      const outTop = Math.max(0, safeZone.top - a.top);
      const outRight = Math.max(0, a.left + a.width - safeZone.right);
      const outBottom = Math.max(0, a.top + a.height - safeZone.bottom);
      if (outLeft > 4 || outTop > 4 || outRight > 4 || outBottom > 4) {
        textOutOfSafe.push({ cut: a.cut, frame: a.from ?? 0, a, overflow: Math.max(outLeft, outTop, outRight, outBottom) });
      }
    }

    if (!OVERLAY_KINDS.has(a.kind)) continue;
    for (let j = 0; j < elements.length; j++) {
      if (i === j) continue;
      const b = elements[j];
      if (!timeOverlaps(a, b)) continue;
      if (a.cut && b.cut && a.cut !== b.cut) continue;

      if (b.kind === 'face' && TEXT_KINDS.has(a.kind) && a.kind !== 'subtitle') {
        const area = rectIntersectionArea(a, b);
        const faceArea = b.width * b.height;
        if (faceArea > 0 && area / faceArea >= 0.15) {
          textOverFace.push({ cut: a.cut, frame: Math.max(a.from ?? 0, b.from ?? 0), a, b, area: Math.round(area) });
        }
      } else if (i < j && TEXT_KINDS.has(a.kind) && TEXT_KINDS.has(b.kind)) {
        const area = rectIntersectionArea(a, b);
        if (area > 400) {
          textOverText.push({ cut: a.cut, frame: Math.max(a.from ?? 0, b.from ?? 0), a, b, area: Math.round(area) });
        }
      }
    }
  }

  return { textOverFace, textOverText, textOutOfSafe };
}

function outOfSafeCost(rect, safeZone) {
  const dx = Math.max(0, safeZone.left - rect.left) + Math.max(0, rect.left + rect.width - safeZone.right);
  const dy = Math.max(0, safeZone.top - rect.top) + Math.max(0, rect.top + rect.height - safeZone.bottom);
  return (dx * rect.height + dy * rect.width) * 4;
}

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

const isBelowFace = (el, face) => Boolean(face && el.top > face.top + face.height * 0.4);

/**
 * Unified priority-ordered constraint solver over screen elements.
 * Fixed elements (faces, subtitles) stay put; movable elements resolve in descending priority.
 */
export function solve(elements, { safeZone = SAFE_ZONE, maxBubbleShiftPx = 220 } = {}) {
  const before = auditLayout(elements, safeZone);
  const cloned = elements.map(e => ({ ...e }));
  const fixed = cloned.filter(e => e.fixed || e.kind === 'face' || e.kind === 'subtitle');
  const movable = cloned
    .filter(e => !(e.fixed || e.kind === 'face' || e.kind === 'subtitle'))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.orderIndex ?? 0) - (b.orderIndex ?? 0) || (a.from ?? 0) - (b.from ?? 0));

  const placed = [...fixed];
  const moved = [];
  const warnings = [];

  for (const el of movable) {
    const clampL = l => Math.round(Math.max(safeZone.left, Math.min(safeZone.right - el.width, l)));
    const clampT = t => Math.round(Math.max(safeZone.top, Math.min(safeZone.bottom - el.height, t)));
    const activePlaced = placed.filter(p => timeOverlaps(p, el) && (!el.cut || !p.cut || p.cut === el.cut));
    const isBubble = el.kind === 'bubble';
    const sf = el.speakerFace;
    const prevBubbles = isBubble
      ? activePlaced.filter(p => p.kind === 'bubble' && (p.orderIndex ?? -1) < (el.orderIndex ?? 0))
      : [];

    const origFaces = activePlaced.filter(p => p.kind === 'face');
    const origFaceArea = origFaces.reduce((s, f) => s + rectIntersectionArea(el, f), 0);
    const origOverFace = origFaces.some(f => {
      const fa = Math.max(1, f.width * f.height);
      return rectIntersectionArea(el, f) / fa >= 0.15;
    });
    const costAt = (left, top) => {
      const box = { left, top, width: el.width, height: el.height };
      let c = outOfSafeCost(box, safeZone);
      let newFaceArea = 0;
      let newOverFace = false;
      for (const p of activePlaced) {
        const area = rectIntersectionArea(box, p);
        if (area > 0) {
          const w = p.kind === 'face' ? 5 : p.kind === 'subtitle' ? 4 : 3;
          c += area * w;
          if (p.kind === 'face') {
            newFaceArea += area;
            const fa = Math.max(1, p.width * p.height);
            if (area / fa >= 0.15) newOverFace = true;
          }
        }
      }
      if (!origOverFace && (newOverFace || newFaceArea > origFaceArea)) c += 1e6;
      if (isBubble) {
        if (sf && isBelowFace(box, sf)) c += 1e7;
        for (const pb of prevBubbles) {
          if (box.top < pb.top - 20 || (Math.abs(box.top - pb.top) <= 40 && box.left < pb.left)) {
            c += 50000;
          }
        }
      }
      return c;
    };

    const origCost = costAt(el.left, el.top);
    let best = { left: el.left, top: el.top, cost: origCost, dist: 0 };

    if (origCost > 0) {
      const cands = [{ left: clampL(el.left), top: clampT(el.top) }];
      if (isBubble) {
        for (const dy of [0, -50, -100, -160, -220]) {
          for (const dx of [0, -80, 80, -150, 150, -220, 220]) {
            cands.push({ left: clampL(el.left + dx), top: clampT(el.top + dy) });
          }
        }
        if (sf) {
          cands.push(
            { left: clampL(sf.left + sf.width + 24), top: clampT(sf.top - 10) },
            { left: clampL(sf.left - el.width - 24), top: clampT(sf.top - 10) },
            { left: clampL(sf.left + sf.width / 2 - el.width / 2), top: clampT(sf.top - el.height - 20) },
          );
        }
      } else {
        for (const dy of [0, -80, 80, -160, 160, -240, 240]) {
          for (const dx of [0, -140, 140, -280, 280, -440, 440]) {
            cands.push({ left: clampL(el.left + dx), top: clampT(el.top + dy) });
          }
        }
        for (const p of activePlaced) {
          cands.push(
            { left: clampL(p.left + p.width + 24), top: clampT(p.top) },
            { left: clampL(p.left - el.width - 24), top: clampT(p.top) },
            { left: clampL(p.left), top: clampT(p.top - el.height - 20) },
            { left: clampL(p.left), top: clampT(p.top + p.height + 20) },
          );
        }
        cands.push(
          { left: safeZone.left, top: safeZone.top },
          { left: clampL(safeZone.right - el.width), top: safeZone.top },
          { left: Math.round((safeZone.left + safeZone.right - el.width) / 2), top: safeZone.top },
        );
      }

      for (const cand of cands) {
        const shiftPx = Math.hypot(cand.left - el.left, cand.top - el.top);
        if (isBubble && shiftPx > maxBubbleShiftPx) continue;
        if (isBubble && isBelowFace(cand, sf)) continue;
        const c = costAt(cand.left, cand.top);
        const dist = Math.abs(cand.left - el.left) + Math.abs(cand.top - el.top);
        if (c < best.cost - 1 || (Math.abs(c - best.cost) <= 1 && dist < best.dist)) {
          best = { left: cand.left, top: cand.top, cost: c, dist };
        }
      }
    }

    if (isBubble && best.cost > 0) {
      warnings.push(`${el.cut ?? 'cut'}: không tìm được vị trí sạch cho bubble "${el.id}" trong bán kính ${maxBubbleShiftPx}px`);
    }

    if (best.left !== el.left || best.top !== el.top) {
      moved.push({
        id: el.id,
        kind: el.kind,
        cut: el.cut,
        dx: best.left - el.left,
        dy: best.top - el.top,
        shiftPx: Math.round(Math.hypot(best.left - el.left, best.top - el.top)),
        costBefore: Math.round(origCost),
        costAfter: Math.round(best.cost),
      });
      el.left = best.left;
      el.top = best.top;
    }
    placed.push(el);
  }

  const after = auditLayout(cloned, safeZone);
  const shifts = moved.map(m => m.shiftPx).sort((a, b) => a - b);
  const bubblesBelowSpeakerFace = cloned.filter(e => e.kind === 'bubble' && isBelowFace(e, e.speakerFace)).length;
  return {
    elements: cloned,
    moved,
    warnings,
    stats: {
      movedCount: moved.length,
      p50ShiftPx: pct(shifts, 0.5),
      p90ShiftPx: pct(shifts, 0.9),
      maxShiftPx: shifts.length ? shifts[shifts.length - 1] : 0,
      avgShiftPx: shifts.length ? Math.round(shifts.reduce((a, b) => a + b, 0) / shifts.length) : 0,
      bubblesBelowSpeakerFace,
      before,
      after,
    },
  };
}

/** Map a solved screen-space box to the nearest discrete anchor slot understood by drawPopText / drawSfxText. */
export function nearestEffectSlot(kind, box) {
  const cx = (box.left ?? 0) + (box.width ?? 0) / 2;
  const cy = (box.top ?? 0) + (box.height ?? 0) / 2;
  const slots = kind === 'sfxText'
    ? [
        ['top-left', 240, 120],
        ['top-right', 1680, 120],
        ['left', 240, 300],
        ['right', 1680, 300],
        ['center', 960, 140],
      ]
    : [
        ['top-left', 260, 140],
        ['top-right', 1660, 140],
        ['bottom-left', 260, 840],
        ['bottom-right', 1660, 840],
        ['center', 960, 160],
      ];
  let best = slots[0][0], bestDist = Infinity;
  for (const [name, sx, sy] of slots) {
    const d = Math.hypot(cx - sx, cy - sy);
    if (d < bestDist) { bestDist = d; best = name; }
  }
  return best;
}

function updatedTailTip(left, top, bubbleW, speakerFace) {
  if (!speakerFace) return null;
  const mouthX = Math.max(180, Math.min(1740, Math.round(speakerFace.left + speakerFace.width / 2)));
  const headTopY = Math.round(speakerFace.top);
  const mouthY = Math.round(Math.max(120, Math.min(720, speakerFace.top + speakerFace.height * 0.6)));
  if (left + bubbleW <= mouthX - 110) return [Math.round(Math.max(left + bubbleW + 24, Math.min(mouthX - 142, left + bubbleW + 38))), mouthY];
  if (left >= mouthX + 110) return [Math.round(Math.min(left - 24, Math.max(mouthX + 142, left - 38))), mouthY];
  return [mouthX, Math.round(Math.max(top + 100, headTopY - 24))];
}

/**
 * Apply layout solver results onto an in-memory clone of a compiled scene ({ source, document, stageIR })
 * representing stage.layout = "solve" without mutating the original compiled artifact.
 */
export function applyLayoutToCompiled(compiled, { safeZone = SAFE_ZONE, maxBubbleShiftPx = 220 } = {}) {
  const cloned = {
    ...compiled,
    source: structuredClone(compiled.source),
    document: structuredClone(compiled.document),
    stageIR: compiled.stageIR ? structuredClone(compiled.stageIR) : undefined,
  };
  const elementsBefore = extractScreenElements(compiled);
  const solved = solve(elementsBefore, { safeZone, maxBubbleShiftPx });
  const solvedById = new Map(solved.elements.map(e => [e.id, e]));

  for (const panel of cloned.source?.panels ?? []) {
    const el = solvedById.get(panel.id);
    if (!el || el.kind !== 'bubble') continue;
    panel.left = el.left;
    panel.top = el.top;
    const tip = updatedTailTip(el.left, el.top, panel.width ?? el.width, el.speakerFace);
    if (tip) {
      panel.tailTipX = tip[0];
      panel.tailTipY = tip[1];
    }
  }

  for (const cut of cloned.stageIR?.cuts ?? []) {
    for (const b of cut.bubbles ?? []) {
      const el = solvedById.get(b.id);
      if (!el) continue;
      b.left = el.left;
      b.top = el.top;
      const tip = updatedTailTip(el.left, el.top, b.width ?? el.width, el.speakerFace);
      if (tip) {
        b.tailTipX = tip[0];
        b.tailTipY = tip[1];
      }
    }
  }

  const effects = cloned.source?.effects ?? [];
  for (const el of solved.elements) {
    if (el.kind !== 'popText' && el.kind !== 'sfxText' && el.kind !== 'titleCard') continue;
    const fx = effects.find(e =>
      (e.id && e.id === el.id)
      || (e.kind === el.kind && Math.max(0, e.from ?? 0) <= (el.from ?? 0) && (e.to ?? Infinity) >= (el.to ?? 0) && (e.text ?? e.title ?? e.who ?? e.kind) === el.label)
    );
    if (!fx) continue;
    if (el.kind === 'popText' || el.kind === 'sfxText') {
      fx.x = Math.round(el.left);
      fx.y = Math.round(el.top);
    } else if (el.kind === 'titleCard') {
      fx.y = el.top;
      fx.side = el.left < 320 ? 'left' : el.left + el.width > 1600 ? 'right' : 'center';
    }
  }

  return { compiled: cloned, solved, elementsBefore, elementsAfter: solved.elements };
}

/** Estimate the bounding box drawn by canvas-renderer/draw-frame.mjs drawPanel(). */
export function estimateRendererPanelBox(panel) {
  const style = panel.style ?? 'speech';
  const boxW = panel.width ?? 280;
  const variant = panel.variant ?? 'normal';
  if (panel.typography === 'v2') {
    const role = panelTypographyRole(style, variant);
    const preset = getTypographyPreset(role);
    const box = measureTextBox(panel.text ?? '', { role, maxWidth: Math.max(80, boxW - preset.padX * 2) });
    const titleExtra = panel.title && style !== 'speech' ? 66 : 0;
    const estH = style === 'system' ? box.height + titleExtra : Math.max(96, box.height + titleExtra);
    const scale = 0.92 + 0.08 * (panel.pop ?? 1);
    return {
      left: Math.round(panel.left + boxW / 2 - (boxW * scale) / 2),
      top: Math.round(panel.top + estH * 0.6 - (estH * 0.6 * scale)),
      width: Math.round(boxW * scale),
      height: Math.round(estH * scale),
    };
  }
  const isShout = style === 'speech' && variant === 'shout';
  const isThought = style === 'speech' && variant === 'thought';
  const padY = isThought ? 24 : isShout ? 22 : style === 'speech' ? 20 : 28;
  const fontSize = style === 'speech' ? (isShout ? 38 : 36) : 38;
  const lineHeight = fontSize * 1.34;
  const padX = isThought ? 36 : isShout ? 32 : style === 'speech' ? 28 : 36;
  const charsPerLine = Math.max(10, Math.floor((boxW - padX * 2) / (fontSize * 0.52)));
  const textLines = Math.max(1, Math.ceil(String(panel.text ?? '').length / charsPerLine));
  const measuredH = padY * 2 + textLines * lineHeight;
  const hPadEst = isThought ? 72 : isShout ? 64 : 52;
  const estH = Math.max(96, measuredH, 44 + Math.max(1, Math.ceil((String(panel.text ?? '').length || 12) / Math.max(16, (boxW - hPadEst) / 18.5))) * 48);
  const scale = 0.92 + 0.08 * (panel.pop ?? 1);
  return {
    left: Math.round(panel.left + boxW / 2 - (boxW * scale) / 2),
    top: Math.round(panel.top + estH * 0.6 - (estH * 0.6 * scale)),
    width: Math.round(boxW * scale),
    height: Math.round(estH * scale),
  };
}

/**
 * Measure position/size drift (> thresholdPx) between layout-solver boxes and compiled FrameIR renderer positions.
 */
export function measureRendererDrift(solvedElements, sceneOn, { thresholdPx = 8 } = {}) {
  const checked = { bubble: 0, popText: 0, sfxText: 0 };
  const drifts = [];

  for (const el of solvedElements) {
    if (el.kind !== 'bubble' && el.kind !== 'popText' && el.kind !== 'sfxText') continue;
    const frame = Math.floor(((el.from ?? 0) + (el.to ?? 30)) / 2);
    const ir = compileFrameIR(sceneOn, frame, { fps: sceneOn.fps ?? 30, skipWrapper: true });
    let rBox = null;
    let note = null;

    if (el.kind === 'bubble') {
      checked.bubble++;
      if (!ir.panel || ir.panel.style !== 'speech') {
        note = 'no-rendered-panel';
      } else if (ir.panel.text !== el.label) {
        note = 'shadowed-by-concurrent-panel';
      } else {
        rBox = estimateRendererPanelBox(ir.panel);
      }
    } else if (el.kind === 'popText') {
      checked.popText++;
      const ov = ir.overlays?.find(o => o.kind === 'popText' && o.text === el.label);
      if (ov) {
        const h = 84 + (ov.subtext ? 45 : 0);
        const w = el.width;
        if (Number.isFinite(ov.x) && Number.isFinite(ov.y)) {
          rBox = { left: ov.x, top: ov.y, width: w, height: h };
        } else {
          const left = ov.at === 'top-left' || ov.at === 'bottom-left' ? 86 : ov.at === 'top-right' || ov.at === 'bottom-right' ? 1920 - 86 - w : Math.round(960 - w / 2);
          const top = ov.at === 'bottom-left' || ov.at === 'bottom-right' ? 1080 - 165 - h : (ov.at === 'top-left' || ov.at === 'top-right' ? 88 : 120);
          rBox = { left, top, width: w, height: h };
        }
      }
    } else if (el.kind === 'sfxText') {
      checked.sfxText++;
      const ov = ir.overlays?.find(o => o.kind === 'sfxText' && o.text === el.label);
      if (ov) {
        const w = el.width, h = 88;
        if (Number.isFinite(ov.x) && Number.isFinite(ov.y)) {
          rBox = { left: ov.x, top: ov.y, width: w, height: h };
        } else {
          const left = ov.at === 'top-left' ? 72 : ov.at === 'left' ? 64 : ov.at === 'top-right' ? 1920 - 72 - w : ov.at === 'right' ? 1920 - 64 - w : Math.round(960 - w / 2);
          const top = ov.at === 'left' || ov.at === 'right' ? 260 : ov.at === 'center' ? 96 : 78;
          rBox = { left, top, width: w, height: h };
        }
      }
    }

    if (note) {
      drifts.push({ cut: el.cut, id: el.id, kind: el.kind, frame, dx: 0, dy: 0, dh: 0, maxDelta: Infinity, note, solverBox: { left: el.left, top: el.top, width: el.width, height: el.height }, rendererBox: null });
      continue;
    }
    if (!rBox) continue;
    const dx = Math.round(rBox.left - el.left);
    const dy = Math.round(rBox.top - el.top);
    const dw = Math.round(rBox.width - el.width);
    const dh = Math.round(rBox.height - el.height);
    const posDelta = Math.max(Math.abs(dx), Math.abs(dy));
    const maxDelta = Math.max(posDelta, Math.abs(dw), Math.abs(dh));
    if (posDelta > thresholdPx) {
      drifts.push({
        cut: el.cut,
        id: el.id,
        kind: el.kind,
        frame,
        dx,
        dy,
        dw,
        dh,
        posDelta,
        maxDelta,
        solverBox: { left: el.left, top: el.top, width: el.width, height: el.height },
        rendererBox: rBox,
      });
    }
  }

  return { checked, drifts };
}
