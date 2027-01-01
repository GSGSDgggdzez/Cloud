import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { boxesFor, edgesTouching, layout, SMALL_GROUP } from '../../src/lib/layout/layout';
import { renderModel } from '../../src/lib/layout/svg';
import { EXAMPLES } from '../../src/lib/examples';

const text = [
  'On-premises corp.example.com',
  'Finance in Staff: sara, tom',
  'Helpdesk in IT: dana, sara',
  'Tier0: lena',
  'Finance can edit \\\\fs01\\finance',
  'Helpdesk can fully control Tier0',
  'lena can fully control Finance'
].join('\n');
const { design, errors } = parse(text);
const people = (m: ReturnType<typeof layout>) => m.nodes.filter((n) => n.kind === 'person').map((n) => n.id).sort();

describe('hiding people', () => {
  it('parses the fixture', () => expect(errors).toEqual([]));

  it('draws everyone unless asked to hide them', () => {
    expect(people(layout(design))).toEqual(['p:dana', 'p:lena', 'p:sara', 'p:tom']);
  });

  it('keeps only people who hold access directly, and the group says how many it has', () => {
    const m = layout(design, { hidePeople: true });
    expect(people(m)).toEqual(['p:lena']);
    expect(m.nodes.find((n) => n.id === 'g:finance')?.sublabel).toBe('2 people');
    expect(m.edges.some((e) => e.from === 'p:lena' && e.to === 'g:finance')).toBe(true);
  });

  it('shows the members of the open group, whatever its letter case', () => {
    expect(people(layout(design, { hidePeople: true, openGroup: 'finance' }))).toEqual(['p:lena', 'p:sara', 'p:tom']);
  });

  it('shows the people of a group of 5, and only the number of a group of 6', () => {
    const d = parse('Azure contoso.com\nFive: a1, a2, a3, a4, a5\nSix: b1, b2, b3, b4, b5, b6').design;
    const m = layout(d, { hidePeople: true, smallGroup: SMALL_GROUP });
    expect(people(m)).toEqual(['p:a1', 'p:a2', 'p:a3', 'p:a4', 'p:a5']);
    expect(m.nodes.find((n) => n.id === 'g:six')?.sublabel).toBe('6 people');
  });

  it('never loses an access line, in any example', () => {
    const access = (m: ReturnType<typeof layout>) => m.edges.flatMap((e) => e.items).filter((i) => i.rel !== 'member').length;
    for (const ex of EXAMPLES) {
      const d = parse(ex.text).design;
      const hidden = layout(d, { hidePeople: true });
      expect(access(hidden), ex.id).toBe(access(layout(d)));
      for (const n of hidden.nodes) expect(Number.isFinite(n.x) && Number.isFinite(n.y), `${ex.id} ${n.id}`).toBe(true);
    }
  });

  it("moves a hidden person's finding to their groups", () => {
    expect(boxesFor(design, layout(design, { hidePeople: true }), 'p:sara')).toEqual(['g:finance', 'g:helpdesk']);
    expect(boxesFor(design, layout(design), 'p:sara')).toEqual(['p:sara']);
  });
});

describe('labels and pinning', () => {
  const m = layout(design, { hidePeople: true });

  it('draws no connector labels until something is active', () => {
    expect(renderModel(m)).toContain('>full control<');
    expect(renderModel(m, { labels: 'active' })).not.toContain('>full control<');
  });

  it('labels only the lines of the pinned box and fades the rest', () => {
    const hl = edgesTouching(m, 'g:helpdesk');
    const svg = renderModel(m, { labels: 'active', pinned: true, highlightNodes: hl.nodes, highlightEdges: hl.edges });
    expect(svg).toContain('>full control<');
    expect(svg).not.toContain('>can edit<');
    expect(svg).toContain('<g opacity="0.04">');
  });
});
