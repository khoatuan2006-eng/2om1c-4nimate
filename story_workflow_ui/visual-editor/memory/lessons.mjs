/**
 * Negative experience memory (M−, after ManimAgent's validated-failure channel), with no model call:
 *  - guard-fix: a blocking guard error present on the previous guard run of a scene and gone on this one was
 *    fixed → the message (which already says what to do) becomes a lesson;
 *  - human: defects the human reviewer asked to fix (scene_label revise).
 * Lessons are per series (preproduction/<series>/lessons.jsonl) and the brief pulls the most frequent ones
 * so the next scene avoids them on the first write. Nothing here is written for agent-only opinions.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJson, writeJson } from '../pipeline/common.mjs';

export const lessonsFile = paths => join(paths.seriesDir, 'lessons.jsonl');
const lastGuardFile = (paths, sceneId) => join(paths.scenesDir, '_guard-last', `${sceneId}.json`);
const codeOf = msg => String(msg).match(/\[([A-GWL][0-9]{1,2})(?:-[a-z-]+)?\]/)?.[1] ?? null;

/** Stable key of a guard message: no beat label, no numbers, no quoted values. */
export function lessonKey(msg) {
  return String(msg)
    .replace(/^beat [^:]+:\s*/, '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d+(\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

export function readLessons(paths) {
  const file = lessonsFile(paths);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function append(paths, entries) {
  if (!entries.length) return;
  const file = lessonsFile(paths);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
}

/** Compare this guard run with the previous one of the same scene; fixed errors become lessons. */
export function recordGuardRound(paths, { episode, sceneId, errors = [], location = null, now = new Date().toISOString() }) {
  const prev = readJson(lastGuardFile(paths, sceneId), null);
  const current = Object.fromEntries(errors.map(e => [lessonKey(e), String(e)]));
  const fixed = prev ? Object.entries(prev.errors ?? {}).filter(([k]) => !(k in current)) : [];
  const entries = fixed.map(([key, message]) => ({ at: now, source: 'guard-fix', code: codeOf(message), key, scene: `${episode}/${sceneId}`, location, message: message.replace(/^beat [^:]+:\s*/, '') }));
  append(paths, entries);
  writeJson(lastGuardFile(paths, sceneId), { at: now, errors: current });
  return entries;
}

/** The human reviewer's "fix this" defects become lessons too (weighted higher when ranked). */
export function recordHumanDefects(paths, { episode, sceneId, defects = [], now = new Date().toISOString() }) {
  const entries = defects.map(d => {
    const message = [d.observed ?? d.note ?? '', d.fixHint ? `→ ${d.fixHint}` : ''].filter(Boolean).join(' ');
    return { at: now, source: 'human', code: String(d.ruleId ?? '').match(/^[A-GWL][0-9]{1,2}/)?.[0] ?? null, key: lessonKey(message), scene: `${episode}/${sceneId}`, message };
  }).filter(e => e.message);
  append(paths, entries);
  return entries;
}

/** Most frequent lessons (human counts double); the latest wording of each is shown. */
export function topLessons(lessons, { limit = 8 } = {}) {
  const groups = new Map();
  for (const l of lessons) {
    const k = `${l.source === 'human' ? 'h' : 'g'}|${l.key}`;
    const g = groups.get(k) ?? { ...l, count: 0, scenes: new Set() };
    g.count += 1; g.scenes.add(l.scene); g.message = l.message; g.at = l.at;
    groups.set(k, g);
  }
  return [...groups.values()]
    .map(g => ({ ...g, scenes: [...g.scenes], score: g.count * (g.source === 'human' ? 2 : 1) }))
    .sort((a, b) => b.score - a.score || String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}

export function renderLessonsSection(lessons, { limit = 8 } = {}) {
  const top = topLessons(lessons, { limit });
  if (!top.length) return [];
  return [
    '## Lỗi hay gặp — tránh ngay từ lần viết đầu (bộ nhớ M−)', '',
    'Rút từ những lần guard chặn rồi đã sửa, và từ góp ý của người duyệt. Đọc trước khi viết direction.', '',
    ...top.map(l => `- ${l.source === 'human' ? '👤 người duyệt' : '🛡 guard'}${l.code ? ` [${l.code}]` : ''} ×${l.count}: ${l.message.slice(0, 260)}`),
  ];
}
