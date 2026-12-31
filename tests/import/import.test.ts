import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertExport, openExport, type ImportResult } from '../../src/lib/import';
import { parse } from '../../src/lib/lang';
import { runChecks } from '../../src/lib/checks/rules';
import { azureScript } from '../../src/lib/generate/azure';
import { onpremScript } from '../../src/lib/generate/onprem';
import { D, GUID, RIGHTS, ace, ad, bytes, entra, group, person, unit } from './fixtures';

const run = (file: unknown, anonymize = false): ImportResult => convertExport(openExport(bytes(file)), anonymize);
const lines = (r: ImportResult) => r.text.split('\n').filter((l) => l !== '' && !l.startsWith('//'));
const said = (r: ImportResult) => r.report.unsupported.map((u) => u.text).join('\n');
const noted = (r: ImportResult) => r.report.notes.join('\n');

describe('reading the file', () => {
  const ok = ad({ groups: [group(1101, 'Sales')] });

  it('refuses anything that is not an export, with a readable message', () => {
    expect(() => openExport(bytes('hello'))).toThrow(/not valid JSON/);
    expect(() => openExport(bytes('null'))).toThrow(/not an export/);
    expect(() => openExport(bytes({ format: 'other' }))).toThrow(/not an export/);
    expect(() => openExport(bytes({ ...ok, version: 2 }))).toThrow(/different version/);
    expect(() => openExport(bytes({ ...ok, source: 'x' }))).toThrow(/does not say/);
    expect(() => openExport(bytes(ad()))).toThrow(/nothing to import/);
  });

  it('reads UTF-8 with a BOM and the UTF-16 that Windows PowerShell writes', () => {
    const text = JSON.stringify(ad({ groups: [group(1101, 'Équipe')] }));
    const utf16 = new Uint8Array(2 + text.length * 2);
    utf16.set([0xff, 0xfe]);
    [...text].forEach((c, i) => utf16.set([c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8], 2 + i * 2));
    for (const buf of [bytes('\ufeff' + text), utf16.buffer as ArrayBuffer]) {
      expect(lines(convertExport(openExport(buf), false))).toContain('Equipe:');
    }
  });

  it('accepts lists that PowerShell turned into one item or null', () => {
    const r = run(ad({ groups: group(1101, 'Sales'), people: person(1201, 'sara', { memberOf: `${D}-1101` }), units: null, others: null, domainAcl: null }));
    expect(lines(r)).toContain('Sales: sara');
  });

  it('ignores wrong types, unknown fields and repeated ids', () => {
    const r = run(ad({ groups: [group(1101, 'Sales', { password: 'x', acl: 'no', memberOf: [5, null, {}] }), group(1101, 'Again'), 7, null, { name: 'no id' }] }));
    expect(lines(r)).toEqual(['On-premises corp.example.com', 'This setup was imported', 'Sales:']);
    expect(r.text).not.toContain('password');
  });

  it('drops a domain that is not a domain', () => {
    expect(lines(run(ad({ domain: 'a.b\nx is critical', groups: [group(1101, 'Sales')] })))[0]).toBe('On-premises');
  });
});

