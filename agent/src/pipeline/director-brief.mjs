import {
  loadTranslations,
  locationStageFor,
  poseBlacklistFor,
  propMetaFor,
} from '../../../assets/src/semantic-catalog.mjs';
import { countMentions } from './stage2-casting.mjs';
import {
  precedingScenes,
  sceneCastFor,
  recommendCuts,
  MIN_CUT_SEC,
  MAX_CUT_SEC,
  MAX_CUT_FRAMES,
} from './direction-rules.mjs';
import { readJson, fail } from './common.mjs';
import { join } from 'node:path';
import { isFxProp, scenePropsFor, matchSceneProps } from './scene-props.mjs';
import { renderRecipeMenu } from './shot-recipes.mjs';
import { dslFieldLines, dslSampleDirection } from './dsl-spec.mjs';
import { menuText as ontologyMenuText } from '../ontology/index.mjs';
import { renderLessonsSection } from '../memory/lessons.mjs';
import { detectPhysicalActions } from './rule-guards.mjs';
import { renderStoryboardBriefSection } from './storyboard.mjs';
import { renderArcBriefSection } from './episode-arc.mjs';
import { authorLabel, authorNameOf } from './author-names.mjs';
import { renderResourceBrief } from './resource-resolver.mjs';
import { declinedKeys, standInKeys } from './resource-gate.mjs';
import { renderWorldStateBriefSection } from '../../../projects/src/production/world-state.mjs';
import { isDslStage } from './direction-dsl.mjs';

const cell = (text) =>
  String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ');
/** Full inventory names with their Vietnamese gloss, palette entries left out (already listed as suggestions). */
function inventoryLine(names, palette) {
  const tr = loadTranslations(),
    skip = new Set(Object.keys(palette ?? {}));
  return (
    names
      .filter((n) => !skip.has(n))
      .map((n) => {
        const vi = tr.get(n)?.vi?.[0];
        return vi ? `${n}=${vi}` : n;
      })
      .join(' · ') || '(như gợi ý)'
  );
}
const paletteLine = (palette = {}) =>
  Object.entries(palette)
    .map(([k, v]) => (k === v ? k : `${k} (${v})`))
    .join(' · ') || '—';

/** One-scene director brief: beats + real timing + recommended cuts, trimmed asset menu, rules and a JSON template. */
/** Locations worth listing for this scene: those the direction uses, else those the narration names, else all. */
export function sceneLocations({ direction, castingLock, text = '', previous = null }) {
  const all = Object.keys(castingLock.locations ?? {});
  const used = new Set();
  const add = (l) => {
    if (typeof l === 'string' && castingLock.locations?.[l]) used.add(l);
  };
  add(direction?.location);
  for (const b of direction?.beats ?? []) {
    add(b.location);
    for (const c of b.cuts ?? []) add(c.location);
  }
  if (used.size) return [...used];
  // Not directed yet: story continues where the previous scene ended, then places the narration names.
  const named = all.filter((k) => {
    const l = castingLock.locations[k];
    return countMentions(text, [k, l.name, ...(l.names ?? [])].filter(Boolean)) > 0;
  });
  const ordered = [
    ...new Set([...(previous && castingLock.locations?.[previous] ? [previous] : []), ...named]),
  ];
  return ordered.length ? ordered : all;
}

/** Location of the last cut of the scene before `sceneId` in this episode (null if none/undirected). */
export function previousSceneLocation(paths, sceneId) {
  const files = precedingScenes(paths, sceneId);
  for (let j = files.length - 1; j >= 0; j--) {
    const d = readJson(join(paths.scenesDir, `${files[j]}.json`), null);
    let loc = d?.location ?? null;
    for (const b of d?.beats ?? []) {
      loc = b.location ?? loc;
      for (const c of b.cuts ?? []) loc = c.location ?? loc;
    }
    if (typeof loc === 'string' && !loc.startsWith('<')) return loc;
  }
  return null;
}

/** Static director guide (§3 rules + §3b ontology menu). With default placeholders it is byte-identical for every scene,
 *  so providers can put it in the system instruction as a stable prefix (provider-side implicit prompt caching). */
