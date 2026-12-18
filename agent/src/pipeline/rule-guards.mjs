// Auto-Guard checks derived from creative-memory rules (rule ids in [brackets]).
// Rules added after the ontology registry (B5, B7, C7, E2, E4, E5, E7, F1) take their severity from ontology/rules.json.
import { ruleSeverity } from '../ontology/index.mjs';
import { DEFAULT_STAGE, FRONT_PROP_Z } from '../../../studio/src/scene-compiler/constants.mjs';
import {
  CAMERA_DRIFT_SAME_SHOT_PX,
  CAMERA_JUMP_PX,
  cameraScreenX,
  eyeTraceJump,
  framedCamera,
  keepEyeTrace,
  lockedFraming,
} from '../../../studio/src/scene-compiler/camera.mjs';
import { extractQuotedDialogueSegments } from '../../../studio/src/composition/fx-presets.mjs';
import { motionEndX } from '../../../studio/src/scene-compiler/motions.mjs';
import { fxBudgetChecks } from './fx-budget.mjs';
import { cameraGrammarChecks } from './camera-grammar.mjs';
import { fxFamily, isFxProp, propsNamedIn } from './scene-props.mjs';
const CJK = /[㐀-鿿]/;
const camType = (c) => (typeof c.camera === 'string' ? c.camera : c.camera?.type);
const ZOOM_DIR = { 'push-in': 1, 'zoom-punch': 1, 'push-snap': 1, 'pull-out': -1 };
const locOf = (cut, beat, plan) => JSON.stringify(cut.location ?? beat.location ?? plan.location ?? null);

const sfxPresetsOf = (cut) => {
  const out = [];
  for (const item of Array.isArray(cut.sfx) ? cut.sfx : cut.sfx ? [cut.sfx] : []) {
    const p = typeof item === 'string' ? item : item?.preset;
    if (typeof p === 'string' && p.trim()) out.push(p.trim());
  }
  const tSfx = typeof cut.cutTransition === 'object' ? cut.cutTransition?.sfx : null;
  if (typeof tSfx === 'string' && tSfx.trim()) out.push(tSfx.trim());
  for (const a of cut.actors ?? []) {
    const eSfx = typeof a.enterSfx === 'string' ? a.enterSfx : a.enterSfx?.preset;
    if (typeof eSfx === 'string' && eSfx.trim()) out.push(eSfx.trim());
  }
  return out;
};

const PHYSICAL_ACTION_PATTERNS = [
  { label: 'kéo/mở khóa', re: /\b(?:kéo|mở)\s+khóa\b/i },
  { label: 'cởi/kéo áo', re: /\b(?:cởi|kéo|phanh)\s+áo\b/i },
  { label: 'siết/nắm chặt', re: /\b(?:siết|nắm)\s+chặt\b/i },
  { label: 'rút vũ khí/vật', re: /\brút\s+(?:kiếm|dao|kunai|vũ khí|phi tiêu|bùa|thẻ)\b/i },
  { label: 'xé rách', re: /\bxé\s+(?:toạc|rách|nát|giấy|lá thư)\b/i },
  { label: 'đập/vỗ mạnh', re: /\b(?:đập|vỗ)\s+(?:bàn|tay|cửa|tường)\b/i },
  { label: 'mở/đóng cửa', re: /\b(?:mở|đóng)\s+(?:sầm\s+)?cửa\b/i },
  { label: 'đòn đánh', re: /\b(?:tung\s+cú\s+đấm|tung\s+cước|đấm\s+mạnh|vung\s+tay|chém\s+ngang)\b/i },
  { label: 'kết ấn', re: /\bkết\s+ấn\b/i },
  { label: 'Sharingan/ảo thuật', re: /\b(?:sharingan|mangekyou|ảo\s+thuật)\b/i },
];

export function detectPhysicalActions(quote) {
  const q = String(quote ?? '');
  if (!q.trim()) return [];
  return PHYSICAL_ACTION_PATTERNS.filter((p) => p.re.test(q)).map((p) => p.label);
}

