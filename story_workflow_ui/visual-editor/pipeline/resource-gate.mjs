// Resource approval gate — Stage 2.5, between the casting lock and the voice/timing prepare.
//
// When the story names a thing (a shuriken, a water stream, a crow) that the casting lock cannot show — not even with
// a same-kind stand-in — but the Studio library or the PSD archive has a candidate, the director would otherwise borrow
// a wrong-meaning prop (wind blades as shurikens). The gate stops the run there and asks the human, per need:
//   approve  → extract that PSD through Studio, add it to this scene's casting lock under an alias of the right kind
//   decline  → no extraction; the director keeps the action with motion/pose and built-in effects (said in the brief)
// Approved items leave the gate by themselves once the lock has the prop; declined ones are remembered per need+beats.
// Nothing here extracts on its own: only the CLI below (run by the human or the IDE on their word) does.
//
//   node visual-editor/pipeline/resource-gate.mjs --series=<s> --episode=<e> --scene=S07                  list → scenes/S07.resource-gate.md
//   node ... --approve=shuriken --candidate=psd_<id> [--as=shuriken] [--beats=b30,b31] [--no-lock]   (always extracted as type props)
//   node ... --decline=shuriken [--beats=b30,b31] --note="giữ kunai, ném bằng motion"
//   node ... --accept-near=water --use=waterShark [--beats=b20]    keep the same-kind stand-in already in the lock
// A need the lock can only show by a stand-in (kunai for a shuriken, a water shark for a water wall) does not block:
// it is listed for review with thumbnails of the stand-in and of the archive candidates, so the human can still ask
// for the right picture.
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_STUDIO, StudioClient, episodePaths, fail, loadSeriesBible, nowIso, readJson, runCli, writeJson, writeText } from './common.mjs';
import { RESOURCE_NEEDS, openPsdArchive, resolveSceneResources, resourceProposals } from './resource-resolver.mjs';
import { fxFamily } from './scene-props.mjs';
import { sceneInputs } from './scene-scope.mjs';
import { authorGloss } from './author-names.mjs';

const NEED = Object.fromEntries(RESOURCE_NEEDS.map(n => [n.key, n]));
// alias a new lock prop gets per need, so the resolver and guard [A5] recognise its kind (fxFamily / need.lock)
const ALIAS_BASE = { kurama: 'kuramaChakraHead' };
const PSD_ID = /^psd_[a-f0-9]{20}$/;

export const gateFiles = (paths, sceneId) => ({
  decisions: join(paths.scenesDir, `${sceneId}.resource-decisions.json`),
  json: join(paths.scenesDir, `${sceneId}.resource-gate.json`),
  md: join(paths.scenesDir, `${sceneId}.resource-gate.md`),
});

/** Does a casting-lock alias count as this need's kind? (same test the resolver uses) */
export function aliasFits(needKey, alias, prop = {}) {
  const need = NEED[needKey];
  if (!need) return false;
  if (need.family && fxFamily(alias) === need.family) return true;
  return Boolean(need.lock && (need.lock.test(alias) || need.lock.test(String(prop.assetName ?? ''))));
}

/** First free alias of the right kind: waterFx, waterFx2… / shuriken, shuriken2… */
export function suggestAlias(needKey, props = {}) {
  const need = NEED[needKey];
  const base = ALIAS_BASE[needKey] ?? (need?.family ? `${need.family}Fx` : needKey);
  for (let i = 1; ; i++) { const a = i === 1 ? base : `${base}${i}`; if (!props[a]) return a; }
}

export function readDecisions(paths, sceneId) {
  const d = readJson(gateFiles(paths, sceneId).decisions, null);
  return Array.isArray(d?.decisions) ? d.decisions : [];
}

/** Latest decision covering this need and every one of its beats (a decision for b30–b32 covers an item of b30–b31). */
export function decisionFor(item, decisions = []) {
  return decisions.filter(d => d.need === item.need && (!d.beats?.length || item.beats.every(b => d.beats.includes(b)))).at(-1) ?? null;
}

/** Gate items: needs the lock cannot show by name that have a library/archive candidate. `near` lists the same-kind
 *  stand-ins the lock already has (alias, name, catalog id): such an item is reviewed, not blocking. */
