/**
 * Which lines of the text are behind something on the screen: a box, a line on
 * the map, a unit frame or a chain in the details panel. The editor colours
 * them while you point. Pure functions; every answer comes from the parser's
 * own line numbers, never from searching for a name in the text.
 */
import { memberLine, type Design, type SourceRef } from '../lang/design';
import { rightDef, type ColorKey } from '../lang/rights';
import type { GraphEdge } from '../graph/graph';
import type { LayoutEdge, LayoutModel } from './layout';
import type { PaletteKey } from './svg';

export interface LineMark {
  line: number; // 1-based
  color: PaletteKey;
  main: boolean; // about just this thing; false = it connects it to something else
}

/** One mark per line (a main one wins), main ones first, then top to bottom. */
function tidy(marks: LineMark[]): LineMark[] {
  const byLine = new Map<number, LineMark>();
  for (const m of marks) {
    if (m.line < 1) continue; // 0 = not written anywhere
    const now = byLine.get(m.line);
    if (!now || (m.main && !now.main)) byLine.set(m.line, m);
  }
  return [...byLine.values()].sort((a, b) => Number(b.main) - Number(a.main) || a.line - b.line);
}

const ACCESS_COLOR: Record<string, ColorKey> = { read: 'eRead', edit: 'eEdit', own: 'eOwn' };

/** Every line about a box, by its diagram id ("g:finance", "u:staff", "pw", ...). */
export function boxLines(design: Design, boxId: string): LineMark[] {
  const marks: LineMark[] = [];
  const main = (color: PaletteKey, ...refs: (SourceRef | undefined)[]) => {
    for (const r of refs) if (r) marks.push({ line: r.line, color, main: true });
  };
  const link = (color: PaletteKey, line: number) => marks.push({ line, color, main: false });

  if (boxId === 'pw') {
    const p = design.passwordRules;
    main('rule', p.minLengthSource, p.lockoutSource, p.historySource);
    return tidy(marks);
  }

  const colon = boxId.indexOf(':');
  const kind = boxId.slice(0, colon);
  const name = boxId.slice(colon + 1);
  const is = (s: string | undefined) => s?.toLowerCase() === name;

  if (kind === 'p') {
    const p = design.people.find((x) => is(x.name));
    if (p) main('person', p.source, ...(p.also ?? []));
    for (const g of design.groups) if (g.members.some(is)) link('eMember', memberLine(g, name));
    for (const e of design.emergencyAccounts) if (is(e.name)) main('rule', e.source);
    for (const m of design.mfaRules) if (m.except.some(is)) link('rule', m.source.line);
  } else if (kind === 'g') {
    const g = design.groups.find((x) => is(x.name));
    if (g) main('group', g.source, ...(g.also ?? []));
    for (const m of design.mfaRules) {
      if (is(m.subject)) main('rule', m.source);
      else if (m.subject === 'Everyone') link('rule', m.source.line);
    }
  } else if (kind === 'r') {
    const r = design.resources.find((x) => is(x.name));
    if (r) main('resource', r.source, ...(r.also ?? []));
  } else if (kind === 'u') {
    main('group', design.ous.find((o) => is(o.name))?.source);
    for (const r of design.ouRules) if (is(r.ou)) main('rule', r.source);
    for (const g of design.groups) if (is(g.ou)) link('group', g.ouLine ?? g.source.line);
    for (const p of design.people) if (p.placed && is(p.ou)) link('person', p.placed.line);
  } else if (kind === 'dom' && design.targetLine) {
    marks.push({ line: design.targetLine, color: 'group', main: true });
  }
  if (kind !== 'dom') for (const c of design.critical) if (is(c.name)) main('eOwn', c.source);

  // What it holds. A name that is both a group and a person means the group (as on the map).
  const subject = kind === 'g' || (kind === 'p' && !design.groups.some((g) => is(g.name)));
  for (const r of design.rights) {
    const onIt = kind === 'dom' ? r.toKind === 'domain' : is(r.to) && r.toKind === (kind === 'g' ? 'group' : kind === 'u' ? 'unit' : '');
    if (onIt || (subject && is(r.from))) link(rightDef(r.id).color, r.source.line);
  }
  for (const g of design.grants) {
    if ((kind === 'r' && is(g.resource)) || (subject && is(g.group))) link(ACCESS_COLOR[g.access]!, g.source.line);
  }
  for (const a of design.adminRoles) {
    const target = (kind === 'a' || (kind === 'r' && a.scope !== undefined)) && is(a.scope ?? a.role);
    if (target || (subject && is(a.group))) link('eAdmin', a.source.line);
  }
  return tidy(marks);
}

/** The lines a line on the map stands for: one for each right on it. */
export function edgeLines(e: LayoutEdge): LineMark[] {
  return tidy(e.items.map((i) => ({ line: i.line, color: i.colorKey, main: true })));
}

/** The lines behind a chain such as "sara is a member of IT -> IT can manage Admins". */
export function pathLines(path: GraphEdge[]): LineMark[] {
  const colorOf = (e: GraphEdge): ColorKey => {
    if (e.rightId) return rightDef(e.rightId).color;
    if (e.kind === 'role') return 'eAdmin';
    return e.kind.startsWith('grant-') ? ACCESS_COLOR[e.kind.slice('grant-'.length)]! : 'eMember';
  };
  return tidy(path.map((e) => ({ line: e.line, color: colorOf(e), main: true })));
}

/**
 * While the text has errors the map still shows the last text that worked, so
 * its line numbers can be off. Move them to where those lines are now, and drop
 * the ones that changed: no mark is better than a wrong one.
 */
export function followLines(marks: LineMark[], before: string, now: string): LineMark[] {
  if (before === now) return marks;
  const a = before.split('\n');
  const b = now.split('\n');
  const most = Math.min(a.length, b.length);
  let top = 0;
  while (top < most && a[top] === b[top]) top++;
  let end = 0;
  while (end < most - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return marks.flatMap((m) => {
    if (m.line <= top) return [m];
    if (m.line > a.length - end) return [{ ...m, line: m.line + b.length - a.length }];
    // Between two edits: only when there is no doubt which line it is.
    const text = a[m.line - 1]!;
    const at = b.indexOf(text);
    const once = at !== -1 && b.indexOf(text, at + 1) === -1 && a.indexOf(text) === a.lastIndexOf(text);
    return once ? [{ ...m, line: at + 1 }] : [];
  });
}

/** The line on the map at a point, if one passes within `reach` of it. */
export function edgeAt(model: LayoutModel, x: number, y: number, reach: number): LayoutEdge | null {
  let best: LayoutEdge | null = null;
  let bestD = reach;
  for (const e of model.edges) {
    const [p0, p1, p2, p3] = e.points;
    if (!p0 || !p1 || !p2 || !p3) continue;
    // A curve stays within the box around its four points.
    if (x < Math.min(p0.x, p1.x, p2.x, p3.x) - reach || x > Math.max(p0.x, p1.x, p2.x, p3.x) + reach) continue;
    if (y < Math.min(p0.y, p1.y, p2.y, p3.y) - reach || y > Math.max(p0.y, p1.y, p2.y, p3.y) + reach) continue;
    let from = p0;
    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      const u = 1 - t;
      const at = (k: 'x' | 'y') => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k];
      const to = { x: at('x'), y: at('y') };
      const d = distance(x, y, from, to);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
      from = to;
    }
  }
  return best;
}
const STEPS = 24;

/** From a point to a straight piece of line. */
function distance(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len));
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}
