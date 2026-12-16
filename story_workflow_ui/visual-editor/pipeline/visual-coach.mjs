// Visual coach: the part of run C that a person did by hand (Khoa's third-round coaching), as code.
//
// Run C (S06, DeepSeek V4 Pro) showed the director a numbered asset sheet, let it write layers directly
// ([asset, cx, cy, h, rot, z, flip, opacity, end?] per cut), rendered a board and gave the board back. Its third and best
// take came after a person wrote two kinds of feedback:
//   - craft rules that hold for any scene (close-ups 1400–1900 px, lean with rotation keys, no empty landscape …)
//     → COACH_RULES, sent with every take;
//   - measurements on this take (the flame tip is not at the mouth, the fireball flies tail first, no water jet …)
//     → coachTake(): findings with the numbers to change, computed from the layer JSON and the asset table.
// It only advises: it never edits the take and never blocks a render. The director decides.
//
// Asset table entries (see evals/fixtures/visual-coach/s06-c.json):
//   character  {width, height, character, pose, anchors: {mouth: [dx, dy]}}   offsets from the image centre, × drawn height
//   emitter    {width, height, source: [dx, dy], points: 'right'|'left'}       where the narrow end (the source) is
//   projectile {width, height, heading: [x, y]}                                 the direction the head points, unflipped
//   background, prop, water …                                                    no geometry needed

const W = 1920, H = 1080, SUBTITLE_TOP = 950;
export const CLOSE_UP_MIN_H = 1100;

/** Craft rules a person had to type in run C; sent with every take so nobody has to. */
export const COACH_RULES = [
  'Use cinematic close-ups for actions and reactions: a character drawn 1400–1900 px tall, centre y moved down so the head stays framed (mouth at y≈380 means cy = 380 + 0.26*h). Keep wide shots (500–700 px) for establishing only.',
  'A lean or lunge is a rotation keyframe on the same pose (end: {"r": -12} then forward), not a different picture.',
  'Two people breathing fire at once: put their mouths at DIFFERENT heights and give each jet its own mouth, with room in front for the flame.',
  'A stream image starts at the mouth that produces it: place it from the numbers the coach gives, not by eye.',
  'A projectile points where it flies: rotate or flip it so its bright head leads and its tail trails.',
  'Every cut shows someone or something acting. No empty landscape: a cut about mist still shows the people disappearing in it.',
  'Keep the effect of an action alive through its consequence: the fireball stays visible until the water hits it, the shockwave plays at the collision.',
  'Use the camera through scale: a bigger background and bigger characters is a push-in.',
];

const rad = d => d * Math.PI / 180;
const rotate = ([x, y], deg) => { const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)); return [x * c - y * s, x * s + y * c]; };
const round = v => Math.round(v);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angleBetween = (a, b) => {
  const d = (Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0])) * 180 / Math.PI;
  return Math.abs(((d + 540) % 360) - 180);
};

/** One layer tuple with its asset entry resolved. */
export function layerGeom(layer, assets) {
  const [aid, cx, cy, h, rot = 0, z = 0, flip = 0, opacity = 1, end = null] = layer;
  const meta = assets[String(aid)] ?? null;
  const w = meta ? meta.width * h / meta.height : h;
  return { aid, cx, cy, h, w, rot, z, flip: Boolean(flip), opacity, end: end && typeof end === 'object' ? end : null, meta };
}

/** A point given as an offset from the image centre (× drawn height), after flip and rotation. */
function offsetPoint(g, [dx, dy]) {
  const [ox, oy] = rotate([(g.flip ? -1 : 1) * dx * g.h, dy * g.h], g.rot);
  return [g.cx + ox, g.cy + oy];
}

export const mouthOf = g => offsetPoint(g, g.meta?.anchors?.mouth ?? [0, -0.26]);
export const emitterTip = g => offsetPoint(g, g.meta.source);

/** The centre that puts an emitter's source exactly on `target`, keeping its height, flip and rotation. */
function emitterCentreFor(g, target) {
  const [ox, oy] = rotate([(g.flip ? -1 : 1) * g.meta.source[0] * g.h, g.meta.source[1] * g.h], g.rot);
  return [round(target[0] - ox), round(target[1] - oy)];
}

function headingOf(g) {
  const [x, y] = g.meta.heading;
  return rotate([(g.flip ? -1 : 1) * x, y], g.rot);
}

