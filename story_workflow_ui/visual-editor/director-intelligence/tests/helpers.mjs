// Shared test inputs: EP08-S01 from the labeled eval file plus this folder's fixtures.
import { loadEp08, runOne } from '../semantic-bench.mjs';
export const ep = loadEp08();
export const base = { intents: ep.intents, castingLock: ep.castingLock, quotes: ep.quotes, frames: ep.frames, sceneId: 'S01', episode: 'ep08' };
export const clone = x => JSON.parse(JSON.stringify(x));
export const auditOf = (direction, extra = {}) => runOne({ ...base, direction, ...extra });
