// Guard "ngân sách FX" (P1.6 / [E1]): cảnh báo khi nhiều hiệu ứng phủ khung hoặc chữ chồng lên nhau ở cùng thời điểm.
// Chỉ cảnh báo, KHÔNG sửa đổi đầu ra compile hay tắt hiệu ứng.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CUT_FX } from '../../../studio/src/scene-compiler/fx.mjs';
import { cutLabelOf, flattenCuts } from '../../../studio/src/scene-compiler/context.mjs';
import { CUT_TRANSITION_DEFAULTS, SIGNATURE_FX_PRESETS } from '../../../studio/src/composition/fx-presets.mjs';
import { foregroundPresetFor, fxMetaFor } from '../../../assets/src/semantic-catalog.mjs';
import { ruleSeverity } from '../ontology/index.mjs';

// `accent`: khung nhấn chớp nhoáng (impactFrame, flash) chiếm trọn khung trong 2–3 frame. Chúng thay khung chứ không
// chồng thêm một lớp phủ kéo dài, nên có ngân sách riêng và không tính vào ngân sách `frame`.
export const FX_GROUPS = Object.freeze(['frame', 'accent', 'text', 'local', 'camera']);

/**
 * Bảng phân loại tường minh cho toàn bộ CUT_FX (32 hàm trong scene-compiler/fx.mjs).
 * Giá trị là tên nhóm ('frame' | 'accent' | 'text' | 'local' | 'camera') hoặc hàm (spec) => group.
 */
export const FX_CATEGORIES = Object.freeze({
  signatureFx: spec => {
    const type = typeof spec === 'string' ? spec : spec?.type;
    return SIGNATURE_FX_PRESETS[type]?.kind === 'eye' ? 'local' : 'frame';
  },
  mediaClips: clip => ((clip?.mode ?? 'fullscreen') === 'pip' ? 'local' : 'frame'),
  depthOfField: 'camera',
  focusRack: 'camera',
  foreground: 'frame',
  eyeCut: 'local',
  reactionCorner: 'local',
  portalGlow: 'local',
  swarm: 'local',
  halftone: 'frame',
  mood: 'frame',
  backdrop: 'frame',
  mangaPanels: 'local',
  hitstop: 'frame',
  popText: 'text',
  lottieFx: 'local',
  lighting: 'frame',
  particles: 'frame',
  filmBurn: 'frame',
  speedLines: 'frame',
  lightning: 'local',
  impact: 'local',
  letterbox: 'frame',
  splitPanel: 'frame',
  sfxText: 'text',
  cutTransition: 'frame',
  impactFrame: 'accent',
  flash: 'accent',
  slashWave: 'frame',
  beatPulse: 'frame',
  beatPunch: 'camera',
  titleCard: 'text',
});

/** Phân loại một hàm trong CUT_FX, có xét tham số khi hiệu ứng phụ thuộc spec/mode. */
export function classifyCutFx(name, spec) {
  const entry = FX_CATEGORIES[name];
  if (!entry) return null;
  return typeof entry === 'function' ? entry(spec) : entry;
}

/** Ngưỡng mặc định, hiệu chỉnh trên 51 cảnh thật (959 cut; fixture snapshot là bản chụp của chính các plan _composed).
 *  frame: 24 cut ở mức 3, 1 cut vượt; accent: 25 cut có 1 khung nhấn, 1 cut có 2 cùng lúc; text: không cut nào vượt 1. */
export const DEFAULT_FX_BUDGET = Object.freeze({ frame: 3, accent: 1, text: 1 });

/**
 * Tính khoảng frame cục bộ [from, to) trong cut (từ 0..cutFrames) cho từng hiệu ứng thực sự hiện.
 * Dùng đúng công thức at/start/frames/atRatio của scene-compiler/fx.mjs mà không import nội bộ compiler.
 */