describe('names', () => {
  const named = (...names: string[]) => lines(run(ad({ groups: names.map((n, i) => group(1101 + i, n)) }))).slice(2).map((l) => l.slice(0, -1));

  it('rewrites characters the text cannot hold', () => {
    expect(named('R&D')).toEqual(['R and D']);
    expect(named('Finance/HR')).toEqual(['Finance-HR']);
    expect(named('Vertriebsbüro (Köln)')).toEqual(['Vertriebsburo Koln']);
    expect(named("O'Brien Team")).toEqual(['OBrien Team']);
    expect(named('Отдел продаж')).toEqual(['Group 1']);
    expect(named('x'.repeat(200))[0]).toHaveLength(64);
  });

  it('keeps words the language uses from changing the meaning of a line', () => {
    for (const n of ['Log in Users', 'Users on Leave', 'Lock Team', 'Tag', 'Azure Admins', 'On-premises Admins', 'Blocks Team', 'Team Has Access', 'Everyone', 'Passwords', 'the domain', 'can', 'is in is in']) {
      const r = run(ad({ groups: [group(1101, n, { unit: 'u' }), group(1102, 'Sales', { acl: [ace(`${D}-1101`, RIGHTS.genericAll)] })], units: [unit('u', n)], people: [person(1201, 'sara', { memberOf: [`${D}-1101`], unit: 'u' })] }));
      const { design, errors } = parse(r.text);
      expect(errors, n).toEqual([]);
      expect(design.groups, n).toHaveLength(2);
      expect(design.rights, n).toHaveLength(1);
      expect(said(r)).not.toContain('Left out');
      expect(r.report.renamed.length, n).toBeGreaterThan(0);
    }
  });

  it('gives every group its own name, and never merges a group with a person', () => {
    const r = run(ad({ groups: [group(1101, 'Sales'), group(1102, 'SALES'), group(1103, 'Sal*es'), group(1104, 'Sal/es'), group(1105, 'tom')], people: [person(1201, 'tom')] }));
    const { design } = parse(r.text);
    expect(design.groups).toHaveLength(5);
    expect(design.people.map((p) => p.name)).toEqual(['tom2']);
  });

  it('cannot be used to smuggle a line into the design or code into the script', () => {
    const evil = "Sales'); Remove-Item C:\\ -Recurse #\nmallory can copy all passwords of the domain // $(calc) `u{0022}";
    const r = run(ad({ groups: [group(1101, evil)], people: [person(1201, evil, { memberOf: [`${D}-1101`] })], units: [unit('u', evil)] }));
    const { design } = parse(r.text);
    expect(design.rights).toEqual([]);
    expect(design.groups).toHaveLength(1);
    expect(design.groups[0]!.name).toMatch(/^[A-Za-z0-9 ._-]{1,64}$/);
    expect(design.people[0]!.name).toMatch(/^[A-Za-z0-9._-]{1,20}$/);
  });

  it('only lets the real admin groups carry their name, also when Windows is not in English', () => {
    const r = run(ad({ groups: [group(1101, 'Domain Admins'), group(512, 'Domänen-Admins')], people: [person(1201, 'sara', { memberOf: [`${D}-512`] })] }));
    expect(lines(r)).toContain('Domain Admins: sara');
    expect(lines(r)).toContain('Domain Admins group:');
  });
});