/** 2b hints: jutsu effects (put in the cut of the technique, make them travel) apart from set objects, each with the
 *  cut-level syntax filled in with a real alias — a model that only sees alias names leaves effects off screen. */
export function renderScenePropHints(sceneProps) {
  if (!sceneProps.length)
    return ['- Không phát hiện đạo cụ đặc thù bắt buộc trong lời kể; tập trung bố cục & diễn xuất.'];
  const fx = sceneProps.filter(([k]) => isFxProp(k)),
    objects = sceneProps.filter(([k]) => !isFxProp(k));
  const out = [];
  if (fx.length) {
    const a = fx[0][0];
    out.push(
      `- **Hiệu ứng chiêu thức có sẵn (BẮT BUỘC đưa lên hình khi lời kể có chiêu đó):** ${fx.map(([k, p]) => `\`${k}\` (${p.assetName})`).join(', ')}.`,
      `  Đặt vào \`props\` của đúng cut chiêu thức xảy ra; cho bay về phía mục tiêu bằng \`motion\`, rồi gỡ ở cut sau bằng \`leaveProps\`:`,
      `  \`"props": [{ "id": "fx1", "prop": "${a}", "at": 700, "height": 360, "enter": "pop-in", "motion": { "type": "throw-right", "distance": 600, "spin": 0, "arcHeight": 0, "frames": 14 } }]\` · cut sau: \`"leaveProps": ["fx1"]\`.`,
      '  Va chạm giữa hai chiêu: thêm `impact`/`impactFrame`/`hitstop` ở cut chạm nhau. Particles hay ánh sáng chỉ là phụ, không thay được hiệu ứng chiêu thức.',
    );
  }
  if (objects.length)
    out.push(
      `- **Đồ vật liên quan (đặt gọn trong khung hoặc cắt cận \`dof: "strong"\`, KHÔNG bỏ quên):** ${objects.map(([k, p]) => `\`${k}\` (${p.assetName})`).join(', ')} — trong cut: \`"props": [{ "prop": "${objects[0][0]}", "at": 900 }]\`.`,
    );
  return out;
}

