import { CHECK_LIMITS } from '../lang/config';
import type { Design } from '../lang/design';
import { isAlwaysCritical, rightDef } from '../lang/rights';
import { graphOf, type ControlGraph, type GraphNode } from '../graph/graph';
import { controlReach, explain, findCycles, nearestController } from '../graph/queries';
import { groupNodeId, personNodeId, resourceNodeId } from '../layout/layout';
import { SEVERITY_ORDER, type Finding } from './types';

/**
 * The 11 security checks. Each is a pure function of the Design; all thresholds
 * come from CHECK_LIMITS. A check returns zero or more findings.
 */

function cap(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}
function appendLines(text: string, lines: string[]): string {
  const base = text.replace(/\s*$/, '');
  return base + '\n' + lines.join('\n') + '\n';
}
/** Append-one-line fix. */
function addFix(label: string, line: string) {
  return { label, apply: (t: string) => appendLines(t, [line]) };
}
/** Append several lines. */
function addLinesFix(label: string, lines: string[]) {
  return { label, apply: (t: string) => appendLines(t, lines) };
}
function groupHasAccess(design: Design, name: string): boolean {
  return design.grants.some((g) => g.group === name) || design.adminRoles.some((a) => a.group === name);
}
function membersOf(design: Design, groupName: string): string[] {
  return design.groups.find((g) => g.name === groupName)?.members ?? [];
}

// --- Azure ---

function mfa1(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const everyone = design.mfaRules.some((m) => m.subject === 'Everyone');
  const covered = new Set(design.mfaRules.map((m) => m.subject.toLowerCase()));
  const out: Finding[] = [];
  for (const g of design.groups) {
    if (!groupHasAccess(design, g.name)) continue;
    if (everyone || covered.has(g.name.toLowerCase())) continue;
    const res = design.grants.find((x) => x.group === g.name)?.resource;
    out.push({
      id: 'MFA-1',
      severity: 'high',
      message: `${g.name} has access without MFA`,
      reason: `A stolen password is enough to open ${res ?? 'its resources'}.`,
      line: g.source.line,
      nodeId: groupNodeId(g.name),
      shortLabel: 'no MFA',
      fix: { label: `Require MFA for ${g.name}`, apply: (t) => appendLines(t, [`${g.name} must use MFA`]) }
    });
  }
  return out;
}

function mfa2(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const out: Finding[] = [];
  for (const m of design.mfaRules) {
    if (m.except.length > 0) continue;
    out.push({
      id: 'MFA-2',
      severity: 'medium',
      message: `The MFA rule for ${m.subject} has no emergency account`,
      reason: 'If MFA breaks, nobody can sign in to repair it. Add two accounts after "except".',
      line: m.source.line,
      ...(m.subject !== 'Everyone' ? { nodeId: groupNodeId(m.subject) } : {}),
      shortLabel: 'no emergency account'
    });
  }
  return out;
}

const WHOLE_SUB_ROLES = new Set(['owner', 'contributor', 'user access administrator']);

function role1(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const subs = new Set(design.resources.filter((r) => r.kind === 'subscription').map((r) => r.name));
  const out: Finding[] = [];
  for (const g of design.grants) {
    if (!subs.has(g.resource) || g.access === 'read') continue;
    const role = g.access === 'own' ? 'Owner' : 'Contributor';
    out.push({
      id: 'ROLE-1',
      severity: 'high',
      message: `${g.group} has ${role} over the whole ${g.resource}`,
      reason: 'A subscription-wide role touches every resource; one mistake or breach affects everything.',
      line: g.source.line,
      nodeId: groupNodeId(g.group),
      shortLabel: 'owns the subscription'
    });
  }
  for (const a of design.adminRoles) {
    if (!a.scope || !subs.has(a.scope) || !WHOLE_SUB_ROLES.has(a.role.toLowerCase())) continue;
    out.push({
      id: 'ROLE-1',
      severity: 'high',
      message: `${a.group} has ${a.role} over the whole ${a.scope}`,
      reason: 'A subscription-wide role touches every resource; one mistake or breach affects everything.',
      line: a.source.line,
      nodeId: groupNodeId(a.group),
      shortLabel: 'subscription-wide role'
    });
  }
  return out;
}