describe('Active Directory rights', () => {
  const helpdesk = `${D}-1101`;
  const base = (more: Record<string, unknown>) =>
    ad({ groups: [group(1101, 'Helpdesk'), group(1102, 'Sales', { unit: 'u', ...more })], units: [unit('u', 'Staff')], people: [person(1201, 'sara', { unit: 'u' })] });
  const onSales = (...acl: unknown[]) => lines(run(base({ acl }))).filter((l) => l.startsWith('Helpdesk can'));

  it('translates each permission to its own sentence', () => {
    expect(onSales(ace(helpdesk, RIGHTS.genericAll))).toEqual(['Helpdesk can fully control Sales']);
    expect(onSales(ace(helpdesk, RIGHTS.genericWrite))).toEqual(['Helpdesk can manage Sales']);
    expect(onSales(ace(helpdesk, RIGHTS.writeProperty, { object: GUID.member }))).toEqual(['Helpdesk can add members to Sales']);
    expect(onSales(ace(helpdesk, RIGHTS.self, { object: GUID.member }))).toEqual(['Helpdesk can join Sales']);
    expect(onSales(ace(helpdesk, RIGHTS.writeDacl))).toEqual(['Helpdesk can change rights on Sales']);
    expect(onSales(ace(helpdesk, RIGHTS.writeOwner))).toEqual(['Helpdesk can take over Sales']);
  });

  it('writes no right for reading, for narrow rights, for deny rules or for rights meant for something else', () => {
    expect(onSales(ace(helpdesk, 131092))).toEqual([]); // generic read
    expect(onSales(ace(helpdesk, RIGHTS.writeProperty, { object: 'bf967950-0de6-11d0-a285-00aa003049e2' }))).toEqual([]);
    expect(onSales(ace(helpdesk, RIGHTS.genericAll, { deny: true }))).toEqual([]);
    expect(onSales(ace(helpdesk, RIGHTS.genericAll, { inherit: 2 }))).toEqual([]); // only for children
    expect(onSales(ace(helpdesk, RIGHTS.genericAll, { forClass: GUID.user, inherit: 1 }))).toEqual([]);
  });

  it('reports narrow rights and deny rules instead of hiding them', () => {
    const r = run(base({ acl: [ace(helpdesk, RIGHTS.writeProperty, { object: 'bf967950-0de6-11d0-a285-00aa003049e2' }), ace(helpdesk, RIGHTS.genericAll, { deny: true })] }));
    expect(said(r)).toMatch(/1 narrow right/);
    expect(said(r)).toMatch(/1 "deny" rule/);
  });

  it('writes owners, but not the built-in administrators who own everything', () => {
    expect(onSales()).toEqual([]);
    expect(lines(run(base({ owner: helpdesk })))).toContain('Helpdesk can own Sales');
  });

  it('warns loudly when everyone holds a right the text cannot express', () => {
    const r = run(base({ acl: [ace('S-1-1-0', RIGHTS.genericAll)] }));
    expect(r.report.unsupported[0]).toMatchObject({ level: 'warn' });
    expect(said(r)).toContain('Everyone can fully control Sales');
  });

  const ou = (acl: unknown[], more: Record<string, unknown> = {}) =>
    ad({
      groups: [group(1101, 'Helpdesk'), group(1102, 'Sales', { unit: 'u' }), group(1103, 'Support', { unit: 'u', ...more }), group(512, 'Domain Admins')],
      units: [unit('u', 'Staff', { acl })],
      people: [person(1201, 'sara', { unit: 'u' }), person(1202, 'boss', { unit: 'u', memberOf: [`${D}-512`] })]
    });

  it('says a right on an OU once when it reaches every group in it', () => {
    const l = lines(run(ou([ace(helpdesk, RIGHTS.genericAll, { inherit: 1, forClass: GUID.group })])));
    expect(l).toContain('Helpdesk can fully control groups in Staff');
    expect(l).not.toContain('Helpdesk can fully control Sales');
    expect(l.join()).not.toContain('reset passwords');
  });

  it('names the groups one by one when some have inheritance switched off', () => {
    const l = lines(run(ou([ace(helpdesk, RIGHTS.genericAll, { inherit: 1, forClass: GUID.group })], { protected: true })));
    expect(l).toContain('Helpdesk can fully control Sales');
    expect(l.join()).not.toContain('groups in Staff');
    expect(l).not.toContain('Helpdesk can fully control Support');
  });

  it('reads password resets and new accounts from the OU', () => {
    const reset = lines(run(ou([ace(helpdesk, RIGHTS.extended, { object: GUID.reset, inherit: 2, forClass: GUID.user })])));
    expect(reset).toContain('Helpdesk can reset passwords in Staff');
    const create = lines(run(ou([ace(helpdesk, RIGHTS.createChild, { object: GUID.user, inherit: 1 })])));
    expect(create).toContain('Helpdesk can create people in Staff');
    expect(create.join()).not.toContain('reset passwords');
  });

  it('does not show a path to admins that Windows protects from OU rights', () => {
    const r = run(ou([ace(helpdesk, RIGHTS.extended, { object: GUID.reset, inherit: 2, forClass: GUID.user })]));
    expect(parse(r.text).design.people.map((p) => [p.name, p.ou])).toEqual(expect.arrayContaining([['boss', undefined], ['sara', 'Staff']]));
    expect(noted(r)).toMatch(/1 admin account is written as "in no unit"/);
    expect(runChecks(parse(r.text).design).filter((f) => f.id === 'PATH-1')).toEqual([]);
  });

  it('needs both replication rights before it says someone can copy all passwords', () => {
    const top = (...domainAcl: unknown[]) => lines(run({ ...base({}), domainAcl }));
    const line = 'Helpdesk can copy all passwords of the domain';
    expect(top(ace(helpdesk, RIGHTS.extended, { object: GUID.changes }))).not.toContain(line);
    expect(top(ace(helpdesk, RIGHTS.extended, { object: GUID.changes }), ace(helpdesk, RIGHTS.extended, { object: GUID.changesAll }))).toContain(line);
    expect(top(ace(helpdesk, RIGHTS.extended))).toContain(line);
  });

  it('does not trust the Domain Admins of another domain', () => {
    const r = run(base({ acl: [ace('S-1-5-21-9-9-9-512', RIGHTS.genericAll), ace(`${D}-512`, RIGHTS.genericAll)] }));
    expect(said(r)).toContain('S-1-5-21-9-9-9-512');
    expect(said(r)).not.toContain(`${D}-512`);
  });
});

