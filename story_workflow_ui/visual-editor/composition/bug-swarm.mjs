// Kikaichu-style insect swarm: thousands of black specks that stream, curl and orbit. Pure and deterministic
// (same fx + frame → same picture), browser-safe, so the editor, captures and exports all draw the same swarm.
export const SWARM_MODES = Object.freeze(['scatter', 'gather', 'hover', 'tornado', 'burst', 'rope', 'wall']);
// These two need exactly one target: where the tornado ends (ground point) / whose body the rope wraps (body centre).
export const SWARM_AIMED = Object.freeze(['tornado', 'rope']);
// Four default exits for a swarm that fans out: upper left, upper right, lower left, lower right (off screen).
export const SWARM_EXITS = Object.freeze([[-160, 180], [2080, 160], [-200, 820], [2120, 860]]);

const TAU = Math.PI * 2;
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
// Per-speck random numbers never change, so they are computed once and shared by every frame.
const MAX = 8000, COLS = 13, table = new Float64Array(MAX * COLS).fill(-1);
const rand = (i, k) => { const at = i * COLS + k; return table[at] < 0 ? (table[at] = k ? hash(i * 7.13 + k * 101.7) : Math.pow(hash(i * 3.7), 2.6)) : table[at]; };
const half = v => Math.round(v * 2) / 2;
const clamp01 = v => Math.max(0, Math.min(1, v));

const COUNTS = { hover: 1100, tornado: 7600, burst: 3600, rope: 3400, wall: 8000 };
const ease = v => { v = clamp01(v); return v * v * (3 - 2 * v); };

/** Funnel standing on (bx, by): shared by tornado and burst so a burst starts exactly where the tornado stood. */
function funnel(i, local, bx, by, size, grow) {
  const h = Math.pow((rand(i, 1) + local * (0.004 + 0.005 * rand(i, 2))) % 1, 0.72), r = (22 + 235 * Math.pow(h, 1.2)) * (rand(i, 3) < 0.07 ? 1.35 : 0.78 + 0.26 * rand(i, 5)) * size * (0.4 + 0.6 * grow);
  const a = rand(i, 4) * TAU + local * (0.46 - 0.22 * h);
  return [bx + Math.sin(local * 0.13 + h * 3.4) * 46 * h * size + Math.cos(a) * r, by - h * 640 * size * grow + Math.sin(a) * r * 0.22, 1.05 + 0.4 * Math.sin(a)];
}

function tornadoAt(fx, i, local, T, size) {
  const grow = ease(T / 0.2), go = ease((T - 0.12) / 0.88), [tx, ty] = fx.targets[0];
  return rand(i, 6) > grow * 1.02 ? null : funnel(i, local, fx.x + (tx - fx.x) * go, fx.y + (ty - fx.y) * go, size, grow);
}

/** The funnel is blown apart: specks fly out, drop dead and stay on the ground around (x, y). */
function burstAt(fx, i, frame, T, size) {
  // progress[0] > 0 resumes a burst that began earlier (1 = 4 seconds in), so dead insects stay on the ground in later cuts.
  const local = frame + (fx.progress?.[0] ?? 0) * 120;
  const [x0, y0, d] = funnel(i, 0, fx.x, fx.y, size, 1), t = local / 30 - 0.45 * rand(i, 7) * (1 - (fx.y - y0) / (700 * size));
  if (t <= 0) return funnel(i, local, fx.x, fx.y, size, 1);
  const a = rand(i, 8) * TAU, v = (140 + 620 * rand(i, 9)) * size, floor = fx.y + (rand(i, 10) - 0.35) * 90 * size, y = y0 + (Math.sin(a) * v * 0.6 - 120 * size) * t + 900 * size * t * t;
  const land = y < floor ? t : Math.min(t, 0.9);
  return [x0 + Math.cos(a) * v * land * Math.max(0.35, 1 - 0.4 * land), Math.min(y, floor), d * (y < floor ? 1 : 0.8)];
}

