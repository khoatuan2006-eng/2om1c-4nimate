export const clean = (text) =>
  String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
// Search-friendly form: lowercase + strip Vietnamese diacritics so "chay" matches "chạy".
export const fold = (text) =>
  clean(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
