import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, type Target } from '../../src/lib/lang';
import { RIGHTS } from '../../src/lib/lang/rights';
import { CHECK_DOCS, SENTENCES, START_EXAMPLE } from '../../src/lib/docs/content';

const SETUP: Record<Target, string> = {
  azure: 'Azure contoso.com\nFinance: sara, tom\nHelpdesk: dana\nIT: lena\nSales in Staff: mia\nfinance-files is storage\nprod-rg is a resource group',
  onprem: 'On-premises corp.example.com\nFinance: sara, tom\nHelpdesk: dana\nIT: lena\nSales in Staff: mia'
};
const errorsOf = (target: Target, line: string) => parse(`${SETUP[target]}\n${line}`).errors.map((e) => e.message);

describe('the docs match the app', () => {
  for (const g of SENTENCES) {
    for (const target of g.target === 'both' ? (['azure', 'onprem'] as const) : [g.target]) {
      it.each(g.rows.map((r) => r.line))(`${target}: %s`, (line) => {
        expect(errorsOf(target, line)).toEqual([]);
      });
    }
  }

  it('has a working first example', () => {
    expect(parse(START_EXAMPLE).errors).toEqual([]);
  });

  it('shows every access right as a sentence the app understands', () => {
    for (const r of RIGHTS) {
      // On Azure only a person can own a group; the page says so under the table.
      const from = r.id === 'az-owns' ? 'dana' : 'Helpdesk';
      expect(errorsOf(r.target, r.line(from, r.toKind === 'group' ? 'Sales' : 'Staff')), r.id).toEqual([]);
    }
  });

  it('lists every check, with the right level', () => {
    const source = readFileSync('src/lib/checks/rules.ts', 'utf8');
    const real = new Map<string, string>();
    for (const m of source.matchAll(/id: '([A-Z]+-\d+)',\s*severity: '(\w+)'/g)) real.set(m[1]!, m[2]!);
    for (const m of source.matchAll(/'(AD-\d+)',\s*'(high|medium|low)',/g)) real.set(m[1]!, m[2]!);
    expect(real.size).toBeGreaterThan(30);
    expect(Object.fromEntries(CHECK_DOCS.map((c) => [c.id, c.severity]))).toEqual(Object.fromEntries(real));
  });
});
