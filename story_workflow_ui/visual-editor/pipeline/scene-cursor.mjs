import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, tryReadJson } from './common.mjs';

/**
 * Human approval of a scene's current revision: scenes/<S>.labels.json verdict "pass", or a "human-label" pass event
 * in agent-events.jsonl, for the revision recorded in <S>.applied-doc.json (any revision when nothing was applied).
 */
export function humanApproval(episodeDir, sceneId) {
  const scenesDir = join(episodeDir, 'scenes');
  const applied = tryReadJson(join(scenesDir, `${sceneId}.applied-doc.json`));
  const rev = Number.isInteger(applied?.revision) ? applied.revision : null;
  const matches = r => rev === null || r === rev;
  const labels = tryReadJson(join(scenesDir, `${sceneId}.labels.json`));
  if (labels?.verdict === 'pass' && matches(labels.documentRevision)) return { source: 'labels', documentRevision: labels.documentRevision };
  const eventsFile = join(episodeDir, 'agent-events.jsonl');
  if (!existsSync(eventsFile)) return null;
  let found = null;
  for (const line of readFileSync(eventsFile, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'human-label' || e.scene !== sceneId) continue;
    found = e.verdict === 'pass' && matches(e.documentRevision) ? { source: 'event', documentRevision: e.documentRevision, at: e.ts ?? e.at ?? null } : (matches(e.documentRevision) ? null : found);
  }
  return found;
}

// Keep status, the IDE and the CLI on one approval cursor.
export function firstUnapproved(paths, scenes) {
  return scenes.find(scene => !humanApproval(paths.episodeDir, scene.id)) ?? null;
}

export function activeEpisodeScene(paths) {
  const story = readJson(paths.storyBeats, null);
  return firstUnapproved(paths, story?.scenes ?? [])?.id ?? null;
}

export function previousUnapprovedScene(paths, sceneId) {
  const scenes = readJson(paths.storyBeats, null)?.scenes ?? [];
  const index = scenes.findIndex(scene => scene.id === sceneId);
  return index <= 0 ? null : firstUnapproved(paths, scenes.slice(0, index))?.id ?? null;
}
