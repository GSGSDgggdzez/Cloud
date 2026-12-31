import { describe, expect, it } from 'vitest';
import { runChecks } from '../../src/lib/checks/rules';
import { parse } from '../../src/lib/lang';

const HEAD = 'On-premises corp.example.com\n';
const messages = (text: string, id: string) => {
  const { design, errors } = parse(HEAD + text);
  expect(errors).toEqual([]);
  return runChecks(design)
    .filter((f) => f.id === id)
    .map((f) => f.message);
};

describe('a right over a unit reaches only its own kind of thing', () => {
  const base = 'Vip in Staff: boss\nVip is critical\nDesk in Lab: dana\n';

  it('a password reset reaches the people, and so their groups', () => {
    expect(messages(base + 'Desk can reset passwords in Staff', 'PATH-1')).toEqual(['Desk can take control of Vip']);
  });
  it('managing groups reaches the groups, not the people elsewhere', () => {
    expect(messages(base + 'Desk can manage groups in Staff', 'PATH-1')).toEqual(['Desk can take control of Vip']);
    expect(messages('Vip in Top: x\nboss is in Staff\nVip: boss\nVip is critical\nDesk in Lab: dana\nDesk can manage groups in Staff', 'PATH-1')).toEqual([]);
  });
  it("creating accounts or using computers does not open the people, even when another team's right does", () => {
    const other = 'Vip2 in Top: root\nLead in Top: lee\nLead can reset passwords in Staff\n';
    for (const right of ['can create people in', 'can remote into computers in', 'can administer computers in']) {
      expect(messages(`${base}${other}Desk ${right} Staff`, 'PATH-1'), right).toEqual(['Lead can take control of Vip']);
    }
  });
});

describe('who can take over a group', () => {
  it('names the team that holds the right, never the unit', () => {
    const text = 'Pupils in School: p1\nPupils can read \\\\fs01\\info\nSync in Tier1: svc\nSync can manage groups in School';
    expect(messages(text, 'CTRL-1')).toEqual(['Pupils can be taken over by Sync']);
  });
});

describe('a group without a role', () => {
  it('counts a right over something, and being a built-in admin group, as a use', () => {
    const text = 'Desk in Tier2: dana\nDesk can reset passwords in Staff\nDomain Admins: root\nIdle: ivan';
    const found = messages(text, 'GEN-1');
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('Idle');
  });
});
