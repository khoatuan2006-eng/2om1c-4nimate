// 3-Tier Local Knowledge RAG Engine (SQLite FTS5 + Hybrid Vector-Ready) for Studio 3022:
//   Tier 1 ('continuity'): cross-episode facts, costume/prop/relationship state changes, scene summaries, series-bible rules
//   Tier 2 ('creative'):   praised feedback.json shots + directing patterns (storyboard + cuts/FX combos) from completed scenes
//   Tier 3 ('capability'): cameras, angles, 2D actor motions, FX primitives, audio tracks, and future animation/tool plugins
//
// CLI:
//   node visual-editor/memory/knowledge-rag.mjs --series=naruto-hac-hoa --index
//   node visual-editor/memory/knowledge-rag.mjs --series=naruto-hac-hoa --query="Naruto áo đen" --tier=continuity --before=ep08
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { episodePaths, fail, loadSeriesBible, nowIso, runCli } from '../pipeline/common.mjs';

export const WORKSPACE_ROOT = resolve(import.meta.dirname, '../../..');
export const DEFAULT_FEEDBACK_FILE = join(WORKSPACE_ROOT, 'creative-memory/feedback.json');
export const DEFAULT_AUDIO_MANIFEST = resolve(import.meta.dirname, '../../audio-library/manifest.json');
export const DEFAULT_CRAFT_FILE = join(import.meta.dirname, 'jianbiqiji-craft.json');
export const RAG_TIERS = Object.freeze(['continuity', 'creative', 'capability']);

const STOPWORDS = new Set([
  'la', 'va', 'cua', 'cho', 'trong', 'ngoai', 'voi', 'mot', 'nhung', 'cac', 'nay', 'kia', 'do', 'thi',
  'da', 'dang', 'se', 'khong', 'chua', 'duoc', 'bi', 'tu', 'den', 'tai', 'o', 've', 'ra', 'vao', 'len',
  'xuong', 'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'nhu', 'khi', 'sau', 'truoc',
]);

export const foldText = t => String(t ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/Đ/g, 'D')
  .toLowerCase();

function tryReadJson(file, fallback = null) {
  if (!file || !existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function episodeNumberOf(ep) {
  const m = /(\d+)/.exec(String(ep ?? ''));
  return m ? Number(m[1]) : null;
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0, y = Number(b[i]) || 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

/** Build a safe FTS5 OR-query from arbitrary Vietnamese/English text (never throws syntax error). */
export function buildFtsQuery(text, { maxTerms = 14 } = {}) {
  const folded = foldText(text);
  const rawTokens = folded.match(/[a-z0-9_]{2,}/g) ?? [];
  const unique = [];
  for (const tok of rawTokens) {
    if (STOPWORDS.has(tok) || unique.includes(tok)) continue;
    unique.push(tok);
    if (unique.length >= maxTerms) break;
  }
  return unique.map(t => `"${t}"`).join(' OR ');
}

export function openMemoryDb(dbPath, { readonly = false } = {}) {
  if (!readonly && dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath, readonly ? { readOnly: true } : {});
  if (!readonly) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        tier TEXT NOT NULL,
        series TEXT NOT NULL DEFAULT '',
        episode TEXT NOT NULL DEFAULT '',
        episode_num INTEGER,
        scene TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        embedding_json TEXT,
        updated_at TEXT NOT NULL
      );
    `);
    try {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(title, body, tags, content='documents', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');`);
    } catch {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(title, body, tags, content='documents', content_rowid='rowid', tokenize='unicode61');`);
    }
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
        INSERT INTO documents_fts(rowid, title, body, tags) VALUES (new.rowid, new.title, new.body, new.tags);
      END;
      CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
        INSERT INTO documents_fts(documents_fts, rowid, title, body, tags) VALUES('delete', old.rowid, old.title, old.body, old.tags);
      END;
      CREATE TRIGGER IF NOT EXISTS documents_au AFTER UPDATE ON documents BEGIN
        INSERT INTO documents_fts(documents_fts, rowid, title, body, tags) VALUES('delete', old.rowid, old.title, old.body, old.tags);
        INSERT INTO documents_fts(rowid, title, body, tags) VALUES (new.rowid, new.title, new.body, new.tags);
      END;
    `);
  }
  return db;
}

