// Resource scout: for every action the story text asks for in one scene, list what can perform it before any shot is
// planned — poses/faces the locked cast really has, PSDs in the archive (extracted or not) and built-in effects.
// The director reads this table (and the human approves it with the shot list) instead of discovering gaps after a
// full apply → capture round.
//   node visual-editor/pipeline/resource-scout.mjs --series=… --episode=… --scene=S03
import { sceneInputs } from './scene-scope.mjs';
import { join } from 'node:path';
import { episodePaths, readJson, writeJson, writeText } from './common.mjs';
import { storyActions } from '../agent-runtime/ide-workflow.mjs';

const W = (src) => new RegExp(`(?<!\\p{L})(?:${src})(?!\\p{L})`, 'iu');

/** Vietnamese story wording → what can show it. poses/faces are Chinese layer names, archive are archive search terms. */
export const ACTION_LEXICON = [
  {
    label: 'chạy / lao tới',
    re: W(String.raw`chạy|lao(?:\s+thẳng|\s+tới|\s+vào)?|xông|phóng\s+tới`),
    poses: ['逃跑'],
    archive: ['疾跑', '奔跑'],
    builtin: ['motion dash-left/right', 'actionMark dash', 'lines speed-horiz', 'trail'],
  },
  {
    label: 'nhảy / bật lên cao',
    re: W(String.raw`nhảy|bật(?:\s+lên)?|vọt\s+lên|tung\s+người`),
    poses: ['高抬手'],
    archive: ['跳', '跳跃', '腾空'],
    builtin: ['actor.yOffset âm', 'actor.rotate', 'trail', 'motion drop-in'],
  },
  {
    label: 'đá',
    re: W(String.raw`đá|cú\s+đá|co\s+chân`),
    poses: [],
    archive: ['踢', '飞踢', '踢腿'],
    builtin: ['actor.rotate + 出拳 (tạm)', 'impact', 'hitstop'],
  },
  {
    label: 'đấm',
    re: W(String.raw`đấm|cú\s+đấm|nắm\s+đấm`),
    poses: ['出拳', '右手出拳', '举起拳头', '右手握拳'],
    archive: ['拳'],
    builtin: ['impact', 'hitstop'],
  },
  {
    label: 'chém / vung đao kiếm',
    re: W(String.raw`chém|vung(?:\s+ngang)?|đường\s+chém|bổ\s+xuống`),
    poses: [],
    archive: ['刀气', '剑气', '斩击', '刀光'],
    builtin: ['slashWave diagonal-slash/cross-slash', 'lines speed-horiz'],
  },
  {
    label: 'đao / kiếm (vũ khí)',
    re: W(String.raw`đao|kiếm|samehada|đại\s+đao`),
    poses: ['左手握东西', '双手拿东西'],
    archive: ['大刀', '刀', '剑', '武士刀'],
    builtin: [],
  },
  {
    label: 'kunai / phi tiêu',
    re: W(String.raw`kunai|phi\s+tiêu|shuriken`),
    poses: ['举起拳头', '出拳'],
    archive: ['苦无', '飞镖', '手里剑'],
    builtin: ['prop kunai (đã có)'],
  },
  {
    label: 'gạt / đỡ đòn',
    re: W(String.raw`gạt\s+đỡ|đỡ|chặn|gạt`),
    poses: ['举起拳头'],
    archive: ['格挡', '防御'],
    builtin: ['particles sparks', 'impact white', 'hitstop'],
  },
  {
    label: 'kết ấn / nhẫn thuật',
    re: W(String.raw`kết\s+ấn|nhẫn\s+thuật|độn|chi\s+thuật`),
    poses: ['结印'],
    archive: ['结印', '查克拉'],
    builtin: ['aura', 'cameraShake'],
  },
  {
    label: 'phân thân / khói',
    re: W(String.raw`ảnh\s+phân\s+thân|phân\s+thân\s+ra|khói|cái\s+bóng`),
    poses: [],
    archive: ['烟雾', '分身'],
    builtin: ['prop smokePoof', 'actionMark puff'],
  },
  { label: 'cá mập', re: W(String.raw`cá\s+mập`), poses: [], archive: ['鲨鱼', '鲨'], builtin: [] },
  {
    label: 'nước / thủy độn',
    re: W(String.raw`nước|thủy|suối|giọt|mưa`),
    poses: [],
    archive: ['水', '水花', '水之呼吸', '浪'],
    builtin: ['particles rain', 'backdrop speed-blue', 'aura cyan'],
  },
  {
    label: 'nổ / bùng',
    re: W(String.raw`nổ(?:\s+tung)?|bùng|vỡ\s+tung|rầm`),
    poses: [],
    archive: ['爆炸', '爆发', '气场爆发'],
    builtin: ['lottieFx burst', 'slashWave burst-ring', 'impactFrame', 'popText'],
  },
  {
    label: 'sấm chớp',
    re: W(String.raw`chớp|sét|sấm`),
    poses: [],
    archive: ['闪电', '雷电'],
    builtin: ['lightning', 'impactFrame bw', 'actor.silhouette'],
  },
  {
    label: 'nhào lộn / xoay người',
    re: W(String.raw`nhào\s+lộn|lộn\s+nhào|xoay\s+người|lăn`),
    poses: [],
    archive: ['翻滚', '空翻'],
    builtin: ['actor.rotate ±40', 'trail'],
  },
  {
    label: 'đáp đất / đứng vững',
    re: W(String.raw`đáp\s+đất|tiếp\s+đất|đứng\s+vững`),
    poses: ['站立', '双手叉腰'],
    archive: [],
    builtin: ['motion drop-in', 'particles dust', 'actionMark puff'],
  },
  {
    label: 'quát / hét',
    re: W(String.raw`quát|hét|gầm|thét|!`),
    faces: ['大喊', '怒骂', '发怒', '大吼'],
    poses: [],
    archive: [],
    builtin: ['speech variant shout', 'cameraShake'],
  },
  {
    label: 'khinh thường / cười nhạo',
    re: W(String.raw`coi\s+thường|khinh|trò\s+vặt|cười\s+nhạo`),
    faces: ['嫌弃', '鄙视', '冷笑', '恶魔笑', '阴险'],
    poses: ['双手抱胸', '手指向前', '指责'],
    archive: [],
    builtin: [],
  },
];

