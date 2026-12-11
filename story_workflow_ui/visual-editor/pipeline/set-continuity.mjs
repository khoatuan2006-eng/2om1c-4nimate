/**
 * [C10] Set continuity over story time.
 *
 * A location's set props (tables, counters, cups…) carry their state forward through every scene and episode in
 * story order. A scene may move/resize/remove a set prop only as a declared story change:
 *   "_setChange": { "<prop id or prop name>": "lý do theo truyện" }   (on the cut where the change happens)
 * After that, the new layout is the one later scenes must start from. Undeclared drift between scenes is an error;
 * drift between cuts of the same scene is a warning (a prop jumping mid-scene usually needs a visible cause).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const POS_TOL = 30, SIZE_TOL = 0.1;
const num = s => Number(String(s).match(/\d+/)?.[0] ?? 0);
const locKey = (cut, beat, doc) => { const l = cut.location ?? beat.location ?? doc.location; return l == null || String(l).startsWith('<') ? null : typeof l === 'string' ? l : JSON.stringify(l); };
const propKey = p => p.id ?? p.prop;
const isSetProp = p => p && !p.attach && (p.prop || p.id) && typeof p.at === 'number';

function cutsOf(doc) {
  const out = [];
  for (const beat of doc.beats ?? []) {
    const cuts = beat.cuts?.length ? beat.cuts : [beat];
    cuts.forEach((cut, i) => out.push({ beat, cut, label: `beat ${beat.ref}${beat.cuts?.length ? `[${i}]` : ''}` }));
  }
  return out;
}

function declared(cut, key, prop) {
  const ch = cut._setChange ?? {};
  const why = ch[key] ?? ch[prop];
  return typeof why === 'string' && why.trim() ? why.trim() : null;
}

function diff(prev, p) {
  const out = [];
  if (Math.abs((p.at ?? 0) - (prev.at ?? 0)) > POS_TOL) out.push(`x ${prev.at}→${p.at}`);
  if (prev.y != null && p.y != null && Math.abs(p.y - prev.y) > POS_TOL) out.push(`y ${prev.y}→${p.y}`);
  if (prev.height && p.height && Math.abs(p.height - prev.height) / prev.height > SIZE_TOL) out.push(`cao ${prev.height}→${p.height}`);
  if (prev.z != null && p.z != null && prev.z !== p.z) out.push(`z ${prev.z}→${p.z}`);
  if (prev.prop && p.prop && prev.prop !== p.prop) out.push(`asset ${prev.prop}→${p.prop}`);
  return out;
}

/** Find the previous state of `p` in a location layout: by id, else by a unique prop of the same asset. */
function match(layout, p) {
  if (p.id && layout.has(p.id)) return [p.id, layout.get(p.id)];
  const same = [...layout].filter(([, s]) => s.prop === p.prop);
  return same.length === 1 ? same[0] : [null, null];
}

