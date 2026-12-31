import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { runChecks } from '../../src/lib/checks/rules';
import {
  AZURE_EXAMPLE,
  ONPREM_EXAMPLE,
  COMPLEX_AZURE_EXAMPLE,
  COMPLEX_ONPREM_EXAMPLE,
  ONPREM_PATHS_EXAMPLE
} from '../../src/lib/examples';
import { buildGraph, nodeId, pathsToCritical } from '../../src/lib/graph';

describe('Azure example', () => {
  const { design, errors } = parse(AZURE_EXAMPLE);

  it('parses with no errors', () => {
    expect(errors).toEqual([]);
  });

  it('sets the target and domain from the first line', () => {
    expect(design.target).toBe('azure');
    expect(design.domain).toBe('contoso.com');
  });

  it('collects the groups and their members', () => {
    const finance = design.groups.find((g) => g.name === 'Finance');
    const admins = design.groups.find((g) => g.name === 'Admins');
    expect(finance?.members).toEqual(['sara', 'tom']);
    expect(admins?.members).toEqual(['lena']);
  });

  it('collects three people, de-duplicated across groups', () => {
    expect(design.people.map((p) => p.name).sort()).toEqual(['lena', 'sara', 'tom']);
  });

  it('declares finance-files as storage and grants read', () => {
    const res = design.resources.find((r) => r.name === 'finance-files');
    expect(res?.kind).toBe('storage');
    expect(design.grants).toEqual([
      expect.objectContaining({ group: 'Finance', resource: 'finance-files', access: 'read' })
    ]);
  });

  it('records MFA rules with emergency-account exceptions', () => {
    const admins = design.mfaRules.find((m) => m.subject === 'Admins');
    expect(admins?.except).toEqual(['break-glass-1', 'break-glass-2']);
    expect(design.mfaRules.map((m) => m.subject).sort()).toEqual(['Admins', 'Finance']);
  });

  it('is a hardened design that passes every check', () => {
    expect(runChecks(design)).toEqual([]);
  });
});

describe('On-premises example', () => {
  const { design, errors } = parse(ONPREM_EXAMPLE);

  it('parses with no errors', () => {
    expect(errors).toEqual([]);
  });

  it('sets the on-premises target and domain', () => {
    expect(design.target).toBe('onprem');
    expect(design.domain).toBe('corp.example.com');
  });

  it('places groups in their OUs', () => {
    expect(design.groups.find((g) => g.name === 'Finance')?.ou).toBe('Staff');
    expect(design.groups.find((g) => g.name === 'Admins')?.ou).toBe('IT');
  });

  it('places each person in the OU of the first group that names them', () => {
    expect(design.people.find((p) => p.name === 'sara')?.ou).toBe('Staff');
    expect(design.people.find((p) => p.name === 'lena-admin')?.ou).toBe('IT');
  });

  it('treats the UNC path as a folder resource and grants Modify (edit)', () => {
    const folder = design.resources.find((r) => r.name === '\\\\fs01\\finance');
    expect(folder?.kind).toBe('folder');
    expect(design.grants).toEqual([
      expect.objectContaining({ group: 'Finance', resource: '\\\\fs01\\finance', access: 'edit' })
    ]);
  });

  it('records the Domain Admins group membership as an admin role with no scope', () => {
    expect(design.adminRoles).toEqual([
      expect.objectContaining({ group: 'Admins', role: 'Domain Admins' })
    ]);
    expect(design.adminRoles[0]?.scope).toBeUndefined();
  });

  it('collects the OU rules', () => {
    const byOu = (ou: string) => design.ouRules.filter((r) => r.ou === ou).map((r) => r.kind);
    expect(byOu('Staff')).toEqual(['lock-screen']);
    expect(design.ouRules.find((r) => r.ou === 'Staff')?.minutes).toBe(10);
    expect(byOu('Workstations').sort()).toEqual([
      'block-usb',
      'disable-llmnr',
      'disable-smb1',
      'log-powershell',
      'require-smb-signing',
      'restrict-ntlm',
      'use-laps'
    ]);
  });

  it('is a hardened design that passes every check', () => {
    expect(runChecks(design)).toEqual([]);
  });

  it('marks Staff/IT as holding people but Workstations as not', () => {
    const holds = (ou: string) => design.ous.find((o) => o.name === ou)?.holdsPeople;
    expect(holds('Staff')).toBe(true);
    expect(holds('IT')).toBe(true);
    expect(holds('Workstations')).toBe(false);
  });

  it('collects the three password rules', () => {
    expect(design.passwordRules.minLength).toBe(14);
    expect(design.passwordRules.lockoutThreshold).toBe(10);
    expect(design.passwordRules.history).toBe(24);
  });
});

describe('ordering does not matter', () => {
  it('parses the same design whether the grant or the declaration comes first', () => {
    const a = parse('Azure contoso.com\nFinance: sara\nfinance-files is storage\nFinance can read finance-files');
    const b = parse('Azure contoso.com\nFinance can read finance-files\nfinance-files is storage\nFinance: sara');
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    // Compare meaning, not source positions (which legitimately differ by order).
    const meaning = (p: typeof a) =>
      p.design.grants.map((g) => ({ group: g.group, resource: g.resource, access: g.access }));
    expect(meaning(a)).toEqual(meaning(b));
    expect(a.design.resources.map((r) => r.name)).toEqual(b.design.resources.map((r) => r.name));
  });
});

describe('Complex examples', () => {
  it('Large Azure tenant parses cleanly and passes every check', () => {
    const { design, errors } = parse(COMPLEX_AZURE_EXAMPLE);
    expect(errors).toEqual([]);
    expect(design.groups.length).toBe(6);
    expect(runChecks(design)).toEqual([]);
  });
  it('Large on-premises forest parses cleanly and passes every check', () => {
    const { design, errors } = parse(COMPLEX_ONPREM_EXAMPLE);
    expect(errors).toEqual([]);
    expect(design.ous.length).toBeGreaterThanOrEqual(6);
    expect(runChecks(design)).toEqual([]);
  });
  it('Access-paths example parses cleanly and chains Helpdesk up to the critical groups', () => {
    const { design, errors } = parse(ONPREM_PATHS_EXAMPLE);
    expect(errors).toEqual([]);
    expect(design.critical.map((c) => c.name).sort()).toEqual(['Domain Admins', 'Tier0 Admins']);
    const graph = buildGraph(design);
    const reached = pathsToCritical(graph, nodeId('group', 'Helpdesk')).map((r) => r.node.name);
    expect(reached).toContain('Domain Admins');
  });
});
