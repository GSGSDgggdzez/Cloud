import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import type { RightId } from '../../src/lib/lang/design';

function parseOk(text: string) {
  const { design, errors } = parse(text);
  expect(errors, errors.map((e) => `${e.line}:${e.col} ${e.message}`).join('\n')).toHaveLength(0);
  return design;
}
function errs(text: string) {
  return parse(text).errors;
}

const ONPREM_HEAD = 'On-premises corp.example.com\nHelpdesk: tom\nSales: amy\nIT: bob\n';
const AZURE_HEAD = 'Azure contoso.com\nHelpdesk: tom\nDeploy: mia\nEng: noah\n';

describe('step 1 — on-premises catalogue sentences all parse', () => {
  const cases: Array<[string, RightId]> = [
    ['Helpdesk is a member of IT', 'member-of'],
    ['Helpdesk can add members to Sales', 'add-members'],
    ['Helpdesk can join Sales', 'self-join'],
    ['Helpdesk can manage Sales', 'generic-write'],
    ['Helpdesk can fully control Sales', 'generic-all'],
    ['Helpdesk can change rights on Sales', 'write-dacl'],
    ['Helpdesk can take over Sales', 'write-owner'],
    ['Helpdesk can own Sales', 'owns'],
    ['Helpdesk can reset passwords in Staff', 'force-change-password'],
    ['Helpdesk can create people in Staff', 'create-child-user'],
    ['Helpdesk can read local admin passwords in Workstations', 'read-laps'],
    ['Helpdesk can administer computers in Workstations', 'admin-to'],
    ['Helpdesk can remote into computers in Workstations', 'can-rdp'],
    ['Helpdesk can run PowerShell on computers in Servers', 'can-psremote'],
    ['Helpdesk can edit policies on Workstations', 'edit-gpo'],
    ['Helpdesk can copy all passwords of the domain', 'dcsync']
  ];

  for (const [line, id] of cases) {
    it(`"${line}" → ${id}`, () => {
      const d = parseOk(ONPREM_HEAD + line);
      const r = d.rights.find((x) => x.id === id);
      expect(r, `no ${id} right produced`).toBeTruthy();
      expect(r!.from).toBe('Helpdesk');
    });
  }
});

describe('step 1 — Azure catalogue sentences all parse', () => {
  it('is a member of → az-member-of', () => {
    const d = parseOk(AZURE_HEAD + 'Helpdesk is a member of Deploy');
    expect(d.rights.some((r) => r.id === 'az-member-of' && r.to === 'Deploy')).toBe(true);
  });
  it('a person can own a group → az-owns', () => {
    const d = parseOk(AZURE_HEAD + 'noah can own Deploy');
    const r = d.rights.find((x) => x.id === 'az-owns');
    expect(r).toBeTruthy();
    expect(r!.from).toBe('noah');
    expect(r!.to).toBe('Deploy');
  });
  it('reset passwords in → az-reset-password on an administrative unit', () => {
    const d = parseOk(AZURE_HEAD + 'Helpdesk can reset passwords in Staff');
    const r = d.rights.find((x) => x.id === 'az-reset-password');
    expect(r).toBeTruthy();
    expect(r!.toKind).toBe('unit');
    expect(d.ous.some((o) => o.name === 'Staff')).toBe(true);
  });
  it('manage groups in → az-add-members scoped to the unit', () => {
    const d = parseOk(AZURE_HEAD + 'Helpdesk can manage groups in Staff');
    const r = d.rights.find((x) => x.id === 'az-add-members');
    expect(r).toBeTruthy();
    expect(r!.toKind).toBe('unit');
    expect(r!.onGroups).toBe(true);
  });
});

describe('step 1 — new language rules', () => {
  it('"X is critical" is recorded', () => {
    const d = parseOk('Azure contoso.com\nDeploy: mia\nprod-rg is a resource group\nprod-rg is critical');
    expect(d.critical.some((c) => c.name === 'prod-rg')).toBe(true);
  });

  it('a person may sit on the left of "can"', () => {
    const d = parseOk(AZURE_HEAD + 'noah can own Deploy');
    expect(d.rights.some((r) => r.from === 'noah')).toBe(true);
  });

  it('a person may sit on the left of "act as"', () => {
    const d = parseOk(AZURE_HEAD + 'noah act as Reader');
    expect(d.adminRoles.some((a) => a.group === 'noah' && a.role === 'Reader')).toBe(true);
  });

  it('the groups-in-a-unit form targets a unit, not a group', () => {
    const d = parseOk(ONPREM_HEAD + 'Helpdesk can manage groups in Staff');
    const r = d.rights.find((x) => x.id === 'generic-write');
    expect(r!.toKind).toBe('unit');
    expect(r!.onGroups).toBe(true);
    expect(d.ous.some((o) => o.name === 'Staff')).toBe(true);
  });

  it('Azure "Group in Unit:" creates an administrative unit', () => {
    const d = parseOk('Azure contoso.com\nFinance in Staff: sara, tom');
    expect(d.ous.some((o) => o.name === 'Staff')).toBe(true);
    expect(d.groups.find((g) => g.name === 'Finance')!.ou).toBe('Staff');
  });
});

