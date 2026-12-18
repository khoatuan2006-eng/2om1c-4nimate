// Stage 3 — Audio & Timing Lock.
//   node visual-editor/pipeline/stage3-timing.mjs --series=<s> --episode=<e> [--voice=voice.capcut.mai.v1] [--speed=1.25] [--pad=10]
//        [--beat=b3,b4] [--force] [--dry-run]        → timing-lock.json + 03-timing-report.md
// Runs TTS once per beat (narration-cache + retry on quota/network errors), records exact audio frames, pauses and
// suggested bgm/ambience/sfx. Stages 4–5 then use `timing.mode: "timing-lock"`, so visual edits never call TTS again.
// Re-running only synthesises beats whose quote/voice changed (incremental); audio-hints.json overrides the suggestions.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PIPELINE_VERSION, episodePaths, fail, loadEpisodeConfig, nowIso, readJson, retryAsync, runCli, writeJson, writeText } from './common.mjs';
import { requireApprovedBeats } from './stage1-beats.mjs';
import { quoteDigest, TIMING_LOCK_VERSION, MAX_PAUSE_FRAMES } from '../../../studio/src/audio/timing-resolver.mjs';

export const LONG_BEAT_SECONDS = 15, MAX_CUT_SECONDS = 6.5, TARGET_CUT_SECONDS = 3.5, DEFAULT_TTS_CONCURRENCY = 3;
const TRANSIENT = /ExceededQPSQuota|40200011|CapCut task|RemoteDisconnected|Connection aborted|SSLError|TLSV1_ALERT_INTERNAL_ERROR|Max retries exceeded|Prior narration request unresolved|timed? ?out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up/i;
const QUOTA = /ExceededQPSQuota|40200011/;

/** Retry a TTS call on quota/network failures with a growing back-off. `before` runs before every attempt (e.g. clear half-written receipts). */
export const withRetry = (task, { attempts = 8, sleep, before, onRetry } = {}) => retryAsync(task, {
  attempts, sleep, before, onRetry,
  isTransient: error => TRANSIENT.test(String(error?.message ?? error)),
  delayMs: (attempt, error) => QUOTA.test(String(error?.message)) ? 4000 * attempt : 2500,
});

