// Episode Emotional Arc (Pacing Plan across S01..S0N so scenes contrast instead of having uniform FX/camera energy).
import { fail } from './common.mjs';

export const ARC_ROLES = Object.freeze(['hook', 'build-up', 'relief', 'tension', 'climax', 'cliffhanger']);

export const ARC_ROLE_GUIDES = Object.freeze({
  hook: 'Mở tập kéo người xem ngay 3 giây đầu (cận phản ứng / eyeCut / tình huống bất thường trước khi wide giới thiệu không gian).',
  'build-up': 'Nhịp vừa: thiết lập không gian và mục tiêu, ưu tiên diễn xuất mặt + foley đời thường thật, giữ ~60% cut sạch để dành lực cho cao trào.',
  relief: 'Nhịp thở đời thường / hài nhẹ: tránh nhồi lightning/impact/shake, tập trung biểu cảm Jianbiqiji (lật mặt, pauseAfter im lặng, foley trà/bàn/ví).',
  tension: 'Leo thang dồn nén: thu dần cỡ cảnh (medium → close / ots / reverse), ưu tiên khoảng lặng, heartbeat, handheld nhẹ và góc tối hơn.',
  climax: 'Đỉnh cảm xúc/hành động của tập: được phép dùng combo mạnh nhất (eyeCut + push-snap + impactFrame + splitPanel + SFX dứt điểm).',
  cliffhanger: 'Móc chốt tập: giữ 1 câu hoặc 1 hình lật vai bất ngờ ở 1–2 cut cuối (MÓC: + pauseAfter ngắn / cận mặt cắt đột ngột) để giữ chân sang tập sau.',
});

/** Generate a sensible default emotional curve across all scenes in `storyBeats`. */
export function scaffoldEpisodeArc({ storyBeats }) {
  const scenes = storyBeats?.scenes ?? [];
  if (!scenes.length) fail('story-beats.json không có cảnh nào để tạo episode-arc');
  const n = scenes.length;
  const entries = scenes.map((s, i) => {
    let role = 'build-up';
    let energy = 3;
    if (i === 0) { role = 'hook'; energy = 4; }
    else if (n >= 2 && i === n - 1) { role = 'cliffhanger'; energy = 4; }
    else if (n >= 3 && i === n - 2) { role = 'climax'; energy = 5; }
    else if (n >= 5 && i === Math.floor(n / 2) - 1) { role = 'relief'; energy = 2; }
    else if (i >= Math.floor(n / 2)) { role = 'tension'; energy = 4; }
    return {
      scene: s.id,
      title: s.title ?? '',
      role,
      energy,
      note: ARC_ROLE_GUIDES[role],
    };
  });
  return {
    version: 1,
    series: storyBeats.series,
    episode: storyBeats.episode,
    scenes: entries,
  };
}

export function validateEpisodeArc(arc, storyBeats) {
  const errors = [];
  if (!arc || typeof arc !== 'object' || Array.isArray(arc)) {
    return { ok: false, errors: ['episode-arc phải là object JSON hợp lệ'] };
  }
  if (arc.version !== 1) errors.push('episode-arc.version phải là 1');
  if (!Array.isArray(arc.scenes)) return { ok: false, errors: [...errors, 'episode-arc.scenes phải là mảng'] };
  const expected = new Set((storyBeats?.scenes ?? []).map(s => s.id));
  const seen = new Set();
  for (const [i, entry] of arc.scenes.entries()) {
    const label = `arc[${entry?.scene ?? i}]`;
    if (!entry?.scene || typeof entry.scene !== 'string') { errors.push(`${label}: thiếu scene`); continue; }
    if (seen.has(entry.scene)) errors.push(`${label}: trùng scene "${entry.scene}"`);
    seen.add(entry.scene);
    if (!ARC_ROLES.includes(entry.role)) errors.push(`${label}: role "${entry.role ?? ''}" phải thuộc ${ARC_ROLES.join('|')}`);
    if (!Number.isInteger(entry.energy) || entry.energy < 1 || entry.energy > 5) errors.push(`${label}: energy phải là số nguyên 1..5`);
  }
  for (const id of expected) {
    if (!seen.has(id)) errors.push(`episode-arc thiếu cảnh "${id}"`);
  }
  return { ok: errors.length === 0, errors };
}

export function arcEntryFor(sceneId, arc) {
  return (arc?.scenes ?? []).find(s => s.scene === sceneId) ?? null;
}

/** Render Section `1c` injected into S0X.brief.md. */
export function renderArcBriefSection(sceneId, arc) {
  const list = arc?.scenes ?? [];
  const idx = list.findIndex(s => s.scene === sceneId);
  if (idx < 0) return [];
  const cur = list[idx];
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx < list.length - 1 ? list[idx + 1] : null;
  const neighborText = [
    prev ? `Trước: ${prev.scene} (${prev.role}, mức ${prev.energy}/5)` : null,
    next ? `Sau: ${next.scene} (${next.role}, mức ${next.energy}/5)` : null,
  ].filter(Boolean).join(' · ');

  return [
    '',
    '## 1c. Nhịp cảm xúc trong tổng thể tập (Episode Arc)',
    '',
    `- **Vai trò cảnh \`${sceneId}\`:** **\`${cur.role}\`** (năng lượng **${cur.energy}/5**)${neighborText ? ` · ${neighborText}` : ''}`,
    `- **Chỉ dẫn tiết chế & điểm nhấn:** ${cur.note || ARC_ROLE_GUIDES[cur.role] || '—'}`,
  ];
}
