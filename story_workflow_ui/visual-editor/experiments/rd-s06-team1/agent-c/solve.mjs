#!/usr/bin/env node
// Agent C (RD S06 Team 1) solver CLI.
//   node visual-editor/experiments/rd-s06-team1/agent-c/solve.mjs --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]
// Deterministic, offline. Reads only: the input timeline, shared solver inputs (template + narration, asset table, media,
// allowed ids) and agent-c/declarations.json. Never imports or calls the evaluator.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadSolverInputs } from '../shared/studio.mjs';
import { classifyAsset, parseNarration, storyPlan, toWork, fromWork, solveWork, countDeclarations } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

async function rawPart(mediaDir, part, maxDim = 320) {
  const pw = Math.max(1, Math.round(part.width)), ph = Math.max(1, Math.round(part.height));
  const k = Math.min(1, maxDim / Math.max(pw, ph));
  const w = Math.max(1, Math.round(pw * k)), h = Math.max(1, Math.round(ph * k));
  const { data } = await sharp(path.resolve(mediaDir, String(part.src).replace(/^\/+/, ''))).ensureAlpha().resize(w, h, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  return { data, w, h, k }; // k: raw px per native px
}

/** Image-derived geometry of one asset (native asset coordinates). */
export async function analyseAsset(asset, mediaDir, decl) {
  const cls = classifyAsset(asset, decl);
  const out = { cls, w: asset.width, h: asset.height };
  const parts = asset.parts ?? [];
  if (cls.type === 'character') {
    const fp = parts.length > 1 ? parts[parts.length - 1] : { left: 0.3 * asset.width, top: 0.1 * asset.height, width: 0.4 * asset.width, height: 0.12 * asset.height };
    out.face = [fp.left ?? 0, fp.top ?? 0, fp.width, fp.height];
    let mouth = [0.5, 0.8];
    if (parts.length > 1) {
      const r = await rawPart(mediaDir, fp, 200); let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
        const i = 4 * (y * r.w + x), R = r.data[i], G = r.data[i + 1], B = r.data[i + 2], A = r.data[i + 3];
        if (A > 200 && R > 200 && G > 120 && G < 200 && B > 140 && B < 215 && R - G > 40) { sx += x; sy += y; n++; }
      }
      if (n >= 20) mouth = [sx / n / r.w, sy / n / r.h];
    }
    out.mouth = [out.face[0] + mouth[0] * out.face[2], out.face[1] + mouth[1] * out.face[3]];
    // facing: which side the silhouette reaches farther from the head column (an arm pointing one way)
    const body = await rawPart(mediaDir, { ...parts[0], left: 0, top: 0 }, 300);
    const fc = (out.face[0] + out.face[2] / 2) * body.k;
    let minX = Infinity, maxX = -Infinity;
    for (let y = Math.round((out.face[1] + out.face[3]) * body.k); y < Math.round(0.6 * body.h); y++) for (let x = 0; x < body.w; x++) {
      if (body.data[4 * (y * body.w + x) + 3] < 128) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
    }
    const Lm = Math.max(0, fc - minX), Rm = Math.max(0, maxX - fc);
    const asym = (Rm - Lm) / (Rm + Lm + 1);
    out.facing = asym > 0.15 ? 1 : asym < -0.15 ? -1 : 0; out.asym = Math.round(asym * 100) / 100;
  } else if (cls.type === 'fx' && parts.length) {
    const r = await rawPart(mediaDir, parts[0], 320), kx = r.w / asset.width, ky = r.h / asset.height;
    const A = (x, y) => r.data[4 * (y * r.w + x) + 3];
    if (cls.kind === 'jet') {
      const col = x => { let n = 0, sy = 0; for (let y = 0; y < r.h; y++) if (A(x, y) > 100) { n++; sy += y; } return { n, y: n ? sy / n : r.h / 2 }; };
      const band = Math.max(1, Math.round(0.1 * r.w)); let mL = 0, mR = 0;
      for (let x = 0; x < band; x++) { mL += col(x).n; mR += col(r.w - 1 - x).n; }
      const tipLeft = mL < mR;
      const ext = dirL => { for (let i = 0; i < r.w; i++) { const x = dirL ? i : r.w - 1 - i; const c = col(x); if (c.n >= 2) return [x, c.y]; } return [dirL ? 0 : r.w - 1, r.h / 2]; };
      const t = ext(tipLeft), f = ext(!tipLeft);
      out.tip = [t[0] / kx, t[1] / ky]; out.far = [f[0] / kx, f[1] / ky];
      // thickness profile along tip -> far (native px): used to keep the jet body off other faces
      out.profile = [];
      for (let k = 0; k <= 20; k++) {
        const x = Math.round(t[0] + (f[0] - t[0]) * k / 20); let mn = Infinity, mx = -Infinity;
        for (let y = 0; y < r.h; y++) if (A(Math.min(r.w - 1, Math.max(0, x)), y) > 100) { if (y < mn) mn = y; if (y > mx) mx = y; }
        out.profile.push(mn <= mx ? { t: k / 20, cy: (mn + mx) / 2 / ky, half: (mx - mn) / 2 / ky } : { t: k / 20, cy: t[1] / ky, half: 0 });
      }
    } else if (cls.kind === 'projectile') {
      let ax = 0, ay = 0, an = 0, bx = 0, by = 0, bn = 0;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
        const i = 4 * (y * r.w + x); if (r.data[i + 3] < 160) continue;
        ax += x; ay += y; an++;
        if (r.data[i] > 235 && r.data[i + 1] > 225 && r.data[i + 2] > 180) { bx += x; by += y; bn++; }
      }
      const c = [ax / an, ay / an], b = bn ? [bx / bn, by / bn] : [c[0] + 1, c[1]];
      const d = [(b[0] - c[0]) / kx, (b[1] - c[1]) / ky], dl = Math.hypot(...d) || 1, u = [d[0] / dl, d[1] / dl];
      out.headAngle = Math.atan2(u[1], u[0]) * 180 / Math.PI;
      let mx = 0;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (A(x, y) > 160) mx = Math.max(mx, (x / kx - asset.width / 2) * u[0] + (y / ky - asset.height / 2) * u[1]);
      out.front = mx / asset.height; // in units of displayed height
    } else if (cls.kind === 'steam') {
      let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const i = 4 * (y * r.w + x); if (r.data[i + 3] > 200 && r.data[i] > 225 && r.data[i + 1] > 225 && r.data[i + 2] > 225) { sx += x; sy += y; n++; } }
      out.cloud = n ? [sx / n / kx, sy / n / ky] : [asset.width / 2, asset.height / 2];
    }
  }
  return out;
}