const SCENE_AUDIO_RULES = [
  { ambience: 'ambience-sewer', pattern: /\b(phong ấn|cống ngầm|song sắt|lồng phong ấn|tâm thức)\b/i },
  { ambience: 'ambience-cave', pattern: /\b(hang đá|hang động|mật huyệt|trong hang|Ryuchi)\b/i },
  { ambience: 'ambience-fire', pattern: /\b(cháy|lửa|ngọn lửa|thiêu|bốc cháy|biển lửa)\b/i },
  { ambience: 'ambience-rain', pattern: /\b(mưa|trời mưa|tầm tã|lất phất)\b/i },
  { ambience: 'ambience-water', pattern: /\b(suối|dòng nước|sông|thác)\b/i },
  { ambience: 'ambience-ocean', pattern: /\b(biển|đại dương|bờ biển|sóng biển)\b/i },
  { ambience: 'ambience-night', pattern: /\b(rừng đêm|ban đêm|trăng|đêm khuya)\b/i },
  { ambience: 'ambience-forest', pattern: /\b(rừng|cánh rừng|trong rừng|Shikkotsu)\b/i },
  { ambience: 'ambience-wind', pattern: /\b(đỉnh núi|núi tiên|Myoboku|gió núi|vực thẳm)\b/i },
  { ambience: 'ambience-tavern', pattern: /\b(quán rượu|quán ăn|quán mì|tửu quán)\b/i },
  { ambience: 'ambience-village', pattern: /\b(làng Lá|phố|chợ|Tanzaku|trên đường)\b/i },
  { ambience: 'ambience-mystic', pattern: /\b(không gian lạ|ảo thuật|dị giới|Kamui)\b/i },
  { ambience: 'ambience-crow', pattern: /\b(hoàng hôn|chiều tà|bãi tha ma|nghĩa trang)\b/i },
  { ambience: 'ambience-room', pattern: /\b(văn phòng|phòng họp|căn phòng|trong phòng|thư phòng)\b/i },
];
const TENSION = /\b(Cửu Vĩ|phản bội|giết|chiến đấu|truy bắt|Akatsuki|kẻ thù|sát khí|nguy hiểm)\b/i;
const BEAT_SFX_RULES = [
  { sfx: 'sharingan', pattern: /\b(Sharingan|Mangekyo|ảo thuật|mặt nạ)\b/i },
  { sfx: 'kamui', pattern: /\b(Kamui|hư vô|xoáy không gian)\b/i },
  { sfx: 'summon-jutsu', pattern: /\b(triệu hồi|thông linh|Kuchiyose|khế ước)\b/i },
  { sfx: 'smoke-poof', pattern: /\b(biến mất|phân thân|khói trắng|tan biến|ảnh phân thân)\b/i },
  { sfx: 'sage-mode', pattern: /\b(Tiên nhân|Tiên thuật|hiền nhân|năng lượng tự nhiên)\b/i },
  { sfx: 'rasenshuriken', pattern: /\b(Rasenshuriken|La Toàn Thủ Lý Kiếm)\b/i },
  { sfx: 'jutsu-wind', pattern: /\b(Rasengan|La Toàn Hoàn|Phong độn|thuộc tính Phong)\b/i },
  { sfx: 'jutsu-fire', pattern: /\b(Hỏa độn|thuộc tính Hỏa|Hào Hỏa Cầu|Katon|phun lửa)\b/i },
  { sfx: 'jutsu-lightning', pattern: /\b(Chidori|Raikiri|Lôi độn|thuộc tính Lôi|sét)\b/i },
  { sfx: 'jutsu-earth', pattern: /\b(Thổ độn|thuộc tính Thổ|tường đất|địa chấn|nứt đất)\b/i },
  { sfx: 'jutsu-water', pattern: /\b(Thủy độn|thuộc tính Thủy|sóng nước|thủy long)\b/i },
  { sfx: 'jutsu-seal', pattern: /\b(kết ấn|ấn tay)\b/i },
  { sfx: 'chakra-aura', pattern: /\b(chakra|bùng nổ sức mạnh|tỏa khí|bộc phát)\b/i },
  { sfx: 'kunai-throw', pattern: /\b(kunai|phi tiêu|shuriken|phóng dao)\b/i },
  { sfx: 'katana-slash', pattern: /\b(chém|kiếm|đao|katana)\b/i },
  { sfx: 'weapon-clash', pattern: /\b(đỡ đòn|va chạm|giao đấu|chạm trán)\b/i },
  { sfx: 'kurama-growl', pattern: /\b(gầm|gào|nanh vuốt|Cửu Vĩ nổi giận)\b/i },
  { sfx: 'thunder-crack', pattern: /\b(sấm sét|sấm chớp|tiếng sấm)\b/i },
  { sfx: 'coins-clink', pattern: /\b(tiền|Ryo|túi tiền|đồng xu)\b/i },
  { sfx: 'wallet-open', pattern: /\b(mở ví|ví tiền|lấy tiền)\b/i },
  { sfx: 'scroll-flip', pattern: /\b(cuộn giấy|bí kíp|phong thư|trang sách|quyển trục|lật trang)\b/i },
  { sfx: 'paper-tear', pattern: /\b(xé giấy|xé thư|xé toạc)\b/i },
  { sfx: 'writing-pen', pattern: /\b(viết thư|ghi chép|ký tên|cầm bút)\b/i },
  { sfx: 'ramen-slurp', pattern: /\b(ramen|húp mì|ăn mì|tô mì)\b/i },
  { sfx: 'tea-pour', pattern: /\b(rót trà|rót nước|ấm trà)\b/i },
  { sfx: 'cup-put', pattern: /\b(đặt chén|đặt tách|đặt ly|cốc trà)\b/i },
  { sfx: 'drink-gulp', pattern: /\b(uống nước|uống rượu|uống trà|tu ừng ực)\b/i },
  { sfx: 'chopsticks', pattern: /\b(gắp|cầm đũa|đặt đũa|ăn cơm)\b/i },
  { sfx: 'fusuma-open', pattern: /\b(cửa trượt|kéo cửa|fusuma|shoji)\b/i },
  { sfx: 'door-knock', pattern: /\b(gõ cửa|cốc cốc)\b/i },
  { sfx: 'desk-hit', pattern: /\b(đập bàn|vỗ bàn)\b/i },
  { sfx: 'shop-chime', pattern: /\b(vào tiệm|vào quán|chuông cửa tiệm)\b/i },
  { sfx: 'glasses-push', pattern: /\b(đẩy kính|sửa kính|gọng kính)\b/i },
  { sfx: 'head-pat', pattern: /\b(xoa đầu|vuốt tóc)\b/i },
  { sfx: 'walk-geta', pattern: /\b(dép gỗ|guốc|đi guốc)\b/i },
  { sfx: 'walk-gravel', pattern: /\b(lối sỏi|bước trên sỏi|sân sỏi)\b/i },
  { sfx: 'bush-rustle', pattern: /\b(bụi cây|núp trong bụi|lá rậm)\b/i },
  { sfx: 'furin-bell', pattern: /\b(chuông gió|gió hiên)\b/i },
  { sfx: 'clock-tick', pattern: /\b(đồng hồ|tích tắc|kim giờ|đợi lâu)\b/i },
  { sfx: 'clapping', pattern: /\b(vỗ tay|hoan hô)\b/i },
  { sfx: 'flashback', pattern: /\b(hồi ức|ký ức|năm xưa|quá khứ|lúc nhỏ)\b/i },
  { sfx: 'heartbeat', pattern: /\b(hồi hộp|tim đập|căng thẳng|run sợ)\b/i },
  { sfx: 'wood-door', pattern: /\b(cánh cửa|cửa mở|đẩy cửa|đóng cửa)\b/i },
  { sfx: 'taiko-don', pattern: /\b(tuyên bố|hội đồng|thánh địa|khí thế)\b/i },
  { sfx: 'fire-boom', pattern: /\b(nổ tung|bùng nổ|ầm ầm|bốc cháy dữ dội)\b/i },
  { sfx: 'splash', pattern: /\b(bắn tung nước|nhảy xuống nước|rơi xuống nước|nước mắt)\b/i },
  { sfx: 'sparkle', pattern: /\b(tỏa sáng|lấp lánh|sáng lóe|chakra tỏa)\b/i },
  { sfx: 'tension-hit', pattern: /\b(kinh hoàng|chấn động|choáng váng|không thể tin)\b/i },
];

