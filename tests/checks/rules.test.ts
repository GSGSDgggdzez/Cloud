import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { runChecks } from '../../src/lib/checks/rules';
import type { Finding } from '../../src/lib/checks/types';

/** Parse, fail loudly on a bad test fixture, then run the checks. */
function run(text: string): Finding[] {
  const { design, errors } = parse(text);
  if (errors.length) throw new Error('fixture has parse errors: ' + JSON.stringify(errors));
  return runChecks(design);
}
const has = (fs: Finding[], id: string) => fs.some((f) => f.id === id);

describe('MFA-1 — a group has access but no MFA', () => {
  it('fires', () => {
    const fs = run(`Azure contoso.com
Finance: sara
finance-files is storage
Finance can read finance-files`);
    expect(has(fs, 'MFA-1')).toBe(true);
    expect(fs.find((f) => f.id === 'MFA-1')?.fix).toBeDefined();
  });
  it('stays quiet when MFA covers the group', () => {
    const fs = run(`Azure contoso.com
Finance: sara
finance-files is storage
Finance can read finance-files
Finance must use MFA except break-glass`);
    expect(has(fs, 'MFA-1')).toBe(false);
  });
});

describe('MFA-2 — an MFA rule has no emergency account', () => {
  it('fires', () => {
    const fs = run(`Azure contoso.com
Admins: lena
finance-files is storage
Admins can read finance-files
Admins must use MFA`);
    expect(has(fs, 'MFA-2')).toBe(true);
  });
  it('stays quiet with an except account', () => {
    const fs = run(`Azure contoso.com
Admins: lena
finance-files is storage
Admins can read finance-files
Admins must use MFA except break-glass`);
    expect(has(fs, 'MFA-2')).toBe(false);
  });
});

describe('ROLE-1 — a broad role over a whole subscription', () => {
  it('fires on owning a subscription', () => {
    const fs = run(`Azure contoso.com
Admins: lena
sub1 is a subscription
Admins can own sub1
Admins must use MFA`);
    expect(has(fs, 'ROLE-1')).toBe(true);
  });
  it('stays quiet reading a storage account', () => {
    const fs = run(`Azure contoso.com
Admins: lena
finance-files is storage
Admins can read finance-files
Admins must use MFA`);
    expect(has(fs, 'ROLE-1')).toBe(false);
  });
});

describe('ROLE-2 — five or more Global Administrators', () => {
  it('fires with five admins', () => {
    const fs = run(`Azure contoso.com
Admins: a, b, c, d, e
Admins act as Global Administrator`);
    expect(has(fs, 'ROLE-2')).toBe(true);
  });
  it('stays quiet with four admins', () => {
    const fs = run(`Azure contoso.com
Admins: a, b, c, d
Admins act as Global Administrator`);
    expect(has(fs, 'ROLE-2')).toBe(false);
  });
});

describe('ROLE-3 — one account in an admin group and an everyday group', () => {
  it('fires', () => {
    const fs = run(`Azure contoso.com
Admins: lena
Finance: lena
finance-files is storage
Finance can read finance-files
Admins act as Global Administrator`);
    expect(has(fs, 'ROLE-3')).toBe(true);
  });
  it('stays quiet when the admin is only in the admin group', () => {
    const fs = run(`Azure contoso.com
Admins: lena
Finance: sara
finance-files is storage
Finance can read finance-files
Admins act as Global Administrator`);
    expect(has(fs, 'ROLE-3')).toBe(false);
  });
});

describe('AD-1 — weak password policy', () => {
  it('fires when no password rules are set', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-1')).toBe(true);
    expect(fs.find((f) => f.id === 'AD-1')?.fix).toBeDefined();
  });
  it('stays quiet with strong passwords', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-1')).toBe(false);
  });
});

