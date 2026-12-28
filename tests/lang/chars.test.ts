import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { checkAzureId, checkFolderPath, checkName, checkUserName } from '../../src/lib/lang/chars';

/**
 * Injection safety: names end up inside a generated PowerShell script, so any
 * name carrying a shell/PowerShell metacharacter must be rejected by the parser
 * — never silently cleaned up.
 */
const DANGEROUS = [
  "sara'", // single quote
  'sara"', // double quote
  'sara$(whoami)', // subexpression
  'sara`id`', // backtick
  'sara;rm', // semicolon
  'sara{0}', // braces
  'sara\u201Cx\u201D', // curly double quotes
  'sara\u2018x\u2019', // curly single quotes
  'sara|x', // pipe
  'sara&x' // ampersand
];

describe('dangerous characters are rejected', () => {
  for (const name of DANGEROUS) {
    it(`rejects a person named ${JSON.stringify(name)}`, () => {
      const { errors } = parse(`Azure contoso.com\nFinance: ${name}`);
      expect(errors.length).toBeGreaterThan(0);
    });

    it(`rejects a group named ${JSON.stringify(name)}`, () => {
      const { errors } = parse(`Azure contoso.com\n${name}: sara`);
      expect(errors.length).toBeGreaterThan(0);
    });
  }
});

describe('character rule units', () => {
  it('accepts ordinary names and user names', () => {
    expect(checkName('finance-files').ok).toBe(true);
    expect(checkName('Big Team 2').ok).toBe(true);
    expect(checkUserName('lena-admin').ok).toBe(true);
  });

  it('rejects a user name with a space', () => {
    expect(checkUserName('sara peeters').ok).toBe(false);
  });

  it('enforces the length caps', () => {
    expect(checkName('a'.repeat(65)).ok).toBe(false);
    expect(checkUserName('a'.repeat(21)).ok).toBe(false);
  });

  it('validates Azure IDs', () => {
    expect(checkAzureId('/subscriptions/0000/resourceGroups/rg-1').ok).toBe(true);
    expect(checkAzureId('/subscriptions/bad space').ok).toBe(false);
    expect(checkAzureId('subscriptions/no-leading-slash').ok).toBe(false);
  });

  it('validates UNC folder paths', () => {
    expect(checkFolderPath('\\\\fs01\\finance').ok).toBe(true);
    expect(checkFolderPath('\\\\fs01\\finance\\2026').ok).toBe(true);
    expect(checkFolderPath('\\\\fs01').ok).toBe(false); // share missing
    expect(checkFolderPath('C:\\finance').ok).toBe(false); // not UNC
    expect(checkFolderPath('\\\\fs01\\fin$ance').ok).toBe(false); // bad char
  });
});
