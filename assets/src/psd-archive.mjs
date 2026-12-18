import { pathToFileURL } from 'node:url';
import { editorRoot } from '../../workspace-paths.mjs';
// On-Demand PSD Archive Index + Thumbnail Preview + Lazy Extract.
// Indexes local PSD archives into a tiny rebuildable SQLite FTS5 database without unpacking
// anything until a specific PSD is requested.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fold } from './search-text.mjs';
import { loadTranslations } from './semantic-catalog.mjs';

const execFileAsync = promisify(execFile);

let localArchiveDir = '';
try {
  ({ defaultLocalArchiveDir: localArchiveDir } = await import(
    /* @vite-ignore */ pathToFileURL(resolve(editorRoot, 'psd-archive.local.mjs')).href
  ));
} catch {}

export const defaultArchiveRoot = () =>
  resolve(process.env.PSD_ARCHIVE_DIR ?? (localArchiveDir || resolve(editorRoot, 'data/psd-archive')));
export const defaultArchiveDbPath = () =>
  resolve(
    process.env.PSD_ARCHIVE_DB ??
      resolve(process.env.EDITOR_DATA_DIR ?? resolve(editorRoot, 'data'), 'psd-archive.sqlite'),
  );
export const defaultThumbDir = () =>
  resolve(process.env.EDITOR_DATA_DIR ?? resolve(editorRoot, 'data'), 'psd-thumbs');
export const defaultImportsRoot = () =>
  resolve(
    process.env.EDITOR_IMPORTS_DIR ??
      resolve(editorRoot, '../preproduction/nhat-thanh/resource-library/imports'),
  );
const EXTRACT_SCRIPT = resolve(editorRoot, 'scripts/extract-one-psd.py');
const LAYER_SCRIPT = resolve(editorRoot, 'scripts/psd-layer-index.py');

// Character PSDs share one template: a pose group (动作) and one or more expression groups (表情, 表情豆豆眼, 蓝色表情…).
const POSE_GROUP = /^(动作|姿势|姿态|poses?)$/i;
const FACE_GROUP = /表情|脸|面部|face/i;
const EFFECT_NAME =
  /特效|烟雾|火焰|雷电|闪电|爆炸|爆发|冲击|斩击|劈山|光效|血溅|刀气|剑气|气场|光圈|水花|波纹|能量|法阵/;
/** Bumped when the classifier or the layer reader changes: rows indexed by an older version are read again. */
export const STRUCT_VERSION = 3; // 3: file-name translations in the search body
const FULL_FRAME = 0.97;
// The Flash exports' stage: a pixel layer 背景 filling the canvas with one flat colour (white), under the real content.
const isStage = (e) =>
  e.kind === 'pixel' &&
  e.cov >= FULL_FRAME &&
  (e.flat === true || (e.flat == null && /^背景$/.test(String(e.name).trim())));

/**
 * Structural type from the layer tree; the filename guess is the fallback.
 *   pose/face groups → characters · effect word in the name → effects
 *   no layers at all (flattened) on a landscape canvas → backgrounds
 *   a content layer filling the frame: opaque (or a group) → backgrounds (a scene); drawn on transparency → effects
 *     (水之呼吸), unless the name says it is a scene (a foreground ground piece keeps backgrounds)
 *   several items on the stage (背景 + 元件 1…N) → a sheet of props (or effects when the name says so)
 *   one item smaller than the frame → the filename guess (a jet, a bloody hand, a crow)
 * Real data: Flash exports put every sheet on a white 背景, so "1920×1080 with few layers" is not a scene.
 */
