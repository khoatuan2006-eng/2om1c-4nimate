// Self-contained Golden Eval fixtures (5 clean golden scenes + 7 negative mutants) for Agent Harness regression testing.
const h = c => c.repeat(64);
const item = (id, name, extra = {}) => ({ id: h(id), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
const part = (w, h2) => ({ src: 'library-assets/' + h('a') + '.png', left: 0, top: 0, width: w, height: h2 });

export const EVAL_CATALOG = [
  {
    id: 'eval/street', name: 'Đường phố ban ngày', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080],
    groups: { layers: [item('1', 'nền')] },
  },
  {
    id: 'eval/forest', name: 'Lối nhỏ rừng đêm', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080],
    groups: { layers: [item('2', 'nền')] },
  },
  {
    id: 'eval/hero', name: 'Nhân vật chính', type: 'characters', collection: 'eval', canvas: [900, 1200],
    groups: {
      poses: [item('3', '站立'), item('4', '双手抱胸'), item('5', '指指点点')],
      faces: [item('6', '认真', { style: 'detailed' }), item('7', '惊讶', { style: 'detailed' }), item('8', '愤怒', { style: 'detailed' })],
    },
  },
  {
    id: 'eval/rival', name: 'Đối thủ', type: 'characters', collection: 'eval', canvas: [900, 1200],
    groups: {
      poses: [item('9', '站立'), item('a', '双手抱胸')],
      faces: [item('b', '严肃', { style: 'detailed' }), item('c', '冷笑', { style: 'detailed' })],
    },
  },
  {
    id: 'eval/villager', name: 'Dân làng', type: 'characters', collection: 'eval', canvas: [900, 1200],
    groups: {
      poses: [item('d', '站立')],
      faces: [item('e', '惊讶', { style: 'detailed' })],
    },
  },
  {
    id: 'eval/amulet', name: 'Bùa hộ mệnh', type: 'props', collection: 'eval', canvas: [300, 300],
    groups: { props: [item('f', 'bùa')] },
  },
  {
    id: 'eval/table', name: 'Bàn gỗ', type: 'props', collection: 'eval', canvas: [500, 300],
    groups: { props: [item('g', 'bàn')] },
  },
];

export const EVAL_CASTING_LOCK = {
  version: 1,
  cast: {
    hero: {
      asset: 'eval/hero', assetName: 'Nhân vật chính', name: 'Minh', faceStyle: 'detailed',
      posePalette: { '站立': 'đứng', '双手抱胸': 'khoanh tay', '指指点点': 'chỉ tay' },
      facePalette: { '认真': 'nghiêm túc', '惊讶': 'ngạc nhiên', '愤怒': 'tức giận' },
    },
    rival: {
      asset: 'eval/rival', assetName: 'Đối thủ', name: 'Phong', faceStyle: 'detailed',
      posePalette: { '站立': 'đứng', '双手抱胸': 'khoanh tay' },
      facePalette: { '严肃': 'nghiêm nghị', '冷笑': 'cười lạnh' },
    },
    villager: {
      asset: 'eval/villager', assetName: 'Dân làng', name: 'Dân', faceStyle: 'detailed',
      posePalette: { '站立': 'đứng' },
      facePalette: { '惊讶': 'ngạc nhiên' },
    },
  },
  locations: {
    street: { asset: 'eval/street', assetName: 'Đường phố ban ngày' },
    forest: { asset: 'eval/forest', assetName: 'Lối nhỏ rừng đêm' },
  },
  props: {
    amulet: { asset: 'eval/amulet', assetName: 'Bùa hộ mệnh' },
    table: { asset: 'eval/table', assetName: 'Bàn gỗ' },
  },
};

export const EVAL_PREPARE_SELECTIONS = async requests => Object.fromEntries(
  Object.entries(requests).map(([key, r]) => {
    const owner = EVAL_CATALOG.find(a => a.id === r.catalogId);
    const full = owner?.type === 'backgrounds';
    const prop = owner?.type === 'props';
    return [key, {
      name: owner?.name ?? key,
      type: owner?.type ?? 'characters',
      width: full ? 1920 : r.catalogId === 'eval/table' ? 400 : prop ? 160 : 400,
      height: full ? 1080 : r.catalogId === 'eval/table' ? 240 : prop ? 160 : 1100,
      parts: full ? [part(1920, 1080)] : r.catalogId === 'eval/table' ? [part(400, 240)] : prop ? [part(160, 160)] : [part(400, 1100), { ...part(180, 160), left: 110, top: 90 }],
    }];
  })
);