export function upsertDocument(db, doc) {
  const tagsRaw = Array.isArray(doc.tags) ? doc.tags.join(' ') : String(doc.tags ?? '');
  const foldedAll = foldText(`${doc.title ?? ''} ${doc.body ?? ''} ${tagsRaw}`);
  const mergedTags = [tagsRaw, foldedAll].filter(Boolean).join(' ');
  const epNum = doc.episode ? episodeNumberOf(doc.episode) : null;
  const stmt = db.prepare(`
    INSERT INTO documents (id, tier, series, episode, episode_num, scene, category, title, body, tags, metadata_json, embedding_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      tier=excluded.tier, series=excluded.series, episode=excluded.episode, episode_num=excluded.episode_num,
      scene=excluded.scene, category=excluded.category, title=excluded.title, body=excluded.body,
      tags=excluded.tags, metadata_json=excluded.metadata_json, embedding_json=excluded.embedding_json, updated_at=excluded.updated_at
  `);
  stmt.run(
    doc.id,
    doc.tier,
    doc.series ?? '',
    doc.episode ?? '',
    epNum,
    doc.scene ?? '',
    doc.category ?? '',
    doc.title ?? '',
    doc.body ?? '',
    mergedTags,
    JSON.stringify(doc.metadata ?? {}),
    Array.isArray(doc.embedding) ? JSON.stringify(doc.embedding) : null,
    nowIso(),
  );
}

export const CORE_CAPABILITIES = Object.freeze([
  { id: 'cam:drift', category: 'camera', title: 'camera: "drift"', body: 'Trôi máy quay chậm tự nhiên cho cảnh thiết lập hoặc thoại trầm lắng.', tags: ['camera', 'calm', 'establish', 'dialogue'] },
  { id: 'cam:push-in', category: 'camera', title: 'camera: "push-in"', body: 'Đẩy máy quay vào nhân vật để nhấn cảm xúc, nghi vấn hoặc câu thoại then chốt.', tags: ['camera', 'emotion', 'tension', 'reveal'] },
  { id: 'cam:pull-out', category: 'camera', title: 'camera: "pull-out"', body: 'Kéo lùi máy quay mở rộng không gian; nối sau push-in để tránh lỗi zoom lặp [D2].', tags: ['camera', 'wide', 'reveal', 'd2'] },
  { id: 'cam:push-snap', category: 'camera', title: 'camera: "push-snap"', body: 'Vọt nhanh rồi hãm kiểu anime cho khoảnh khắc bùng nổ hoặc phát hiện bất ngờ.', tags: ['camera', 'anime', 'action', 'shock'] },
  { id: 'cam:handheld', category: 'camera', title: 'camera: "handheld"', body: 'Vi rung hữu cơ tạo cảm giác hồi hộp, bất ổn hoặc truy đuổi.', tags: ['camera', 'tension', 'danger', 'chase'] },
  { id: 'angle:ots', category: 'angle', title: 'angle: "ots"', body: 'Góc qua vai (over-the-shoulder) trong đối thoại 2 người giữ đối phương ở tiền cảnh.', tags: ['angle', 'dialogue', 'confrontation'] },
  { id: 'angle:reverse', category: 'angle', title: 'angle: "reverse"', body: 'Góc đảo chiều phản ứng người nghe ngay sau lời chất vấn.', tags: ['angle', 'dialogue', 'reaction'] },
  { id: 'angle:hero-low', category: 'angle', title: 'angle: "hero-low"', body: 'Góc thấp hất lên tôn dáng nhân vật uy nghiêm, áp đảo hoặc kiên định.', tags: ['angle', 'power', 'hero', 'crowd'] },
  { id: 'motion:leap-out', category: 'actor-motion', title: 'motion: "leap-out-left|right" / "drop-in"', body: 'Nhân vật nhảy lao khỏi khung hoặc đáp xuống đất trực tiếp trên sprite PSD gốc.', tags: ['motion', 'action', 'jump', 'nhay', 'lao'] },
  { id: 'motion:walk-in', category: 'actor-motion', title: 'motion: "walk-in-left|right" / "step-in"', body: 'Bước vào khung hình hoặc tiến một bước áp sát khi đối thoại.', tags: ['motion', 'walk', 'buoc', 'step'] },
  { id: 'motion:recoil', category: 'actor-motion', title: 'motion: "recoil" / "tremble" / "sigh" / "nod" / "shake"', body: 'Diễn xuất tại chỗ khớp lời kể: giật lùi, run sợ, thở dài, gật hoặc lắc đầu.', tags: ['motion', 'acting', 'so', 'run', 'tho dai', 'gat', 'lac'] },
  { id: 'fx:eyeCut', category: 'fx', title: 'cut.eyeCut', body: 'Khung cắt mắt kiểu manga trượt vào ở khoảnh khắc bừng tỉnh hoặc quyết tâm.', tags: ['fx', 'manga', 'eye', 'mat', 'cao trao'] },
  { id: 'fx:focusRack', category: 'fx', title: 'cut.focusRack', body: 'Chuyển nét DoF từ nhân vật A sang B trong cùng một cú máy.', tags: ['fx', 'dof', 'focus', 'dialogue'] },
  { id: 'fx:splitPanel', category: 'fx', title: 'splitPanel: true', body: 'Chia đôi khung chéo đối đầu hai phe kiểu manga.', tags: ['fx', 'confrontation', 'doi dau', 'manga'] },
  { id: 'fx:impactFrame', category: 'fx', title: 'impactFrame: "bw"|"invert"|"crimson"', body: 'Chớp 2 frame tương phản mạnh khi đòn đánh hoặc biến cố va chạm.', tags: ['fx', 'impact', 'action', 'va cham'] },
  { id: 'fx:flashback', category: 'mood', title: 'mood: "flashback" | "flashback-cold"', body: 'Bộ lọc ký ức sepia ấm (hoài niệm) hoặc xanh thép lạnh (cô lập/tổn thương).', tags: ['mood', 'memory', 'hoi uc', 'ky uc', 'qua khu'] },
  { id: 'fx:propAttach', category: 'staging', title: 'prop.attach { who, point }', body: 'Gắn đạo cụ cầm tay, mắt, đầu, ngực hoặc vết thương làm layer con theo mọi chuyển động [C4].', tags: ['prop', 'attach', 'hand', 'eye', 'chest', 'dao cu'] },
  { id: 'fx:swarm', category: 'fx', title: 'swarm { mode, who }', body: 'Đàn bọ chấm đen chuyển động sống (scatter, gather, tornado, burst, rope, wall).', tags: ['swarm', 'shino', 'bo', 'fx'] },
]);

