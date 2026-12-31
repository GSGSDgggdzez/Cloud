import { LIMITS, RESERVED_WORDS } from '../lang/config';
import { ALWAYS_CRITICAL } from '../lang/rights';
import type { Renamed } from './types';

/**
 * Turn real directory names into names the text can hold.
 *
 * The allowed characters are a security rule (names end up in PowerShell), so
 * they are never widened here: a name is rewritten until it fits. Every change
 * that matters is recorded, so the report can show it.
 */

export type NameKind = 'group' | 'person' | 'unit' | 'resource';

const LABEL: Record<NameKind, string> = { group: 'Group', person: 'person', unit: 'Unit', resource: 'Resource' };
/** Added to a name that is itself a word with a meaning ("Lock", "Everyone"). */
const TAIL: Record<NameKind, string> = { group: ' group', person: '-user', unit: ' unit', resource: ' resource' };

/** Words the parser acts on. Inside a longer name they are joined to their neighbour: "Log-in Users". */
const ACTIVE_WORDS = new Set<string>([
  ...RESERVED_WORDS,
  'azure', 'on-premises', 'lock', 'tag', 'require', 'only', 'has', 'allows', 'blocks', 'requires'
]);
/** Whole names that mean something special in the app. */
const SPECIAL_NAMES = new Set<string>([...ALWAYS_CRITICAL.map((n) => n.toLowerCase()), 'the domain', 'no unit', 'everyone', 'passwords']);

const LETTERS: Record<string, string> = {
  ß: 'ss', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'OE', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ı: 'i'
};

/** Only allowed characters, or '' when too little of the name survives. */
function clean(name: string): string {
  const plain = name
    .slice(0, 300)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\x00-\x7f]/g, (c) => LETTERS[c] ?? c);
  const lettersBefore = (plain.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const out = plain
    .replace(/&/g, ' and ')
    .replace(/['’‘`"“”]/g, '')
    .replace(/[/\\:,;|–—]+/g, '-')
    .replace(/[^A-Za-z0-9 ._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ -]+|[ -]+$/g, '');
  const lettersAfter = (out.match(/[A-Za-z0-9]/g) ?? []).length;
  return lettersAfter === 0 || lettersAfter * 2 < lettersBefore ? '' : out;
}

function joinActiveWords(name: string): string {
  const words = name.split(' ');
  const out: string[] = [];
  let glue = false; // the previous word was an active one with nothing before it
  words.forEach((w, i) => {
    const active = ACTIVE_WORDS.has(w.toLowerCase());
    if (glue || (active && i > 0)) out[out.length - 1] += '-' + w;
    else out.push(w);
    glue = active && i === 0;
  });
  return out.join(' ');
}

export class Namer {
  readonly renamed: Renamed[] = [];
  private used = { shared: new Set<string>(), unit: new Set<string>() };
  private next = new Map<string, number>();
  private count: Record<NameKind, number> = { group: 0, person: 0, unit: 0, resource: 0 };

  constructor(private anonymize: boolean) {}

  /** Groups, people and resources share one set of names; units have their own. */
  private pool(kind: NameKind): Set<string> {
    return kind === 'unit' ? this.used.unit : this.used.shared;
  }

  /** Take a name exactly as it is: the English name of a built-in group. */
  keep(kind: NameKind, original: string, fixed: string): string {
    this.pool(kind).add(fixed.toLowerCase());
    if (!this.anonymize && original !== fixed) this.renamed.push({ kind: LABEL[kind], from: original, to: fixed });
    return fixed;
  }

  /** `hint` is put in front when the name is already taken: the parent OU, for example. */
  name(kind: NameKind, original: string, hint?: string): string {
    const n = ++this.count[kind];
    const pool = this.pool(kind);
    const max = kind === 'person' ? LIMITS.USERNAME_MAX : LIMITS.NAME_MAX;
    const fallback = kind === 'person' ? `person${n}` : `${LABEL[kind]} ${n}`;
    const free = (s: string) => !pool.has(s.toLowerCase());

    let base = fallback;
    if (!this.anonymize) {
      const cleaned = clean(original);
      const joined = kind === 'person' ? cleaned.replace(/ /g, '.') : joinActiveWords(cleaned);
      if (joined !== '') base = joined;
      const whole = base.toLowerCase();
      if (ACTIVE_WORDS.has(whole)) base += TAIL[kind].replace(' ', '-'); // "Tag group" would still start with a command
      else if (SPECIAL_NAMES.has(whole)) base += TAIL[kind];
    }
    base = base.slice(0, max).trim();

    let result = base;
    if (!free(result) && hint && !this.anonymize) {
      const withHint = joinActiveWords(clean(`${hint} - ${original}`)).slice(0, max).trim();
      if (withHint !== '') result = withHint;
    }
    if (!free(result)) {
      const root = result;
      let k = this.next.get(root.toLowerCase()) ?? 2;
      do {
        const tail = kind === 'person' ? String(k) : ` ${k}`;
        result = root.slice(0, max - tail.length).trimEnd() + tail;
        k++;
      } while (!free(result));
      this.next.set(root.toLowerCase(), k);
    }
    pool.add(result.toLowerCase());

    // "Sara Peeters" becoming "Sara.Peeters" is how every person looks; that is one note, not a rename each.
    const expected = kind === 'person' ? original.trim().replace(/ /g, '.') : original;
    if (!this.anonymize && result !== expected) this.renamed.push({ kind: kind === 'person' ? 'Person' : LABEL[kind], from: original, to: result });
    return result;
  }
}