export function renderDirectorGuide({
  sceneId = '<sceneId>',
  series = '<series>',
  episode = '<episode>',
  includeRecipes = false,
} = {}) {
  return [
    '',
    '## 3. Quy tắc',
    '',
    ...(includeRecipes ? [renderRecipeMenu(), ''] : []),
    `- \`scenes/${sceneId}.json\` là **JSON thuần**: không code, không vòng lặp, không \`repeat/repeats/loop\`; không tự gõ \`quote\`/\`frames\`/\`id\` (lấy từ story-beats và timing-lock). Khi sửa hãy ghi mới hoàn toàn file sạch, không để trùng khóa.`,
    '- **Trước khi dựng, viết `_understanding` ở đầu file** (2–4 câu, ≥ 60 ký tự, bằng lời của bạn): cảnh này kể gì, cảm xúc chính, ai đối đầu ai ở đâu, và điểm nào dễ hiểu sai. Thiếu thì `scene_apply` từ chối.',
    '- **Mỗi cut bắt buộc có `_intent`** ở đầu: ≥ 8 ký tự, ý đồ góc máy & cảm xúc thật, không để `<điền…>`, không trùng cut liền trước. Khóa `_` chỉ là ghi chú, bị bỏ khi ghép.',
    '- **Chỉ viết DSL dàn cảnh.** Chỗ đứng khai một lần ở `stage.blocking` (`"under:table"`/`"behind:table"` cho quan hệ với đạo cụ), chỉ đổi bằng `move`; cắt `wide → close` là máy quay tiến lại, người không nhảy chỗ. `on` nhận hai alias cho `two-shot`. Đích dưới 5 KB.',
    ...dslFieldLines({ recipeMenuShown: includeRecipes }),
    '- **Cú pháp DSL mở rộng:** `act.<who>.motion` nhận mảng nối bước có `at`/`frames`/`"stop"` (vd `[{type:"walk-in-left",frames:24,toX:900},{type:"stop",frames:8},{type:"nod",at:32}]`); `path` đặt quỹ đạo `[{x:400,y:960,at:0},{x:900,y:960,at:24}]` và `attach` hỗ trợ gắn lên đạo cụ `{"prop":"table","point":"top"}` hoặc 2 điểm neo `{"who":"a","points":["hand","hand2"],"grips":[0.15,0.85]}`; chiều sâu bật bằng `stage.placement:"depth"` kèm `blocking:{a:{at:"left",depth:"near"}}`/`stageDepth`/`move:{a:{to:"right",toDepth:0.7}}` hoặc recipe ≥ 3 người `with.staging:"depth"`; bật solver chống đè chữ bằng `stage.layout:"solve"`.',
    '- Chỉ chọn `pose`/`face` trong thực đơn ở mục 2 (ngoài thực đơn = cảnh báo cho Reviewer; trong `poseBlacklist`, hoặc có `face` ở nhân vật `omitFace` = lỗi chặn).',
    '- Không hai cut liền nhau trùng cấu hình; không giữ ≥ 3 cut liên tiếp dùng `shot: "wide"` tĩnh; cut > 3.5s phải có camera hoặc chuyển động (`act.<who>.motion`).',
    '- **Đạo cụ trong một cut:** `"props": [{ "id"?, "prop": "<alias>", "at": <x 0–1920>, "y"?, "height"?, "enter"?: "pop-in|fade-in|drop-in", "exit"?: "fade-out", "motion"?: "throw-right|throw-left|arc|float|spin" hoặc {"type":"throw-right","distance":600,"spin":0,"arcHeight":0,"frames":14} }]`. Hiệu ứng chiêu thức (lửa, nước, gió, đao khí, khói) cũng là đạo cụ: đặt vào cut chiêu xảy ra và cho bay bằng `motion`; gỡ bằng `leaveProps: ["<id>"]`.',
    '- Đặc tả đạo cụ bằng `on: "aliasDaoCu"`. Đạo cụ tạm thời có `id` đi theo đến khi khai `leaveProps`.',
    '- `ambientGrade` / `eyeCut` / `reactionCorner` / `focusRack` chỉ dùng đúng cao trào hoặc điểm phản ứng, không rải đều.',
    '- Beat có 1 câu `"…"` khai `speech` (`{"who":"alias","fromQuote":true}`); beat có ≥ 2 câu `"…"` **bắt buộc** gắn `speech: {"who":"…","text":"…"}` trên từng cut ứng với đúng người nói (không đặt `beat.speech.fromQuote` ở cấp beat); beat thuần lời dẫn **không** gắn `speech.fromQuote`.',
    '- **Diễn hành động thuần 2D trên sprite PSD gốc (CẤM vẽ tranh hành động AI)**: Mọi hành động (nhảy lao đi, đáp đất, bước đi, lùi, vọt tới) đều dựng trực tiếp trên sprite PSD gốc bằng `motion` (`leap-out-left/right`, `drop-in`, `walk-in-left/right`, `dash-left/right`, `run-left/right`, `recoil`) kết hợp `trail`, `lines`, `cameraShake`, `sfx`.',
    `- Chạy \`node visual-editor/pipeline/stage4-direct.mjs --series=${series} --episode=${episode} --scene=${sceneId}\` đến khi hết lỗi, rồi \`--tier1\`.`,
    '',
    '## 3b. Gia vị điện ảnh có sẵn (đừng để cảnh khô/tĩnh)',
    '',
    '- Cách viết: `cameraShake`: `true` hoặc `{"intensity":12,"frames":8}` · `cutTransition` có thể là `{"type":"shutter","sfx":"whoosh"}` · người nói tự nhép miệng theo `speech.who` · `bgm`/`ambience` bỏ trống nếu chỉ dùng thoại + SFX.',
    '- **Phối âm theo đoạn [E6]**: Nếu có dùng nhạc, `"bgm": [{"preset":"naruto-sorrow"},{"at":"b4.1","preset":"naruto-resolve"}]` — đổi nhạc chỉ ở chỗ truyện đổi cảm xúc (2–5 đoạn/cảnh); `ambience` viết cùng kiểu, đổi theo bối cảnh. Nếu người dùng muốn bản sạch chỉ thoại + SFX, bỏ hẳn `bgm` & `ambience`. Mỗi `sfx` phải gắn với một hành động thấy được; để mặc định âm lượng; không dùng âm thanh meme.',
    '- Thực đơn đầy đủ (sinh từ ontology — chỉ dùng đúng các tên này):',
    ontologyMenuText(),
    '',
  ];
}