/** Tier 1: Index continuity facts from ep01..ep0N (episode-memory.json, story-beats, casting, scenes, series-bible). */
export function indexSeriesContinuity(db, { series, seriesDir, seriesBible }) {
  let count = 0;
  const bible = seriesBible ?? loadSeriesBible({ seriesBible: join(seriesDir, 'series-bible.json') });
  for (const [who, rule] of Object.entries(bible.characterRules ?? {})) {
    upsertDocument(db, {
      id: `cont:${series}:bible:char:${who}`,
      tier: 'continuity',
      series,
      episode: 'ep00',
      category: 'character-rule',
      title: `Luật liên tập nhân vật ${who}`,
      body: rule,
      tags: ['bible', 'character', who],
    });
    count++;
  }
  for (const [i, rule] of (bible.rules ?? []).entries()) {
    upsertDocument(db, {
      id: `cont:${series}:bible:rule:${i}`,
      tier: 'continuity',
      series,
      episode: 'ep00',
      category: 'series-rule',
      title: `Luật bối cảnh / lore #${i + 1}`,
      body: rule,
      tags: ['bible', 'lore', 'continuity'],
    });
    count++;
  }

  if (!existsSync(seriesDir)) return count;
  const epDirs = readdirSync(seriesDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^ep\d+/i.test(d.name))
    .map(d => d.name)
    .sort((a, b) => (episodeNumberOf(a) ?? 0) - (episodeNumberOf(b) ?? 0));

  for (const ep of epDirs) {
    const epDir = join(seriesDir, ep);
    const epMemory = tryReadJson(join(epDir, 'episode-memory.json'));
    if (epMemory) {
      for (const [i, ch] of (epMemory.stateChanges ?? []).entries()) {
        upsertDocument(db, {
          id: `cont:${series}:${ep}:state:${i}`,
          tier: 'continuity',
          series,
          episode: ep,
          scene: ch.scene ?? '',
          category: ch.type ?? 'state-change',
          title: `${ep} · Thay đổi ${ch.type ?? 'trạng thái'}: ${ch.who ?? ''}`.trim(),
          body: ch.detail ?? '',
          tags: [ep, ch.who ?? '', ch.type ?? '', ch.location ?? ''].filter(Boolean),
          metadata: ch,
        });
        count++;
      }
      for (const [i, ev] of (epMemory.events ?? []).entries()) {
        upsertDocument(db, {
          id: `cont:${series}:${ep}:event:${i}`,
          tier: 'continuity',
          series,
          episode: ep,
          scene: ev.scene ?? '',
          category: 'event',
          title: `${ep} ${ev.scene ?? ''} · ${ev.title ?? 'Sự kiện'}`.trim(),
          body: ev.summary ?? ev.detail ?? '',
          tags: [ep, ev.scene ?? '', ...(ev.cast ?? []), ...(ev.tags ?? [])].filter(Boolean),
          metadata: ev,
        });
        count++;
      }
    }

    const storyBeats = tryReadJson(join(epDir, 'story-beats.json'));
    const castingLock = tryReadJson(join(epDir, 'casting-lock.json'));
    const scenesDir = join(epDir, 'scenes');
    if (storyBeats?.scenes) {
      for (const s of storyBeats.scenes) {
        const dir = tryReadJson(join(scenesDir, `${s.id}.json`));
        const sb = tryReadJson(join(scenesDir, `${s.id}.storyboard.json`));
        const castAliases = dir?.cast ?? Object.keys(castingLock?.cast ?? {});
        const castNames = castAliases.map(a => castingLock?.cast?.[a]?.name ?? a);
        const locKey = dir?.location ?? '';
        const locName = castingLock?.locations?.[locKey]?.assetName ?? locKey;
        const propNames = [];
        for (const b of dir?.beats ?? []) {
          for (const c of b.cuts ?? [b]) {
            for (const p of c.props ?? []) {
              const pName = castingLock?.props?.[p.prop]?.assetName ?? p.prop;
              if (pName && !propNames.includes(pName)) propNames.push(pName);
            }
          }
        }
        const quoteSample = (s.beats ?? []).slice(0, 3).map(b => b.quote).join(' ').slice(0, 260);
        const bodyParts = [
          locName ? `Bối cảnh: ${locName}.` : '',
          castNames.length ? `Nhân vật: ${[...new Set([...castAliases, ...castNames])].join(', ')}.` : '',
          propNames.length ? `Đạo cụ: ${propNames.join(', ')}.` : '',
          sb?.hook ? `Hook: ${sb.hook}.` : '',
          quoteSample ? `Diễn biến: ${quoteSample}` : '',
        ].filter(Boolean);

        upsertDocument(db, {
          id: `cont:${series}:${ep}:scene:${s.id}`,
          tier: 'continuity',
          series,
          episode: ep,
          scene: s.id,
          category: 'scene-summary',
          title: `${ep}/${s.id}${s.title ? ` — ${s.title}` : ''}`,
          body: bodyParts.join(' '),
          tags: [ep, s.id, ...castAliases, ...castNames, locKey, locName, ...propNames].filter(Boolean),
          metadata: { cast: castAliases, location: locKey, props: propNames },
        });
        count++;
      }
    }
  }
  return count;
}

