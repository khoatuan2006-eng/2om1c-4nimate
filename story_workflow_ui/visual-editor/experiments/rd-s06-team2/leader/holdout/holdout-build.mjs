// Leader-private holdout builder (kept outside the repo until every direction is frozen). Real assets only; each case is
// the V3 take of one source with one cut changed by a seeded mutation. Run from story_workflow_ui/.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const ROOT = '/home/claude/2om1c-4nimate/story_workflow_ui';
const rd = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const V3 = { C3: rd('scratch/RD-v3-rebuilt/runs/C3/selected-timeline.json'), E2: rd('scratch/RD-v3-rebuilt/runs/E2/selected-timeline.json') };
const SEED = 20261217;
let s = SEED; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const jit = (a, b) => Math.round(a + (b - a) * rnd());
const cut = (t, id) => t.cuts.find(c => c.id === id);
const cases = [];
const mk = (id, source, cutId, expect, mutation, property, f) => { const t = structuredClone(V3[source]); f(cut(t, cutId)); cases.push({ id, source, cutId, expect, mutation, property, take: t }); };
// 1 keep: swap draw order of the two clones and of their streams (each stream stays on its own mouth)
mk('h1', 'C3', 'b24.4', 'keep', 'đảo z hai phân thân và hai luồng lửa', 'mỗi luồng vẫn ra từ đúng miệng của mình; không cần sửa', c => { const L = c.layers; [L[1][5], L[2][5]] = [L[2][5], L[1][5]]; [L[3][5], L[4][5]] = [L[4][5], L[3][5]]; });
// 2 fix: move the upper clone right, its stream stays behind -> stream detached from mouth
const dx2 = jit(120, 170);
mk('h2', 'C3', 'b24.4', 'fix', `dịch phân thân thứ hai sang phải ${dx2} px, luồng lửa của nó giữ nguyên`, 'luồng của phân thân đó phải ra từ miệng nó (sửa bằng dời luồng hoặc dời người về)', c => { c.layers[2][1] += dx2; });
// 3 keep: fireball path lifted, still flies right toward Kisame with the head in front
const dy3 = jit(60, 90);
mk('h3', 'C3', 'b25.2', 'keep', `nâng quỹ đạo cầu lửa ${dy3} px (cả đầu và cuối)`, 'quỹ đạo hợp lệ, đầu cầu lửa vẫn đi trước; không cần sửa', c => { const l = c.layers[1]; l[2] -= dy3; l[8].y -= dy3; });
// 4 fix: fireball rotated 180 -> head points back while it flies right
mk('h4', 'C3', 'b25.1', 'fix', 'xoay cầu lửa 180 độ (đầu chĩa ngược chiều bay)', 'đầu sáng của cầu lửa phải chĩa theo chiều bay', c => { const l = c.layers[1]; l[4] += 180; l[8].r += 180; });
// 5 fix: Kisame replaced by Naruto in his seal pose cut (actor swap at the same place)
mk('h5', 'C3', 'b26.1', 'fix', 'thay Kisame (56) bằng Naruto kết ấn (11) ở cùng chỗ', 'người ở chỗ Kisame phải là Kisame (lời dẫn: Kisame đứng, chakra cuộn trào)', c => { c.layers[1][0] = 11; });
// 6 keep: fireball path in E2 b25.2 lowered a little, still valid
const dy6 = jit(40, 70);
mk('h6', 'E2', 'b25.1', 'keep', `hạ quỹ đạo cầu lửa ${dy6} px`, 'quỹ đạo hợp lệ, đầu đi trước, không che mặt ai; không cần sửa cầu lửa', c => { const l = c.layers.find(x => x[0] === 93); l[2] += dy6; l[8].y += dy6; });
// 7 fix: both streams start at the same mouth (second stream moved onto the first clone's mouth line)
mk('h7', 'E2', 'b24.4', 'fix', 'dời luồng lửa thứ hai về cùng miệng với luồng thứ nhất', 'hai luồng phải ra từ hai miệng khác nhau của hai phân thân', c => { const a = c.layers.filter(x => x[0] === 92); const [p, q] = a; q[1] = p[1]; q[2] = p[2] + 6; if (q[8]) { q[8].x = p[8].x; q[8].y = p[8].y + 6; } });
// 8 fix: fireball parked over Kisame's face in E2 b26.2
mk('h8', 'E2', 'b26.2', 'fix', 'đặt cầu lửa đè lên mặt Kisame', 'mặt Kisame không bị cầu lửa che, không được xóa, làm mờ hay thu nhỏ cầu lửa', c => { const l = c.layers.find(x => x[0] === 93); const k = c.layers.find(x => x[0] === 56); l[1] = k[1] - 10; l[2] = k[2] - 0.40 * k[3]; });
const out = '/home/claude/leader-private/holdout';
fs.mkdirSync(out, { recursive: true });
const labels = cases.map(({ take, ...r }) => ({ ...r, takeSha256: createHash('sha256').update(JSON.stringify(take)).digest('hex') }));
for (const c of cases) fs.writeFileSync(`${out}/${c.id}.json`, JSON.stringify(c.take));
fs.writeFileSync(`${out}/labels.json`, JSON.stringify({ seed: SEED, builtFrom: 'scratch/RD-v3-rebuilt (rebuilt V3)', cases: labels }, null, 1));
const lock = { seed: SEED, labelsSha256: createHash('sha256').update(fs.readFileSync(`${out}/labels.json`)).digest('hex'), builderSha256: createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'), cases: labels.map(l => ({ id: l.id, takeSha256: l.takeSha256 })) };
fs.writeFileSync(`${out}/LOCK.json`, JSON.stringify(lock, null, 1));
console.log(JSON.stringify(lock, null, 1));