describe('AD-2 — access that is too broad', () => {
  it('fires when a group owns a folder', () => {
    const fs = run(`On-premises corp.example.com
Staff: bob
Staff can own \\\\fs01\\share
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-2')).toBe(true);
  });
  it('stays quiet when a named group gets Modify', () => {
    const fs = run(`On-premises corp.example.com
Staff: bob
Staff can edit \\\\fs01\\share
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-2')).toBe(false);
  });
});

describe('AD-3 — LLMNR is still on', () => {
  it('fires when no rule disables LLMNR', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must log PowerShell`);
    expect(has(fs, 'AD-3')).toBe(true);
    expect(fs.find((f) => f.id === 'AD-3')?.fix).toBeDefined();
  });
  it('stays quiet when a rule disables LLMNR', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-3')).toBe(false);
  });
});

describe('AD-4 — a computer rule on a unit that holds people', () => {
  it('fires', () => {
    const fs = run(`On-premises corp.example.com
Finance in Staff: sara, tom
Staff must block USB
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-4')).toBe(true);
  });
  it('stays quiet when the rule targets a computer unit', () => {
    const fs = run(`On-premises corp.example.com
Finance in Staff: sara, tom
Workstations must block USB
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-4')).toBe(false);
  });
});

describe('AD-5 — PowerShell is not logged', () => {
  it('fires when no rule logs PowerShell', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR`);
    expect(has(fs, 'AD-5')).toBe(true);
    expect(fs.find((f) => f.id === 'AD-5')?.fix).toBeDefined();
  });
  it('stays quiet when a rule logs PowerShell', () => {
    const fs = run(`On-premises corp.example.com
Staff: sara
Passwords must have 14 characters
Passwords must lock after 10 tries
Workstations must turn off LLMNR
Workstations must log PowerShell`);
    expect(has(fs, 'AD-5')).toBe(false);
  });
});

describe('GEN-1 — a group with no members or no role', () => {
  it('fires on a group with no role', () => {
    const fs = run(`Azure contoso.com
Admins: lena`);
    expect(has(fs, 'GEN-1')).toBe(true);
  });
  it('stays quiet on a group with members and a role', () => {
    const fs = run(`Azure contoso.com
Finance: sara
finance-files is storage
Finance can read finance-files
Finance must use MFA except break-glass`);
    expect(has(fs, 'GEN-1')).toBe(false);
  });
});

// --- Extended best-practice checks ---

// A hardened Azure base that passes everything; tests remove one control to fire one check.
const SAFE_AZURE = `Azure contoso.com
Finance: sara
finance-files is storage
finance-files blocks public access
finance-files requires secure transfer
Finance can read finance-files
Admins: lena
Admins act as Global Administrator just in time
Admins must use MFA except bg-1, bg-2
Finance must use MFA except bg-1, bg-2
bg-1 is an emergency account
bg-2 is an emergency account
Block legacy sign-in
Require compliant devices
Turn on audit logging`;

const SAFE_ONPREM = `On-premises corp.example.com
Finance in Staff: sara
Admins in IT: lena-admin
Finance can edit \\\\fs01\\finance
Admins act as Domain Admins
Admins must be protected users
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1
Passwords must have 14 characters
Passwords must lock after 10 tries
Turn on audit logging`;

describe('the hardened bases pass every check', () => {
  it('SAFE_AZURE is clean', () => expect(run(SAFE_AZURE)).toEqual([]));
  it('SAFE_ONPREM is clean', () => expect(run(SAFE_ONPREM)).toEqual([]));
});

/** Remove the first line that matches `re`, to make one control missing. */
const without = (text: string, re: RegExp) =>
  text
    .split('\n')
    .filter((l) => !re.test(l))
    .join('\n');