function role2(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const admins = design.adminRoles.filter((a) => !a.scope && a.role.toLowerCase() === 'global administrator');
  if (admins.length === 0) return [];
  const people = new Set<string>();
  for (const a of admins) for (const m of membersOf(design, a.group)) people.add(m.toLowerCase());
  if (people.size < CHECK_LIMITS.GLOBAL_ADMIN_MAX) return [];
  const first = admins[0]!;
  return [
    {
      id: 'ROLE-2',
      severity: 'high',
      message: `${people.size} people are Global Administrator`,
      reason: 'Global Administrator can do anything in the tenant. Keep it to a few named people.',
      line: first.source.line,
      nodeId: groupNodeId(first.group),
      shortLabel: 'too many admins'
    }
  ];
}

function role3(design: Design): Finding[] {
  const adminGroupNames = new Set(design.adminRoles.map((a) => a.group));
  const inAdmin = new Set<string>();
  const inEveryday = new Set<string>();
  for (const g of design.groups) {
    const set = adminGroupNames.has(g.name) ? inAdmin : inEveryday;
    for (const m of g.members) set.add(m.toLowerCase());
  }
  const out: Finding[] = [];
  for (const p of design.people) {
    const name = p.name.toLowerCase();
    if (inAdmin.has(name) && inEveryday.has(name)) {
      out.push({
        id: 'ROLE-3',
        severity: 'high',
        message: `${cap(p.name)} is in an admin group and an everyday group`,
        reason: 'Everyday use of a privileged account widens the blast radius. Use a separate admin account.',
        line: p.source.line,
        nodeId: personNodeId(p.name),
        shortLabel: 'admin + everyday'
      });
    }
  }
  return out;
}

// --- On-premises ---

function ad1(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  const pr = design.passwordRules;
  const weakLen = pr.minLength === undefined || pr.minLength < CHECK_LIMITS.MIN_PASSWORD_LENGTH;
  const noLock = pr.lockoutThreshold === undefined;
  if (!weakLen && !noLock) return [];
  const issues: string[] = [];
  if (pr.minLength === undefined) issues.push('no minimum length is set');
  else if (weakLen) issues.push(`the minimum length is only ${pr.minLength}`);
  if (noLock) issues.push('accounts never lock after wrong guesses');

  const fix = {
    label: 'Strengthen passwords',
    apply: (t: string) => {
      let lines = t.split('\n');
      if (pr.minLengthSource && weakLen) {
        lines[pr.minLengthSource.line - 1] = `Passwords must have ${CHECK_LIMITS.MIN_PASSWORD_LENGTH} characters`;
      }
      const toAdd: string[] = [];
      if (pr.minLength === undefined) toAdd.push(`Passwords must have ${CHECK_LIMITS.MIN_PASSWORD_LENGTH} characters`);
      if (noLock) toAdd.push('Passwords must lock after 10 tries');
      let out = lines.join('\n');
      if (toAdd.length) out = appendLines(out, toAdd);
      return out;
    }
  };

  return [
    {
      id: 'AD-1',
      severity: 'high',
      message: 'Password policy is weak',
      reason: `Short or unlimited-guess passwords are easy to crack: ${issues.join(', and ')}.`,
      line: pr.minLengthSource?.line ?? pr.lockoutSource?.line ?? design.targetLine ?? 1,
      shortLabel: 'weak passwords',
      fix
    }
  ];
}

function ad2(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  const out: Finding[] = [];
  for (const g of design.grants) {
    const broad = /^(everyone|domain users)$/i.test(g.group);
    if (broad) {
      out.push({
        id: 'AD-2',
        severity: 'high',
        message: `${g.group} can reach ${g.resource}`,
        reason: 'Granting a folder to everyone defeats the point of access control.',
        line: g.source.line,
        nodeId: groupNodeId(g.group),
        shortLabel: 'too broad'
      });
    } else if (g.access === 'own') {
      out.push({
        id: 'AD-2',
        severity: 'high',
        message: `${g.group} can own ${g.resource}`,
        reason: 'Full Control lets the group change permissions and delete everything. Use Modify instead.',
        line: g.source.line,
        nodeId: groupNodeId(g.group),
        shortLabel: 'owns a folder'
      });
    }
  }
  return out;
}