describe('Active Directory groups and people', () => {
  it('puts people in the OU they are really in', () => {
    const r = run(
      ad({
        units: [unit('a', 'Staff'), unit('b', 'Groups')],
        groups: [group(1101, 'Sales', { unit: 'b' }), group(1102, 'Local', { unit: 'a' })],
        people: [
          person(1201, 'sara', { unit: 'a', memberOf: [`${D}-1101`] }),
          person(1202, 'tom', { unit: 'a', memberOf: [`${D}-1102`] }),
          person(1203, 'alone', { unit: 'a' }),
          person(1204, 'nowhere')
        ]
      })
    );
    const { design } = parse(r.text);
    expect(Object.fromEntries(design.people.map((p) => [p.name, p.ou]))).toEqual({ sara: 'Staff', tom: 'Staff', alone: 'Staff', nowhere: undefined });
    expect(r.text).not.toMatch(/tom.*(is|are) in/);
  });

  it('keeps OUs with the same name apart', () => {
    const r = run(ad({ units: [unit('a', 'Paris'), unit('b', 'Rome'), unit('c', 'Users', { parent: 'a' }), unit('d', 'Users', { parent: 'b' })], people: [person(1201, 'p', { unit: 'c' }), person(1202, 'q', { unit: 'd' })] }));
    const { design } = parse(r.text);
    expect(design.people.map((p) => p.ou)).toEqual(['Users', 'Rome - Users']);
  });

  it('leaves out Domain Users unless it holds a right, then it means everyone', () => {
    const people = [person(1201, 'sara'), person(1202, 'tom')];
    const quiet = run(ad({ groups: [group(513, 'Domain Users'), group(1101, 'Sales')], people }));
    expect(quiet.text).not.toContain('Domain Users');
    expect(noted(quiet)).toContain('Domain Users');
    const loud = run(ad({ groups: [group(513, 'Domain Users'), group(1101, 'Sales', { acl: [ace(`${D}-513`, RIGHTS.genericAll)] })], people }));
    expect(lines(loud)).toContain('Domain Users: sara, tom');
    expect(lines(loud)).toContain('Domain Users can fully control Sales');
  });

  it('adds the primary group, which Windows leaves out of the member list', () => {
    expect(lines(run(ad({ groups: [group(1101, 'Sales')], people: [person(1201, 'sara', { primary: 1101 })] })))).toContain('Sales: sara');
  });

  it('leaves out empty built-in groups and the rights of an empty Account Operators', () => {
    const r = run(ad({ groups: [group('S-1-5-32-548', 'Account Operators'), group('S-1-5-32-550', 'Print Operators'), group(1101, 'Sales', { acl: [ace('S-1-5-32-548', RIGHTS.genericAll)] })] }));
    expect(lines(r).slice(2)).toEqual(['Sales:']);
    expect(noted(r)).toMatch(/2 empty built-in groups/);
    expect(noted(r)).toContain('Account Operators');
  });

  it('writes nesting, loops and Protected Users', () => {
    const r = run(ad({ groups: [group(1101, 'A', { memberOf: [`${D}-1102`] }), group(1102, 'B', { memberOf: [`${D}-1101`, `${D}-525`] }), group(525, 'Protected Users')] }));
    expect(lines(r)).toEqual(expect.arrayContaining(['A is a member of B', 'B is a member of A', 'B is a member of Protected Users', 'B must be protected users']));
  });

  it('reports outsiders in a group', () => {
    const r = run(ad({ groups: [group('S-1-5-32-544', 'Administrators')], others: [{ id: 'S-1-5-11', memberOf: ['S-1-5-32-544'] }] }));
    expect(said(r)).toContain('Authenticated Users (everyone who signs in) is a member of Administrators');
  });
});

