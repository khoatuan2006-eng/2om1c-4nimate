import {preproductionRoot} from '../../../workspace-paths.mjs';
// Author names: a PSD from the archive keeps the name its author gave it (the source file name in the extracted
// asset's manifest), whatever label an agent later put on it in a casting lock ("青蛙1", not "Cóc đưa tin 3/4").
// Story matching for such an asset uses only that name and its faithful translation (asset-name-translations.txt);
// keywords an agent invented are for images added by us (custom_*, supplemental-*), which have no author name.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadTranslations } from '../../../assets/src/semantic-catalog.mjs';

const IMPORTS_ROOT = resolve(process.env.EDITOR_IMPORTS_DIR ?? resolve(preproductionRoot, 'nhat-thanh/resource-library/imports'));
const cache = new Map();

/** Author's name of an extracted archive PSD (`import/psd_…`), or null for our own images / when the library is absent. */
export function authorNameOf(asset, { importsRoot = IMPORTS_ROOT } = {}) {
  const m = /^import\/(psd_[0-9a-f]+)$/.exec(String(asset ?? ''));
  if (!m) return null;
  const key = `${importsRoot}|${m[1]}`;
  if (cache.has(key)) return cache.get(key);
  let name = null;
  try {
    const dir = join(importsRoot, 'assets', m[1]);
    const v = readdirSync(dir).filter(d => /^v\d+$/.test(d)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).pop();
    const manifest = JSON.parse(readFileSync(join(dir, v, 'asset.manifest.json'), 'utf8'));
    const file = String(manifest.source?.path ?? '').split(/[\\/]/).pop() ?? '';
    name = file.replace(/(?:_\d{10,})?\.psd$/i, '').trim() || null;
  } catch { name = null; }
  cache.set(key, name);
  return name;
}

/** Faithful Vietnamese glosses of an author name: the whole name, then each item of a sheet ("飞镖，回旋镖，…"),
 *  with a trailing copy number dropped ("青蛙1" → 青蛙). Empty when the name has no translation yet. */
export function authorGloss(name, translations = loadTranslations()) {
  if (!name) return [];
  const items = String(name).split(/[，,、]/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const it of new Set([String(name).trim(), ...items])) {
    const t = translations.get(it) ?? translations.get(it.replace(/\s*[(（]?\d+[)）]?$/, ''));
    if (t) out.push(...t.vi);
  }
  return [...new Set(out)];
}

/** "青蛙1 (ếch)" — how a brief names an archive asset; null for our own images. */
export function authorLabel(asset, opts) {
  const name = authorNameOf(asset, opts);
  if (!name) return null;
  const gloss = authorGloss(name);
  return gloss.length ? `${name} (${gloss.slice(0, 3).join(', ')})` : name;
}
