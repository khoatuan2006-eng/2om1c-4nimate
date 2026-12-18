// One-shot generator for the clean micro-SFX and ambience beds used by audio-presets.mjs.
// The source .wav files live in motion_intro/public/sfx/ (git-ignored); this recipe table recreates them
// deterministically with ffmpeg so any machine can reproduce the exact same preset set:
//   node visual-editor/sfx-generator.mjs [--force]
import { mkdirSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const GENERATED_AUDIO_DIR = resolve(import.meta.dirname, '../../motion_intro/public');
const SR = 44100;
const aeval = (expr, d) => ['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=${SR}:d=${d}`];
const noise = (color, d, seed, amp = 0.5) => [
  '-f',
  'lavfi',
  '-i',
  `anoisesrc=d=${d}:c=${color}:r=${SR}:a=${amp}:seed=${seed}`,
];

/** filename (relative to motion_intro/public) -> {inputs, filter}. Every recipe ends peak-limited below 0 dBFS. */
export const GENERATED_RECIPES = Object.freeze({
  'sfx/whoosh.wav': {
    inputs: noise('pink', 0.8, 11),
    filter:
      'highpass=f=250,lowpass=f=7000,bandpass=f=1800:width_type=q:w=0.6,afade=t=in:d=0.28,afade=t=out:st=0.32:d=0.48,volume=4.6',
  },
  'sfx/splash.wav': {
    inputs: noise('white', 1.0, 23),
    filter: "highpass=f=500,lowpass=f=5200,volume='2.6*exp(-4.2*t)':eval=frame,afade=t=out:st=0.7:d=0.3",
  },
  'sfx/door.wav': {
    inputs: aeval(
      '0.9*sin(2*PI*92*t)*exp(-9*t)+0.35*sin(2*PI*215*t)*exp(-15*t)+0.12*sin(2*PI*640*t)*exp(-28*t)',
      0.9,
    ),
    filter: 'lowpass=f=1800,afade=t=out:st=0.6:d=0.3',
  },
  'sfx/fire-boom.wav': {
    inputs: noise('brown', 1.8, 31, 0.9),
    filter: "lowpass=f=520,volume='2.2*exp(-2.4*t)':eval=frame,afade=t=out:st=1.3:d=0.5",
  },
  'sfx/tension-hit.wav': {
    inputs: aeval(
      '0.85*sin(2*PI*48*t)*exp(-2.2*t)+0.3*sin(2*PI*96*t)*exp(-3.2*t)+0.1*sin(2*PI*1760*t)*exp(-9*t)',
      1.8,
    ),
    filter: 'lowpass=f=2400,afade=t=out:st=1.3:d=0.5',
  },
  'sfx/sparkle.wav': {
    inputs: aeval(
      '0.32*sin(2*PI*2093*t)*exp(-5*t)+0.26*sin(2*PI*2637*(t-0.07))*exp(-6*(t-0.07))*gt(t,0.07)+0.22*sin(2*PI*3136*(t-0.14))*exp(-6*(t-0.14))*gt(t,0.14)+0.16*sin(2*PI*4186*(t-0.22))*exp(-7*(t-0.22))*gt(t,0.22)',
      1.2,
    ),
    filter: 'highpass=f=900,afade=t=out:st=0.8:d=0.4,volume=1.7',
  },
  'sfx/stomach-growl.wav': {
    inputs: aeval(
      '(0.5*sin(2*PI*118*t+6*sin(2*PI*1.9*t)+2*sin(2*PI*5.3*t))+0.32*sin(2*PI*236*t+12*sin(2*PI*1.9*t)+4*sin(2*PI*5.3*t))+0.2*sin(2*PI*354*t+18*sin(2*PI*1.9*t)))*(0.55+0.45*sin(2*PI*9*t+4*sin(2*PI*1.3*t)))',
      1.5,
    ),
    filter: 'lowpass=f=900,highpass=f=80,afade=t=in:d=0.12,afade=t=out:st=0.9:d=0.6',
  },
  'sfx/insect-swarm.wav': {
    inputs: aeval(
      '(0.30*sin(2*PI*172*t+5*sin(2*PI*2.3*t))+0.26*sin(2*PI*187*t+6*sin(2*PI*1.7*t+1))+0.20*sin(2*PI*231*t+7*sin(2*PI*2.9*t+2))+0.14*sin(2*PI*346*t+10*sin(2*PI*2.3*t))+0.10*sin(2*PI*521*t+13*sin(2*PI*1.7*t+1)))*(0.7+0.3*sin(2*PI*27*t+3*sin(2*PI*0.9*t)))',
      3.2,
    ),
    filter: 'highpass=f=110,lowpass=f=1100,afade=t=in:d=0.5,afade=t=out:st=2.1:d=1.1',
  },
  'sfx/paper-slap.wav': {
    inputs: noise('white', 0.5, 71, 0.9),
    filter:
      "highpass=f=180,lowpass=f=4200,bass=g=7:f=170,volume='3.2*exp(-26*t)+0.35*exp(-9*t)':eval=frame,afade=t=out:st=0.35:d=0.15",
  },
  'sfx/body-thud.wav': {
    inputs: aeval(
      '0.9*sin(2*PI*(62*t+5*(1-exp(-18*t))))*exp(-8*t)+0.35*sin(2*PI*148*t)*exp(-14*t)+0.28*(2*random(0)-1)*exp(-24*t)',
      0.8,
    ),
    filter: 'lowpass=f=1500,afade=t=out:st=0.55:d=0.25',
  },
  'sfx/bowl-clink.wav': {
    inputs: aeval(
      '0.4*sin(2*PI*1830*t)*exp(-13*t)+0.26*sin(2*PI*3170*t)*exp(-18*t)+0.16*sin(2*PI*4920*t)*exp(-26*t)+gt(t,0.16)*(0.22*sin(2*PI*2010*(t-0.16))*exp(-17*(t-0.16))+0.12*sin(2*PI*3480*(t-0.16))*exp(-24*(t-0.16)))',
      0.8,
    ),
    filter: 'highpass=f=500,afade=t=out:st=0.5:d=0.3',
  },
  'sfx/footsteps.wav': {
    inputs: aeval(
      '(0.75*sin(2*PI*88*mod(t,0.46))*exp(-24*mod(t,0.46))+0.5*(2*random(0)-1)*exp(-38*mod(t,0.46)))*(0.82+0.18*sin(2*PI*t/0.92))',
      1.84,
    ),
    filter: 'lowpass=f=2300,highpass=f=70,afade=t=out:st=1.7:d=0.14',
  },
  'sfx/ambience-fire.wav': {
    inputs: noise('brown', 14, 41, 0.8),
    filter:
      'lowpass=f=950,highpass=f=60,tremolo=f=7.3:d=0.28,volume=2.4,afade=t=in:d=0.6,afade=t=out:st=13.2:d=0.8',
  },
  'sfx/ambience-forest.wav': {
    inputs: noise('pink', 14, 53, 0.5),
    filter:
      'lowpass=f=1700,highpass=f=120,tremolo=f=0.22:d=0.45,volume=3.4,afade=t=in:d=0.8,afade=t=out:st=13.2:d=0.8',
  },
  'sfx/ambience-cave.wav': {
    inputs: noise('brown', 14, 67, 0.9),
    filter:
      'lowpass=f=420,highpass=f=35,tremolo=f=0.13:d=0.5,volume=2.2,afade=t=in:d=0.8,afade=t=out:st=13.2:d=0.8',
  },
});

export const isGeneratedAudio = (filename) => Object.hasOwn(GENERATED_RECIPES, filename);

/** Create `filename` under motion_intro/public when it is missing (or when force is set). Returns the absolute path. */
export function ensureGeneratedAudio(filename, { directory = GENERATED_AUDIO_DIR, force = false } = {}) {
  const recipe = GENERATED_RECIPES[filename];
  if (!recipe) throw Error(`Không có công thức tạo âm thanh cho ${filename}`);
  const out = resolve(directory, filename);
  if (!force && existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  const tmp = out.replace(/\.wav$/, `.${randomUUID()}.tmp.wav`);
  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        ...recipe.inputs,
        '-af',
        `${recipe.filter},alimiter=limit=0.89:level=0`,
        '-ac',
        '1',
        '-ar',
        String(SR),
        '-c:a',
        'pcm_s16le',
        '-fflags',
        '+bitexact',
        '-flags:a',
        '+bitexact',
        tmp,
      ],
      { windowsHide: true, timeout: 60000 },
    );
    renameSync(tmp, out);
  } finally {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {}
  }
  return out;
}

export async function runCommand() {
  const force = process.argv.includes('--force');
  for (const name of Object.keys(GENERATED_RECIPES)) console.log(ensureGeneratedAudio(name, { force }));
}

if (import.meta.main) await runCommand();