/** Suggested bgm/ambience for one scene from its text; hand-authored audio-hints.json always wins. */
export function suggestSceneAudio(text, override = {}) {
  const rule = SCENE_AUDIO_RULES.find(r => r.pattern.test(text));
  return { bgm: override.bgm ?? (TENSION.test(text) ? 'tension' : 'story'), ...(override.ambience ?? rule?.ambience ? { ambience: override.ambience ?? rule.ambience } : {}), suggested: override.bgm === undefined && override.ambience === undefined };
}

/** Suggested pauses: a short settle at scene start, a longer beat of silence after trailing-off or shouted lines. */
export function suggestPauses(beat, { firstInScene = false } = {}) {
  const text = beat.quote.trim();
  const pauseBefore = firstInScene ? 6 : 0;
  const pauseAfter = /(\.\.\.|…)["”]?$/.test(text) ? 10 : /!["”]?$/.test(text) && beat.dialogue?.some(d => d.quoted) ? 4 : 0;
  return { pauseBefore, pauseAfter };
}

const clampPause = (value, fallback, id, key) => {
  const v = value ?? fallback;
  if (!Number.isInteger(v) || v < 0 || v > MAX_PAUSE_FRAMES) fail(`audio-hints beat ${id}.${key} cần số nguyên 0–${MAX_PAUSE_FRAMES}`);
  return v;
};