/** Advance `timeline` (Map loc → Map key → state) through one scene; collect drift findings when `report` is given. */
export function walkScene(timeline, doc, sceneTag, report = null) {
  const seenHere = new Set(); // locations already entered in this scene
  for (const { beat, cut, label } of cutsOf(doc)) {
    const loc = locKey(cut, beat, doc);
    if (!loc || !Array.isArray(cut.props)) continue;
    const layout = timeline.get(loc) ?? new Map();
    const firstEntry = !seenHere.has(loc);
    seenHere.add(loc);
    const present = new Set();
    for (const p of cut.props.filter(isSetProp)) {
      const [key, prev] = match(layout, p);
      const k = key ?? propKey(p);
      present.add(k);
      const d = prev ? diff(prev, p) : [];
      const why = d.length ? declared(cut, k, p.prop) : null;
      const sameScene = prev?.scene === sceneTag;
      // Only a set piece is held to continuity: a prop that stood still across ≥2 scenes, or one whose change was declared.
      // Effects and hand props (smoke, fire, dice, cash…) come and go per scene and never reach that.
      if (prev && report && d.length && !why && prev.stable >= 2) {
        const msg = `${label}: [C10] đạo cụ cố định "${k}" của bối cảnh ${loc} lệch so với ${prev.since} (${d.join(', ')}) — giữ đúng bố trí cũ, hoặc nếu truyện làm nó đổi thì khai "_setChange": {"${k}": "lý do"} ở cut này`;
        (sameScene ? report.warnings : report.errors).push(msg);
      }
      const stable = !prev ? 1
        : why ? Math.max(prev.stable, 2)
        : d.length ? (prev.stable >= 2 ? prev.stable : 1)
        : sameScene ? prev.stable : prev.stable + 1;
      if (key && key !== propKey(p)) layout.delete(key);
      layout.set(propKey(p), { prop: p.prop, at: p.at, y: p.y, height: p.height, z: p.z, since: `${sceneTag} ${label}`, scene: sceneTag, stable });
    }
    // A set piece that has stood here across scenes should not silently vanish when the location is first entered.
    if (report && firstEntry) {
      for (const [k, s] of layout) {
        if (present.has(k) || s.stable < 2 || s.scene === sceneTag) continue;
        if (declared(cut, k, s.prop)) { layout.delete(k); continue; }
        report.warnings.push(`${label}: [C10] bối cảnh ${loc} thiếu đạo cụ "${k}" (${s.prop} x=${s.at}) vốn có từ ${s.since} — đặt lại, hoặc khai "_setChange": {"${k}": "lý do"} nếu truyện dọn nó đi`);
      }
    }
    for (const k of [].concat(cut.leaveProps ?? [])) if (declared(cut, k, layout.get(k)?.prop)) layout.delete(k);
    timeline.set(loc, layout);
  }
}

const sceneFiles = dir => existsSync(dir) ? readdirSync(dir).filter(f => /^S\d+\.json$/i.test(f)).sort((a, b) => num(a) - num(b)) : [];
const readDoc = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

/** Set layout of every location as it stands right before `sceneId` of `episode`, in story order across episodes. */
export function setTimelineBefore(seriesDir, episode, sceneId) {
  const timeline = new Map();
  const episodes = existsSync(seriesDir) ? readdirSync(seriesDir).filter(d => /^ep\d+$/i.test(d) && num(d) <= num(episode)).sort((a, b) => num(a) - num(b)) : [];
  for (const ep of episodes) {
    for (const f of sceneFiles(join(seriesDir, ep, 'scenes'))) {
      const id = f.replace(/\.json$/i, '');
      if (ep === episode && num(id) >= num(sceneId)) continue;
      const doc = readDoc(join(seriesDir, ep, 'scenes', f));
      if (doc) walkScene(timeline, doc, `${ep}/${id}`);
    }
  }
  return timeline;
}

/** Guard one scene direction against the set timeline that precedes it. */
export function setContinuityCheck({ seriesDir, episode, sceneId, direction }) {
  const report = { errors: [], warnings: [] };
  if (!direction?.beats) return report;
  walkScene(setTimelineBefore(seriesDir, episode, sceneId), direction, `${episode}/${sceneId}`, report);
  return report;
}

/** Brief section: the layout each location in this scene must start from. */
export function renderSetLayoutSection(timeline, locations) {
  const L = [];
  for (const loc of locations) {
    const layout = timeline.get(loc);
    if (!layout?.size) continue;
    const fixed = [...layout].filter(([, s]) => s.stable >= 2);
    if (fixed.length) L.push(`- ${loc}: ` + fixed.map(([k, s]) => `${k} (${s.prop}) at ${s.at}, y ${s.y}, cao ${s.height}, z ${s.z} — từ ${s.since}`).join('; '));
  }
  return L.length ? ['## Bố trí bối cảnh hiện tại (C10)', '', 'Cảnh này bắt đầu từ bố trí dưới đây. Đổi gì phải là thay đổi của truyện, khai `"_setChange": {"<id>": "lý do"}` ở cut xảy ra.', '', ...L] : [];
}