/** Tier 2: Index creative-memory/feedback.json, Jianbiqiji directing craft cards, and completed directing patterns. */
export function indexCreativeMemory(db, { series = '', feedbackFile = DEFAULT_FEEDBACK_FILE, craftFile = DEFAULT_CRAFT_FILE, seriesDir } = {}) {
  let count = 0;
  const craftItems = tryReadJson(craftFile, []);
  for (const card of Array.isArray(craftItems) ? craftItems : []) {
    if (!card?.id || !card?.body) continue;
    upsertDocument(db, {
      id: `creative:craft:${card.id}`,
      tier: 'creative',
      series,
      category: 'jianbiqiji-craft',
      title: card.title,
      body: card.body,
      tags: ['craft', card.pattern ?? '', ...(card.tags ?? [])].filter(Boolean),
      metadata: card,
    });
    count++;
  }
  const rawFeedback = tryReadJson(feedbackFile);
  const feedbackItems = Array.isArray(rawFeedback) ? rawFeedback : rawFeedback?.items ?? [];
  for (const [i, fb] of feedbackItems.entries()) {
    if (!fb || (!fb.userQuote && !fb.meaning)) continue;
    const scope = Array.isArray(fb.scope) ? fb.scope.join(', ') : String(fb.scope ?? '');
    upsertDocument(db, {
      id: `creative:feedback:${fb.id ?? i}`,
      tier: 'creative',
      series,
      category: 'user-feedback',
      title: `Phản hồi ${fb.date ?? ''} (${scope || 'chung'})`.trim(),
      body: `"${fb.userQuote ?? ''}" — ${fb.meaning ?? ''}`.trim(),
      tags: ['feedback', ...(Array.isArray(fb.scope) ? fb.scope : [scope])],
      metadata: fb,
    });
    count++;
  }

  if (seriesDir && existsSync(seriesDir)) {
    const epDirs = readdirSync(seriesDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && /^ep\d+/i.test(d.name))
      .map(d => d.name)
      .sort();
    for (const ep of epDirs) {
      const scenesDir = join(seriesDir, ep, 'scenes');
      if (!existsSync(scenesDir)) continue;
      const sceneFiles = readdirSync(scenesDir).filter(f => /^[\w-]+\.json$/.test(f)).sort();
      for (const file of sceneFiles) {
        const dir = tryReadJson(join(scenesDir, file));
        if (!dir?.beats?.length) continue;
        const sceneId = dir.scene ?? file.replace(/\.json$/, '');
        const rev = tryReadJson(join(scenesDir, `${sceneId}.review.json`));
        if (rev?.verdict === 'revise') continue; // skip unfixed scenes with open defects

        const sb = tryReadJson(join(scenesDir, `${sceneId}.storyboard.json`));
        const shots = new Set(), angles = new Set(), cameras = new Set(), fx = new Set(), intents = [];
        for (const b of dir.beats) {
          for (const c of b.cuts ?? [b]) {
            if (c.shot) shots.add(c.shot);
            if (c.angle) angles.add(c.angle);
            const cam = typeof c.camera === 'string' ? c.camera : c.camera?.type;
            if (cam && cam !== 'off') cameras.add(cam);
            for (const k of ['mood', 'lighting', 'particles', 'cutTransition', 'impactFrame', 'splitPanel', 'eyeCut', 'focusRack', 'dof']) {
              if (c[k]) fx.add(`${k}:${typeof c[k] === 'string' ? c[k] : 'on'}`);
            }
            if (c._intent && intents.length < 3) intents.push(c._intent);
          }
        }
        const summary = [
          sb?.visualConcept ? `Ý tưởng: ${sb.visualConcept}.` : '',
          sb?.hook ? `Hook: ${sb.hook}.` : '',
          `Nhịp: shots=[${[...shots].join(',')}] angles=[${[...angles].join(',')}] cam=[${[...cameras].join(',')}] fx=[${[...fx].join(',')}].`,
          intents.length ? `Mẫu _intent: ${intents.join(' | ')}` : '',
        ].filter(Boolean).join(' ');

        upsertDocument(db, {
          id: `creative:${series}:${ep}:${sceneId}`,
          tier: 'creative',
          series,
          episode: ep,
          scene: sceneId,
          category: rev?.verdict === 'pass' ? 'verified-scene' : 'authored-scene',
          title: `Mẫu đạo diễn ${ep}/${sceneId}${dir.title ? ` (${dir.title})` : ''}`,
          body: summary,
          tags: [ep, sceneId, dir.location ?? '', ...shots, ...angles, ...cameras, ...fx, ...(dir.cast ?? [])].filter(Boolean),
          metadata: { shots: [...shots], angles: [...angles], cameras: [...cameras], fx: [...fx] },
        });
        count++;
      }
    }
  }
  return count;
}

