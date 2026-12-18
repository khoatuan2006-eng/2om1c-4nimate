// Story → resources, per beat, BEFORE the director writes a shot: for every technique / object / creature the narration
// names, what can put it on screen, in order of readiness:
//   lock     — a casting-lock prop of that kind (usable now, by alias)
//   near     — a lock prop close in meaning (kunai for a shuriken) — a stand-in the director may use, labelled as such
//   library  — extracted into the Studio library but not in this episode's casting lock (one lock edit away)
//   archive  — a PSD in the archive that was never extracted (needs a human-approved extraction)
//   builtin  — only engine effects (particles, lightning, slashWave…)
// The director reads it in the brief (so it stops borrowing wrong-meaning props: wind blades as shurikens), and the
// archive/library rows become extraction proposals for the human. Read-only: nothing is extracted or written here.
import { fxFamily, isFxProp, matchSceneProps, namedFxProps } from './scene-props.mjs';
import { authorGloss } from './author-names.mjs';

const W = (src) => new RegExp(`(?<!\\p{L})(?:${src})(?!\\p{L})`, 'iu');
const OBJECT_TYPES = ['effects', 'props', 'backgrounds'];
/** A creature in a sheet's name beside the search term: the archive files elemental monsters by element (闪电青蛙 a
 *  lightning frog, 雷电紫鹰 a thunder eagle, 火焰赤龙 a fire dragon), which are not the bolt or the flame. 龙卷 is a
 *  tornado, not a dragon. */
const ANIMAL_RE =
  /青蛙|蛙|蛤蟆|蟾|鹰|雕|隼|狼|松鼠|鼠|猫|狗|犬|熊|虎|狮|豹|鸟|鸦|雀|燕|鹤|凤|凰|麒麟|龙(?!卷)|蛇|蟒|鱼|鲨|鲸|马|牛|羊|猪|兔|狐|貉|猴|猿|鹿|龟|犀|袋鼠|蝎|蛛|蚁|蝙蝠|蜂|蝶|虫|兽|骷髅|机甲|皮丘|皮卡丘/;

/**
 * One entry per kind of thing the story can name. `re` runs on the beat text (lowercase, with diacritics); `not`
 * removes figurative or unrelated uses ("thân hình bốc lửa", "suối nước nóng", "trong chớp mắt", "ví hình con cóc").
 * lock: how casting-lock props of this kind are recognised (element family or alias/asset-name pattern).
 */