describe('step 1 — "can own" stays correct for resources', () => {
  it('owning an Azure resource is still a grant, not an ownership edge', () => {
    const d = parseOk('Azure contoso.com\nAdmins: alice\nsub1 is a subscription\nAdmins can own sub1');
    expect(d.grants.some((g) => g.group === 'Admins' && g.resource === 'sub1' && g.access === 'own')).toBe(true);
    expect(d.rights.some((r) => r.id === 'owns' || r.id === 'az-owns')).toBe(false);
  });
  it('owning a folder on-premises is still a grant', () => {
    const d = parseOk('On-premises corp.example.com\nStaff: amy\nStaff can own \\\\fs01\\share');
    expect(d.grants.some((g) => g.access === 'own' && g.resource === '\\\\fs01\\share')).toBe(true);
  });
});

describe('step 1 — wrong combinations explain themselves', () => {
  it('password rights on a group are refused with a reason', () => {
    const e = errs(ONPREM_HEAD + 'Helpdesk can reset passwords of Sales');
    expect(e.some((x) => x.message.includes('not on a group'))).toBe(true);
  });

  it('on Azure a group cannot own a group', () => {
    const e = errs('Azure contoso.com\nFinance: sara\nDeploy: mia\nFinance can own Deploy');
    expect(e.some((x) => x.message.includes('only a person or an app can own a group'))).toBe(true);
  });

  it('on Azure a group cannot nest inside a role-assignable group', () => {
    const e = errs(
      'Azure contoso.com\nAdmins: alice\nSubteam: bob\nAdmins act as Global Administrator\nSubteam is a member of Admins'
    );
    expect(e.some((x) => x.message.includes('does not allow a group inside Admins'))).toBe(true);
  });

  it('a member-of pointing at a non-group is refused', () => {
    const e = errs(ONPREM_HEAD + 'Helpdesk is a member of nobody-here');
    expect(e.some((x) => x.message.includes('no group called nobody-here'))).toBe(true);
  });

  it('a right whose subject does not exist is refused', () => {
    const e = errs(ONPREM_HEAD + 'Ghost can manage Sales');
    expect(e.some((x) => x.message.includes('no group or person called Ghost'))).toBe(true);
  });
});

describe('step 1 — the worked examples parse cleanly', () => {
  it('Azure access-map example', () => {
    const d = parseOk(
      [
        'Azure northwind.com',
        'Engineering: raj, noah',
        'Deploy: mia',
        'prod-rg is a resource group',
        'prod-rg is critical',
        'noah can own Deploy',
        'Deploy act as Owner on prod-rg'
      ].join('\n')
    );
    expect(d.rights.some((r) => r.id === 'az-owns' && r.from === 'noah' && r.to === 'Deploy')).toBe(true);
    expect(d.adminRoles.some((a) => a.group === 'Deploy' && a.role === 'Owner' && a.scope === 'prod-rg')).toBe(true);
    expect(d.critical.some((c) => c.name === 'prod-rg')).toBe(true);
  });

  it('on-premises access-map example', () => {
    const d = parseOk(
      [
        'On-premises corp.example.com',
        'Helpdesk: tom',
        'Sync Team: svc',
        'Tier0: alice',
        'Helpdesk can reset passwords in Staff',
        'Sync Team can copy all passwords of the domain',
        'Helpdesk is a member of Tier0',
        'Tier0 is critical'
      ].join('\n')
    );
    expect(d.rights.some((r) => r.id === 'force-change-password')).toBe(true);
    expect(d.rights.some((r) => r.id === 'dcsync' && r.from === 'Sync Team')).toBe(true);
    expect(d.rights.some((r) => r.id === 'member-of' && r.from === 'Helpdesk' && r.to === 'Tier0')).toBe(true);
    expect(d.critical.some((c) => c.name === 'Tier0')).toBe(true);
  });
});
