// Declarative scene-plan constants and stage geometry defaults.
export const PLAN_VERSION = 1;
export const CAMERA_PRESETS = Object.freeze(['off', 'push-in', 'pull-out', 'pan-left', 'pan-right', 'drift', 'zoom-punch', 'whip-left', 'whip-right', 'push-snap', 'handheld']);
export const MOTION_PRESETS = Object.freeze(['none', 'dash-left', 'dash-right', 'step-in', 'recoil', 'run-left', 'run-right', 'slide-in-left', 'slide-in-right', 'leap-out-left', 'leap-out-right', 'drop-in', 'walk-in-left', 'walk-in-right', 'bob', 'breathe', 'float', 'talk', 'talk-excited', 'nod', 'shake', 'tremble', 'sigh', 'jump-shock', 'lean-in', 'slump']);
export const PROP_MOTION_PRESETS = Object.freeze(['none', 'throw-right', 'throw-left', 'arc', 'float', 'spin']);
export const BACKDROP_NAMES = Object.freeze(['speed-orange', 'speed-blue', 'speed-crimson', 'speed-gold', 'gradient-warm', 'gradient-dark', 'shock-bw']);
export const ACTION_MARK_NAMES = Object.freeze(['turn', 'shock', 'puff', 'spark', 'dash']);
export const MANGA_PANEL_SIDES = Object.freeze(['left', 'right', 'top', 'bottom', 'center']);
/** Screen boxes [x0, y0, x1, y1] of the manga inset by side — must match CreatedScene.tsx boxMap. */
export const MANGA_PANEL_BOXES = Object.freeze({ left: [54, 86, 834, 846], right: [1086, 86, 1866, 846], center: [440, 76, 1480, 856], top: [240, 48, 1680, 458], bottom: [240, 480, 1680, 890] });
export const MANGA_PANEL_ENTERS = Object.freeze(['slam-left', 'slam-right', 'slam-top', 'slam-bottom', 'pop']);
export const POP_TEXT_COLORS = Object.freeze(['gold', 'crimson', 'cyan', 'white']);
export const LOTTIE_FX_NAMES = Object.freeze(['burst', 'sparks']);
// Props at or above this z are set pieces between camera and cast (a counter): never dimmed or pushed behind by focus.
export const FRONT_PROP_Z = 500;

export const DEFAULT_STAGE = Object.freeze({
  groundY: 960,                                    // y of the feet line in 1920x1080 (leaves safe room for bottom subtitles)
  shots: { wide: 510, medium: 750, close: 900 },           // character height per shot size (safe under camera zoom)
  slots: { 'far-left': 320, left: 560, 'center-left': 760, center: 960, 'center-right': 1160, right: 1360, 'far-right': 1600 },
  depth: { near: 1, mid: .82, far: .62 },
  parallax: { bg: 0.94, far: 0.96, mid: 0.98, near: 1.0 },
});