export const RESOURCE_NEEDS = [
  {
    key: 'fire',
    label: 'lửa / hỏa độn',
    re: W(String.raw`lửa|hỏa\s+độn|hỏa\s+cầu|hỏa\s+diễm|viêm|thuộc\s+tính\s+hỏa|hệ\s+hỏa`),
    not: W(String.raw`tia\s+lửa|bốc\s+lửa|lửa\s+giận|nóng\s+như\s+lửa|gói\s+được\s+lửa`),
    family: 'fire',
    archive: ['喷火', '火球', '火系爆发', '火焰'],
    builtin: ['particles embers', 'aura orange', 'lottieFx burst'],
  },
  {
    key: 'sparks',
    label: 'tia lửa (va chạm)',
    re: W(String.raw`tia\s+lửa`),
    builtin: ['particles sparks', 'impact white', 'hitstop'],
  },
  {
    key: 'water',
    label: 'nước / thủy độn',
    re: W(
      String.raw`thủy\s+độn|thủy\s+lao|thủy\s+tường|dòng\s+nước|tường\s+nước|cầu\s+nước|sóng\s+nước|nước\s+cuồn\s+cuộn|giọt\s+nước`,
    ),
    not: W(String.raw`suối\s+nước\s+nóng|nước\s+mưa|nước\s+mắt`),
    family: 'water',
    archive: ['水之呼吸', '水球防护罩', '水球', '水龙卷', '水柱', '水花', '海浪', '巨浪'],
    builtin: ['particles rain', 'aura cyan', 'lottieFx burst'],
  },
  {
    key: 'shark',
    label: 'cá mập nước',
    re: W(String.raw`cá\s+mập`),
    lock: /shark/i,
    archive: ['鲨鱼'],
    builtin: [],
  },
  {
    key: 'wind',
    label: 'gió / phong độn',
    re: W(
      String.raw`phong\s+độn|chakra\s+hệ\s+phong|hệ\s+phong|thuộc\s+tính\s+phong|roi\s+gió|lưỡi\s+gió|lốc\s+xoáy|xé\s+gió`,
    ),
    not: W(
      String.raw`(?:phi\s+tiêu|shuriken|kunai|mũi\s+tên|lưỡi\s+dao|thanh\s+kiếm|cú\s+đấm|nắm\s+đấm|cú\s+đá|lao|bay|vút|phóng)\s+xé\s+gió`,
    ),
    family: 'wind',
    lock: /drill|tornado/i,
    archive: ['风之呼吸', '龙卷', '旋风'],
    builtin: ['slashWave', 'particles wind', 'lines speed-horiz'],
  },
  {
    key: 'smoke',
    label: 'khói (bùng / biến mất)',
    re: W(String.raw`khói`),
    family: 'smoke',
    archive: ['烟雾'],
    builtin: ['particles smoke', 'actionMark puff'],
  },
  {
    key: 'poof',
    label: 'xuất hiện / biến mất trong khói',
    re: W(
      String.raw`ảnh\s+phân\s+thân|phân\s+thân\s+(?:ra|chi\s+thuật)|dùng\s+phân\s+thân|triệu\s+hồi|biến\s+mất\s+tại\s+chỗ|liền\s+biến\s+mất|rồi\s+biến\s+mất`,
    ),
    family: 'smoke',
    archive: ['烟雾'],
    builtin: ['actionMark puff', 'particles smoke'],
  },
  {
    key: 'kurama',
    label: 'Cửu Vĩ hiện hình',
    re: W(
      String.raw`chakra\s+(?:đỏ|của\s+cửu\s+vĩ)|(?:đầu|con\s+ngươi|móng\s+vuốt)(?:\s+khổng\s+lồ)?\s+của\s+cửu\s+vĩ|sức\s+mạnh\s+của\s+cửu\s+vĩ|râu\s+mèo\s+đậm|vĩ\s+thú\s+hộ\s+chủ`,
    ),
    lock: /^kurama/i,
    creature: true,
    archive: ['九尾'],
    builtin: ['aura red'],
  },
  // Kurama only named or talking: the cast/speaker section handles him; kept quiet (metrics only, not in the brief)
  {
    key: 'kurama-mention',
    label: 'Cửu Vĩ (nhắc tên)',
    quiet: true,
    re: W(String.raw`cửu\s+vĩ|vĩ\s+thú|jinchuriki`),
    lock: /^kurama/i,
    creature: true,
    archive: [],
    builtin: [],
  },
  {
    key: 'sakura',
    label: 'hoa anh đào (ảo thuật)',
    re: W(String.raw`hoa\s+anh\s+đào`),
    lock: /sakura/i,
    archive: ['樱花'],
    builtin: [],
  },
  {
    key: 'lightning',
    label: 'sấm sét',
    re: W(String.raw`sấm|sét|lôi\s+độn|tia\s+chớp`),
    not: W(String.raw`chớp\s+mắt|chớp\s+lấy|chớp\s+nhoáng`),
    family: 'lightning',
    archive: ['闪电', '雷电'],
    builtin: ['lightning', 'impactFrame bw'],
  },
  {
    key: 'explosion',
    label: 'nổ tung',
    re: W(String.raw`nổ\s+tung|phát\s+nổ|vụ\s+nổ|tiếng\s+nổ`),
    not: W(String.raw`nổ\s+tung\s+thành\s+(?:một\s+)?(?:làn|đám)\s+khói`),
    lock: /burst|explo/i,
    archive: ['爆炸', '气场爆发'],
    builtin: ['lottieFx burst', 'impactFrame', 'cameraShake'],
  },
  {
    key: 'shuriken',
    label: 'phi tiêu',
    re: W(String.raw`phi\s+tiêu|shuriken|thủ\s+lý\s+kiếm`),
    lock: /shuriken/i,
    near: /^kunai$/i,
    archive: ['手里剑', '飞镖'],
    builtin: ['trail', 'lines speed-horiz'],
  },
  { key: 'kunai', label: 'kunai', re: W('kunai'), lock: /^kunai$/i, archive: ['苦无'], builtin: [] },
  {
    key: 'crow',
    label: 'quạ',
    re: W('quạ'),
    lock: /crow|raven/i,
    creature: true,
    archive: ['红眼黑鸦', '黑翼凶鸦', '乌鸦'],
    builtin: [],
  },
  {
    key: 'toad',
    label: 'cóc triệu hồi',
    re: W(String.raw`cóc`),
    not: W(String.raw`ví\s+(?:hình\s+)?(?:con\s+)?cóc|ví\s+cóc`),
    lock: /frog(?!wallet)|toad|gamabunta/i,
    creature: true,
    archive: ['蛤蟆', '青蛙'],
    builtin: [],
  },
  {
    key: 'chakra',
    label: 'luồng chakra',
    re: W(String.raw`luồng\s+chakra|ngưng\s+tụ\s+(?:một\s+)?luồng\s+chakra`),
    archive: [],
    builtin: ['aura', 'particles sparks'],
  },
];

