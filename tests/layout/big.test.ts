import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { layout } from '../../src/lib/layout/layout';
import { layered } from '../../src/lib/layout/layered';
import { defaultHidden } from '../../src/lib/layout/view';
import { runChecks } from '../../src/lib/checks/rules';

/** A big on-premises design: nested groups in 40 OUs, with password-reset rights. */
function big(groups: number): string {
  const people = groups * 10;
  const lines = ['On-premises corp.example.com'];
  for (let i = 0; i < groups; i++) {
    const members = Array.from({ length: 20 }, (_, k) => `u${(i * 37 + k * 11) % people}`);
    lines.push(`G${i} in OU${i % 40}: ${members.join(', ')}`);
  }
  for (let i = 3; i < groups; i += 3) lines.push(`G${i} is a member of G${i >> 1}`);
  for (let i = 0; i < groups / 10; i++) lines.push(`G${i} can reset passwords in OU${i % 40}`);
  lines.push('Domain Admins: u1', 'G5 is a member of Domain Admins');
  return lines.join('\n');
}

type Rect = { x: number; y: number; w: number; h: number };
function overlaps(list: Rect[]): number {
  const sorted = [...list].sort((a, b) => a.x - b.x);
  let n = 0;
  sorted.forEach((a, i) => {
    for (let k = i + 1; k < sorted.length && sorted[k]!.x < a.x + a.w; k++) {
      const b = sorted[k]!;
      if (a.y < b.y + b.h && b.y < a.y + a.h) n++;
    }
  });
  return n;
}

describe('big designs', () => {
  const { design, errors } = parse(big(500));

  it('lays out 500 groups in every view (this used to crash or take 43 seconds)', () => {
    expect(errors).toEqual([]);
    for (const view of ['paths', 'all'] as const) {
      const start = performance.now();
      const model = layout(design, { hidePeople: true, hidden: defaultHidden(), view });
      expect(performance.now() - start).toBeLessThan(5000);
      expect(model.nodes.length).toBeGreaterThan(500);
      expect(model.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
      expect(overlaps(model.nodes)).toBe(0);
      expect(overlaps(model.frames)).toBe(0);
    }
  });

  it('breaks a long row of folded units into rows, so it stays readable', () => {
    const n = 40;
    const lines = ['On-premises', ...Array.from({ length: n }, (_, i) => `G${i} in OU${i}: u${i}`)];
    for (let i = 1; i < n; i++) lines.push(`G${i} is a member of G${i - 1}`);
    lines.push('Domain Admins: x', 'G0 is a member of Domain Admins');
    const chain = parse(lines.join('\n')).design;
    const model = layout(chain, { hidePeople: true, hidden: defaultHidden(), view: 'all', folded: chain.ous.map((o) => o.name.toLowerCase()) });
    expect(model.nodes).toHaveLength(n + 1);
    expect(overlaps(model.nodes)).toBe(0);
    expect(model.width / model.height).toBeLessThan(5);
  });

  it('checks 500 groups quickly', () => {
    const start = performance.now();
    expect(runChecks(design).length).toBeGreaterThan(500);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('the fast layout', () => {
  const box = (id: string, cluster?: string) => ({ id, w: 100, h: 50, cluster });

  it('puts whoever controls something to its left', () => {
    const at = layered(['a', 'b', 'c'].map((id) => box(id)), [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
    expect(at.get('a')!.x).toBeLessThan(at.get('b')!.x);
    expect(at.get('b')!.x).toBeLessThan(at.get('c')!.x);
  });

  it('copes with loops, self lines, unknown boxes and nothing at all', () => {
    const at = layered([box('a'), box('b')], [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
      { from: 'a', to: 'a' },
      { from: 'a', to: 'gone' }
    ]);
    expect(at.size).toBe(2);
    expect(at.get('a')!.x).not.toBe(at.get('b')!.x);
    expect(layered([], []).size).toBe(0);
  });

  it('follows a chain of 20,000 groups without running out of stack', () => {
    const boxes = Array.from({ length: 20000 }, (_, i) => box(`n${i}`));
    const at = layered(boxes, boxes.slice(1).map((b, i) => ({ from: `n${i}`, to: b.id })));
    expect(at.get('n19999')!.x).toBeGreaterThan(at.get('n0')!.x);
  });
});
