// Locked frame list (leader). 42 contract stills per source: first, middle, last of each of the 14 cuts, the same frames
// V3 is captured at. Extra event stills (FX onset, contact) are the same for every direction and for V3.
import { readJson, INPUTS, templateCuts } from './inputs.mjs';

export const cutFrames = c => [c.from, Math.floor((c.from + c.to) / 2), c.to - 1];
/** The 42 contract frames: [{ cutId, frame, kind }]. */
export function contractFrames(template = readJson(INPUTS.template)) {
  return templateCuts(template).flatMap(c => cutFrames(c).map((frame, i) => ({ cutId: c.id, frame, kind: ['start', 'mid', 'end'][i] })));
}
/**
 * Extra frames, fixed before any solution exists: 6 frames after the start of every cut where either V3 source draws an
 * action projectile (fire or water layer), plus the narration's collision cue + 10. Same list for both sources.
 */
export const EXTRA_FRAMES = Object.freeze([
  { cutId: 'b24.4', frame: 210, kind: 'fx-onset' }, { cutId: 'b25.1', frame: 282, kind: 'fx-onset' },
  { cutId: 'b25.2', frame: 358, kind: 'fx-onset' }, { cutId: 'b25.3', frame: 436, kind: 'fx-onset' },
  { cutId: 'b25.4', frame: 516, kind: 'fx-onset' }, { cutId: 'b26.1', frame: 611, kind: 'fx-onset' },
  { cutId: 'b26.2', frame: 698, kind: 'fx-onset' }, { cutId: 'b27.1', frame: 785, kind: 'fx-onset' },
  { cutId: 'b27.1', frame: 789, kind: 'contact-cue+10' }, { cutId: 'b27.2', frame: 876, kind: 'fx-onset' },
]);
export const allReviewFrames = template => [...contractFrames(template), ...EXTRA_FRAMES].sort((a, b) => a.frame - b.frame);
