// Director Tools usage audit: which relation tools a director's scene JSON actually used, and where it still typed
// coordinates by hand. "Built in code" and "used by the model" are different levels of done; this measures the second.
//   node visual-editor/evals/tool-usage.mjs <scenes/S06.json> [more.json…]  → table per file (+ --json)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const TOOLS = Object.freeze(['place_relative', 'move_to', 'prop_flight', 'emit_effect', 'focus_on', 'focus_out']);

/** Count tool uses and raw coordinates in one staged direction. Each entry lists the cut refs ("b24.2") or "stage". */
export function auditToolUsage(direction) {
  const used = Object.fromEntries(TOOLS.map(t => [t, []]));
  const raw = { blockingSlot: [], moveSlot: [], atNumber: [], propXY: [], propThrowByHand: [] };
  for (const [who, mark] of Object.entries(direction?.stage?.blocking ?? {})) {
    if (isRecord(mark) && mark.near !== undefined) used.place_relative.push(`stage.${who}`);
    else raw.blockingSlot.push(`stage.${who}`);
  }
  for (const beat of direction?.beats ?? []) {
    (beat.cuts ?? []).forEach((cut, i) => {
      if (!isRecord(cut)) return;
      const ref = `${beat.ref ?? beat.id}.${i + 1}`;
      for (const [who, mv] of Object.entries(cut.move ?? {})) {
        if (isRecord(mv) && isRecord(mv.to)) used.move_to.push(`${ref}.${who}`);
        else raw.moveSlot.push(`${ref}.${who}`);
      }
      for (const who of Object.keys(cut.at ?? {})) raw.atNumber.push(`${ref}.${who}`);
      for (const p of cut.props ?? []) {
        if (!isRecord(p)) continue;
        const name = p.id ?? p.prop;
        if (p.from !== undefined) { used.prop_flight.push(`${ref}.${name}`); continue; }
        if (typeof p.at === 'number' || typeof p.y === 'number') raw.propXY.push(`${ref}.${name}`);
        const mt = typeof p.motion === 'string' ? p.motion : p.motion?.type;
        if (/^throw-|^arc$/.test(mt ?? '') || Array.isArray(p.path)) raw.propThrowByHand.push(`${ref}.${name}`);
      }
      for (const fx of cut.fx ?? []) if (isRecord(fx) && fx.from !== undefined) used.emit_effect.push(`${ref}.${fx.effect}`);
      if (cut.on !== undefined) (cut.others === 'out' ? used.focus_out : used.focus_on).push(ref);
    });
  }
  const count = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.length]));
  return { used, raw, counts: { used: count(used), raw: count(raw) }, unused: TOOLS.filter(t => !used[t].length) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = process.argv.slice(2).filter(a => !a.startsWith('--')), asJson = process.argv.includes('--json');
  if (!files.length) { console.error('Dùng: node visual-editor/evals/tool-usage.mjs <scene.json> [...] [--json]'); process.exit(2); }
  const rows = files.map(file => ({ file, ...auditToolUsage(JSON.parse(readFileSync(file, 'utf8'))) }));
  if (asJson) console.log(JSON.stringify(rows, null, 2));
  else for (const r of rows) {
    console.log(`\n${r.file}`);
    for (const t of TOOLS) console.log(`  ${r.used[t].length ? '✅' : '❌'} ${t.padEnd(15)} ${r.used[t].length}  ${r.used[t].slice(0, 6).join(', ')}`);
    console.log('  tọa độ tự gõ:', Object.entries(r.counts.raw).map(([k, n]) => `${k}=${n}`).join(' · '));
  }
}
