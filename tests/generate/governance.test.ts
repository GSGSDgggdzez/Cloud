import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { azureScript, azureDocument } from '../../src/lib/generate';
import { runChecks } from '../../src/lib/checks/rules';
import type { Finding } from '../../src/lib/checks/types';

function design(text: string) {
  const { design, errors } = parse(text);
  if (errors.length) throw new Error('fixture has parse errors: ' + JSON.stringify(errors));
  return design;
}
function errs(text: string) {
  return parse(text).errors;
}
const has = (fs: Finding[], id: string) => fs.some((f) => f.id === id);

const GOV = `Azure contoso.com
Admins: lena
prod-rg is a resource group
prod-rg has a monthly budget of $5000, alert finance@contoso.com at 80%
lock prod-rg from deletion
tag prod-rg owner=Engineering, cost-center=CC1042`;

describe('governance parsing', () => {
  const d = design(GOV);
  const rg = d.resources.find((r) => r.name === 'prod-rg')!;

  it('parses a budget with period, amount, threshold and email', () => {
    expect(rg.budget).toMatchObject({
      amount: 5000,
      period: 'monthly',
      alertThreshold: 80,
      alertEmail: 'finance@contoso.com'
    });
  });

  it('defaults a budget to monthly, 80%, notify owners when unspecified', () => {
    const rg2 = design(`Azure contoso.com\nx is a subscription\nx has a budget of $100`).resources[0]!;
    expect(rg2.budget).toMatchObject({ amount: 100, period: 'monthly', alertThreshold: 80 });
    expect(rg2.budget?.alertEmail).toBeUndefined();
  });

  it('parses a delete lock and merges tags', () => {
    expect(rg.lock).toBe('delete');
    expect(rg.tags).toEqual({ owner: 'Engineering', 'cost-center': 'CC1042' });
  });

  it('parses a read-only lock', () => {
    const r = design(`Azure contoso.com\nprod-rg is a resource group\nlock prod-rg read-only`).resources[0]!;
    expect(r.lock).toBe('readonly');
  });

  it('rejects a budget on a storage account', () => {
    const e = errs(`Azure contoso.com\ns is storage\ns has a monthly budget of $10`);
    expect(e.some((x) => /resource group or subscription/.test(x.message))).toBe(true);
  });

  it('rejects budgets/locks/tags on-premises', () => {
    expect(errs(`On-premises corp.example.com\nlock x from deletion`).length).toBeGreaterThan(0);
    expect(errs(`On-premises corp.example.com\nx has a monthly budget of $5`).length).toBeGreaterThan(0);
  });

  it('rejects a tag with an unknown resource and a malformed pair', () => {
    expect(errs(`Azure contoso.com\ntag ghost owner=x`).some((x) => /no resource called ghost/.test(x.message))).toBe(true);
    expect(errs(`Azure contoso.com\nr is a resource group\ntag r bad pair`).length).toBeGreaterThan(0);
  });
});

describe('governance script generation', () => {
  const s = azureScript(design(GOV));

  it('emits a verified New-AzConsumptionBudget', () => {
    expect(s).toContain("New-AzConsumptionBudget -Name 'prodrg-budget'");
    expect(s).toContain('-Amount 5000');
    expect(s).toContain('-Category Cost');
    expect(s).toContain('-TimeGrain Monthly');
    expect(s).toContain("-ResourceGroupName 'prod-rg'");
    expect(s).toContain('-NotificationThreshold 80');
    expect(s).toContain("-ContactEmail 'finance@contoso.com'");
  });

  it('merges tags with Update-AzTag and locks last with New-AzResourceLock', () => {
    expect(s).toContain("Update-AzTag -ResourceId $tagId -Tag @{ 'owner' = 'Engineering'; 'cost-center' = 'CC1042' } -Operation Merge");
    expect(s).toContain("New-AzResourceLock -LockName 'prodrg-lock' -LockLevel CanNotDelete -ResourceGroupName 'prod-rg' -Force");
  });

  it('notifies subscription owners when a budget has no email', () => {
    const s2 = azureScript(design(`Azure contoso.com\nx is a subscription\nx has a budget of $100`));
    expect(s2).toContain('-ContactRole "Owner"');
  });

  it('never leaves undefined/NaN', () => {
    expect(s).not.toContain('undefined');
    expect(s).not.toContain('NaN');
  });

  it('explains budget, lock and tags in the document', () => {
    const doc = azureDocument(design(GOV));
    expect(doc).toContain('## Cost and governance');
    expect(doc).toContain('monthly spending budget');
    expect(doc).toContain('cannot be deleted');
  });
});

describe('governance checks', () => {
  it('COST-1 fires on a budget-less resource group and LOCK-1 on an unlocked one', () => {
    const fs = runChecks(design(`Azure contoso.com\nprod-rg is a resource group`));
    expect(has(fs, 'COST-1')).toBe(true);
    expect(has(fs, 'LOCK-1')).toBe(true);
  });

  it('both stay quiet once a budget and lock are set', () => {
    const fs = runChecks(design(GOV));
    expect(has(fs, 'COST-1')).toBe(false);
    expect(has(fs, 'LOCK-1')).toBe(false);
  });
});
