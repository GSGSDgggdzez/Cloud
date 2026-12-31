import { parse, type Design } from '../lang';
import { rightDef } from '../lang/rights';
import type { Access, ResourceKind, RightId, Target } from '../lang/design';
import { ImportError, type Unsupported } from './types';

/**
 * Collects design lines together with the facts each one must produce. At the
 * end the text is parsed again and compared with those facts, so a name that
 * confuses the parser can never quietly change who has access.
 */

interface Line {
  text: string;
  facts: string[];
}
const SECTIONS = ['groups', 'nesting', 'resources', 'rights', 'places'] as const;
type Section = (typeof SECTIONS)[number];
const HEADINGS: Record<Section, string> = {
  groups: '// Groups and their people',
  nesting: '// Groups inside groups',
  resources: '// Azure resources',
  rights: '// Who can do what',
  places: '// Which unit people are in, where their groups do not say it'
};
const PER_LINE = 12;

const low = (parts: (string | undefined)[]) => parts.map((p) => (p ?? '').toLowerCase()).join('|');

export class Writer {
  private sections: Record<Section, Line[]> = { groups: [], nesting: [], resources: [], rights: [], places: [] };
  private written = new Set<string>();
  /** The unit the parser would work out for each person, from the first group that names them. */
  private derived = new Map<string, string>();
  private declared = new Set<string>();

  constructor(
    private target: Target,
    private domain: string | undefined
  ) {}

  private add(section: Section, text: string, facts: string[]): boolean {
    if (this.written.has(text.toLowerCase())) return false;
    this.written.add(text.toLowerCase());
    this.sections[section].push({ text, facts });
    return true;
  }

  group(name: string, unit: string | undefined, members: string[]): void {
    const facts = [low(['group', name, unit])];
    for (const m of members) {
      facts.push(low(['member', name, m]));
      this.declared.add(m);
      if (unit && !this.derived.has(m)) this.derived.set(m, unit);
    }
    this.add('groups', `${name}${unit ? ` in ${unit}` : ''}:${members.length ? ' ' + members.join(', ') : ''}`, facts);
  }
  right(id: RightId, from: string, to: string, onGroups = false): boolean {
    const section = id === 'member-of' || id === 'az-member-of' ? 'nesting' : 'rights';
    return this.add(section, rightDef(id).line(from, to, onGroups), [low(['right', id, from, to, onGroups ? 'groups' : ''])]);
  }
  resource(name: string, kind: ResourceKind, azureId: string | undefined): void {
    const word = kind === 'storage' ? 'storage' : kind === 'subscription' ? 'a subscription' : 'a resource group';
    this.add('resources', `${name} is ${word}${azureId ? ` at ${azureId}` : ''}`, [low(['resource', name, kind])]);
  }
  grant(who: string, access: Access, resource: string): boolean {
    return this.add('rights', `${who} can ${access} ${resource}`, [low(['grant', who, access, resource])]);
  }
  role(who: string, role: string, scope: string | undefined, justInTime: boolean): boolean {
    return this.add(
      'rights',
      `${who} act as ${role}${scope ? ` on ${scope}` : ''}${justInTime ? ' just in time' : ''}`,
      [low(['role', who, role, scope, justInTime ? 'jit' : ''])]
    );
  }
  protectedUsers(group: string): void {
    this.add('rights', `${group} must be protected users`, [low(['protected', group])]);
  }

  /** Write where people are, but only where the parser would work out something else. */
  places(people: { name: string; unit?: string }[]): void {
    const byUnit = new Map<string, string[]>();
    for (const p of people) {
      if (this.declared.has(p.name) && this.derived.get(p.name) === p.unit) continue;
      const key = p.unit ?? 'no unit';
      const names = byUnit.get(key);
      if (names) names.push(p.name);
      else byUnit.set(key, [p.name]);
    }
    for (const [unit, names] of byUnit) {
      for (let i = 0; i < names.length; i += PER_LINE) {
        const some = names.slice(i, i + PER_LINE);
        this.add('places', `${some.join(', ')} ${some.length > 1 ? 'are' : 'is'} in ${unit}`, []);
      }
    }
  }

