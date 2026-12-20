// Spelling-tolerant word comparison, shared by the cover scan's matching (server) and merging (browser).

/** Two words are the same allowing small spelling mistakes: one letter wrong, missing, extra, or two
 *  neighbouring letters swapped ("קקעוע" / "קעקוע") in words of 4 to 7 letters; up to two such mistakes
 *  in longer words. Words shorter than 4 letters must be equal. */
export function nearWord(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n < 4) return false;
  const max = n >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max) return false;
  // Edit distance with swaps of neighbouring letters (optimal string alignment).
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return false;
  }
  return d[a.length][b.length] <= max;
}

/** Words of `xw` that have a partner in `yw`, each partner used once (so "ציפור ציפור" matches "סיפור" once, not twice). */
export function pairedHits(xw: string[], yw: string[]): number {
  const used = new Array(yw.length).fill(false);
  let hits = 0;
  for (const w of xw) {
    let k = yw.findIndex((v, i) => !used[i] && v === w);
    if (k < 0) k = yw.findIndex((v, i) => !used[i] && nearWord(w, v));
    if (k >= 0) { used[k] = true; hits++; }
  }
  return hits;
}
