import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';

/** Helper: parse and return the (sorted) errors. */
function errs(text: string) {
  return parse(text).errors;
}

describe('ten broken inputs each give a clear error', () => {
  it('1. unknown group in a grant suggests the real group', () => {
    const e = errs('Azure contoso.com\nFinance: sara\nfinance-files is storage\nFinace can read finance-files');
    expect(e).toHaveLength(1);
    expect(e[0]?.message).toContain('no group called Finace');
    expect(e[0]?.suggestion).toContain('Finance');
  });

  it('2. unknown resource in a grant is reported', () => {
    const e = errs('Azure contoso.com\nFinance: sara\nFinance can read finance-files');
    expect(e.some((x) => x.message.includes('no resource called finance-files'))).toBe(true);
  });

  it('3. a bad access word asks for read/edit/own', () => {
    const e = errs('Azure contoso.com\nFinance: sara\nfinance-files is storage\nFinance can see finance-files');
    expect(e[0]?.message).toContain('read, edit or own');
  });

  it('4. an illegal character in a name is rejected, not cleaned up', () => {
    const e = errs('Azure contoso.com\nFin$ance: sara');
    expect(e.some((x) => x.message.includes('not allowed'))).toBe(true);
  });

  it('5. a person name with a space is rejected', () => {
    const e = errs('Azure contoso.com\nFinance: sara peeters');
    expect(e.some((x) => x.message.includes('cannot contain a space'))).toBe(true);
  });

  it('6. a target line that is not first is rejected', () => {
    const e = errs('Finance: sara\nAzure contoso.com');
    expect(e.some((x) => x.message.includes('target can only be set on the first line'))).toBe(true);
  });

  it('7. a line that fits no pattern shows an example', () => {
    const e = errs('Azure contoso.com\nhello there world');
    expect(e[0]?.message).toContain('do not recognise');
    expect(e[0]?.suggestion).toBeTruthy();
  });

  it('8. an OU rule under Azure is flagged as on-premises only', () => {
    const e = errs('Azure contoso.com\nStaff must lock screen after 10 minutes');
    expect(e.some((x) => x.message.includes('on-premises only'))).toBe(true);
  });

  it('9. an MFA rule under on-premises is flagged as Azure only', () => {
    const e = errs('On-premises corp.example.com\nAdmins: lena\nAdmins must use MFA');
    expect(e.some((x) => x.message.includes('MFA rules are Azure only'))).toBe(true);
  });

  it('10. a non-numeric password rule is rejected', () => {
    const e = errs('On-premises corp.example.com\nPasswords must have ten characters');
    expect(e.some((x) => x.message.includes('not a password rule'))).toBe(true);
  });

  it('11. a malformed Azure ID is rejected', () => {
    const e = errs('Azure contoso.com\nbilling is a subscription at subscriptions/123');
    expect(e.some((x) => x.message.includes('Azure ID'))).toBe(true);
  });

  it('reports multiple errors at once', () => {
    const e = errs('Azure contoso.com\nFinace can read nope\nAdmins must use MFA');
    expect(e.length).toBeGreaterThanOrEqual(2);
  });

  it('every error carries a line and a positive column', () => {
    const e = errs('Azure contoso.com\nhello there\nFinance can see x');
    for (const err of e) {
      expect(err.line).toBeGreaterThan(0);
      expect(err.col).toBeGreaterThan(0);
      expect(err.message.length).toBeGreaterThan(0);
    }
  });
});
