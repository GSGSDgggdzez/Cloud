/**
 * The explaining document: the same Design in plain English, for the person who
 * signs off on the change rather than runs it. Markdown, pure function.
 */

import type { Design, Access } from '../lang/design';
import { RULE_WORD } from './onprem';

function accessVerb(a: Access): string {
  return a === 'read' ? 'read' : a === 'edit' ? 'read and change' : 'fully control';
}

function list(names: string[]): string {
  if (names.length === 0) return 'no one yet';
  if (names.length === 1) return names[0]!;
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

const RESOURCE_WORD: Record<string, string> = {
  storage: 'storage account',
  'resource-group': 'resource group',
  subscription: 'subscription',
  folder: 'shared folder'
};

export function azureDocument(design: Design): string {
  const D: string[] = [];
  const domain = design.domain ?? 'your tenant';
  const date = new Date().toISOString().slice(0, 10);

  D.push(`# Access setup for ${domain}`);
  D.push('');
  D.push(
    `This explains, in plain language, the Microsoft Entra ID (Azure) access setup described on ${date}. ` +
      'A companion PowerShell script applies exactly what is written here. Read this first and confirm it matches what you intend.'
  );
  D.push('');

  // People & groups
  D.push('## Who gets access');
  D.push('');
  if (design.groups.length === 0) {
    D.push('No groups are defined yet.');
  } else {
    D.push('Access is given to groups, not to individuals. The groups are:');
    D.push('');
    for (const g of design.groups) {
      D.push(`- **${g.name}** — ${list(g.members)}.`);
    }
  }
  D.push('');

  // What they can reach
  D.push('## What each group can reach');
  D.push('');
  if (design.grants.length === 0 && design.adminRoles.length === 0) {
    D.push('No access has been granted yet.');
  } else {
    for (const gr of design.grants) {
      const res = design.resources.find((r) => r.name === gr.resource);
      const word = res ? RESOURCE_WORD[res.kind] ?? 'resource' : 'resource';
      D.push(`- **${gr.group}** can ${accessVerb(gr.access)} the ${word} \`${gr.resource}\`.`);
    }
    for (const a of design.adminRoles) {
      if (a.scope) {
        D.push(`- **${a.group}** can act as **${a.role}** on \`${a.scope}\`.`);
      } else if (a.justInTime) {
        D.push(
          `- **${a.group}** can become **${a.role}** only when needed (just-in-time). They are *eligible* for the role and activate it for a short window, rather than holding it all the time — a safer default for powerful roles.`
        );
      } else {
        D.push(`- **${a.group}** hold the **${a.role}** admin role.`);
      }
    }
  }
  D.push('');

  // Sign-in security
  D.push('## Sign-in security');
  D.push('');
  if (design.mfaRules.length === 0) {
    D.push('- No multi-factor authentication (MFA) requirement is set. Consider requiring MFA for everyone.');
  } else {
    for (const m of design.mfaRules) {
      const who = m.subject === 'Everyone' ? 'Everyone' : `Members of **${m.subject}**`;
      const except = m.except.length ? ` Excepted: ${list(m.except)} (break-glass accounts).` : '';
      D.push(`- ${who} must pass MFA to sign in.${except}`);
    }
  }
  if (design.emergencyAccounts.length) {
    D.push(
      `- Break-glass accounts (${list(design.emergencyAccounts.map((e) => e.name))}) are deliberately excluded from the sign-in policies, so the tenant can be recovered if a policy locks everyone else out. Keep their credentials sealed and monitored.`
    );
  }
  if (design.controls['block-legacy']) {
    D.push('- Legacy sign-in methods (older mail protocols that cannot do MFA) are blocked.');
  }
  if (design.controls['require-compliant-devices']) {
    D.push('- Sign-in is allowed only from compliant or Entra-joined (managed) devices.');
  }
  if (design.controls['audit-logging']) {
    D.push('- Audit and sign-in logs are kept for review (set up log export once, in the portal).');
  }
  D.push('');

  // Cost & governance
  const budgeted = design.resources.filter((r) => r.budget);
  const locked = design.resources.filter((r) => r.lock);
  const tagged = design.resources.filter((r) => r.tags && Object.keys(r.tags).length);
  if (budgeted.length || locked.length || tagged.length) {
    D.push('## Cost and governance');
    D.push('');
    for (const r of budgeted) {
      const b = r.budget!;
      const alert =
        b.alertThreshold !== undefined
          ? ` An alert is sent at ${b.alertThreshold}% of that${b.alertEmail ? `, by email to ${b.alertEmail}` : ', to the subscription owners'}.`
          : '';
      D.push(`- **\`${r.name}\`** has a ${b.period} spending budget of ${b.amount}.${alert} A budget tracks and warns about spend; it does not cap it.`);
    }
    for (const r of locked) {
      const what = r.lock === 'readonly' ? 'cannot be changed or deleted' : 'cannot be deleted';
      D.push(`- **\`${r.name}\`** is locked so it ${what} by accident. (Remove the lock first when you really mean to.)`);
    }
    for (const r of tagged) {
      const pairs = Object.entries(r.tags!)
        .map(([k, v]) => `${k} = ${v}`)
        .join(', ');
      D.push(`- **\`${r.name}\`** is tagged (${pairs}) for cost allocation and ownership.`);
    }
    D.push('');
  }

  // Guardrails (Azure Policy)
  if (design.policies.length) {
    D.push('## Guardrails (Azure Policy)');
    D.push('');
    D.push('These rules stop non-compliant resources from being created in the first place. They apply immediately once assigned (there is no review-first mode):');
    D.push('');
    for (const p of design.policies) {
      if (p.kind === 'allowed-locations') {
        D.push(`- Resources may only be created in: **${p.locations.join(', ')}**.`);
      } else if (p.kind === 'require-tag') {
        D.push(`- Every resource must carry a **\`${p.tag}\`** tag, or it is refused.`);
      } else {
        D.push(`- Virtual machines may only use these sizes: **${p.sizes.join(', ')}**.`);
      }
    }
    D.push('');
  }

  // How it is applied
  D.push('## How it is applied');
  D.push('');
  D.push('The script uses Microsoft’s official tools:');
  D.push('');
  D.push('- **Microsoft Graph PowerShell** creates the groups, adds members, assigns Entra admin roles, and creates the Conditional Access (sign-in) policies.');
  D.push('- **Azure PowerShell (Az)** hardens the storage accounts, grants each group its access as a role at the right scope, and sets any cost budgets, tags and locks.');
  D.push('');
  D.push('New sign-in policies are created in **report-only** mode first, so you can see who they would affect before turning them on.');
  D.push('');

  // What to check
  D.push('## Before you turn it on');
  D.push('');
  D.push('- Run it in a **test tenant** first, never straight into production.');
  D.push('- Make sure the user accounts already exist.');
  D.push('- Confirm at least two **break-glass** Global Administrator accounts exist and are excluded from the policies.');
  D.push('- Review each Conditional Access policy in report-only mode, then switch it to enforced.');
  D.push('');

  return D.join('\n');
}

export function onpremDocument(design: Design): string {
  const D: string[] = [];
  const domain = design.domain ?? 'your domain';
  const date = new Date().toISOString().slice(0, 10);

  D.push(`# Access setup for ${domain}`);
  D.push('');
  D.push(
    `This explains, in plain language, the on-premises Active Directory setup described on ${date}. ` +
      'A companion PowerShell script applies it. Read this first and confirm it matches what you intend.'
  );
  D.push('');

  // Groups (by OU where known)
  D.push('## Who gets access');
  D.push('');
  if (design.groups.length === 0) {
    D.push('No groups are defined yet.');
  } else {
    D.push('Access is given to groups, placed in organizational units (OUs):');
    D.push('');
    for (const g of design.groups) {
      const where = g.ou ? ` _(in ${g.ou})_` : '';
      D.push(`- **${g.name}**${where} — ${list(g.members)}.`);
    }
  }
  D.push('');

  // Access
  D.push('## What each group can reach');
  D.push('');
  if (design.grants.length === 0 && design.adminRoles.length === 0) {
    D.push('No access has been granted yet.');
  } else {
    for (const gr of design.grants) {
      D.push(`- **${gr.group}** can ${accessVerb(gr.access)} the shared folder \`${gr.resource}\`.`);
    }
    for (const a of design.adminRoles) {
      D.push(`- **${a.group}** are added to **${a.role}**.`);
    }
  }
  D.push('');

  // Hardening
  D.push('## Hardening');
  D.push('');
  const protectedGroups = design.groups.filter((g) => g.protectedUsers).map((g) => g.name);
  if (protectedGroups.length) {
    D.push(
      `- ${list(protectedGroups)} are added to **Protected Users**, which blocks credential caching and forces modern Kerberos — a strong protection for admin accounts. (Never add service or computer accounts; test first.)`
    );
  }
  const pw = design.passwordRules;
  if (pw.minLength !== undefined) {
    D.push(`- Passwords must be at least **${pw.minLength} characters**${pw.history !== undefined ? `, and the last ${pw.history} can’t be reused` : ''}.`);
  }
  if (pw.lockoutThreshold !== undefined) {
    D.push(`- Accounts lock after **${pw.lockoutThreshold} wrong password attempts**.`);
  }
  const byOu = new Map<string, string[]>();
  for (const r of design.ouRules) {
    const arr = byOu.get(r.ou) ?? [];
    arr.push(RULE_WORD[r.kind]);
    byOu.set(r.ou, arr);
  }
  for (const [ou, rules] of byOu) {
    D.push(`- Computers in **${ou}** are set to: ${list(rules)}.`);
  }
  if (design.controls['audit-logging']) {
    D.push('- Logon events are audited for review.');
  }
  if (protectedGroups.length === 0 && byOu.size === 0 && pw.minLength === undefined) {
    D.push('No extra hardening is set yet.');
  }
  D.push('');

  // How applied
  D.push('## How it is applied');
  D.push('');
  D.push('The script uses Microsoft’s official tools: the **ActiveDirectory** module (OUs, groups, members, password policy), the **GroupPolicy** module (the per-OU hardening policies), and **SMB/LAPS** settings applied to the affected computers.');
  D.push('');
  D.push('A few steps are left as marked manual notes because they need something beyond this design — LAPS policy, the enforce step for NTLM (it starts in audit mode), and deploying the SMB settings to the right machines.');
  D.push('');

  D.push('## Before you turn it on');
  D.push('');
  D.push('- Run it on a **lab domain controller** first, never straight into production.');
  D.push('- Make sure the user accounts already exist.');
  D.push('- Test **Protected Users** and the **password policy** with a pilot group — both affect the whole domain.');
  D.push('- Review the NTLM audit events before switching NTLM from audit to deny.');
  D.push('');

  return D.join('\n');
}
