import {editorRoot} from '../../story_workflow_ui/paths.mjs';
// Node-only local audio preset preparer for Working Layer v2 (BGM + SFX).
// Transcodes existing repo .wav assets cleanly into content-addressed audio/<sha256>.mp3
// so audio-reference.mjs and freezeExportMedia verify them with zero changes to Studio Core.
import {mkdirSync,readFileSync,statSync,unlinkSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mediaRoot} from '../../projects/src/project-store.mjs';
import {atomicWriteBytes,atomicWriteJson} from '../../projects/src/storage/atomic-write.mjs';
import {ensureGeneratedAudio,isGeneratedAudio} from '../../story_workflow_ui/visual-editor/sfx-generator.mjs';

const AUDIO_LIBRARY_DIR=resolve(editorRoot,'../audio-library');
const AUDIO_PUBLIC_DIR=resolve(editorRoot,'../../motion_intro/public');

export const BGM_PRESET_FILES=Object.freeze({
  tension:'bgm/naruto-kyuubi.mp3',
  action:'bgm/naruto-fighting-spirit.mp3',
  trailer:'bgm/naruto-strong-strike.mp3',
  story:'bgm/naruto-evening.mp3',
  'naruto-sorrow':'bgm/naruto-sadness-sorrow.mp3',
  'naruto-resolve':'bgm/naruto-need-to-be-strong.mp3',
  'naruto-danger':'bgm/naruto-bad-situation.mp3',
  'naruto-main':'bgm/naruto-main-theme.mp3',
  'naruto-sinister':'bgm/naruto-orochimaru.mp3',
  'naruto-village':'bgm/naruto-afternoon-konoha.mp3',
  'ambience-water':'ambience/mountain-stream.mp3',
  'ambience-room':'ambience/quiet-room.mp3',
  'ambience-warm':'ambience/furin-warm.mp3',
  'ambience-fire':'ambience/fire-crackle.mp3',
  'ambience-forest':'ambience/forest-nature.mp3',
  'ambience-cave':'ambience/cave-drip.mp3',
  'ambience-sewer':'ambience/sewer-mindscape.mp3',
  'ambience-night':'ambience/forest-night.mp3',
  'ambience-mystic':'ambience/mystic-dimension.mp3',
  'ambience-rain':'ambience/rain.mp3',
  'ambience-crow':'ambience/evening-crow.mp3',
  'ambience-tavern':'ambience/tavern-chatter.mp3',
  'ambience-village':'ambience/village-market.mp3',
  'ambience-wind':'ambience/mountain-wind.mp3',
  'ambience-ocean':'ambience/ocean-waves.mp3',
});

