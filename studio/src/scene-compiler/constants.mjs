// Declarative scene-plan constants and stage geometry defaults.
export { PLAN_VERSION } from '../composition/ir-versions.mjs';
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

/** Scene compiler draw order. Plans and catalog entries can still supply their own z. */
export const Z = Object.freeze({
  // Stage layers and offsets relative to their owners.
  BACKDROP: 80,
  PROP_DIMMED_MAX: 90,
  PROP_BEHIND_CAST: 92,
  ACTOR_DIMMED_BASE: 95,
  ACTOR_BASE: 100,
  ACTOR_DEPTH_OFFSET: Object.freeze({ far: 0, mid: 10, near: 20 }),
  PROP_MID: 106,
  ACTOR_OTS_PRIMARY: 120,
  PROP_FREE: 150,
  ACTOR_OTS_SHOULDER: 152,
  FRONT_PROP_MIN: 500, // Foreground set pieces keep their layer when focus changes.
  CONTACT_SHADOW_MIN: 2,
  CONTACT_SHADOW_OFFSET: -1,
  TRAIL_OFFSET: -2,
  PROP_TRAIL_MIN: 1,
  ACTOR_AURA_OFFSET: -5,

  // Compiler helper layers, polish and effects embedded in the stage.
  POLISH: 1,
  FX_HELPER_LAYER: 1,
  FX_BEAT_PUNCH: 1,
  FX_CATALOG_BEHIND: 80,
  FX_PORTAL_GLOW: 90,
  FX_SWARM_BEHIND: 92,
  FX_CATALOG_FRONT: 200,

  // Screen overlays.
  FX_DOF: 8000,
  FX_FOCUS_RACK: 8001,
  FX_SILHOUETTE: 8060,
  FX_HALFTONE: 8150,
  FX_MOOD: 8200,
  FX_LIGHTING: 8250,
  FX_FOREGROUND: 8300,
  FX_BEAT_PULSE: 8360,
  FX_SWARM_FRONT: 8380,
  FX_PARTICLES: 8400,
  FX_WEATHER_PARTICLES: 8420,
  FX_FILM_BURN: 8450,
  FX_SPEED_LINES: 8500,
  FX_MEDIA_FULLSCREEN: 8500,
  FX_LIGHTNING: 8600,
  FX_IMPACT: 8700,
  FX_SLASH_WAVE: 8740,
  FX_MEDIA_OVERLAY: 8750,
  FX_LOTTIE: 8750,
  FX_LETTERBOX: 8800,
  FX_SPLIT_PANEL: 8850,
  FX_MANGA_PANEL_BASE: 8920,
  FX_MEDIA_PIP: 8930,
  FX_REACTION_CORNER: 8935,
  FX_EYE_CUT: 8940,
  FX_CUT_TRANSITION: 8950,
  FX_SIGNATURE: 8960,
  FX_IMPACT_FRAME: 8960,
  FX_EMOTE: 9100,
  FX_SFX_TEXT: 9200,
  FX_TITLE_CARD: 9350,
  FX_ACTION_MARK: 9500,
  FX_POP_TEXT: 9600,
  FLASH: 25000,
  FX_HITSTOP: 28000,
});

export const FRONT_PROP_Z = Z.FRONT_PROP_MIN;

export const PLACEMENT_DEPTH = Object.freeze({ near: 0, mid: 0.5, far: 1 });

export const DEFAULT_STAGE = Object.freeze({
  groundY: 960,                                    // y of the feet line in 1920x1080 (leaves safe room for bottom subtitles)
  shots: { wide: 510, medium: 750, close: 900 },           // character height per shot size (safe under camera zoom)
  slots: { 'far-left': 320, left: 560, 'center-left': 760, center: 960, 'center-right': 1160, right: 1360, 'far-right': 1600 },
  depth: { near: 1, mid: .82, far: .62 },
  parallax: { bg: 0.94, far: 0.96, mid: 0.98, near: 1.0 },
});