describe('Entra ID', () => {
  const people = [{ id: 'p1', name: 'Sara Peeters' }, { id: 'p2', name: 'Tom Adams' }, { id: 'p3', name: 'Global Boss' }];

  it('writes members, nesting, owners and roles', () => {
    const r = run(
      entra({
        people,
        groups: [{ id: 'g1', name: 'Helpdesk', members: ['p1', 'g2', 'device'], owners: ['p2', 'app'] }, { id: 'g2', name: 'Interns', members: 'p2', owners: null }],
        roles: [
          { who: 'p3', role: 'Global Administrator', builtIn: true, scope: '/', eligible: false },
          { who: 'p2', role: 'User Administrator', builtIn: true, scope: '/', eligible: true },
          { who: 'app', role: 'Global Administrator', builtIn: true, scope: '/', eligible: false }
        ]
      })
    );
    expect(lines(r)).toEqual(
      expect.arrayContaining([
        'Azure contoso.com', 'Helpdesk: Sara.Peeters', 'Interns: Tom.Adams', 'Interns is a member of Helpdesk', 'Tom.Adams can own Helpdesk',
        'Global.Boss act as Global Administrator', 'Tom.Adams act as User Administrator just in time', 'Global.Boss is in no unit'
      ])
    );
    expect(said(r)).toMatch(/\(app\) holds Global Administrator for the whole tenant/);
    expect(r.report.renamed).toEqual([]);
  });

  const au = (roles: unknown[], groups: unknown[] = []) =>
    run(entra({ people, groups: [{ id: 'g1', name: 'Helpdesk', members: ['p1'], owners: [] }, ...groups], units: [{ id: 'u1', name: 'Belgium', members: ['p2', 'p3'] }], roles: [{ who: 'g1', role: 'Helpdesk Administrator', builtIn: true, scope: '/administrativeUnits/u1', eligible: false }, ...roles] }));

  it('writes Helpdesk in a unit, and keeps admins it cannot reset out of reach', () => {
    const r = au([{ who: 'p3', role: 'Global Administrator', builtIn: true, scope: '/', eligible: false }]);
    expect(lines(r)).toEqual(expect.arrayContaining(['Helpdesk can reset passwords in Belgium', 'Tom.Adams is in Belgium', 'Global.Boss is in no unit']));
    const paths = (x: ImportResult) => runChecks(parse(x.text).design).filter((f) => f.id === 'PATH-1' && f.message.startsWith('Helpdesk'));
    expect(paths(r)).toEqual([]);
  });

  it('still shows the path to someone who can only activate a role', () => {
    const r = au([{ who: 'p3', role: 'Global Administrator', builtIn: true, scope: '/', eligible: true }]);
    expect(lines(r)).toContain('Tom.Adams, Global.Boss are in Belgium');
  });

  it('protects members of a role-assignable group', () => {
    const r = au([], [{ id: 'g2', name: 'Admins', members: ['p2'], owners: [], assignable: true }]);
    expect(lines(r)).toContain('Global.Boss is in Belgium');
    expect(parse(r.text).design.people.find((p) => p.name === 'Tom.Adams')!.ou).toBeUndefined();
  });

  it('does not stretch other unit roles into a sentence that means more', () => {
    const r = au([{ who: 'p1', role: 'User Administrator', builtIn: true, scope: '/administrativeUnits/u1', eligible: false }, { who: 'p2', role: 'Helpdesk Administrator', builtIn: true, scope: '/administrativeUnits/u1', eligible: true }]);
    expect(r.text).not.toContain('User Administrator');
    expect(said(r)).toContain('Sara.Peeters holds User Administrator for Belgium');
    expect(said(r)).toContain('Tom.Adams can activate Helpdesk Administrator for Belgium');
  });

  it('refuses a role name that would change the meaning, instead of cutting it', () => {
    const r = run(entra({ people, azure: [{ who: 'p1', whoType: 'User', role: 'Desktop Virtualization Power On Contributor', scope: '/subscriptions/abc' }] }));
    expect(r.text).not.toContain('Desktop');
    expect(said(r)).toContain('Desktop Virtualization Power On Contributor');
  });

  const sub = '/subscriptions/11111111-2222-3333-4444-555555555555';
  const azure = [
    { who: 'p1', whoType: 'User', role: 'Owner', scope: sub },
    { who: 'p1', whoType: 'User', role: 'Owner', scope: sub },
    { who: 'p2', whoType: 'User', role: 'Contributor', scope: `${sub}/resourceGroups/Prod-RG` },
    { who: 'p2', whoType: 'User', role: 'Reader', scope: `${sub}/resourcegroups/prod-rg` },
    { who: 'p1', whoType: 'User', role: 'Storage Blob Data Reader', scope: `${sub}/resourceGroups/Prod-RG/providers/Microsoft.Storage/storageAccounts/files1` },
    { who: 'p1', whoType: 'User', role: 'Contributor', scope: `${sub}/resourceGroups/Prod-RG/providers/Microsoft.Storage/storageAccounts/files1` },
    { who: 'p1', whoType: 'User', role: 'Reader', scope: '/' },
    { who: 'zzz', whoType: 'Unknown', role: 'Reader', scope: sub }
  ];
  it('writes Azure roles on subscriptions, resource groups and storage', () => {
    const r = run(entra({ people, azure, subscriptions: [{ id: '11111111-2222-3333-4444-555555555555', name: 'Production' }] }));
    expect(lines(r)).toEqual(
      expect.arrayContaining([
        `Production is a subscription at ${sub}`, `Prod-RG is a resource group at ${sub}/resourceGroups/Prod-RG`,
        'Sara.Peeters can own Production', 'Tom.Adams can edit Prod-RG', 'Tom.Adams can read Prod-RG', 'Sara.Peeters can read files1',
        'Sara.Peeters act as Contributor on files1' // control-plane Contributor is not "can edit" the data
      ])
    );
    expect(said(r)).toContain('Azure could not say who this is');
    expect(said(r)).toContain('Only subscriptions, resource groups and storage accounts');
  });

  it('says what the script could not read', () => {
    const r = run(entra({ people, skipped: ['eligible', 'azure', '<b>x</b>'] }));
    expect(said(r)).toMatch(/Just-in-time roles could not be read/);
    expect(said(r)).not.toContain('<b>');
  });

  it('hides every name, id and domain when asked', () => {
    const r = run(
      entra({
        people, azure, units: [{ id: 'u1', name: 'Belgium', members: ['p1'] }],
        groups: [{ id: 'g1', name: 'SecretProject', members: ['p1'], owners: ['p2', 'ghost-id'] }],
        roles: [{ who: 'p1', role: 'SecretRole', builtIn: false, scope: '/', eligible: false }, { who: 'p2', role: 'Global Administrator', builtIn: true, scope: '/', eligible: false }, { who: 'ghost-id', role: 'SecretRole', builtIn: false, scope: '/', eligible: false }],
        subscriptions: [{ id: '11111111-2222-3333-4444-555555555555', name: 'SecretSub' }]
      }),
      true
    );
    expect(JSON.stringify(r)).not.toMatch(/Secret|Sara|\bTom\b|Boss|Belgium|contoso|1111|Prod-RG|files1|ghost/i);
    expect(lines(r)).toContain('person2 act as Global Administrator');
    expect(lines(r)).toEqual(expect.arrayContaining(['Group 1: person1', 'person1 is in Unit 1']));
  });
});