const matchesLock = (re, alias, prop) =>
  Boolean(re && (re.test(alias) || re.test(String(prop?.assetName ?? ''))));
/** A prop of the family whose shape is another need (waterShark is the shark need): never a stand-in for the generic
 *  element (a shark is not a water prison, a water ball or a water wall). */
const shapedElsewhere = (alias, prop, need) =>
  RESOURCE_NEEDS.some((o) => o !== need && !o.family && o.lock && matchesLock(o.lock, alias, prop));
const lockKind = (alias, prop, need) => {
  if (need.family && fxFamily(alias) === need.family) return true;
  return matchesLock(need.lock, alias, prop);
};

/** Archive rows for one need: object kinds drop character templates (PSDs with pose/face layers — a man called "Quạ"
 *  is not a crow), every need drops scenery (a graveyard with crows is not a crow); names must contain the search term.
 *  At most two rows per term, so the next term's shape (水球 after 水之呼吸) is offered too; creatures that are not
 *  character templates come first. */
function archiveFor(need, archive, cache) {
  if (!archive || !need.archive?.length) return [];
  const out = [],
    seen = new Set();
  for (const term of need.archive) {
    const key = `${term}`;
    if (!cache.has(key)) {
      let items = [];
      try {
        items = archive.search(term, { limit: 25 }).items ?? [];
      } catch {
        items = [];
      }
      cache.set(key, items);
    }
    for (const it of cache.get(key)) {
      const name = String(it.name ?? '');
      // a sheet of several items ("飞镖，回旋镖，…") must list the item itself, not a compound ("爆炸果实" is a fruit)
      const items = name
        .split(/[，,、]/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (seen.has(it.id) || (items.length > 1 ? !items.includes(term) : !name.includes(term))) continue;
      const template = (it.poseCount ?? 0) > 0 || (it.faceCount ?? 0) > 0;
      const meta = typeof archive.meta === 'function' ? archive.meta(it.id) : null;
      if (template && !need.creature) continue;
      if (!need.creature && ANIMAL_RE.test(name.replace(term, ''))) continue;
      if (!need.creature && it.type && !OBJECT_TYPES.includes(it.type)) continue;
      if (it.type === 'backgrounds') {
        // classified from the layer layout (v2): a full-frame opaque scene; sheets on a white stage are props/effects
        if ((meta?.version ?? 1) >= 2 || it.indexed === false) continue; // not indexed: the type came from scenery words
        if (meta && meta.layers > 3 && !/元件/.test(meta.top ?? '')) continue; // older index filed sheets as backgrounds
      }
      if (out.filter((h) => h.term === term).length >= 2) continue;
      seen.add(it.id);
      out.push({
        id: it.id,
        name: it.name,
        type: it.type,
        extracted: Boolean(it.extractedCatalogId),
        catalogId: it.extractedCatalogId ?? null,
        ...(template ? { template: true } : {}),
        term,
      });
    }
    if (out.length >= 4) break; // the first (most specific) terms are enough
  }
  return out.sort((a, b) => Number(Boolean(a.template)) - Number(Boolean(b.template))).slice(0, 4);
}

/**
 * Per-beat resource table of one scene.
 * beats: [{id, quote}] · castingLock · seriesBible · archive: PsdArchiveIndex-like ({search, meta?}) or null.
 * Returns [{beat, needs: [{key, label, status, lock: [alias], near: [alias], library: [...], archive: [...], builtin}]}].
 */
export function resolveSceneResources({ beats = [], castingLock, seriesBible = {}, archive = null }) {
  const props = castingLock?.props ?? {};
  const byAsset = new Map(Object.entries(props).map(([k, p]) => [p.asset, k]));
  const cache = new Map();
  return beats.map((b) => {
    const text = String(b.quote ?? b.text ?? '');
    const lower = text.toLowerCase();
    // technique props: strict whole-word match (as [A5]); set objects: the broader suggestion matcher
    const named = new Set([
      ...namedFxProps(text, castingLock, seriesBible),
      ...matchSceneProps(text, castingLock, seriesBible)
        .map(([k]) => k)
        .filter((k) => !isFxProp(k)),
    ]);
    const needs = [];
    for (const need of RESOURCE_NEEDS) {
      if (!need.re.test(lower)) continue;
      // figurative use only? ("thân hình bốc lửa" with no other fire word)
      if (need.not && !need.re.test(lower.replace(new RegExp(need.not.source, 'giu'), ' '))) continue;
      const kind = Object.entries(props).filter(([k, p]) => lockKind(k, p, need));
      const specific = kind.filter(([k]) => named.has(k)).map(([k]) => k);
      // same element but not named by the story = a stand-in (a shark is not a water prison), never "use this"
      const lock = specific.slice();
      const near = [
        ...kind
          .filter(
            ([k, p]) => !lock.includes(k) && (matchesLock(need.lock, k, p) || !shapedElsewhere(k, p, need)),
          )
          .map(([k]) => k),
        ...(!lock.length && need.near ? Object.keys(props).filter((k) => need.near.test(k)) : []),
      ];
      const found = lock.length ? [] : archiveFor(need, archive, cache);
      const inLock = found.filter((h) => h.catalogId && byAsset.has(h.catalogId));
      for (const h of inLock)
        if (!near.includes(byAsset.get(h.catalogId))) near.push(byAsset.get(h.catalogId)); // found by kind, not named: a stand-in
      const rest = found.filter((h) => !inLock.includes(h));
      const library = rest.filter((h) => h.extracted),
        arch = rest.filter((h) => !h.extracted);
      const status = lock.length
        ? 'lock'
        : near.length
          ? 'near'
          : library.length
            ? 'library'
            : arch.length
              ? 'archive'
              : need.builtin?.length
                ? 'builtin'
                : 'missing';
      needs.push({
        key: need.key,
        label: need.label,
        status,
        lock,
        near,
        library,
        archive: arch,
        builtin: need.builtin ?? [],
        ...(need.quiet ? { quiet: true } : {}),
      });
    }
    // objects the story names that no need above covers (the toad wallet, Katsuyu, the dice table)
    const covered = new Set(needs.flatMap((n) => [...n.lock, ...n.near]));
    for (const k of named)
      if (!covered.has(k))
        needs.push({
          key: 'named',
          label: props[k]?.assetName ?? k,
          status: 'lock',
          lock: [k],
          near: [],
          library: [],
          archive: [],
          builtin: [],
        });
    return { beat: b.id, needs };
  });
}

const STATUS_VI = {
  lock: '✅ có trong casting-lock',
  near: '◐ chỉ có đồ gần nghĩa',
  library: '📚 đã tách, chưa vào casting-lock',
  archive: '📦 trong kho PSD, chưa tách',
  builtin: '◐ chỉ hiệu ứng dựng sẵn',
  missing: '❌ không có',
};

/** Extraction / lock proposals for the human, one per need and candidate set (the shuriken sheet once, with every beat
 *  that wants it): needs not usable now that have a candidate in the library or the archive. */
export function resourceProposals(rows) {
  const out = new Map();
  for (const r of rows)
    for (const n of r.needs) {
      if (n.quiet || n.status === 'lock' || !(n.library.length || n.archive.length)) continue;
      const candidates = [...n.library, ...n.archive].map((h) => ({
        id: h.id,
        name: h.name,
        type: h.type ?? null,
        extracted: h.extracted,
        catalogId: h.catalogId ?? null,
        ...(h.template ? { template: true } : {}),
      }));
      const key = `${n.key}|${candidates.map((c) => c.id).join(',')}`;
      if (out.has(key)) out.get(key).beats.push(r.beat);
      else
        out.set(key, {
          beat: r.beat,
          beats: [r.beat],
          need: n.key,
          label: n.label,
          near: n.near,
          candidates,
        });
    }
  return [...out.values()];
}

/** Brief section: what to use per beat, and what NOT to fake. */
export function renderResourceBrief(rows, { declined = new Map(), standIn = new Map() } = {}) {
  const L = [];
  for (const r of rows)
    for (const n of r.needs.filter((x) => !x.quiet)) {
      const no = declined.get(`${n.key}|${r.beat}`);
      const parts = [];
      if (n.lock.length) parts.push(`dùng ${n.lock.map((a) => `\`${a}\``).join(' / ')}`);
      const kept = standIn.get(`${n.key}|${r.beat}`);
      if (kept && !n.lock.length)
        parts.push(`người duyệt chọn giữ \`${kept}\` làm đồ thay thế → dùng nó, không chờ ảnh kho`);
      else if (n.near.length)
        parts.push(
          n.lock.length
            ? `cùng hệ: ${n.near.map((a) => `\`${a}\``).join(' / ')}`
            : `tạm dùng ${n.near.map((a) => `\`${a}\``).join(' / ')} (gần nghĩa)`,
        );
      const cand = [...n.library, ...n.archive];
      if (!n.lock.length && cand.length && no)
        parts.push(
          `người duyệt chọn không tách (${no}) → không chờ ảnh kho, giữ hành động bằng chuyển động/pose`,
        );
      else if (!n.lock.length && cand.length && !kept)
        parts.push(
          `kho có ${cand.map((h) => `「${h.name}」${authorGloss(h.name).length ? ` (${authorGloss(h.name).slice(0, 3).join(', ')})` : ''}${h.extracted ? '' : ' chưa tách'}${h.template ? ' (dạng nhân vật)' : ''}`).join(', ')} → đã ghi đề xuất, chưa đưa lên hình được`,
        );
      if (!n.lock.length && n.builtin.length) parts.push(`hiệu ứng dựng sẵn: ${n.builtin.join(', ')}`);
      L.push(`- **${r.beat} · ${n.label}** — ${STATUS_VI[n.status]}: ${parts.join('; ') || 'không có gì'}`);
    }
  if (!L.length) return [];
  return [
    '',
    '### Tài nguyên theo truyện (từng beat)',
    '',
    'Trước khi đặt shot: thứ lời kể nhắc tới → thứ đưa lên hình được. **Không mượn đạo cụ khác nghĩa** (lưỡi gió làm phi tiêu, cá mập làm luồng nước): khi chỉ có "gần nghĩa" hoặc "chưa tách", dùng đồ gần nghĩa đã ghi hoặc hiệu ứng dựng sẵn, và giữ hành động bằng chuyển động/pose.',
    '',
    ...L,
  ];
}

/** Optional archive adapter: adds meta(id) {layers, top, version} from a PsdArchiveIndex's sqlite (read-only). */
export function withArchiveMeta(archive) {
  if (!archive?.db) return archive;
  const stmt = archive.db.prepare('SELECT layers, top_json, version FROM psd_struct WHERE id=?');
  return {
    search: (q, o) => archive.search(q, o),
    meta: (id) => {
      const r = stmt.get(id);
      return r ? { layers: r.layers ?? 0, top: r.top_json ?? '', version: r.version ?? 1 } : null;
    },
    count: () => archive.count?.() ?? null,
  };
}

/** The PSD archive index wrapped for read-only search, or null when this machine has none (CI, other machines). */
export async function openPsdArchive() {
  try {
    const { getPsdArchive } = await import('../../../assets/src/psd-archive.mjs');
    const a = getPsdArchive();
    return a.count() ? withArchiveMeta(a) : null;
  } catch {
    return null;
  }
}