export function classifyPsdStructure(desc, { name = '', guessedType = 'characters' } = {}) {
  const groups = desc?.groups ?? {};
  const poses = [],
    faces = [];
  for (const [g, children] of Object.entries(groups)) {
    if (POSE_GROUP.test(g.trim())) poses.push(...children);
    else if (FACE_GROUP.test(g)) faces.push(...children);
  }
  const uniq = (a) => [
    ...new Set(a.map((x) => String(x).trim()).filter((x) => x && !/^(图层|元件|layer)\s*\d+/i.test(x))),
  ];
  const w = desc?.w ?? 0,
    h = desc?.h ?? 0,
    layers = desc?.layers ?? 0,
    layout = Array.isArray(desc?.layout) ? desc.layout : null;
  let structType = guessedType;
  if (poses.length || faces.length) structType = 'characters';
  else if (EFFECT_NAME.test(name)) structType = 'effects';
  else if (layout) {
    const content = layout.filter((e) => !isStage(e) && e.cov > 0);
    const full = content.filter((e) => e.cov >= FULL_FRAME);
    if (!layout.length && layers === 0) structType = w > h ? 'backgrounds' : guessedType;
    else if (full.some((e) => e.kind === 'group' || (e.opq ?? 1) >= 0.95)) structType = 'backgrounds';
    else if (full.length) structType = guessedType === 'backgrounds' ? 'backgrounds' : 'effects';
    else if (content.length >= 2) structType = guessedType === 'effects' ? 'effects' : 'props';
  }
  return { structType, poses: uniq(poses), faces: uniq(faces) };
}

/** Vietnamese/English words for Chinese layer names, so "bỏ chạy" or "run" finds 逃跑 inside a PSD. */
function layerTerms(names) {
  const tr = loadTranslations();
  const out = [];
  for (const n of names) {
    out.push(n);
    const t = tr.get(n);
    if (t) out.push(...t.vi, ...t.en);
  }
  return out.join(' ');
}

// Lightweight domain bilingual dictionary so Vietnamese/English searches hit Chinese PSD filenames immediately.
const KEYWORD_MAP = [
  [
    /海盗|海贼|船长|路飞|索隆|山治|香克斯|白胡子|巴基|鹰眼|克洛克|海军/,
    'hải tặc hải quân pirate marine one piece',
  ],
  [/剑|刀|斩|劈|斧|枪|炮|弓|盾|武器/, 'kiếm đao chém súng pháo vũ khí sword blade slash gun cannon weapon'],
  [
    /特效|烟雾|火焰|雷电|闪电|爆炸|冲击|气场|血|光效|斩击/,
    'hiệu ứng khói lửa sét nổ aura máu chém fx effect smoke fire lightning explosion blood slash',
  ],
  [/表情|豆豆眼|瞳孔|眼睛/, 'biểu cảm khuôn mặt mắt face expression eyes'],
  [
    /房间|卧室|街道|城镇|港口|码头|甲板|船|森林|山|天空|大厅|教室|办公室|医院|酒店|酒馆|背景|场景/,
    'bối cảnh nền phòng phố cảng tàu rừng núi trời quán rượu background room street port ship',
  ],
  [
    /书|卷轴|箱|桌|椅|床|车|手机|电脑|钱|宝箱|酒瓶|灯|门|窗/,
    'đạo cụ sách cuộn giấy thùng bàn ghế xe tiền rương chai đèn prop book scroll box table car',
  ],
  [/龙|虎|狼|狗|猫|鸟|蛇|蛙|兽|怪|尾|妖|魔/, 'quái thú rồng hổ sói chó mèo thú monster dragon beast animal'],
  [/(?<!涂)鸦/, 'quạ chim crow raven bird'],
  [/之呼吸|水球|水龙卷|水波|海浪|巨浪|水柱|水花|漩涡特效/, 'nước thủy water'],
  [
    /男|女|老|孩|学生|医生|警察|保镖|上班族|路人|修仙|皇帝|将军|士兵|忍者|鸣人|佐助/,
    'nhân vật người nam nữ lão trẻ học sinh lính ninja character person',
  ],
];

export function cleanPsdName(filename) {
  return filename
    .replace(/\.psd$/i, '')
    .replace(/_\d{10,}$/, '')
    .trim();
}