export const SFX_PRESET_FILES=Object.freeze({
  impact:'sfx/punch-heavy.mp3',
  chime:'sfx/anime-chime.mp3',
  breath:'sfx/foley-breath.mp3',
  whoosh:'sfx/shunshin-whoosh.mp3',
  splash:'sfx/water-drop.mp3',
  door:'sfx/iron-door.mp3',
  'fire-boom':'sfx/magic-flame.mp3',
  'tension-hit':'sfx/anime-doon.mp3',
  sparkle:'sfx/sage-sparkle.mp3',
  'taiko-don':'sfx/taiko-don.mp3',
  sharingan:'sfx/naruto-sharingan.mp3',
  kamui:'sfx/naruto-kamui.mp3',
  'smoke-poof':'sfx/naruto-poof.mp3',
  'jutsu-fire':'sfx/naruto-katon.mp3',
  'jutsu-wind':'sfx/naruto-rasengan.mp3',
  'jutsu-lightning':'sfx/naruto-chidori.mp3',
  'jutsu-earth':'sfx/earth-tremor.mp3',
  'jutsu-water':'sfx/water-wave.mp3',
  'chakra-aura':'sfx/chakra-aura.mp3',
  'katana-slash':'sfx/katana-slash.mp3',
  heartbeat:'sfx/heartbeat.mp3',
  flashback:'sfx/flashback.mp3',
  'beast-roar':'sfx/beast-roar.mp3',
  'stomach-growl':'sfx/stomach-growl.wav',
  'insect-swarm':'sfx/insect-swarm.wav',
  'dog-bark':'sfx/dog-bark.mp3',
  'paper-slap':'sfx/paper-slap.wav',
  'body-thud':'sfx/body-thud.wav',
  'bowl-clink':'sfx/bowl-clink.wav',
  'footsteps':'sfx/footsteps.wav',
  'jutsu-seal':'sfx/naruto-hand-seal.mp3',
  'jutsu-cast':'sfx/naruto-jutsu-cast.mp3',
  'ninja-run':'sfx/naruto-ninja-run.mp3',
  'summon-jutsu':'sfx/naruto-summon.mp3',
  'sage-mode':'sfx/naruto-sage-mode.mp3',
  'headband-tighten':'sfx/naruto-headband.mp3',
  'rasenshuriken':'sfx/naruto-rasenshuriken.mp3',
  'kunai-throw':'sfx/kunai-throw.mp3',
  'kunai-hit':'sfx/kunai-hit.mp3',
  'weapon-clash':'sfx/weapon-clash.mp3',
  'melee-hit':'sfx/melee-hit.mp3',
  'jutsu-impact':'sfx/jutsu-impact.mp3',
  'spell-whoosh':'sfx/spell-whoosh.mp3',
  'kurama-growl':'sfx/kurama-growl.mp3',
  'thunder-crack':'sfx/thunder-crack.mp3',
  'water-splash':'sfx/water-splash.mp3',
  'coins-clink':'sfx/coins-clink.mp3',
  'scroll-flip':'sfx/scroll-flip.mp3',
  'cloth-rustle':'sfx/cloth-rustle.mp3',
  'kunai-draw':'sfx/kunai-draw.mp3',
  'wood-door':'sfx/wood-door.mp3',
  'metal-latch':'sfx/metal-latch.mp3',
  'wood-creak':'sfx/wood-creak.mp3',
  'fusuma-open':'sfx/fusuma-open.mp3',
  'door-knock':'sfx/door-knock.mp3',
  'window-open':'sfx/window-open.mp3',
  'chair-sit':'sfx/chair-sit.mp3',
  'tatami-sit':'sfx/tatami-sit.mp3',
  'ramen-slurp':'sfx/ramen-slurp.mp3',
  'cup-put':'sfx/cup-put.mp3',
  'tea-pour':'sfx/tea-pour.mp3',
  'drink-gulp':'sfx/drink-gulp.mp3',
  'chopsticks':'sfx/chopsticks.mp3',
  'walk-wood':'sfx/walk-wood.mp3',
  'walk-gravel':'sfx/walk-gravel.mp3',
  'walk-geta':'sfx/walk-geta.mp3',
  'bush-rustle':'sfx/bush-rustle.mp3',
  'desk-hit':'sfx/desk-hit.mp3',
  'paper-tear':'sfx/paper-tear.mp3',
  'writing-pen':'sfx/writing-pen.mp3',
  'shop-chime':'sfx/shop-chime.mp3',
  'wallet-open':'sfx/wallet-open.mp3',
  'glasses-push':'sfx/glasses-push.mp3',
  'clapping':'sfx/clapping.mp3',
  'head-pat':'sfx/head-pat.mp3',
  'furin-bell':'sfx/furin-bell.mp3',
  'clock-tick':'sfx/clock-tick.mp3',
});

// Levels are measured against the narration (about -19 LUFS): under speech the music sits ~15 dB lower, effects peak near the speech level.
export const BGM_DEFAULT_VOLUME=0.26;
export const BGM_DEFAULT_DUCK_VOLUME=0.12;
export const SFX_DEFAULT_VOLUMES=Object.freeze({
  impact:0.40,
  chime:0.18,
  breath:0.35,
  whoosh:0.64,
  splash:1.00,
  door:0.36,
  'fire-boom':0.51,
  'tension-hit':0.49,
  sparkle:0.25,
  'taiko-don':0.32,
  sharingan:0.34,
  kamui:0.40,
  'smoke-poof':0.35,
  'jutsu-fire':0.32,
  'jutsu-wind':0.47,
  'jutsu-lightning':0.31,
  'jutsu-earth':0.43,
  'jutsu-water':0.30,
  'chakra-aura':0.27,
  'katana-slash':0.46,
  heartbeat:0.30,
  flashback:0.25,
  'stomach-growl':0.48,
  'insect-swarm':0.2,
  'dog-bark':0.45,
  'paper-slap':0.76,
  'body-thud':0.60,
  'bowl-clink':0.47,
  footsteps:0.90,
  'beast-roar':0.40,
  'jutsu-seal':0.42,
  'jutsu-cast':0.40,
  'ninja-run':0.44,
  'summon-jutsu':0.40,
  'sage-mode':0.38,
  'headband-tighten':0.48,
  'rasenshuriken':0.36,
  'kunai-throw':0.48,
  'kunai-hit':0.48,
  'weapon-clash':0.45,
  'melee-hit':0.46,
  'jutsu-impact':0.42,
  'spell-whoosh':0.46,
  'kurama-growl':0.38,
  'thunder-crack':0.40,
  'water-splash':0.45,
  'coins-clink':0.50,
  'scroll-flip':0.54,
  'cloth-rustle':0.52,
  'kunai-draw':0.48,
  'wood-door':0.48,
  'metal-latch':0.50,
  'wood-creak':0.46,
  'fusuma-open':0.46,
  'door-knock':0.50,
  'window-open':0.46,
  'chair-sit':0.48,
  'tatami-sit':0.46,
  'ramen-slurp':0.44,
  'cup-put':0.48,
  'tea-pour':0.44,
  'drink-gulp':0.46,
  'chopsticks':0.48,
  'walk-wood':0.50,
  'walk-gravel':0.50,
  'walk-geta':0.48,
  'bush-rustle':0.46,
  'desk-hit':0.44,
  'paper-tear':0.48,
  'writing-pen':0.52,
  'shop-chime':0.40,
  'wallet-open':0.52,
  'glasses-push':0.48,
  'clapping':0.42,
  'head-pat':0.48,
  'furin-bell':0.38,
  'clock-tick':0.46,
});

