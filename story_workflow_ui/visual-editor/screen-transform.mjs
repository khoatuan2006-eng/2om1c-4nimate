// Screen-space placement of a document layer, shared by the Tier-1 preview and the layout probe.
import {valueAt} from './model.mjs';
import {worldMatrix,multiply} from './scene-graph.mjs';
import {parallaxMatrix} from './parallax.mjs';

/**
 * Screen-space centre/scale/rotation of a layer: parallaxMatrix(camera) × worldMatrix(hierarchy + own keys), exactly
 * what CreatedScene.tsx renders. Falls back to the layer's own values if the hierarchy cannot be resolved.
 */
export function screenTransform(layers,id,frame,asset=layers[id].asset,v=valueAt(layers[id],frame)){
  try{
    const m=multiply(parallaxMatrix(layers,id,frame),worldMatrix(layers,id,frame));
    const det=m[0]*m[3]-m[1]*m[2],scale=Math.sqrt(Math.abs(det)),flipX=det<0;
    const a0=flipX?-m[0]:m[0],a1=flipX?-m[1]:m[1];
    const rotation=Math.atan2(a1,a0)*180/Math.PI;
    const cx=m[0]*asset.width/2+m[2]*asset.height/2+m[4],cy=m[1]*asset.width/2+m[3]*asset.height/2+m[5];
    return {cx,cy,scale,flipX,rotation};
  }catch{
    return {cx:asset.left+asset.width/2+v.x,cy:asset.top+asset.height/2+v.y,scale:v.scale,flipX:!!v.flipX,rotation:v.rotation??0};
  }
}