export const GOLDEN_SCENES = [
  {
    id: 'G01-dialogue-two-shot',
    category: 'dialogue',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G01', title: 'Cuộc đối chất trên phố',
        beats: [
          { id: 'b1', quote: 'Minh chặn Phong giữa phố đông. "Ngươi giấu lá bùa ở đâu?"' },
          { id: 'b2', quote: 'Phong khẽ nhếch mép đáp: "Ngươi tự nhìn lại trước ngực mình đi."' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 180 }, b2: { frames: 180 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: ['ninja-run'], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G01', title: 'Cuộc đối chất trên phố',
      visualConcept: 'Đối đầu hai bên phố nắng, chuyển cận mặt khi sự thật đảo chiều',
      hook: 'MÓC: Phong chỉ thẳng về bí mật ngay trước ngực Minh',
      beats: [
        { ref: 'b1', visualPattern: 'dialogue', silentRead: 'Minh đứng trái quay sang đối mặt Phong trên phố rồi máy đẩy cận lời chất vấn', keyVisuals: ['phố nắng'] },
        { ref: 'b2', visualPattern: 'reveal', silentRead: 'Phong cười lạnh qua góc máy vai rồi cận biểu cảm bàng hoàng của Minh', keyVisuals: ['góc OTS'] },
      ],
    },
    direction: {
      version: 1, scene: 'G01', planId: 'EVAL-G01', title: 'Cuộc đối chất trên phố',
      location: 'street', persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic',
      cast: ['hero', 'rival'],
      beats: [
        {
          ref: 'b1',
          speech: { who: 'hero', fromQuote: true },
          cuts: [
            { _intent: 'Toàn cảnh thiết lập đối đầu hai nhân vật giữa phố', ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'left', faceTo: 'rival' }, { who: 'rival', pose: '站立', face: '严肃', at: 'right', faceTo: 'hero' }] },
            { _intent: 'Đẩy trung cảnh Minh chất vấn căng thẳng', ratio: 0.5, shot: 'medium', camera: 'push-in', focus: 'hero', sfx: 'tension-hit', actors: [{ who: 'hero', pose: '指指点点', face: '愤怒', at: 'keep', speaking: true }, { who: 'rival', pose: '双手抱胸', face: '严肃', at: 'keep' }] },
          ],
        },
        {
          ref: 'b2',
          speech: { who: 'rival', fromQuote: true },
          cuts: [
            { _intent: 'Góc qua vai hướng về Phong phản đòn bình tĩnh', ratio: 0.5, shot: 'close', angle: 'ots', camera: 'off', focus: 'rival', actors: [{ who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep', speaking: true }, { who: 'hero', pose: '站立', face: '认真', at: 'keep' }] },
            { _intent: 'MÓC: Giật cận phản ứng Minh nhận ra sự thật', ratio: 0.5, shot: 'close', camera: 'pull-out', focus: 'hero', sfx: 'chime', actors: [{ who: 'hero', pose: '站立', face: '惊讶', at: 'keep', emote: 'shock' }, { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep' }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G02-action-attached-prop',
    category: 'action-prop',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G02', title: 'Lá bùa phát sáng trong đêm',
        beats: [
          { id: 'b1', quote: 'Minh giật mình lùi bước giữa rừng đêm tĩnh mịch.' },
          { id: 'b2', quote: 'Lá bùa trước ngực bỗng rực sáng đẩy lùi bóng tối.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 180 }, b2: { frames: 180 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: { amulet: ['la bua'] }, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: ['ninja-run'], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G02', title: 'Lá bùa phát sáng trong đêm',
      visualConcept: 'Không gian rừng đêm tối sầm bỗng bừng sáng từ lá bùa gắn trước ngực',
      hook: 'MÓC: Bùa hộ mệnh kích hoạt phản công ngay lúc nhân vật lùi bước',
      beats: [
        { ref: 'b1', visualPattern: 'escalation', silentRead: 'Minh cảnh giác đứng giữa rừng đêm rồi giật lùi khi cảm nhận nguy hiểm', keyVisuals: ['rừng đêm'] },
        { ref: 'b2', visualPattern: 'cause-effect', silentRead: 'Lá bùa gắn trước ngực Minh lóe sáng kèm rung máy đẩy lùi bóng tối', keyVisuals: ['bùa hộ mệnh'] },
      ],
    },
    direction: {
      version: 1, scene: 'G02', planId: 'EVAL-G02', title: 'Lá bùa phát sáng trong đêm',
      location: 'forest', persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic',
      cast: ['hero'],
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'Toàn cảnh rừng đêm thiết lập nhân vật cô độc', ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }] },
            { _intent: 'Trung cảnh Minh lùi lại cảnh giác cao độ', ratio: 0.5, shot: 'medium', camera: 'off', mood: 'tension', sfx: 'cloth-rustle', actors: [{ who: 'hero', pose: '站立', face: '惊讶', at: 'center', motion: 'recoil' }] },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'MÓC: Lá bùa gắn trước ngực phát sáng mạnh', ratio: 0.5, shot: 'close', camera: 'push-in', impactFrame: 'bw', sfx: 'sparkle', props: [{ id: 'amu1', prop: 'amulet', height: 110, attach: { who: 'hero', point: 'chest' } }], actors: [{ who: 'hero', pose: '站立', face: '惊讶', at: 'keep', aura: 'cyan' }] },
            { _intent: 'Giãn khung hình khẳng định thế chủ động trở lại', ratio: 0.5, shot: 'medium', camera: 'pull-out', lines: 'speed', props: [{ id: 'amu1', prop: 'amulet', height: 110, attach: { who: 'hero', point: 'chest' } }], actors: [{ who: 'hero', pose: '双手抱胸', face: '认真', at: 'keep' }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G03-flashback-memory',
    category: 'flashback',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G03', title: 'Ký ức năm xưa',
        beats: [
          { id: 'b1', quote: 'Minh nhớ lại lời dặn năm cũ trước khi lên đường.' },
          { id: 'b2', quote: 'Phong từng đứng quay lưng ngoài phố, chẳng nói một lời.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 150 }, b2: { frames: 90 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: null, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G03', title: 'Ký ức năm xưa',
      visualConcept: 'Tông sepia hồi ức chuyển từ hiện tại về quá khứ rồi đóng khung tĩnh lặng',
      hook: 'MÓC: Quá khứ hé lộ thái độ lạnh lùng có chủ ý của Phong',
      beats: [
        { ref: 'b1', visualPattern: 'atmosphere', silentRead: 'Minh trầm ngâm giữa rừng rồi chuyển cảnh hòa tan sang màu hồi ức ấm', keyVisuals: ['sepia flashback'] },
        { ref: 'b2', visualPattern: 'reveal', silentRead: 'Phong đứng lặng lẽ ngoài phố trong ký ức sepia dưới ánh hoàng hôn', keyVisuals: ['hoàng hôn'] },
      ],
    },
    direction: {
      version: 1, scene: 'G03', planId: 'EVAL-G03', title: 'Ký ức năm xưa',
      location: 'forest', persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic',
      bgm: 'story',
      cast: ['hero', 'rival'],
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'Mở cảnh hiện tại Minh trầm ngâm suy nghĩ', ratio: 0.5, shot: 'medium', camera: 'drift', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }] },
            { _intent: 'Chuyển cận nét mặt bước vào mạch ký ức', ratio: 0.5, shot: 'close', camera: 'push-in', sfx: 'flashback', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'keep', emote: 'silence' }] },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'MÓC: Hồi ức quá khứ trên phố với tông sepia ấm', ratio: 1, location: 'street', shot: 'wide', camera: 'off', mood: 'flashback', lighting: 'sunset', cutTransition: 'dissolve', solo: true, actors: [{ who: 'rival', pose: '双手抱胸', face: '严肃', at: 'right' }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G04-crowd-confrontation',
    category: 'crowd',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G04', title: 'Áp lực đám đông',
        beats: [
          { id: 'b1', quote: 'Dân làng vây kín nhìn Minh đầy nghi kỵ.' },
          { id: 'b2', quote: 'Minh vẫn đứng thẳng, không lùi một bước trước áp lực.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 180 }, b2: { frames: 180 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G04', title: 'Áp lực đám đông',
      visualConcept: 'Minh bị cô lập giữa vòng vây nghi kỵ rồi góc thấp nâng tầm bản lĩnh',
      hook: 'MÓC: Đảo góc thấp hero-low biến thế bị vây thành thế hiên ngang',
      beats: [
        { ref: 'b1', visualPattern: 'scale-contrast', silentRead: 'Dân làng đứng đối diện tạo áp lực vây quanh Minh trên phố', keyVisuals: ['đám đông'] },
        { ref: 'b2', visualPattern: 'escalation', silentRead: 'Góc thấp tôn dáng Minh đứng vững vàng đối mặt ánh nhìn xung quanh', keyVisuals: ['góc hero-low'] },
      ],
    },
    direction: {
      version: 1, scene: 'G04', planId: 'EVAL-G04', title: 'Áp lực đám đông',
      location: 'street', persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic',
      cast: ['hero', 'villager', 'rival'],
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'Toàn cảnh ba người thể hiện thế bị vây giữa phố', ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'left', faceTo: 'villager' }, { who: 'villager', pose: '站立', face: '惊讶', at: 'center', faceTo: 'hero' }, { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'right', faceTo: 'hero' }] },
            { _intent: 'Đẩy vào phản ứng nghi ngại của dân làng', ratio: 0.5, shot: 'medium', camera: 'push-in', focus: 'villager', sfx: 'tension-hit', actors: [{ who: 'villager', pose: '站立', face: '惊讶', at: 'keep', emote: 'question' }, { who: 'hero', pose: '站立', face: '认真', at: 'keep' }, { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep' }] },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'MÓC: Góc thấp tôn dáng Minh kiên định không lùi', ratio: 0.5, shot: 'medium', angle: 'hero-low', camera: 'off', focus: 'hero', actors: [{ who: 'hero', pose: '双手抱胸', face: '愤怒', at: 'keep' }, { who: 'villager', pose: '站立', face: '惊讶', at: 'keep' }, { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep' }] },
            { _intent: 'Kéo nhẹ kết nhịp giữ nguyên thế đối đầu', ratio: 0.5, shot: 'wide', camera: 'pull-out', actors: [{ who: 'hero', pose: '双手抱胸', face: '认真', at: 'keep' }, { who: 'villager', pose: '站立', face: '惊讶', at: 'keep' }, { who: 'rival', pose: '双手抱胸', face: '严肃', at: 'keep' }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G05-location-transition',
    category: 'transition',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G05', title: 'Rời phố vào rừng',
        beats: [
          { id: 'b1', quote: 'Minh rời khỏi khu phố ồn ào ngay trước khi trời sập tối.' },
          { id: 'b2', quote: 'Bước chân vừa chạm bìa rừng, gió lạnh lập tức thổi tới.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 150 }, b2: { frames: 180 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G05', title: 'Rời phố vào rừng',
      visualConcept: 'Chuyển không gian từ phố sáng sang rừng đêm lạnh bằng chuyển động rời khung',
      hook: 'MÓC: Thay đổi bối cảnh đột ngột kèm luồng gió lạnh báo hiệu biến cố mới',
      beats: [
        { ref: 'b1', visualPattern: 'cause-effect', silentRead: 'Minh lao nhanh khỏi con phố khi trời bắt đầu chuyển sắc chiều', keyVisuals: ['rời phố'] },
        { ref: 'b2', visualPattern: 'atmosphere', silentRead: 'Minh xuất hiện giữa rừng đêm tối, gió nổi lên báo hiệu nguy hiểm', keyVisuals: ['rừng đêm', 'gió'] },
      ],
    },
    direction: {
      version: 1, scene: 'G05', planId: 'EVAL-G05', title: 'Rời phố vào rừng',
      location: 'street', persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic',
      cast: ['hero'],
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'Toàn cảnh Minh bắt đầu di chuyển khỏi khu phố', ratio: 1, shot: 'wide', camera: 'off', sfx: 'whoosh', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'right', motion: 'dash-right', trail: 'cyan' }] },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'MÓC: Chuyển sang rừng đêm đón luồng gió lạnh bất ngờ', ratio: 0.5, location: 'forest', shot: 'wide', camera: 'drift', cutTransition: 'slide-right', sfx: 'bush-rustle', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'left', motion: 'walk-in-left' }] },
            { _intent: 'Trung cảnh Minh dừng lại quan sát bóng tối phía trước', ratio: 0.5, shot: 'medium', camera: 'push-in', actors: [{ who: 'hero', pose: '双手抱胸', face: '惊讶', at: 'keep', faceSteps: [{ atRatio: 0.6, face: '认真' }] }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G06-motion-chain-dsl',
    category: 'dsl-motion-chain',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G06', title: 'Bước tới đối thoại trên phố',
        beats: [
          { id: 'b1', quote: 'Minh bước tới trước mặt Phong trên con phố vắng.' },
          { id: 'b2', quote: 'Phong chậm rãi đáp lời: "Cứ đi theo lối cũ."' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 120 }, b2: { frames: 120 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G06', title: 'Bước tới đối thoại trên phố',
      visualConcept: 'Nối chuỗi hành động bước đi dừng lại và gật đầu mượt trong một cut DSL',
      hook: 'MÓC: Minh chủ động rút ngắn khoảng cách đối chất ngay đầu cảnh',
      beats: [
        { ref: 'b1', visualPattern: 'dialogue', silentRead: 'Minh đi từ trái vào rồi dừng hẳn trước khi ra hiệu với Phong', keyVisuals: ['chuỗi bước'] },
        { ref: 'b2', visualPattern: 'reveal', silentRead: 'Cận Phong trả lời dứt khoát rồi lùi toàn cảnh giữ không gian', keyVisuals: ['đáp lời'] },
      ],
    },
    direction: {
      version: 1, scene: 'G06', planId: 'EVAL-G06', title: 'Bước tới đối thoại trên phố',
      stage: { location: 'street', blocking: { hero: 'far-left', rival: 'right' } },
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'MÓC: Toàn cảnh Minh đi bộ dừng lại rồi gật đầu', ratio: 0.5, shot: 'wide', camera: 'off', on: ['hero', 'rival'], sfx: 'footsteps', act: { hero: { motion: [{ type: 'walk-in-left', frames: 24, toX: 640 }, { type: 'stop', frames: 8 }, { type: 'nod', at: 32, frames: 20 }] } } },
            { _intent: 'Đẩy trung cảnh Minh đứng vững đối mặt đối thủ', ratio: 0.5, shot: 'medium', camera: 'push-in', on: 'hero', act: { hero: '双手抱胸 / 认真' } },
          ],
        },
        {
          ref: 'b2',
          speech: { who: 'rival', fromQuote: true },
          cuts: [
            { _intent: 'Cận Phong đáp lời kèm nhịp dừng rõ ràng', ratio: 0.5, shot: 'close', camera: 'off', on: 'rival', act: { rival: { face: '冷笑', motion: [{ type: 'nod', at: 4, frames: 16 }, { type: 'stop', frames: 10 }] } } },
            { _intent: 'Kéo toàn cảnh khép nhịp giữ hai người trên trục phố', ratio: 0.5, shot: 'wide', camera: 'pull-out', on: ['hero', 'rival'] },
          ],
        },
      ],
    },
  },
  {
    id: 'G07-path-and-attachments-dsl',
    category: 'dsl-path-attach',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G07', title: 'Quỹ đạo và vật cầm hai điểm',
        beats: [
          { id: 'b1', quote: 'Minh tiến lại bên chiếc bàn gỗ đặt lá bùa ngay ngắn.' },
          { id: 'b2', quote: 'Anh nâng vật sáng lên rồi đẩy trượt qua phía bên kia.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 120 }, b2: { frames: 120 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G07', title: 'Quỹ đạo và vật cầm hai điểm',
      visualConcept: 'Kết hợp quỹ đạo path, gắn đạo cụ lên đạo cụ cha và gắn hai điểm neo trên người',
      hook: 'MÓC: Lá bùa trên bàn chuyển thẳng sang thế cầm hai điểm neo khi Minh hành động',
      beats: [
        { ref: 'b1', visualPattern: 'dialogue', silentRead: 'Minh di chuyển theo đường path tiến tới cạnh bàn có đặt bùa', keyVisuals: ['bàn gỗ', 'bùa'] },
        { ref: 'b2', visualPattern: 'cause-effect', silentRead: 'Minh giữ lá bùa bằng hai điểm neo rồi ném trượt dọc mặt đất', keyVisuals: ['hai điểm neo'] },
      ],
    },
    direction: {
      version: 1, scene: 'G07', planId: 'EVAL-G07', title: 'Quỹ đạo và vật cầm hai điểm',
      stage: {
        location: 'street',
        blocking: { hero: 'left' },
        props: {
          table: { at: 'center-right', z: 520 },
          amulet: { prop: 'amulet', height: 110, attach: { prop: 'table', point: 'top' } },
        },
      },
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'MÓC: Toàn cảnh bàn có lá bùa gắn phía trên và Minh đứng trái', ratio: 0.5, shot: 'wide', camera: 'drift', on: ['hero'] },
            { _intent: 'Trung cảnh Minh bước theo quỹ đạo path tiến tới bàn', ratio: 0.5, shot: 'medium', camera: 'push-in', on: 'hero', leaveProps: ['amulet'], act: { hero: { path: [{ x: 560, y: 960, at: 0 }, { x: 760, y: 960, at: 24 }] } } },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'Cận Minh giữ lá bùa neo hai điểm trên thân', ratio: 0.5, shot: 'close', camera: 'off', on: 'hero', props: [{ id: 'amulet2', prop: 'amulet', height: 110, attach: { who: 'hero', points: ['head', 'chest'], grips: [0.1, 0.9] } }] },
            { _intent: 'Toàn cảnh lá bùa trượt theo quỹ đạo path dọc sân khấu', ratio: 0.5, shot: 'wide', camera: 'pull-out', leaveProps: ['amulet2'], props: [{ id: 'amuletFly', prop: 'amulet', at: 1360, y: 860, height: 110, path: [{ x: 1360, y: 860, at: 0 }, { x: 1620, y: 840, at: 24 }] }] },
          ],
        },
      ],
    },
  },
  {
    id: 'G08-depth-staging-recipe',
    category: 'dsl-depth-recipe',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G08', title: 'Đội hình ba lớp chiều sâu',
        beats: [
          { id: 'b1', quote: '"Phong, chuyện này là sao?" Minh hỏi.' },
          { id: 'b2', quote: 'Phong chậm rãi bước sâu vào cuối con phố.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 120 }, b2: { frames: 120 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G08', title: 'Đội hình ba lớp chiều sâu',
      visualConcept: 'Dàn cảnh ba lớp near/mid/far qua recipe with.staging và dịch chuyển chiều sâu',
      hook: 'MÓC: Chênh lệch tiền cảnh và hậu cảnh làm nổi bật cuộc chất vấn ba người',
      beats: [
        { ref: 'b1', visualPattern: 'scale-contrast', silentRead: 'Minh ở tiền cảnh hỏi Phong lớp giữa trong khi dân làng đứng lớp xa', keyVisuals: ['3 lớp sâu'] },
        { ref: 'b2', visualPattern: 'escalation', silentRead: 'Phong lùi sâu hơn về hậu cảnh tạo khoảng cách với Minh', keyVisuals: ['lùi chiều sâu'] },
      ],
    },
    direction: {
      version: 1, scene: 'G08', planId: 'EVAL-G08', title: 'Đội hình ba lớp chiều sâu',
      stage: {
        location: 'street',
        placement: 'depth',
        blocking: {
          hero: { at: 'left', depth: 'near' },
          rival: { at: 'center-right', depth: 'mid' },
          villager: { at: 'far-right', depth: 'far' },
        },
      },
      beats: [
        {
          ref: 'b1',
          recipe: 'two_shot_talk',
          with: { speaker: 'hero', listener: 'rival', others: ['villager'], emotion: 'tense', staging: 'depth' },
          _intent: 'MÓC: Đối thoại 3 người theo chiều sâu near-mid-far',
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'Toàn cảnh Phong dịch chuyển lùi sâu vào hậu cảnh', ratio: 0.5, shot: 'wide', camera: 'off', on: ['hero', 'rival'], sfx: 'footsteps', move: { rival: { to: 'right', toDepth: 0.85, frames: 24 } } },
            { _intent: 'Trung cảnh Minh đứng vững ở lớp tiền cảnh gần nhất', ratio: 0.5, shot: 'medium', camera: 'push-in', on: 'hero', act: { hero: { pose: '双手抱胸', stageDepth: 0.1 } } },
          ],
        },
      ],
    },
  },
  {
    id: 'G09-layout-solve-dsl',
    category: 'dsl-layout-solve',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G09', title: 'Giải bố cục chữ tự động',
        beats: [
          { id: 'b1', quote: 'Minh lớn tiếng cảnh báo: "Cẩn thận phía trước!"' },
          { id: 'b2', quote: 'Phong đứng yên quan sát con phố vắng.' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 120 }, b2: { frames: 60 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G09', title: 'Giải bố cục chữ tự động',
      visualConcept: 'Bật stage.layout solve để solver xếp bong bóng, popText và sfxText tránh đè mặt',
      hook: 'MÓC: Cảnh báo lớn và hiệu ứng chữ được solver né vùng mặt Minh',
      beats: [
        { ref: 'b1', visualPattern: 'cause-effect', silentRead: 'Minh hô cảnh báo kèm chữ nổi popText và sfxText được solver sắp vị trí sạch', keyVisuals: ['layout solve'] },
        { ref: 'b2', visualPattern: 'atmosphere', silentRead: 'Cận Phong quan sát giữ nhịp kết cảnh gọn', keyVisuals: ['quan sát'] },
      ],
    },
    direction: {
      version: 1, scene: 'G09', planId: 'EVAL-G09', title: 'Giải bố cục chữ tự động',
      stage: { location: 'street', layout: 'solve', blocking: { hero: 'left', rival: 'right' } },
      beats: [
        {
          ref: 'b1',
          speech: { who: 'hero', fromQuote: true },
          cuts: [
            { _intent: 'MÓC: Toàn cảnh Minh cảnh báo kèm popText vùng an toàn', ratio: 0.5, shot: 'wide', camera: 'drift', on: ['hero', 'rival'], popText: { text: 'CẢNH BÁO', color: 'gold', at: 'top-left' } },
            { _intent: 'Trung cảnh Minh nhấn mạnh kèm chữ hiệu ứng và âm thanh', ratio: 0.5, shot: 'medium', camera: 'push-in', on: 'hero', sfxText: { text: 'RẦM', style: 'impact', at: 'top-right', start: 2 }, sfx: 'tension-hit' },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'Cận Phong đứng quan sát ngắn giữ nhịp cuối cảnh', ratio: 1, shot: 'close', camera: 'off', on: 'rival', act: { rival: { motion: 'nod' } } },
          ],
        },
      ],
    },
  },
  {
    id: 'G10-rhythm-auto-ratio',
    category: 'dsl-rhythm-auto',
    maxWarnings: 0,
    storyBeats: {
      episode: 'eval',
      scenes: [{
        id: 'G10', title: 'Tự chia nhịp theo hành động và thoại',
        beats: [
          { id: 'b1', quote: 'Minh đi dọc con phố rồi dừng bước quan sát xung quanh.' },
          { id: 'b2', quote: 'Minh hỏi dứt khoát: "Ai đang đi phía sau vậy?"' },
        ],
      }],
    },
    timingLock: { version: 1, fps: 30, padFrames: 10, voiceId: 'eval', beats: { b1: { frames: 150 }, b2: { frames: 120 } }, scenes: {} },
    seriesBible: { version: 1, propKeywords: {}, audioPolicy: { mode: 'voice-sfx-only' }, forbiddenSfx: [], characterRules: {}, rules: [] },
    storyboard: {
      version: 1, scene: 'G10', title: 'Tự chia nhịp theo hành động và thoại',
      visualConcept: 'Dùng ratio auto để compiler tự cân đối nhịp cut hành động và câu thoại',
      hook: 'MÓC: Cắt gọn nhịp mở đường sang cú bước chân hành động và câu hỏi gắt',
      beats: [
        { ref: 'b1', visualPattern: 'escalation', silentRead: 'Toàn cảnh phố ngắn trước khi đẩy trung cảnh Minh bước vào', keyVisuals: ['nhịp tự động'] },
        { ref: 'b2', visualPattern: 'reveal', silentRead: 'Cận Minh hỏi đủ thời gian đọc thoại rồi kéo toàn cảnh kết nhịp', keyVisuals: ['đọc thoại'] },
      ],
    },
    direction: {
      version: 1, scene: 'G10', planId: 'EVAL-G10', title: 'Tự chia nhịp theo hành động và thoại',
      stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } },
      beats: [
        {
          ref: 'b1',
          cuts: [
            { _intent: 'Toàn cảnh phố thiết lập vị trí hai người trước khi bước', ratio: 'auto', shot: 'wide', camera: 'off', on: ['hero', 'rival'] },
            { _intent: 'MÓC: Đẩy trung cảnh Minh bước vào và dừng lại dò xét', ratio: 'auto', shot: 'medium', camera: 'push-in', on: 'hero', sfx: 'footsteps', act: { hero: { motion: [{ type: 'step-in', frames: 20 }, { type: 'stop', frames: 10 }] } } },
          ],
        },
        {
          ref: 'b2',
          cuts: [
            { _intent: 'Cận Minh hỏi giữ đủ thời lượng đọc trọn câu thoại', ratio: 'auto', shot: 'close', camera: 'off', on: 'hero', speech: { who: 'hero', text: 'Ai đang đi phía sau vậy?' } },
            { _intent: 'Kéo toàn cảnh khép nhịp giữ trục đối mặt giữa phố', ratio: 0.4, shot: 'wide', camera: 'pull-out', on: ['hero', 'rival'] },
          ],
        },
      ],
    },
  },
];

