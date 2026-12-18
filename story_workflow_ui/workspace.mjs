import {existsSync, lstatSync, realpathSync, symlinkSync} from 'node:fs';
import {relative, dirname, resolve} from 'node:path';
import {editorRoot} from './paths.mjs';

const root = resolve(import.meta.dirname, '..');
const modules = {
  "studio": "audio authoring canvas-renderer composition export layout overlays providers rhythm scene-compiler server sound typography ui",
  "agent": "agent-runtime continuity critic evals harness-monitor memory ontology pipeline staging-loop",
  "assets": "assets",
  "projects": "storage production"
};

// Preserve old CLI paths and the original data store. Never replace a user's directory.
function link(alias, target) {
  if (lstatSync(alias, {throwIfNoEntry:false})) {
    if (realpathSync(alias) !== realpathSync(target)) throw new Error('Conflicting directory ' + alias);
    return;
  }
  const windows = process.platform === 'win32';
  symlinkSync(windows ? target : relative(dirname(alias), target), alias, windows ? 'junction' : 'dir');
}

for (const [name, dirs] of Object.entries(modules)) {
  const home = resolve(root, name);
  for (const dir of dirs.split(' ')) {
    const source = resolve(home, 'src', dir);
    if (!existsSync(source)) throw new Error('Missing source ' + source);
    link(resolve(editorRoot, dir), source);
  }
  if (existsSync(resolve(import.meta.dirname, 'node_modules'))) {
    link(resolve(home, 'node_modules'), resolve(import.meta.dirname, 'node_modules'));
  }
}
for (const [alias, dir] of Object.entries({
  'projects/data':'visual-editor/data',
  'projects/preproduction':'preproduction',
  'assets/audio-library':'audio-library',
  'assets/library':'../asset_browser/library',
})) {
  const target = resolve(import.meta.dirname, dir);
  if (existsSync(target)) link(resolve(root, alias), target);
}
