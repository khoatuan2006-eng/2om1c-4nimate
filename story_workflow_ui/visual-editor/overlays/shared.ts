export const VIETNAMESE_DISPLAY_FONT = '"System Vietnamese", "Segoe UI", Arial, sans-serif';
export const CLAMP = { extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const };
export const safeId = (id: string) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