/**
 * Build/refresh the timing lock. Pure apart from `prepareAudio` and `log`; reuses unchanged beats from `previousLock`.
 * Returns {lock, stats:{synthesised,reused}}.
 */
export async function buildTimingLock({ storyBeats, previousLock, config, prepareAudio, hints = {}, only, force = false, concurrency = DEFAULT_TTS_CONCURRENCY, sleep, before, log = () => { }, fileExists = () => true }) {
  const fps = config.fps ?? 30, voiceId = config.voiceId, speed = Number((config.speed ?? 1.25).toFixed(3));
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) fail(`--speed (${speed}) cần nằm trong khoảng 0.5–2.0`);
  const lock = { version: TIMING_LOCK_VERSION, kind: 'timing-lock', series: storyBeats.series, episode: storyBeats.episode, generatedAt: nowIso(), voiceId, speed, fps, padFrames: config.padFrames ?? 10, beats: {}, scenes: {} };
  const stats = { synthesised: 0, reused: 0 };

  const items = [];
  const toSynth = [];
  for (const scene of storyBeats.scenes) {
    for (const [index, beat] of scene.beats.entries()) {
      const digest = quoteDigest(beat.quote), old = previousLock?.beats?.[beat.id];
      const redo = force || only?.includes(beat.id);
      const reusable = !redo && old && old.quoteSha256 === digest && old.voiceId === voiceId && (old.speed ?? 1) === speed && old.publicPath && fileExists(old.publicPath);
      const item = { scene, index, beat, digest, audio: reusable ? old : null };
      items.push(item);
      if (reusable) stats.reused++;
      else toSynth.push(item);
    }
  }

  const limit = Math.max(1, Math.min(8, Math.floor(Number(concurrency) || 1)));
  let cursor = 0;
  async function synthWorker() {
    while (cursor < toSynth.length) {
      const item = toSynth[cursor++];
      item.audio = await withRetry(() => prepareAudio(item.beat.quote, { voiceId, speed }), {
        sleep,
        before,
        onRetry: ({ attempt, waitMs, error }) => log(`  ↻ ${item.beat.id}: lỗi tạm (${String(error.message).slice(0, 70)}), thử lại lần ${attempt + 1} sau ${waitMs}ms`),
      });
      stats.synthesised++;
      log(`  ♪ ${item.beat.id}: ${item.audio.durationSec.toFixed(2)}s`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, toSynth.length) }, synthWorker));

  const sceneFrames = new Map(storyBeats.scenes.map(s => [s.id, 0]));
  for (const { scene, index, beat, digest, audio } of items) {
    const suggested = suggestPauses(beat, { firstInScene: index === 0 }), h = hints.beats?.[beat.id] ?? {};
    const pauseBefore = clampPause(h.pauseBefore, suggested.pauseBefore, beat.id, 'pauseBefore'), pauseAfter = clampPause(h.pauseAfter, suggested.pauseAfter, beat.id, 'pauseAfter');
    const audioFrames = Math.max(6, Math.ceil(audio.durationSec * fps)), frames = Math.max(12, pauseBefore + audioFrames + lock.padFrames + pauseAfter);
    const sfx = BEAT_SFX_RULES.find(r => r.pattern.test(beat.quote))?.sfx;
    lock.beats[beat.id] = {
      scene: scene.id, quoteSha256: digest, voiceId, speed, publicPath: audio.publicPath, sha256: audio.sha256, durationSec: audio.durationSec, audioFrames, pauseBefore, pauseAfter, frames,
      ...(h.sfx ? { sfx: h.sfx } : sfx ? { suggestedSfx: sfx } : {})
    };
    sceneFrames.set(scene.id, sceneFrames.get(scene.id) + frames);
  }
  for (const scene of storyBeats.scenes) {
    const sf = sceneFrames.get(scene.id) ?? 0;
    const sceneText = scene.beats.map(b => b.quote).join(' ');
    lock.scenes[scene.id] = { frames: sf, seconds: +(sf / fps).toFixed(1), ...suggestSceneAudio(sceneText, hints.scenes?.[scene.id]) };
  }
  return { lock, stats };
}

