export const boxArea = b => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

export const intersectionArea = (a, b) => boxArea({
  x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0),
  x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1),
});

export function stageBox(x, bottom, width, height) {
  return { x0: x - width / 2, y0: bottom - height, x1: x + width / 2, y1: bottom };
}

// Same height-to-scale calculation as the bottom-centre placement in authoring-operations.
export const spriteWidth = (selection, height) => selection?.width * height / selection?.height;
