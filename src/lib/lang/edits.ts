/**
 * Text edits for on-map editing. The text is the only saved state, so every
 * change on the map is a change to the text: add a right by appending its
 * canonical line, remove one by deleting its source line. Pure string work,
 * undoable through the editor's own history.
 */
import type { RightId, Target } from './design';
import { RIGHTS, rightDef } from './rights';

/** Append one line to the text, keeping a single trailing newline. */
export function appendLine(text: string, line: string): string {
  const base = text.replace(/\s*$/, '');
  return (base ? base + '\n' : '') + line + '\n';
}

/** Remove a 1-based line from the text (no-op if out of range). */
export function removeLine(text: string, lineNumber: number): string {
  const lines = text.split(/\r?\n/);
  if (lineNumber < 1 || lineNumber > lines.length) return text;
  lines.splice(lineNumber - 1, 1);
  return lines.join('\n');
}

/** The canonical sentence for a catalogue right. */
export function rightLine(id: RightId, from: string, to: string, onGroups?: boolean): string {
  return rightDef(id).line(from, to, onGroups);
}

/**
 * The rights a subject could be given over a target, as the exact lines that
 * would be added. Driven by the catalogue, so the picker never drifts from it.
 *   toGraphId: the control-graph id of the dropped-on box ("group:…", "unit:…",
 *   "resource:…", "domain:").
 */
export function connectOptions(target: Target, fromName: string, toGraphId: string, toLabel: string): string[] {
  const lines: string[] = [];
  if (toGraphId.startsWith('group:')) {
    for (const d of RIGHTS) if (d.target === target && d.toKind === 'group') lines.push(d.line(fromName, toLabel));
  } else if (toGraphId.startsWith('unit:')) {
    for (const d of RIGHTS) if (d.target === target && d.toKind === 'unit') lines.push(d.line(fromName, toLabel));
    if (target === 'onprem') {
      for (const id of ['add-members', 'generic-write', 'generic-all'] as RightId[]) {
        lines.push(rightDef(id).line(fromName, toLabel, true));
      }
    }
  } else if (toGraphId.startsWith('resource:')) {
    for (const acc of ['read', 'edit', 'own']) lines.push(`${fromName} can ${acc} ${toLabel}`);
  } else if (toGraphId === 'domain:') {
    if (target === 'onprem') lines.push(rightDef('dcsync').line(fromName, 'the domain'));
  }
  return lines;
}
