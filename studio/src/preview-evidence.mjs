import { editorRoot } from '../../workspace-paths.mjs';
import { compositionVersionSync, productionInputsDigest } from '../../projects/src/production-inputs.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { storyHash } from '../../projects/src/production/story-chain.mjs';
import { atomicWriteBytes } from '../../projects/src/storage/atomic-write.mjs';
import { freezeExportMedia, verifyExportMedia } from './export/export-media.mjs';
import { inspectSceneCanvasSupport } from './canvas-renderer/frame-ir.mjs';
import { captureCanvasFrames } from './canvas-renderer/node-backend.mjs';

export async function compositionVersion(project) {
  return compositionVersionSync(project);
}

import { sceneEvidenceFingerprint } from '../../projects/src/scene-fingerprint.mjs';
export { sceneEvidenceFingerprint };
/** Cheap fingerprint of every renderer source file (name+size+mtime): a work directory built from older code must not be reused. */
export async function rendererSourceStamp(directory = editorRoot) {
  const parts = [];
  const sourceDirs = new Set([
    'ui',
    'overlays',
    'composition',
    'canvas-renderer',
    'typography',
    'audio',
    'authoring',
    'assets',
    'storage',
    'production',
    'export',
    'scene-compiler',
  ]);
  async function visit(prefix = '', base = directory) {
    const entries = await readdir(resolve(base, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (entry.isDirectory() && (prefix || sourceDirs.has(name))) {
        await visit(name + '/', base);
      } else if (entry.isFile() && /\.(tsx?|m?js|css|json)$/.test(name) && !/\.test\./.test(name)) {
        const st = await stat(resolve(base, name));
        parts.push(name + ':' + st.size + ':' + Math.floor(st.mtimeMs));
      }
    }
  }
  await visit();
  if (directory === editorRoot) {
    for (const home of ['studio', 'projects', 'assets']) {
      const base = resolve(import.meta.dirname, '../..', home, 'src');
      parts.push(home);
      await visit('', base);
    }
  }
  parts.sort();
  return storyHash(parts.join('|'));
}
// Same entry/composition, media preparation and Remotion engine as the existing export path.
// Speed 2 (2026-12-10): the webpack bundle holds code only (cache key = renderer source stamp), so a new scene or a
// changed pose/prop no longer rebuilds it (~15 s). Each request freezes its media straight into the bundle's public/
// folder and verifies them there, exactly as before. Up to MAX_CAPTURE_FRAMES frames per request (one freeze/verify/
// selectComposition per scene instead of one per 6 frames) and an optional scale (0.25–1) for QA-sized evidence.
export const MAX_CAPTURE_FRAMES = 64;
// Speed (2026-12-10): a capture used to re-bundle webpack in a fresh directory and launch a browser per frame
// (~15 s fixed + ~4.6 s/frame). The bundle is now cached by (renderer source stamp + frozen media hashes) and one
// headless browser is kept for the Studio process; frames render a few at a time. Integrity checks are unchanged:
// media are still frozen and verified per request, and any renderer/media change produces a new cache key.
const bundleCache = new Map();
let sharedBrowser = null,
  browserIdle = null;
async function captureBrowser(renderer) {
  clearTimeout(browserIdle);
  sharedBrowser ??= renderer.openBrowser('chrome').catch((error) => {
    sharedBrowser = null;
    throw error;
  });
  const browser = await sharedBrowser;
  browserIdle = setTimeout(() => {
    const b = sharedBrowser;
    sharedBrowser = null;
    b?.then((x) => x.close({ silent: true })).catch(() => {});
  }, 5 * 60_000);
  browserIdle.unref?.();
  return browser;
}
export async function closeCaptureBrowser() {
  clearTimeout(browserIdle);
  const b = sharedBrowser;
  sharedBrowser = null;
  if (b) await (await b).close({ silent: true }).catch(() => {});
}
function loadReusedTabHelpers(require) {
  try {
    const dist = resolve(import.meta.dirname, '../../motion_intro/node_modules/@remotion/renderer/dist');
    const { prepareServer } = require(resolve(dist, 'prepare-server'));
    const { setPropsAndEnv } = require(resolve(dist, 'set-props-and-env'));
    const { seekToFrame } = require(resolve(dist, 'seek-to-frame'));
    const { takeFrame } = require(resolve(dist, 'take-frame'));
    const { NoReactInternals } = require('remotion/no-react');
    const serialize = NoReactInternals?.serializeJSONWithSpecialTypes;
    if (
      [prepareServer, setPropsAndEnv, seekToFrame, takeFrame, serialize].every(
        (fn) => typeof fn === 'function',
      )
    ) {
      return { prepareServer, setPropsAndEnv, seekToFrame, takeFrame, serialize };
    }
  } catch {}
  return null;
}
async function runWorkerPool(count, worker) {
  const workers = await Promise.allSettled(Array.from({ length: count }, (_, idx) => worker(idx)));
  const rejected = workers.find((result) => result.status === 'rejected');
  if (rejected) throw rejected.reason;
}
async function renderReusedTabFrames({
  helpers,
  renderer,
  serveUrl,
  inputProps,
  frames,
  scale,
  imageFormat,
  jpegQuality,
  concurrency,
  puppeteerInstance,
}) {
  const { prepareServer, setPropsAndEnv, seekToFrame, takeFrame, serialize } = helpers;
  const { selectComposition } = renderer;
  const srv = await prepareServer({
    webpackConfigOrServeUrl: serveUrl,
    port: null,
    remotionRoot: resolve(import.meta.dirname, '../../motion_intro'),
    offthreadVideoThreads: 1,
    logLevel: 'error',
    indent: false,
    offthreadVideoCacheSizeInBytes: null,
    binariesDirectory: null,
    forceIPv4: true,
    sampleRate: 48000,
  });
  try {
    const composition = await selectComposition({
      serveUrl: srv.serveUrl,
      id: 'ProjectFilm',
      inputProps,
      puppeteerInstance,
    });
    const serialized = serialize({ staticBase: null, indent: undefined, data: inputProps }).serializedString;
    const resolved = serialize({
      staticBase: null,
      indent: undefined,
      data: composition.props ?? {},
    }).serializedString;
    const images = new Array(frames.length);
    let next = 0,
      failed = false;
    await runWorkerPool(Math.min(concurrency, frames.length), async (pIdx) => {
      const page = await puppeteerInstance.newPage({
        context: srv.sourceMap,
        logLevel: 'error',
        indent: false,
        pageIndex: pIdx,
        onBrowserLog: () => {},
        onLog: () => {},
      });
      try {
        await page.setViewport({
          width: composition.width,
          height: composition.height,
          deviceScaleFactor: scale,
        });
        await setPropsAndEnv({
          serializedInputPropsWithCustomSchema: serialized,
          envVariables: {},
          page,
          serveUrl: srv.serveUrl,
          initialFrame: frames[0],
          timeoutInMilliseconds: 30000,
          proxyPort: srv.offthreadPort,
          retriesRemaining: 2,
          audioEnabled: false,
          videoEnabled: true,
          indent: false,
          logLevel: 'error',
          darkMode: false,
          offthreadVideoCacheSizeInBytes: null,
          offthreadVideoThreads: null,
          mediaCacheSizeInBytes: null,
          onServeUrlVisited: () => {},
          isMainTab: pIdx === 0,
          initialMemoryAvailable: 4e9,
          sampleRate: 48000,
        });
        await page.evaluate(
          (id, props, dur, fps, h, w, codec, outName, vidFmt, pixFmt, prores, sr) => {
            window.remotion_setBundleMode({
              type: 'composition',
              compositionName: id,
              serializedResolvedPropsWithSchema: props,
              compositionDurationInFrames: dur,
              compositionFps: fps,
              compositionHeight: h,
              compositionWidth: w,
              compositionDefaultCodec: codec,
              compositionDefaultOutName: outName,
              compositionDefaultVideoImageFormat: vidFmt,
              compositionDefaultPixelFormat: pixFmt,
              compositionDefaultProResProfile: prores,
              compositionDefaultSampleRate: sr,
            });
          },
          composition.id,
          resolved,
          composition.durationInFrames,
          composition.fps,
          composition.height,
          composition.width,
          composition.defaultCodec ?? 'h264',
          composition.defaultOutName ?? null,
          composition.defaultVideoImageFormat ?? null,
          composition.defaultPixelFormat ?? null,
          composition.defaultProResProfile ?? null,
          composition.defaultSampleRate ?? 48000,
        );
        for (let i = next++; !failed && i < frames.length; i = next++) {
          await seekToFrame({
            frame: frames[i],
            page,
            composition: composition.id,
            timeoutInMilliseconds: 30000,
            indent: false,
            logLevel: 'error',
            attempt: 0,
          });
          const raw = await takeFrame({
            freePage: page,
            height: composition.height,
            width: composition.width,
            imageFormat,
            scale,
            output: null,
            jpegQuality,
            wantsBuffer: true,
            timeoutInMilliseconds: 30000,
          });
          images[i] = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        }
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        await page.close().catch(() => {});
      }
    });
    return images;
  } finally {
    await srv.closeServer(true).catch(() => {});
  }
}
export async function captureCompositionFrames({
  project,
  scene,
  frames,
  workDirectory,
  mediaDirectory,
  concurrency = 4,
  scale = 1,
  imageFormat = 'png',
  jpegQuality = 85,
  rendererMode,
}) {
  const mode = String(rendererMode ?? process.env.STUDIO_RENDERER ?? 'auto').toLowerCase();
  if (mode === 'canvas') {
    return await captureCanvasFrames({
      project,
      scene,
      frames,
      mediaDirectory,
      scale,
      imageFormat,
      jpegQuality,
    });
  }
  let canvasItems = null,
    remotionItems = null;
  if (mode === 'auto') {
    canvasItems = [];
    remotionItems = [];
    frames.forEach((frame, idx) => {
      if (inspectSceneCanvasSupport(scene, [frame]).supported) canvasItems.push({ idx, frame });
      else remotionItems.push({ idx, frame });
    });
    if (remotionItems.length === 0) {
      return await captureCanvasFrames({
        project,
        scene,
        frames,
        mediaDirectory,
        scale,
        imageFormat,
        jpegQuality,
      });
    }
    if (canvasItems.length === 0) {
      canvasItems = null;
      remotionItems = null;
    }
  }
  const targetFrames = remotionItems ? remotionItems.map((item) => item.frame) : frames;
  const canvasPromise = canvasItems
    ? captureCanvasFrames({
        project,
        scene,
        frames: canvasItems.map((item) => item.frame),
        mediaDirectory,
        scale,
        imageFormat,
        jpegQuality,
      })
    : null;
  const require = createRequire(resolve(import.meta.dirname, '../../motion_intro/package.json'));
  const { bundle } = require('@remotion/bundler'),
    renderer = require('@remotion/renderer'),
    { selectComposition, renderFrames } = renderer;
  const only = {
    ...project,
    scenes: [{ ...scene, from: 0, to: scene.duration }],
    sceneOrder: [scene.id],
    duration: scene.duration,
  };
  const aliases = Object.fromEntries(
    ['react', 'react-dom', 'remotion'].map((name) => [
      name,
      dirname(require.resolve(name + '/package.json')),
    ]),
  );
  const stamp = await rendererSourceStamp(),
    key = storyHash('code-only|' + stamp).slice(0, 24);
  const cacheDir = resolve(workDirectory, '..', 'bundle-cache', key),
    bundleDir = resolve(cacheDir, 'bundle'),
    okFile = resolve(cacheDir, 'ok'),
    emptyPublic = resolve(cacheDir, 'empty-public');
  if (!bundleCache.has(bundleDir))
    bundleCache.set(
      bundleDir,
      (async () => {
        if ((await readFile(okFile, 'utf8').catch(() => null)) === stamp) return bundleDir;
        await rm(cacheDir, { recursive: true, force: true });
        await mkdir(emptyPublic, { recursive: true });
        const serveUrl = await bundle({
          entryPoint: resolve(editorRoot, 'export-entry.tsx'),
          outDir: bundleDir,
          enableCaching: false,
          publicDir: emptyPublic,
          webpackOverride: (config) => ({
            ...config,
            resolve: { ...config.resolve, alias: { ...config.resolve?.alias, ...aliases } },
          }),
        });
        await writeFile(okFile, stamp);
        return serveUrl;
      })().catch((error) => {
        bundleCache.delete(bundleDir);
        throw error;
      }),
    );
  const serveUrl = await bundleCache.get(bundleDir);
  // Captures are serialized by the plugin, so the shared bundle's public/ belongs to this request until it ends.
  const frozen = resolve(bundleDir, 'public');
  await rm(frozen, { recursive: true, force: true });
  let remotionOut;
  try {
    const files = await freezeExportMedia(only, mediaDirectory, frozen, { includeAudio: false });
    await verifyExportMedia(frozen, files);
    const puppeteerInstance = await captureBrowser(renderer);
    const inputProps = { project: only };
    const helpers = loadReusedTabHelpers(require);
    if (helpers) {
      remotionOut = await renderReusedTabFrames({
        helpers,
        renderer,
        serveUrl,
        inputProps,
        frames: targetFrames,
        scale,
        imageFormat,
        jpegQuality,
        concurrency,
        puppeteerInstance,
      });
    } else {
      const composition = await selectComposition({
        serveUrl,
        id: 'ProjectFilm',
        inputProps,
        puppeteerInstance,
      });
      const buffers = new Map();
      await renderFrames({
        composition,
        serveUrl,
        inputProps,
        puppeteerInstance,
        frames: [...new Set(targetFrames)].sort((a, b) => a - b),
        concurrency: Math.min(3, concurrency, targetFrames.length),
        scale,
        imageFormat,
        ...(imageFormat === 'jpeg' ? { jpegQuality } : {}),
        muted: true,
        outputDir: null,
        onFrameBuffer: (buffer, frame) => {
          buffers.set(frame, buffer);
        },
        onStart: () => {},
        onFrameUpdate: () => {},
      });
      remotionOut = targetFrames.map((frame) => buffers.get(frame));
    }
  } finally {
    await rm(frozen, { recursive: true, force: true }).catch(() => {});
  }
  if (!canvasPromise) return remotionOut;
  const canvasOut = await canvasPromise;
  const merged = new Array(frames.length);
  canvasItems.forEach((item, j) => {
    merged[item.idx] = canvasOut[j];
  });
  remotionItems.forEach((item, j) => {
    merged[item.idx] = remotionOut[j];
  });
  return merged;
}
export async function capturePreviewEvidence(
  store,
  projectId,
  input,
  {
    mediaDirectory,
    workDirectory,
    render = captureCompositionFrames,
    includeImages = false,
    rendererMode,
  } = {},
) {
  const project = store.get(projectId),
    scene = project.scenes.find((s) => s.id === input.sceneId);
  if (!scene || scene.document.revision !== input.documentRevision)
    throw Object.assign(Error('Scene selection/revision changed'), { status: 409 });
  if (
    !Array.isArray(input.frames) ||
    !input.frames.length ||
    input.frames.length > MAX_CAPTURE_FRAMES ||
    new Set(input.frames).size !== input.frames.length ||
    input.frames.some((f) => !Number.isInteger(f) || f < 0 || f >= scene.duration)
  )
    throw Error(`Capture requires 1–${MAX_CAPTURE_FRAMES} distinct frames within the scene`);
  const scale = input.scale === undefined ? 1 : Number(input.scale);
  if (!(scale >= 0.25 && scale <= 1)) throw Error('Capture scale must be between 0.25 and 1');
  const format = input.format === undefined ? 'png' : input.format;
  if (format !== 'png' && format !== 'jpeg') throw Error('Capture format must be png or jpeg');
  const fingerprint = sceneEvidenceFingerprint(scene),
    codeVersion = await compositionVersion({ scenes: [scene] }),
    inputsDigest = productionInputsDigest({ scenes: [scene] }, mediaDirectory),
    requestId = randomUUID();
  const ext = format === 'jpeg' ? 'jpg' : 'png',
    records = new Array(input.frames.length),
    images = new Array(input.frames.length),
    written = [];
  // A slot points at the most recent immutable receipt for this output. Recheck the actual inputs and bytes on every hit.
  const slotPrefix = 'preview-frame:v1:' + storyHash([projectId, scene.id, scale, format]) + ':';
  const lookup = store.db.prepare(
    "SELECT receipt.value FROM meta slot JOIN meta receipt ON receipt.key='preview-capture:' || slot.value WHERE slot.key=?",
  );
  let nextSlot = 0;
  await runWorkerPool(Math.min(8, input.frames.length), async () => {
    for (let i = nextSlot++; i < input.frames.length; i = nextSlot++) {
      const frame = input.frames[i],
        row = lookup.get(slotPrefix + frame);
      if (!row) continue;
      const record = JSON.parse(row.value);
      if (
        record.projectId !== projectId ||
        record.sceneId !== scene.id ||
        record.frame !== frame ||
        record.format !== format ||
        record.scale !== scale ||
        record.fingerprint !== fingerprint ||
        record.codeVersion !== codeVersion ||
        record.inputsDigest !== inputsDigest
      )
        continue;
      if (
        !/^[a-f0-9-]{36}$/.test(record.captureId) ||
        record.path !== resolve(mediaDirectory, `preview-evidence/${record.captureId}.${ext}`)
      )
        continue;
      let bytes;
      try {
        bytes = await readFile(record.path);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      if (storyHash(bytes) !== record.sha256) continue;
      images[i] = bytes;
      records[i] = record;
    }
  });
  const missing = input.frames.map((_, i) => i).filter((i) => !records[i]);
  if (missing.length) {
    const rendered = await render({
      project,
      scene,
      frames: missing.map((i) => input.frames[i]),
      scale,
      imageFormat: format,
      mediaDirectory,
      workDirectory: resolve(workDirectory, requestId),
      ...(rendererMode !== undefined ? { rendererMode } : {}),
    });
    const validMagic = (b) =>
      Buffer.isBuffer(b) &&
      (format === 'jpeg'
        ? b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
        : b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a');
    if (rendered.length !== missing.length || !missing.every((_, j) => validMagic(rendered[j])))
      throw Error(`Composition capture did not return the requested ${format.toUpperCase()} frames`);
    missing.forEach((i, j) => {
      images[i] = rendered[j];
    });
  }
  try {
    let next = 0;
    await runWorkerPool(Math.min(8, missing.length), async () => {
      for (let j = next++; j < missing.length; j = next++) {
        const i = missing[j];
        const captureId = randomUUID(),
          relativePath = `preview-evidence/${captureId}.${ext}`,
          path = resolve(mediaDirectory, relativePath);
        await atomicWriteBytes(path, images[i]);
        written.push(path);
        records[i] = {
          captureId,
          projectId,
          sceneId: scene.id,
          frame: input.frames[i],
          fingerprint,
          codeVersion,
          inputsDigest,
          sha256: storyHash(images[i]),
          path,
          url: '/' + relativePath,
          origin: 'Studio/ProjectComposition',
          scale,
          format,
          at: new Date().toISOString(),
        };
      }
    });
    return store.transaction(() => {
      const latest = store.get(projectId).scenes.find((s) => s.id === scene.id);
      if (
        !latest ||
        sceneEvidenceFingerprint(latest) !== fingerprint ||
        productionInputsDigest({ scenes: [latest] }, mediaDirectory) !== inputsDigest
      )
        throw Object.assign(Error('Scene changed during capture'), { status: 409 });
      const insert = store.db.prepare('INSERT INTO meta VALUES(?,?)');
      const index = store.db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)');
      for (const i of missing) {
        const record = records[i];
        insert.run('preview-capture:' + record.captureId, JSON.stringify(record));
        index.run(slotPrefix + record.frame, record.captureId);
      }
      return {
        projectId,
        sceneId: scene.id,
        fingerprint,
        evidence: records,
        note: 'Captured composition frames; no semantic approval or playback observation is implied.',
        ...(includeImages ? { images } : {}),
      };
    });
  } catch (error) {
    await Promise.allSettled(written.map((path) => rm(path, { force: true })));
    throw error;
  }
}
export async function verifyPreviewEvidence(store, project, evidence, { mediaDirectory } = {}) {
  if (!/^[a-f0-9-]{36}$/.test(evidence.captureId ?? '')) throw Error('Evidence lacks a Studio capture ID');
  const row = store.db
    .prepare('SELECT value FROM meta WHERE key=?')
    .get('preview-capture:' + evidence.captureId);
  if (!row) throw Error('Unknown Studio capture');
  const record = JSON.parse(row.value),
    scene = project.scenes.find((s) => s.id === evidence.sceneId),
    ext = record.format === 'jpeg' ? 'jpg' : 'png',
    path = resolve(mediaDirectory, `preview-evidence/${evidence.captureId}.${ext}`);
  if (
    !scene ||
    record.projectId !== project.id ||
    record.sceneId !== evidence.sceneId ||
    record.frame !== evidence.frame ||
    record.sha256 !== evidence.sha256 ||
    record.fingerprint !== sceneEvidenceFingerprint(scene) ||
    record.path !== path ||
    evidence.path !== path
  )
    throw Error('Capture scope, frame or saved inputs mismatch');
  if (record.inputsDigest !== productionInputsDigest({ scenes: [scene] }, mediaDirectory))
    throw Error('Production media or code changed since capture');
  if (record.codeVersion !== (await compositionVersion({ scenes: [scene] })))
    throw Error('Composition implementation changed since capture');
  if (storyHash(await readFile(path)) !== record.sha256) throw Error('Studio capture bytes changed');
  return true;
}
