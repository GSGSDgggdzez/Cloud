import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { boxesFor, layout, pathsThrough, type LayoutOptions } from '../../src/lib/layout/layout';
import { defaultHidden } from '../../src/lib/layout/view';
import { renderModel } from '../../src/lib/layout/svg';
import { runChecks } from '../../src/lib/checks/rules';
import { EXAMPLES } from '../../src/lib/examples';
import { ONPREM_PATHS_EXAMPLE, INSECURE_EXAMPLE } from '../designs';

const draw = (text: string, opts: LayoutOptions = {}) => {
  const { design, errors } = parse(text);
  expect(errors).toEqual([]);
  return layout(design, { hidePeople: true, hidden: defaultHidden(), ...opts });
};
const pairs = (m: ReturnType<typeof layout>) => m.edges.map((e) => e.id).sort();
const ids = (m: ReturnType<typeof layout>) => m.nodes.map((n) => n.id).sort();
const op = (...lines: string[]) => ['On-premises corp.example.com', ...lines].join('\n');

describe('merging lines', () => {
  const text = op('Helpdesk: a', 'AdminPCs: b', 'Helpdesk can join AdminPCs', 'Helpdesk can take over AdminPCs', 'Helpdesk can manage AdminPCs');

  it('draws three rights as one line with a 3, coloured by the strongest', () => {
    const m = draw(text, { view: 'all' });
    expect(m.edges).toHaveLength(1);
    expect(m.edges[0]).toMatchObject({ label: '3 rights', colorKey: 'eOwn' });
    expect(renderModel(m, { labels: 'active' })).toContain('>3</text>');
  });

  it('counts only the rights whose colour is on', () => {
    const m = draw(text, { view: 'all', hidden: { all: ['eEdit'] } });
    expect(m.edges[0]).toMatchObject({ label: 'take over' });
  });

  it('keeps opposite directions apart', () => {
    expect(pairs(draw(op('A: x', 'B: y', 'A can manage B', 'B can manage A'), { view: 'all' }))).toEqual(['g:a->g:b', 'g:b->g:a']);
  });
});

describe('paths to critical', () => {
  const m = draw(ONPREM_PATHS_EXAMPLE, { view: 'paths' });

  it('draws the whole chain, including the hidden person it runs through', () => {
    expect(pairs(m)).toEqual(
      expect.arrayContaining(['g:helpdesk->u:tier0', 'u:tier0->p:lena-admin', 'p:lena-admin->g:domain admins', 'g:backup service->dom:'])
    );
  });

  it('leaves out what does not lead there', () => {
    expect(ids(m)).not.toContain('g:finance');
    expect(ids(m)).not.toContain('g:server team');
    // Finance and its folder, Server Team and ServersOU, and the password rules.
    expect(m.leftOut).toBe(5);
  });

  it('shows a box for every escalation the checks report, in every example', () => {
    for (const ex of EXAMPLES) {
      const { design } = parse(ex.text);
      const p = layout(design, { hidePeople: true, hidden: defaultHidden(), view: 'paths' });
      for (const f of runChecks(design)) if (f.id === 'PATH-1') expect(ids(p), `${ex.id}: ${f.message}`).toContain(f.nodeId);
    }
  });

  it('traces a box to the end of its path', () => {
    expect(pathsThrough(m, 'g:helpdesk').nodes.has('g:domain admins')).toBe(true);
  });

  it('shows everything, reads included, when nothing leads to a critical target', () => {
    const plain = draw(op('Finance: sara', 'Finance can read \\\\fs01\\finance'), { view: 'paths' });
    expect(plain.view).toBe('all');
    expect(pairs(plain)).toEqual(['g:finance->r:\\\\fs01\\finance']);
  });

  it('keeps every route, not only the shortest', () => {
    const two = draw(op('A: x', 'B: y', 'C: z', 'C is critical', 'A can manage C', 'A can manage B', 'B can manage C'), { view: 'paths' });
    expect(pairs(two)).toEqual(['g:a->g:b', 'g:a->g:c', 'g:b->g:c']);
  });

  it('survives a control loop', () => {
    const loop = draw(op('A: x', 'B: y', 'C: z', 'C is critical', 'A can manage B', 'B can manage A', 'B can manage C'), { view: 'paths' });
    expect(pairs(loop)).toEqual(['g:a->g:b', 'g:b->g:a', 'g:b->g:c']);
  });
});

