import { describe, expect, it } from 'vitest';
import { runChecks } from '../../src/lib/checks/rules';
import { DEFAULT_EXAMPLE, EXAMPLES } from '../../src/lib/examples';
import { parse } from '../../src/lib/lang';
import { layout, SMALL_GROUP } from '../../src/lib/layout/layout';
import { defaultHidden } from '../../src/lib/layout/view';

type Area = { x: number; y: number; w: number; h: number };
const hit = (a: Area, b: Area) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('the Examples menu', () => {
  it('has a small and a big one for each side, and opens on the one with mistakes', () => {
    expect(EXAMPLES.map((e) => e.id)).toEqual(['mistakes', 'azure-small', 'ad-small', 'azure-big', 'ad-big']);
    expect(DEFAULT_EXAMPLE.id).toBe('mistakes');
  });

  for (const ex of EXAMPLES) {
    describe(ex.title, () => {
      const { design, errors } = parse(ex.text);
      const model = layout(design, { hidePeople: true, smallGroup: SMALL_GROUP, hidden: defaultHidden(), view: ex.view });

      it('is understood completely', () => {
        expect(errors).toEqual([]);
        expect(design.target).toBe(ex.target);
      });

      it('counts right in the menu', () => {
        const groups = /(\d+) groups/.exec(ex.about);
        if (groups) expect(design.groups).toHaveLength(Number(groups[1]));
        const people = /(\d+) people/.exec(ex.about);
        if (people) expect(new Set(design.groups.flatMap((g) => g.members)).size).toBe(Number(people[1]));
      });

      it('is readable on an ordinary screen', () => {
        expect(Math.min(1000 / model.width, 600 / model.height)).toBeGreaterThan(0.4);
      });

      it('draws no box or unit over another', () => {
        for (const list of [model.nodes, model.frames]) {
          list.forEach((a, i) => list.slice(i + 1).forEach((b) => expect(hit(a, b), `${a.id} ${b.id}`).toBe(false)));
        }
      });

      if (ex.id !== 'mistakes') {
        it('is safe, as its first lines say', () => {
          expect(runChecks(design).map((f) => `${f.id} line ${f.line}: ${f.message}`)).toEqual([]);
        });
      }
    });
  }

  it('shows every mistake the first one promises', () => {
    const found = runChecks(parse(DEFAULT_EXAMPLE.text).design);
    const ids = new Set(found.map((f) => f.id));
    for (const id of ['PATH-1', 'ROLE-3', 'AD-2', 'AD-1', 'AD-6', 'AD-7']) expect(ids, id).toContain(id);
    expect(found.some((f) => f.id === 'PATH-1' && f.message.startsWith('Helpdesk'))).toBe(true);
  });
});

describe('tall maps', () => {
  const rows = Array.from({ length: 16 }, (_, i) => `Team${i} in Unit${i}: user${i}\nTeam${i} can edit \\\\fs01\\f${i}`);
  const { design } = parse(['On-premises corp.example.com', ...rows].join('\n'));
  const model = layout(design, { hidePeople: true, hidden: defaultHidden(), view: 'all' });

  it('split into columns instead of one thin one', () => {
    expect(model.width / model.height).toBeGreaterThan(1);
  });

  it('keep every frame around its own boxes, with no overlap', () => {
    for (const list of [model.nodes, model.frames]) {
      list.forEach((a, i) => list.slice(i + 1).forEach((b) => expect(hit(a, b), `${a.id} ${b.id}`).toBe(false)));
    }
    for (const f of model.frames) expect(model.nodes.filter((n) => hit(f, n)), f.id).toHaveLength(1);
  });
});