/** A cord of insects crawls from (x, y) to the target body, then coils around it from the knees up. */
function ropeAt(fx, i, local, T, size) {
  const [tx, ty] = fx.targets[0], head = T / 0.72, s = (rand(i, 1) + local * 0.006) % 1; if (s > head) return null;
  const g = (rand(i, 2) + rand(i, 3) + rand(i, 5)) / 1.5 - 1, n = (rand(i, 6) + rand(i, 8)) - 1, thick = 30 * size, span = 0.45, low = ty + 165 * size;
  if (s < span) {
    const u = s / span, dx = tx - fx.x, sag = Math.sin(Math.PI * u);
    return [fx.x + dx * u + n * thick * 0.6, fx.y + (low - fx.y) * ease(u) + sag * 46 * size * Math.sin(u * 11 - local * 0.22) + g * thick, 0.9 + 0.2 * n];
  }
  const u = (s - span) / (1 - span), a = u * 4 * TAU + (fx.x > tx ? 0 : Math.PI), front = Math.sin(a); if (front < -0.12) return null;
  return [tx + Math.cos(a) * 92 * size + n * 8 * size, low - u * 250 * size + front * 26 * size + g * thick * 0.85, 0.9 + 0.25 * front];
}

// Where blades bite the wall: [x, y] on the unit ellipse, opening time, lasting time (share of the cut).
const HOLES = [[-0.55, -0.3, 0.34, 0.2], [-0.2, 0.28, 0.42, 0.2], [-0.62, 0.22, 0.5, 0.22], [0.12, -0.5, 0.55, 0.22], [-0.3, -0.62, 0.62, 0.3], [0.3, 0.1, 0.66, 0.4], [-0.45, 0.58, 0.72, 0.5], [0.02, -0.12, 0.78, 0.5], [0.42, -0.34, 0.82, 0.5], [-0.7, -0.05, 0.86, 0.5]];
/** A living shell around (x, y) that closes from the ground up; from T = 0.34 holes are torn open and refilled, the last ones stay open. */
function wallAt(fx, i, local, T, size) {
  const rx = 200 * size, ry = 345 * size, up = ease(T / 0.26), lat = 2 * rand(i, 1) - 1; if ((1 - lat) / 2 > up * 1.02) return null;
  const c = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(lat), 2.6))), a = rand(i, 4) * TAU + local * (0.05 + 0.07 * rand(i, 5)) * (rand(i, 2) < 0.5 ? -1 : 1), far = rand(i, 3) < 0.05 ? 1.16 : 0.96 + 0.07 * rand(i, 6);
  let u = Math.asin(Math.cos(a)) / (Math.PI / 2) * c * far, v = lat * far + Math.sin(local * 0.3 + rand(i, 8) * TAU) * 0.014;
  for (const [hx, hy, at, len] of HOLES) {
    const k = (T - at) / len; if (k <= 0 || k >= 1) continue;
    const R = 0.44 * Math.min(1, k * 9) * Math.pow(1 - k, 0.45) * (0.82 + 0.3 * rand(i, 9)), dx = u - hx, dy = (v - hy) * 1.75, d = Math.hypot(dx, dy);
    if (d < R) { const q = R / Math.max(d, 0.02); u = hx + dx * Math.min(q, 12); v = hy + dy * Math.min(q, 12) / 1.75; }
  }
  return [fx.x + u * rx, fx.y - 35 * size + v * ry, 1.75 + 0.35 * Math.sin(a)];
}
const SHAPES = { tornado: tornadoAt, burst: burstAt, rope: ropeAt, wall: wallAt };