function ad3(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  if (design.ouRules.some((r) => r.kind === 'disable-llmnr')) return [];
  return [
    {
      id: 'AD-3',
      severity: 'medium',
      message: 'LLMNR is still on',
      reason: 'LLMNR lets an attacker on the network capture password hashes. Turn it off.',
      line: design.ouRules[0]?.source.line ?? design.targetLine ?? 1,
      shortLabel: 'LLMNR on',
      fix: { label: 'Turn off LLMNR', apply: (t) => appendLines(t, ['Workstations must turn off LLMNR']) }
    }
  ];
}

function ad4(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  const peopleOus = new Set(design.ous.filter((o) => o.holdsPeople).map((o) => o.name));
  const computerKinds = new Set(['block-usb', 'disable-llmnr', 'log-powershell']);
  const out: Finding[] = [];
  for (const r of design.ouRules) {
    if (computerKinds.has(r.kind) && peopleOus.has(r.ou)) {
      out.push({
        id: 'AD-4',
        severity: 'medium',
        message: `A computer rule points at ${r.ou}, which holds people`,
        reason: 'Computer settings do nothing on a unit of people. Put computers in their own unit.',
        line: r.source.line,
        shortLabel: 'wrong unit'
      });
    }
  }
  return out;
}

function ad5(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  if (design.ouRules.some((r) => r.kind === 'log-powershell')) return [];
  return [
    {
      id: 'AD-5',
      severity: 'low',
      message: 'PowerShell activity is not logged',
      reason: 'Logging PowerShell helps you see what an attacker did after the fact.',
      line: design.ouRules[0]?.source.line ?? design.targetLine ?? 1,
      shortLabel: 'no PowerShell log',
      fix: { label: 'Log PowerShell', apply: (t) => appendLines(t, ['Workstations must log PowerShell']) }
    }
  ];
}

// --- Both ---

function gen1(design: Design): Finding[] {
  const out: Finding[] = [];
  // A right over something, or a place in another group, is a use too. So is being a built-in admin group.
  const hasUse = new Set(design.rights.map((r) => r.from.toLowerCase()));
  for (const g of design.groups) if (isAlwaysCritical(g.name)) hasUse.add(g.name.toLowerCase());
  for (const g of design.groups) {
    const empty = g.members.length === 0;
    const noAccess = !groupHasAccess(design, g.name) && !hasUse.has(g.name.toLowerCase());
    if (!empty && !noAccess) continue;
    out.push({
      id: 'GEN-1',
      severity: 'low',
      message: empty ? `${g.name} has no members` : `${g.name} has no role yet`,
      reason: 'Give the group a role, or remove it.',
      line: g.source.line,
      nodeId: groupNodeId(g.name),
      shortLabel: empty ? 'empty' : 'no role yet'
    });
  }
  return out;
}

// --- Azure / Entra ID hardening ---

function bg1(design: Design): Finding[] {
  if (design.target !== 'azure' || design.emergencyAccounts.length > 0) return [];
  return [
    {
      id: 'BG-1',
      severity: 'high',
      message: 'There is no emergency access (break-glass) account',
      reason:
        'If Conditional Access, MFA or federation breaks, a break-glass account is the only way back in. Microsoft recommends two cloud-only accounts.',
      line: design.adminRoles[0]?.source.line ?? design.targetLine ?? 1,
      shortLabel: 'no break-glass',
      fix: addLinesFix('Add two emergency accounts', [
        'break-glass-1 is an emergency account',
        'break-glass-2 is an emergency account'
      ])
    }
  ];
}

function bg2(design: Design): Finding[] {
  const n = design.emergencyAccounts.length;
  if (design.target !== 'azure' || n === 0 || n >= CHECK_LIMITS.EMERGENCY_ACCOUNTS_MIN) return [];
  return [
    {
      id: 'BG-2',
      severity: 'medium',
      message: `Only ${n} emergency account${n === 1 ? '' : 's'} — Microsoft recommends two`,
      reason: 'A second break-glass account covers the case where the first is lost or locked out.',
      line: design.emergencyAccounts[0]!.source.line,
      shortLabel: 'one break-glass',
      fix: addFix('Add a second emergency account', 'break-glass-2 is an emergency account')
    }
  ];
}

