// Only story analysis spans the episode. Keep downstream artifacts separate.
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fail, readJson } from './common.mjs';
import { quoteDigest } from '../timing-resolver.mjs';
import { humanApproval } from '../memory/knowledge-rag.mjs';

export function selectScene(paths, story, requested) {
  const scenes = story.scenes ?? [];
  const scene = requested == null
    ? scenes.find(s => !humanApproval(paths.episodeDir, s.id))
    : scenes.find(s => s.id === requested);
  if (!scene) fail(requested == null ? 'Không còn cảnh chờ duyệt.' : 'Không có cảnh "' + requested + '" trong story-beats.json. Chỉ chọn một cảnh.');
  return scene;
}

export function scenePaths(paths, sceneId) {
  if (typeof sceneId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(sceneId)) fail('Cần một --scene=<id> hợp lệ.');
  const sceneDir = join(paths.scenesDir, sceneId);
  const scoped = { ...paths, sceneId, sceneDir };
  for (const key of ['castingDraft', 'castingLock', 'boardMd', 'timingLock', 'timingReport', 'directReport', 'qaReport']) {
    if (paths[key]) scoped[key] = join(sceneDir, basename(paths[key]));
  }
  return scoped;
}

// Old applied scenes keep their original inputs. A new scene gets its own lock: stage 2 cuts it from the episode lock
// when that covers everything the scene needs (derivedFrom:'episode-lock'), otherwise it drafts one for approval.
export function sceneInputs(paths, sceneId) {
  const scoped = scenePaths(paths, sceneId);
  if (!existsSync(scoped.castingDraft) && !existsSync(scoped.castingLock)
      && existsSync(join(paths.scenesDir, sceneId + '.applied-doc.json'))) {
    scoped.castingLock = join(paths.episodeDir, 'casting-lock.json');
    if (!existsSync(scoped.timingLock)) scoped.timingLock = join(paths.episodeDir, 'timing-lock.json');
  }
  return scoped;
}

export function timingReady(paths, scene) {
  const lock = readJson(paths.timingLock, null);
  return Boolean(lock?.scenes?.[scene.id] && scene.beats.every(b => lock.beats?.[b.id]?.scene === scene.id && lock.beats[b.id].quoteSha256 === quoteDigest(b.quote)));
}