describe('an imported design', () => {
  it('hides Active Directory names but keeps the built-in ones', () => {
    const r = run(ad({ units: [unit('u', 'Brussels')], groups: [group(512, 'Domain Admins'), group(1101, 'SecretProject', { unit: 'u', acl: [ace('S-1-5-21-9-9-9-1500', RIGHTS.genericAll)] })], people: [person(1201, 'sara', { memberOf: [`${D}-512`], unit: 'u' })] }), true);
    expect(JSON.stringify(r)).not.toMatch(/Secret|sara|Brussels|corp\.example|S-1-5/i);
    expect(lines(r)).toContain('Domain Admins: person1');
  });

  it('is not told off for settings the file cannot contain', () => {
    const bare = ['Azure', 'Sales: sara', 'files is storage', 'Sales can edit files'];
    const ids = (t: string[]) => new Set(runChecks(parse(t.join('\n')).design).map((f) => f.id));
    expect(ids(bare).has('MFA-1')).toBe(true);
    expect([...ids([bare[0]!, 'This setup was imported', ...bare.slice(1)])]).toEqual([]);
    const real = runChecks(parse(['On-premises', 'This setup was imported', 'Help: a', 'Domain Admins: b', 'Help can manage Domain Admins'].join('\n')).design);
    expect(real.map((f) => f.id)).toContain('PATH-1');
  });

  it('warns at the top of the setup script', () => {
    expect(onpremScript(parse('On-premises\nThis setup was imported\nSales: sara').design)).toContain('THIS SETUP WAS IMPORTED');
    expect(azureScript(parse('Azure\nThis setup was imported\nSales: sara').design)).toContain('THIS SETUP WAS IMPORTED');
    expect(azureScript(parse('Azure\nSales: sara').design)).not.toContain('IMPORTED');
  });
});

