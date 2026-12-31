import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { layout } from '../../src/lib/layout/layout';
import { boxLines, edgeAt, edgeLines, followLines, pathLines, type LineMark } from '../../src/lib/layout/lines';
import { graphOf, pathsToCritical } from '../../src/lib/graph';
import { EXAMPLES } from '../../src/lib/examples';

const read = (...lines: string[]) => {
  const { design, errors } = parse(lines.join('\n'));
  expect(errors).toEqual([]);
  return design;
};
const main = (m: LineMark[]) => m.filter((x) => x.main).map((x) => x.line);
const links = (m: LineMark[]) => m.filter((x) => !x.main).map((x) => x.line);

describe('the lines behind a box, on Azure', () => {
  const d = read(
    'Azure contoso.com', // 1
    'Finance: sara, tom', // 2
    'Finance Team: mia', // 3
    'Finance: lee', // 4
    'files is storage', // 5
    'files blocks public access', // 6
    'files requires secure transfer', // 7
    'Finance can read files', // 8
    'Finance Team can edit files', // 9
    'Finance must use MFA', // 10
    'Finance act as Security Reader', // 11
    'sara is Sara Peeters', // 12
    'Finance is critical', // 13
    'prod is a resource group', // 14
    'prod has a monthly budget of $500', // 15
    'lock prod from deletion', // 16
    'tag prod owner=IT', // 17
    'tag prod team=Ops' // 18
  );

  it('finds every line about a group, and not those of a group with a longer name', () => {
    const m = boxLines(d, 'g:finance');
    expect(main(m)).toEqual([2, 4, 10, 13]);
    expect(links(m)).toEqual([8, 11]);
  });
  it('gives a line the colour of its right', () => {
    expect(boxLines(d, 'g:finance').find((m) => m.line === 8)?.color).toBe('eRead');
    expect(boxLines(d, 'g:finance team').find((m) => m.line === 9)?.color).toBe('eEdit');
  });
  it('finds the settings of a resource', () => {
    expect(main(boxLines(d, 'r:files'))).toEqual([5, 6, 7]);
    expect(links(boxLines(d, 'r:files'))).toEqual([8, 9]);
    expect(main(boxLines(d, 'r:prod'))).toEqual([14, 15, 16, 17, 18]);
  });
  it('finds a person where they are really named', () => {
    expect(main(boxLines(d, 'p:sara'))).toEqual([2, 12]);
    expect(main(boxLines(d, 'p:lee'))).toEqual([4]);
  });
  it('finds who holds a role', () => {
    expect(links(boxLines(d, 'a:security reader'))).toEqual([11]);
  });
  it('points a membership at the line that adds the person', () => {
    const e = layout(d).edges.find((x) => x.id === 'p:lee->g:finance')!;
    expect(edgeLines(e)).toEqual([{ line: 4, color: 'eMember', main: true }]);
  });
});

describe('the lines behind a box, on-premises', () => {
  const d = read(
    '// a note', // 1
    'On-premises corp.example.com', // 2
    'Helpdesk: a', // 3
    'Admins in Tier0: b', // 4
    'Admins must be protected users', // 5
    'Tier0 must lock screen after 10 minutes', // 6
    'Helpdesk can create people in Tier0', // 7
    'Helpdesk can join Admins', // 8
    'Helpdesk can manage Admins', // 9
    'a is in Tier0', // 10
    'Passwords must have 14 characters', // 11
    'Admins can copy all passwords of the domain' // 12
  );
  it('finds the lines of a unit, the domain and the password rules', () => {
    expect(main(boxLines(d, 'u:tier0'))).toEqual([4, 6]);
    expect(links(boxLines(d, 'u:tier0'))).toEqual([7, 10]);
    expect(main(boxLines(d, 'dom:'))).toEqual([2]);
    expect(links(boxLines(d, 'dom:'))).toEqual([12]);
    expect(main(boxLines(d, 'pw'))).toEqual([11]);
  });
  it('finds every right on a merged line', () => {
    const e = layout(d).edges.find((x) => x.id === 'g:helpdesk->g:admins')!;
    expect(edgeLines(e).map((m) => m.line)).toEqual([8, 9]);
  });
  it('finds the lines of a chain', () => {
    const [first] = pathsToCritical(graphOf(d), 'group:helpdesk');
    expect(first).toBeDefined();
    expect(pathLines(first!.path).map((m) => m.line)).toEqual([...new Set(first!.path.map((e) => e.line))].sort((a, b) => a - b));
  });
});

it('finds real, written lines for every box and line in every example', () => {
  for (const ex of EXAMPLES) {
    const { design } = parse(ex.text);
    const text = ex.text.split('\n');
    const m = layout(design);
    for (const marks of [...m.nodes.map((n) => boxLines(design, n.id)), ...m.edges.map(edgeLines)]) {
      expect(marks.length, ex.id).toBeGreaterThan(0);
      for (const { line } of marks) expect(text[line - 1]?.replace(/\/\/.*/, '').trim(), ex.id).toBeTruthy();
    }
    for (const n of m.nodes) {
      if (n.id === 'pw' || n.id === 'dom:') continue;
      // Each one names the box, except a rule for everyone.
      for (const { line } of boxLines(design, n.id)) {
        expect(text[line - 1]!.toLowerCase(), `${ex.id} ${n.id}`).toMatch(new RegExp(`everyone|${n.label.toLowerCase().replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
      }
    }
  }
});

describe('while the text has errors', () => {
  const mark = (line: number): LineMark => ({ line, color: 'group', main: true });
  it('follows lines that moved and drops the ones that changed', () => {
    const marks = [mark(1), mark(2), mark(3)];
    expect(followLines(marks, 'a\nb\nc', 'a\noops\nb\nc').map((m) => m.line)).toEqual([1, 3, 4]);
    expect(followLines(marks, 'a\nb\nc', 'a\nb?\nc').map((m) => m.line)).toEqual([1, 3]);
    expect(followLines(marks, 'a\nb\nc', 'a\nc').map((m) => m.line)).toEqual([1, 2]);
    expect(followLines(marks, 'a\nb\nc', 'x\na!\nb\nc!').map((m) => m.line)).toEqual([3]);
    expect(followLines([mark(2), mark(3)], 'a\nb\nb\nc', 'x\nb\ny').map((m) => m.line)).toEqual([]);
    expect(followLines(marks, 'a\na\na', 'a\na').map((m) => m.line)).toEqual([1, 2]);
  });
});

describe('pointing at a line on the map', () => {
  const m = layout(read('Azure', 'A: x', 'B: y', 'f is storage', 'A can read f', 'B can edit f'));
  it('finds the closest one, and nothing when the mouse is away from all', () => {
    for (const e of m.edges) expect(edgeAt(m, e.labelX, e.labelY + 2, 7)?.id).toBe(e.id);
    expect(edgeAt(m, -50, -50, 7)).toBeNull();
  });
});
