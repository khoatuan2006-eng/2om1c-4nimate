// Auto-Guard checks derived from creative-memory rules (rule ids in [brackets]).
// Rules added after the ontology registry (B5, B7, C7, E2, E4, E5, E7, F1) take their severity from ontology/rules.json.
import { ruleSeverity } from '../ontology/index.mjs';
import { DEFAULT_STAGE, FRONT_PROP_Z } from '../scene-compiler/constants.mjs';
const CJK = /[㐀-鿿]/;
const camType = c => typeof c.camera === 'string' ? c.camera : c.camera?.type;
const ZOOM_DIR = { 'push-in': 1, 'zoom-punch': 1, 'push-snap': 1, 'pull-out': -1 };
const locOf = (cut, beat, plan) => JSON.stringify(cut.location ?? beat.location ?? plan.location ?? null);

const sfxPresetsOf = cut => {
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
  return PHYSICAL_ACTION_PATTERNS.filter(p => p.re.test(q)).map(p => p.label);
}

// Unicode-aware word boundary: JS word boundaries treat Vietnamese letters like đ/ơ as non-word characters.
const W = src => new RegExp(`(?<!\\p{L})(?:${src})(?!\\p{L})`, 'iu');
const REACTION_PATTERNS = [
  { label: 'giật mình/sững sờ', re: W(String.raw`giật\s+mình|sững\s+(?:sờ|người)|chết\s+lặng|bàng\s+hoàng|kinh\s+ngạc|sửng\s+sốt`) },
  { label: 'run rẩy/sợ', re: W(String.raw`run\s+rẩy|run\s+lên|sợ\s+hãi|hoảng\s+sợ|tái\s+mặt`) },
  { label: 'thở dài', re: W(String.raw`thở\s+dài`) },
  { label: 'gật/lắc/cúi đầu', re: W(String.raw`(?:gật|lắc|cúi)\s+đầu`) },
  { label: 'cau mày/nghiến răng', re: W(String.raw`cau\s+mày|nhíu\s+mày|nghiến\s+răng|mím\s+môi`) },
  { label: 'cười/khóc', re: W(String.raw`mỉm\s+cười|bật\s+cười|cười\s+khẩy|bật\s+khóc|rơi\s+nước\s+mắt|nức\s+nở`) },
  { label: 'ngơ ngác/bối rối', re: W(String.raw`ngơ\s+ngác|bối\s+rối|lúng\s+túng|đỏ\s+mặt`) },
];
export function detectReactions(quote) {
  const q = String(quote ?? '');
  return q.trim() ? REACTION_PATTERNS.filter(p => p.re.test(q)).map(p => p.label) : [];
}
const STRONG_ACTION_RE = W(String.raw`đánh|đấm|đá|chém|đâm|nổ|bùng|va|đập|sét|lửa|tấn\s+công|lao|tung|bắn|phóng|xé|vỡ|gầm|hét|thét|nhẫn\s+thuật|chiêu|chakra|sharingan|ảo\s+thuật|biến\s+mất|xuất\s+hiện|rực\s+sáng|sáng\s+rực|phát\s+sáng|lóe|chớp|bừng|đẩy\s+lùi|bùa|phong\s+ấn`);
const TABLE_RE = /bàn|quầy|table|desk|counter|桌|柜台|台/i;
const NAME_PREFIX_RE = /^\s*[\p{Lu}][\p{L}]{0,14}(?:\s[\p{Lu}][\p{L}]{0,14})?\s*[:：]\s*\S/u;
const QUOTE_RE = /["“”「」『』]/;
const HUD_RE = /[█▓▒░■□▰▱]|\b\d{1,3}\s?%|\b(?:HP|MP|EXP|LV|Lv)\b/;
const LOUD_TITLE_STYLES = new Set(['hero-title', 'faction-banner', 'chapter-flash']);
const GENERATED_SRC_RE = /(?:^|[\\/])(?:generated|ai[-_]?gen(?:erated)?|midjourney|dall-?e|sdxl|flux)(?:[\\/._-]|$)/i;
const clauseStops = quote => {
  const q = String(quote ?? ''), n = q.length, out = [];
  for (const m of q.matchAll(/[,.;:!?…—]+["”」』]?\s/g)) { const at = (m.index + m[0].length) / n; if (at > 0.08 && at < 0.92) out.push(at); }
  return out;
};
const xOf = at => typeof at === 'number' ? at : DEFAULT_STAGE.slots[at];

/** Guards for rules measurable from plan JSON that joined after the registry (severity from ontology). */
export function ontologyRuleChecks(plan, flat) {
  const errors = [], warnings = [];
  const emit = (code, msg) => (ruleSeverity(code) === 'error' ? errors : warnings).push(msg);
  const cutsByBeat = new Map();
  for (const item of flat) { if (!cutsByBeat.has(item.beat.id)) cutsByBeat.set(item.beat.id, []); cutsByBeat.get(item.beat.id).push(item); }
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
      const whoCount = new Set([...faces].map(f => f.split('|')[0])).size;
      if (!acted && faces.size <= whoCount) emit('B5', `beat ${beat.id}: [B5] lời kể có phản ứng "${reactions.join(', ')}" nhưng nhân vật không đổi mặt/tư thế — thêm faceSteps, emote hoặc motion diễn xuất (nod/shake/tremble/sigh/recoil/jump-shock)`);
    }
    // [B7] cut points should land on a clause boundary of the narration
    const ratios = (beat.cuts ?? []).map(c => c.ratio);
    if (ratios.length >= 2 && ratios.every(r => Number.isFinite(r)) && String(beat.quote ?? '').length >= 40) {
      const stops = clauseStops(beat.quote);
      if (stops.length) {
        const sum = ratios.reduce((a, b) => a + b, 0);
        let acc = 0;
        for (let i = 0; i < ratios.length - 1; i++) {
          acc += ratios[i] / sum;
          const nearest = Math.min(...stops.map(p => Math.abs(p - acc)));
          if (nearest > 0.22) emit('B7', `beat ${beat.id}[${i + 1}]: [B7] điểm cắt ở ${Math.round(acc * 100)}% lời đọc lệch xa mọi chỗ ngắt câu (${stops.map(p => Math.round(p * 100) + '%').join(', ')}) — chỉnh ratio để hình bung đúng mệnh đề`);
        }
      }
    }
    // [E2] big flashes/explosions need an action in the narration
    if (!detectPhysicalActions(beat.quote).length && !STRONG_ACTION_RE.test(String(beat.quote ?? ''))) {
      for (const { cut, label } of items) {
        const loud = [cut.impactFrame && 'impactFrame', cut.impact && 'impact', cut.flash && 'flash', cut.lightning && 'lightning'].filter(Boolean);
        if (loud.length && String(beat.quote ?? '').trim()) emit('E2', `${label}: [E2] ${loud.join('+')} nhưng lời kể không có hành động mạnh — hiệu ứng phải gắn với một hành động thấy được, không nổ/chớp để tăng số`);
      }
    }
    // [E4] bubbles only for quoted speech
    if (beat.quote !== undefined && !QUOTE_RE.test(String(beat.quote))) {
      for (const { cut, label } of items) if (cut.speech && (typeof cut.speech === 'object' ? (cut.speech.text || cut.speech.fromQuote) : true)) emit('E4', `${label}: [E4] bong bóng thoại trên beat thuần lời dẫn (không có "…") — lời dẫn để phụ đề classic`);
    }
  }
  for (const { cut, label } of flat) {
    // [E4] no speaker name inside a bubble
    const text = typeof cut.speech === 'object' ? cut.speech?.text : undefined;
    if (typeof text === 'string' && NAME_PREFIX_RE.test(text)) emit('E4', `${label}: [E4] bong bóng ghi tên người nói "${text.slice(0, 24)}" — bỏ tên, đuôi bóng đã chỉ người nói`);
    // [C7] a table/counter between camera and actors is a front layer (z >= FRONT_PROP_Z)
    for (const p of cut.props ?? []) {
      if (p.attach || !TABLE_RE.test(`${p.id ?? ''} ${p.prop ?? ''} ${p.item ?? ''}`)) continue;
      const px = xOf(p.at);
      if ((p.z ?? 0) >= FRONT_PROP_Z || !Number.isFinite(px)) continue;
      const near = (cut.actors ?? []).find(a => Number.isFinite(xOf(a.at)) && Math.abs(xOf(a.at) - px) < 360);
      if (near) emit('C7', `${label}: [C7] "${p.id ?? p.prop}" là bàn/quầy cạnh ${near.who} nhưng z=${p.z ?? 0} — đặt z ≥ ${FRONT_PROP_Z} để thành lớp trước, nhân vật đứng sau`);
    }
    // [E5] system panels as picture, not fake HUD telemetry
    const panel = cut.panel;
    const panelText = typeof panel === 'string' ? panel : [panel?.title, panel?.text, ...(panel?.chunks ?? [])].filter(Boolean).join(' ');
    if (panelText && HUD_RE.test(panelText)) emit('E5', `${label}: [E5] bảng có thanh tiến độ/chỉ số kiểu HUD — minh họa bằng hình và hành động, chữ ngắn`);
    // [E7] cinematic title type, not pill/neon
    if (cut.titleCard && LOUD_TITLE_STYLES.has(cut.titleCard.style ?? 'hero-title')) emit('E7', `${label}: [E7] titleCard "${cut.titleCard.style ?? 'hero-title'}" là kiểu banner/neon — dùng cinema-title/cinema-tag hoặc soft-title/soft-tag`);
    // [F1] generated media must be a tracked gap-filler, never the first choice
    for (const c of cut.clips ?? []) if (typeof c.src === 'string' && GENERATED_SRC_RE.test(c.src)) emit('F1', `${label}: [F1] clip "${c.src}" là ảnh/video tạo sinh — dùng kho PSD trước; nếu bắt buộc, phải có asset-request đã duyệt`);
  }
  return { errors, warnings };
}

export function ruleChecks(plan, flat, groundY = 960, { seriesBible } = {}) {
  const errors = [], warnings = [];
  const forbiddenSfx = new Set((seriesBible?.forbiddenSfx ?? []).map(s => String(s).trim()).filter(Boolean));
  const forbiddenNotes = seriesBible?.forbiddenSfxNotes ?? {};
  let prev = null, hook = false;
  for (const { beat, cut, label } of flat) {
    // [E3] text drawn in the picture must be Vietnamese
    for (const t of [cut.speech?.text, cut.reactionCorner?.label, typeof cut.sfxText === 'string' ? cut.sfxText : cut.sfxText?.text]) if (t && CJK.test(t)) errors.push(`${label}: [E3] chữ trong hình có ký tự Trung "${t.slice(0, 20)}" — Việt hóa`);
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
    if (cut.mood === 'danger' || cut.mood === 'tension' || cut.impactFrame || cut.cutTransition || /^(MÓC|HOOK)/i.test(cut._intent ?? '')) hook = true;
    // [C4] [C5] props
    for (const p of cut.props ?? []) {
      const m = typeof p.motion === 'string' ? p.motion : p.motion?.type;
      if ((p.height ?? 0) >= 600 && (m === 'float' || m === 'spin')) warnings.push(`${label}: [C5] đạo cụ lớn "${p.id ?? p.prop}" có motion ${m} — vật/sinh vật lớn không được lắc`);
      if (!p.attach && !m && typeof p.at === 'number' && (p.y ?? groundY) < groundY - 180 && (p.height ?? 280) < 500)
        for (const a of cut.actors ?? []) if (typeof a.at === 'number' && Math.abs(a.at - p.at) < 260) { warnings.push(`${label}: [C4] đạo cụ "${p.id ?? p.prop}" lơ lửng cạnh ${a.who} — dùng prop.attach {who, point}`); break; }
    }
    // [D2] the same zoom move restarting in one location
    const dir = ZOOM_DIR[camType(cut)] ?? 0, loc = locOf(cut, beat, plan);
    if (dir && prev && prev.dir === dir && prev.loc === loc) warnings.push(`${label}: [D2] camera lại ${dir > 0 ? 'đẩy vào' : 'kéo ra'} như cut trước cùng bối cảnh — dễ thành zoom lặp; nối ngược chiều hoặc để "off"`);
    prev = { dir, loc };
  }
  // [C1] a solo cut that hides cast already standing on this location
  const stage = new Map(), sizes = new Map(), propH = new Map(), actorH = new Map(), shotLoc = new Map();
  let looping = 0, dressed = 0;
  for (const { beat, cut, label } of flat) {
    const loc = locOf(cut, beat, plan), who = (cut.actors ?? []).map(a => a.who);
    if (!stage.has(loc)) stage.set(loc, new Set());
    const onStage = stage.get(loc);
    if (cut.solo && who.length && plan.persistStage) {
      const hidden = [...onStage].filter(w => !who.includes(w));
      if (hidden.length) warnings.push(`${label}: [C1] cut solo làm ${hidden.join(', ')} biến mất khỏi bối cảnh đang đứng — dùng focus/angle thay vì solo`);
    }
    if (!cut.solo) for (const w of who) onStage.add(w);
    // [C9] reactionCorner is for off-screen reactors, not actors already visible in the main frame
    if (cut.reactionCorner?.who) {
      const rcWho = cut.reactionCorner.who;
      const inMainFrame = who.includes(rcWho) || (Boolean(plan.persistStage) && !cut.solo && onStage.has(rcWho));
      if (inMainFrame) {
        warnings.push(`${label}: [C9] reactionCorner cho "${rcWho}" bị thừa vì nhân vật này đã hiện trong khung chính — chỉ dùng reactionCorner cho nhân vật ngoài khung (off-screen)`);
      }
    }
    for (const w of [].concat(cut.leave ?? [])) onStage.delete(w);
    // [C2] shot sizes per location
    if (!cut.solo) { if (!sizes.has(loc)) sizes.set(loc, { set: new Set(), n: 0 }); const z = sizes.get(loc); z.n++; z.set.add(cut.angle ? 'angle:' + cut.angle : cut.shot ?? 'medium'); }
    // [C3] same prop, different size, same location, plain angle
    if (!cut.angle) for (const p of cut.props ?? []) {
      if (!p.id || p.height === undefined) continue;
      const k = loc + '|' + p.id, seen = propH.get(k);
      if (seen && Math.abs(seen.h - p.height) / seen.h > 0.08) warnings.push(`${label}: [C3] "${p.id}" đổi cỡ ${seen.h}→${p.height} so với ${seen.label} trong cùng bối cảnh — giữ cỡ, muốn to thì zoom cả khung`);
      propH.set(k, { h: p.height, label });
    }
    // [C3] the same actor must keep one size in one location; only the camera changes the shot
    if (!cut.solo) {
      for (const a of cut.actors ?? []) {
        const k = loc + '|' + a.who, v = `${a.height ?? 'auto'}/${a.scale ?? 1}/${a.depth ?? 'near'}`, seen = actorH.get(k);
        if (seen && seen.v !== v) warnings.push(`${label}: [C3] "${a.who}" đổi cỡ/độ sâu ${seen.v}→${v} so với ${seen.label} trong cùng bối cảnh — giữ một cỡ, cận thì để máy zoom cả khung`);
        actorH.set(k, { v, label });
      }
      if (who.length) { if (!shotLoc.has(loc)) shotLoc.set(loc, new Set()); shotLoc.get(loc).add(cut.angle ?? cut.shot ?? 'medium'); }
    }
    // [D4] [E1]
    if ((cut.actors ?? []).some(a => ['bob', 'float', 'breathe', 'talk', 'talk-excited'].includes(typeof a.motion === 'string' ? a.motion : a.motion?.type))) looping++;
    if (cut.lighting || cut.particles || cut.foreground) dressed++;
  }
  if (plan.lockedStage !== true) for (const [loc, z] of shotLoc) if (z.size > 1) warnings.push(`[C3] bối cảnh ${loc} đổi cỡ khung giữa các cut khi chưa bật "lockedStage": true — chỉ nhân vật to/nhỏ còn nền đứng yên`);
  for (const [loc, z] of sizes) if (z.n >= 5 && z.set.size === 1) warnings.push(`[C2] bối cảnh ${loc} có ${z.n} cut đều cùng cỡ cảnh "${[...z.set][0]}" — đổi toàn/trung/cận hoặc angle như máy quay thật`);
  if (flat.length >= 6 && looping / flat.length > 0.3) warnings.push(`[D4] ${looping}/${flat.length} cut dùng chuyển động lặp (bob/float/breathe/talk) — dễ gây chóng mặt`);
  if (flat.length >= 6 && dressed / flat.length > 0.7) warnings.push(`[E1] ${dressed}/${flat.length} cut phủ ánh sáng/hạt/tiền cảnh — để khoảng nửa số cut là nhịp sạch`);
  if (flat.length >= 6 && !hook) warnings.push('[B4] cảnh chưa có hook: thêm một cut lộ sự thật/hồi ức (mood danger/tension, cutTransition, impactFrame hoặc _intent bắt đầu "MÓC:")');
  // [E6] sound follows the story and the place
  const sections = v => Array.isArray(v) ? v.length : v ? 1 : 0;
  const isActiveAudio = v => {
    if (!v || v === 'off') return false;
    if (Array.isArray(v)) return v.some(x => x && x.preset !== 'off');
    if (typeof v === 'object') return v.preset !== 'off';
    return true;
  };
  if (seriesBible?.audioPolicy?.mode === 'voice-sfx-only') {
    if (isActiveAudio(plan.bgm) || isActiveAudio(plan.ambience)) {
      warnings.push(`[E6] series-bible quy định chỉ dùng thoại + SFX (voice-sfx-only) — bỏ bgm/ambience`);
    }
  }
  if (flat.length >= 12) {
    if (seriesBible?.audioPolicy?.mode !== 'voice-sfx-only' && sections(plan.bgm) === 1) warnings.push(`[E6] ${flat.length} cut chỉ dùng 1 bản nhạc — chia "bgm" thành đoạn {at, preset} ở chỗ truyện đổi cảm xúc (hoặc bỏ hẳn nếu xuất bản chỉ thoại + SFX)`);
    if (stage.size > 1 && sections(plan.ambience) === 1) warnings.push(`[E6] ${stage.size} bối cảnh nhưng ambience không đổi — chia "ambience" theo bối cảnh`);
    if (!flat.some(f => f.cut.sfx)) warnings.push('[E6] cảnh không có tiếng động nào gắn với hành động');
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
    const staged = cuts.some(c =>
      (c.actors ?? []).some(a => a.motion || a.actionMark || a.emote)
      || (c.props ?? []).length > 0
      || (c.clips ?? []).length > 0
      || Boolean(c.signatureFx || c.eyeCut || c.impact || c.slashWave || c.cameraShake || c.shake || c.lines || c.impactFrame)
      || Boolean(c.sfx && (c.sfxText || c.popText || c.shot === 'close' || ['push-snap', 'zoom-punch'].includes(camType(c)))),
    );
    if (!staged) {
      warnings.push(`beat ${beat.id}: [A5-action-gap] lời kể có hành động "${actions.join(', ')}" nhưng các cut đang tĩnh — bổ sung motion / SFX+popText / close-up hoặc chèn video/GIF vào cut.clips[] / signatureFx`);
    }
  }
  const extra = ontologyRuleChecks(plan, flat);
  errors.push(...extra.errors); warnings.push(...extra.warnings);
  return { errors, warnings };
}