function ca1(design: Design): Finding[] {
  if (design.target !== 'azure' || design.controls['block-legacy']) return [];
  return [
    {
      id: 'CA-1',
      severity: 'high',
      message: 'Legacy sign-in is not blocked',
      reason: 'Legacy authentication protocols cannot do MFA, so they are the easiest way past it. Block them.',
      line: design.targetLine ?? 1,
      shortLabel: 'legacy auth open',
      fix: addFix('Block legacy sign-in', 'Block legacy sign-in')
    }
  ];
}

function ca2(design: Design): Finding[] {
  if (design.target !== 'azure' || design.controls['require-compliant-devices']) return [];
  return [
    {
      id: 'CA-2',
      severity: 'low',
      message: 'Compliant devices are not required',
      reason: 'Requiring a managed, compliant device stops sign-ins from unknown or unhealthy machines.',
      line: design.targetLine ?? 1,
      shortLabel: 'any device',
      fix: addFix('Require compliant devices', 'Require compliant devices')
    }
  ];
}

function pim1(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const out: Finding[] = [];
  for (const a of design.adminRoles) {
    if (a.justInTime) continue;
    out.push({
      id: 'PIM-1',
      severity: 'medium',
      message: `${a.group} holds ${a.role} permanently`,
      reason: 'Grant privileged roles just in time through PIM, so they are only active when needed.',
      line: a.source.line,
      nodeId: groupNodeId(a.group),
      shortLabel: 'standing role',
      fix: {
        label: 'Make it just-in-time',
        apply: (t: string) => {
          const lines = t.split('\n');
          const i = a.source.line - 1;
          if (lines[i] !== undefined && !/just[\s-]in[\s-]time/i.test(lines[i]!)) lines[i] = lines[i]! + ' just in time';
          return lines.join('\n');
        }
      }
    });
  }
  return out;
}

function log1(design: Design): Finding[] {
  if (design.controls['audit-logging']) return [];
  return [
    {
      id: 'LOG-1',
      severity: 'low',
      message: 'Audit logging is not turned on',
      reason: 'Without an audit trail you cannot see who did what, or investigate an incident afterwards.',
      line: design.targetLine ?? 1,
      shortLabel: 'no audit log',
      fix: addFix('Turn on audit logging', 'Turn on audit logging')
    }
  ];
}

function storageChecks(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const out: Finding[] = [];
  for (const r of design.resources) {
    if (r.kind !== 'storage') continue;
    if (r.publicAccess === true) {
      out.push({
        id: 'STOR-1',
        severity: 'high',
        message: `${r.name} allows public access`,
        reason: 'Anonymous public access exposes the data to the whole internet. Block it unless a scenario truly needs it.',
        line: r.source.line,
        nodeId: resourceNodeId(r.name),
        shortLabel: 'public access',
        fix: addFix(`Block public access on ${r.name}`, `${r.name} blocks public access`)
      });
    } else if (r.publicAccess === undefined) {
      out.push({
        id: 'STOR-2',
        severity: 'medium',
        message: `${r.name} does not block public access`,
        reason: 'Set the storage account to block anonymous public access so a stray container cannot leak.',
        line: r.source.line,
        nodeId: resourceNodeId(r.name),
        shortLabel: 'public not blocked',
        fix: addFix(`Block public access on ${r.name}`, `${r.name} blocks public access`)
      });
    }
    if (r.secureTransfer !== true) {
      out.push({
        id: 'STOR-3',
        severity: 'medium',
        message: `${r.name} does not require secure transfer`,
        reason: 'Require HTTPS (secure transfer) so data is encrypted in transit and cannot be read on the wire.',
        line: r.source.line,
        nodeId: resourceNodeId(r.name),
        shortLabel: 'no HTTPS',
        fix: addFix(`Require secure transfer on ${r.name}`, `${r.name} requires secure transfer`)
      });
    }
  }
  return out;
}

