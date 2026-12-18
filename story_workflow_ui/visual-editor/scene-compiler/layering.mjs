// Layering: after the authoring operations built the document — tilts, hidden helper layers, actor motion keys,
// attachment parenting, prop enters/motions, and per background segment the camera keys, depth and actor parenting.
import { validateParallax, parallaxMatrix } from '../composition/parallax.mjs';
import { inverse, multiply, worldMatrix } from '../composition/scene-graph.mjs';
import { parentAttachments } from './attachment.mjs';
import { applyActorMotion, applyPropEnter, applyPropMotion } from './motions.mjs';
import { segmentCameraKeys } from './camera.mjs';

export function applyLayerPasses(ctx, document) {
  const { plan, actorTilts, hiddenEyeLayers, actorMotions, attachments, propEnters, propMotions, bgSegments, stageFor } = ctx;
  for (const t of actorTilts) {
    const layer = document.layers[t.layer];
    if (layer) {
      layer.base ??= {};
      layer.base.rotation = t.rotation;
    }
  }

  for (const id of hiddenEyeLayers) {
    const layer = document.layers[id];
    if (layer) { layer.base ??= {}; layer.base.opacity = 0; }
  }

  for (const m of actorMotions) {
    for (const id of [m.layer, ...(m.also ?? [])]) {
      const layer = document.layers[id];
      if (layer) applyActorMotion(layer, m.motion, m.from, m.to, m.flipX, m.x, m.locked);
    }
  }

  // Attached props (a held item, blood, a wound) inherit the holder's walk, tilt, nod and breathing.
  parentAttachments(document, attachments);

  for (const pe of propEnters) {
    const layer = document.layers[pe.layer];
    if (layer) applyPropEnter(layer, pe);
  }

  for (const pm of propMotions) {
    const layer = document.layers[pm.layer];
    if (layer) applyPropMotion(layer, pm.motion, pm.from, pm.to, pm.startX, pm.startY, pm.defaultGroundY);
  }

  for (const seg of bgSegments) {
    if (!seg.anyCamera) continue;
    const bgLayer = document.layers[seg.layerId];
    const camKeys = segmentCameraKeys(seg);
    // flatCamera: every layer follows the camera exactly (no parallax drift between background, props and actors).
    // Angle shots (reverse/ots/hero-low) are framed in screen space: under flatCamera they also get depth 1, and their
    // parentInverse cancels the camera state at the layer's first frame, so they keep their framing yet move with any
    // camera change inside the cut instead of sliding against the background.
    const flat = plan.flatCamera === true || plan.lockedStage === true;
    bgLayer.depth = flat ? 1 : stageFor(seg.name).parallax.bg;
    bgLayer.camera = { enabled: true, base: { x: 0, y: 0, scale: 1 }, keys: camKeys };
    validateParallax(bgLayer);
    for (const { layer, depthKey, parallax, customDepth } of seg.actors) {
      const actorLayer = document.layers[layer];
      if (actorLayer) {
        const from = actorLayer.asset.from;
        actorLayer.parentId = seg.layerId;
        if (flat && customDepth !== undefined) {
          actorLayer.depth = 1;
          actorLayer.parentInverse = inverse(multiply(parallaxMatrix(document.layers, layer, from), worldMatrix(document.layers, seg.layerId, from)));
        } else {
          actorLayer.parentInverse = inverse(worldMatrix(document.layers, seg.layerId, from));
          actorLayer.depth = customDepth ?? (flat ? 1 : parallax[depthKey] ?? 1);
        }
        validateParallax(actorLayer);
      }
    }
  }
}