describe('BG-1 / BG-2 — emergency access accounts', () => {
  it('BG-1 fires with no emergency account', () => {
    const fs = run(without(without(SAFE_AZURE, /bg-1 is an emergency/), /bg-2 is an emergency/));
    expect(has(fs, 'BG-1')).toBe(true);
  });
  it('BG-2 fires with only one emergency account', () => {
    const fs = run(without(SAFE_AZURE, /bg-2 is an emergency/));
    expect(has(fs, 'BG-2')).toBe(true);
    expect(has(fs, 'BG-1')).toBe(false);
  });
  it('stays quiet with two', () => {
    expect(has(run(SAFE_AZURE), 'BG-1')).toBe(false);
    expect(has(run(SAFE_AZURE), 'BG-2')).toBe(false);
  });
});

describe('CA-1 — legacy authentication', () => {
  it('fires when not blocked', () => expect(has(run(without(SAFE_AZURE, /Block legacy/)), 'CA-1')).toBe(true));
  it('stays quiet when blocked', () => expect(has(run(SAFE_AZURE), 'CA-1')).toBe(false));
});

describe('CA-2 — device compliance', () => {
  it('fires when not required', () =>
    expect(has(run(without(SAFE_AZURE, /Require compliant/)), 'CA-2')).toBe(true));
  it('stays quiet when required', () => expect(has(run(SAFE_AZURE), 'CA-2')).toBe(false));
});

describe('PIM-1 — standing privileged roles', () => {
  it('fires on a permanent role', () => {
    const fs = run(SAFE_AZURE.replace('Global Administrator just in time', 'Global Administrator'));
    expect(has(fs, 'PIM-1')).toBe(true);
  });
  it('stays quiet when just-in-time', () => expect(has(run(SAFE_AZURE), 'PIM-1')).toBe(false));
});

describe('LOG-1 — audit logging', () => {
  it('fires when off (azure)', () =>
    expect(has(run(without(SAFE_AZURE, /Turn on audit/)), 'LOG-1')).toBe(true));
  it('fires when off (onprem)', () =>
    expect(has(run(without(SAFE_ONPREM, /Turn on audit/)), 'LOG-1')).toBe(true));
  it('stays quiet when on', () => expect(has(run(SAFE_AZURE), 'LOG-1')).toBe(false));
});

describe('STOR-1 / STOR-2 / STOR-3 — storage hardening', () => {
  it('STOR-1 fires on public access', () => {
    const fs = run(SAFE_AZURE.replace('finance-files blocks public access', 'finance-files allows public access'));
    expect(has(fs, 'STOR-1')).toBe(true);
    expect(has(fs, 'STOR-2')).toBe(false);
  });
  it('STOR-2 fires when public access is not set', () => {
    const fs = run(without(SAFE_AZURE, /blocks public access/));
    expect(has(fs, 'STOR-2')).toBe(true);
  });
  it('STOR-3 fires without secure transfer', () => {
    const fs = run(without(SAFE_AZURE, /requires secure transfer/));
    expect(has(fs, 'STOR-3')).toBe(true);
  });
  it('stays quiet when hardened', () => {
    expect(has(run(SAFE_AZURE), 'STOR-1')).toBe(false);
    expect(has(run(SAFE_AZURE), 'STOR-3')).toBe(false);
  });
});

describe('AD-6..9 — workstation hardening', () => {
  const cases: [string, RegExp][] = [
    ['AD-6', /require SMB signing/],
    ['AD-7', /use LAPS/],
    ['AD-8', /restrict NTLM/],
    ['AD-9', /disable SMBv1/]
  ];
  for (const [id, re] of cases) {
    it(`${id} fires when missing`, () => expect(has(run(without(SAFE_ONPREM, re)), id)).toBe(true));
    it(`${id} stays quiet when present`, () => expect(has(run(SAFE_ONPREM), id)).toBe(false));
  }
});

describe('AD-10 — Protected Users for admins', () => {
  it('fires when an admin group is not protected', () =>
    expect(has(run(without(SAFE_ONPREM, /be protected users/)), 'AD-10')).toBe(true));
  it('stays quiet when protected', () => expect(has(run(SAFE_ONPREM), 'AD-10')).toBe(false));
});

