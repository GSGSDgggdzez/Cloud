import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { azureScript, azureDocument } from '../../src/lib/generate';

function design(text: string) {
  const { design, errors } = parse(text);
  if (errors.length) throw new Error('fixture has parse errors: ' + JSON.stringify(errors));
  return design;
}
const errs = (text: string) => parse(text).errors;

const POL = `Azure contoso.com
Admins: lena
Only allow resources in West Europe, North Europe
Require an owner tag
Only allow VM sizes Standard_B2s, Standard_D2s_v5`;

describe('policy guardrail parsing', () => {
  const d = design(POL);

  it('parses allowed locations as a list', () => {
    expect(d.policies).toContainEqual(
      expect.objectContaining({ kind: 'allowed-locations', locations: ['West Europe', 'North Europe'] })
    );
  });

  it('parses a required tag from "require an owner tag"', () => {
    expect(d.policies).toContainEqual(expect.objectContaining({ kind: 'require-tag', tag: 'owner' }));
  });

  it('parses "require a tag named <x>" too', () => {
    const p = design(`Azure contoso.com\nrequire a tag named costcenter`).policies[0]!;
    expect(p).toMatchObject({ kind: 'require-tag', tag: 'costcenter' });
  });

  it('parses allowed VM sizes', () => {
    expect(d.policies).toContainEqual(
      expect.objectContaining({ kind: 'allowed-vm-sizes', sizes: ['Standard_B2s', 'Standard_D2s_v5'] })
    );
  });

  it('rejects guardrails on-premises and empty lists', () => {
    expect(errs(`On-premises corp.example.com\nOnly allow resources in West Europe`).length).toBeGreaterThan(0);
    expect(errs(`Azure contoso.com\nOnly allow resources in`).length).toBeGreaterThan(0);
    expect(errs(`Azure contoso.com\nrequire a tag`).length).toBeGreaterThan(0);
  });
});

describe('policy guardrail script generation', () => {
  const s = azureScript(design(POL));

  it('looks policies up by display name (no hardcoded GUID) via New-AzPolicyAssignment', () => {
    expect(s).toContain('function Assign-BuiltinPolicy');
    expect(s).toContain("Get-AzPolicyDefinition | Where-Object { $_.DisplayName -eq $DisplayName }");
    expect(s).toContain('New-AzPolicyAssignment -Name $AssignmentName -Scope $policyScope -PolicyDefinition $def -PolicyParameterObject $Params');
    expect(s).not.toContain('e56962a6'); // no GUID
  });

  it('assigns the three built-ins with the verified parameter names', () => {
    expect(s).toContain("Assign-BuiltinPolicy 'Allowed locations' 'allowed-locations' @{ listOfAllowedLocations = @('westeurope', 'northeurope') }");
    expect(s).toContain("Assign-BuiltinPolicy 'Require a tag on resources' 'require-tag-owner' @{ tagName = 'owner' }");
    expect(s).toContain("Assign-BuiltinPolicy 'Allowed virtual machine size SKUs' 'allowed-vm-sizes' @{ listOfAllowedSKUs = @('Standard_B2s', 'Standard_D2s_v5') }");
  });

  it('flags that assignment is immediate, and notes the RG companion tag policy', () => {
    expect(s).toContain('takes effect IMMEDIATELY');
    expect(s).toContain('Require a tag on resource groups');
  });

  it('explains the guardrails in the document', () => {
    const doc = azureDocument(design(POL));
    expect(doc).toContain('## Guardrails (Azure Policy)');
    expect(doc).toContain('West Europe, North Europe');
    expect(doc).toContain('`owner`');
  });

  it('never leaves undefined/NaN', () => {
    expect(s).not.toContain('undefined');
    expect(s).not.toContain('NaN');
  });
});