/** Tier 3: Index Studio 3022 animations, camera/FX primitives, real audio library, and future tool plugins. */
export function indexCapabilities(db, { audioManifestFile = DEFAULT_AUDIO_MANIFEST, extraCapabilities = [] } = {}) {
  let count = 0;
  for (const cap of [...CORE_CAPABILITIES, ...extraCapabilities]) {
    upsertDocument(db, {
      id: `cap:${cap.id}`,
      tier: 'capability',
      category: cap.category ?? 'tool',
      title: cap.title,
      body: cap.body,
      tags: cap.tags ?? [],
      metadata: cap.metadata ?? {},
    });
    count++;
  }

  const manifest = tryReadJson(audioManifestFile);
  for (const t of manifest?.tracks ?? []) {
    if (!t?.preset) continue;
    upsertDocument(db, {
      id: `cap:audio:${t.kind ?? 'sfx'}:${t.preset}`,
      tier: 'capability',
      category: `audio-${t.kind ?? 'sfx'}`,
      title: `${t.kind ?? 'sfx'}: "${t.preset}"`,
      body: `Âm thanh thật (${t.kind}, ${Number(t.durationSec ?? 0).toFixed(1)}s) — file ${t.file ?? ''}`,
      tags: ['audio', t.kind ?? 'sfx', t.preset, t.preset.replace(/-/g, ' '), ...(t.tags ?? [])],
      metadata: t,
    });
    count++;
  }
  return count;
}

