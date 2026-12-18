import { editorRoot } from '../../../workspace-paths.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { realpathSync, existsSync } from 'node:fs';
import { extractPsdAsset, getPsdArchive } from '../../../assets/src/psd-archive.mjs';

const types = { character: 'characters', prop: 'props', background: 'backgrounds' };

// Only accept an indexed file. A remote candidate never grants access to a new path.
export function indexedSource(archive, source) {
  const path = realpathSync(source);
  const rel = relative(realpathSync(archive.rootDir), path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || extname(path).toLowerCase() !== '.psd') {
    throw Error('PSD nằm ngoài kho Studio.');
  }
  archive.ensureScanned();
  const row = archive.db
    .prepare('SELECT id, full_path FROM psd_files WHERE full_path = ?')
    .get(resolve(source));
  if (!row || realpathSync(row.full_path) !== path) throw Error('PSD chưa được lập chỉ mục trong Studio.');
  return row.id;
}

export async function importDiscoveredPsd(candidate, importsRoot, archive = getPsdArchive()) {
  if (!Object.values(types).includes(candidate.type)) throw Error('Loại PSD không hợp lệ.');
  const id = indexedSource(archive, candidate.localPsd);
  return extractPsdAsset(id, {
    type: candidate.type,
    label: candidate.name,
    archive,
    importsRoot,
    python: process.env.STUDIO_PYTHON || 'python',
  });
}

export const localDiscovery = {
  externalLabel: 'Kho PSD Studio',
  async fetchExternalCandidates(terms, role, options = {}, archive = getPsdArchive()) {
    const found = new Map();
    const type = types[role];
    if (!type) return { candidates: [], errors: [] };
    const limit = Math.min(30, Math.max(1, Number(options.pageSize) || 24));
    for (const query of terms.slice(0, 3)) {
      if (!query?.trim()) continue;
      for (const item of archive.search(query, { type, limit }).items) {
        const row = archive.get(item.id);
        if (row)
          found.set(item.id, {
            name: item.name,
            requestedRole: role,
            source: 'studio-archive',
            localPsd: row.full_path,
            remoteId: item.id,
            picUrl: '/api/psd-archive/thumb?id=' + encodeURIComponent(item.id),
            hasPsd: true,
          });
      }
    }
    return { candidates: [...found.values()].slice(0, limit), errors: [] };
  },
};

const adapter = pathToFileURL(resolve(editorRoot, 'discovery-provider.local.mjs'));
export async function loadDiscoveryProvider() {
  if (process.env.ORBIT_TEST_MODE === '1' || !existsSync(fileURLToPath(adapter))) return localDiscovery;
  return import(/* @vite-ignore */ adapter.href);
}
