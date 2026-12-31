/**
 * The AI's answer is a list of edits, not a new text: it names the lines it takes
 * out and the lines it puts in, so it cannot lose or rewrite anything unseen.
 *
 *   REMOVE 12: Finance can own finance-files
 *   ADD AFTER 12: Finance can read finance-files
 *   ADD: HR: ana
 *   NOTE: Finance only reads these files now.
 *
 * Anything else is a problem that goes back to the AI. Pure string work.
 */
import { linesOf } from '../history/diff';

export interface Edits {
  remove: { line: number; text: string }[];
  add: { after: number | null; text: string }[]; // null: at the end
  notes: string[];
  problems: string[];
}

export function numbered(text: string): string {
  return linesOf(text.trimEnd())
    .map((l, i) => `${i + 1}: ${l}`)
    .join('\n');
}

export function readEdits(reply: string): Edits {
  const out: Edits = { remove: [], add: [], notes: [], problems: [] };
  for (const raw of linesOf(reply)) {
    const line = raw.trim().replace(/^[-*]\s+(?=(REMOVE|ADD|NOTE)\b)/, '');
    if (!line || line.startsWith('```')) continue;
    const m = line.match(/^(?:(REMOVE)\s+(\d+)|ADD\s+(AFTER)\s+(\d+)|(ADD)|(NOTE))\s*:\s?(.*)$/i);
    if (!m) out.problems.push(`"${line.slice(0, 120)}" does not start with REMOVE, ADD AFTER, ADD or NOTE.`);
    else if (m[1]) out.remove.push({ line: Number(m[2]), text: m[7]! });
    else if (m[6]) out.notes.push(m[7]!.trim());
    else out.add.push({ after: m[3] ? Number(m[4]) : null, text: m[7]!.trim() });
  }
  return out;
}

const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/** Apply the edits to a copy of the text. With any problem the result must not be used. */
export function applyEdits(text: string, edits: Edits): { text: string; problems: string[] } {
  const lines = text.trim() ? linesOf(text.trimEnd()) : [];
  const problems = [...edits.problems];

  const gone = new Set<number>(); // 0-based
  for (const r of edits.remove) {
    let at = r.line - 1;
    // The words decide, the number only helps: a model can miscount.
    if (at >= lines.length || at < 0 || !same(lines[at]!, r.text)) {
      const matches = r.text.trim() ? lines.flatMap((l, i) => (same(l, r.text) && !gone.has(i) ? [i] : [])) : [];
      if (matches.length !== 1) {
        const real = lines[at];
        problems.push(
          `REMOVE ${r.line}: "${r.text}" is not what line ${r.line} says${real === undefined ? ' (there is no such line)' : `. It says "${real}"`}.`
        );
        continue;
      }
      at = matches[0]!;
    }
    gone.add(at);
  }

  const there = new Set(lines.flatMap((l, i) => (gone.has(i) || !l.trim() ? [] : [l.trim().toLowerCase()])));
  const after = new Map<number, string[]>(); // 1-based line, 0 = at the top
  for (const a of edits.add) {
    const at = a.after ?? lines.length;
    if (at > lines.length) {
      problems.push(`ADD AFTER ${at}: there is no line ${at}.`);
      continue;
    }
    const isNote = a.text === '' || a.text.startsWith('//');
    if (!isNote && there.has(a.text.toLowerCase())) continue; // already in the design
    if (!isNote) there.add(a.text.toLowerCase());
    after.set(at, [...(after.get(at) ?? []), a.text]);
  }

  const out = [...(after.get(0) ?? [])];
  lines.forEach((l, i) => {
    if (!gone.has(i)) out.push(l);
    out.push(...(after.get(i + 1) ?? []));
  });
  // The end of the file stays as it was, so it does not show up as a change.
  const end = text.trim() ? text.slice(text.trimEnd().length) : '\n';
  return { text: out.join('\n').trimEnd() + end, problems };
}