export function cutFxIntervals(cut, cutFrames, { cutFrom = 0, registry, locationName, defaultForeground } = {}) {
  const dur = Math.max(0, Math.round(Number(cutFrames) || 0));
  if (!cut || dur <= 0) return [];
  const items = [];
  const push = (name, group, f, t) => {
    if (!group) return;
    const a = Math.max(0, Math.round(f));
    const b = Math.min(dur, Math.round(t));
    if (b > a) items.push({ name, group, from: a, to: b });
  };

  if (cut.signatureFx) {
    const sf = typeof cut.signatureFx === 'string' ? { type: cut.signatureFx } : cut.signatureFx;
    if (SIGNATURE_FX_PRESETS[sf?.type]) {
      const sfFrom = Math.min(sf.at ?? 0, Math.max(0, dur - 4));
      const sfTo = sf.frames ? Math.min(dur, sfFrom + sf.frames) : dur;
      if (sfTo - sfFrom >= 4) push('signatureFx', classifyCutFx('signatureFx', sf), sfFrom, sfTo);
    }
  }

  for (const cl of cut.clips ?? []) {
    if (!cl) continue;
    const cFrom = Number.isInteger(cl.from) ? Math.max(0, cl.from - cutFrom) : Math.min(cl.at ?? 0, Math.max(0, dur - 4));
    const cTo = Number.isInteger(cl.to) ? Math.min(dur, cl.to - cutFrom) : cl.frames ? Math.min(dur, cFrom + cl.frames) : dur;
    if (cTo - cFrom >= 4) push('mediaClip', classifyCutFx('mediaClips', cl), cFrom, cTo);
  }

  const hasForeground = cut.foreground === false
    ? false
    : cut.foreground !== undefined
      ? Boolean(cut.foreground)
      : Boolean(defaultForeground ?? (locationName ? foregroundPresetFor(locationName, registry) : undefined));
  if (hasForeground) push('foreground', classifyCutFx('foreground'), 0, dur);
  if (cut.halftone) push('halftone', classifyCutFx('halftone'), 0, dur);
  if (cut.mood) push('mood', classifyCutFx('mood'), 0, dur);
  if (cut.backdrop) push('backdrop', classifyCutFx('backdrop'), 0, dur);

  if (cut.hitstop) {
    const hs = cut.hitstop === true ? {} : cut.hitstop;
    const hFrom = Math.round(dur * (hs.atRatio ?? 0.25));
    const hFrames = Math.min(hs.frames ?? 3, Math.max(2, dur - hFrom - 2));
    if (dur - hFrom >= 6) push('hitstop', classifyCutFx('hitstop'), hFrom, Math.min(dur, hFrom + hFrames + 12));
  }

  if (cut.popText) {
    const pt = typeof cut.popText === 'string' ? { text: cut.popText } : cut.popText;
    const pFrom = Math.round(dur * (pt.atRatio ?? 0));
    const pTo = pt.frames ? Math.min(dur, pFrom + pt.frames) : dur;
    if (pTo - pFrom >= 6) push('popText', classifyCutFx('popText'), pFrom, pTo);
  }

  if (cut.lighting) push('lighting', classifyCutFx('lighting'), 0, dur);
  if (cut.particles) push('particles', classifyCutFx('particles'), 0, dur);
  if (cut.filmBurn) push('filmBurn', classifyCutFx('filmBurn'), 0, dur);
  if (cut.lines) push('lines', classifyCutFx('speedLines'), 0, dur);
  if (cut.letterbox) push('letterbox', classifyCutFx('letterbox'), 0, dur);
  if (cut.splitPanel) push('splitPanel', classifyCutFx('splitPanel'), 0, dur);

  if (cut.sfxText) {
    const sx = typeof cut.sfxText === 'string' ? { text: cut.sfxText } : cut.sfxText;
    const sxFrom = Math.min(sx.start ?? 0, Math.max(0, dur - 4));
    const sxTo = sx.frames ? Math.min(dur, sxFrom + sx.frames) : dur;
    push('sfxText', classifyCutFx('sfxText'), sxFrom, sxTo);
  }

  if (cut.cutTransition) {
    const ct = typeof cut.cutTransition === 'string' ? { type: cut.cutTransition } : cut.cutTransition;
    const ctDur = Math.min(dur, ct.frames ?? CUT_TRANSITION_DEFAULTS[ct.type]?.frames ?? 12);
    push('cutTransition', classifyCutFx('cutTransition'), 0, ctDur);
  }

  if (cut.impactFrame) {
    const imf = cut.impactFrame === true ? {} : typeof cut.impactFrame === 'string' ? { style: cut.impactFrame } : cut.impactFrame;
    const ifFrom = Math.min(imf.at ?? 0, Math.max(0, dur - 2));
    const ifTo = Math.min(dur, ifFrom + (imf.frames ?? 2));
    push('impactFrame', classifyCutFx('impactFrame'), ifFrom, ifTo);
  }

  if (cut.flash) {
    const fSpec = cut.flash === true ? {} : typeof cut.flash === 'string' ? { color: cut.flash } : cut.flash;
    const fFrom = Math.min(fSpec.at ?? 0, Math.max(0, dur - 2));
    const fTo = Math.min(dur, fFrom + (fSpec.frames ?? 3));
    push('flash', classifyCutFx('flash'), fFrom, fTo);
  }

  if (cut.slashWave) {
    const sw = typeof cut.slashWave === 'string' ? { style: cut.slashWave } : cut.slashWave;
    const swFrom = Math.min(sw.at ?? 0, Math.max(0, dur - 4));
    const swTo = Math.min(dur, swFrom + (sw.frames ?? 18));
    push('slashWave', classifyCutFx('slashWave'), swFrom, swTo);
  }

  if (cut.beatPulse) push('beatPulse', classifyCutFx('beatPulse'), 0, dur);

  if (cut.titleCard) {
    const tc = cut.titleCard;
    const tcFrom = Math.min(tc.at ?? 0, Math.max(0, dur - 6));
    const tcTo = tc.frames ? Math.min(dur, tcFrom + tc.frames) : dur;
    push('titleCard', classifyCutFx('titleCard'), tcFrom, tcTo);
  }

  for (const fx of cut.fx ?? []) {
    if (!fx?.effect) continue;
    const meta = fxMetaFor(fx.effect, registry);
    if (meta?.scope === 'full-screen') {
      const start = Math.min(fx.at ?? 0, Math.max(0, dur - 3));
      const end = Math.min(dur, start + (fx.frames ?? 10));
      push(`fx:${fx.effect}`, 'frame', start, end);
    }
  }

  return items;
}