// COST-1: a resource group or subscription with no spend budget.
function cost1(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const out: Finding[] = [];
  for (const r of design.resources) {
    if (r.kind !== 'resource-group' && r.kind !== 'subscription') continue;
    if (r.budget) continue;
    out.push({
      id: 'COST-1',
      severity: 'low',
      message: `${r.name} has no spend budget`,
      reason: 'A budget warns you by email before a resource group or subscription runs up an unexpected bill.',
      line: r.source.line,
      nodeId: resourceNodeId(r.name),
      shortLabel: 'no budget',
      fix: addFix(`Add a monthly budget to ${r.name}`, `${r.name} has a monthly budget of $1000, alert at 80%`)
    });
  }
  return out;
}

// LOCK-1: a resource group with no management lock to stop accidental deletion.
function lock1(design: Design): Finding[] {
  if (design.target !== 'azure') return [];
  const out: Finding[] = [];
  for (const r of design.resources) {
    if (r.kind !== 'resource-group') continue;
    if (r.lock) continue;
    out.push({
      id: 'LOCK-1',
      severity: 'low',
      message: `${r.name} has no delete lock`,
      reason: 'A CanNotDelete lock stops a whole resource group being removed by accident or a bad script.',
      line: r.source.line,
      nodeId: resourceNodeId(r.name),
      shortLabel: 'no delete lock',
      fix: addFix(`Lock ${r.name} from deletion`, `lock ${r.name} from deletion`)
    });
  }
  return out;
}

// --- On-premises Active Directory hardening ---

function missingOuRule(
  design: Design,
  kind: Design['ouRules'][number]['kind'],
  id: string,
  severity: Finding['severity'],
  message: string,
  reason: string,
  shortLabel: string,
  fixLine: string,
  fixLabel: string
): Finding[] {
  if (design.target !== 'onprem' || design.ouRules.some((r) => r.kind === kind)) return [];
  return [
    {
      id,
      severity,
      message,
      reason,
      line: design.ouRules[0]?.source.line ?? design.targetLine ?? 1,
      shortLabel,
      fix: addFix(fixLabel, fixLine)
    }
  ];
}

function ad6(design: Design): Finding[] {
  return missingOuRule(
    design,
    'require-smb-signing',
    'AD-6',
    'medium',
    'SMB signing is not required',
    'Without SMB signing, an attacker on the network can relay or tamper with file-sharing traffic.',
    'no SMB signing',
    'Workstations must require SMB signing',
    'Require SMB signing'
  );
}
function ad7(design: Design): Finding[] {
  return missingOuRule(
    design,
    'use-laps',
    'AD-7',
    'medium',
    'Local administrator passwords are not managed (no LAPS)',
    'LAPS gives every machine a different, rotated local admin password, so one stolen password cannot open the rest.',
    'no LAPS',
    'Workstations must use LAPS',
    'Use LAPS'
  );
}
function ad8(design: Design): Finding[] {
  return missingOuRule(
    design,
    'restrict-ntlm',
    'AD-8',
    'low',
    'NTLM is not restricted',
    'NTLM is weak and relayable. Audit it, then restrict it in favour of Kerberos.',
    'NTLM open',
    'Workstations must restrict NTLM',
    'Restrict NTLM'
  );
}
function ad9(design: Design): Finding[] {
  return missingOuRule(
    design,
    'disable-smb1',
    'AD-9',
    'low',
    'SMBv1 is not disabled',
    'SMBv1 is obsolete and wormable (EternalBlue). Remove it everywhere.',
    'SMBv1 on',
    'Workstations must disable SMBv1',
    'Disable SMBv1'
  );
}

function ad10(design: Design): Finding[] {
  if (design.target !== 'onprem') return [];
  const adminGroupNames = new Set(design.adminRoles.map((a) => a.group));
  const out: Finding[] = [];
  for (const g of design.groups) {
    if (!adminGroupNames.has(g.name) || g.protectedUsers) continue;
    out.push({
      id: 'AD-10',
      severity: 'medium',
      message: `${g.name} is privileged but not in Protected Users`,
      reason:
        'The Protected Users group stops privileged credentials from being cached or used with weak protocols on member machines.',
      line: g.source.line,
      nodeId: groupNodeId(g.name),
      shortLabel: 'not protected',
      fix: addFix(`Add ${g.name} to Protected Users`, `${g.name} must be protected users`)
    });
  }
  return out;
}