export function gateItems(rows, castingLock) {
  const props = castingLock?.props ?? {};
  // A lock prop made from one of the candidates is the right picture, not a stand-in: nothing left to decide.
  const fromCandidate = p => p.near.some(a => { const asset = String(props[a]?.asset ?? ''); return p.candidates.some(c => asset.endsWith(`/${c.id}`) || (c.catalogId && asset === c.catalogId)); });
  return resourceProposals(rows).filter(p => !fromCandidate(p)).map(p => ({
    id: `${p.need}@${p.beats.join('+')}`, need: p.need, label: p.label, beats: p.beats, alias: suggestAlias(p.need, props),
    near: p.near.map(a => ({ alias: a, assetName: props[a]?.assetName ?? a, asset: props[a]?.asset ?? null })),
    candidates: p.candidates.map(c => ({ ...c, gloss: authorGloss(c.name).slice(0, 3) })),
  }));
}

/** blocking: nothing to show it with and no decision yet, or approved but the prop is not in the lock yet.
 *  review: a stand-in shows it for now (not blocking); standIn: the human chose the stand-in; declined: said no. */
export function evaluateResourceGate({ rows, castingLock, decisions = [] }) {
  const items = gateItems(rows, castingLock).map(it => ({ ...it, decision: decisionFor(it, decisions) }));
  const props = castingLock?.props ?? {};
  // An approved extraction is done once its alias is in the lock (the resolver may still call it "near").
  const kind = i => { const d = i.decision?.decision ?? null; return d === 'approve' && i.decision.alias && props[i.decision.alias] ? 'locked' : d; };
  const declined = items.filter(i => kind(i) === 'decline');
  const blocking = items.filter(i => kind(i) === 'approve' || (!i.near.length && !['decline', 'near', 'locked'].includes(kind(i))))
    .map(i => ({ ...i, waiting: kind(i) === 'approve' ? 'lock' : 'decision' }));
  const review = items.filter(i => i.near.length && !kind(i));
  // 'locked' items are finished: not blocking, not for review.
  const standIn = items.filter(i => kind(i) === 'near');
  return { open: blocking.length > 0, items, blocking, declined, review, standIn };
}

/** Thumbnail of a lock prop (its library sheet) and of an archive PSD, served by the local Studio. */
export const libraryThumb = (studio, catalogId) => `${studio}/api/library/sheet?asset=${encodeURIComponent(catalogId)}&limit=6`;
export const archiveThumb = (studio, psdId) => `${studio}/api/psd-archive/thumb?id=${psdId}`;

const cmdBase = (series, episode, sceneId) => `node visual-editor/pipeline/resource-gate.mjs --series=${series} --episode=${episode} --scene=${sceneId}`;