/** Query one tier using FTS5 BM25 + cast boost + optional hybrid cosine similarity. */
export function queryKnowledge(db, {
  tier,
  query = '',
  series,
  excludeEpisode,
  beforeEpisode,
  cast = [],
  limit = 5,
  queryVector = null,
} = {}) {
  const beforeNum = beforeEpisode ? episodeNumberOf(beforeEpisode) : null;
  const ftsQuery = buildFtsQuery(query);
  const filters = ['d.tier = ?'];
  const params = [tier];
  if (series) { filters.push('(d.series = ? OR d.series = \'\')'); params.push(series); }
  if (excludeEpisode) { filters.push('d.episode != ?'); params.push(excludeEpisode); }
  if (beforeNum !== null) { filters.push('(d.episode_num IS NULL OR d.episode_num < ?)'); params.push(beforeNum); }

  let rows = [];
  if (ftsQuery) {
    try {
      const sql = `
        SELECT d.*, bm25(documents_fts) AS rank
        FROM documents_fts
        JOIN documents d ON d.rowid = documents_fts.rowid
        WHERE documents_fts MATCH ? AND ${filters.join(' AND ')}
        ORDER BY rank ASC
        LIMIT ?
      `;
      rows = db.prepare(sql).all(ftsQuery, ...params, Math.max(limit * 4, 20));
    } catch {
      rows = [];
    }
  }

  // Fallback scan (e.g. generic query with no FTS match, or vector-only query)
  if (!rows.length) {
    const sql = `SELECT d.*, 0 AS rank FROM documents d WHERE ${filters.join(' AND ')} ORDER BY d.episode_num DESC, d.updated_at DESC LIMIT ?`;
    rows = db.prepare(sql).all(...params, Math.max(limit * 4, 25));
  }

  const foldedCast = cast.map(foldText).filter(Boolean);
  const scored = rows.map(r => {
    const bm25Raw = typeof r.rank === 'number' && r.rank < 0 ? Math.min(1, -r.rank / 10) : 0.25;
    let castBoost = 0;
    if (foldedCast.length) {
      const hay = foldText(`${r.title} ${r.tags}`);
      for (const c of foldedCast) if (hay.includes(c)) castBoost += 0.15;
    }
    let vecSim = 0;
    if (Array.isArray(queryVector) && r.embedding_json) {
      try { vecSim = Math.max(0, cosineSimilarity(queryVector, JSON.parse(r.embedding_json))); } catch { }
    }
    const baseScore = Array.isArray(queryVector) && r.embedding_json
      ? (0.6 * bm25Raw + 0.4 * vecSim)
      : bm25Raw;
    return {
      id: r.id,
      tier: r.tier,
      series: r.series,
      episode: r.episode,
      scene: r.scene,
      category: r.category,
      title: r.title,
      body: r.body,
      score: +(baseScore + castBoost).toFixed(4),
      metadata: (() => { try { return JSON.parse(r.metadata_json || '{}'); } catch { return {}; } })(),
    };
  });

  scored.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  return scored.slice(0, limit);
}