// --- Access-map checks (step 5): read the control graph the user designed. ---

/** The diagram box id for a control-graph node, so a finding can highlight it. */
function boxId(n: GraphNode): string {
  switch (n.kind) {
    case 'person':
      return personNodeId(n.name);
    case 'group':
      return groupNodeId(n.name);
    case 'resource':
      return resourceNodeId(n.name);
    case 'unit':
      return `u:${n.name.toLowerCase()}`;
    case 'domain':
      return 'dom:';
  }
}

/** The diagram box id for a written subject (a group, or a person). */
function subjectBoxId(graph: ControlGraph, name: string): string {
  const lower = name.toLowerCase();
  return graph.nodes.has(`person:${lower}`) && !graph.nodes.has(`group:${lower}`) ? personNodeId(name) : groupNodeId(name);
}

/** Rights that rewrite permissions or replicate secrets — the classic escalation primitives. */
const DANGEROUS_RIGHTS = new Set<string>(['generic-all', 'write-dacl', 'edit-gpo', 'dcsync']);
/** Rights that make the holder the owner — silent, permanent full control. */
const OWNERSHIP_RIGHTS = new Set<string>(['owns', 'az-owns', 'write-owner']);

/** Groups that act as a tenant/forest-wide privileged role: effectively already critical. */
function topPrincipals(design: Design): Set<string> {
  const out = new Set<string>();
  for (const a of design.adminRoles) if (!a.scope && isAlwaysCritical(a.role)) out.add(a.group.toLowerCase());
  return out;
}

/**
 * The access-map security checks. They read the control graph built from the
 * design, so they catch escalation the line-by-line checks cannot see.
 *   PATH-1  a non-top principal has a control chain to a critical target.
 *   DANG-1  a permission-rewriting / secret-replicating right is used.
 *   OWN-1   an ownership right (silent full control) is used.
 *   CTRL-1  a privileged but non-critical group can be seized by someone else.
 *   GA-1    one principal can seize an over-broad number of things.
 *   NEST-1  a membership/control loop exists.
 */