export function renderGateMarkdown({ series, episode, sceneId, gate, studio = DEFAULT_STUDIO }) {
  const base = cmdBase(series, episode, sceneId);
  const L = [`# Duyệt tài nguyên ${sceneId} (${series} ${episode})`, ''];
  if (!gate.items.length) return [...L, 'Không có thứ nào lời kể nhắc mà chỉ có trong kho — cổng mở.', ''].join('\n');
  const review = gate.review ?? [];
  L.push(gate.open ? `⏸ **${gate.blocking.length} mục chờ người duyệt** trước khi tạo giọng đọc và đạo diễn.` : `✅ Không còn mục chặn — chạy lại agent.${review.length ? ` ${review.length} mục đang dùng đồ gần nghĩa, nên xem ảnh bên dưới.` : ''}`, '',
    'Lời kể nhắc tới những thứ dưới đây nhưng casting-lock không có đúng thứ đó. Mỗi mục chọn **một**:',
    '- **Duyệt**: tách tấm PSD qua Studio rồi khóa vào casting-lock của cảnh (lệnh `--approve`).',
    '- **Giữ đồ gần nghĩa** (khi casting-lock có đồ cùng loại, ảnh ở đầu mục): đạo diễn dùng nó như thay thế có chủ ý (lệnh `--accept-near`). Mục loại này không chặn; chưa quyết thì đạo diễn vẫn tạm dùng nó.',
    '- **Không tách**: đạo diễn giữ hành động bằng chuyển động/pose và hiệu ứng dựng sẵn (lệnh `--decline`), không mượn đạo cụ khác nghĩa.', '');
  for (const it of gate.items) {
    const d = it.decision;
    const near = it.near ?? [];
    const state = d?.decision === 'decline' ? `đã chọn không tách${d.note ? ` — ${d.note}` : ''}`
      : d?.decision === 'approve' ? `đã duyệt \`${d.candidate}\` → chờ khóa \`${d.alias}\``
      : d?.decision === 'near' ? `giữ đồ gần nghĩa \`${d.alias}\``
      : near.length ? `◐ đang tạm dùng ${near.map(n => `\`${n.alias}\``).join(' / ')} (gần nghĩa) — không chặn, nên xem` : 'chờ quyết';
    L.push(`## ${it.beats.join(', ')} · ${it.label} — ${state}`, '');
    if (near.length) {
      L.push('Đồ gần nghĩa đang có trong casting-lock:', '');
      for (const n of near) L.push(`- \`${n.alias}\` 「${n.assetName}」${n.asset ? `\n\n  ![${n.alias}](${libraryThumb(studio, n.asset)})` : ''}`);
      L.push('', 'Bản đúng trong kho:', '');
    }
    for (const c of it.candidates) {
      const thumb = PSD_ID.test(c.id) ? ` · [xem ảnh](${archiveThumb(studio, c.id)})\n\n  ![${c.id}](${archiveThumb(studio, c.id)})` : c.catalogId ? `\n\n  ![${c.id}](${libraryThumb(studio, c.catalogId)})` : '';
      L.push(`- \`${c.id}\` 「${c.name}」${c.gloss.length ? ` (${c.gloss.join(', ')})` : ''}${c.extracted ? ' · đã tách' : ' · chưa tách'}${c.template ? ' · **dạng nhân vật — xem ảnh trước**' : ''}${thumb}`);
    }
    if (d?.decision !== 'decline' && d?.decision !== 'near') {
      const first = it.candidates.find(c => !c.template) ?? it.candidates[0];
      L.push('', '```powershell',
        `${base} --approve=${it.need} --beats=${it.beats.join(',')} --candidate=${first?.id ?? '<psd_id>'} --as=${it.alias}`,
        ...(near.length ? [`${base} --accept-near=${it.need} --beats=${it.beats.join(',')} --use=${near[0].alias}`] : []),
        `${base} --decline=${it.need} --beats=${it.beats.join(',')} --note="<cách thay thế>"`, '```');
    }
    L.push('');
  }
  return L.join('\n');
}

/** Why a scene has no gate yet, in words for the human (null when the inputs are there). */
export function gateInputsMissing(paths, series, episode, sceneId) {
  const scene = readJson(paths.storyBeats, null)?.scenes?.find(s => s.id === sceneId);
  if (!scene) return `Không có cảnh ${sceneId} trong ${paths.storyBeats}.`;
  if (!readJson(sceneInputs(paths, sceneId).castingLock, null)) return `${sceneId} chưa có casting-lock riêng (scenes/${sceneId}/casting-lock.json) — cổng chạy sau Chặng 2. Khóa trước:\n  node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${sceneId}   (rồi --lock)`;
  return null;
}

/** Compute (and by default write) the gate of one scene. Returns null without an archive or a casting lock. */
export function sceneResourceGate({ paths, series, episode, sceneId, archive, studio = DEFAULT_STUDIO, write = true }) {
  const castingLock = readJson(sceneInputs(paths, sceneId).castingLock, null);
  const storyBeats = readJson(paths.storyBeats, null);
  const scene = storyBeats?.scenes?.find(s => s.id === sceneId);
  if (!archive || !castingLock || !scene) return null;
  const rows = resolveSceneResources({ beats: scene.beats ?? [], castingLock, seriesBible: loadSeriesBible(paths), archive });
  const gate = evaluateResourceGate({ rows, castingLock, decisions: readDecisions(paths, sceneId) });
  if (write) {
    const f = gateFiles(paths, sceneId);
    const withThumbs = it => ({ ...it, near: it.near.map(n => ({ ...n, ...(n.asset ? { thumb: libraryThumb(studio, n.asset) } : {}) })), candidates: it.candidates.map(c => ({ ...c, ...(PSD_ID.test(c.id) ? { thumb: archiveThumb(studio, c.id) } : c.catalogId ? { thumb: libraryThumb(studio, c.catalogId) } : {}) })) });
    writeJson(f.json, { version: 1, scene: sceneId, generatedAt: nowIso(), open: gate.open, blocking: gate.blocking.map(withThumbs), review: gate.review.map(withThumbs), standIn: gate.standIn, declined: gate.declined });
    writeText(f.md, renderGateMarkdown({ series, episode, sceneId, gate, studio }));
  }
  return gate;
}

