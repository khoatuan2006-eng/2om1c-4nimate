export function hash01(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export function interpolateClamp(x, input, output) {
  if (x <= input[0]) return output[0];
  if (x >= input[input.length - 1]) return output[input.length - 1];
  for (let i = 0; i < input.length - 1; i++) {
    const a = input[i], b = input[i + 1];
    if (x >= a && x <= b) {
      if (b === a) return output[i + 1];
      const t = (x - a) / (b - a);
      return output[i] + (output[i + 1] - output[i]) * t;
    }
  }
  return output[output.length - 1];
}

export function makePath(Path2DCtor, d) {
  return new Path2DCtor(d);
}

export function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawPolygonPts(ctx, pts) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function parseColor(str) {
  if (!str) return null;
  const s = String(str).trim();
  const hex = /^#([a-f0-9]{6}|[a-f0-9]{3})$/i.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgba) {
    return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: rgba[4] !== undefined ? Number(rgba[4]) : 1 };
  }
  return null;
}

export function withAlpha(color, alpha) {
  const c = parseColor(color);
  if (!c) return color;
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${clamp01(c.a * alpha).toFixed(3)})`;
}

export function drawActorCrop(ctx, crop, boxW, boxH, scaleK, cx, cy, flipX, helpers) {
  if (!crop?.parts?.length || !helpers.getCompositeSprite) return;
  const sprite = helpers.getCompositeSprite({ width: crop.width, height: crop.height, parts: crop.parts }, helpers);
  ctx.save();
  ctx.translate(boxW / 2, cy);
  ctx.scale((flipX ? -1 : 1) * scaleK, scaleK);
  ctx.translate(-cx, -crop._anchorY);
  ctx.drawImage(sprite, 0, 0, crop.width, crop.height);
  ctx.restore();
}