/**
 * The few hard limits that cost the most guard rounds, first thing in the brief (the full detail stays in §2).
 * Short on purpose: a 250-line brief buries exactly these.
 */
export function renderHardLimits({ locations = [], castingLock, registry, seriesBible }) {
  const L = ['## ⛔ Giới hạn cứng — đọc trước khi viết', ''];
  for (const key of locations) {
    const loc = castingLock?.locations?.[key];
    if (!loc) continue;
    const stage = locationStageFor(loc.assetName, registry) ?? {};
    const x = Array.isArray(stage.walkableX) ? stage.walkableX.join('–') : '180–1740';
    L.push(
      `- Bối cảnh \`${key}\`: chân nhân vật chỉ được ở x ${x}${(stage.forbiddenZones ?? []).length ? `, tránh ${stage.forbiddenZones.map((z) => `${z.xMin}–${z.xMax}`).join(', ')}` : ''}.`,
    );
  }
  if (seriesBible?.forbiddenSfx?.length)
    L.push(`- SFX cấm: ${seriesBible.forbiddenSfx.map((s) => `\`${s}\``).join(', ')}.`);
  if (seriesBible?.audioPolicy?.mode)
    L.push(
      `- Âm thanh: ${seriesBible.audioPolicy.mode}${seriesBible.audioPolicy.note ? ` — ${seriesBible.audioPolicy.note}` : ''}.`,
    );
  L.push(
    '- Bong bóng kiểu phim Douyin (E8): **đủ nguyên** lời trong "…", hiện từng vế theo giọng đọc (mỗi lúc ≤ 3 dòng), không ghi tên người nói. Beat một người nói: `speech: {"who":"…","fromQuote":true}` ở **cấp beat** (bong bóng tự nối qua các cut). Beat ≥ 2 người nói: `speech.text` nguyên câu trên cut của từng người. Không viết cả `text` lẫn `chunks` (compiler bỏ `text`).',
    '- Đối thoại (C12): người nói quay về người nghe, người nghe quay về người nói — dùng `"faceTo": "<alias>"` thay `look` cố định (tự đổi khi có người đi sang phía bên kia).',
    '- Cùng bối cảnh, dời một người quá 220px phải dùng motion đi/chạy (`walk-in-*`, `step-in`, `dash-*`, `run-*`, `slide-in-*`, `leap-out-*`, `drop-in`); không "dịch chuyển tức thời".',
    '- Đứng yên cạnh nhau cách ≥ 160px và **cùng `depth`** (khác depth = khác cỡ, C11). `depth` đổi cả cỡ lẫn lớp vẽ (near trên mid trên far).',
    '- Giữ khung chính: cut cùng cỡ cảnh không để camera trôi quá 120px (C2); cận một người rồi trở về đúng khung chính.',
    '- Đạo cụ cố định đặt đúng bố trí hiện tại của bối cảnh (C10, mục "Bố trí bối cảnh hiện tại"); đổi phải khai `_setChange`.',
    '- Người rời cảnh mà còn đạo cụ gắn theo (`attach`) thì khai cả `exit` và `leaveProps`.',
    '- Trước khi apply: `--probe` (hoặc tool `scene_layout_probe`) đo thật ai che mặt ai, mặt ai bị cắt khung — đừng đoán thứ tự lớp.',
  );
  return L;
}

export function renderBrief({
  sceneId,
  episode,
  series,
  storyBeats,
  castingLock,
  timingLock,
  registry,
  direction,
  seriesBible,
  storyboard,
  episodeArc,
  reviewReport,
  ragContext,
  worldState = null,
  setLayout = [],
  lessons = [],
  previousLocation = null,
  previousCast = [],
  previousProps = [],
  previousExample = null,
  fps = 30,
  omitGuide = false,
  includeRecipes = false,
  resources = null,
  resourceDecisions = [],
}) {
  const scene = storyBeats.scenes.find((s) => s.id === sceneId);
  if (!scene)
    fail(
      `Không có cảnh "${sceneId}" trong story-beats.json (có: ${storyBeats.scenes.map((s) => s.id).join(', ')})`,
    );
  const text = scene.beats.map((b) => b.quote).join('\n');
  const aliases = Object.keys(castingLock.cast ?? {});
  // same set as the previous scene → whoever stood there is still on stage, named in this text or not
  const sameSet =
    previousLocation &&
    sceneLocations({ direction, castingLock, text, previous: previousLocation })[0] === previousLocation;
  const cast = [
    ...new Set([
      ...sceneCastFor({ text, castingLock, direction, previousCast }),
      ...(sameSet ? previousCast.filter((a) => castingLock.cast?.[a]) : []),
    ]),
  ];
  const shownCast = cast.length ? cast : aliases;
  const total = scene.beats.reduce((n, b) => n + (timingLock.beats?.[b.id]?.frames ?? 0), 0);
  const L = [
    `# Hồ sơ đạo diễn — ${sceneId}${scene.title ? ` · ${scene.title}` : ''}`,
    '',
    `Series \`${series}\` / \`${episode}\` · ${scene.beats.length} beat · tổng ${(total / fps).toFixed(1)}s (${total}f @${fps}fps). Giao cho **một** agent đạo diễn **duy nhất cảnh này**; chỉ sửa \`scenes/${sceneId}.json\`.`,
    '',
  ];
  L.push(
    ...renderHardLimits({
      locations: sceneLocations({ direction, castingLock, text, previous: previousLocation }),
      castingLock,
      registry,
      seriesBible,
    }),
    '',
  );
  if (lessons.length) L.push(...renderLessonsSection(lessons), '');
  if (reviewReport?.defects?.length) {
    L.push(
      '## 0. Phản hồi từ Reviewer Độc lập (cần vá trước khi apply lại)',
      '',
      `Phiên bản đánh giá: \`documentRevision=${reviewReport.documentRevision ?? '—'}\` · verdict: **${reviewReport.verdict ?? 'revise'}**`,
      '',
    );
    for (const d of reviewReport.defects) {
      L.push(`- **[${d.severity}][${d.ruleId}] \`${d.cutId}\`**: ${d.observed} → *Gợi ý sửa:* ${d.fixHint}`);
    }
    L.push('');
  }
  L.push(
    '## 1. Beat (nguyên văn không được sửa)',
    '',
    '| ref | Thời lượng | Audio | Cut khuyến nghị | Nguyên văn `quote` | Thoại "…" · speakerHint |',
    '|---|---:|---:|---:|---|---|',
  );
  const missing = [];
  for (const b of scene.beats) {
    const t = timingLock.beats?.[b.id];
    if (!t) {
      missing.push(b.id);
      L.push(`| ${b.id} | — | — | — | ${cell(b.quote)} | — |`);
      continue;
    }
    const rec = recommendCuts(t.frames, fps),
      quoted = (b.dialogue ?? []).filter((d) => d.quoted).map((d) => d.text);
    const actions = detectPhysicalActions(b.quote);
    L.push(
      `| ${b.id} | ${(t.frames / fps).toFixed(1)}s (${t.frames}f) | ${t.durationSec}s · ${t.audioFrames}f | ${rec.min === rec.max ? rec.min : `${rec.min}..${rec.max}`} | ${cell(b.quote)} | ${quoted.length ? cell(quoted.join(' ')) : '(lời dẫn)'}${b.speakerHint ? ` · **${cell(b.speakerHint)}**` : ''}${quoted.length >= 2 ? ` · ⚠ **${quoted.length} câu thoại — đặt speech riêng trên từng cut (\`who\` + \`text\`), KHÔNG dùng \`beat.speech.fromQuote\`**` : ''}${actions.length ? ` · 🎬 **hành động (${actions.join(', ')}):** dựng motion/SFX+cận cảnh hoặc \`clips\`/\`signatureFx\`, KHÔNG bỏ qua` : ''} |`,
    );
  }
  if (missing.length)
    L.push('', `> ⚠ Thiếu trong timing-lock: ${missing.join(', ')} — chạy stage3 trước khi đạo diễn.`);
  L.push(
    '',
    `Mỗi cut phải dài ${MIN_CUT_SEC}s–${MAX_CUT_SEC}s, tuyệt đối không quá ${MAX_CUT_FRAMES / fps}s (${MAX_CUT_FRAMES}f). Số cut = cột "Cut khuyến nghị".`,
  );
  if (storyboard) L.push(...renderStoryboardBriefSection(storyboard));
  if (episodeArc) L.push(...renderArcBriefSection(sceneId, episodeArc));
  const actionChecklist = [];
  for (const b of scene.beats) {
    let n = 0;
    const parts = (b.dialogue?.length ? b.dialogue : [{ text: b.quote ?? '', quoted: false }]).flatMap((d) =>
      d.quoted
        ? [String(d.text).trim()]
        : String(d.text)
            .split(/;|(?<=[.!?])\s+/)
            .map((t) => t.trim()),
    );
    for (const part of parts)
      if (part.replace(/[^\p{L}]/gu, '').length >= 10) actionChecklist.push(`- \`${b.id}.a${++n}\`: ${part}`);
  }
  if (actionChecklist.length >= 2) {
    L.push(
      '',
      '### 1a. Tình tiết bắt buộc phải thấy trên hình (Checklist đối chiếu khi review)',
      '',
      'Mỗi dòng dưới đây phải được diễn rõ ở một cut cụ thể (đúng chủ thể, hướng trước/sau, nhân quả với dòng liền sau):',
      '',
      ...actionChecklist,
    );
  }
  L.push('', '## 2. Thực đơn tài nguyên của cảnh', '', '### Nhân vật', '');
  const printedInventoryByAsset = new Map();
  for (const alias of shownCast) {
    const e = castingLock.cast[alias],
      bl = poseBlacklistFor(e.assetName, registry);
    const assetKey = `${e.asset ?? e.assetName ?? alias}|${Boolean(e.omitFace)}`;
    L.push(
      `- **\`${alias}\`** ${e.name ?? ''} — asset \`${e.assetName ?? e.asset}\`${e.faceStyle ? ` · kiểu mặt ${e.faceStyle}` : ''}`,
    );
    if (printedInventoryByAsset.has(assetKey)) {
      L.push(
        `  - *(dùng chung toàn bộ bảng pose & nét mặt như \`${printedInventoryByAsset.get(assetKey)}\` ở trên)*`,
      );
      continue;
    }
    printedInventoryByAsset.set(assetKey, alias);
    L.push(`  - pose gợi ý: ${paletteLine(e.posePalette)}`);
    if (e.inventory?.poses?.length)
      L.push(
        `  - **toàn bộ ${e.inventory.poses.length} pose có thật** (dùng được hết): ${inventoryLine(e.inventory.poses, e.posePalette)}`,
      );
    L.push(
      e.omitFace
        ? '  - face: **KHÔNG gán `face`** (omitFace: mặt nạ/không đè mặt lên đầu) — không dùng `face` cho nhân vật này'
        : `  - face gợi ý: ${paletteLine(e.facePalette)}`,
    );
    if (!e.omitFace && e.inventory?.faces?.length)
      L.push(
        `  - **toàn bộ ${e.inventory.faces.length} nét mặt có thật**: ${inventoryLine(e.inventory.faces, e.facePalette)}`,
      );
    if (bl.length) L.push(`  - ⛔ poseBlacklist: ${bl.join(', ')}`);
  }
  const wanted = sceneLocations({ direction, castingLock, text, previous: previousLocation });
  L.push('', '### Bối cảnh', '');
  for (const key of wanted) {
    const loc = castingLock.locations[key],
      stage = locationStageFor(loc.assetName, registry) ?? {};
    const x = Array.isArray(stage.walkableX)
      ? `walkableX [${stage.walkableX.join(', ')}]`
      : 'walkableX mặc định [180, 1740]';
    const zones = (stage.forbiddenZones ?? []).map((z) => `${z.label ?? 'cấm'} [${z.xMin}..${z.xMax}]`);
    L.push(
      `- **\`${key}\`** ${loc.assetName ?? loc.asset} · ${x}${stage.groundY !== undefined ? ` · groundY ${stage.groundY}` : ''}${zones.length ? ` · vùng cấm: ${zones.join(', ')}` : ''}`,
    );
  }
  const props = scenePropsFor({ text, castingLock, seriesBible, direction, previousProps });
  if (props.length)
    L.push(
      '',
      '### Đạo cụ',
      '',
      ...props.map(([k, p]) => {
        const pm = propMetaFor(p.assetName, registry);
        const author = authorLabel(p.asset);
        return `- \`${k}\` ${p.assetName ?? p.asset}${author && !String(p.assetName ?? '').includes(authorNameOf(p.asset)) ? ` · tên tác giả: ${author}` : ''}${pm ? ` · mặc định height ${pm.defaultHeight}, y ${pm.defaultY}${pm.note ? ` — ${pm.note}` : ''}` : ''}`;
      }),
    );
  if (resources?.length)
    L.push(
      ...renderResourceBrief(resources, {
        declined: declinedKeys(resourceDecisions ?? []),
        standIn: standInKeys(resourceDecisions ?? []),
      }),
    );
  const bindings = Object.entries(castingLock.speakerBindings ?? {});
  if (bindings.length)
    L.push(
      '',
      '### Nhân vật ngoài cast (speakerBindings)',
      '',
      ...bindings.map(
        ([who, b]) =>
          `- **${who}**: dùng \`speech: {"prop":"${b.prop}","title":"${who}","color":"#dc2626","text":"…"}\` trong \`${b.location ?? 'cảnh liên quan'}\``,
      ),
    );
  const sceneProps = matchSceneProps(text, castingLock, seriesBible);
  L.push(
    '',
    '## 2b. Đạo cụ gợi ý cho cảnh & Cổng yêu cầu ảnh GPT',
    '',
    ...renderScenePropHints(sceneProps),
    '- **Cổng yêu cầu ảnh GPT (chỉ 3 loại tài nguyên tĩnh — TUYỆT ĐỐI CẤM vẽ hành động AI):**\n' +
      '  1. **Sửa đè lên chính sprite PSD gốc** để thêm trang phục/phụ kiện (vd: đội nón lá / khoác áo tơi, giữ nguyên 100% tỷ lệ & nét chibi gốc).\n' +
      '  2. **Đạo cụ PNG nền trong suốt** (dây chuyền, ví cóc, bát xúc xắc…).\n' +
      '  3. **Nền bối cảnh tĩnh 1920×1080 KHÔNG có người**.\n' +
      '  **TUYỆT ĐỐI CẤM nhờ AI vẽ tranh hành động 16:9 có nhân vật hay tự bịa pose hành động từ đầu** (tránh cảm giác phim AI); nếu thiếu tài nguyên tĩnh hợp lệ thì **DỪNG trước khi `--apply`**, xuất Phiếu yêu cầu cho GPT tạo trước và cập nhật `casting-lock.json`.',
  );
  const charRulesAll = Object.entries(seriesBible?.characterRules ?? {});
  const matchedCharRules = charRulesAll.filter(([k]) =>
    shownCast.some((a) => a.toLowerCase().includes(k.toLowerCase())),
  );
  const shownCharRules = matchedCharRules.length ? matchedCharRules : charRulesAll;
  const hasBible = Boolean(
    seriesBible?.audioPolicy ||
    seriesBible?.forbiddenSfx?.length ||
    shownCharRules.length ||
    seriesBible?.rules?.length,
  );
  if (hasBible) {
    L.push('', `## 2c. Luật riêng của series (${series})`, '');
    if (seriesBible.audioPolicy?.note)
      L.push(`- **Âm thanh (${seriesBible.audioPolicy.mode ?? 'policy'}):** ${seriesBible.audioPolicy.note}`);
    if (seriesBible.forbiddenSfx?.length) {
      const sfxList = seriesBible.forbiddenSfx
        .map(
          (s) =>
            `\`${s}\`${seriesBible.forbiddenSfxNotes?.[s] ? ` (${seriesBible.forbiddenSfxNotes[s]})` : ''}`,
        )
        .join(', ');
      L.push(`- **SFX bị cấm:** ${sfxList}`);
    }
    for (const [k, rule] of shownCharRules) L.push(`- **Nhân vật \`${k}\`:** ${rule}`);
    for (const r of seriesBible.rules ?? []) L.push(`- ${r}`);
  }
  if (ragContext?.continuity?.length) {
    L.push('', '## 2d. Ký ức liên tập (Continuity RAG)', '');
    for (const item of ragContext.continuity) {
      L.push(
        `- **[${item.episode || item.category}${item.scene ? `/${item.scene}` : ''}] ${item.title}:** ${item.body}`,
      );
    }
  }
  if (ragContext?.creative?.length) {
    L.push('', '## 2e. Gợi ý đạo diễn từ bộ nhớ sáng tạo (Creative RAG)', '');
    for (const item of ragContext.creative) {
      const jsonHint =
        item.category === 'gold-snippet' && item.metadata?.snippet
          ? ` JSON mẫu: \`${JSON.stringify(item.metadata.snippet)}\``
          : '';
      L.push(`- **[${item.category}] ${item.title}:** ${item.body}${jsonHint}`);
    }
  }
  if (ragContext?.capability?.length) {
    L.push('', '## 2f. Công cụ & Animation gợi ý cho cảnh (Capability RAG)', '');
    for (const item of ragContext.capability) {
      L.push(`- **[${item.category}] ${item.title}** — ${item.body}`);
    }
  }
  if (setLayout.length) L.push('', ...setLayout);
  if (worldState?.sceneId)
    L.push(
      '',
      ...renderWorldStateBriefSection(worldState).trimEnd().split(/\r?\n/),
      '',
      '> Giữ liên tục với trạng thái trên (luật W1–W5): cùng bối cảnh thì giữ biến thể nhân vật, đạo cụ đang cầm, vị trí và chỗ đứng sau bàn; muốn đổi phải có lối vào, `exit`/`leaveProps` hoặc lời dẫn giải thích.',
    );
  const sampleCast = shownCast.slice(0, 2).map((who) => {
    const e = castingLock.cast?.[who] ?? {};
    const faces = e.omitFace ? [] : Object.keys(e.facePalette ?? {});
    return {
      who,
      pose: Object.keys(e.posePalette ?? {})[0],
      face: faces[0],
      faces,
      omitFace: Boolean(e.omitFace),
    };
  });
  const sample = dslSampleDirection({
    sceneId,
    planId: `${episode.toUpperCase()}-${sceneId}`,
    title: scene.title,
    location: wanted[0] ?? '<khóa bối cảnh>',
    beatIds: scene.beats.map((b) => b.id),
    cast: sampleCast,
  });
  if (!omitGuide) L.push(...renderDirectorGuide({ sceneId, series, episode, includeRecipes }));
  else
    L.push(
      '',
      '## 3. Quy tắc & thực đơn',
      '',
      '- Xem phần hướng dẫn cố định trong system instruction (quy tắc §3, thực đơn §3b sinh từ ontology).',
      '',
    );
  L.push(`## 4. Mẫu \`scenes/${sceneId}.json\``, '', '```json', JSON.stringify(sample, null, 2), '```', '');
  // only a staged scene is shown (previousSceneResources gives no other): its stage sets who stands where
  if (previousExample?.beat && previousExample.stage?.blocking && isDslStage(previousExample))
    L.push(
      `### Ví dụ ĐÚNG CHUẨN từ cảnh trước (${previousExample.scene}, đã qua guard)`,
      '',
      '- Cùng DSL như mẫu trên: `stage.blocking` đặt chỗ đứng, cut chỉ khai `on` và thay đổi `act`/`move`/`exit`. Giá trị trong `blocking` là VỊ TRÍ SÂN KHẤU (left, center-left, center, center-right, right) hoặc {at, depth}, KHÔNG phải alias.',
      '',
      '```json',
      JSON.stringify({ stage: previousExample.stage, beats: [previousExample.beat] }),
      '```',
      '',
    );
  return L.join('\n');
}