export async function solve({ source, input, ablate = false }) {
  const t0 = performance.now(), c0 = process.cpuUsage();
  const S = loadSolverInputs(source);
  const decl = JSON.parse(fs.readFileSync(path.join(HERE, 'declarations.json'), 'utf8'));
  const allowed = new Set(S.allowedIds.map(Number));
  const info = new Map();
  for (const id of allowed) if (S.assets[id]) info.set(id, await analyseAsset(S.assets[id], S.mediaDir, decl));
  const roles = [...new Set([...info.values()].filter(a => a.cls.type === 'character').map(a => a.cls.role))];
  const cues = S.template.scenes[0].subtitleCues.map(c => ({ from: c.from, to: c.to, text: c.text, speakerName: c.speakerName }));
  const events = parseNarration(cues, roles, decl);
  const cuts = S.shots;
  const plan = storyPlan(events, cuts, { ablate });
  plan.events = events;
  // input must have the template cuts; any missing cut is taken empty (never invent timing)
  const work = cuts.map(c => {
    const ic = (input.cuts ?? []).find(x => x.id === c.id);
    return toWork({ cuts: [{ ...(ic ?? { layers: [], fx: [] }), id: c.id, from: c.from, to: c.to }] })[0];
  });
  const res = solveWork(work, info, plan, allowed, { ablate });
  const take = fromWork(res.work, `agent-c ${ablate ? 'ablation (no target anchor)' : 'anchor-first'}: ${source}`);
  // structural self-check (not the evaluator)
  const bad = [];
  take.cuts.forEach((c, i) => { if (c.id !== cuts[i].id || c.from !== cuts[i].from || c.to !== cuts[i].to) bad.push(`cut ${i}`); for (const l of c.layers) if (!allowed.has(l[0])) bad.push(`${c.id}: asset ${l[0]}`); });
  if (bad.length) throw new Error(`đầu ra không hợp lệ: ${bad.join('; ')}`);
  const ru = process.resourceUsage(), cu = process.cpuUsage(c0);
  const metrics = {
    source, ablate, wallMs: Math.round(performance.now() - t0), cpuMs: Math.round((cu.user + cu.system) / 1000),
    peakRssMB: Math.round(ru.maxRSS / 1024), imagesCaptured: 0, cacheHits: 0,
    manualEntries: { file: 'agent-c/declarations.json', total: countDeclarations(decl) },
    unsolvedCuts: res.unsolved,
    plan: { emitterRole: plan.emitterRole, targetRole: plan.targetRole, emitCount: plan.emitCount, emitCut: plan.emitCut, tL: plan.tL, te: plan.te, contactNarrated: plan.contactNarr, tc: plan.tc, phase: plan.phase, notes: plan.notes },
    events: events.filter(e => e.type !== 'pose').map(e => ({ type: e.type, frame: e.frame, role: e.role ?? e.target ?? null, element: e.element ?? null, count: e.count ?? null })),
    assets: Object.fromEntries([...info.entries()].map(([k, v]) => [k, { cls: v.cls, facing: v.facing, mouth: v.mouth?.map(Math.round), headAngle: v.headAngle && Math.round(v.headAngle), tip: v.tip?.map(Math.round), cloud: v.cloud?.map(Math.round) }])),
    decisions: res.log,
  };
  return { take, metrics };
}

const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = opt('source'), inp = opt('in'), out = opt('out');
  if (!['C3', 'E2'].includes(source) || typeof inp !== 'string' || typeof out !== 'string') { console.error('cần --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]'); process.exit(1); }
  const input = JSON.parse(fs.readFileSync(path.resolve(inp), 'utf8').replace(/^\uFEFF/, ''));
  const { take, metrics } = await solve({ source, input, ablate: !!opt('ablate') });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(path.resolve(out), JSON.stringify(take, null, 1));
  fs.writeFileSync(path.resolve(out) + '.metrics.json', JSON.stringify(metrics, null, 1));
  console.log(`${source}${metrics.ablate ? ' (ablate)' : ''}: ${take.cuts.length} cut → ${out}; wall ${metrics.wallMs} ms, cpu ${metrics.cpuMs} ms, RSS ${metrics.peakRssMB} MB, khai báo tay ${metrics.manualEntries.total}, cut chưa giải ${metrics.unsolvedCuts.length}`);
}