export function guessPsdType(cleanName) {
  if (/特效|烟雾|火焰|雷电|闪电|爆炸|冲击|斩击|劈山|光效|血溅/.test(cleanName)) return 'effects';
  // techniques named by their look: water breathing, water ball/shield, water/fire tornado, X 攻击 (冰柱攻击, 水波攻击)
  if (/之呼吸|水球|[水火]龙卷|攻击|防护罩|保护罩|能量聚集|螺旋丸|水波纹/.test(cleanName)) return 'effects';
  if (
    /背景|场景|房间|卧室|街道|城镇|港口|码头|甲板|大厅|教室|办公室|医院|酒馆|森林|海岸|夜景|室内|室外|内景|外景/.test(
      cleanName,
    )
  )
    return 'backgrounds';
  if (
    /车|书|卷轴|箱|桌|椅|床|手机|电脑|武器|剑|刀|枪|炮|盾|酒瓶|尺|笔|具|灯|门|窗|宝|鞋|甲|裤|幡|面具|钟|锁/.test(
      cleanName,
    )
  )
    return 'props';
  return 'characters';
}

/** The author's name translated (asset-name-translations.txt): the whole name and each item of a sheet, a trailing copy
 *  number dropped (水之呼吸2 → 水之呼吸), so "nước" finds 水之呼吸 and "phi tiêu" the sheet that lists 飞镖. */
function nameTerms(cleanName) {
  const tr = loadTranslations(),
    out = [];
  for (const it of new Set([cleanName, ...cleanName.split(/[，,、]/)].map((x) => x.trim()).filter(Boolean))) {
    const t = tr.get(it) ?? tr.get(it.replace(/\s*[(（]?\d+[)）]?$/, ''));
    if (t) out.push(...t.vi, ...t.en);
  }
  return out;
}

function buildSearchBody(cleanName, relPath, guessedType, struct = null) {
  const extras = [...nameTerms(cleanName)];
  for (const [re, tags] of KEYWORD_MAP) {
    if (re.test(cleanName)) extras.push(tags);
  }
  if (struct) {
    if (struct.struct_type && struct.struct_type !== guessedType) extras.push(struct.struct_type);
    extras.push(
      layerTerms([...JSON.parse(struct.poses_json ?? '[]'), ...JSON.parse(struct.faces_json ?? '[]')]),
    );
  }
  const raw = [cleanName, relPath.replace(/[\\/._-]+/g, ' '), guessedType, ...extras].join(' ');
  return `${raw} ${fold(raw)}`;
}

