// Adapter between the compiler's stage space and the screen Studio renders.
// Stage space = the background layer's own pixels (1920×1080 plate). Every actor and prop of a created scene is a child
// of that layer, so its base x/y are stage coordinates, and the camera is the background layer's transform. The screen
// position is what screenTransform computes, the same matrix CreatedScene.tsx renders, so this adapter never guesses.
import { screenTransform } from '../../../studio/src/composition/screen-transform.mjs';

/** The camera at one frame: stage point (u, v) → screen (ox + u·s, oy + v·s). */
export function cameraAt(document, backgroundLayerId, frame) {
  const layers = document.layers, bg = layers[backgroundLayerId];
  if (!bg) throw new Error(`no background layer ${backgroundLayerId}`);
  const t = screenTransform(layers, backgroundLayerId, frame, bg.asset);
  if (Math.abs(t.rotation) > 0.01) throw new Error(`rotated camera at frame ${frame} is not supported by the stage adapter`);
  const s = t.scale;
  return { frame, s, ox: t.cx - (bg.asset.width / 2) * s, oy: t.cy - (bg.asset.height / 2) * s, plate: [bg.asset.width, bg.asset.height] };
}

export const toScreen = ([u, v], cam) => [cam.ox + u * cam.s, cam.oy + v * cam.s];
export const toStage = ([x, y], cam) => [(x - cam.ox) / cam.s, (y - cam.oy) / cam.s];
export const boxToScreen = (b, cam) => ({ x0: cam.ox + b.x0 * cam.s, y0: cam.oy + b.y0 * cam.s, x1: cam.ox + b.x1 * cam.s, y1: cam.oy + b.y1 * cam.s });
export const boxToStage = (b, cam) => ({ x0: (b.x0 - cam.ox) / cam.s, y0: (b.y0 - cam.oy) / cam.s, x1: (b.x1 - cam.ox) / cam.s, y1: (b.y1 - cam.oy) / cam.s });
export const polyToScreen = (poly, cam) => poly.map(p => toScreen(p, cam));

/** The background layer of the cut that contains `frame` (Stage IR names it per cut). */
export function backgroundAt(stageIR, frame) {
  const cut = stageIR.cuts.find(c => frame >= c.from && frame < c.to) ?? stageIR.cuts.at(-1);
  return cut.backgroundLayerId;
}