/** Cuts needed so no single cut exceeds the 3.5 s target (hard cap 6.5 s is enforced by stage 4). */
export const recommendedCuts = seconds => Math.max(1, Math.ceil(seconds / TARGET_CUT_SECONDS));

export function renderTimingReport(lock, storyBeats, stats) {
  const fps = lock.fps, sec = f => (f / fps).toFixed(1);
  const lines = [`# Chặng 3 — Báo cáo thời lượng · ${lock.series} / ${lock.episode}`, '',
  `- Giọng: \`${lock.voiceId}\` · tốc độ ${lock.speed ?? 1}x · ${fps} fps · đệm ${lock.padFrames}f sau mỗi beat`,
  `- Tổng: ${sec(Object.values(lock.scenes).reduce((n, s) => n + s.frames, 0))}s (${Object.values(lock.scenes).reduce((n, s) => n + s.frames, 0)}f) · ${Object.keys(lock.beats).length} beat`,
  `- TTS: ${stats.synthesised} beat tạo mới, ${stats.reused} beat dùng lại từ lock`, '',
    'Từ đây mọi chỉnh sửa hình (chặng 4–5) dùng `timing.mode: "timing-lock"` và **không gọi lại TTS**. Chỉ sửa lời kể/giọng đọc thì chạy lại chặng này (chỉ beat đổi được tạo lại).', '',
    '## Theo cảnh', '', '| Cảnh | Thời lượng | Beat | bgm gợi ý | ambience gợi ý |', '|---|---:|---:|---|---|'];
  for (const scene of storyBeats.scenes) {
    const s = lock.scenes[scene.id];
    lines.push(`| ${scene.id} ${scene.title} | ${s.seconds}s (${s.frames}f) | ${scene.beats.length} | ${s.bgm ?? '—'} | ${s.ambience ?? '—'} |`);
  }
  const long = Object.entries(lock.beats).filter(([, b]) => b.audioFrames / fps > LONG_BEAT_SECONDS);
  lines.push('', `## Beat dài > ${LONG_BEAT_SECONDS}s (cần chia nhiều cut)`, '');
  if (!long.length) lines.push('Không có.');
  else {
    lines.push('| Beat | Cảnh | Lời kể | Cần ≥ cut | Mỗi cut ≈ |', '|---|---|---:|---:|---:|');
    for (const [id, b] of long.sort((a, b) => b[1].audioFrames - a[1].audioFrames)) { const s = b.frames / fps, n = recommendedCuts(s); lines.push(`| ${id} | ${b.scene} | ${sec(b.audioFrames)}s | ${n} | ${(s / n).toFixed(1)}s |`); }
  }
  const pauses = Object.entries(lock.beats).filter(([, b]) => b.pauseBefore || b.pauseAfter), sfx = Object.entries(lock.beats).filter(([, b]) => b.sfx || b.suggestedSfx);
  if (pauses.length) lines.push('', '## Khoảng lặng kịch tính', '', ...pauses.map(([id, b]) => `- ${id}: trước ${b.pauseBefore}f · sau ${b.pauseAfter}f`));
  if (sfx.length) lines.push('', '## SFX', '', ...sfx.map(([id, b]) => `- ${id}: ${b.sfx ? `**${b.sfx}** (đã đặt trong audio-hints)` : `gợi ý \`${b.suggestedSfx}\` (thêm vào cut bằng sfx nếu muốn)`}`));
  lines.push('', 'Ghi đè gợi ý bằng `audio-hints.json`: `{"beats":{"b12":{"pauseBefore":20,"sfx":"tension-hit"}},"scenes":{"S03":{"bgm":"tension","ambience":"ambience-forest"}}}`.', '');
  return lines.join('\n');
}

import { scenePaths, selectScene } from './scene-scope.mjs';

export async function main({ flags }, { prepareAudio, log = console.log } = {}) {
  const base = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  const story = requireApprovedBeats(base, { allowUnapproved: Boolean(flags['allow-unapproved']) });
  const scene = selectScene(base, story, flags.scene);
  const paths = scenePaths(base, scene.id);
  const storyBeats = { ...story, scenes: [scene] };
  if (flags.beat && String(flags.beat).split(',').some(id => !scene.beats.some(b => b.id === id))) fail('Beat không thuộc cảnh ' + scene.id);
  const config = { ...loadEpisodeConfig(paths), ...(flags.voice ? { voiceId: flags.voice } : {}), ...(flags.speed !== undefined ? { speed: Number(flags.speed) } : {}), ...(flags.pad !== undefined ? { padFrames: Number(flags.pad) } : {}) };
  const hints = readJson(paths.audioHints, {}), previousLock = readJson(paths.timingLock, null) ?? readJson(base.timingLock, undefined);
  let audio = prepareAudio, before;
  if (flags['dry-run']) {
    // Estimates only: no TTS, no lock file. Useful to size scenes before spending TTS quota.
    const spd = Number(config.speed ?? 1.25) || 1.25;
    audio = async text => ({ publicPath: 'audio/dry-run.mp3', sha256: '0'.repeat(64), durationSec: Math.max(0.7, text.length / (14 * spd)) });
  } else if (!audio) {
    const { prepareNarration } = await import('../../../studio/src/audio/narration-cache.mjs'), { mediaRoot } = await import('../../../projects/src/project-store.mjs'), fs = await import('node:fs/promises'), path = await import('node:path');
    audio = prepareNarration;
    before = async () => {
      const dir = path.join(mediaRoot, 'narration-cache');
      const cutoff = Date.now() - 60_000;
      for (const name of await fs.readdir(dir).catch(() => [])) {
        if (!name.endsWith('.json')) continue;
        try {
          const full = path.join(dir, name);
          const st = await fs.stat(full);
          if (st.mtimeMs < cutoff && JSON.parse(await fs.readFile(full, 'utf8')).status !== 'complete') await fs.unlink(full);
        } catch { }
      }
    };
  }
  let fileExists = () => true;
  if (!flags['dry-run'] && !prepareAudio) { const { mediaRoot } = await import('../../../projects/src/project-store.mjs'); fileExists = p => existsSync(resolve(mediaRoot, p)); }
  const concurrency = flags.concurrency !== undefined ? Number(flags.concurrency) : DEFAULT_TTS_CONCURRENCY;
  const { lock, stats } = await buildTimingLock({ storyBeats, previousLock: flags['dry-run'] ? undefined : previousLock, config, prepareAudio: audio, hints, only: flags.beat ? String(flags.beat).split(',') : undefined, force: Boolean(flags.force), concurrency, before, log, fileExists });
  const report = renderTimingReport(lock, storyBeats, stats);
  if (flags['dry-run']) { log(`(dry-run) ước tính ${Object.values(lock.scenes).reduce((n, s) => n + s.seconds, 0).toFixed(1)}s — chưa ghi timing-lock`); log(report); return { lock, stats }; }
  writeJson(paths.timingLock, lock); writeText(paths.timingReport, report);
  log(`✓ timing-lock: ${Object.keys(lock.beats).length} beat (${stats.synthesised} TTS mới, ${stats.reused} dùng lại)\n  → ${paths.timingLock}\n  → ${paths.timingReport}`);
  return { lock, stats };
}

if (import.meta.main) await runCli(args => main(args));
