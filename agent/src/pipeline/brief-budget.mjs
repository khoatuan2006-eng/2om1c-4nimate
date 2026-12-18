/** Rough token estimate for Vietnamese/markdown prompts (≈3 chars per token); good enough for budgeting, not billing. */
export const estimateTokens = text => Math.ceil(String(text ?? '').length / 3);

/** Split a brief into "## " sections; ids are the heading number ("0", "1", "2d", "3b") or "head". */
export function splitBriefSections(markdown) {
  const out = [];
  for (const part of String(markdown).split(/\n(?=## )/)) {
    const m = /^## ([0-9]+[a-z]?)\.?\s/.exec(part);
    out.push({ id: !part.startsWith('## ') ? (out.length ? 'section' + out.length : 'head') : (m ? m[1].toLowerCase() : 'section' + out.length), text: part });
  }
  return out;
}

/** Sections trimmed first when the brief is over budget (beats, defects and assets are never dropped). */
// §2g (World State) is never dropped: like beats and defects it is a hard constraint, not a suggestion
export const BRIEF_TRIM_ORDER = Object.freeze(['2f', '2d', '2e', '2b']);

/** Fit a brief under maxTokens: shorten RAG bullets, then drop low-priority sections; returns per-section stats. */
export function budgetBrief(markdown, { maxTokens = 10000 } = {}) {
  let sections = splitBriefSections(markdown);
  const before = Object.fromEntries(sections.map(sec => [sec.id, { chars: sec.text.length, tokens: estimateTokens(sec.text) }]));
  const total = () => estimateTokens(sections.map(sec => sec.text).join('\n'));
  const trimmed = [];
  if (total() > maxTokens) {
    sections = sections.map(sec => ['2d', '2e', '2f'].includes(sec.id)
      ? { ...sec, text: sec.text.split('\n').map(line => line.length > 240 ? line.slice(0, 237) + '…' : line).join('\n') }
      : sec);
    trimmed.push('rag-bodies');
  }
  for (const id of BRIEF_TRIM_ORDER) {
    if (total() <= maxTokens) break;
    const i = sections.findIndex(sec => sec.id === id);
    if (i < 0) continue;
    sections[i] = { ...sections[i], text: `## ${id}. (đã lược bớt để vừa ngân sách token)\n` };
    trimmed.push(id);
  }
  const text = sections.map(sec => sec.text).join('\n');
  const tokens = estimateTokens(text);
  return { markdown: text, stats: { maxTokens, tokens, chars: text.length, overBudget: tokens > maxTokens, trimmed, sections: before } };
}