export class PsdArchiveIndex {
  constructor(dbPath = defaultArchiveDbPath(), { rootDir = defaultArchiveRoot() } = {}) {
    this.dbPath = dbPath;
    this.rootDir = rootDir;
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS psd_files(
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        rel_path TEXT NOT NULL UNIQUE,
        full_path TEXT NOT NULL,
        folder TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        guessed_type TEXT NOT NULL,
        extracted_asset_id TEXT
      );
      CREATE INDEX IF NOT EXISTS psd_files_type ON psd_files(guessed_type);
      CREATE VIRTUAL TABLE IF NOT EXISTS psd_search USING fts5(id UNINDEXED, body, tokenize='unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS archive_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS psd_struct(
        id TEXT PRIMARY KEY,
        mtime_ms INTEGER NOT NULL,
        width INTEGER, height INTEGER, layers INTEGER,
        struct_type TEXT,
        top_json TEXT, poses_json TEXT, faces_json TEXT,
        error TEXT,
        indexed_at TEXT NOT NULL
      );
    `);
    // v2: top-level layer coverage/opacity (layout_json) and the classifier version that produced struct_type
    const cols = new Set(
      this.db
        .prepare('PRAGMA table_info(psd_struct)')
        .all()
        .map((c) => c.name),
    );
    if (!cols.has('layout_json')) this.db.exec('ALTER TABLE psd_struct ADD COLUMN layout_json TEXT');
    if (!cols.has('version')) this.db.exec('ALTER TABLE psd_struct ADD COLUMN version INTEGER');
  }
  close() {
    this.db.close();
  }

  count() {
    return this.db.prepare('SELECT COUNT(*) AS n FROM psd_files').get().n;
  }

  /** Recursively scan rootDir for *.psd files and refresh the FTS5 index. */
  scan(rootDir = this.rootDir) {
    if (!existsSync(rootDir)) return { scanned: 0, rootDir, exists: false };
    const found = [];
    const walk = (dir) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.isFile() && /\.psd$/i.test(e.name)) {
          let st;
          try {
            st = statSync(full);
          } catch {
            continue;
          }
          const rel = relative(rootDir, full).replace(/\\/g, '/');
          const id = 'psd_' + createHash('sha256').update(rel.toLowerCase()).digest('hex').slice(0, 20);
          const name = cleanPsdName(e.name);
          const folder = rel.includes('/') ? rel.split('/')[0] : '';
          const guessedType = guessPsdType(name);
          found.push({
            id,
            name,
            rel,
            full,
            folder,
            size: st.size,
            mtime: Math.round(st.mtimeMs),
            guessedType,
          });
        }
      }
    };
    const t0 = Date.now();
    walk(rootDir);

    const existingExtracted = new Map(
      this.db
        .prepare('SELECT id, extracted_asset_id FROM psd_files WHERE extracted_asset_id IS NOT NULL')
        .all()
        .map((r) => [r.id, r.extracted_asset_id]),
    );

    const insertFile = this.db.prepare(
      'INSERT INTO psd_files(id,name,rel_path,full_path,folder,size_bytes,mtime_ms,guessed_type,extracted_asset_id) VALUES(?,?,?,?,?,?,?,?,?)',
    );
    const insertFts = this.db.prepare('INSERT INTO psd_search(id,body) VALUES(?,?)');
    const structOf = this.db.prepare('SELECT * FROM psd_struct WHERE id=? AND mtime_ms=? AND error IS NULL');

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('DELETE FROM psd_search; DELETE FROM psd_files;');
      for (const f of found) {
        insertFile.run(
          f.id,
          f.name,
          f.rel,
          f.full,
          f.folder,
          f.size,
          f.mtime,
          f.guessedType,
          existingExtracted.get(f.id) ?? null,
        );
        insertFts.run(
          f.id,
          buildSearchBody(f.name, f.rel, f.guessedType, structOf.get(f.id, f.mtime) ?? null),
        );
      }
      this.db
        .prepare('INSERT OR REPLACE INTO archive_meta(key,value) VALUES(?,?)')
        .run(
          'last_scan',
          JSON.stringify({
            at: new Date().toISOString(),
            rootDir,
            count: found.length,
            elapsedMs: Date.now() - t0,
          }),
        );
      this.db.exec('COMMIT');
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw e;
    }
    return { scanned: found.length, rootDir, exists: true, elapsedMs: Date.now() - t0 };
  }

  ensureScanned() {
    if (this.count() === 0 && existsSync(this.rootDir)) return this.scan(this.rootDir);
    return null;
  }

  get(id) {
    return this.db.prepare('SELECT * FROM psd_files WHERE id=?').get(id) ?? null;
  }

  markExtracted(id, assetId) {
    this.db.prepare('UPDATE psd_files SET extracted_asset_id=? WHERE id=?').run(assetId, id);
  }

  search(query, { type, limit = 20, offset = 0 } = {}) {
    this.ensureScanned();
    const q = String(query ?? '').trim();
    const params = [];
    const typeFilter = type ? ' AND COALESCE(st.struct_type,f.guessed_type)=?' : '';
    if (!q) {
      const total = this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM psd_files f LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE 1=1${typeFilter}`,
        )
        .get(...(type ? [type] : [])).n;
      const rows = this.db
        .prepare(
          `SELECT f.*, st.struct_type, st.poses_json, st.faces_json, st.width, st.height FROM psd_files f LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE 1=1${typeFilter} ORDER BY f.name LIMIT ? OFFSET ?`,
        )
        .all(...(type ? [type] : []), limit, offset);
      return {
        total,
        items: rows.map((r) => formatRow(r, q)),
        nextOffset: offset + limit < total ? offset + limit : null,
      };
    }
    // Most precise first: Chinese names whose Vietnamese/English gloss is exactly the query (bỏ chạy → 逃跑), then the
    // whole phrase, then every word anywhere (the old behaviour) — the first expression with hits wins.
    const folded = fold(q),
      words = folded
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => t.replace(/"/g, ''));
    const glossed = [...loadTranslations()]
      .filter(
        ([zh, t]) =>
          /\p{Script=Han}/u.test(zh) &&
          !zh.includes('::') &&
          [...t.vi, ...t.en].some((g) => fold(g) === folded),
      )
      .map(([zh]) => zh.replace(/"/g, ''));
    const exprs = [
      ...(glossed.length ? [glossed.map((z) => `"${z}"*`).join(' OR ')] : []),
      `"${words.join(' ')}"`,
      `"${words.join(' ')}"*`,
      words.map((t) => `"${t}"*`).join(' AND '),
    ];
    const baseWhere = `psd_search MATCH ?${typeFilter}`;
    const countOf = (expr) =>
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM psd_search s JOIN psd_files f ON f.id=s.id LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE ${baseWhere}`,
        )
        .get(...(type ? [expr, type] : [expr])).n;
    let matchExpr = exprs[exprs.length - 1];
    for (const expr of exprs)
      if (countOf(expr)) {
        matchExpr = expr;
        break;
      }
    if (type) params.push(matchExpr, type);
    else params.push(matchExpr);

    const total = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM psd_search s JOIN psd_files f ON f.id=s.id LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE ${baseWhere}`,
      )
      .get(...params).n;
    const rows = this.db
      .prepare(
        `SELECT f.*, st.struct_type, st.poses_json, st.faces_json, st.width, st.height, bm25(psd_search) AS rank FROM psd_search s JOIN psd_files f ON f.id=s.id LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE ${baseWhere} ORDER BY rank, f.name LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    return {
      total,
      items: rows.map((r) => formatRow(r, q, glossed)),
      nextOffset: offset + limit < total ? offset + limit : null,
    };
  }
}

/** Layers of the found PSD whose name or translation matches the query: why a file matched. */
function matchedLayers(names, query, glossed = []) {
  const phrase = fold(query).trim();
  if (!phrase) return [];
  const tr = loadTranslations();
  const re = new RegExp(`(^|[^\\p{L}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u');
  return names
    .filter(
      (n) =>
        glossed.includes(n) ||
        [n, ...(tr.get(n)?.vi ?? []), ...(tr.get(n)?.en ?? [])].some((g) => re.test(fold(g))),
    )
    .slice(0, 12);
}

function formatRow(r, query = '', glossed = []) {
  const poses = r.poses_json ? JSON.parse(r.poses_json) : null,
    faces = r.faces_json ? JSON.parse(r.faces_json) : null;
  return {
    id: r.id,
    name: r.name,
    relPath: r.rel_path,
    folder: r.folder,
    sizeMB: Math.round((r.size_bytes / 1048576) * 10) / 10,
    type: r.struct_type ?? r.guessed_type,
    guessedType: r.guessed_type,
    indexed: Boolean(r.struct_type),
    ...(r.width ? { canvas: [r.width, r.height] } : {}),
    ...(poses
      ? {
          poseCount: poses.length,
          faceCount: faces.length,
          matchedPoses: matchedLayers(poses, query, glossed),
          matchedFaces: matchedLayers(faces, query, glossed),
        }
      : {}),
    extractedCatalogId: r.extracted_asset_id ? 'import/' + r.extracted_asset_id : null,
  };
}

/** Full pose and face lists of one indexed PSD (null when not indexed yet). */
export function psdLayersOf(archive, id) {
  const r = archive.db
    .prepare(
      'SELECT st.* FROM psd_files f JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE f.id=?',
    )
    .get(id);
  return r
    ? {
        type: r.struct_type,
        poses: JSON.parse(r.poses_json ?? '[]'),
        faces: JSON.parse(r.faces_json ?? '[]'),
        canvas: [r.width, r.height],
        layers: r.layers,
      }
    : null;
}

/**
 * Read the layer tree of every PSD whose structure is missing, older than the file or classified by an older
 * STRUCT_VERSION, in a few Python workers, and fold poses/faces into the search index. Names and bboxes only, plus the
 * pixels of full-frame top layers (see psd-layer-index.py). Incremental: an unchanged file is not opened twice.
 */
export async function indexPsdLayers(
  archive,
  { concurrency = 4, limit = Infinity, python = 'python', onProgress = () => {} } = {},
) {
  archive.ensureScanned();
  // missing, older than the file, or classified by an older STRUCT_VERSION (only names were read then)
  const stale = `st.id IS NULL OR COALESCE(st.version,1)<${STRUCT_VERSION}`;
  const pending = archive.db
    .prepare(
      `SELECT f.* FROM psd_files f LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms
    WHERE ${stale} ORDER BY f.size_bytes`,
    )
    .all();
  const todo = Number.isFinite(limit) ? pending.slice(0, limit) : pending;
  const upsert = archive.db
    .prepare(`INSERT OR REPLACE INTO psd_struct(id,mtime_ms,width,height,layers,struct_type,top_json,poses_json,faces_json,error,indexed_at,layout_json,version)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,${STRUCT_VERSION})`);
  const delFts = archive.db.prepare('DELETE FROM psd_search WHERE id=?'),
    insFts = archive.db.prepare('INSERT INTO psd_search(id,body) VALUES(?,?)');
  const byId = new Map(todo.map((r) => [r.id, r]));
  let done = 0,
    failed = 0;
  const store = (out) => {
    const f = byId.get(out.id);
    if (!f) return;
    const now = new Date().toISOString();
    if (out.error) {
      failed++;
      upsert.run(f.id, f.mtime_ms, null, null, null, null, null, null, null, out.error, now, null);
    } else {
      const c = classifyPsdStructure(out, { name: f.name, guessedType: f.guessed_type });
      const posesJson = JSON.stringify(c.poses),
        facesJson = JSON.stringify(c.faces);
      upsert.run(
        f.id,
        f.mtime_ms,
        out.w,
        out.h,
        out.layers,
        c.structType,
        JSON.stringify(out.top ?? []),
        posesJson,
        facesJson,
        null,
        now,
        out.layout ? JSON.stringify(out.layout) : null,
      );
      delFts.run(f.id);
      insFts.run(
        f.id,
        buildSearchBody(f.name, f.rel_path, f.guessed_type, {
          struct_type: c.structType,
          poses_json: posesJson,
          faces_json: facesJson,
        }),
      );
    }
    done++;
    onProgress({ done, failed, total: todo.length });
  };
  const chunks = Array.from({ length: Math.max(1, Math.min(concurrency, todo.length)) }, () => []);
  todo.forEach((r, i) => chunks[i % chunks.length].push(r));
  await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (chunk) =>
          new Promise((resolveRun, reject) => {
            const child = spawn(python, [LAYER_SCRIPT], {
              windowsHide: true,
              stdio: ['pipe', 'pipe', 'pipe'],
              env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
            });
            let buf = '',
              err = '';
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', (d) => {
              buf += d;
              let i;
              while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i).trim();
                buf = buf.slice(i + 1);
                if (line) {
                  try {
                    store(JSON.parse(line));
                  } catch {}
                }
              }
            });
            child.stderr.on('data', (d) => {
              err += d;
              if (err.length > 4000) err = err.slice(-4000);
            });
            child.on('error', reject);
            child.on('close', (code) =>
              code === 0
                ? resolveRun()
                : reject(Error('psd-layer-index.py thoát mã ' + code + ': ' + err.slice(-400))),
            );
            for (const r of chunk) child.stdin.write(JSON.stringify({ id: r.id, path: r.full_path }) + '\n');
            child.stdin.end();
          }),
      ),
  );
  const remaining = archive.db
    .prepare(
      `SELECT COUNT(*) AS n FROM psd_files f LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms WHERE ${stale}`,
    )
    .get().n;
  archive.db
    .prepare('INSERT OR REPLACE INTO archive_meta(key,value) VALUES(?,?)')
    .run(
      'last_layer_index',
      JSON.stringify({ at: new Date().toISOString(), indexed: done, failed, remaining }),
    );
  return { indexed: done, failed, remaining };
}