describe('any file', () => {
  /** Small repeatable random numbers. */
  function dice(seed: number) {
    return (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
  }
  const WORDS = ['can', 'in', 'is', 'on', 'at', 'act', 'as', 'must', 'except', 'are', 'Lock', 'tag', 'only', 'allow', 'require', 'has', 'blocks', 'Azure', 'On-premises', 'a', 'member', 'of', 'groups', 'critical', 'no', 'unit', 'Sales', 'IT', ':', ',', '//', '\n', "'", 'é', '(x)', '&', 'Domain', 'Admins', 'just', 'time', '-', '.', '日本'];

  it('either imports exactly what it says or refuses: 400 random files with hostile names', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed);
      const name = () => Array.from({ length: 1 + roll(4) }, () => WORDS[roll(WORDS.length)]).join(' ');
      const bits = Object.values(RIGHTS);
      const guids = Object.values(GUID);
      const nG = 1 + roll(8);
      const nP = roll(10);
      const nU = roll(4);
      const gid = () => 1101 + roll(nG);
      const acl = () => Array.from({ length: roll(4) }, () => ace(roll(6) === 0 ? 'S-1-1-0' : `${D}-${roll(3) && nP ? 2001 + roll(nP) : gid()}`, bits[roll(bits.length)]!, { object: guids[roll(guids.length)], forClass: guids[roll(guids.length)], inherit: roll(5), deny: roll(9) === 0 }));
      const u = () => (nU && roll(3) ? `u${roll(nU)}` : '');
      const file = ad({
        units: Array.from({ length: nU }, (_, i) => unit(`u${i}`, name(), { parent: u(), acl: acl() })),
        groups: [group(512, 'Domain Admins'), ...Array.from({ length: nG }, (_, i) => group(1101 + i, name(), { unit: u(), memberOf: roll(2) ? [`${D}-${gid()}`] : [], acl: acl(), owner: `${D}-${gid()}`, protected: roll(4) === 0 }))],
        people: Array.from({ length: nP }, (_, i) => person(2001 + i, name(), { unit: u(), memberOf: [`${D}-${roll(8) ? gid() : 512}`] })),
        domainAcl: acl()
      });
      // convertExport throws if the text says anything else than the file; it must never need to.
      const r = run(file, seed % 5 === 0);
      const { design, errors } = parse(r.text);
      expect(errors).toEqual([]);
      expect(design.groups.length).toBe(nG + 1);
      expect(design.people.length).toBe(nP);
      expect(r.text).not.toMatch(/['"`$;(){}]/);
      expect(said(r)).not.toContain('Left out');
    }
  });

  it('does the same for 300 random Entra files', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const roll = dice(seed * 7);
      const name = () => Array.from({ length: 1 + roll(4) }, () => WORDS[roll(WORDS.length)]).join(' ');
      const nG = 1 + roll(6);
      const nP = 1 + roll(8);
      const nU = roll(3);
      const some = (n: number) => Array.from({ length: roll(n) }, () => (roll(2) ? `g${roll(nG)}` : `p${roll(nP)}`));
      const roles = ['Helpdesk Administrator', 'Groups Administrator', 'Global Administrator', name(), name()];
      const scopes = ['/', ...Array.from({ length: nU }, (_, i) => `/administrativeUnits/u${i}`), '/apps/x'];
      const sub = '/subscriptions/s1';
      const azureScopes = [sub, `${sub}/resourceGroups/${name()}`, `${sub}/resourceGroups/a/providers/Microsoft.Storage/storageAccounts/${name()}`, '/', `${sub}/resourceGroups/a/providers/Microsoft.Web/sites/x`];
      const r = run(
        entra({
          units: Array.from({ length: nU }, (_, i) => ({ id: `u${i}`, name: name(), members: some(8) })),
          groups: Array.from({ length: nG }, (_, i) => ({ id: `g${i}`, name: name(), members: some(8), owners: some(4), assignable: roll(4) === 0 })),
          people: Array.from({ length: nP }, (_, i) => ({ id: `p${i}`, name: name() })),
          roles: Array.from({ length: roll(6) }, () => ({ who: some(2)[0] ?? 'app', role: roles[roll(roles.length)], builtIn: roll(2) === 0, scope: scopes[roll(scopes.length)], eligible: roll(3) === 0 })),
          azure: Array.from({ length: roll(6) }, () => ({ who: some(2)[0] ?? 'app', whoType: 'User', role: ['Owner', 'Reader', 'Storage Blob Data Owner', name()][roll(4)], scope: azureScopes[roll(azureScopes.length)] }))
        }),
        seed % 5 === 0
      );
      const { design, errors } = parse(r.text);
      expect(errors).toEqual([]);
      expect([design.groups.length, design.people.length]).toEqual([nG, nP]);
      // The one refusal the language makes on purpose: a group inside a group that holds an admin role.
      expect(r.report.unsupported.filter((u) => u.text.startsWith('Left out') && !u.text.includes('Azure does not allow a group inside'))).toEqual([]);
    }
  });

  it('imports 5,000 groups and 30,000 people in a few seconds', () => {
    const file = ad({
      units: Array.from({ length: 100 }, (_, i) => unit(`u${i}`, `OU ${i}`, { acl: [ace(`${D}-1101`, RIGHTS.extended, { object: GUID.reset, forClass: GUID.user, inherit: 2 })] })),
      groups: Array.from({ length: 5000 }, (_, i) => group(1101 + i, `Group nr ${i}`, { unit: `u${i % 100}`, memberOf: i ? [`${D}-${1101 + (i >> 1)}`] : [], acl: [ace(`${D}-${1101 + (i % 50)}`, RIGHTS.genericAll)] })),
      people: Array.from({ length: 30000 }, (_, i) => person(10000 + i, `user${i}`, { unit: `u${i % 100}`, memberOf: [`${D}-${1101 + (i % 5000)}`, `${D}-1101`] }))
    });
    const start = performance.now();
    const r = run(file);
    expect(parse(r.text).design.people).toHaveLength(30000);
    expect(performance.now() - start).toBeLessThan(15000);
  });
});