  private render(): { text: string; lineOf: Map<number, Line> } {
    const out: string[] = [
      `${this.target === 'azure' ? 'Azure' : 'On-premises'}${this.domain ? ' ' + this.domain : ''}`,
      'This setup was imported'
    ];
    const lineOf = new Map<number, Line>();
    for (const s of SECTIONS) {
      if (this.sections[s].length === 0) continue;
      out.push('', HEADINGS[s]);
      for (const l of this.sections[s]) {
        out.push(l.text);
        lineOf.set(out.length, l);
      }
    }
    return { text: out.join('\n') + '\n', lineOf };
  }

  /** Render, read the text back, and refuse if it does not say exactly what was meant. */
  finish(people: { name: string; unit?: string }[], unsupported: Unsupported[]): { text: string; design: Design } {
    this.places(people);
    for (let round = 0; round < 10; round++) {
      const { text, lineOf } = this.render();
      const { design, errors } = parse(text);
      if (errors.length === 0) {
        this.compare(design, people);
        return { text, design };
      }
      // A line the language refuses is reported, never bent into something else.
      const bad = new Map<Line, string>();
      for (const e of errors) {
        const l = lineOf.get(e.line);
        if (l && !bad.has(l)) bad.set(l, e.message);
      }
      if (bad.size === 0) throw new ImportError(`The setup could not be written: ${errors[0]!.message}`);
      for (const [l, why] of bad) unsupported.push({ level: 'warn', text: `Left out "${l.text}": ${why}` });
      for (const s of SECTIONS) this.sections[s] = this.sections[s].filter((l) => !bad.has(l));
    }
    throw new ImportError('The setup could not be written without errors.');
  }

  private compare(design: Design, people: { name: string; unit?: string }[]): void {
    const expected = new Set(SECTIONS.flatMap((s) => this.sections[s].flatMap((l) => l.facts)));
    for (const p of people) expected.add(low(['person', p.name, p.unit]));
    const actual = factsOf(design);
    const missing = [...expected].find((f) => !actual.has(f));
    const extra = [...actual].find((f) => !expected.has(f));
    if (missing !== undefined || extra !== undefined) {
      throw new ImportError(
        `The import was stopped, because the text did not say the same as the file (${(missing ?? extra)!.replace(/\|+/g, ' ').trim()}). Nothing was changed.`
      );
    }
  }
}

/** Everything a design says about access, as comparable strings. */
export function factsOf(d: Design): Set<string> {
  const out = new Set<string>();
  for (const g of d.groups) {
    out.add(low(['group', g.name, g.ou]));
    for (const m of g.members) out.add(low(['member', g.name, m]));
    if (g.protectedUsers) out.add(low(['protected', g.name]));
  }
  for (const p of d.people) out.add(low(['person', p.name, p.ou]));
  for (const r of d.rights) out.add(low(['right', r.id, r.from, r.to, r.onGroups ? 'groups' : '']));
  for (const r of d.resources) out.add(low(['resource', r.name, r.kind]));
  for (const g of d.grants) out.add(low(['grant', g.group, g.access, g.resource]));
  for (const a of d.adminRoles) out.add(low(['role', a.group, a.role, a.scope, a.justInTime ? 'jit' : '']));
  return out;
}

/** Folds many similar problems into one sentence each. */
export class Problems {
  private items = new Map<string, { level: Unsupported['level']; say: (what: string) => string; targets: Set<string> }>();

  /** `say` receives "Sales", or "12 groups (A, B, C, ...)" when there are several. */
  add(level: Unsupported['level'], key: string, target: string, say: (what: string) => string): void {
    let it = this.items.get(key);
    if (!it) this.items.set(key, (it = { level, say, targets: new Set() }));
    it.targets.add(target);
  }
  list(noun = 'items'): Unsupported[] {
    return [...this.items.values()]
      .map(({ level, say, targets }) => {
        const all = [...targets];
        const what = all.length === 1 ? all[0]! : `${all.length} ${noun} (${all.slice(0, 5).join(', ')}${all.length > 5 ? ', ...' : ''})`;
        return { level, text: say(what) };
      })
      .sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1));
  }
}