/** Convenience helper for Stage 4 `--brief`: retrieves all 3 tiers cleanly and closes DB. */
export function retrieveSceneContext(dbPath, {
  series,
  episode,
  sceneText = '',
  cast = [],
  location = '',
  limits = { continuity: 5, creative: 3, capability: 8 },
  queryVector = null,
} = {}) {
  if (!dbPath || !existsSync(dbPath)) return null;
  const query = [sceneText, location, ...cast].filter(Boolean).join(' ');
  const db = openMemoryDb(dbPath, { readonly: true });
  try {
    return {
      continuity: queryKnowledge(db, {
        tier: 'continuity', query, series, excludeEpisode: episode, beforeEpisode: episode, cast, limit: limits.continuity ?? 5, queryVector,
      }),
      creative: queryKnowledge(db, {
        tier: 'creative', query, series, excludeEpisode: episode, cast, limit: limits.creative ?? 3, queryVector,
      }),
      capability: queryKnowledge(db, {
        tier: 'capability', query, limit: limits.capability ?? 8, queryVector,
      }),
    };
  } finally {
    db.close();
  }
}

export async function main({ flags }, { log = console.log } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode ?? 'ep01', root: flags.root ? resolve(flags.root) : undefined });
  if (flags.index) {
    const db = openMemoryDb(paths.seriesMemory);
    try {
      const continuity = indexSeriesContinuity(db, { series: flags.series, seriesDir: paths.seriesDir });
      const creative = indexCreativeMemory(db, {
        series: flags.series,
        feedbackFile: flags.feedback ? resolve(String(flags.feedback)) : DEFAULT_FEEDBACK_FILE,
        seriesDir: paths.seriesDir,
      });
      const capability = indexCapabilities(db, {
        audioManifestFile: flags['audio-manifest'] ? resolve(String(flags['audio-manifest'])) : DEFAULT_AUDIO_MANIFEST,
      });
      const summary = { dbPath: paths.seriesMemory, continuity, creative, capability, total: continuity + creative + capability };
      log(flags.json ? JSON.stringify(summary, null, 2) : `✓ Đã đánh chỉ mục RAG (${paths.seriesMemory}): continuity=${continuity}, creative=${creative}, capability=${capability}`);
      return summary;
    } finally {
      db.close();
    }
  }

  if (flags.query !== undefined) {
    if (!existsSync(paths.seriesMemory)) fail(`Chưa có ${paths.seriesMemory} — chạy --index trước.`);
    const db = openMemoryDb(paths.seriesMemory, { readonly: true });
    try {
      const tiers = flags.tier ? [String(flags.tier)] : RAG_TIERS;
      const limit = flags.limit ? Number(flags.limit) : 5;
      const cast = flags.cast ? String(flags.cast).split(',').map(s => s.trim()).filter(Boolean) : [];
      const out = {};
      for (const tier of tiers) {
        out[tier] = queryKnowledge(db, {
          tier,
          query: String(flags.query),
          series: flags.series,
          beforeEpisode: flags.before ? String(flags.before) : undefined,
          cast,
          limit,
        });
      }
      if (flags.json) {
        log(JSON.stringify(out, null, 2));
      } else {
        for (const [tier, hits] of Object.entries(out)) {
          log(`=== [${tier}] (${hits.length}) ===`);
          for (const h of hits) log(`- (${h.score}) [${h.episode || h.category}] ${h.title}: ${h.body.slice(0, 140)}`);
        }
      }
      return out;
    } finally {
      db.close();
    }
  }

  fail('Cần --index hoặc --query="..." (ví dụ: --series=naruto-hac-hoa --index)');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