/** While the narrator speaks an effect drops to this share of its level (about -10 dB), so it is heard behind the voice. */
export const SFX_SPEECH_GAIN=0.3;

/** Ambience beds are looped under dialogue; their default level sits well below the music bed. */
export const AMBIENCE_DEFAULT_VOLUME=0.36;
export const AMBIENCE_DEFAULT_DUCK_VOLUME=0.24;

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function prepareAudioPreset(presetName,{kind='sfx',mediaDirectory=mediaRoot}={}){
  const table=kind==='bgm'?BGM_PRESET_FILES:kind==='sfx'?SFX_PRESET_FILES:null;
  if(!table)throw Error(`Audio preset kind không hợp lệ: ${kind}`);
  const filename=table[presetName];
  if(!filename)throw Error(`Audio preset "${presetName}" không có trong nhóm ${kind} (${Object.keys(table).join(', ')})`);

  const libCandidate=resolve(AUDIO_LIBRARY_DIR,filename);
  const srcPath=existsSync(libCandidate)?libCandidate:resolve(AUDIO_PUBLIC_DIR,filename);
  if(!existsSync(srcPath)&&isGeneratedAudio(filename))ensureGeneratedAudio(filename,{directory:AUDIO_PUBLIC_DIR});
  if(!existsSync(srcPath))throw Error(`Thiếu file âm thanh gốc: ${srcPath}`);
  const st=statSync(srcPath);

  const cacheDir=resolve(mediaDirectory,'audio-preset-cache');
  const receiptPath=resolve(cacheDir,`${kind}-${presetName}.json`);
  if(existsSync(receiptPath)){
    try{
      const saved=JSON.parse(readFileSync(receiptPath,'utf8'));
      const audioFile=saved?.publicPath?resolve(mediaDirectory,saved.publicPath):null;
      if(saved?.srcFile===filename&&saved?.srcSize===st.size&&saved?.srcMtimeMs===st.mtimeMs&&audioFile&&existsSync(audioFile)){
        const actual=sha(readFileSync(audioFile));
        if(actual===saved.sha256){
          return {
            preset:presetName,
            kind,
            publicPath:saved.publicPath,
            contentHash:'sha256:'+saved.sha256,
            sha256:saved.sha256,
            durationSec:saved.durationSec,
          };
        }
      }
    }catch{}
  }

  mkdirSync(cacheDir,{recursive:true});
  const tmpMp3=resolve(cacheDir,`${kind}-${presetName}-${randomUUID()}.tmp.mp3`);
  try{
    execFileSync('ffmpeg',['-y','-v','error','-i',srcPath,'-vn','-codec:a','libmp3lame','-b:a','192k',tmpMp3],{
      windowsHide:true,
      timeout:30000,
    });
    const bytes=readFileSync(tmpMp3);
    const sha256=sha(bytes);
    const durationSec=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',tmpMp3],{
      windowsHide:true,
      encoding:'utf8',
      timeout:20000,
    }).trim());
    if(!(durationSec>0))throw Error(`Thời lượng audio preset không hợp lệ: ${presetName}`);

    const publicPath=`audio/${sha256}.mp3`;
    const dest=resolve(mediaDirectory,publicPath);
    mkdirSync(dirname(dest),{recursive:true});
    await atomicWriteBytes(dest,bytes);

    const record={
      preset:presetName,
      kind,
      srcFile:filename,
      srcSize:st.size,
      srcMtimeMs:st.mtimeMs,
      publicPath,
      sha256,
      durationSec,
    };
    await atomicWriteJson(receiptPath,record);

    return {
      preset:presetName,
      kind,
      publicPath,
      contentHash:'sha256:'+sha256,
      sha256,
      durationSec,
    };
  }finally{
    try{if(existsSync(tmpMp3))unlinkSync(tmpMp3);}catch{}
  }
}