describe('the toggles', () => {
  it('shows memberships that lead into a path, until they are switched off', () => {
    const text = op('F: s', 'A: x', 'C: z', 'C is critical', 'F can manage C', 'A is a member of F');
    expect(pairs(draw(text, { view: 'paths' }))).toEqual(['g:a->g:f', 'g:f->g:c']);
    const off = draw(text, { view: 'paths', hidden: { paths: ['eMember'] } });
    expect(pairs(off)).toEqual(['g:f->g:c']);
    expect(off.available).toContain('eMember');
  });

  it('only offers a toggle that would change something', () => {
    expect(draw(op('F: s', 'F can edit \\\\fs01\\b'), { view: 'all' }).available).toEqual(['eEdit']);
  });

  it('hiding a colour in "Everything" does not move the boxes', () => {
    const a = draw(INSECURE_EXAMPLE, { view: 'all', hidden: {} });
    const b = draw(INSECURE_EXAMPLE, { view: 'all', hidden: { all: ['eOwn', 'eAdmin'] } });
    expect(b.edges.length).toBeLessThan(a.edges.length);
    expect(b.nodes.map((n) => [n.id, n.x, n.y])).toEqual(a.nodes.map((n) => [n.id, n.x, n.y]));
  });

  it('draws a pinned box that the view would leave out', () => {
    expect(ids(draw(ONPREM_PATHS_EXAMPLE, { view: 'paths', focus: 'group:finance' }))).toContain('g:finance');
  });

  it("shows an open group's people with their lines, whatever the toggle says", () => {
    expect(pairs(draw(ONPREM_PATHS_EXAMPLE, { view: 'paths', openGroup: 'helpdesk' }))).toContain('p:dana->g:helpdesk');
  });
});

describe('folding an OU', () => {
  const m = draw(ONPREM_PATHS_EXAMPLE, { view: 'all', folded: ['tier0'] });

  it('becomes one box with a count, and its frame goes', () => {
    expect(m.nodes.find((n) => n.id === 'u:tier0')).toMatchObject({ folded: 'Tier0', sublabel: '2 groups · 2 people' });
    expect(m.frames.some((f) => f.id === 'Tier0')).toBe(false);
    expect(ids(m)).not.toContain('g:tier0 admins');
  });

  it('keeps the lines that cross its edge', () => {
    expect(pairs(m)).toEqual(expect.arrayContaining(['g:helpdesk->u:tier0', 'u:tier0->g:domain admins', 'u:tier0->dom:']));
  });

  it('keeps a path readable through it', () => {
    const p = draw(ONPREM_PATHS_EXAMPLE, { view: 'paths', folded: ['tier0'] });
    expect(pairs(p)).toEqual(expect.arrayContaining(['g:helpdesk->u:tier0', 'u:tier0->g:domain admins']));
  });

  it('carries the findings of what is inside', () => {
    expect(boxesFor(parse(ONPREM_PATHS_EXAMPLE).design, m, 'g:backup service')).toEqual(['u:tier0']);
  });

  it('gives every box a real position, folded or not, in every view and example', () => {
    for (const ex of EXAMPLES) {
      const { design } = parse(ex.text);
      for (const view of ['paths', 'all'] as const)
        for (const folded of [[], design.ous.map((o) => o.name)]) {
          const x = layout(design, { hidePeople: true, hidden: defaultHidden(), view, folded });
          expect(x.nodes.length).toBeGreaterThan(0);
          if (x.view === 'all') expect(x.leftOut).toBe(0);
          for (const n of x.nodes) expect(Number.isFinite(n.x + n.y + n.w), `${ex.id} ${view} ${n.id}`).toBe(true);
          for (const e of x.edges) expect(e.points.every((p) => Number.isFinite(p.x + p.y))).toBe(true);
        }
    }
  });
});
