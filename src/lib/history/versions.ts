/**
 * Versions of the design. Every version knows the one it was made from, so going
 * back always undoes exactly what you see, and going back and then changing
 * something never throws the other versions away.
 *
 * Plain data and pure functions; the app state keeps and stores the result.
 */
import { countLines, diffLines } from './diff';

/** Who made it. "load" is a whole design put in at once: an example or an import. */
export type Author = 'you' | 'ai' | 'load';

export interface Version {
  id: number;
  /** The version it was made from; null for the first, or when that one was dropped. */
  from: number | null;
  /** Where "forward" goes: the version last visited after this one. */
  next: number | null;
  by: Author;
  /** What it is: the request to the AI, the name of the example, ... */
  note: string;
  /** What the AI said about its change. */
  said?: string;
  at: number; // milliseconds
  title: string;
  text: string;
  added: number;
  removed: number;
}

export interface History {
  list: Version[]; // oldest first
  current: number | null;
}

export const NO_HISTORY: History = { list: [], current: null };

/** Browser storage holds about 5 million characters, and the design itself needs a place too. */
const MAX_VERSIONS = 60;
const MAX_CHARS = 1_500_000;

export const versionOf = (h: History, id: number | null): Version | null => h.list.find((v) => v.id === id) ?? null;
export const currentVersion = (h: History) => versionOf(h, h.current);

/** Add a version made from the current one, and go to it. */
export function record(h: History, v: Pick<Version, 'by' | 'note' | 'said' | 'at' | 'title' | 'text'>): History {
  const from = currentVersion(h);
  const id = Math.max(0, ...h.list.map((x) => x.id)) + 1;
  const counts = from && v.by !== 'load' ? countLines(diffLines(from.text, v.text)) : { added: 0, removed: 0 };
  const made: Version = { ...v, id, from: from?.id ?? null, next: null, ...counts };
  return trim(goTo({ list: [...h.list, made], current: h.current }, id));
}

/** Keep what is in the editor, if it is not a version already. */
export function commit(h: History, now: Pick<Version, 'at' | 'title' | 'text'>): History {
  const current = currentVersion(h);
  if (current?.text === now.text) return h;
  return record(h, { ...now, by: 'you', note: current ? 'Your edits' : 'Start' });
}

export function goTo(h: History, id: number): History {
  if (!versionOf(h, id)) return h;
  // Point the way here from every earlier version, so "back" and then "forward" returns.
  const next = new Map<number, number>();
  for (let v = versionOf(h, id); v?.from != null; v = versionOf(h, v.from)) next.set(v.from, v.id);
  return { list: h.list.map((v) => (next.has(v.id) ? { ...v, next: next.get(v.id)! } : v)), current: id };
}

export const backId = (h: History): number | null => currentVersion(h)?.from ?? null;
export const forwardId = (h: History): number | null => currentVersion(h)?.next ?? null;

/** Drop the oldest versions once there are too many. Never the current one or the one before it. */
export function trim(h: History, maxVersions = MAX_VERSIONS, maxChars = MAX_CHARS): History {
  const keep = new Set([h.current, backId(h)]);
  let list = h.list;
  let chars = list.reduce((n, v) => n + v.text.length, 0);
  const gone = new Set<number>();
  for (const v of h.list) {
    if (list.length - gone.size <= maxVersions && chars <= maxChars) break;
    if (keep.has(v.id)) continue;
    gone.add(v.id);
    chars -= v.text.length;
  }
  if (!gone.size) return h;
  const alive = (id: number | null) => (id !== null && gone.has(id) ? null : id);
  list = list.filter((v) => !gone.has(v.id)).map((v) => ({ ...v, from: alive(v.from), next: alive(v.next) }));
  return { list, current: h.current };
}

/** Read stored versions, or nothing at all if they are damaged. */
export function readHistory(raw: string | null): History {
  try {
    const h = JSON.parse(raw ?? 'null') as History | null;
    const ok =
      Array.isArray(h?.list) &&
      h.list.every(
        (v) => typeof v?.id === 'number' && typeof v.text === 'string' && typeof v.title === 'string' && typeof v.note === 'string'
      ) &&
      h.list.some((v) => v.id === h.current);
    return ok ? { list: h!.list, current: h!.current } : NO_HISTORY;
  } catch {
    return NO_HISTORY;
  }
}
