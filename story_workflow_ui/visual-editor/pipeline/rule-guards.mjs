// Auto-Guard checks derived from creative-memory rules (rule ids in [brackets]).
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
  return { errors, warnings };
}
