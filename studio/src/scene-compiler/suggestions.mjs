function levenshtein(a, b) {
  const m = a.length,
    n = b.length,
    d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[n];
}
/** Closest candidates to a misspelled value (did-you-mean), best first. */
export function didYouMean(name, candidates, { max = 3 } = {}) {
  const q = String(name ?? '').toLowerCase();
  if (!q) return [];
  return [...candidates]
    .map((v) => ({
      v,
      d:
        levenshtein(q, String(v).toLowerCase()) -
        (String(v).toLowerCase().includes(q) || q.includes(String(v).toLowerCase()) ? 2 : 0),
    }))
    .filter((x) => x.d <= Math.max(3, Math.ceil(q.length / 2)))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.v);
}
