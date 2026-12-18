/**
 * Single Voice Registry for Story Workflow Studio
 * References production shortlist from D:\Doyin\motion_intro\series\voices\registry.json
 */

export const DEFAULT_VOICE_ID = 'voice.capcut.mai.v1';

// The existing ByteDance SDK accepts a `rate` argument and writes it into
// provider SSML. The checked-in provider materials do not establish a
// provider-valid range for the production voices, so speed changes remain
// fail-closed until real provider evidence is captured.
export const BYTEDANCE_TTS_CAPABILITY = Object.freeze({
  provider: 'capcut_bytedance',
  status: 'unverified',
  supportsSpeed: false,
  speedRange: null,
  parameter: 'rate',
  evidence: 'SDK accepts rate; provider-valid range and output behavior are unverified',
});

const BYTE_DANCE_VOICE_METADATA = Object.freeze({
  providerLabel: 'ByteDance / CapCut',
  supportsSpeed: BYTEDANCE_TTS_CAPABILITY.supportsSpeed,
  speedRange: BYTEDANCE_TTS_CAPABILITY.speedRange,
  speedCapabilityStatus: BYTEDANCE_TTS_CAPABILITY.status,
  speedParameter: BYTEDANCE_TTS_CAPABILITY.parameter,
});

export const VOICE_REGISTRY = [
  // =========================================================================
  // 1. NHÓM LỜI DẪN (NARRATOR) - Shortlisted ByteDance
  // =========================================================================
  {
    id: 'voice.capcut.mai.v1',
    name: 'Mai',
    label: 'Mai — Lời dẫn chính (EP001)',
    role: 'narrator',
    category: 'narrator',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Mai',
    resourceId: '7483736254694035984',
    vendorSpeaker: 'BV562_streaming',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng đọc take chính của series EP001, tự nhiên, diễn cảm',
    isShortlist: true,
    isDefault: true,
  },
  {
    id: 'voice.capcut.review_phim_new.v1',
    name: 'Review Phim new',
    label: 'Review Phim New — Kể chuyện cuốn hút',
    role: 'narrator',
    category: 'narrator',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Review Phim new',
    resourceId: '7637460351541447956',
    vendorSpeaker: 'multi_female_richgirl_uranus_bigtts',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng review phim kịch tính, nhịp điệu lôi cuốn',
    isShortlist: true,
  },
  {
    id: 'voice.capcut.review_phim_4.v1',
    name: 'Review Phim 4',
    label: 'Review Phim 4 — Điện ảnh kịch tính',
    role: 'narrator',
    category: 'narrator',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Review Phim 4',
    resourceId: '7637456729696996628',
    vendorSpeaker: 'multi_female_stokie_uranus_bigtts',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng review điện ảnh trầm ấm',
    isShortlist: true,
  },

  // =========================================================================
  // 2. NHÓM NHÂN VẬT NAM (MALE CHARACTERS) - Auditioned ByteDance
  // =========================================================================
  {
    id: 'voice.capcut.thanh_nien_tu_tin.v1',
    name: 'Thanh Niên Tự Tin',
    label: 'Thanh Niên Tự Tin — Nam chính',
    role: 'character_male',
    category: 'male',
    gender: 'male',
    provider: 'capcut',
    vendorVoice: 'Thanh Niên Tự Tin',
    resourceId: '7102355803792740865',
    vendorSpeaker: 'BV075_streaming',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nam trẻ trung, tự tin (Trần Huyền, Sasuke)',
    isAuditioned: true,
  },
  {
    id: 'voice.capcut.nam_tram.v1',
    name: 'Giọng Nam Trầm',
    label: 'Nam Trầm — Uy nghiêm / Trưởng bối',
    role: 'character_male',
    category: 'male',
    gender: 'male',
    provider: 'capcut',
    vendorVoice: 'Giọng Nam Trầm ',
    resourceId: '7637456729696996628',
    vendorSpeaker: 'multi_male_felipe_uranus_bigtts',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nam trầm ấm, uy phong (Tướng quân, Sư phụ)',
    isAuditioned: true,
  },
  {
    id: 'voice.capcut.alex_dai_de.v1',
    name: 'Alex Đại Đế',
    label: 'Alex Đại Đế — Khí chất quyền uy',
    role: 'character_male',
    category: 'male',
    gender: 'male',
    provider: 'capcut',
    vendorVoice: 'Alex Đại Đế',
    resourceId: '7483736167565758992',
    vendorSpeaker: 'BV560_streaming',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nam dũng mãnh, khí chất đế vương',
    isAuditioned: true,
  },

  // =========================================================================
  // 3. NHÓM NHÂN VẬT NỮ / HỆ THỐNG (FEMALE / SYSTEM) - Shortlisted ByteDance
  // =========================================================================
  {
    id: 'voice.capcut.co_gai_hoat_ngon.v1',
    name: 'Cô Gái Hoạt Ngôn',
    label: 'Cô Gái Hoạt Ngôn — Nữ sắc sảo (Lâm Vạn)',
    role: 'character_female',
    category: 'female',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Cô Gái Hoạt Ngôn',
    resourceId: '7102355709945188865',
    vendorSpeaker: 'BV074_streaming',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nữ lanh lợi, sắc sảo, quyến rũ (Lâm Vạn)',
    isShortlist: true,
  },
  {
    id: 'voice.capcut.nho_ngot_ngao.v1',
    name: 'Nhỏ Ngọt Ngào',
    label: 'Nhỏ Ngọt Ngào — Nữ trẻ / Thiếu nữ',
    role: 'character_female',
    category: 'female',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Nhỏ Ngọt Ngào',
    resourceId: '7252594014782755330',
    vendorSpeaker: 'BV421_vivn_streaming',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nữ ngọt ngào, dễ thương (Tiểu muội, thiếu nữ)',
    isShortlist: true,
  },
  {
    id: 'voice.capcut.nu_pho_thong.v1',
    name: 'Giọng Nữ Phổ Thông',
    label: 'Nữ Phổ Thông — Thông báo / Hệ thống',
    role: 'system',
    category: 'female',
    gender: 'female',
    provider: 'capcut',
    vendorVoice: 'Giọng Nữ Phổ Thông',
    resourceId: '7264854897953083905',
    vendorSpeaker: 'vi_female_huong',
    ...BYTE_DANCE_VOICE_METADATA,
    description: 'Giọng nữ chuẩn phổ thông, thông báo hệ thống',
    isShortlist: true,
  },
];

export const VOICE_CATEGORIES = [
  { id: 'narrator', label: 'Lời dẫn (Narrator)' },
  { id: 'male', label: 'Nhân vật Nam' },
  { id: 'female', label: 'Nhân vật Nữ / Hệ thống' },
];

/**
 * Resolves a stable voice ID to its registry entry
 */
export function getVoiceById(voiceId) {
  if (!voiceId) return VOICE_REGISTRY[0]; // Default: Mai
  const voice =
    VOICE_REGISTRY.find((v) => v.id === voiceId) ||
    VOICE_REGISTRY.find((v) => v.vendorVoice === voiceId) ||
    VOICE_REGISTRY.find((v) => v.vendorSpeaker === voiceId) ||
    VOICE_REGISTRY.find((v) => v.name.toLowerCase() === String(voiceId).toLowerCase());
  if (!voice) throw new Error(`Voice ID không tồn tại: ${voiceId}`);
  return voice;
}
