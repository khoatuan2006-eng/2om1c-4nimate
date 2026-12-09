// Heuristic silhouette-based anchor estimation for transparent character pose PNGs.
import sharp from 'sharp';

const ALPHA_THRESHOLD = 24;

/** Normalize pixel (x, y) into pose-anchors.json convention: [dx from centre / H, dy from bottom / H]. */
export const toNormalizedAnchor = (x, y, W, H) => [
  +((x - W / 2) / H).toFixed(4),
  +((H - y) / H).toFixed(4),
];

function meanXInBand(data, W, minX, maxX, yStart, yEnd) {
  let sumX = 0, count = 0;
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (data[(y * W + x) * 4 + 3] >= ALPHA_THRESHOLD) {
        sumX += x;
        count++;
      }
    }
  }
  return count ? Math.round(sumX / count) : Math.round((minX + maxX) / 2);
}

/** Suggest head, eye, eye2, chest, hand, and hand2 anchor coordinates from a pose PNG silhouette. */
export async function suggestAnchorsFromPng(pngInput) {
  const { data, info } = await sharp(pngInput).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  let minX = W, maxX = -1, minY = H, maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] >= ALPHA_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    throw new Error('Ảnh pose hoàn toàn trong suốt, không thể ước lượng điểm neo');
  }

  const boxW = Math.max(1, maxX - minX + 1);
  const boxH = Math.max(1, maxY - minY + 1);
  const clampX = x => Math.max(0, Math.min(W - 1, Math.round(x)));
  const clampY = y => Math.max(0, Math.min(H - 1, Math.round(y)));

  const headX = meanXInBand(data, W, minX, maxX, minY, clampY(minY + 0.18 * boxH));
  const headY = clampY(minY + 0.12 * boxH);
  const eyeY = clampY(minY + 0.22 * boxH);
  const eyeOffset = Math.max(2, Math.round(0.05 * boxW));
  const eyeX = clampX(headX + eyeOffset);
  const eye2X = clampX(headX - eyeOffset);

  const chestX = meanXInBand(data, W, minX, maxX, clampY(minY + 0.35 * boxH), clampY(minY + 0.55 * boxH));
  const chestY = clampY(minY + 0.45 * boxH);

  // Arm band for outstretched left/right hands (0.20..0.68 of bounding box height)
  const armTop = clampY(minY + 0.20 * boxH);
  const armBot = clampY(minY + 0.68 * boxH);
  let armMinX = W, armMaxX = -1;
  for (let y = armTop; y <= armBot; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (data[(y * W + x) * 4 + 3] >= ALPHA_THRESHOLD) {
        if (x < armMinX) armMinX = x;
        if (x > armMaxX) armMaxX = x;
      }
    }
  }
  if (armMaxX < armMinX) {
    armMinX = minX;
    armMaxX = maxX;
  }

  const avgYNearX = targetX => {
    let sumY = 0, count = 0;
    const x0 = Math.max(minX, targetX - 6), x1 = Math.min(maxX, targetX + 6);
    for (let y = armTop; y <= armBot; y++) {
      for (let x = x0; x <= x1; x++) {
        if (data[(y * W + x) * 4 + 3] >= ALPHA_THRESHOLD) {
          sumY += y;
          count++;
        }
      }
    }
    return count ? Math.round(sumY / count) : chestY;
  };

  const handX = clampX(armMaxX), handY = clampY(avgYNearX(armMaxX));
  const hand2X = clampX(armMinX), hand2Y = clampY(avgYNearX(armMinX));

  const pt = (x, y) => ({ x, y, normalized: toNormalizedAnchor(x, y, W, H) });
  return {
    width: W,
    height: H,
    bbox: { minX, minY, maxX, maxY },
    points: {
      head: pt(headX, headY),
      eye: pt(eyeX, eyeY),
      eye2: pt(eye2X, eyeY),
      chest: pt(chestX, chestY),
      hand: pt(handX, handY),
      hand2: pt(hand2X, hand2Y),
    },
  };
}

const POINT_COLORS = {
  head: '#22c55e',
  eye: '#06b6d4',
  eye2: '#0ea5e9',
  chest: '#eab308',
  hand: '#f97316',
  hand2: '#ec4899',
};

/** Render colored crosshairs and coordinate labels for suggested anchor points. */
export function renderAnchorOverlaySvg(W, H, points) {
  const parts = [];
  for (const [name, p] of Object.entries(points ?? {})) {
    const color = POINT_COLORS[name] ?? '#f97316';
    const tx = Math.min(W - 95, Math.max(4, p.x + 8));
    const ty = Math.max(16, p.y - 6);
    parts.push(
      `<circle cx="${p.x}" cy="${p.y}" r="6" fill="none" stroke="${color}" stroke-width="2"/>`,
      `<line x1="${p.x - 10}" y1="${p.y}" x2="${p.x + 10}" y2="${p.y}" stroke="${color}" stroke-width="1.5"/>`,
      `<line x1="${p.x}" y1="${p.y - 10}" x2="${p.x}" y2="${p.y + 10}" stroke="${color}" stroke-width="1.5"/>`,
      `<rect x="${tx - 2}" y="${ty - 12}" width="92" height="15" rx="3" fill="rgba(0,0,0,0.72)"/>`,
      `<text x="${tx}" y="${ty}" font-size="11" font-family="monospace" fill="${color}">${name}:${p.x},${p.y}</text>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`;
}