describe('the export scripts', () => {
  const read = (f: string) => readFileSync(new URL(`../../src/lib/import/scripts/${f}`, import.meta.url), 'utf8');
  const code = (f: string) => read(f).replace(/<#[\s\S]*?#>/, '').replace(/^\s*#.*$/gm, '');
  const LOCAL = ['Import-Module', 'Write-Host', 'Write-Warning', 'Where-Object', 'ForEach-Object', 'Select-Object', 'Join-Path', 'Get-Location', 'ConvertTo-Json', 'Out-Null', 'ConvertTo-Role', 'Read-Permissions', 'Connect-MgGraph', 'Connect-AzAccount', 'Set-AzContext'];

  it('only read', () => {
    for (const f of ['export-ad.ps1', 'export-entra.ps1']) {
      const cmds = new Set(code(f).replace(/'[^'\n]*'/g, "''").match(/\b[A-Z][a-zA-Z]+-[A-Z][A-Za-z]+\b/g));
      const other = [...cmds].filter((c) => !c.startsWith('Get-') && !LOCAL.includes(c));
      expect(other, f).toEqual([]);
      expect(code(f)).not.toMatch(/Invoke-|ReadWrite|Password|mail|UserPrincipalName|SignInName/i);
    }
  });
  it('ask Graph for read permissions only', () => {
    const scopes = code('export-entra.ps1').match(/'[A-Za-z]+\.Read[A-Za-z.]*'/g)!;
    expect(scopes.sort()).toEqual(["'AdministrativeUnit.Read.All'", "'GroupMember.Read.All'", "'RoleManagement.Read.Directory'", "'User.ReadBasic.All'"]);
  });
});
