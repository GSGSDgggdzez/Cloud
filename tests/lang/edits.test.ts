import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { appendLine, connectOptions, removeLine, rightLine } from '../../src/lib/lang/edits';

describe('appendLine / removeLine', () => {
  it('appends with a single trailing newline', () => {
    expect(appendLine('Azure x.com\n', 'Finance: sara')).toBe('Azure x.com\nFinance: sara\n');
    expect(appendLine('Azure x.com', 'Finance: sara')).toBe('Azure x.com\nFinance: sara\n');
  });
  it('removes a 1-based line and leaves the rest', () => {
    expect(removeLine('a\nb\nc', 2)).toBe('a\nc');
    expect(removeLine('a\nb\nc', 9)).toBe('a\nb\nc');
  });
  it('a round-trip: add a right then the design shows it', () => {
    const start = 'On-premises corp.example.com\nHelpdesk: tom\nTier0: alice';
    const added = appendLine(start, rightLine('generic-all', 'Helpdesk', 'Tier0'));
    const { design, errors } = parse(added);
    expect(errors).toHaveLength(0);
    expect(design.rights.some((r) => r.id === 'generic-all' && r.from === 'Helpdesk' && r.to === 'Tier0')).toBe(true);
  });
  it('removing the right line takes it back out', () => {
    const text = 'On-premises corp.example.com\nHelpdesk: tom\nTier0: alice\nHelpdesk can fully control Tier0';
    const { design } = parse(text);
    const line = design.rights.find((r) => r.id === 'generic-all')!.source.line;
    const after = parse(removeLine(text, line)).design;
    expect(after.rights.some((r) => r.id === 'generic-all')).toBe(false);
  });
});

describe('connectOptions', () => {
  it('offers on-prem group rights for a group target', () => {
    const opts = connectOptions('onprem', 'Helpdesk', 'group:tier0', 'Tier0');
    expect(opts).toContain('Helpdesk is a member of Tier0');
    expect(opts).toContain('Helpdesk can fully control Tier0');
    expect(opts).toContain('Helpdesk can own Tier0');
  });
  it('offers unit rights (incl. groups-in-unit) for a unit target', () => {
    const opts = connectOptions('onprem', 'Helpdesk', 'unit:staff', 'Staff');
    expect(opts).toContain('Helpdesk can reset passwords in Staff');
    expect(opts).toContain('Helpdesk can manage groups in Staff');
  });
  it('offers read/edit/own for a resource target', () => {
    const opts = connectOptions('azure', 'Finance', 'resource:finance-files', 'finance-files');
    expect(opts).toEqual([
      'Finance can read finance-files',
      'Finance can edit finance-files',
      'Finance can own finance-files'
    ]);
  });
  it('offers DCSync for the domain on-prem only', () => {
    expect(connectOptions('onprem', 'Tier0', 'domain:', 'corp')).toEqual(['Tier0 can copy all passwords of the domain']);
    expect(connectOptions('azure', 'Tier0', 'domain:', 'corp')).toEqual([]);
  });
  it('Azure group target offers only member-of and owns', () => {
    const opts = connectOptions('azure', 'Deploy', 'group:eng', 'Eng');
    expect(opts).toContain('Deploy is a member of Eng');
    expect(opts).toContain('Deploy can own Eng');
    expect(opts).not.toContain('Deploy can fully control Eng');
  });
});