function graphChecks(design: Design): Finding[] {
  const graph = graphOf(design);
  const out: Finding[] = [];
  const tops = topPrincipals(design);
  const isTop = (n: GraphNode) => n.kind === 'group' && tops.has(n.name.toLowerCase());

  // Principals that directly wield a control right (hold it, rather than inherit it through membership).
  const wielders = new Map<string, GraphNode>();
  for (const e of graph.edges) {
    if (!e.control || e.kind === 'in-unit-person' || e.kind === 'in-unit-group' || e.kind === 'member') continue;
    const from = graph.nodes.get(e.from)!;
    if (from.kind === 'group' || from.kind === 'person') wielders.set(from.id, from);
  }

  const reachOf = new Map([...wielders.keys()].map((id) => [id, controlReach(graph, id)]));

  // PATH-1: an escalation chain to a critical target.
  for (const from of wielders.values()) {
    if (from.critical || isTop(from)) continue;
    const reach = reachOf.get(from.id)!.critical;
    if (!reach) continue;
    out.push({
      id: 'PATH-1',
      severity: 'high',
      message: `${from.name} can take control of ${reach.node.name}`,
      reason: `A chain of rights reaches a critical target: ${explain(reach.path)}.`,
      line: reach.path.find((e) => e.control)!.line || (design.targetLine ?? 1),
      nodeId: boxId(from),
      shortLabel: 'reaches critical'
    });
  }

  // DANG-1 / OWN-1: inherently powerful rights, flagged wherever they appear.
  for (const r of design.rights) {
    const def = rightDef(r.id);
    const target = r.toKind === 'domain' ? 'the domain' : r.to;
    if (DANGEROUS_RIGHTS.has(r.id)) {
      out.push({
        id: 'DANG-1',
        severity: 'medium',
        message: `${r.from} holds a dangerous right over ${target}`,
        reason: `${def.meaning} (${def.exactName}). This is rarely needed and is a favourite escalation step.`,
        line: r.source.line,
        nodeId: subjectBoxId(graph, r.from),
        shortLabel: 'dangerous right'
      });
    } else if (OWNERSHIP_RIGHTS.has(r.id)) {
      out.push({
        id: 'OWN-1',
        severity: 'medium',
        message: `${r.from} owns ${target}`,
        reason:
          'The owner can always reset an object’s permissions and take full control, even with no other right — so ownership is silent, permanent control that is easy to miss.',
        line: r.source.line,
        nodeId: subjectBoxId(graph, r.from),
        shortLabel: 'ownership'
      });
    }
  }

  // CTRL-1: a privileged but non-critical group can be seized by another principal.
  const privileged = new Set([...design.grants, ...design.adminRoles].map((x) => x.group));
  for (const g of design.groups) {
    const gn = graph.nodes.get(`group:${g.name.toLowerCase()}`);
    if (!gn || gn.critical) continue;
    if (!privileged.has(g.name)) continue;
    const controller = nearestController(graph, gn.id);
    if (!controller) continue;
    out.push({
      id: 'CTRL-1',
      severity: 'medium',
      message: `${g.name} can be taken over by ${controller.node.name}`,
      reason: `${g.name} holds real access, so whoever controls it inherits that access: ${explain(controller.path)}.`,
      line: g.source.line,
      nodeId: groupNodeId(g.name),
      shortLabel: 'can be seized'
    });
  }

  // GA-1: one principal can seize an over-broad number of nodes.
  for (const from of wielders.values()) {
    if (from.critical) continue;
    const count = reachOf.get(from.id)!.seizable;
    if (count < CHECK_LIMITS.CONTROL_FANOUT_MAX) continue;
    out.push({
      id: 'GA-1',
      severity: 'medium',
      message: `${from.name} can control ${count} other things`,
      reason: 'One principal with this much reach is a single point of failure: compromise it and everything it controls falls too.',
      line: (graph.out.get(from.id) ?? []).find((e) => e.control)?.line || (design.targetLine ?? 1),
      nodeId: boxId(from),
      shortLabel: 'over-broad'
    });
  }

  // NEST-1: a membership/control loop.
  for (const loop of findCycles(graph)) {
    out.push({
      id: 'NEST-1',
      severity: 'medium',
      message: 'There is a membership loop',
      reason: `Groups that contain one another create a circular, confusing privilege set: ${explain(loop)}.`,
      line: loop[0]?.line ?? design.targetLine ?? 1,
      shortLabel: 'nesting loop'
    });
  }

  return out;
}

const CHECKS = [
  mfa1,
  mfa2,
  role1,
  role2,
  role3,
  ad1,
  ad2,
  ad3,
  ad4,
  ad5,
  gen1,
  bg1,
  bg2,
  ca1,
  ca2,
  pim1,
  log1,
  storageChecks,
  cost1,
  lock1,
  ad6,
  ad7,
  ad8,
  ad9,
  ad10,
  graphChecks
];

/** Checks that say "X is missing". An import cannot know that: the export file does not cover those settings. */
const NEEDS_FULL_PICTURE = new Set([
  'MFA-1', 'AD-1', 'AD-3', 'AD-5', 'AD-6', 'AD-7', 'AD-8', 'AD-9', 'GEN-1', 'BG-1', 'CA-1', 'CA-2', 'LOG-1', 'STOR-2', 'STOR-3', 'COST-1', 'LOCK-1'
]);

/** Run every check and return findings, most severe first. */
export function runChecks(design: Design): Finding[] {
  const all = CHECKS.flatMap((c) => c(design));
  const findings = design.imported ? all.filter((f) => !NEEDS_FULL_PICTURE.has(f.id)) : all;
  findings.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id) || a.line - b.line
  );
  return findings;
}

/** Count by severity, for the status card and panel badge. */
export function countBySeverity(findings: Finding[]) {
  return {
    high: findings.filter((f) => f.severity === 'high').length,
    medium: findings.filter((f) => f.severity === 'medium').length,
    low: findings.filter((f) => f.severity === 'low').length
  };
}
