// Bước 4: câu hỏi cho model nhìn khung có đánh số (set-of-mark). Model chỉ chấm việc hình có kể đúng beat không;
// lỗi hình học (chân, bàn, che, mép khung) đã do bước 3 đo, nên không hỏi lại ở đây.
export function somPrompt({ beat, legend }) {
  return [
    'Bạn là người duyệt dàn cảnh hoạt hình. Ảnh đính kèm là một khung toàn cảnh, mỗi người, đạo cụ, bàn và bóng thoại có một số.',
    `Câu truyện của beat ${beat.id}: "${beat.quote ?? beat.read}"`,
    `Chú giải số: ${legend.join('; ')}.`,
    'Chỉ trả lời về việc hình có kể đúng câu truyện không (ai ở đâu so với ai, ai quay về ai, đạo cụ ở chỗ hợp lý không).',
    'Không chấm lỗi kỹ thuật (chân chạm sàn, che khuất, mép khung): phần đó đã đo bằng máy.',
    'Trả JSON: {"storyFit": 1-5, "wrong": [{"mark": số, "why": "…"}], "fix": [{"mark": số, "move": "trái|phải|gần|xa|quay mặt", "toward": số|null}]}',
  ].join('\n');
}