let singleton = null;
export function getPsdArchive() {
  if (!singleton) singleton = new PsdArchiveIndex();
  return singleton;
}

/** Generate (or reuse cached) 640px PNG thumbnail from a PSD's embedded composite image. */
export async function getPsdThumbnail(
  id,
  { archive = getPsdArchive(), thumbDir = defaultThumbDir(), python = 'python' } = {},
) {
  archive.ensureScanned();
  const row = archive.get(id);
  if (!row) throw Object.assign(Error('Không tìm thấy PSD trong kho: ' + id), { status: 404 });
  if (!existsSync(row.full_path))
    throw Object.assign(Error('File PSD không tồn tại trên đĩa: ' + row.rel_path), { status: 404 });
  mkdirSync(thumbDir, { recursive: true });
  const thumbPath = resolve(thumbDir, `${row.id}-${row.mtime_ms}.png`);
  if (!existsSync(thumbPath)) {
    await execFileAsync(
      python,
      [EXTRACT_SCRIPT, '--thumb', row.full_path, '--out', thumbPath, '--max-size', '640'],
      { windowsHide: true, timeout: 60000 },
    );
  }
  return { bytes: readFileSync(thumbPath), row, thumbPath };
}

/** Lazily extract a single PSD into Studio's imports/ catalog so scene-plan and Studio UI can use it immediately.
 *  keepCanvas: keep layers at full PSD canvas size (props laid out relative to their frame, e.g. anchored jewellery). */
export async function extractPsdAsset(
  id,
  {
    type,
    label,
    keepCanvas = false,
    archive = getPsdArchive(),
    importsRoot = defaultImportsRoot(),
    python = 'python',
    onExtracted,
  } = {},
) {
  archive.ensureScanned();
  const row = archive.get(id);
  if (!row) throw Object.assign(Error('Không tìm thấy PSD trong kho: ' + id), { status: 404 });
  if (!existsSync(row.full_path))
    throw Object.assign(Error('File PSD không tồn tại trên đĩa: ' + row.rel_path), { status: 404 });
  const targetType = type ?? row.guessed_type;
  const targetLabel = (label ?? row.name).trim() || row.name;
  const assetId = row.id;
  const { stdout } = await execFileAsync(
    python,
    [
      EXTRACT_SCRIPT,
      '--extract',
      row.full_path,
      '--out-root',
      importsRoot,
      '--id',
      assetId,
      '--type',
      targetType,
      '--label',
      targetLabel,
      ...(keepCanvas ? ['--keep-canvas'] : []),
    ],
    { windowsHide: true, timeout: 180000, maxBuffer: 10 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  archive.markExtracted(row.id, assetId);
  if (onExtracted) onExtracted();
  return parsed;
}
