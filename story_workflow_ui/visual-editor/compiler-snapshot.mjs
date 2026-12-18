export * from '../../agent/src/compiler-snapshot.mjs';
import * as api from '../../agent/src/compiler-snapshot.mjs';
if (import.meta.main) await api.runCommand();