const castOfScene = (direction, castingLock) =>
  (direction?.cast?.length ? direction.cast : Object.keys(castingLock?.cast ?? {})).filter(
    (k) => castingLock?.cast?.[k],
  );

/**
 * One row per story action: matched needs, cast poses/faces that exist, archive candidates and built-in effects.
 * archive: a PsdArchiveIndex (or anything with search(q,{limit})); null skips the archive.
 */
export function scoutScene({ paths, sceneId, castingLock, direction = null, archive = null, perTerm = 3 }) {
  const cast = castOfScene(direction, castingLock);
  const actions = storyActions(paths, sceneId);
  const archiveCache = new Map();
  const findArchive = (term) => {
    if (!archive) return [];
    if (!archiveCache.has(term)) {
      let items = [];
      try {
        items = archive.search(term, { limit: perTerm }).items ?? [];
      } catch {
        items = [];
      }
      archiveCache.set(
        term,
        items.map((i) => ({
          id: i.id,
          name: i.name,
          type: i.type ?? i.guessedType,
          extracted: Boolean(i.extractedCatalogId),
          catalogId: i.extractedCatalogId ?? null,
          matched: [...(i.matchedPoses ?? []), ...(i.matchedFaces ?? [])],
        })),
      );
    }
    return archiveCache.get(term);
  };
  return actions.map((a) => {
    const needs = ACTION_LEXICON.filter((l) => l.re.test(a.text));
    const lower = a.text.toLowerCase();
    const named = cast.filter((who) =>
      [who, castingLock.cast[who].name, ...(castingLock.cast[who].names ?? [])].some(
        (n) => n && lower.includes(String(n).toLowerCase()),
      ),
    );
    const actors = named.length ? named : cast;
    const rows = needs.map((n) => {
      const castHits = [];
      for (const who of actors) {
        const inv = castingLock.cast[who].inventory ?? {};
        const poses = (n.poses ?? []).filter((p) =>
          (inv.poses ?? Object.keys(castingLock.cast[who].posePalette ?? {})).includes(p),
        );
        const faces = (n.faces ?? []).filter((f) =>
          (inv.faces ?? Object.keys(castingLock.cast[who].facePalette ?? {})).includes(f),
        );
        if (poses.length || faces.length) castHits.push({ who, poses, faces });
      }
      const archiveHits = [];
      const seen = new Set();
      for (const term of n.archive ?? [])
        for (const hit of findArchive(term))
          if (!seen.has(hit.id)) {
            seen.add(hit.id);
            archiveHits.push({ term, ...hit });
          }
      const status = castHits.length
        ? 'có-trong-cast'
        : archiveHits.some((h) => h.extracted)
          ? 'có-trong-thư-viện'
          : archiveHits.length
            ? 'có-trong-kho-cần-tách'
            : n.builtin?.length
              ? 'chỉ-hiệu-ứng-dựng-sẵn'
              : 'không-tìm-thấy';
      return {
        need: n.label,
        status,
        cast: castHits,
        archive: archiveHits.slice(0, 6),
        builtin: n.builtin ?? [],
      };
    });
    return { actionId: a.id, beat: a.beat, text: a.text, needs: rows };
  });
}

