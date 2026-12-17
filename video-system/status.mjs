import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { readLiveWorkflow, auditCommand, pipelineEpisodes } from './status-core.mjs';

const root = resolve(import.meta.dirname, '..');
const preproduction = join(root, 'story_workflow_ui', 'preproduction');
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

// Runs on a fresh clone too, before a local Studio profile or database exists.
async function showPipeline() {
  console.log('Doyin · Pipeline truyện → cảnh → duyệt');
  const episodes = await pipelineEpisodes(preproduction);
  if (!episodes.length) {
    console.log('Chưa có tập trong preproduction/. Xem visual-editor/pipeline/README.md để nhập truyện.');
  } else {
    const { activeEpisodeScene } = await import('../story_workflow_ui/visual-editor/pipeline/scene-cursor.mjs');
    const { episodePaths } = await import('../story_workflow_ui/visual-editor/pipeline/common.mjs');
    console.log('Các tập cập nhật gần đây');
    for (const { series, episode, nextCommand } of episodes) {
      const paths = episodePaths({ series, episode, root: preproduction });
      const scene = activeEpisodeScene(paths);
      console.log('  ' + series + ' / ' + episode + ' · ' +
        (scene ? 'cảnh đầu tiên chưa duyệt: ' + scene : 'không có cảnh chờ duyệt'));
      console.log('    ' + nextCommand);
    }
  }
  console.log('Studio 3022 · npm run video:edit:dev');
  console.log('Bản đồ mã nguồn · ../PROJECT-MAP.md');
}

async function projectStatus(id) {
  const index = await readJson(join(root, 'video-system/projects.json'));
  if (!id || !Object.hasOwn(index.projects, id)) {
    console.error('Choose --project=' + Object.keys(index.projects).join('|'));
    process.exitCode = 1;
    return;
  }
  const selected = index.projects[id];
  const profilePath = join(root, selected.profile);
  const checkpointPath = join(root, selected.checkpoint);
  const profile = await readJson(profilePath);
  const work = await readJson(checkpointPath);
  const liveWorkflow = await readLiveWorkflow(profile.studio);
  const pipeline = await pipelineEpisodes(preproduction);
  const checkpoint = {
    status: work.status,
    currentStep: work.currentStep ?? work.latestStep,
    resumeCommand: work.resumeCommand,
    authority: 'historical hint; verify against liveWorkflow',
  };
  const currentStep = liveWorkflow.projectRevision !== undefined
    ? 'Studio project revision ' + liveWorkflow.projectRevision + '; ' + liveWorkflow.sceneCount + ' scenes; ' + liveWorkflow.nextAction + '.'
    : 'Read live Studio state before authoring; no current revision confirmed.';
  const resumeCommand = 'Read video-system/RESUME.md and run status; follow liveWorkflow.nextAction. Do not infer current state from checkpoint history.';
  console.log(JSON.stringify({
    projectId: id, pipeline, liveWorkflow, profilePath, checkpointPath, checkpoint,
    systemGoal: 'Reusable production system; current episode is a test case',
    priority: profile.priority, acceptedTechniques: profile.acceptedTechniques,
    status: liveWorkflow.status, currentStep, preview: profile.studio?.url, studio: profile.studio,
    production: profile.production ? { ...profile.production, auditCommand: auditCommand(profile) } : undefined,
    history: work.history, integrationGuide: join(root, 'video-system/STUDIO-INTEGRATION.md'),
    currentReview: null, resumeCommand, sharedLibrary: join(root, 'story_workflow_ui/visual-editor/SCRIPT-PLANS.md'),
    note: 'Read current checkpoint together with current project preferences. Old fine-polish/continuous-motion blockers must be reassessed under the latest user direction; no approval or score inferred.',
  }, null, 2));
}

const args = process.argv.slice(2);
if (args.includes('--pipeline')) await showPipeline();
else await projectStatus(args.find(arg => arg.startsWith('--project='))?.slice('--project='.length));
