/** What changed between two texts, line by line. */

export interface Hunk {
  /** 1-based line in the new text where the change is (for a pure removal: the line that now follows it). */
  line: number;
  /** How many lines of the new text are new, starting at `line`. */
  added: number;
  /** The lines of the old text that are gone from here. */
  removed: string[];
}

/** Past this many differences two texts have little in common, and one big change says it better. */
const MAX_STEPS = 1000;

export const linesOf = (text: string): string[] => text.split(/\r?\n/);

/** The shortest list of changes (Myers). */
export function diffLines(before: string, after: string): Hunk[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return [];

  const kept = common(a.slice(start, endA), b.slice(start, endB));
  const out: Hunk[] = [];
  let x = start;
  let y = start;
  for (const [i, j] of [...kept.map(([i, j]) => [i + start, j + start] as const), [endA, endB] as const]) {
    if (i > x || j > y) out.push({ line: y + 1, added: j - y, removed: a.slice(x, i) });
    x = i + 1;
    y = j + 1;
  }
  return out;
}

/** The pairs of lines two lists share, in order. */
function common(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_STEPS);
  const v = new Int32Array(2 * max + 3);
  const mid = max + 1;
  const trail: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trail.push(v.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1]! < v[mid + k + 1]!) ? v[mid + k + 1]! : v[mid + k - 1]! + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      v[mid + k] = x;
      if (x >= n && x - k >= m) return walkBack(trail, n, m);
    }
  }
  return [];
}

function walkBack(trail: Int32Array[], n: number, m: number): [number, number][] {
  const out: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = trail.length - 1; d >= 0; d--) {
    const v = trail[d]!;
    const at = (k: number) => v[k + d + 1]!;
    const k = x - y;
    const from = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = d === 0 ? 0 : at(from);
    const py = d === 0 ? 0 : px - from;
    while (x > px && y > py) out.push([--x, --y]);
    x = px;
    y = py;
  }
  return out.reverse();
}
export function countLines(hunks: Hunk[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of hunks) {
    added += h.added;
    removed += h.removed.length;
  }
  return { added, removed };
}