export const NEGATIVE_MUTANTS = [
  {
    id: 'M01-cjk-text',
    kind: 'guard',
    expectMatch: /\[E3\]/,
    plan: { location: 'eval/street', persistStage: true, beats: [] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', speech: { who: 'hero', text: '你好世界' }, actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M02-floating-prop',
    kind: 'guard',
    expectMatch: /\[C4\]/,
    plan: { location: 'eval/street', persistStage: true, beats: [] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', props: [{ id: 'p1', prop: 'amulet', at: 640, y: 500, height: 120 }], actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M03-zoom-loop',
    kind: 'guard',
    expectMatch: /\[D2\]/,
    plan: { location: 'eval/street', persistStage: true, beats: [] },
    flat: [
      { beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'push-in', actors: [{ who: 'hero', at: 600 }] }, label: 'b1.1' },
      { beat: { id: 'b1' }, cut: { shot: 'close', camera: 'push-in', actors: [{ who: 'hero', at: 600 }] }, label: 'b1.2' },
    ],
  },
  {
    id: 'M04-forbidden-sfx',
    kind: 'guard',
    expectMatch: /\[E6\].*ninja-run/,
    seriesBible: { forbiddenSfx: ['ninja-run'], forbiddenSfxNotes: { 'ninja-run': 'nghe như meme' } },
    plan: { location: 'eval/street', persistStage: true, beats: [] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', sfx: 'ninja-run', actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M05-multi-quote-fromquote',
    kind: 'stage4-guard',
    expectMatch: /câu thoại.*fromQuote/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M05', title: 'M05', beats: [{ id: 'b1', quote: '"Một." Minh nói. "Hai." Phong đáp.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M05', planId: 'M05', location: 'street', persistStage: true, flatCamera: true, lockedStage: true, cast: ['hero', 'rival'],
      beats: [{ ref: 'b1', speech: { who: 'hero', fromQuote: true }, cuts: [{ _intent: 'Cắt 1 kiểm nhiều thoại', ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'left' }] }, { _intent: 'Cắt 2 kiểm nhiều thoại', ratio: 0.5, shot: 'close', camera: 'off', actors: [{ who: 'rival', pose: '站立', face: '严肃', at: 'right' }] }] }],
    },
  },
  {
    id: 'M06-incomplete-storyboard',
    kind: 'storyboard',
    expectMatch: /\[B8\]/,
    sceneStory: { id: 'M06', beats: [{ id: 'b1', quote: 'Một câu.' }] },
    storyboard: { version: 1, scene: 'M06', visualConcept: '<điền ý tưởng>', hook: 'MÓC: hợp lệ đủ dài', beats: [{ ref: 'b1', visualPattern: 'cause-effect', silentRead: 'Mô tả hình rõ ràng đủ dài' }] },
  },
  {
    id: 'M07-self-review-a4',
    kind: 'review',
    expectMatch: /\[A4\]/,
    review: { version: 1, scene: 'G01', documentRevision: 1, reviewer: 'director', verdict: 'pass', checklist: [true, true, true, true], defects: [] },
    packet: { sceneKey: 'G01', sceneId: 'EVAL-G01', documentRevision: 1 },
  },
  {
    id: 'M08-reaction-not-acted',
    kind: 'guard',
    expectMatch: /[B5]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Minh giật mình, sững sờ nhìn cánh cửa." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', actors: [{ who: 'hero', at: 600, face: 'calm' }] }, label: 'b1' }],
  },
  {
    id: 'M09-cut-off-clause',
    kind: 'guard',
    expectMatch: /[B7]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: 'Minh bước vào căn phòng tối om và lặng lẽ, rồi anh nhìn thấy lá thư.', cuts: [{ ratio: 0.15 }, { ratio: 0.85 }] }] },
    flat: [
      { beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', actors: [{ who: 'hero', at: 600, motion: 'step-in' }] }, label: 'b1[0]' },
      { beat: { id: 'b1' }, cut: { shot: 'close', camera: 'off', actors: [{ who: 'hero', at: 600 }] }, label: 'b1[1]' },
    ],
  },
  {
    id: 'M10-table-behind-actor',
    kind: 'guard',
    expectMatch: /[C7]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Minh ngồi sau bàn." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', props: [{ id: 'banGo', prop: 'Bàn gỗ', at: 640, z: 40 }], actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M11-flash-without-action',
    kind: 'guard',
    expectMatch: /[E2]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Minh ngồi uống trà trong quán." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', impactFrame: 'bw', flash: 'white', actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M12-bubble-on-narration',
    kind: 'guard',
    expectMatch: /[E4]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Minh im lặng nhìn ra cửa sổ." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', speech: { who: 'hero', text: 'Minh: Trời tối rồi.' }, actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M13-hud-panel',
    kind: 'guard',
    expectMatch: /[E5]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Bảng năng lực hiện ra." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', panel: { style: 'system', text: 'Sức mạnh ████░░ 72%' }, actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M14-neon-title',
    kind: 'guard',
    expectMatch: /[E7]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Chương một bắt đầu." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', titleCard: { style: 'faction-banner', title: 'Chương 1' }, actors: [] }, label: 'b1' }],
  },
  {
    id: 'M15-generated-clip',
    kind: 'guard',
    expectMatch: /[F1]/,
    plan: { location: 'eval/street', persistStage: true, beats: [{ id: 'b1', quote: "Minh nhớ lại ngôi làng." }] },
    flat: [{ beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', clips: [{ src: 'media/generated/village.mp4', mode: 'fullscreen' }], actors: [{ who: 'hero', at: 600 }] }, label: 'b1' }],
  },
  {
    id: 'M21-dsl-overlapping-motion-chain',
    kind: 'stage4-guard',
    expectMatch: /chồng lên bước trước/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M21', title: 'M21', beats: [{ id: 'b1', quote: 'Minh bước đi.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M21', planId: 'M21',
      stage: { location: 'street', blocking: { hero: 'left' } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi chuỗi motion chồng thời gian', act: { hero: { motion: [{ type: 'walk-in-left', frames: 24, toX: 800 }, { type: 'nod', at: 10 }] } } }] }],
    },
  },
  {
    id: 'M22-dsl-path-with-motion',
    kind: 'stage4-guard',
    expectMatch: /không dùng đồng thời motion và path/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M22', title: 'M22', beats: [{ id: 'b1', quote: 'Minh chạy qua phố.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M22', planId: 'M22',
      stage: { location: 'street', blocking: { hero: 'left' } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi dùng đồng thời path và motion', act: { hero: { motion: 'nod', path: [{ x: 560, y: 960, at: 0 }, { x: 800, y: 960, at: 20 }] } } }] }],
    },
  },
  {
    id: 'M23-dsl-attach-self-prop',
    kind: 'stage4-guard',
    expectMatch: /chính nó|cần đúng một trong who hoặc prop/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M23', title: 'M23', beats: [{ id: 'b1', quote: 'Lá bùa đặt trên bàn.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M23', planId: 'M23',
      stage: { location: 'street', blocking: { hero: 'left' } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi attach trỏ chính đạo cụ đó', props: [{ id: 'amulet1', prop: 'amulet', attach: { prop: 'amulet1', point: 'top' } }] }] }],
    },
  },
  {
    id: 'M24-dsl-depth-without-flag',
    kind: 'stage4-guard',
    expectMatch: /stage\.placement="depth"/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M24', title: 'M24', beats: [{ id: 'b1', quote: 'Minh bước về phía trước.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M24', planId: 'M24',
      stage: { location: 'street', blocking: { hero: { at: 'left', stageDepth: 0.2 } } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi stageDepth khi thiếu cờ placement depth' }] }],
    },
  },
  {
    id: 'M25-dsl-invalid-layout-flag',
    kind: 'stage4-guard',
    expectMatch: /stage\.layout: chỉ nhận "solve"/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M25', title: 'M25', beats: [{ id: 'b1', quote: 'Minh nói chuyện.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M25', planId: 'M25',
      stage: { location: 'street', layout: 'auto', blocking: { hero: 'left' } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi giá trị lạ ở stage.layout' }] }],
    },
  },
  {
    id: 'M26-dsl-invalid-ratio',
    kind: 'stage4-guard',
    expectMatch: /ratio.*> 0.*"auto"/,
    storyBeats: { episode: 'eval', scenes: [{ id: 'M26', title: 'M26', beats: [{ id: 'b1', quote: 'Minh nói chuyện.' }] }] },
    timingLock: { fps: 30, beats: { b1: { frames: 120 } }, scenes: {} },
    direction: {
      version: 1, scene: 'M26', planId: 'M26',
      stage: { location: 'street', blocking: { hero: 'left' } },
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Kiểm lỗi ratio sai định dạng', ratio: 'fast' }] }],
    },
  },
];
