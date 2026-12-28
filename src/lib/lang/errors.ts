/** A single parse error, reported with enough detail to fix it. */
export interface ParseError {
  line: number; // 1-based
  col: number; // 1-based
  /** A plain-English sentence describing what is wrong. */
  message: string;
  /** An optional fix hint ("Did you mean Finance?") or a sample of the right pattern. */
  suggestion?: string;
}

/** Levenshtein edit distance, used to suggest a near-miss name. */
export function editDistance(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prev = new Array<number>(bl + 1);
  let curr = new Array<number>(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[bl]!;
}

/**
 * Of the known names, the closest one to `value` — but only if it is close
 * enough to be a plausible typo. Case-insensitive.
 */
export function closestName(value: string, known: Iterable<string>): string | undefined {
  const lower = value.toLowerCase();
  let best: string | undefined;
  let bestDist = Infinity;
  for (const name of known) {
    if (name.toLowerCase() === lower) return name; // exact (case-only) match
    const dist = editDistance(lower, name.toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = name;
    }
  }
  // Allow roughly a third of the length to differ, at least 1.
  const threshold = Math.max(1, Math.floor(value.length / 3) + 1);
  return best !== undefined && bestDist <= threshold ? best : undefined;
}

/** "There is no group called Finace. Did you mean Finance?"-style suggestion. */
export function didYouMean(value: string, known: Iterable<string>): string | undefined {
  const near = closestName(value, known);
  return near ? `Did you mean ${near}?` : undefined;
}
