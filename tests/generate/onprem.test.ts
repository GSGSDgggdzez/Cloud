import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { onpremScript, onpremDocument } from '../../src/lib/generate';
import { COMPLEX_ONPREM_EXAMPLE } from '../../src/lib/examples';

function design(text: string) {
  const { design, errors } = parse(text);
  if (errors.length) throw new Error('fixture has parse errors: ' + JSON.stringify(errors));
  return design;
}

describe('on-premises AD setup script', () => {
  const d = design(COMPLEX_ONPREM_EXAMPLE);
  const s = onpremScript(d);

  it('imports the right modules and resolves the domain', () => {
    expect(s).toContain('Import-Module ActiveDirectory, GroupPolicy, SmbShare');
    expect(s).toContain('$DomainDN = (Get-ADDomain).DistinguishedName');
    expect(s).toContain('$NetBios  = (Get-ADDomain).NetBIOSName');
  });

  it('creates OUs and groups in their OU', () => {
    expect(s).toContain("New-ADOrganizationalUnit -Name 'FinanceOU'");
    expect(s).toContain("New-ADGroup -Name 'Finance' -GroupScope Global -GroupCategory Security -Path (Get-OuPath 'FinanceOU')");
    expect(s).toContain("Add-ADGroupMember -Identity 'Finance' -Members 'sara', 'tom', 'priya'");
  });

  it('adds the admin group to Protected Users and to its admin group', () => {
    expect(s).toContain("Add-ADGroupMember -Identity 'Protected Users' -Members 'Admins'");
    expect(s).toContain("Add-ADGroupMember -Identity 'Domain Admins' -Members 'Admins'");
  });

  it('sets NTFS folder permissions with the right rights', () => {
    expect(s).toContain("$acl = Get-Acl '\\\\fs01\\finance'");
    // edit -> Modify
    expect(s).toContain("FileSystemAccessRule(\"$NetBios\\Finance\", 'Modify'");
    // read -> ReadAndExecute
    expect(s).toContain("'ReadAndExecute'");
    expect(s).toContain('Set-Acl -Path');
  });

  it('builds hardening GPOs with the verified registry values', () => {
    expect(s).toContain('New-GPO -Name');
    expect(s).toContain('New-GPLink -Name');
    // lock screen 10 min -> 600 seconds
    expect(s).toContain("-Key 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -ValueName 'InactivityTimeoutSecs' -Type DWord -Value 600");
    // USB block
    expect(s).toContain("-ValueName 'Deny_All' -Type DWord -Value 1");
    // LLMNR off
    expect(s).toContain("DNSClient' -ValueName 'EnableMulticast' -Type DWord -Value 0");
    // PowerShell logging
    expect(s).toContain("ScriptBlockLogging' -ValueName 'EnableScriptBlockLogging' -Type DWord -Value 1");
  });

  it('restricts NTLM in audit mode first, clearly flagged', () => {
    expect(s).toContain("-ValueName 'RestrictSendingNTLMTraffic' -Type DWord -Value 1");
    expect(s).toContain('2 (Deny all)');
    expect(s).toContain('community-documented');
  });

  it('treats SMB signing, SMBv1 and LAPS as marked manual steps, not guessed registry', () => {
    expect(s).toContain('Set-SmbServerConfiguration -RequireSecuritySignature $true');
    expect(s).toContain('Set-SmbServerConfiguration -EnableSMB1Protocol $false');
    expect(s).toContain('Update-LapsADSchema');
    expect(s).toContain('Set-LapsADComputerSelfPermission');
  });

  it('sets the domain password policy and logon auditing', () => {
    expect(s).toContain('Set-ADDefaultDomainPasswordPolicy -Identity $DomainDN -MinPasswordLength');
    expect(s).toContain('auditpol /set /subcategory:"Logon"');
  });

  it('never leaves undefined/NaN in the output', () => {
    expect(s).not.toContain('undefined');
    expect(s).not.toContain('NaN');
  });
});

describe('on-premises explaining document', () => {
  const doc = onpremDocument(design(COMPLEX_ONPREM_EXAMPLE));

  it('explains OUs, folder access, Protected Users and hardening in plain language', () => {
    expect(doc).toContain('# Access setup for ad.corp.local');
    expect(doc).toContain('_(in FinanceOU)_');
    expect(doc).toContain('`\\\\fs01\\finance`');
    expect(doc).toContain('Protected Users');
    expect(doc).toContain('Domain Admins');
  });
});
