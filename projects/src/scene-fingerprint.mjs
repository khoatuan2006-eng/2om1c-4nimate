import { storyHash } from './production/story-chain.mjs';
export function sceneEvidenceFingerprint(scene) {
  const { document, from, to, ...source } = scene;
  const { revision, storyChains, operationBatches, ...visual } = document;
  return storyHash({ source, document: visual });
}
