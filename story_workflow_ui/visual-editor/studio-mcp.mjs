import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireStudioProtocol } from './studio-protocol.mjs';
import { retrieveSceneContext, queryKnowledge, openMemoryDb } from './memory/knowledge-rag.mjs';
import { episodePaths, loadSeriesBible } from './pipeline/common.mjs';
import { sceneBrief, sceneCutChoose, sceneCutOptions, sceneCutPatch, sceneGuardCheck, sceneReviewPacket } from './agent-runtime/scene-tools.mjs';
import { sceneApply, sceneLabel, sceneLayoutProbe, sceneNextStep, sceneResourceDecide, sceneResourceGateStatus, sceneResources, sceneReviewSubmit } from './agent-runtime/ide-workflow.mjs';
import { loadOntology, term as ontologyTerm, terms as ontologyTerms, relations as ontologyRelations, suggest as ontologySuggest, rules as ontologyRules } from './ontology/index.mjs';

const id = z.string().regex(/^[a-zA-Z0-9-]+$/).max(150), revision = z.number().int().nonnegative();
const object = z.record(z.string(), z.unknown());
export const WORKING_LAYER_V2_TOOLS = Object.freeze([
    'studio_state',
    'studio_catalog_search',
    'studio_asset_sheet',
    'psd_archive_search',
    'psd_archive_thumb',
    'psd_archive_extract',
    'scene_plan_preview',
    'scene_plan_apply',
    'studio_scene_read',
    'studio_preview_capture',
    'studio_capture_image',
    'studio_rag_query',
    'studio_ontology_query',
    'scene_brief',
    'scene_guard_check',
    'scene_cut_patch',
    'scene_cut_options',
    'scene_cut_choose',
    'scene_review_packet',
    'scene_next_step',
    'scene_resources',
    'scene_resource_gate',
    'scene_resource_decide',
    'scene_apply',
    'scene_layout_probe',
    'scene_review_submit',
    'scene_label',
    'studio_export_request',
]);
export function createStudioMcp({ baseUrl = 'http://127.0.0.1:3022', projectId, sessionCookie, fetchImpl = fetch, mode = 'full', preproductionRoot } = {}) {
    const base = new URL(baseUrl);
    if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw Error('Studio MCP requires a loopback HTTP origin');
    projectId = id.parse(projectId); const projectPath = '/api/projects/' + projectId, workflowPath = '/api/episode-workflows/' + projectId;
    const onlyV2 = mode === 'v2';
    const allow = name => !onlyV2 || WORKING_LAYER_V2_TOOLS.includes(name);
    const server = new McpServer({ name: 'doyin-studio', version: '2.0.0' }, { instructions: 'Operate only on the bound Studio project. Directing a preproduction scene (no model API needed; you are director and first reviewer): call scene_next_step and do exactly what it says (scene_resource_gate: show the candidate thumbnails to the human and wait for their approve/decline — never extract on your own). Loop: scene_brief -> write direction JSON (prefer recipes; only palette poses/faces; studio_ontology_query for names) -> scene_guard_check until no errors -> scene_apply -> scene_review_packet -> look at every cut image and scene_review_submit your defects -> fix your own director defects -> explore_options: for the weakest cuts call scene_cut_options with 2–3 really different options and scene_cut_choose the best frame (the current cut may win) -> apply, capture and review again -> show the board to the human and stop -> scene_label with their words -> next scene only after they pass it. Otherwise prefer the Working Layer v2 pipeline: studio_state -> studio_catalog_search/studio_asset_sheet -> scene_plan_preview (Tier-1 fast layout check, NOT for review) -> scene_plan_apply (auto-tts/draft + Detach Guard) -> studio_preview_capture/studio_capture_image (Tier-2 Remotion verification). Never write SQLite directly or overwrite detached/locked scenes.' });
    const api = async (path, body, method = body ? 'POST' : 'GET') => {
        const response = await fetchImpl(base.origin + path, { method, redirect: 'error', signal: AbortSignal.timeout(60000), headers: { Origin: base.origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sessionCookie ? { Cookie: sessionCookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        const data = await response.json(); if (!response.ok) throw Object.assign(Error(data.error ?? 'Studio request failed'), { httpStatus: response.status, code: data.code }); return data;
    };
    const tool = (name, description, inputSchema, run, readOnlyHint = false) => {
        if (!allow(name)) return;
        server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint, openWorldHint: false } }, async args => {
            try { await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl }); const value = await run(args); const data = { value }; return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
            catch (error) { const data = { error: error.message, httpStatus: error.httpStatus, code: error.code, note: 'No automatic retry. For a timed-out mutation, read saved state/receipt before sending another request.' }; return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
        });
    };
    const rawTool = (name, config, handler) => { if (!allow(name)) return; server.registerTool(name, config, handler); };
    tool('studio_state', 'Read compact authoritative revisions, scene/task IDs, planState (plan-managed/detached), locks and production gate. Use studio_scene_read for source/document. No checkpoint fallback.', {}, async () => {
        const project = await api(projectPath), production = await api('/api/production-workflows/' + projectId), episode = await api(workflowPath);
        return { project: { id: project.id, name: project.name, revision: project.revision, sceneOrder: project.sceneOrder, lockedPrefix: project.lockedPrefix, scenes: project.scenes.map(scene => ({ id: scene.id, title: scene.title, duration: scene.duration, documentRevision: scene.document.revision, planState: scene.planState?.status ?? null, taskIds: (scene.scriptPlan?.tasks ?? []).map(task => task.id), chainIds: Object.keys(scene.document.storyChains?.chains ?? {}) })) }, production, episode: { revision: episode.workflow.revision, rowIds: episode.workflow.rows.map(row => row.id), reviewedRowIds: Object.keys(episode.reviews ?? {}) }, nextAction: !project.scenes.length ? (onlyV2 ? 'apply-first-scene-plan-or-build-episode-draft' : 'import-first-scene-or-build-episode-draft') : production.canExpand ? 'request-transition-or-select-scene' : 'read-scene-and-resolve-production-errors' };
    }, true);
    rawTool('scene_plan_preview', { description: 'Compile a declarative scene-plan JSON and render Tier-1 Fast Layout Check PNGs without writing to SQLite. Set passOptions to inspect compiler passes without rendering. onlyCut uses <beat.id>.<1-based cut>, e.g. b2.1. Tier-1 images are not valid for review or approval.', inputSchema: {
        plan: object, frames: z.array(z.number().int().nonnegative()).max(6).optional(), stage: object.optional(),
        passOptions: z.object({ dumpAfter: z.string().min(1).optional(), onlyCut: z.string().min(1).optional(), timePasses: z.boolean().optional() }).strict().optional(),
    }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ plan, frames, stage, passOptions }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const result = await api('/api/scene-plans/preview', { plan, ...(frames ? { frames } : {}), ...(stage ? { stage } : {}), ...(passOptions ? { passOptions } : {}) });
            const { frames: rendered, ...meta } = result;
            return { content: [...(rendered ?? []).map(f => ({ type: 'image', mimeType: 'image/png', data: f.pngBase64 })), { type: 'text', text: JSON.stringify(meta) }] };
        } catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error.message, httpStatus: error.httpStatus, code: error.code }) }] }; }
    });
    tool('scene_plan_apply', 'Resolve timing (auto-tts or draft), compile a declarative scene-plan JSON, prepare catalog media and upsert into Studio SQLite with revision check and Detach Guard (rejects 409 SCENE_DETACHED if manually edited in UI unless forceResync:true).', { revision, documentRevision: revision.optional(), plan: object, stage: object.optional(), forceResync: z.boolean().optional() }, args => api('/api/scene-plans/apply', { projectId, ...args }));
    tool('psd_archive_search', 'Search all 7,697+ raw local PSD files in the user PSD archive (Vietnamese, English or Chinese) without unpacking them. Inspect candidates with psd_archive_thumb before extracting.', { query: z.string().max(300), type: z.enum(['characters', 'backgrounds', 'props', 'effects']).optional(), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(50).default(20) }, ({ query, type, offset, limit }) => api('/api/psd-archive/search?q=' + encodeURIComponent(query) + (type ? '&type=' + type : '') + '&limit=' + limit + '&offset=' + offset), true);
    rawTool('psd_archive_thumb', { description: 'View a 640px PNG composite preview of a raw PSD from the archive before extracting it, so you never cast the wrong character or asset.', inputSchema: { id: z.string().regex(/^psd_[a-f0-9]{20}$/) }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ id: psdId }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const response = await fetchImpl(base.origin + '/api/psd-archive/thumb?id=' + psdId, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: sessionCookie ? { Cookie: sessionCookie } : {} });
            if (!response.ok) throw Error((await response.json().catch(() => ({}))).error ?? 'PSD thumb HTTP ' + response.status);
            const bytes = Buffer.from(await response.arrayBuffer());
            return { content: [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] };
        } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
    tool('psd_archive_extract', 'Lazily extract one chosen raw PSD from the archive into Studio imports/ catalog so it becomes immediately usable in scene-plan and Studio 3022.', { id: z.string().regex(/^psd_[a-f0-9]{20}$/), type: z.enum(['characters', 'backgrounds', 'props', 'effects']).optional(), label: z.string().max(120).optional() }, args => api('/api/psd-archive/extract', args));
    tool('studio_scene_read', 'Read one saved scene and its document revision from the bound project.', { sceneId: id }, async ({ sceneId }) => { const p = await api(projectPath), scene = p.scenes.find(s => s.id === sceneId); if (!scene) throw Error('Scene is not in the bound project'); return { projectId, projectRevision: p.revision, scene }; }, true);
    tool('studio_operations', 'List the existing authoring operations and their contracts.', {}, () => api('/api/authoring/operations'), true);
    tool('studio_catalog_search', 'Search poses/faces/backgrounds by meaning in Vietnamese (with or without diacritics), English or Chinese, e.g. "nghe điện thoại", "bo chay", "passerby sitting". Each hit gives id (catalog asset for studio_asset_details/studio_asset_sheet) and imageId (the matching pose/face/prop image for studio_asset_image/studio_asset_prepare); view before selecting. Falls back to name/tag matching when the asset index is not built.', { query: z.string().max(300), type: z.enum(['characters', 'props', 'backgrounds', 'effects']).optional(), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(50).default(20) }, async ({ query, type, offset, limit }) => {
        if (query.trim()) { try { const hit = await api('/api/library/search?q=' + encodeURIComponent(query) + (type ? '&type=' + type : '') + '&limit=' + limit + '&offset=' + offset); return { source: 'asset-index', total: hit.total, items: hit.items.map(({ id, assetId, ...item }) => ({ id: assetId, imageId: id, ...item })), nextOffset: offset + limit < hit.total ? offset + limit : null }; } catch (error) { if (error.code !== 'INDEX_MISSING') throw error; } }
        const catalog = await api('/api/library/catalog'), needle = query.toLocaleLowerCase(); const found = catalog.filter(a => [a.name, ...(a.tags ?? [])].join(' ').toLocaleLowerCase().includes(needle));
        return { total: found.length, items: found.slice(offset, offset + limit).map(a => ({ id: a.id, name: a.name, type: a.type, collection: a.collection, review: a.review, limitations: a.limitations, groups: Object.fromEntries(Object.entries(a.groups ?? {}).map(([k, v]) => [k, v.length])) })), nextOffset: offset + limit < found.length ? offset + limit : null };
    }, true);
    tool('studio_asset_details', 'Read catalog pose/face IDs, provenance and limits for one existing asset.', { catalogId: z.string().max(250) }, async ({ catalogId }) => { const a = (await api('/api/library/catalog')).find(a => a.id === catalogId); if (!a) throw Error('Catalog asset not found'); return a; }, true);
    tool('studio_asset_prepare', 'Prepare an existing catalog image through Studio hash validation.', { imageId: z.string().regex(/^[a-f0-9]{64}$/) }, ({ imageId }) => api('/api/library/prepare?id=' + imageId, {}));
    tool('studio_supplement_register', 'Register an uploaded PNG as a candidate in the existing supplemental catalog. Record reuse-search evidence, purpose, known tool/prompt and limits. Provenance paths must be upload:<sha256> with matching attachment bytes; server file paths are forbidden.', { record: object, pngBase64: z.string().max(12 * 1024 * 1024), attachments: z.array(z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/), base64: z.string().max(700000) })).max(16).default([]) }, args => api('/api/supplements/' + projectId, args));
    rawTool('studio_asset_image', { description: 'View an existing catalog PNG to assess pose/face suitability; image pixels do not certify scene execution.', inputSchema: { imageId: z.string().regex(/^[a-f0-9]{64}$/) }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ imageId }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const response = await fetchImpl(base.origin + '/api/library/image?id=' + imageId, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: sessionCookie ? { Cookie: sessionCookie } : {} });
            if (!response.ok) throw Error('Catalog image HTTP ' + response.status);
            if (!response.headers.get('content-type')?.startsWith('image/png') || Number(response.headers.get('content-length')) > 10 * 1024 * 1024) throw Error('Unsupported or oversized catalog image');
            const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid catalog PNG');
            return { content: [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] };
        } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
    rawTool('studio_asset_sheet', { description: 'View one catalog asset group as a numbered contact sheet (up to 36 thumbnails) to choose a pose, face, prop or layer by eye in one call. Get catalogId and group names from studio_catalog_search/studio_asset_details. Characters have two face styles (B=bean-eye 表情豆豆眼, D=detailed 表情): choose one style per character and keep it for the whole episode (style filter available; cell numbers stay global and match studio_character_preview). frameSet base-28/extended-52 says which pose set the character has. The text part maps each cell number to its image id and original (often Chinese) name; prepare the chosen id with studio_asset_prepare. Thumbnails are trimmed and scaled, so check final size/fit in a scene capture.', inputSchema: { catalogId: z.string().max(250), kind: z.enum(['poses', 'faces', 'props', 'layers']).optional(), style: z.enum(['bean', 'detailed', 'generic']).optional(), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(36).default(30) }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ catalogId, kind, style, offset, limit }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const query = new URLSearchParams({ asset: catalogId, offset: String(offset), limit: String(limit), ...(kind ? { kind } : {}), ...(style ? { style } : {}) });
            const response = await fetchImpl(base.origin + '/api/library/sheet?' + query, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: sessionCookie ? { Cookie: sessionCookie } : {} });
            if (!response.ok) throw Error((await response.json().catch(() => ({}))).error ?? 'Sheet HTTP ' + response.status);
            const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid sheet PNG');
            const meta = JSON.parse(decodeURIComponent(response.headers.get('x-sheet-cells') ?? '%7B%7D'));
            const next = offset + limit < meta.total ? offset + limit : null;
            return { content: [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }, { type: 'text', text: JSON.stringify({ ...meta, nextOffset: next }) }] };
        } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
    rawTool('studio_character_preview', { description: 'Preview a character pose with faces layered on it exactly as Studio composes them (faces sit at their PSD positions over the faceless pose). Pass pose/face cell numbers from studio_asset_sheet (1-based within that group) or image ids. Up to 36 pose×face combinations, e.g. poses:[19], faces:[4,12,25] to compare expressions on one pose. Text part maps each cell to poseId/faceId for studio_asset_prepare or catalog selections. Checks fit of head/face only; scene scale, flip and contact still need a scene capture.', inputSchema: { catalogId: z.string().max(250), poses: z.array(z.union([z.number().int().positive(), z.string().max(64)])).min(1).max(36), faces: z.array(z.union([z.number().int().positive(), z.string().max(64)])).max(36).default([]) }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ catalogId, poses, faces }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const query = new URLSearchParams({ asset: catalogId, poses: poses.join(','), faces: faces.join(',') });
            const response = await fetchImpl(base.origin + '/api/library/combo?' + query, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: sessionCookie ? { Cookie: sessionCookie } : {} });
            if (!response.ok) throw Error((await response.json().catch(() => ({}))).error ?? 'Combo HTTP ' + response.status);
            const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid preview PNG');
            return { content: [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }, { type: 'text', text: decodeURIComponent(response.headers.get('x-sheet-cells') ?? '%7B%7D') }] };
        } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
    tool('studio_plan_import', 'Compile/import a source-backed plan through the existing API. Requires current project revision; backend gates expansion.', { revision, plan: object }, args => api('/api/script-plans/import', { projectId, ...args }));
    tool('studio_author_batch', 'Apply versioned existing authoring operations. Stable batch ID supports retry receipts; dry-run defaults to true.', { sceneId: id, batchId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), revision, assets: object.default({}), commands: z.array(object).min(1).max(200), dryRun: z.boolean().default(true) }, ({ sceneId, batchId, ...args }) => api('/api/authoring/projects/' + projectId + '/scenes/' + sceneId + '/batch', { id: batchId, ...args }));
    tool('studio_document_save', 'Save a draft document/review through versioned edits API. Does not itself approve production. Preserve existing unrelated fields.', { sceneId: id, document: object }, ({ sceneId, document }) => api('/api/edits?project=' + projectId + '&scene=' + sceneId, document, 'PUT'));
    tool('studio_episode_read', 'Read the existing episode builder draft and saved reviews.', {}, () => api(workflowPath), true);
    tool('studio_episode_save', 'Save a versioned episode draft through the existing builder API.', { workflow: object }, ({ workflow }) => api(workflowPath, workflow, 'PUT'));
    tool('studio_episode_build', 'Build one saved episode row using existing catalog, media and composition. Backend enforces expansion.', { rowId: z.string().uuid(), revision, projectRevision: revision }, ({ rowId, ...args }) => api(workflowPath + '/rows/' + rowId + '/build', args));
    tool('studio_transition', 'Request expand or complete. Backend independently checks current coverage, evidence and saved inputs. This grants no native render authorization.', { revision, action: z.enum(['expand', 'complete']) }, args => api('/api/production-workflows/' + projectId, args));
    tool('studio_preview_capture', 'Capture 1–6 frames from the saved scene through the existing ProjectComposition. Server issues capture IDs. Does not watch playback or approve semantics.', { sceneId: id, documentRevision: revision, frames: z.array(z.number().int().nonnegative()).min(1).max(6) }, args => api('/api/preview-evidence/' + projectId, args));
    rawTool('studio_capture_image', { description: 'View a server-issued capture of this bound project. Backend rejects changed bytes, stale scene/media/code and foreign project captures. Describe visible defects by task/timecode after inspecting it.', inputSchema: { captureId: z.string().uuid() }, annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ captureId }) => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const response = await fetchImpl(base.origin + '/api/preview-evidence/' + projectId + '/' + captureId, { redirect: 'error', signal: AbortSignal.timeout(60000), headers: sessionCookie ? { Cookie: sessionCookie } : {} });
            if (!response.ok) throw Error((await response.json()).error ?? 'Capture unavailable');
            if (!response.headers.get('content-type')?.startsWith('image/png') || Number(response.headers.get('content-length')) > 10 * 1024 * 1024) throw Error('Unsupported or oversized capture');
            const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid capture PNG');
            return { content: [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] };
        } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
    tool('studio_playback_records', 'Read server records of player-reported frame ranges. Add playbackId to review ranges. These records do not prove reviewer comprehension.', {}, () => api('/api/preview-playback/' + projectId), true);
    tool('studio_preview_play', 'Request 2–300 frames of saved-scene playback in the existing Studio UI. Open the bound project first; Studio waits for a clean idle editor. No browser/engine access. Result is queued, never reviewed or approved.', { sceneId: id, documentRevision: revision, from: z.number().int().nonnegative(), to: z.number().int().positive() }, args => api('/api/preview-playback/' + projectId + '/requests', args));
    tool('studio_preview_status', 'Read one bounded playback request. played-unreviewed means server playback range only; inspect current capture images and state actual viewing/hearing limits. This tool cannot claim, fabricate telemetry or approve a scene.', { requestId: z.string().uuid() }, ({ requestId }) => api('/api/preview-playback/' + projectId + '/requests/' + requestId), true);
    tool('studio_export_jobs', 'Read export jobs for the bound project.', {}, () => api('/api/exports?project=' + projectId), true);
    tool('studio_export_request', 'Submit/replay a stable export request. A new job requires current production review AND separate trusted-host owner authorization for this exact request ID and scale. This tool cannot grant that authorization.', { requestId: z.string().uuid(), scale: z.union([z.literal(1), z.literal(.5)]) }, args => api('/api/exports', { projectId, ...args }));
    tool('studio_preview_location', 'Get the existing Studio URL and saved revision to inspect. This tool does not watch playback or issue evidence.', {}, async () => ({ url: base.origin, projectId, projectRevision: (await api(projectPath)).revision, action: 'Open this project in Studio, play the relevant ranges and record actual observations; opening the page is not review.' }), true);
    rawTool('studio_ontology_query', {
        description: 'Read-only Studio ontology: list valid names of a class (camera, motion, sfx, mood, pose, location, rule…), look up one term with its relations (e.g. "pose:右手向前", "rule:C7", "sfx:whoosh"), or get did-you-mean suggestions. Use it before writing direction JSON instead of guessing names.',
        inputSchema: {
            id: z.string().max(200).optional(),
            cls: z.string().regex(/^[a-zA-Z]+$/).max(40).optional(),
            measurability: z.enum(['plan', 'frames', 'process']).optional(),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, async ({ id: termId, cls, measurability }) => {
        const o = loadOntology();
        let value;
        if (termId) {
            const t = ontologyTerm(termId, o);
            value = t ? { term: t, ...ontologyRelations(t.id, o) } : { term: null, suggestions: ontologySuggest(termId.split(':')[0], termId.split(':').slice(1).join(':'), { o }) };
        } else if (cls === 'rule') value = { rules: ontologyRules(measurability ? { measurability } : {}, o) };
        else if (cls) value = { cls, names: ontologyTerms(cls, o) };
        else value = { classes: o.classes };
        const data = { value };
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    });
    rawTool('studio_rag_query', {
        description: 'Query local 3-tier Knowledge RAG (continuity/creative/capability) from preproduction/<series>/memory.sqlite. Enforces beforeEpisode anti-spoiler guard, balanced creative craft/anti-pattern quotas, and series-bible audioPolicy.',
        inputSchema: {
            series: z.string().regex(/^[a-zA-Z0-9-]+$/).max(80),
            query: z.string().max(1200),
            tier: z.enum(['all', 'continuity', 'creative', 'capability']).default('all'),
            episode: z.string().regex(/^[a-zA-Z0-9-]+$/).max(40).optional(),
            cast: z.array(z.string().max(60)).max(12).optional(),
            limit: z.number().int().min(1).max(12).default(5),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, async ({ series, query, tier, episode, cast, limit }) => {
        try {
            const paths = episodePaths({ series, episode: episode ?? 'ep99' });
            if (!existsSync(paths.seriesMemory)) {
                const err = { error: `RAG index not found for "${series}"; run npm run agent:rag -- --series=${series} --index` };
                return { isError: true, content: [{ type: 'text', text: JSON.stringify(err) }], structuredContent: err };
            }
            if (tier === 'all') {
                const bible = loadSeriesBible(paths);
                const result = retrieveSceneContext(paths.seriesMemory, {
                    series,
                    episode,
                    sceneText: query,
                    cast: cast ?? [],
                    excludePresets: bible?.forbiddenSfx ?? [],
                    audioPolicy: bible?.audioPolicy ?? null,
                });
                const payload = { value: { series, episode: episode ?? null, ...result } };
                return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload };
            }
            const db = openMemoryDb(paths.seriesMemory, { readonly: true });
            try {
                const hits = queryKnowledge(db, {
                    tier,
                    query,
                    series,
                    excludeEpisode: episode,
                    beforeEpisode: tier === 'continuity' ? episode : undefined,
                    cast: cast ?? [],
                    limit,
                });
                const payload = { value: { series, episode: episode ?? null, tier, hits } };
                return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload };
            } finally {
                db.close();
            }
        } catch (e) {
            const err = { error: e.message };
            return { isError: true, content: [{ type: 'text', text: JSON.stringify(err) }], structuredContent: err };
        }
    });
    const series = z.string().regex(/^[a-zA-Z0-9-]+$/).max(80), episode = z.string().regex(/^[a-zA-Z0-9-]+$/).max(40), sceneKey = z.string().regex(/^[a-zA-Z0-9_-]+$/).max(40);
    const localResult = async run => {
        try { const data = { value: await run() }; return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
        catch (error) { const data = { error: error.message, code: error.code }; return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
    };
    const root = preproductionRoot ? resolve(preproductionRoot) : undefined;
    rawTool('scene_brief', {
        description: 'Director brief for one story scene of preproduction/<series>/<episode>: beats, cast, timing, storyboard, World State, RAG, open review defects, the director guide, and the REAL pose/face palettes of the cast (never invent pose/face names). Writes only scenes/<sceneId>.brief.md. Start every scene here.',
        inputSchema: { series, episode, sceneId: sceneKey, ignoreReview: z.boolean().optional(), includeSchema: z.boolean().optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneBrief({ ...args, root })));
    rawTool('scene_guard_check', {
        description: 'Check a scene direction JSON before applying it: Auto-Guard rules, storyboard (B8) and World State continuity, with structured errors {code,path,message,fix}. If direction is given it is saved to scenes/<sceneId>.json first. Free mechanical fixes (pin a jumping actor with at:"keep") are applied only when they reduce errors. When passed, returns the composed plan for scene_plan_apply. Does not touch Studio.',
        inputSchema: { series, episode, sceneId: sceneKey, direction: object.optional(), applyAutoFix: z.boolean().optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneGuardCheck({ ...args, root })));
    rawTool('scene_cut_patch', {
        description: 'Fix ONE cut of the saved scene direction with a JSON merge patch (null deletes a key), e.g. cut "b2.1" patch {"move":{"minh":{"to":{"near":"phong","gap":"touch"}}}}. Guards the scene and keeps the patch only if it adds no new guard error; otherwise restores the file. Other cuts never change. dryRun:true only reports. Use after scene_guard_check or scene_review_packet to repair a single cut without rewriting the scene.',
        inputSchema: { series, episode, sceneId: sceneKey, cut: z.string().regex(/^[A-Za-z0-9_-]+\.[1-9][0-9]*$/).max(60), patch: object, dryRun: z.boolean().optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneCutPatch({ ...args, root })));
    const cutRef = z.string().regex(/^[A-Za-z0-9_-]+\.[1-9][0-9]*$/).max(60);
    rawTool('scene_cut_options', {
        description: 'Director Agent V3: after your own review finds no defect, re-shoot ONE weak cut. Give why it is weak and 2–3 options {axis: depth|framing|action|staging, idea, patch} where patch is a JSON merge patch of that cut (as scene_cut_patch). Options that add a guard error are dropped. The current cut and every option are applied and captured through Studio, then returned side by side under shuffled letters (one letter is the current cut). The saved direction and Studio are left as they were. Then look at the frames and call scene_cut_choose. No video render.',
        inputSchema: { series, episode, sceneId: sceneKey, cut: cutRef, why: z.string().min(1).max(600), options: z.array(z.object({ axis: z.enum(['depth', 'framing', 'action', 'staging']), idea: z.string().min(1).max(300), patch: object }).strict()).min(1).max(3) },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, async args => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const { image, ...value } = await sceneCutOptions({ ...args, root, boundProjectId: projectId, studioBase: base.origin, sessionCookie, fetchImpl });
            const content = image ? [{ type: 'image', mimeType: 'image/jpeg', data: image }] : [];
            content.push({ type: 'text', text: JSON.stringify({ value }) });
            return { content, structuredContent: { value } };
        } catch (error) { const data = { error: error.message, httpStatus: error.httpStatus ?? error.details?.status, code: error.code }; return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
    });
    rawTool('scene_cut_choose', {
        description: 'Keep one letter of the last scene_cut_options board. observations must describe what you SEE in every letter (story read, action, depth, who covers whom, faces); reason says why the kept one tells the story best. Keeping the current cut is a valid choice. A new option is written with the same guard as scene_cut_patch.',
        inputSchema: { series, episode, sceneId: sceneKey, label: z.string().regex(/^[A-Z]$/), observations: z.record(z.string(), z.string()), reason: z.string().min(1).max(600) },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneCutChoose({ ...args, root })));
    rawTool('scene_review_packet', {
        description: 'After scene_plan_apply: capture the middle frame of every cut of the saved scene through Studio, run cheap pixel checks (black/blank frames, near-duplicate cuts, extreme exposure) and return per-cut images with the review checklist, the frame rubric from the ontology and the quote/intent of each cut. Approves nothing: the director must not pass its own scene (A4); the human reviews scene by scene. No render/export.',
        inputSchema: { series, episode, sceneId: sceneKey, maxImages: z.number().int().min(1).max(16).optional() },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, async args => {
        try {
            await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl });
            const { images, ...value } = await sceneReviewPacket({ ...args, root, boundProjectId: projectId, studioBase: base.origin, sessionCookie, fetchImpl });
            const content = [];
            for (const img of images) { content.push({ type: 'text', text: `cut ${img.cutId ?? '?'} (${img.label})` }, { type: 'image', mimeType: img.mimeType, data: img.base64 }); }
            content.push({ type: 'text', text: JSON.stringify({ value }) });
            return { content, structuredContent: { value: { ...value, images: images.map(i => ({ cutId: i.cutId ?? null, label: i.label })) } } };
        } catch (error) { const data = { error: error.message, httpStatus: error.httpStatus ?? error.details?.status, code: error.code }; return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }; }
    });
    // IDE-agent loop without model APIs: cursor → apply → own review → human label
    const defectIn = z.object({ cutId: z.string().max(40), ruleId: z.string().max(12), severity: z.enum(['blocker', 'major', 'minor']).optional(), observed: z.string().max(600).optional(), fixHint: z.string().max(600).optional(), note: z.string().max(600).optional(), owner: z.enum(['director', 'asset', 'story', 'reviewer']).optional() });
    rawTool('scene_resources', {
        description: 'Before any shot list: for every action in the scene source text, find what can perform it — poses/faces the locked cast really has (full inventory, not only the palette), PSDs in the archive matched by filename AND by pose/face layers inside (extracted or not) and built-in effects. Writes scenes/<S>.resources.md. Returns toExtract (needs the human\'s OK before psd_archive_extract) and gaps (only effects or nothing).',
        inputSchema: { series, episode, sceneId: sceneKey },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneResources({ ...args, root })));
    rawTool('scene_resource_gate', {
        description: 'Gate 2.5 (after the casting lock, before scene_prepare): things the story names that the casting lock cannot show, not even by a same-kind stand-in, while the Studio library or PSD archive has a candidate (a shuriken sheet, a water stream). Writes scenes/<S>.resource-gate.md. Returns blocking items with candidate PSD ids, and review items the lock shows only by a stand-in (not blocking; thumbnails of the stand-in and of the archive candidates): show each to the human with psd_archive_thumb (a "template" candidate is a character PSD — always look first), then ask them to approve one or decline. Extracts nothing.',
        inputSchema: { series, episode, sceneId: sceneKey },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneResourceGateStatus({ ...args, root, studioBase: base.origin })));
    rawTool('scene_resource_decide', {
        description: 'Record the HUMAN\'s answer for one scene_resource_gate item — only with their explicit word in chat, never your own choice. approve: extracts the chosen candidate PSD through Studio as a prop and locks it into this scene\'s casting lock under an alias of the need\'s kind (default suggested alias; rejected if the alias would not be recognised). decline: no extraction; note says how the action is shown instead (motion/pose, built-in effect) and the brief tells the director not to borrow a wrong-meaning prop. near: keep the same-kind stand-in already in the casting lock (alias = which one) as a deliberate substitute.',
        inputSchema: { series, episode, sceneId: sceneKey, need: z.string().max(40), decision: z.enum(['approve', 'decline', 'near']), candidate: z.string().regex(/^psd_[a-f0-9]{20}$/).optional(), alias: z.string().regex(/^[A-Za-z][A-Za-z0-9]{1,39}$/).optional(), beats: z.array(z.string().max(40)).max(40).optional(), note: z.string().max(300).optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, async args => {
        if (args.decision === 'approve') { try { await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl }); } catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error.message }) }] }; } }
        return localResult(() => sceneResourceDecide({ ...args, root, studioBase: base.origin, sessionCookie, fetchImpl }));
    });
    rawTool('scene_next_step', {
        description: 'Start here for any scene and after every step. Enforces the single-scene sequential lock: returns blocked_previous_scene if an earlier scene has not yet received human approval (scene_label pass). Otherwise reads the scene files only and says the one next action: scene_casting, scene_casting_approval, scene_resources, scene_resource_gate, scene_prepare, scene_brief, scene_guard_check, scene_understanding, scene_apply, scene_review_packet, scene_review_submit, revise_direction, explore_options, human_label or done. Survives chat restarts; never reconstruct the cursor from chat history.',
        inputSchema: { series, episode, sceneId: sceneKey, allowUnapprovedPrevious: z.boolean().optional() },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, args => localResult(() => sceneNextStep({ ...args, root, studioBase: base.origin, sessionCookie, fetchImpl })));
    rawTool('scene_apply', {
        description: 'Apply scenes/<sceneId>.json to the bound Studio project through the HTTP API (sequential scene lock + guard errors block; never writes SQLite, never renders). Refuses to apply if a preceding scene has not yet been approved by the human (scene_label pass) unless allowUnapprovedPrevious is explicitly true. Keeps the compiled document for detach diff mining.',
        inputSchema: { series, episode, sceneId: sceneKey, allowUnapprovedPrevious: z.boolean().optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, async args => { try { await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl }); } catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error.message }) }] }; } return localResult(() => sceneApply({ ...args, root, boundProjectId: projectId, studioBase: base.origin, sessionCookie, fetchImpl })); });
    rawTool('scene_layout_probe', {
        description: 'Measure the real on-screen layout of a scene WITHOUT rendering: which face is covered by another character (checked on sprite pixels), which face is cut off by the frame, whether the whole group slides between two cuts of the same size. source "draft" asks Studio to compile scenes/<sceneId>.json (nothing saved); "applied" reads the snapshot kept by the last scene_apply. Run it before scene_apply instead of guessing layer order.',
        inputSchema: { series, episode, sceneId: sceneKey, source: z.enum(['draft', 'applied']).optional() },
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, async args => { if ((args.source ?? 'draft') === 'draft') { try { await requireStudioProtocol(base.origin, { sessionCookie, fetchImpl }); } catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error.message }) }] }; } } return localResult(() => sceneLayoutProbe({ ...args, root, studioBase: base.origin, sessionCookie, fetchImpl })); });
    rawTool('scene_review_submit', {
        description: 'Submit YOUR review of the per-cut images from scene_review_packet: observations [{cutId, seen}] for EVERY cut, storyCoverage [{actionId, cutId|null, how}] for EVERY action in the packet storyActions (what you actually see in that image: who, where, faces, props, bubbles, effects) and defects [{cutId, ruleId, severity, observed, fixHint}]. Rejected unless every cut of the applied revision has an image and an observation. Validated and routed to director/story/asset/human. This is a first-pass check, not approval: only the human approves a scene (scene_label).',
        inputSchema: { series, episode, sceneId: sceneKey, reviewer: z.string().max(60), observations: z.array(z.object({ cutId: z.string().max(40), seen: z.string().max(600) })).max(60), storyCoverage: z.array(z.object({ actionId: z.string().max(40), cutId: z.string().max(40).nullable(), how: z.string().max(600) })).max(120).optional(), defects: z.array(defectIn).max(40), checklist: z.array(z.boolean()).max(8).optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, ({ reviewer, observations, storyCoverage, defects, checklist, ...args }) => localResult(async () => sceneReviewSubmit({ ...args, root, review: { reviewer, observations, ...(storyCoverage ? { storyCoverage } : {}), defects, ...(checklist ? { checklist } : {}) } })));
    rawTool('scene_label', {
        description: 'Record the HUMAN reviewer verdict exactly as they said it in chat (never your own opinion): verdict pass|revise, defects by cutId with the closest rule code, minutes they spent. Freezes it into the regression benchmark and reports which defects guard and reviewer both missed.',
        inputSchema: { series, episode, sceneId: sceneKey, verdict: z.enum(['pass', 'revise']), defects: z.array(defectIn).max(40).optional(), reviewMinutes: z.number().min(0).max(600).optional() },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, args => localResult(() => sceneLabel({ ...args, root })));
    return server;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try { const server = createStudioMcp({ baseUrl: process.env.STUDIO_URL, projectId: process.env.STUDIO_PROJECT_ID, sessionCookie: process.env.STUDIO_SESSION_COOKIE, mode: process.env.STUDIO_MCP_MODE ?? 'full', preproductionRoot: process.env.STUDIO_PREPRODUCTION_ROOT }); await server.connect(new StdioServerTransport()); }
    catch (error) { console.error('Studio MCP: ' + error.message); process.exitCode = 1; }
}