const STATUS_VI = {
  'có-trong-cast': '✅ cast có sẵn',
  'có-trong-thư-viện': '✅ thư viện',
  'có-trong-kho-cần-tách': '📦 trong kho, cần tách',
  'chỉ-hiệu-ứng-dựng-sẵn': '◐ chỉ hiệu ứng dựng sẵn',
  'không-tìm-thấy': '❌ không thấy',
};

export function renderScoutMarkdown(sceneId, rows) {
  const L = [
    `# Tài nguyên theo truyện · ${sceneId}`,
    '',
    'Mỗi động tác trong nguyên văn → thứ có thể diễn nó. Duyệt bảng này cùng shot list trước khi dựng.',
    '',
    '| Động tác | Cần | Trạng thái | Cast có | Kho PSD | Dựng sẵn |',
    '|---|---|---|---|---|---|',
  ];
  const cell = (s) =>
    String(s ?? '')
      .replace(/\|/g, '/')
      .replace(/\n/g, ' ');
  for (const r of rows) {
    if (!r.needs.length) {
      L.push(`| ${r.actionId} ${cell(r.text.slice(0, 60))} | — | (không có động tác vật lý nhận ra) | | | |`);
      continue;
    }
    r.needs.forEach((n, i) =>
      L.push(
        `| ${i ? '' : `${r.actionId} ${cell(r.text.slice(0, 60))}`} | ${n.need} | ${STATUS_VI[n.status]} | ${cell(n.cast.map((c) => `${c.who}: ${[...c.poses, ...c.faces].join(', ')}`).join('; '))} | ${cell(n.archive.map((h) => `${h.name}${h.extracted ? '' : ' (chưa tách)'}${h.matched.length ? ` [${h.matched.slice(0, 3).join(', ')}]` : ''}`).join('; '))} | ${cell(n.builtin.join(', '))} |`,
      ),
    );
  }
  const gaps = rows.flatMap((r) =>
    r.needs
      .filter((n) => n.status === 'không-tìm-thấy' || n.status === 'chỉ-hiệu-ứng-dựng-sẵn')
      .map((n) => `${r.actionId} ${n.need}`),
  );
  const toExtract = [
    ...new Map(
      rows
        .flatMap((r) =>
          r.needs
            .filter((n) => n.status === 'có-trong-kho-cần-tách')
            .flatMap((n) => n.archive.filter((h) => !h.extracted)),
        )
        .map((h) => [h.id, h]),
    ).values(),
  ];
  L.push(
    '',
    `**Cần tách từ kho (chờ người duyệt):** ${toExtract.length ? toExtract.map((h) => `${h.name} \`${h.id}\``).join(', ') : 'không'}`,
  );
  L.push('', `**Chỉ diễn được bằng hiệu ứng / chưa có:** ${gaps.length ? gaps.join('; ') : 'không'}`);
  return L.join('\n') + '\n';
}

export async function main({ flags }) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root });
  const castingLock = readJson(sceneInputs(paths, flags.scene).castingLock, null);
  if (!castingLock) throw Error('Chưa có casting-lock.json');
  const direction = readJson(join(paths.scenesDir, `${flags.scene}.json`), null);
  let archive = null;
  if (!flags['no-archive']) {
    const { getPsdArchive } = await import('../../../assets/src/psd-archive.mjs');
    archive = getPsdArchive();
  }
  const rows = scoutScene({ paths, sceneId: flags.scene, castingLock, direction, archive });
  writeJson(join(paths.scenesDir, `${flags.scene}.resources.json`), {
    version: 1,
    scene: flags.scene,
    generatedAt: new Date().toISOString(),
    actions: rows,
  });
  const md = renderScoutMarkdown(flags.scene, rows);
  writeText(join(paths.scenesDir, `${flags.scene}.resources.md`), md);
  return { rows, md };
}

if (process.argv[1] && import.meta.filename && process.argv[1].endsWith('resource-scout.mjs')) {
  const flags = Object.fromEntries(
    process.argv
      .slice(2)
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, ...v] = a.slice(2).split('=');
        return [k, v.length ? v.join('=') : true];
      }),
  );
  const { md } = await main({ flags });
  console.log(md);
}
