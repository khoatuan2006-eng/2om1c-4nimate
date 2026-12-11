// Shared by the autonomous orchestrator and the IDE workflow (kept separate to avoid an import cycle).
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { nowIso } from '../pipeline/common.mjs';

export const agentEventsPath = paths => join(paths.episodeDir, 'agent-events.jsonl');
// `_understanding` is the director's restatement of intent (a note, stripped before compile): adding or editing it
// must not mark an applied scene as changed.
export const directionSha = direction => { const { _understanding, ...rest } = direction && typeof direction === 'object' ? direction : { v: direction }; return createHash('sha256').update(JSON.stringify(direction && typeof direction === 'object' ? rest : (direction ?? null))).digest('hex').slice(0, 16); };

/** Append-only event log (one JSON per line) so per-scene/per-round history survives state overwrites. */
export function appendAgentEvent(paths, event) {
  mkdirSync(paths.episodeDir, { recursive: true });
  appendFileSync(agentEventsPath(paths), JSON.stringify({ ts: nowIso(), ...event }) + '\n');
}