// Unicode-aware word boundary: JS word boundaries treat Vietnamese letters like đ/ơ as non-word characters.
const W = (src) => new RegExp(`(?<!\\p{L})(?:${src})(?!\\p{L})`, 'iu');
const REACTION_PATTERNS = [
  {
    label: 'giật mình/sững sờ',
    re: W(String.raw`giật\s+mình|sững\s+(?:sờ|người)|chết\s+lặng|bàng\s+hoàng|kinh\s+ngạc|sửng\s+sốt`),
  },
  { label: 'run rẩy/sợ', re: W(String.raw`run\s+rẩy|run\s+lên|sợ\s+hãi|hoảng\s+sợ|tái\s+mặt`) },
  { label: 'thở dài', re: W(String.raw`thở\s+dài`) },
  { label: 'gật/lắc/cúi đầu', re: W(String.raw`(?:gật|lắc|cúi)\s+đầu`) },
  { label: 'cau mày/nghiến răng', re: W(String.raw`cau\s+mày|nhíu\s+mày|nghiến\s+răng|mím\s+môi`) },
  {
    label: 'cười/khóc',
    re: W(String.raw`mỉm\s+cười|bật\s+cười|cười\s+khẩy|bật\s+khóc|rơi\s+nước\s+mắt|nức\s+nở`),
  },
  { label: 'ngơ ngác/bối rối', re: W(String.raw`ngơ\s+ngác|bối\s+rối|lúng\s+túng|đỏ\s+mặt`) },
];
export function detectReactions(quote) {
  const q = String(quote ?? '');
  return q.trim() ? REACTION_PATTERNS.filter((p) => p.re.test(q)).map((p) => p.label) : [];
}
const STRONG_ACTION_RE = W(
  String.raw`đánh|đấm|đá|chém|đâm|nổ|bùng|va|đập|sét|lửa|tấn\s+công|lao|tung|bắn|phóng|xé|vỡ|gầm|hét|thét|nhẫn\s+thuật|chiêu|chakra|sharingan|ảo\s+thuật|biến\s+mất|xuất\s+hiện|rực\s+sáng|sáng\s+rực|phát\s+sáng|lóe|chớp|bừng|đẩy\s+lùi|bùa|phong\s+ấn`,
);
const TABLE_RE = /bàn|quầy|table|desk|counter|桌|柜台|台/i;
const NAME_PREFIX_RE = /^\s*[\p{Lu}][\p{L}]{0,14}(?:\s[\p{Lu}][\p{L}]{0,14})?\s*[:：]\s*\S/u;
const QUOTE_RE = /["“”「」『』]/;
const HUD_RE = /[█▓▒░■□▰▱]|\b\d{1,3}\s?%|\b(?:HP|MP|EXP|LV|Lv)\b/;
const LOUD_TITLE_STYLES = new Set(['hero-title', 'faction-banner', 'chapter-flash']);
const GENERATED_SRC_RE =
  /(?:^|[\\/])(?:generated|ai[-_]?gen(?:erated)?|midjourney|dall-?e|sdxl|flux)(?:[\\/._-]|$)/i;
const clauseStops = (quote) => {
  const q = String(quote ?? ''),
    n = q.length,
    out = [];
  for (const m of q.matchAll(/[,.;:!?…—]+["”」』]?\s/g)) {
    const at = (m.index + m[0].length) / n;
    if (at > 0.08 && at < 0.92) out.push(at);
  }
  return out;
};
const xOf = (at) => (typeof at === 'number' ? at : DEFAULT_STAGE.slots[at]);

/** Guards for rules measurable from plan JSON that joined after the registry (severity from ontology). */
export function ontologyRuleChecks(plan, flat) {
  const errors = [],
    warnings = [];
  const emit = (code, msg) => (ruleSeverity(code) === 'error' ? errors : warnings).push(msg);
  const cutsByBeat = new Map();
  for (const item of flat) {
    if (!cutsByBeat.has(item.beat.id)) cutsByBeat.set(item.beat.id, []);
    cutsByBeat.get(item.beat.id).push(item);
  }
  for (const beat of plan.beats ?? []) {
    const items = cutsByBeat.get(beat.id) ?? [];
    // [B5] described reactions must be acted (faceSteps, emote, acting motion, face change, reaction corner, eye cut)
    const reactions = detectReactions(beat.quote);
    if (reactions.length && items.length) {
      const faces = new Set();
      let acted = false;
      for (const { cut } of items) {
        if (cut.reactionCorner || cut.eyeCut) acted = true;
        for (const a of cut.actors ?? []) {
          if (a.face) faces.add(`${a.who}|${a.face}`);
          if (a.faceSteps?.length || a.emote || a.motion) acted = true;
        }
      }
      const whoCount = new Set([...faces].map((f) => f.split('|')[0])).size;
      if (!acted && faces.size <= whoCount)
        emit(
          'B5',
          `beat ${beat.id}: [B5] lời kể có phản ứng "${reactions.join(', ')}" nhưng nhân vật không đổi mặt/tư thế — thêm faceSteps, emote hoặc motion diễn xuất (nod/shake/tremble/sigh/recoil/jump-shock)`,
        );
    }
    // [B7] cut points should land on a clause boundary of the narration
    const ratios = (beat.cuts ?? []).map((c) => c.ratio);
    if (
      ratios.length >= 2 &&
      ratios.every((r) => Number.isFinite(r)) &&
      String(beat.quote ?? '').length >= 40
    ) {
      const stops = clauseStops(beat.quote);
      if (stops.length) {
        const sum = ratios.reduce((a, b) => a + b, 0);
        let acc = 0;
        for (let i = 0; i < ratios.length - 1; i++) {
          acc += ratios[i] / sum;
          const nearest = Math.min(...stops.map((p) => Math.abs(p - acc)));
          if (nearest > 0.22)
            emit(
              'B7',
              `beat ${beat.id}[${i + 1}]: [B7] điểm cắt ở ${Math.round(acc * 100)}% lời đọc lệch xa mọi chỗ ngắt câu (${stops.map((p) => Math.round(p * 100) + '%').join(', ')}) — chỉnh ratio để hình bung đúng mệnh đề`,
            );
        }
      }
    }
    // [E2] big flashes/explosions need an action in the narration
    if (!detectPhysicalActions(beat.quote).length && !STRONG_ACTION_RE.test(String(beat.quote ?? ''))) {
      for (const { cut, label } of items) {
        const loud = [
          cut.impactFrame && 'impactFrame',
          cut.impact && 'impact',
          cut.flash && 'flash',
          cut.lightning && 'lightning',
        ].filter(Boolean);
        if (loud.length && String(beat.quote ?? '').trim())
          emit(
            'E2',
            `${label}: [E2] ${loud.join('+')} nhưng lời kể không có hành động mạnh — hiệu ứng phải gắn với một hành động thấy được, không nổ/chớp để tăng số`,
          );
      }
    }
    // [E4] bubbles only for quoted speech
    if (beat.quote !== undefined && !QUOTE_RE.test(String(beat.quote))) {
      for (const { cut, label } of items)
        if (cut.speech && (typeof cut.speech === 'object' ? cut.speech.text || cut.speech.fromQuote : true))
          emit(
            'E4',
            `${label}: [E4] bong bóng thoại trên beat thuần lời dẫn (không có "…") — lời dẫn để phụ đề classic`,
          );
    }
  }
  for (const { cut, label } of flat) {
    // [E4] no speaker name inside a bubble
    const text = typeof cut.speech === 'object' ? cut.speech?.text : undefined;
    if (typeof text === 'string' && NAME_PREFIX_RE.test(text))
      emit(
        'E4',
        `${label}: [E4] bong bóng ghi tên người nói "${text.slice(0, 24)}" — bỏ tên, đuôi bóng đã chỉ người nói`,
      );
    // [C7] a table/counter between camera and actors is a front layer (z >= FRONT_PROP_Z)
    for (const p of cut.props ?? []) {
      if (p.attach || !TABLE_RE.test(`${p.id ?? ''} ${p.prop ?? ''} ${p.item ?? ''}`)) continue;
      const px = xOf(p.at);
      if ((p.z ?? 0) >= FRONT_PROP_Z || !Number.isFinite(px)) continue;
      const near = (cut.actors ?? []).find(
        (a) => Number.isFinite(xOf(a.at)) && Math.abs(xOf(a.at) - px) < 360,
      );
      if (near)
        emit(
          'C7',
          `${label}: [C7] "${p.id ?? p.prop}" là bàn/quầy cạnh ${near.who} nhưng z=${p.z ?? 0} — đặt z ≥ ${FRONT_PROP_Z} để thành lớp trước, nhân vật đứng sau`,
        );
    }
    // [E5] system panels as picture, not fake HUD telemetry
    const panel = cut.panel;
    const panelText =
      typeof panel === 'string'
        ? panel
        : [panel?.title, panel?.text, ...(panel?.chunks ?? [])].filter(Boolean).join(' ');
    if (panelText && HUD_RE.test(panelText))
      emit(
        'E5',
        `${label}: [E5] bảng có thanh tiến độ/chỉ số kiểu HUD — minh họa bằng hình và hành động, chữ ngắn`,
      );
    // [E7] cinematic title type, not pill/neon
    if (cut.titleCard && LOUD_TITLE_STYLES.has(cut.titleCard.style ?? 'hero-title'))
      emit(
        'E7',
        `${label}: [E7] titleCard "${cut.titleCard.style ?? 'hero-title'}" là kiểu banner/neon — dùng cinema-title/cinema-tag hoặc soft-title/soft-tag`,
      );
    // [F1] generated media must be a tracked gap-filler, never the first choice
    for (const c of cut.clips ?? [])
      if (typeof c.src === 'string' && GENERATED_SRC_RE.test(c.src))
        emit(
          'F1',
          `${label}: [F1] clip "${c.src}" là ảnh/video tạo sinh — dùng kho PSD trước; nếu bắt buộc, phải có asset-request đã duyệt`,
        );
  }
  return { errors, warnings };
}

export function ruleChecks(
  plan,
  flat,
  groundY = 960,
  { seriesBible, locationNameOf, stageIR = null, actions = null } = {},
) {
  const errors = [],
    warnings = [];
  const forbiddenSfx = new Set(
    (seriesBible?.forbiddenSfx ?? []).map((s) => String(s).trim()).filter(Boolean),
  );
  const forbiddenNotes = seriesBible?.forbiddenSfxNotes ?? {};
  let prev = null,
    hook = false;
  for (const { beat, cut, label } of flat) {
    // [E3] text drawn in the picture must be Vietnamese
    for (const t of [
      cut.speech?.text,
      cut.reactionCorner?.label,
      typeof cut.sfxText === 'string' ? cut.sfxText : cut.sfxText?.text,
    ])
      if (t && CJK.test(t))
        errors.push(`${label}: [E3] chữ trong hình có ký tự Trung "${t.slice(0, 20)}" — Việt hóa`);
    // [E6] series-bible forbidden SFX
    if (forbiddenSfx.size) {
      for (const preset of sfxPresetsOf(cut)) {
        if (forbiddenSfx.has(preset)) {
          const note = forbiddenNotes[preset];
          errors.push(`${label}: [E6] SFX "${preset}" bị cấm trong series-bible${note ? ` (${note})` : ''}`);
        }
      }
    }
    // [B4] hook markers
    if (
      cut.mood === 'danger' ||
      cut.mood === 'tension' ||
      cut.impactFrame ||
      cut.cutTransition ||
      /^(MÓC|HOOK)/i.test(cut._intent ?? '')
    )
      hook = true;
    // [C4] [C5] props
    for (const p of cut.props ?? []) {
      const m = typeof p.motion === 'string' ? p.motion : p.motion?.type;
      if ((p.height ?? 0) >= 600 && (m === 'float' || m === 'spin'))
        warnings.push(
          `${label}: [C5] đạo cụ lớn "${p.id ?? p.prop}" có motion ${m} — vật/sinh vật lớn không được lắc`,
        );
      if (
        !p.attach &&
        !m &&
        typeof p.at === 'number' &&
        (p.y ?? groundY) < groundY - 180 &&
        (p.height ?? 280) < 500
      )
        for (const a of cut.actors ?? [])
          if (typeof a.at === 'number' && Math.abs(a.at - p.at) < 260) {
            warnings.push(
              `${label}: [C4] đạo cụ "${p.id ?? p.prop}" lơ lửng cạnh ${a.who} — dùng prop.attach {who, point}`,
            );
            break;
          }
    }
    // [D2] the same zoom move restarting in one location
    const dir = ZOOM_DIR[camType(cut)] ?? 0,
      loc = locOf(cut, beat, plan);
    if (dir && prev && prev.dir === dir && prev.loc === loc)
      warnings.push(
        `${label}: [D2] camera lại ${dir > 0 ? 'đẩy vào' : 'kéo ra'} như cut trước cùng bối cảnh — dễ thành zoom lặp; nối ngược chiều hoặc để "off"`,
      );
    prev = { dir, loc };
  }
  warnings.push(...cameraJumpChecks(plan, flat, { stageIR }));
  warnings.push(...stagingChecks(plan, flat, { stageIR }));
  {
    const d = dialogueChecks(plan, flat);
    errors.push(...d.errors);
    warnings.push(...d.warnings);
  }
  // [C1] a solo cut that hides cast already standing on this location
  const isDepthMode = plan.stage?.placement === 'depth';
  const hasDepthMove = (actor) => {
    if (Array.isArray(actor?.path) && actor.path.length >= 2) return true;
    const steps = Array.isArray(actor?.motion) ? actor.motion : actor?.motion ? [actor.motion] : [];
    return steps.some((m) => {
      if (m && typeof m === 'object' && m.toDepth !== undefined) return true;
      const t = typeof m === 'string' ? m : m?.type;
      return typeof t === 'string' && /^(walk-in|step-in|dash|run|slide-in|leap-out|drop-in)/.test(t);
    });
  };
  const stage = new Map(),
    sizes = new Map(),
    propH = new Map(),
    actorH = new Map(),
    shotLoc = new Map();
  let looping = 0,
    dressed = 0;
  for (const { beat, cut, label } of flat) {
    const loc = locOf(cut, beat, plan),
      who = (cut.actors ?? []).map((a) => a.who);
    if (!stage.has(loc)) stage.set(loc, new Set());
    const onStage = stage.get(loc);
    if (cut.solo && who.length && plan.persistStage) {
      const hidden = [...onStage].filter((w) => !who.includes(w));
      if (hidden.length)
        warnings.push(
          `${label}: [C1] cut solo làm ${hidden.join(', ')} biến mất khỏi bối cảnh đang đứng — dùng focus/angle thay vì solo`,
        );
    }
    if (!cut.solo) for (const w of who) onStage.add(w);
    // [C9] reactionCorner is for off-screen reactors, not actors already visible in the main frame
    if (cut.reactionCorner?.who) {
      const rcWho = cut.reactionCorner.who;
      const inMainFrame =
        who.includes(rcWho) || (Boolean(plan.persistStage) && !cut.solo && onStage.has(rcWho));
      if (inMainFrame) {
        warnings.push(
          `${label}: [C9] reactionCorner cho "${rcWho}" bị thừa vì nhân vật này đã hiện trong khung chính — chỉ dùng reactionCorner cho nhân vật ngoài khung (off-screen)`,
        );
      }
    }
    for (const w of [].concat(cut.leave ?? [])) onStage.delete(w);
    // [C2] shot sizes per location
    if (!cut.solo) {
      if (!sizes.has(loc)) sizes.set(loc, { set: new Set(), n: 0 });
      const z = sizes.get(loc);
      z.n++;
      z.set.add(cut.angle ? 'angle:' + cut.angle : (cut.shot ?? 'medium'));
    }
    // [C3] same prop, different size, same location, plain angle
    if (!cut.angle)
      for (const p of cut.props ?? []) {
        if (!p.id || p.height === undefined) continue;
        const k = loc + '|' + p.id,
          seen = propH.get(k);
        if (seen && Math.abs(seen.h - p.height) / seen.h > 0.08)
          warnings.push(
            `${label}: [C3] "${p.id}" đổi cỡ ${seen.h}→${p.height} so với ${seen.label} trong cùng bối cảnh — giữ cỡ, muốn to thì zoom cả khung`,
          );
        propH.set(k, { h: p.height, label });
      }
    // [C3] the same actor must keep one size in one location; only the camera changes the shot
    if (!cut.solo) {
      for (const a of cut.actors ?? []) {
        const sizeKey = `${a.height ?? 'auto'}/${a.scale ?? 1}`;
        const k = loc + '|' + a.who,
          v = `${sizeKey}/${a.depth ?? 'near'}`,
          seen = actorH.get(k);
        const curMove = hasDepthMove(a);
        const allowDepthShift =
          isDepthMode &&
          seen &&
          seen.sizeKey === sizeKey &&
          (beat.id !== seen.beatId || curMove || seen.hadMove);
        if (seen && seen.v !== v && !allowDepthShift)
          warnings.push(
            `${label}: [C3] "${a.who}" đổi cỡ/độ sâu ${seen.v}→${v} so với ${seen.label} trong cùng bối cảnh — giữ một cỡ, cận thì để máy zoom cả khung`,
          );
        actorH.set(k, { v, sizeKey, beatId: beat.id, hadMove: curMove, label });
      }
      if (who.length) {
        if (!shotLoc.has(loc)) shotLoc.set(loc, new Set());
        shotLoc.get(loc).add(cut.angle ?? cut.shot ?? 'medium');
      }
    }
    // [D4] [E1]
    if (
      (cut.actors ?? []).some((a) =>
        ['bob', 'float', 'breathe', 'talk', 'talk-excited'].includes(
          typeof a.motion === 'string' ? a.motion : a.motion?.type,
        ),
      )
    )
      looping++;
    if (cut.lighting || cut.particles || cut.foreground) dressed++;
  }
  if (plan.lockedStage !== true)
    for (const [loc, z] of shotLoc)
      if (z.size > 1)
        warnings.push(
          `[C3] bối cảnh ${loc} đổi cỡ khung giữa các cut khi chưa bật "lockedStage": true — chỉ nhân vật to/nhỏ còn nền đứng yên`,
        );
  for (const [loc, z] of sizes)
    if (z.n >= 5 && z.set.size === 1)
      warnings.push(
        `[C2] bối cảnh ${loc} có ${z.n} cut đều cùng cỡ cảnh "${[...z.set][0]}" — đổi toàn/trung/cận hoặc angle như máy quay thật`,
      );
  if (flat.length >= 6 && looping / flat.length > 0.3)
    warnings.push(
      `[D4] ${looping}/${flat.length} cut dùng chuyển động lặp (bob/float/breathe/talk) — dễ gây chóng mặt`,
    );
  if (flat.length >= 6 && dressed / flat.length > 0.7)
    warnings.push(
      `[E1] ${dressed}/${flat.length} cut phủ ánh sáng/hạt/tiền cảnh — để khoảng nửa số cut là nhịp sạch`,
    );
  if (flat.length >= 6 && !hook)
    warnings.push(
      '[B4] cảnh chưa có hook: thêm một cut lộ sự thật/hồi ức (mood danger/tension, cutTransition, impactFrame hoặc _intent bắt đầu "MÓC:")',
    );
  // [E6] sound follows the story and the place
  const sections = (v) => (Array.isArray(v) ? v.length : v ? 1 : 0);
  const isActiveAudio = (v) => {
    if (!v || v === 'off') return false;
    if (Array.isArray(v)) return v.some((x) => x && x.preset !== 'off');
    if (typeof v === 'object') return v.preset !== 'off';
    return true;
  };
  if (seriesBible?.audioPolicy?.mode === 'voice-sfx-only') {
    if (isActiveAudio(plan.bgm) || isActiveAudio(plan.ambience)) {
      warnings.push(`[E6] series-bible quy định chỉ dùng thoại + SFX (voice-sfx-only) — bỏ bgm/ambience`);
    }
  }
  if (flat.length >= 12) {
    if (seriesBible?.audioPolicy?.mode !== 'voice-sfx-only' && sections(plan.bgm) === 1)
      warnings.push(
        `[E6] ${flat.length} cut chỉ dùng 1 bản nhạc — chia "bgm" thành đoạn {at, preset} ở chỗ truyện đổi cảm xúc (hoặc bỏ hẳn nếu xuất bản chỉ thoại + SFX)`,
      );
    if (stage.size > 1 && sections(plan.ambience) === 1)
      warnings.push(`[E6] ${stage.size} bối cảnh nhưng ambience không đổi — chia "ambience" theo bối cảnh`);
    if (!flat.some((f) => f.cut.sfx)) warnings.push('[E6] cảnh không có tiếng động nào gắn với hành động');
  }
  // [A5-action-gap] physical actions described in beat quote should be staged or substituted cleanly
  const cutsByBeat = new Map();
  for (const item of flat) {
    if (!cutsByBeat.has(item.beat.id)) cutsByBeat.set(item.beat.id, []);
    cutsByBeat.get(item.beat.id).push(item.cut);
  }
  for (const beat of plan.beats ?? []) {
    const actions = detectPhysicalActions(beat.quote);
    if (!actions.length) continue;
    const cuts = cutsByBeat.get(beat.id) ?? [];
    const staged = cuts.some(
      (c) =>
        (c.actors ?? []).some((a) => a.motion || a.actionMark || a.emote) ||
        (c.props ?? []).length > 0 ||
        (c.clips ?? []).length > 0 ||
        Boolean(
          c.signatureFx ||
          c.eyeCut ||
          c.impact ||
          c.slashWave ||
          c.cameraShake ||
          c.shake ||
          c.lines ||
          c.impactFrame,
        ) ||
        Boolean(
          c.sfx &&
          (c.sfxText || c.popText || c.shot === 'close' || ['push-snap', 'zoom-punch'].includes(camType(c))),
        ),
    );
    if (!staged) {
      warnings.push(
        `beat ${beat.id}: [A5-action-gap] lời kể có hành động "${actions.join(', ')}" nhưng các cut đang tĩnh — bổ sung motion / SFX+popText / close-up hoặc chèn video/GIF vào cut.clips[] / signatureFx`,
      );
    }
  }
  const extra = ontologyRuleChecks(plan, flat);
  errors.push(...extra.errors);
  warnings.push(...extra.warnings);
  for (const msg of projectileChecks(plan, flat, groundY, { intentOf: (id) => actions?.[id] ?? null }))
    (ruleSeverity('C13') === 'error' ? errors : warnings).push(msg);
  for (const msg of actionPlanChecks(plan, flat, actions ?? {}))
    (ruleSeverity('C14') === 'error' ? errors : warnings).push(msg);
  {
    const fb = fxBudgetChecks(plan, flat, undefined, { locationNameOf });
    errors.push(...fb.errors);
    warnings.push(...fb.warnings);
  }
  warnings.push(...cameraGrammarChecks(plan, flat));
  return { errors, warnings };
}

export { CAMERA_JUMP_PX, CAMERA_DRIFT_SAME_SHOT_PX };

/** Half the body width of a standing figure, from its height (a 750px figure is ~240px wide at the shoulders). */
export const PROJECTILE_BODY_HALF_RATIO = 0.16;
/** How far the impact point may land from the target's centre and still read as a hit. */
export const PROJECTILE_LAND_TOLERANCE_PX = 220;
/** With a planned hit (storyboard action), the impact may stop at most this far in front of the target's body edge. */
export const PROJECTILE_SHORT_SLACK_PX = 20;
/** Impact points this far inside the frame edge count as on screen (beyond it the target may be off screen). */
const FRAME_MARGIN_PX = 60;
const THROWN = new Set(['throw-right', 'throw-left', 'arc']);
const bodyHalf = (h) => Math.round(PROJECTILE_BODY_HALF_RATIO * h);
/** Figure height as the compiler sets it (staging.mjs blockCut): authored height, else locked height or shot size, times depth. */
const figureHeight = (a, cut, plan) => {
  if (Number.isFinite(a.height)) return a.height;
  const S = DEFAULT_STAGE;
  const base = plan.lockedStage
    ? Math.round(S.shots.medium / 1.15)
    : (S.shots[cut.shot ?? 'medium'] ?? S.shots.medium);
  return Math.round(base * (S.depth[a.depth ?? 'near'] ?? 1) * (Number.isFinite(a.scale) ? a.scale : 1));
};

/**
 * Flight of a free prop in a cut, as the compiler draws it (motions.mjs applyPropMotion): start x, impact x and y,
 * direction. Only thrown motions (throw-right/throw-left/arc) and paths that travel sideways count.
 */
export function projectileFlight(p) {
  if (!p || p.attach) return null;
  if (Array.isArray(p.path) && p.path.length >= 2) {
    const a = p.path[0],
      b = p.path.at(-1);
    if (!Number.isFinite(a?.x) || !Number.isFinite(b?.x) || Math.abs(b.x - a.x) < 200) return null;
    const pts = p.path.filter((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y));
    const yAt = (x) => {
      for (let i = 1; i < pts.length; i++) {
        const [u, v] = [pts[i - 1], pts[i]];
        if ((x - u.x) * (x - v.x) <= 0 && u.x !== v.x) return u.y + ((v.y - u.y) * (x - u.x)) / (v.x - u.x);
      }
      return undefined;
    };
    return { startX: a.x, impactX: b.x, dir: Math.sign(b.x - a.x), y: a.y, impactY: b.y, yAt };
  }
  const spec = typeof p.motion === 'string' ? { type: p.motion } : p.motion;
  if (!spec || !THROWN.has(spec.type)) return null;
  const startX = xOf(p.at);
  if (!Number.isFinite(startX)) return null;
  const dir =
    spec.type === 'throw-left'
      ? -1
      : spec.type === 'throw-right'
        ? 1
        : (spec.toX ?? startX + 600) >= startX
          ? 1
          : -1;
  const dx = spec.toX !== undefined ? spec.toX - startX : dir * (spec.distance ?? 720);
  if (!dx) return null;
  const y0 = p.y,
    dy = spec.toY !== undefined && Number.isFinite(y0) ? spec.toY - y0 : 0,
    arcH = spec.arcHeight ?? 120;
  // the compiler's parabola (applyPropMotion): y = y0 + dy·t − 4·arc·t(1−t)
  const yAt = (x) => {
    const t = (x - startX) / dx;
    return Number.isFinite(y0) && t >= 0 && t <= 1 ? y0 + dy * t - 4 * arcH * t * (1 - t) : undefined;
  };
  return { startX, impactX: startX + dx, dir: Math.sign(dx), y: p.y, impactY: spec.toY ?? p.y, yAt };
}

/**
 * [C13] a thrown object (shuriken, kunai, fireball, water blast…) must read as thrown AT someone:
 *  - it starts in front of the thrower, not on top of anyone's body (it looks glued to the person, then pops off);
 *  - the thrower does not face away from the throw (explicit look / faceTo);
 *  - when someone stands in its path, it lands on that person: not short of them, not far through them, not over
 *    their head. A target that moves in the cut is hit where it starts (a dodge) or where it ends (tracking);
 *  - it does not stop in empty frame while the other people stand behind the thrower.
 * Someone the flight passes over on its way (its height at their x is above their head) is not in the way.
 * Two projectiles that meet head-on are a clash and are not judged against the people. Only people in the
 * projectile's depth plane count (a far-off bystander is not in the line of fire). Positions follow the stage like
 * the compiler: slots, "keep", persistStage cast, figure height per shot and depth, actor moves.
 */
/**
 * Walk the cuts with the stage as the compiler sees it: for each cut, who is present (listed, or carried by
 * persistStage), where they start and end (slots, "keep", numbers, paths, actor motions) and their figure height.
 */
export function walkStage(plan, flat, visit) {
  const slots = DEFAULT_STAGE.slots,
    stages = new Map();
  for (const item of flat) {
    const { beat, cut } = item;
    const loc = locOf(cut, beat, plan);
    if (!stages.has(loc)) stages.set(loc, new Map());
    const stage = stages.get(loc);
    const present = new Map();
    if (plan.persistStage && !cut.solo)
      for (const [who, e] of stage)
        present.set(who, {
          ...e,
          startX: e.x,
          endX: e.x,
          moving: false,
          h: figureHeight(e.actor, cut, plan),
        });
    for (const a of cut.actors ?? []) {
      const prev = stage.get(a.who);
      const pathed = Array.isArray(a.path) && a.path.length >= 2;
      const startX =
        pathed && Number.isFinite(a.path[0]?.x)
          ? a.path[0].x
          : typeof a.at === 'number'
            ? a.at
            : a.at === undefined || a.at === 'keep'
              ? (prev?.x ?? slots.center)
              : slots[a.at];
      if (!Number.isFinite(startX)) continue;
      const endX =
        pathed && Number.isFinite(a.path.at(-1)?.x)
          ? a.path.at(-1).x
          : motionEndX(startX, a.motion, a.flip ?? a.look === 'left', cut.frames ?? 60);
      present.set(a.who, {
        who: a.who,
        actor: a,
        depth: a.depth ?? 'near',
        h: figureHeight(a, cut, plan),
        startX,
        endX,
        moving: pathed || movesIn(a) || endX !== startX,
      });
      if (!cut.solo) stage.set(a.who, { who: a.who, actor: a, depth: a.depth ?? 'near', x: endX });
    }
    for (const w of [].concat(cut.leave ?? [])) stage.delete(w);
    visit({ ...item, present });
  }
}

export function projectileChecks(
  plan,
  flat,
  groundY = DEFAULT_STAGE.groundY,
  { landTolerance = PROJECTILE_LAND_TOLERANCE_PX, intentOf = () => null } = {},
) {
  const out = [];
  walkStage(plan, flat, ({ beat, cut, label, present }) => {
    if (!present.size) return;
    const intent = intentOf(beat.id);
    // the story says it misses (dodge, deflect, thrown short): the landing is not judged against the target
    const plannedMiss =
      intent && ['miss', 'blocked'].includes(intent.result ?? (intent.kind === 'dodge' ? 'miss' : null));
    // the story says it hits: landing in front of the target's body reads as a miss, so falling short is judged tightly
    const plannedHit =
      intent && ['projectile', 'jutsu'].includes(intent.kind) && (intent.result ?? 'hit') === 'hit';
    const flights = (cut.props ?? []).map((p) => ({ p, fl: projectileFlight(p) })).filter((f) => f.fl);
    // a head-on clash: two projectiles flying at each other whose impact points meet or cross
    const clash = new Set();
    for (const f of flights)
      for (const g of flights) {
        if (f === g || f.fl.dir === g.fl.dir) continue;
        const [r, l] = f.fl.dir > 0 ? [f.fl, g.fl] : [g.fl, f.fl];
        if (r.startX < l.startX && r.impactX >= l.impactX - landTolerance) {
          clash.add(f);
          clash.add(g);
        }
      }
    const pair = flights.filter((f) => clash.has(f));
    if (pair.length === 2) {
      const [r, l] = pair[0].fl.dir > 0 ? pair : [pair[1], pair[0]];
      const room = l.fl.startX - r.fl.startX,
        need = ((r.p.height ?? 0) + (l.p.height ?? 0)) / 2;
      if (room < need)
        out.push(
          `${label}: [C13] hai chiêu đối nhau rời tay đã chạm nhau (hai điểm xuất phát cách ${Math.round(room)}px, hai vật cỡ ~${Math.round(need)}px) — đặt hai người xa nhau hơn để hai luồng kịp bay`,
        );
    }
    for (const f of flights) {
      const { p, fl } = f;
      const name = p.id ?? p.prop;
      const plane = p.depth ?? 'near';
      const cast = [...present.values()].filter((a) => a.depth === plane);
      if (!cast.length) continue;
      // 1. the start must not sit on anyone's body (ignored when it starts above the heads, e.g. falling from the sky)
      for (const a of cast) {
        if (a.moving) continue;
        const half = bodyHalf(a.h);
        const above = Number.isFinite(fl.y) && fl.y < groundY - a.h;
        if (!above && Math.abs(fl.startX - a.startX) < half) {
          const fixX = Math.round(a.startX + fl.dir * (half + 40));
          out.push(
            `${label}: [C13] vật bay "${name}" xuất phát ở x=${Math.round(fl.startX)} đè lên người ${a.who} (x=${Math.round(a.startX)}) — đặt "at" ra trước người ném theo hướng bay (≈ ${fixX}) để vật rời tay chứ không mọc từ thân`,
          );
          break;
        }
      }
      // 2. thrower = nearest person behind the start (or overlapping it); everyone else is a possible target
      const behind = cast
        .filter((a) => (fl.startX - a.startX) * fl.dir >= -bodyHalf(a.h))
        .sort((a, b) => Math.abs(fl.startX - a.startX) - Math.abs(fl.startX - b.startX));
      const thrower = behind[0] ?? null;
      if (thrower && Math.abs(fl.startX - thrower.startX) < 600) {
        const fa = thrower.actor,
          mark = fa.faceTo && present.get(fa.faceTo);
        const facing =
          fa.look === 'left'
            ? -1
            : fa.look === 'right'
              ? 1
              : mark
                ? Math.sign(mark.startX - thrower.startX)
                : 0;
        if (facing && facing !== fl.dir)
          out.push(
            `${label}: [C13] ${thrower.who} ném "${name}" về phía ${fl.dir > 0 ? 'phải' : 'trái'} nhưng đang quay mặt sang ${facing > 0 ? 'phải' : 'trái'}${fa.faceTo ? ` (faceTo ${fa.faceTo})` : ''} — cho người ném quay về hướng bay (look/faceTo theo đối thủ)`,
          );
      }
      // 3. what the story lets fly past (a miss, a blocked or dodged throw, a clash) must still not cut through a body:
      //    a standing body between the hand and where the object ends, the object below its head top, reads as a hit
      if (clash.has(f) || plannedMiss) {
        const along = (x) => (x - fl.startX) * fl.dir,
          endAt = along(fl.impactX);
        const meet = clash.has(f)
          ? Math.round(
              (fl.startX + (flights.find((g) => g !== f && clash.has(g))?.fl.startX ?? fl.impactX)) / 2,
            )
          : null;
        const stopAt = meet !== null ? along(meet) : endAt;
        const exempt = new Set([
          thrower?.who,
          ...(clash.has(f)
            ? []
            : intent?.kind === 'dodge'
              ? [intent.by]
              : intent?.result === 'blocked'
                ? [intent.target]
                : []),
        ]);
        for (const a of cast) {
          if (exempt.has(a.who) || a.moving) continue;
          const half = bodyHalf(a.h),
            d = along(a.startX);
          if (d + half <= 0 || d - half >= stopAt) continue;
          const y = fl.yAt?.(
            Math.min(Math.max(a.startX, Math.min(fl.startX, fl.impactX)), Math.max(fl.startX, fl.impactX)),
          );
          if (Number.isFinite(y) && y < groundY - a.h) continue; // prop y is its bottom edge: clear when the bottom passes above the head
          out.push(
            clash.has(f)
              ? `${label}: [C13] hai chiêu đối nhau nổ ngay trên người ${a.who} (x=${Math.round(a.startX)}, điểm gặp ≈ ${meet}) — dời ${a.who} ra khỏi giữa hai người, hoặc ra lớp sâu khác`
              : `${label}: [C13] vật bay "${name}" xuyên qua người ${a.who} (x=${Math.round(a.startX)}) dù truyện là ${intent?.kind === 'dodge' ? 'né' : intent?.result === 'blocked' ? 'đỡ' : 'trượt'} — cho vật vòng qua đầu (arcHeight), dời ${a.who} ra, hoặc đổi lớp sâu`,
          );
          break;
        }
        continue;
      }
      const others = cast.filter((a) => a !== thrower);
      // the storyboard names who should be hit: judge against that person (on any depth plane), and flag a body in between
      const want =
        plannedHit && intent.target && intent.target !== thrower?.who ? present.get(intent.target) : null;
      if (!others.length && !want) continue;
      const along = (x) => (x - fl.startX) * fl.dir;
      const passesOver = (a) => {
        const y = fl.yAt?.(a.startX);
        return (
          Number.isFinite(y) &&
          y < groundY - a.h &&
          Math.abs(fl.impactX - a.startX) > (want ? bodyHalf(a.h) : landTolerance)
        );
      };
      const ahead = others
        .filter((a) => (along(a.startX) > 0 || along(a.endX) > 0) && !passesOver(a))
        .sort(
          (a, b) =>
            Math.min(...[a.startX, a.endX].map(along).filter((v) => v > 0)) -
            Math.min(...[b.startX, b.endX].map(along).filter((v) => v > 0)),
        );
      if (
        want &&
        ahead[0] &&
        ahead[0] !== want &&
        ahead[0].depth === want.depth &&
        along(ahead[0].endX) < along(want.endX)
      ) {
        out.push(
          `${label}: [C13] vật bay "${name}" trúng nhầm ${ahead[0].who} (x=${Math.round(ahead[0].endX)}) đứng chắn trước ${want.who} (x=${Math.round(want.endX)}) — cho vật vòng qua đầu (arcHeight), dời người chắn ra, hoặc đổi lớp sâu`,
        );
        continue;
      }
      if (!ahead.length && !want) {
        const onScreen = fl.impactX > FRAME_MARGIN_PX && fl.impactX < 1920 - FRAME_MARGIN_PX;
        if (thrower && onScreen)
          out.push(
            `${label}: [C13] vật bay "${name}" của ${thrower.who} rơi vào khoảng trống ở x=${Math.round(fl.impactX)} trong khung, còn ${others.map((a) => `${a.who} x=${Math.round(a.endX)}`).join(', ')} ở phía sau lưng người ném — đổi hướng ném về phía đối thủ, hoặc cho vật bay ra khỏi khung nếu đích ở ngoài hình`,
          );
        continue;
      }
      const target = want ?? ahead[0];
      const spots = target.moving ? [target.startX, target.endX] : [target.endX];
      const miss = spots
        .map((x) => Math.round(along(fl.impactX) - along(x)))
        .sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      const aimX = Math.round(spots.at(-1));
      if (
        Math.abs(miss) > landTolerance ||
        (plannedHit && miss < -(bodyHalf(target.h) + PROJECTILE_SHORT_SLACK_PX))
      ) {
        const dist = Math.round(Math.abs(aimX - fl.startX));
        const how =
          miss < 0
            ? `rơi hụt trước ${target.who} ~${-miss}px`
            : `bay xuyên qua ${target.who} thêm ~${miss}px`;
        out.push(
          `${label}: [C13] vật bay "${name}" ${how} (điểm chạm x=${Math.round(fl.impactX)}, ${target.who} ở x=${spots.map(Math.round).join('→')}) — đặt "distance": ${dist} hoặc "toX": ${aimX} để trúng đối thủ; nếu truyện là né/ném trượt thì bỏ qua`,
        );
      } else if (Number.isFinite(fl.impactY) && fl.impactY < groundY - target.h - 20) {
        out.push(
          `${label}: [C13] vật bay "${name}" bay qua đầu ${target.who} (điểm chạm y=${Math.round(fl.impactY)}, đỉnh đầu ~${groundY - target.h}) — hạ "toY"/"y" xuống ngang thân (≈ ${Math.round(groundY - target.h * 0.45)}) nếu muốn trúng`,
        );
      }
    }
  });
  return out;
}

const EFFECT_KEYS = [
  'signatureFx',
  'clips',
  'lottieFx',
  'slashWave',
  'lightning',
  'impact',
  'impactFrame',
  'portalGlow',
  'swarm',
];
const CONSEQUENCE_KEYS = ['impact', 'impactFrame', 'cameraShake', 'hitstop', 'shake', 'popText', 'sfxText'];
const isRecoil = (a) => {
  const t = typeof a?.motion === 'string' ? a.motion : a?.motion?.type;
  return t === 'recoil' || t === 'tremble' || t === 'jump-shock' || ['shock', 'anger'].includes(a?.emote);
};

/**
 * [C14] An action beat of the storyboard's action plan ({kind, by, target, against, result}) is staged as planned:
 * the one who acts and the one acted on are on screen, a projectile flies from the thrower toward the target, a jutsu
 * shows an effect, a clash shows two attacks meeting with both sides on screen, a dodge moves the one dodging, a melee
 * closes the distance, and a hit shows its consequence (impact, flash, shake or a recoil).
 */
export function actionPlanChecks(plan, flat, actions = {}) {
  const out = [];
  if (!actions || !Object.keys(actions).length) return out;
  const byBeat = new Map();
  walkStage(plan, flat, (item) => {
    if (actions[item.beat.id])
      (byBeat.get(item.beat.id) ?? byBeat.set(item.beat.id, []).get(item.beat.id)).push(item);
  });
  for (const [ref, a] of Object.entries(actions)) {
    const items = byBeat.get(ref);
    if (!items?.length || !a?.kind) continue;
    const where = `beat ${ref}: [C14] kế hoạch "${a.kind}" (${a.by}${a.target ? ` → ${a.target}` : ''}${a.against ? ` ⚔ ${a.against}` : ''})`;
    const seen = (who) => items.some((it) => it.present.has(who));
    const result = a.result ?? (a.kind === 'clash' ? 'clash' : a.kind === 'dodge' ? 'miss' : 'hit');
    const missing = [a.by, a.target, a.against].filter((w) => w && !seen(w));
    if (missing.length) {
      out.push(
        `${where}: ${missing.join(', ')} không có mặt trong cut nào của beat — đưa vào actors (hoặc giữ trên sân khấu bằng persistStage) để khán giả thấy ai đánh ai`,
      );
      continue;
    }
    const flightsOf = (it) => (it.cut.props ?? []).map((p) => projectileFlight(p)).filter(Boolean);
    const posOf = (it, who) => it.present.get(who)?.startX;
    if (a.kind === 'projectile' || a.kind === 'dodge' || (a.kind === 'jutsu' && a.target)) {
      const [thrower, target] = a.kind === 'dodge' ? [a.target, a.by] : [a.by, a.target];
      const flying = items.filter((it) => flightsOf(it).length);
      if (!flying.length && a.kind !== 'jutsu')
        out.push(
          `${where}: không có vật bay nào (props có motion throw-*/arc hoặc path) — dùng recipe projectile_throw hoặc thêm vật bay từ ${thrower} tới ${target}`,
        );
      for (const it of flying) {
        const xt = posOf(it, thrower),
          xg = posOf(it, target);
        if (!Number.isFinite(xt) || !Number.isFinite(xg) || xt === xg) continue;
        if (flightsOf(it).every((fl) => fl.dir !== Math.sign(xg - xt)))
          out.push(
            `${it.label}: [C14] vật bay đi ngược hướng: ${thrower} (x=${Math.round(xt)}) nhắm ${target} (x=${Math.round(xg)}) nhưng vật bay về phía ${Math.sign(xg - xt) > 0 ? 'trái' : 'phải'}`,
          );
      }
      if (a.kind === 'dodge' && !items.some((it) => it.present.get(a.by)?.moving))
        out.push(
          `${where}: ${a.by} đứng yên suốt beat — né phải có di chuyển (dash-*/leap-out-*/path), vd recipe projectile_throw với result "dodge"`,
        );
    }
    if (
      a.kind === 'jutsu' &&
      !items.some((it) => (it.cut.props ?? []).length || EFFECT_KEYS.some((k) => it.cut[k]))
    )
      out.push(
        `${where}: không có hiệu ứng chiêu nào (props hiệu ứng, signatureFx, clips, lottieFx, slashWave, lightning, impact) — dùng recipe jutsu_cast`,
      );
    if (a.kind === 'clash') {
      const together = items.filter((it) => it.present.has(a.by) && it.present.has(a.against));
      const meet = together.some((it) => {
        const f = flightsOf(it);
        return (
          f.some((x) => f.some((y) => x.dir !== y.dir)) ||
          ((it.present.get(a.by).moving || it.present.get(a.against).moving) &&
            CONSEQUENCE_KEYS.some((k) => it.cut[k]))
        );
      });
      if (!together.length)
        out.push(
          `${where}: ${a.by} và ${a.against} không cùng khung trong cut nào — hai bên đối chiêu phải cùng thấy được (recipe jutsu_clash)`,
        );
      else if (!meet)
        out.push(
          `${where}: không thấy hai đòn gặp nhau (hai vật bay ngược chiều, hoặc lao vào nhau kèm impact) — dùng recipe jutsu_clash`,
        );
    }
    if (a.kind === 'melee') {
      const closes = items.some((it) => {
        const b = it.present.get(a.by),
          t = it.present.get(a.target);
        return b && t && b.moving && Math.abs(b.endX - t.startX) < Math.abs(b.startX - t.startX);
      });
      if (!closes && !items.some((it) => CONSEQUENCE_KEYS.some((k) => it.cut[k])))
        out.push(
          `${where}: ${a.by} không lao vào ${a.target} và không có va chạm — thêm motion dash-*/run-* về phía mục tiêu kèm impact`,
        );
    }
    if (
      result === 'hit' &&
      a.target &&
      a.kind !== 'dodge' &&
      !items.some(
        (it) =>
          CONSEQUENCE_KEYS.some((k) => it.cut[k]) ||
          isRecoil((it.cut.actors ?? []).find((x) => x.who === a.target)),
      )
    ) {
      out.push(
        `${where}: kế hoạch là trúng nhưng beat không có hậu quả (impact/impactFrame/cameraShake hoặc ${a.target} bật lùi/giật mình) — khán giả tắt tiếng phải thấy đòn trúng`,
      );
    }
  }
  return out;
}

/**
 * [C16] Nobody walks, dashes or is knocked through someone standing on the same depth plane: an entrance, an exit, a
 * lunge or a knockback whose path crosses a still body reads as two sprites sliding through each other. Moving past on
 * another plane (depth near/mid/far) is fine.
 */
export function bodyPathChecks(plan, flat) {
  const out = [];
  walkStage(plan, flat, ({ cut, label, present }) => {
    const still = [...present.values()].filter((p) => !p.moving);
    for (const m of present.values()) {
      if (!m.moving) continue;
      const spec =
        typeof m.actor?.motion === 'string'
          ? { type: m.actor.motion }
          : Array.isArray(m.actor?.motion)
            ? null
            : m.actor?.motion;
      // walk-in-<side> without toX slides in from that side over `distance` and ends on the mark
      const entering = spec && /^walk-in-(left|right)$/.test(spec.type) && !Number.isFinite(spec.toX);
      const from = entering
        ? m.startX + (spec.type === 'walk-in-left' ? -1 : 1) * (spec.distance ?? 340)
        : m.startX;
      const to = entering ? m.startX : m.endX;
      const lo = Math.min(from, to),
        hi = Math.max(from, to);
      for (const p of still) {
        if (p.who === m.who || (p.depth ?? 'near') !== (m.depth ?? 'near')) continue;
        if (p.startX > lo + 20 && p.startX < hi - 20)
          out.push(
            `${label}: [C16] ${m.who} ${entering ? 'đi vào' : 'di chuyển'} từ x=${Math.round(from)} tới x=${Math.round(to)} xuyên qua ${p.who} đứng yên ở x=${Math.round(p.startX)} — đổi lối (bên kia khung), dừng trước ${p.who}, hoặc đưa một người ra lớp sâu khác`,
          );
      }
    }
  });
  return out;
}

/**
 * [C15] What a beat's narration names (a prop or effect of the casting lock), or what its storyboard lists in `shows`,
 * is seen in that beat: placed in one of its cuts, held (prop.attach), or already standing on the same set
 * (persistStage). An effect counts as seen when any effect of its family is in the beat (A5 checks techniques strictly).
 */
export function mentionedPropChecks(plan, flat, { castingLock, seriesBible = {}, shows = {} } = {}) {
  const props = castingLock?.props ?? {};
  if (!Object.keys(props).length) return [];
  const aliasOf = new Map(Object.entries(props).map(([k, p]) => [p.asset ?? k, k]));
  const alias = (id) => aliasOf.get(id) ?? id;
  const onSet = new Map(),
    out = [],
    byBeat = new Map();
  for (const { beat, cut } of flat) {
    if (!byBeat.has(beat)) byBeat.set(beat, []);
    byBeat.get(beat).push(cut);
  }
  for (const [beat, cuts] of byBeat) {
    const seen = new Set();
    for (const cut of cuts) {
      const loc = locOf(cut, beat, plan);
      if (!onSet.has(loc)) onSet.set(loc, new Set());
      if (plan.persistStage) for (const a of onSet.get(loc)) seen.add(a);
      for (const p of cut.props ?? []) {
        const a = alias(p.prop);
        seen.add(a);
        onSet.get(loc).add(a);
      }
    }
    const families = new Set([...seen].filter(isFxProp).map(fxFamily));
    const ref = beat.id ?? beat.ref;
    const named = propsNamedIn(beat.quote ?? '', castingLock, seriesBible);
    const listed = (shows[ref] ?? []).filter((a) => props[a]);
    for (const a of [...new Set([...named, ...listed])]) {
      if (seen.has(a) || (isFxProp(a) && families.has(fxFamily(a)))) continue;
      const why = named.includes(a) ? 'lời kể nhắc' : 'storyboard ghi phải thấy';
      out.push(
        `beat ${ref}: [C15] ${why} "${props[a].assetName ?? a}" (${a}) nhưng beat này không có nó trên hình — thêm vào props của cut lúc nó được nhắc (đồ cầm tay: prop.attach {who, point}; hiệu ứng: motion về phía mục tiêu)`,
      );
    }
  }
  return out;
}

export const MIN_ACTOR_GAP_PX = 160;

/**
 * [C2] Under lockedStage the cast stays put and the camera makes every shot size. When consecutive cuts on one location
 * move what the eye is on too far, everyone appears to change place on screen ("layer không được neo"). Mirrors the
 * compiler: its own lockedFraming over slot positions, the eye-trace anchoring it applies to an unmotivated cut
 * (keepEyeTrace) and the camera kept inside the set. Same size: warns when the frame slides; new size: when the subject
 * of the tighter shot jumps on screen and the compiler could not keep it near (subject at the edge of the set).
 */
export function cameraJumpChecks(
  plan,
  flat,
  { thresholdPx = CAMERA_JUMP_PX, sameShotPx = CAMERA_DRIFT_SAME_SHOT_PX, stageIR = null } = {},
) {
  if (plan?.lockedStage !== true || plan.stageContinuity) return [];
  const slots = DEFAULT_STAGE.slots,
    out = [],
    pos = new Map();
  // the compiler's own figure height (scene-compiler/staging.mjs lockedH × depth)
  const lockedH = DEFAULT_STAGE.actorHeight ?? Math.round(DEFAULT_STAGE.shots.medium / 1.15);
  const irByCut = new Map((stageIR?.cuts ?? []).map((c) => [`${c.beatId}:${c.cutIndex}`, c]));
  let prev = null;
  for (const { beat, cut, label, ci } of flat) {
    const loc = locOf(cut, beat, plan);
    if (!pos.has(loc)) pos.set(loc, new Map());
    const stage = pos.get(loc);
    for (const a of cut.actors ?? []) {
      const x =
        typeof a.at === 'number'
          ? a.at
          : (slots[a.at] ??
            (a.at === 'keep' ? stage.get(a.who)?.x : undefined) ??
            stage.get(a.who)?.x ??
            960);
      stage.set(a.who, {
        who: a.who,
        x,
        y: 960,
        h: a.height ?? Math.round(lockedH * (DEFAULT_STAGE.depth[a.depth ?? 'near'] ?? 1)),
        look: a.look,
      });
    }
    const present = (cut.actors ?? []).map((a) => stage.get(a.who)).filter(Boolean);
    const focus = cut.focus ? (Array.isArray(cut.focus) ? cut.focus : [cut.focus]) : [];
    const speechWho = typeof cut.speech === 'object' ? cut.speech?.who : undefined;
    const beatSpeechWho = typeof beat?.speech === 'object' ? beat.speech?.who : undefined;
    // the compiler frames a close on its focus, else on the speaker, else on the first actor listed
    const primary = cut.speaker ?? speechWho ?? beat?.speaker ?? beatSpeechWho ?? cut.actors?.[0]?.who;
    const shot = cut.shot ?? 'medium',
      angle = cut.angle ?? 'standard',
      closeUp = shot === 'close' || angle === 'reverse';
    const subject =
      focus.length > 1
        ? null
        : focus.length === 1
          ? focus[0]
          : (cut.speaker ?? speechWho ?? beat?.speaker ?? beatSpeechWho ?? (closeUp ? primary : null));
    const targets = present.filter((e) => (focus.length ? focus.includes(e.who) : e.who === primary));
    if (!present.length) {
      prev = null;
      continue;
    }
    const span = Math.max(...present.map((e) => e.x)) - Math.min(...present.map((e) => e.x));
    let fr = lockedFraming({ shot, angle, entities: present, targets });
    const angled = ['ots', 'reverse'].includes(cut.angle);
    const sameLoc = prev && prev.loc === loc;
    const switchedSubject = Boolean(prev?.subject && subject && prev.subject !== subject);
    const sameShot = prev?.shot === shot;
    const transition =
      cut.cutTransition ??
      ((ci ?? Number(/\[(\d+)\]/.exec(label ?? '')?.[1] ?? 0)) === 0 ? beat?.cutTransition : undefined);
    const reframe = angled || (sameLoc && (prev.angled || prev.solo)) || cut.solo || transition,
      fresh = !sameLoc || switchedSubject;
    const list = closeUp && targets.length ? targets : present;
    const { camera } = reframe
      ? { camera: framedCamera(fr) }
      : keepEyeTrace(fr, fresh ? null : prev.end, {
          sameShot,
          list,
          look: list.length === 1 ? list[0].look : undefined,
          others: present.filter((e) => !list.includes(e)),
        });
    // compiled: read what renders (camera at the cut's first and last frame, eye on the IR figures) instead of the estimate
    const cutIndex = cut.index ?? Number(/\[(\d+)\]/.exec(label ?? '')?.[1] ?? 0),
      ir = irByCut.get(`${beat?.id}:${cutIndex}`);
    const still = { x: 0, scale: 1 },
      irX =
        ir &&
        (closeUp ? ir.actors.filter((a) => list.some((e) => e.who === a.who)) : ir.actors).map((a) => a.x);
    const now = ir
      ? {
          start: ir.camera?.a ?? still,
          end: ir.camera?.b ?? still,
          X: irX.length ? (Math.max(...irX) + Math.min(...irX)) / 2 : fr.X,
        }
      : { start: camera, end: camera, X: fr.X };
    // shot/reverse-shot (ots, reverse) is meant to swap sides: not a jump
    if (sameLoc && !angled && !prev.angled) {
      const jump = eyeTraceJump(now.start, now.X, prev.end, sameShot);
      if (sameShot && jump > sameShotPx && jump <= thresholdPx)
        out.push(
          `${label}: [C2] camera trôi ~${jump}px giữa hai cut cùng cỡ ${shot} — cả nhóm trông như dạt sang một bên; giữ nguyên khung chính (cùng người ở hai mép khung) hoặc đổi hẳn cỡ cảnh`,
        );
      if (!switchedSubject && jump > thresholdPx) {
        // the usual cause: the subject of the tighter shot stands at the edge of the wider one, so no close can keep it there
        const tight = now.start.scale >= prev.end.scale,
          wide = tight ? prev.end : now.start,
          poi = tight ? now.X : prev.X;
        const who = tight ? subject : prev.subject,
          at = Math.round(cameraScreenX(wide, poi));
        const spread = tight ? prev.spread : span,
          wideCut = tight ? 'cut trước' : 'cut này';
        const edge = sameShot
          ? ''
          : who && (at < 300 || at > 1620)
            ? ` — ${who} đứng sát mép khung ${wideCut} (~${at}px/1920) nên khung chặt không giữ được chỗ; cho nhóm đứng gần nhau hơn hoặc lùi vào trong`
            : wide.scale > 1 && spread >= 800
              ? ` — khung trung ${wideCut} phải giữ cả nhóm đứng giãn ~${spread}px nên không giữ được chỗ người đang được cận; cho nhóm đứng gần nhau hơn hoặc dùng toàn cảnh`
              : '';
        out.push(
          `${label}: [C2] camera nhảy ngang ~${jump}px so với cut trước cùng bối cảnh (${prev.shot} → ${shot})${edge} — nhân vật trông như đổi chỗ; giữ khung chính, cận cùng một phía hoặc dùng cut trung gian`,
        );
      }
    }
    prev = {
      loc,
      end: { x: now.end.x, scale: now.end.scale, X: now.X },
      X: now.X,
      spread: span,
      shot,
      angled,
      subject,
      solo: Boolean(cut.solo),
    };
  }
  return out;
}

const MOVING = new Set([
  'dash-left',
  'dash-right',
  'run-left',
  'run-right',
  'slide-in-left',
  'slide-in-right',
  'leap-out-left',
  'leap-out-right',
  'drop-in',
  'walk-in-left',
  'walk-in-right',
  'step-in',
]);
const movesIn = (a) => {
  const t = typeof a.motion === 'string' ? a.motion : a.motion?.type;
  return MOVING.has(t) || Boolean(a.exit);
};
/**
 * [C11] staging on one set, from the direction alone (no render):
 *  - two people standing closer than MIN_ACTOR_GAP_PX overlap at medium framing (a figure is ~270px wide there);
 *  - two people side by side at different depth read as different sizes (one looks like a giant).
 * Moving actors are skipped: a pass-by is meant to be close for a moment.
 */
function actorPieceRect(piece, actor) {
  const w = piece?.w ?? actor?.pieces?.[0]?.w ?? Math.max(120, Math.round((actor?.h ?? 600) * 0.45));
  const h = actor?.h ?? 600;
  const x = piece?.x ?? actor?.x ?? 0;
  const y = actor?.y ?? 960;
  return { left: x - w / 2, top: y - h, width: w, height: h };
}

function rectOverlapRatio(front, back) {
  const x1 = Math.max(front.left, back.left);
  const y1 = Math.max(front.top, back.top);
  const x2 = Math.min(front.left + front.width, back.left + back.width);
  const y2 = Math.min(front.top + front.height, back.top + back.height);
  const area = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const backArea = back.width * back.height;
  return backArea > 0 ? area / backArea : 0;
}

function depthPairHasGeometryError(p, q, irCut) {
  const pIr = (irCut?.actors ?? []).find((a) => a.who === p.a.who);
  const qIr = (irCut?.actors ?? []).find((a) => a.who === q.a.who);
  if (!pIr || !qIr || (pIr.z ?? 0) === (qIr.z ?? 0)) return false;
  const [frontIr, frontPlan, backIr, backPlan] =
    (pIr.z ?? 0) > (qIr.z ?? 0) ? [pIr, p.a, qIr, q.a] : [qIr, q.a, pIr, p.a];

  // 1. Kiểm tra che hình theo từng đoạn pose có giao thời gian
  const fPieces = frontIr.pieces?.length
    ? frontIr.pieces
    : [{ x: frontIr.x, w: 200, from: irCut.from, to: irCut.to }];
  const bPieces = backIr.pieces?.length
    ? backIr.pieces
    : [{ x: backIr.x, w: 200, from: irCut.from, to: irCut.to }];
  for (const fp of fPieces) {
    for (const bp of bPieces) {
      if ((fp.from ?? 0) >= (bp.to ?? 1) || (bp.from ?? 0) >= (fp.to ?? 1)) continue;
      const fr = actorPieceRect(fp, frontIr);
      const br = actorPieceRect(bp, backIr);
      const upperThird = { left: br.left, top: br.top, width: br.width, height: br.height / 3 };
      if (rectOverlapRatio(fr, br) >= 0.25 || rectOverlapRatio(fr, upperThird) >= 0.25) return true;
    }
  }

  // 2. Đường chân và tỉ lệ (giữ ngoại lệ cho đội hình khai cả chiều cao lẫn yOffset)
  const bothAuthored =
    frontPlan.height !== undefined &&
    frontPlan.yOffset !== undefined &&
    backPlan.height !== undefined &&
    backPlan.yOffset !== undefined;
  if (!bothAuthored) {
    if ((backIr.y ?? 960) > (frontIr.y ?? 960) + 48) return true;
    if (
      frontPlan.height === undefined &&
      backPlan.height === undefined &&
      (backIr.h ?? 600) > (frontIr.h ?? 600) * 1.12
    )
      return true;
  }
  return false;
}

export function stagingChecks(plan, flat, { minGap = MIN_ACTOR_GAP_PX, stageIR = null } = {}) {
  const out = [],
    slots = DEFAULT_STAGE.slots,
    last = new Map();
  const isDepthMode = plan?.stage?.placement === 'depth';
  const irByCut = new Map((stageIR?.cuts ?? []).map((c) => [`${c.beatId}:${c.cutIndex}`, c]));
  for (const { beat, cut, label } of flat) {
    const loc = locOf(cut, beat, plan);
    const placed = (cut.actors ?? [])
      .map((a) => {
        const prev = last.get(loc + a.who);
        const x = typeof a.at === 'number' ? a.at : (slots[a.at] ?? prev);
        if (typeof x === 'number') last.set(loc + a.who, x);
        return { a, x, depth: a.depth ?? 'near' };
      })
      .filter((p) => typeof p.x === 'number' && !movesIn(p.a));
    placed.sort((p, q) => p.x - q.x);
    for (let i = 1; i < placed.length; i++) {
      const p = placed[i - 1],
        q = placed[i],
        gap = q.x - p.x;
      if (gap < minGap && p.depth === q.depth)
        out.push(
          `${label}: [C11] ${p.a.who} và ${q.a.who} đứng quá sát (${gap}px < ${minGap}) — ở khung trung hai người sẽ đè nhau; giãn ra hoặc cho một người đi tới/lùi bằng motion`,
        );
    }
    const irCut = isDepthMode ? irByCut.get(`${beat?.id}:${cut?.index ?? 0}`) : null;
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) {
        const p = placed[i],
          q = placed[j];
        if (Math.abs(q.x - p.x) < 450 && p.depth !== q.depth && !cut.angle) {
          if (isDepthMode && (!irCut || !depthPairHasGeometryError(p, q, irCut))) continue;
          out.push(
            `${label}: [C11] ${p.a.who} (depth ${p.depth}) và ${q.a.who} (depth ${q.depth}) đứng cạnh nhau nhưng khác độ sâu — trông như khác cỡ; cùng một mặt phẳng thì để cùng depth`,
          );
        }
      }
  }
  return out;
}

/** Words of a line for comparison: lowercase, no punctuation/quotes, NFC. */
const dialogueWords = (t) =>
  String(t ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
const speechOf = (c) =>
  c.speech === undefined || c.speech === null
    ? null
    : typeof c.speech === 'string'
      ? { text: c.speech }
      : c.speech;
const bubbleText = (sp, quoted) =>
  sp.fromQuote
    ? quoted.join(' ')
    : Array.isArray(sp.chunks) && sp.chunks.length
      ? sp.chunks.join(' ')
      : (sp.text ?? '');

/**
 * [E8] every quoted line is shown in full across the beat's bubbles (Douyin style: the bubble follows the voice,
 * clause by clause — `fromQuote: true` or `chunks`, never a shortened sentence).
 * [C12] in a dialogue cut the speaker faces the person spoken to and that person faces the speaker.
 * Partner = the speaker's `faceTo`, else the nearest other speaker of the scene (previous, then next).
 */
export function dialogueChecks(plan, flat) {
  const errors = [],
    warnings = [];
  const emit = (code, msg) => (ruleSeverity(code) === 'error' ? errors : warnings).push(msg);
  // E8 — completeness per beat
  const byBeat = new Map();
  for (const it of flat) {
    if (!byBeat.has(it.beat)) byBeat.set(it.beat, []);
    byBeat.get(it.beat).push(it);
  }
  for (const [beat, items] of byBeat) {
    const quoted = extractQuotedDialogueSegments(beat.quote)
      .filter((q) => q.quoted)
      .map((q) => q.text);
    if (!quoted.length) continue;
    const specs = [
      ...items.map((i) => speechOf(i.cut)).filter(Boolean),
      ...(speechOf(beat) ? [speechOf(beat)] : []),
    ];
    if (!specs.length) continue; // no bubble at all is a different choice (subtitle only), not a truncation
    for (const { cut, label } of items) {
      const sp = speechOf(cut);
      if (sp?.text && Array.isArray(sp.chunks) && sp.chunks.length)
        emit(
          'E8',
          `${label}: [E8] speech có cả "text" và "chunks" — compiler chỉ hiện "chunks", "text" bị bỏ mất; đưa cả câu vào "chunks" hoặc dùng "fromQuote": true`,
        );
    }
    const said = dialogueWords(specs.map((sp) => bubbleText(sp, quoted)).join(' '));
    const want = dialogueWords(quoted.join(' '));
    let j = 0;
    const missing = [];
    let run = [];
    for (const w of want) {
      let k = j;
      while (k < said.length && said[k] !== w) k++;
      if (k < said.length) {
        j = k + 1;
        if (run.length) {
          missing.push(run.join(' '));
          run = [];
        }
      } else run.push(w);
    }
    if (run.length) missing.push(run.join(' '));
    const lost = missing.reduce((n, m) => n + m.split(' ').length, 0);
    if (lost >= Math.max(2, Math.ceil(want.length * 0.05))) {
      emit(
        'E8',
        `beat ${beat.id}: [E8] bong bóng thiếu ${lost}/${want.length} chữ của lời thoại (thiếu: "${missing
          .slice(0, 2)
          .map((m) => (m.length > 60 ? m.slice(0, 60) + '…' : m))
          .join(
            '" · "',
          )}") — dùng "fromQuote": true để bong bóng chạy theo giọng đọc từng vế, hoặc tách đủ câu vào "chunks"; không rút gọn lời thoại`,
      );
    }
  }
  // C12 — mutual facing
  const slots = DEFAULT_STAGE.slots,
    lastX = new Map();
  const cuts = flat.map((it) => {
    const loc = locOf(it.cut, it.beat, plan);
    const pos = new Map();
    for (const a of it.cut.actors ?? []) {
      const x = typeof a.at === 'number' ? a.at : (slots[a.at] ?? lastX.get(loc + a.who));
      if (typeof x === 'number') {
        lastX.set(loc + a.who, x);
        pos.set(a.who, x);
      }
    }
    const sp = speechOf(it.cut) ?? (it.beat.cuts?.[0] === it.cut ? speechOf(it.beat) : null);
    const who = sp && !sp.prop ? (sp.who ?? sp.speaker ?? it.cut.speaker ?? null) : null;
    return { ...it, pos, who };
  });
  const dir = (a, pos) => {
    if (typeof a.flip === 'boolean' && !a.look && !a.faceTo) return 'flip';
    if (a.faceTo && pos.has(a.faceTo) && pos.has(a.who) && pos.get(a.faceTo) !== pos.get(a.who))
      return pos.get(a.faceTo) < pos.get(a.who) ? 'left' : 'right';
    return a.look ?? null;
  };
  for (let i = 0; i < cuts.length; i++) {
    const { cut, label, pos, who } = cuts[i];
    if (!who || cut.angle || !pos.has(who)) continue;
    const actor = (w) => (cut.actors ?? []).find((a) => a.who === w);
    const speaker = actor(who);
    let partner = speaker?.faceTo && pos.has(speaker.faceTo) ? speaker.faceTo : null;
    for (let d = 1; !partner && d < cuts.length; d++) {
      for (const k of [i - d, i + d]) {
        const o = cuts[k];
        if (!partner && o?.who && o.who !== who && pos.has(o.who)) partner = o.who;
      }
    }
    if (!partner || !speaker) continue;
    const listener = actor(partner);
    if (!listener || movesIn(speaker) || movesIn(listener)) continue;
    const sx = pos.get(who),
      lx = pos.get(partner);
    if (sx === lx) continue;
    const toL = lx < sx ? 'left' : 'right',
      toS = sx < lx ? 'left' : 'right';
    const ds = dir(speaker, pos),
      dl = dir(listener, pos);
    if (ds !== 'flip' && ds !== toL)
      emit(
        'C12',
        `${label}: [C12] ${who} đang nói với ${partner} (ở bên ${toL === 'left' ? 'trái' : 'phải'}) nhưng ${ds ? `nhìn sang ${ds === 'left' ? 'trái' : 'phải'}` : 'chưa xác định hướng'} — đặt "faceTo": "${partner}" (tự đổi khi ai đó đi qua phía bên kia)`,
      );
    if (dl !== 'flip' && dl !== toS)
      emit(
        'C12',
        `${label}: [C12] ${partner} đang nghe ${who} (ở bên ${toS === 'left' ? 'trái' : 'phải'}) nhưng ${dl ? `quay sang ${dl === 'left' ? 'trái' : 'phải'}` : 'chưa xác định hướng'} — đặt "faceTo": "${who}"`,
      );
  }
  return { errors, warnings };
}