/** Tìm đoạn frame có nhiều hiệu ứng thuộc `group` cùng hiện nhất trong cut. */
export function peakOverlap(intervals, group) {
  const list = intervals.filter(it => it.group === group);
  if (!list.length) return { count: 0, from: 0, to: 0, names: [] };
  const pts = [...new Set(list.flatMap(it => [it.from, it.to]))].sort((a, b) => a - b);
  let best = { count: 0, from: 0, to: 0, names: [] };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const active = list.filter(it => it.from <= a && it.to >= b);
    if (active.length > best.count) {
      best = { count: active.length, from: a, to: b, names: active.map(it => it.name) };
    }
  }
  return best;
}

function resolveLocationName(plan, cut, catalog, locationNameOf) {
  let rawRef = cut?.location ?? plan?.location;
  if (typeof rawRef === 'string' && plan?.locations?.[rawRef]) rawRef = plan.locations[rawRef];
  const raw = typeof rawRef === 'string' ? rawRef : (rawRef?.asset ?? rawRef?.name ?? null);
  if (!raw) return null;
  if (typeof locationNameOf === 'function') {
    const mapped = locationNameOf(raw);
    if (mapped) return mapped;
  }
  if (Array.isArray(catalog)) {
    const asset = catalog.find(a => a?.id === raw || a?.name === raw);
    if (asset?.name) return asset.name;
  }
  return raw;
}

/**
 * Guard [E1] kiểm tra mật độ FX đồng thời trong từng cut của plan.
 * Trả về { errors, warnings } với severity lấy từ ontology/rules.json.
 */
export function fxBudgetChecks(plan, flat, limits = DEFAULT_FX_BUDGET, { registry, catalog, locationNameOf } = {}) {
  const errors = [];
  const warnings = [];
  const maxFrame = limits?.frame ?? DEFAULT_FX_BUDGET.frame;
  const maxText = limits?.text ?? DEFAULT_FX_BUDGET.text;
  const maxAccent = limits?.accent ?? DEFAULT_FX_BUDGET.accent;
  const emit = (code, msg) => (ruleSeverity(code) === 'error' ? errors : warnings).push(msg);
  let cursor = 0;

  for (const { beat, cut, label } of flat ?? []) {
    const dur = Number.isFinite(cut?.frames) ? cut.frames : (beat?.frames ?? 90);
    const cutFrom = Number.isFinite(cut?.from) ? cut.from : cursor;
    cursor = cutFrom + dur;
    const locationName = resolveLocationName(plan, cut, catalog, locationNameOf);
    const intervals = cutFxIntervals(cut, dur, { cutFrom, registry, locationName });

    const pf = peakOverlap(intervals, 'frame');
    if (pf.count > maxFrame) {
      emit('E1', `${label}: [E1] ${pf.count} hiệu ứng phủ khung cùng lúc ở frame ${pf.from}–${pf.to} (${pf.names.join(', ')}) — vượt ngân sách ${maxFrame}; bỏ bớt hoặc tách sang cut khác`);
    }

    const pa = peakOverlap(intervals, 'accent');
    if (pa.count > maxAccent) {
      emit('E1', `${label}: [E1] ${pa.count} khung nhấn cùng lúc ở frame ${pa.from}–${pa.to} (${pa.names.join(', ')}) — vượt ngân sách ${maxAccent}; giữ một khung nhấn hoặc lệch thời điểm`);
    }

    const pt = peakOverlap(intervals, 'text');
    if (pt.count > maxText) {
      emit('E1', `${label}: [E1] ${pt.count} hiệu ứng chữ cùng lúc ở frame ${pt.from}–${pt.to} (${pt.names.join(', ')}) — vượt ngân sách ${maxText}; bỏ bớt hoặc tách sang cut khác`);
    }
  }

  return { errors, warnings };
}

