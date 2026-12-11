// 2D bubble solver (Bước 2, rule C6 "không đè chữ lên mặt"): a final pass over the heuristic bubble position.
// It never moves a character; it only moves the bubble (left/top, keeping its width) to the candidate with the
// least overlap against every visible face and every bubble already on screen at the same time, inside the frame.
// Pure geometry on 1920×1080 stage coordinates, deterministic.

export const FRAME = Object.freeze({ minLeft: 64, maxRight: 1856, minTop: 26, maxBottom: 1040 });

/** Approximate face box of an actor layer (feet at y, sprite height h, x = centre). */
export function faceBox(actor) {
  const h = actor.h ?? 750, portrait = actor.framing === 'portrait';
  const fw = h * (portrait ? 0.34 : 0.2), fh = h * (portrait ? 0.36 : 0.22);
  const top = actor.y - h + h * (portrait ? 0.08 : 0.02);
  return { x0: actor.x - fw / 2, y0: top, x1: actor.x + fw / 2, y1: top + fh };
}

/** Estimated bubble box from width and text length (same metrics the renderer uses for line wrapping). */
export function bubbleBox({ left, top, width, text }) {
  const perLine = Math.max(8, Math.floor((width - 60) / 17));
  const lines = Math.max(1, Math.ceil(String(text ?? '').length / perLine));
  return { x0: left, y0: top, x1: left + width, y1: top + 56 + lines * 40 };
}

const area = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * @param bubble {left, top, width, text}
 * @param faces  face boxes visible during the bubble
 * @param others bubble boxes on screen at the same time
 * @returns {left, top, moved, overlapBefore, overlapAfter}
 */
export function solveBubble(bubble, faces = [], others = []) {
  const cost = b => { const box = bubbleBox(b); return faces.reduce((s, f) => s + area(box, f) * 3, 0) + others.reduce((s, o) => s + area(box, o), 0); };
  const before = cost(bubble);
  if (before === 0) return { left: bubble.left, top: bubble.top, moved: false, overlapBefore: 0, overlapAfter: 0 };
  const h = bubbleBox(bubble).y1 - bubble.top, w = bubble.width;
  const clampL = l => Math.round(Math.max(FRAME.minLeft, Math.min(FRAME.maxRight - w, l)));
  const clampT = t => Math.round(Math.max(FRAME.minTop, Math.min(FRAME.maxBottom - h, t)));
  const cands = [];
  // stay close to the original first (tail stays short), then beside / above each face, then frame corners
  for (const dy of [0, -60, -120, -200]) for (const dx of [0, -120, 120, -240, 240, -400, 400]) cands.push({ left: clampL(bubble.left + dx), top: clampT(bubble.top + dy) });
  for (const f of faces) {
    cands.push({ left: clampL(f.x1 + 30), top: clampT(f.y0 - 20) }, { left: clampL(f.x0 - 30 - w), top: clampT(f.y0 - 20) }, { left: clampL((f.x0 + f.x1) / 2 - w / 2), top: clampT(f.y0 - h - 24) });
  }
  cands.push({ left: FRAME.minLeft, top: FRAME.minTop }, { left: FRAME.maxRight - w, top: FRAME.minTop });
  let best = { left: bubble.left, top: bubble.top, c: before, d: 0 };
  for (const c of cands) {
    const cc = cost({ ...bubble, ...c }), d = Math.abs(c.left - bubble.left) + Math.abs(c.top - bubble.top);
    if (cc < best.c - 1 || (Math.abs(cc - best.c) <= 1 && d < best.d)) best = { ...c, c: cc, d };
  }
  return { left: best.left, top: best.top, moved: best.left !== bubble.left || best.top !== bubble.top, overlapBefore: Math.round(before), overlapAfter: Math.round(best.c) };
}