/** Position of speck i at time `frame`, or null while it is still under the coat / already gone. → [x, y, depth] */
function speckAt(fx, i, frame) {
  const size = fx.size ?? 1, span = Math.max(1, fx.to - fx.from), local = frame - fx.from;
  const [p0, p1] = fx.progress ?? [0, 1], T = p0 + (p1 - p0) * (local / span);
  if (SHAPES[fx.mode]) return SHAPES[fx.mode](fx, i, local, T, size);
  const h = k => rand(i, k);
  let phase;
  if (fx.mode === 'hover') {
    phase = h(4) * TAU;
    const grow = clamp01(T / 0.18), w = (0.10 + 0.13 * h(5)) * (h(6) < 0.5 ? -1 : 1), a = phase + w * local;
    const r = (40 + 190 * Math.sqrt(h(7))) * size * (0.35 + 0.65 * grow) * (1 + 0.22 * Math.sin(local * 0.17 + h(8) * TAU));
    if (h(9) > grow * 1.05) return null;
    return [fx.x + Math.cos(a) * r + Math.sin(local * 0.5 + phase) * 7 * size, fx.y + Math.sin(a) * r * 0.62 + Math.cos(local * 0.43 + phase) * 9 * size, 0.85 + 0.35 * Math.sin(a)];
  }
  const fly = 0.34 * (0.8 + 0.45 * h(5)), start = h(6) * (1 - 0.34 * 1.25), raw = (T - start) / fly;
  if (raw < 0 || raw > 1) return null;
  phase = h(4) * TAU;
  const spread = (h(1) + h(2) + h(3)) / 1.5 - 1, s = fx.mode === 'gather' ? 1 - raw : raw, e = Math.pow(s, 1.3);
  const k = i % fx.targets.length, [gx, gy] = fx.targets[k];
  const sx = fx.x + (h(10) - 0.5) * 80 * size, sy = fx.y + (h(11) - 0.5) * 150 * size;
  const dx = gx - fx.x, dy = gy - fx.y, len = Math.max(1, Math.hypot(dx, dy)), nx = -dy / len, ny = dx / len;
  // Each stream leaves the body in an arc before it straightens toward its exit.
  const cx = fx.x + dx * 0.22 + nx * 190 * size * (k % 2 ? 1 : -1), cy = fx.y + dy * 0.22 - 150 * size;
  const bx = (1 - e) * (1 - e) * sx + 2 * (1 - e) * e * cx + e * e * gx, by = (1 - e) * (1 - e) * sy + 2 * (1 - e) * e * cy + e * e * gy;
  const wide = (16 + 78 * Math.pow(s, 0.8)) * size, ribbon = 64 * size * Math.sin(Math.PI * s) * Math.sin(s * 7.5 - local * 0.24 + k * 1.7);
  const off = wide * (spread + 0.34 * Math.sin(local * (0.3 + 0.2 * h(12)) + phase)) + ribbon, along = Math.sin(local * 0.37 + phase * 2) * 16 * size;
  return [bx + nx * off + (dx / len) * along, by + ny * off + (dy / len) * along, 1 + e * Math.max(-0.45, Math.min(1.1, dy / 480))];
}

/** SVG path data for one frame: [{d, width, color, opacity}]. Every speck is a short round-capped stroke along its own motion. */
export function swarmPaths(fx, frame) {
  const count = Math.max(40, Math.min(MAX, Math.round(fx.count ?? COUNTS[fx.mode] ?? 5200))), size = fx.size ?? 1;
  const widths = fx.mode === 'wall' ? [3, 4.5, 6.5, 9, 13, 19, 26] : [3, 4.5, 6.5, 9, 13], specks = widths.map(() => []);
  for (let i = 0; i < count; i++) {
    const now = speckAt(fx, i, frame); if (!now) continue;
    const old = speckAt(fx, i, frame - 0.6) ?? now, want = (3 + 5 * rand(i, 0)) * size * now[2];
    let b = 0; while (b < widths.length - 1 && want > (widths[b] + widths[b + 1]) / 2) b++;
    let vx = now[0] - old[0], vy = now[1] - old[1]; const v = Math.hypot(vx, vy), cap = Math.min(v, widths[b] * 1.5) / Math.max(v, 1e-6);
    vx = vx * cap + 0.5; vy *= cap;
    specks[b].push(`M${half(now[0] - vx)} ${half(now[1] - vy)}L${half(now[0])} ${half(now[1])}`);
  }
  return specks.map((d, b) => ({ d: d.join(''), width: widths[b], color: b % 2 ? '#14161f' : '#07080c', opacity: 1 })).filter(p => p.d);
}
