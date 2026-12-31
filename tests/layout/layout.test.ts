import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { layout, reachFrom, reachSummary } from '../../src/lib/layout/layout';
import { AZURE_EXAMPLE, ONPREM_EXAMPLE } from '../../src/lib/examples';

describe('Azure layout', () => {
  const { design } = parse(AZURE_EXAMPLE);
  const model = layout(design);

  it('places people, groups and the storage resource', () => {
    const ids = model.nodes.map((n) => n.id).sort();
    expect(ids).toContain('p:sara');
    expect(ids).toContain('g:finance');
    expect(ids).toContain('r:finance-files');
  });

  it('labels the grant edge and flags MFA on Admins', () => {
    const grant = model.edges.find((e) => e.from === 'g:finance' && e.to === 'r:finance-files');
    expect(grant?.label).toBe('can read');
    expect(model.nodes.find((n) => n.id === 'g:admins')?.mfa).toBe(true);
  });

  it('every node has a non-zero box and finite position', () => {
    for (const n of model.nodes) {
      expect(n.w).toBeGreaterThan(0);
      expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true);
    }
  });

  it('clicking Sara reaches Finance and finance-files, and nothing else', () => {
    const reach = reachFrom(model, 'p:sara');
    expect(reach.nodes.has('g:finance')).toBe(true);
    expect(reach.nodes.has('r:finance-files')).toBe(true);
    expect(reach.nodes.has('g:admins')).toBe(false);
    expect(reachSummary(design, 'sara')).toBe('Sara can read finance-files, through Finance.');
  });
});

describe('On-premises layout', () => {
  const { design } = parse(ONPREM_EXAMPLE);
  const model = layout(design);

  it('draws the folder resource, the admin-group target and the password box', () => {
    expect(model.nodes.find((n) => n.id === 'r:\\\\fs01\\finance')?.kind).toBe('resource');
    expect(model.nodes.find((n) => n.label === 'Domain Admins')?.kind).toBe('admin');
    expect(model.nodes.find((n) => n.id === 'pw')?.label).toBe('Passwords');
  });

  it('frames the OUs, with Workstations marked empty', () => {
    const names = model.frames.map((f) => f.id).sort();
    expect(names).toEqual(['IT', 'Staff', 'Workstations']);
    expect(model.frames.find((f) => f.id === 'Workstations')?.empty).toBe(true);
    expect(model.frames.find((f) => f.id === 'Staff')?.empty).toBeFalsy();
  });

  it('summarises an admin as acting through their group', () => {
    expect(reachSummary(design, 'lena-admin')).toBe('Lena-admin acts as Domain Admins, through Admins.');
  });
});

describe('catalogue rights appear on the map', () => {
  const { design, errors } = parse(
    [
      'On-premises corp.example.com',
      'Helpdesk: tom',
      'Tier0: alice',
      'Helpdesk is a member of Tier0',
      'Helpdesk can fully control Tier0',
      'Helpdesk can reset passwords in Staff',
      'Helpdesk can copy all passwords of the domain'
    ].join('\n')
  );
  const model = layout(design);

  it('parses without error', () => {
    expect(errors).toHaveLength(0);
  });

  it('draws a group→group control edge coloured from the catalogue', () => {
    // "is a member of" and "can fully control" share one line, coloured by the stronger.
    const e = model.edges.find((x) => x.from === 'g:helpdesk' && x.to === 'g:tier0');
    expect(e?.items.map((i) => i.label)).toEqual(['member of', 'full control']);
    expect(e!.colorKey).toBe('eOwn');
    // same-column edges route out to the right gutter (4 cubic points)
    expect(e!.points).toHaveLength(4);
  });

  it('adds a unit target box and a domain target box with graph ids', () => {
    const unit = model.nodes.find((n) => n.id === 'u:staff');
    expect(unit?.graphId).toBe('unit:staff');
    const dom = model.nodes.find((n) => n.id === 'dom:');
    expect(dom?.graphId).toBe('domain:');
    expect(model.edges.some((e) => e.to === 'u:staff' && e.label === 'reset passwords')).toBe(true);
    expect(model.edges.some((e) => e.to === 'dom:' && e.label === 'copy all passwords')).toBe(true);
  });

  it('every box carries a graph id for the details panel', () => {
    expect(model.nodes.find((n) => n.id === 'g:tier0')?.graphId).toBe('group:tier0');
    expect(model.nodes.find((n) => n.id === 'p:tom')?.graphId).toBe('person:tom');
  });
});