export function recordDecision(paths, sceneId, entry) {
  const f = gateFiles(paths, sceneId).decisions;
  const prev = readJson(f, null) ?? { version: 1, scene: sceneId, decisions: [] };
  prev.decisions.push({ ...entry, at: nowIso() });
  writeJson(f, prev);
  return prev;
}

/** Brief helper: "need|beat" → alias the human chose to keep as a stand-in. */
export function standInKeys(decisions = []) {
  const out = new Map();
  for (const d of decisions) for (const b of d.beats ?? []) out.set(`${d.need}|${b}`, d.decision === 'near' ? d.alias : null);
  return new Map([...out].filter(([, v]) => v));
}

/** Brief helper: "need|beat" keys the human declined (the director must not wait for those candidates). */
export function declinedKeys(decisions = []) {
  const out = new Map();
  for (const d of decisions) for (const b of d.beats ?? []) out.set(`${d.need}|${b}`, d.decision === 'decline' ? (d.note || 'không tách') : null);
  return new Map([...out].filter(([, v]) => v !== null));
}

export async function main({ flags }, { client, archive, stage2, log = console.log } = {}) {
  const { series, episode } = flags;
  const sceneId = flags.scene;
  if (!series || !episode || !sceneId) fail('Cần --series, --episode và --scene');
  const paths = episodePaths({ series, episode, root: flags.root ? resolve(flags.root) : undefined });
  const lockFile = sceneInputs(paths, sceneId).castingLock;
  archive ??= await openPsdArchive();
  if (!archive) fail('Máy này không có chỉ mục kho PSD — không lập được cổng duyệt tài nguyên.', { code: 'NO_ARCHIVE' });
  const gateNow = () => sceneResourceGate({ paths, series, episode, sceneId, archive, studio: flags.studio });
  const beatsFlag = flags.beats ? String(flags.beats).split(',').map(s => s.trim()).filter(Boolean) : null;
  const pickItems = (gate, need) => {
    const items = gate.items.filter(i => i.need === need && (!beatsFlag || i.beats.some(b => beatsFlag.includes(b))));
    if (!items.length) fail(`Không có mục "${need}"${beatsFlag ? ` ở ${beatsFlag.join(',')}` : ''} trong cổng duyệt ${sceneId}. Các mục: ${gate.items.map(i => i.id).join(', ') || '(trống)'}`);
    return items;
  };

  if (flags['accept-near']) {
    const need = String(flags['accept-near']);
    const gate = gateNow() ?? fail(gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng');
    const items = pickItems(gate, need);
    const options = [...new Set(items.flatMap(i => (i.near ?? []).map(n => n.alias)))];
    if (!options.length) fail(`"${need}" không có đồ gần nghĩa trong casting-lock — chọn --approve hoặc --decline`);
    const alias = String(flags.use ?? options[0]);
    if (!options.includes(alias)) fail(`--use=${alias} không phải đồ gần nghĩa của "${need}". Chọn một trong: ${options.join(', ')}`);
    const beats = beatsFlag ?? [...new Set(items.flatMap(i => i.beats))];
    recordDecision(paths, sceneId, { need, beats, decision: 'near', alias, note: flags.note ? String(flags.note) : '' });
    log(`✓ ${sceneId} ${need} (${beats.join(',')}): giữ đồ gần nghĩa ${alias}`);
  } else if (flags.decline) {
    const gate = gateNow() ?? fail(gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng');
    const items = pickItems(gate, String(flags.decline));
    const beats = beatsFlag ?? [...new Set(items.flatMap(i => i.beats))];
    recordDecision(paths, sceneId, { need: String(flags.decline), beats, decision: 'decline', note: flags.note ? String(flags.note) : '' });
    log(`✓ ${sceneId} ${flags.decline} (${beats.join(',')}): không tách${flags.note ? ` — ${flags.note}` : ''}`);
  } else if (flags.approve) {
    const need = String(flags.approve);
    const gate = gateNow() ?? fail(gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng');
    const items = pickItems(gate, need);
    const candidate = String(flags.candidate ?? '');
    const hit = items.flatMap(i => i.candidates).find(c => c.id === candidate);
    if (!hit) fail(`--candidate=${candidate || '?'} không thuộc ứng viên của "${need}". Chọn một trong: ${[...new Set(items.flatMap(i => i.candidates.map(c => c.id)))].join(', ')}`);
    const lock = readJson(lockFile, {});
    const alias = String(flags.as ?? items[0].alias);
    if (!aliasFits(need, alias)) fail(`Alias "${alias}" không được nhận là loại "${need}" (guard và bộ phân giải sẽ không thấy). Dùng ví dụ --as=${suggestAlias(need, lock.props)}`);
    if (lock.props?.[alias]) fail(`Alias "${alias}" đã có trong casting-lock (${lock.props[alias].assetName ?? lock.props[alias].asset}). Chọn alias khác, ví dụ --as=${suggestAlias(need, lock.props)}`);
    const beats = beatsFlag ?? [...new Set(items.flatMap(i => i.beats))];
    client ??= new StudioClient({ base: flags.studio });
    let catalogId = hit.catalogId;
    // casting-lock props accept only catalog type "props" (stage2 CATEGORY_TYPES): the archive's guess for an effect
    // sheet is often "backgrounds"/"effects", so the gate always extracts as a prop
    if (hit.extracted && hit.type && hit.type !== 'props') fail(`「${hit.name}」 đã tách với loại "${hit.type}"; casting-lock chỉ nhận đạo cụ loại "props". Tách lại tấm này dưới loại props trong Studio (Kho PSD) rồi chạy lại --approve.`);
    if (!hit.extracted) {
      if (!PSD_ID.test(hit.id)) fail(`Ứng viên ${hit.id} không phải PSD trong kho`);
      log(`… tách 「${hit.name}」 qua Studio (loại props)`);
      await client.json('/api/psd-archive/extract', { method: 'POST', body: { id: hit.id, type: 'props', label: hit.name } });
      catalogId = `import/${hit.id}`;
    }
    recordDecision(paths, sceneId, { need, beats, decision: 'approve', candidate: hit.id, catalogId, alias });
    log(`✓ ${sceneId} ${need} (${beats.join(',')}): duyệt 「${hit.name}」 → ${catalogId}`);
    if (!flags['no-lock']) {
      stage2 ??= await import('./stage2-casting.mjs');
      const multi = { 'add-prop': [`${alias}:${hit.name}`], 'set-prop': [`${alias}=${catalogId}`] };
      await stage2.main({ flags: { series, episode, scene: sceneId, lock: true, ...(flags.root ? { root: flags.root } : {}), ...(flags.studio ? { studio: flags.studio } : {}) }, getAll: k => multi[k] ?? [] }, { client, log });
    } else {
      log(`  Khóa sau: node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${sceneId} --add-prop=${alias}:${hit.name} --set-prop=${alias}=${catalogId} --lock`);
    }
  }
  const gate = gateNow();
  const f = gateFiles(paths, sceneId);
  if (!gate) { const why = gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng.'; log(why); return { open: false, items: [], blocking: [], declined: [], review: [], standIn: [], missing: why }; }
  log(gate.open
    ? `⏸ ${sceneId}: ${gate.blocking.length} mục chờ duyệt tài nguyên → ${f.md}\n${gate.blocking.map(i => `  - ${i.id}: ${i.label}${i.waiting === 'lock' ? ' (đã duyệt, chờ khóa casting-lock)' : ''} · ${i.candidates.slice(0, 3).map(c => `「${c.name.slice(0, 24)}」`).join(', ')}`).join('\n')}`
    : `✓ ${sceneId}: cổng duyệt tài nguyên mở${gate.declined.length ? ` (${gate.declined.length} mục chọn không tách)` : ''}${gate.review.length ? ` · ${gate.review.length} mục đang tạm dùng đồ gần nghĩa, xem ảnh trong ${f.md}` : ''} — chạy lại agent.`);
  return gate;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