describe('a fix is a pure, applicable text transform', () => {
  it('MFA-1 fix adds a working MFA line', () => {
    const text = `Azure contoso.com
Finance: sara
finance-files is storage
Finance can read finance-files`;
    const fix = run(text).find((f) => f.id === 'MFA-1')!.fix!;
    const fixed = fix.apply(text);
    expect(fixed).toContain('Finance must use MFA');
    expect(has(runChecks(parse(fixed).design), 'MFA-1')).toBe(false);
  });
});

// --- Step 5: access-map checks over the control graph ---

describe('PATH-1 — an escalation chain reaches a critical target', () => {
  it('fires when a helpdesk reset chains up to a critical admin group', () => {
    const fs = run(`On-premises corp.example.com
Helpdesk in ITOU: dana
Tier0 Admins in Tier0: lena-admin
Domain Admins: lena-admin
Domain Admins is critical
Helpdesk can reset passwords in Tier0`);
    const f = fs.find((x) => x.id === 'PATH-1');
    expect(f).toBeDefined();
    expect(f?.message).toContain('Helpdesk');
    expect(f?.message).toContain('Domain Admins');
    expect(f?.severity).toBe('high');
  });
  it('does not fire for the group that legitimately acts as the top role', () => {
    const fs = run(`On-premises corp.example.com
Admins in Tier0: lena-admin
Admins act as Domain Admins`);
    expect(has(fs, 'PATH-1')).toBe(false);
  });
  it('does not fire for plain nesting with no control step', () => {
    const fs = run(`On-premises corp.example.com
Staff in People: sara
Domain Admins: lena-admin
Domain Admins is critical
Staff is a member of Domain Admins`);
    expect(has(fs, 'PATH-1')).toBe(false);
  });
});

describe('DANG-1 — a permission-rewriting or replication right', () => {
  it('fires on DCSync', () => {
    const fs = run(`On-premises corp.example.com
Backup Service in Tier0: svc-backup
Backup Service can copy all passwords of the domain`);
    expect(has(fs, 'DANG-1')).toBe(true);
  });
  it('fires on GenericAll (fully control)', () => {
    const fs = run(`On-premises corp.example.com
Helpdesk: tom
IT Admins: alice
Helpdesk can fully control IT Admins`);
    expect(has(fs, 'DANG-1')).toBe(true);
  });
  it('stays quiet for a sensitive-but-not-dangerous right', () => {
    const fs = run(`On-premises corp.example.com
Helpdesk in ITOU: tom
Helpdesk can reset passwords in ITOU`);
    expect(has(fs, 'DANG-1')).toBe(false);
  });
});

describe('OWN-1 — ownership is silent control', () => {
  it('fires when a group owns another group', () => {
    const fs = run(`On-premises corp.example.com
Helpdesk: tom
Sales: alice
Helpdesk can own Sales`);
    const f = fs.find((x) => x.id === 'OWN-1');
    expect(f).toBeDefined();
    expect(f?.message).toContain('owns');
  });
});

describe('CTRL-1 — a privileged group can be seized', () => {
  it('fires when someone can fully control a group that holds a role', () => {
    const fs = run(`On-premises corp.example.com
Helpdesk: tom
Server Admins in Tier1: alice
Server Admins can edit \\\\fs01\\app
Helpdesk can fully control Server Admins`);
    const f = fs.find((x) => x.id === 'CTRL-1');
    expect(f).toBeDefined();
    expect(f?.message).toContain('Server Admins');
    expect(f?.message).toContain('Helpdesk');
  });
});

describe('NEST-1 — a membership loop', () => {
  it('fires when two groups contain each other', () => {
    const fs = run(`On-premises corp.example.com
A: tom
B: alice
A is a member of B
B is a member of A`);
    expect(has(fs, 'NEST-1')).toBe(true);
  });
});