const characterNames = assets => [...new Set(Object.values(assets).filter(a => a?.kind === 'character').map(a => a.character))];
// how a character is named in an intent: its own name, and its first word (\"Naruto (phân thân)\" → Naruto, clone)
const nameTokens = name => {
  const first = String(name).split(/[\s(]/)[0];
  return [...new Set([name, first, ...(/phân thân/i.test(name) ? ['clone', 'phân thân'] : [])])].filter(Boolean);
};

// a water JET: water named next to the jet ("thủy lao" and a fire "phun" in one beat is not a water jet)
const WATER_JET_WORDS = /(dòng|luồng)\s+nước|nước[^.;:!]{0,60}phun|phun[^.;:!]{0,60}nước|water (jet|torrent)/i;
// mist that stays on screen ("hơi nước … bốc hơi sạch" is steam vanishing, not a cloud)
const MIST_WORDS = /sương|hơi nước[^.;:!]{0,40}(bùng|bao phủ|phủ|dày)|mist|fog/i;
const COLLISION_WORDS = /tương ngộ|va chạm|nghênh đón|đụng|collid|clash/i;
const isDirectionalWater = fx => fx?.kind === 'slashWave' && fx.color === 'cyan' && fx.style === 'diagonal-slash';
const isMistFx = fx => (fx?.kind === 'particles' && fx.preset === 'smoke') || (fx?.kind === 'foreground' && /mist/.test(fx.preset ?? ''));

/**
 * Measure one take. Returns { findings, rules } where each finding is
 *   { cutId|null, problem, say, ...measured, fix? }   fix holds the numbers to put in the next take.
 * `beats` maps a beat id (the part of a cut id before the dot) to its narration, for story-element checks.
 */
export function coachTake({ take, assets, beats = {} }) {
  const findings = [];
  const cuts = take?.cuts ?? [];
  const names = characterNames(assets);
  let withPeople = 0, closeUps = 0;

  for (const cut of cuts) {
    const geoms = (cut.layers ?? []).map((l, index) => ({ ...layerGeom(l, assets), index }));
    const people = geoms.filter(g => g.meta?.kind === 'character' && g.opacity > 0.2);
    const things = geoms.filter(g => g.meta && g.meta.kind !== 'background');

    if (!things.length) {
      findings.push({ cutId: cut.id, problem: 'empty_frame', say: `${cut.id} shows only the background. Show who or what the narration is about in this cut (people half hidden in the mist still count).` });
    }
    if (people.length) {
      withPeople++;
      if (Math.max(...people.map(p => p.h)) >= CLOSE_UP_MIN_H) closeUps++;
    }

    // a face out of the frame or under the subtitles
    for (const p of people) {
      const [mx, my] = mouthOf(p);
      if (my < 40 || my > SUBTITLE_TOP - 40 || mx < 0 || mx > W) {
        const cy = round(Math.min(SUBTITLE_TOP - 300, Math.max(260, my)) - (my - p.cy));
        findings.push({ cutId: cut.id, problem: 'face_out_of_frame', layer: p.index, asset: p.aid, mouth: [round(mx), round(my)],
          say: `${cut.id}: the face of layer ${p.index} (asset ${p.aid}) is outside the picture or under the subtitles.`, fix: { layer: p.index, cy } });
      }
    }

    // a stream must start at the mouth that produces it
    const emitters = geoms.filter(g => g.meta?.kind === 'emitter' && g.meta.source);
    const matched = [];
    for (const e of emitters) {
      if (!people.length) continue;
      const tip = emitterTip(e);
      const ranked = people.map(p => ({ p, mouth: mouthOf(p), d: dist(tip, mouthOf(p)) })).sort((a, b) => a.d - b.d);
      // two jets: give each its own mouth (the nearest one not taken yet)
      const pick = ranked.find(r => !matched.some(m => m.p === r.p)) ?? ranked[0];
      matched.push({ e, p: pick.p, mouth: pick.mouth });
      if (pick.d > 0.08 * pick.p.h) {
        const [x, y] = emitterCentreFor(e, pick.mouth);
        findings.push({ cutId: cut.id, problem: 'effect_origin_mismatch', layer: e.index, asset: e.aid, actorLayer: pick.p.index, actorAsset: pick.p.aid,
          expectedAnchor: 'mouth', observedOffset: { x: round(tip[0] - pick.mouth[0]), y: round(tip[1] - pick.mouth[1]) },
          say: `${cut.id}: the source of stream layer ${e.index} (asset ${e.aid}) is ${round(pick.d)} px from the mouth of layer ${pick.p.index} (asset ${pick.p.aid}).`,
          fix: { layer: e.index, cx: x, cy: y } });
      }
    }
    for (let i = 0; i < matched.length; i++) for (let j = i + 1; j < matched.length; j++) {
      const a = matched[i], b = matched[j];
      if (a.p !== b.p && Math.abs(a.mouth[1] - b.mouth[1]) < 0.1 * Math.min(a.p.h, b.p.h)) {
        findings.push({ cutId: cut.id, problem: 'jets_same_level', layers: [a.e.index, b.e.index], mouthsY: [round(a.mouth[1]), round(b.mouth[1])],
          say: `${cut.id}: both jets leave at the same height (y ${round(a.mouth[1])}) and will overlap. Put the two mouths at different heights (raise one character or move it nearer the camera), then start each jet at its own mouth.` });
      }
    }

    // a projectile points where it flies
    for (const g of geoms.filter(x => x.meta?.kind === 'projectile' && x.meta.heading && x.end)) {
      const motion = [(g.end.x ?? g.cx) - g.cx, (g.end.y ?? g.cy) - g.cy];
      if (Math.hypot(...motion) < 40) continue;
      const heading = headingOf(g), off = angleBetween(heading, motion);
      if (off <= 45) continue;
      const base = g.meta.heading, flipped = [(g.flip ? -1 : 1) * base[0], base[1]];
      const r = round((Math.atan2(motion[1], motion[0]) - Math.atan2(flipped[1], flipped[0])) * 180 / Math.PI);
      const rNorm = ((r + 540) % 360) - 180;
      findings.push({ cutId: cut.id, problem: off > 120 ? 'projectile_backwards' : 'projectile_off_axis', layer: g.index, asset: g.aid, offDegrees: round(off),
        say: `${cut.id}: projectile layer ${g.index} (asset ${g.aid}) flies ${off > 120 ? 'tail first' : `${round(off)}° off its heading`}.`,
        fix: { layer: g.index, rot: rNorm, endR: rNorm } });
    }

    // the person the intent names is not the person on screen
    const shown = new Set(people.map(p => p.meta.character));
    const mentioned = names.filter(n => nameTokens(n).some(t => new RegExp(`(^|[^\\p{L}])${t}([^\\p{L}]|$)`, 'iu').test(cut.intent ?? '')));
    const missing = mentioned.filter(n => !shown.has(n));
    if (missing.length && people.length) {
      const options = Object.entries(assets).filter(([, a]) => a.kind === 'character' && missing.includes(a.character)).map(([id, a]) => `${id} (${a.character}, ${a.pose})`);
      findings.push({ cutId: cut.id, problem: 'wrong_character', expected: missing, shown: [...shown],
        say: `${cut.id}: the intent is about ${missing.join(', ')} but the frame shows ${[...shown].join(', ')}. ${missing.join(', ')} is drawn by: ${options.join('; ')}.` });
    }
  }

  if (withPeople && closeUps / withPeople < 0.3) {
    findings.push({ cutId: null, problem: 'no_close_up', closeUps, cuts: withPeople,
      say: `Only ${closeUps} of ${withPeople} cuts with people are closer than a wide shot. Put the actions and reactions in close-ups (character 1400–1900 px, cy = mouthY + 0.26*h).` });
  }

  // what the narration says happens must be seen in its beat
  const byBeat = new Map();
  for (const cut of cuts) { const b = String(cut.id).split('.')[0]; byBeat.set(b, [...(byBeat.get(b) ?? []), cut]); }
  for (const [beat, list] of byBeat) {
    const text = beats[beat] ?? '';
    const fx = list.flatMap(c => c.fx ?? []);
    const waterAsset = list.some(c => (c.layers ?? []).some(l => assets[String(l[0])]?.kind === 'water'));
    if (WATER_JET_WORDS.test(text) && !fx.some(isDirectionalWater) && !waterAsset) {
      findings.push({ cutId: list[0].id, problem: 'story_element_missing', element: 'water_jet', beat,
        say: `${beat}: the narration has a water jet but no cut shows one travelling. Draw it from the mouth toward its target: several cyan auras along the path plus a cyan diagonal-slash (angle 180 travels right→left; its right end is at fx.x+1100).` });
    }
    if (COLLISION_WORDS.test(text)) {
      for (const c of list) for (const [index, l] of (c.layers ?? []).entries()) {
        const g = layerGeom(l, assets);
        if (g.meta?.kind === 'projectile' && g.end && (g.end.o ?? g.opacity) < 0.5) {
          findings.push({ cutId: c.id, problem: 'effect_fades_before_hit', layer: index, asset: g.aid, beat,
            say: `${c.id}: projectile layer ${index} fades out (opacity ${g.end.o}) in a beat whose narration is a collision. Keep it fully visible until it meets what hits it, then show the impact (slashWave shockwave, flash).`, fix: { layer: index, endO: 1 } });
        }
      }
    }
    if (MIST_WORDS.test(text) && !fx.some(isMistFx)) {
      findings.push({ cutId: list[0].id, problem: 'story_element_missing', element: 'mist', beat, say: `${beat}: the narration has steam or mist but no cut shows it (particles smoke, foreground mist-low).` });
    }
  }
  return { findings, rules: COACH_RULES };
}

/** The coach's message for the next take: rules once, then each finding with its numbers. */
export function formatCoaching({ findings, rules = COACH_RULES }) {
  const lines = ['CRAFT RULES:', ...rules.map(r => `- ${r}`), '', findings.length ? 'MEASURED ON YOUR LAST TAKE (apply the fix numbers; they are computed from the asset geometry):' : 'MEASURED ON YOUR LAST TAKE: nothing to fix by measurement.'];
  for (const f of findings) lines.push(`- [${f.problem}] ${f.say}${f.fix ? ` fix: ${JSON.stringify(f.fix)}` : ''}`);
  return lines.join('\n');
}