// ── CLI --stats (hiệu chỉnh ngưỡng trên tập cảnh thật) ──

function planToFlat(plan) {
  const normalizedPlan = {
    ...plan,
    beats: (plan?.beats ?? []).map(beat => ({ ...beat, frames: Number.isFinite(beat?.frames) ? beat.frames : 90 })),
  };
  return flattenCuts(normalizedPlan, { location: null, cutLocations: [] }).map(fc => ({
    beat: fc.beat,
    cut: { ...fc.cut, from: fc.from, to: fc.to },
    label: cutLabelOf(fc.beat, fc.ci),
  }));
}

function collectRealPlans(uiRoot) {
  const out = [];
  const snapDir = join(uiRoot, 'visual-editor/test-fixtures/compiler-snapshots/scenes');
  if (existsSync(snapDir)) {
    for (const f of readdirSync(snapDir).sort()) {
      if (!f.endsWith('.json')) continue;
      const raw = JSON.parse(readFileSync(join(snapDir, f), 'utf8'));
      if (raw?.plan) out.push({ source: 'snapshot', name: f, plan: raw.plan });
    }
  }
  const preDir = join(uiRoot, 'preproduction');
  if (existsSync(preDir)) {
    for (const series of readdirSync(preDir).sort()) {
      const sp = join(preDir, series);
      if (!statSync(sp).isDirectory()) continue;
      for (const ep of readdirSync(sp).sort()) {
        const composedDir = join(sp, ep, 'scenes/_composed');
        if (!existsSync(composedDir)) continue;
        for (const f of readdirSync(composedDir).sort()) {
          if (!f.endsWith('.plan.json')) continue;
          const plan = JSON.parse(readFileSync(join(composedDir, f), 'utf8'));
          out.push({ source: 'composed', name: `${series}/${ep}/${f}`, plan });
        }
      }
    }
  }
  return out;
}

function runStatsCli() {
  const here = dirname(fileURLToPath(import.meta.url));
  const uiRoot = resolve(here, '../../../story_workflow_ui');
  const snapCatalogPath = join(uiRoot, 'visual-editor/test-fixtures/compiler-snapshots/catalog.json');
  const snapshotCatalog = existsSync(snapCatalogPath) ? JSON.parse(readFileSync(snapCatalogPath, 'utf8')) : null;
  const plans = collectRealPlans(uiRoot);
  const bySource = {
    snapshot: { files: 0, cuts: 0, frame: {}, accent: {}, text: {}, warnings: [] },
    composed: { files: 0, cuts: 0, frame: {}, accent: {}, text: {}, warnings: [] },
  };
  for (const item of plans) {
    const bucket = bySource[item.source];
    bucket.files++;
    const flat = planToFlat(item.plan);
    for (const { beat, cut } of flat) {
      bucket.cuts++;
      const iv = cutFxIntervals(cut, cut.frames ?? beat.frames ?? 90, {
        cutFrom: cut.from,
        locationName: resolveLocationName(item.plan, cut, snapshotCatalog),
      });
      const pf = peakOverlap(iv, 'frame');
      const pt = peakOverlap(iv, 'text');
      const pa = peakOverlap(iv, 'accent');
      bucket.accent[pa.count] = (bucket.accent[pa.count] ?? 0) + 1;
      bucket.frame[pf.count] = (bucket.frame[pf.count] ?? 0) + 1;
      bucket.text[pt.count] = (bucket.text[pt.count] ?? 0) + 1;
    }
    const res = fxBudgetChecks(item.plan, flat, DEFAULT_FX_BUDGET, { catalog: snapshotCatalog });
    for (const w of [...res.errors, ...res.warnings]) bucket.warnings.push(`${item.name} · ${w}`);
  }
  console.log(`CUT_FX count: ${CUT_FX.length} · DEFAULT_FX_BUDGET: frame=${DEFAULT_FX_BUDGET.frame}, accent=${DEFAULT_FX_BUDGET.accent}, text=${DEFAULT_FX_BUDGET.text}`);
  for (const [src, b] of Object.entries(bySource)) {
    console.log(`\n[${src}] files=${b.files}, cuts=${b.cuts}`);
    console.log('  frame max overlap:', b.frame);
    console.log('  accent max overlap:', b.accent);
    console.log('  text  max overlap:', b.text);
    console.log(`  warnings (${b.warnings.length}):`);
    for (const w of b.warnings) console.log('   -', w);
  }
}

if (import.meta.main) {
  if (process.argv.includes('--stats')) runStatsCli();
}
