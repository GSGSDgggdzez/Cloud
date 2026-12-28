import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { azureScript, azureDocument, artifactsFor } from '../../src/lib/generate';
import { COMPLEX_AZURE_EXAMPLE, COMPLEX_ONPREM_EXAMPLE } from '../../src/lib/examples';

function design(text: string) {
  const { design, errors } = parse(text);
  if (errors.length) throw new Error('fixture has parse errors: ' + JSON.stringify(errors));
  return design;
}

describe('azure setup script', () => {
  const d = design(COMPLEX_AZURE_EXAMPLE);
  const s = azureScript(d);

  it('connects with the right Graph scopes and Az', () => {
    expect(s).toContain('Connect-MgGraph');
    expect(s).toContain('"Policy.ReadWrite.ConditionalAccess"');
    expect(s).toContain('"RoleManagement.ReadWrite.Directory"');
    expect(s).toContain('Connect-AzAccount');
  });

  it('creates each security group and adds members', () => {
    expect(s).toContain("New-MgGroup -DisplayName 'Finance'");
    expect(s).toContain('-SecurityEnabled');
    expect(s).toContain('-MailEnabled:$false');
    expect(s).toContain('New-MgGroupMember');
    // Finance members appear
    expect(s).toContain("'sara'");
    expect(s).toContain("'tom'");
  });

  it('marks only groups that hold an Entra role as role-assignable', () => {
    // Admins / Security get Entra directory roles -> role-assignable.
    expect(s).toMatch(/New-MgGroup -DisplayName 'Admins'[^\n]*-IsAssignableToRole/);
    // Finance only reaches resources -> NOT role-assignable.
    expect(s).toMatch(/New-MgGroup -DisplayName 'Finance'(?![^\n]*-IsAssignableToRole)/);
  });

  it('hardens storage accounts to the secure posture', () => {
    expect(s).toContain("Set-AzStorageAccount -ResourceGroupName $ResourceGroup -Name 'finance-data'");
    expect(s).toContain('-AllowBlobPublicAccess $false');
    expect(s).toContain('-EnableHttpsTrafficOnly $true');
    expect(s).toContain('-MinimumTlsVersion TLS1_2');
  });

  it('creates the resource group', () => {
    expect(s).toContain("New-AzResourceGroup -Name 'prod-rg'");
  });

  it('maps grants to the correct RBAC roles at the right scope', () => {
    // read on storage -> Storage Blob Data Reader
    expect(s).toContain("-RoleDefinitionName 'Storage Blob Data Reader'");
    // edit on storage (Engineering can edit app-logs) -> Storage Blob Data Contributor
    expect(s).toContain("-RoleDefinitionName 'Storage Blob Data Contributor'");
    // read on resource group (Engineering can read prod-rg) -> Reader
    expect(s).toContain("-RoleDefinitionName 'Reader'");
    expect(s).toContain("Get-AzStorageAccount -ResourceGroupName $ResourceGroup -Name 'finance-data'");
  });

  it('assigns Entra roles by display-name lookup, never a hardcoded GUID', () => {
    expect(s).toContain("Get-MgRoleManagementDirectoryRoleDefinition -Filter \"displayName eq 'Global Administrator'\"");
    expect(s).not.toMatch(/62e90394-69f5-4237-9190-012177145e10/); // no hardcoded role GUID
  });

  it('makes just-in-time Entra roles eligible via PIM, not standing', () => {
    expect(s).toContain('New-MgRoleManagementDirectoryRoleEligibilityScheduleRequest');
    expect(s).toContain('action           = "adminAssign"');
    expect(s).toContain('type = "noExpiration"');
    // The standing assignment cmdlet should NOT be used for the JIT roles.
    expect(s).not.toContain('New-MgRoleManagementDirectoryRoleAssignment -RoleDefinitionId');
  });

  it('builds Conditional Access policies with the verified shape', () => {
    expect(s).toContain('New-MgIdentityConditionalAccessPolicy -BodyParameter $params');
    expect(s).toContain('builtInControls = @("mfa")');
    expect(s).toContain('state = "enabledForReportingButNotEnforced"');
    // MFA for Everyone -> includeUsers All
    expect(s).toContain('includeUsers = @("All")');
  });

  it('excludes break-glass accounts from Conditional Access', () => {
    expect(s).toContain('$breakGlass = @(');
    expect(s).toContain("'break-glass-1'");
    expect(s).toContain('excludeUsers = $excludeIds');
  });

  it('blocks legacy auth and requires compliant devices', () => {
    expect(s).toContain("displayName = 'Block legacy authentication'");
    expect(s).toContain('clientAppTypes = @("exchangeActiveSync", "other")');
    expect(s).toContain('builtInControls = @("block")');
    expect(s).toContain('builtInControls = @("compliantDevice", "domainJoinedDevice")');
  });

  it('treats audit logging as a documented manual step', () => {
    expect(s).toContain('Diagnostic settings');
  });

  it('never leaves undefined/NaN in the output', () => {
    expect(s).not.toContain('undefined');
    expect(s).not.toContain('NaN');
  });
});

describe('explaining document', () => {
  const d = design(COMPLEX_AZURE_EXAMPLE);
  const doc = azureDocument(d);

  it('names the domain, groups and access in plain language', () => {
    expect(doc).toContain('# Access setup for northwind.com');
    expect(doc).toContain('**Finance**');
    expect(doc).toContain('sara, tom and priya');
    expect(doc).toContain('`finance-data`');
  });

  it('explains just-in-time admin and break-glass', () => {
    expect(doc).toContain('just-in-time');
    expect(doc).toContain('break-glass');
    expect(doc).toContain('Global Administrator');
  });

  it('mentions MFA and the tenant controls', () => {
    expect(doc).toContain('MFA');
    expect(doc).toContain('Legacy sign-in');
    expect(doc).toContain('compliant');
  });
});

describe('artifactsFor', () => {
  it('produces named files for Azure', () => {
    const a = artifactsFor(design(COMPLEX_AZURE_EXAMPLE), 'Large Azure tenant');
    expect(a.scriptName).toBe('large-azure-tenant-azure-setup.ps1');
    expect(a.documentName).toBe('large-azure-tenant-explained.md');
  });

  it('produces an AD script name for on-premises', () => {
    const a = artifactsFor(design(COMPLEX_ONPREM_EXAMPLE), 'Forest');
    expect(a.scriptName).toBe('forest-ad-setup.ps1');
    expect(a.script).toContain('Import-Module ActiveDirectory');
  });
});
