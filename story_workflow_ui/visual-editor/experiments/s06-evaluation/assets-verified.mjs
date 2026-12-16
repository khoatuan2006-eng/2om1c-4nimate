// Verified asset mapping for V2 (Agent A). Identity comes from the asset table names AND an eye check of every
// character image composited with its face part (round V3, scratch/team2-v3 sheets): 1, 11, 78, 87, 89, 90 Naruto;
// 49, 56, 88 Kisame; 79, 91 Itachi. All character images are drawn 3/4 toward image-right when flip = 0.
// 92 jet: narrow tip at the left end. 93 fireball: bright head toward bottom-left. Nothing here reads cut intent.
import { classify } from './geometry.mjs';

export const VERIFIED_WHO = Object.freeze({ 1: 'naruto', 11: 'naruto', 78: 'naruto', 87: 'naruto', 89: 'naruto', 90: 'naruto', 49: 'kisame', 56: 'kisame', 88: 'kisame', 79: 'itachi', 91: 'itachi' });
/** Native facing (x sign of where the face looks) of character images at flip 0; checked by eye. */
export const NATIVE_FACING = Object.freeze({ 1: 1, 11: 1, 78: 1, 87: 1, 89: 1, 90: 1, 49: 1, 56: 1, 88: 1, 79: 1, 91: 1 });
/** Pose facts used by actor checks: mouth open (can emit). Eye check of the face parts. */
export const MOUTH_OPEN = Object.freeze({ 11: true, 56: true, 87: true, 88: true, 1: false, 49: false, 78: false, 79: false, 89: false, 90: false, 91: false });

/** Shape class of an FX asset for visibility thresholds. */
export function fxClass(asset) {
  const c = classify(asset);
  if (c.role === 'steam') return 'burst';
  if (c.role !== 'projectile') return null;
  return c.shape === 'shield' ? 'shield' : c.shape === 'sea' ? 'sea' : c.shape === 'ball' ? 'ball' : 'stream';
}

/** Who a character asset shows, from the verified table; table name as a fallback marked unverified. */
export function whoOf(assetId, asset) {
  if (VERIFIED_WHO[assetId]) return { who: VERIFIED_WHO[assetId], verified: true };
  const c = classify(asset);
  return { who: c.who ?? 'other', verified: false };
}
