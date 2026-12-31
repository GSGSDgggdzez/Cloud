import type { Access, ResourceKind } from '../lang/design';
import { checkAzureId, checkName } from '../lang/chars';
import { RESERVED_WORDS } from '../lang/config';
import type { EntraExport, ImportResult } from './types';
import { Namer } from './names';
import { Problems, Writer } from './writer';

/**
 * A Helpdesk Administrator can only reset people who hold no admin role, or one
 * of these ("Who can reset passwords", Microsoft Learn). Anyone else is out of reach.
 */
const HELPDESK_CAN_RESET = new Set(
  [
    'Directory Readers',
    'Guest Inviter',
    'Helpdesk Administrator',
    'Message Center Reader',
    'Password Administrator',
    'Reports Reader',
    'User Experience Success Manager',
    'Usage Summary Reports Reader'
  ].map((r) => r.toLowerCase())
);

const PLAIN_ROLES: Record<string, Access> = { reader: 'read', contributor: 'edit', owner: 'own' };
const STORAGE_ROLES: Record<string, Access> = {
  'storage blob data reader': 'read',
  'storage blob data contributor': 'edit',
  'storage blob data owner': 'own'
};
/** Role names that are the same in every company, so they stay when names are hidden. */
const COMMON_AZURE_ROLES = new Set([...Object.keys(PLAIN_ROLES), ...Object.keys(STORAGE_ROLES), 'user access administrator', 'role based access control administrator', 'key vault administrator', 'virtual machine contributor', 'network contributor', 'storage account contributor', 'security admin', 'security reader', 'monitoring reader', 'cost management reader']);

const AU_SCOPE = '/administrativeunits/';

/** Words that change what a line means wherever they stand. Role names are never rewritten, so these are refused. */
const NOT_IN_ROLES = new Set<string>([...RESERVED_WORDS, 'has', 'allows', 'blocks', 'requires']);
function roleFits(role: string): boolean {
  return checkName(role).ok && !/\bjust[ -]in[ -]time$/i.test(role) && !role.split(' ').some((w) => NOT_IN_ROLES.has(w.toLowerCase()));
}

/** The kinds of Azure scope that have a sentence. */
function readScope(scope: string): { kind: ResourceKind; name: string; subscription: string } | undefined {
  const parts = scope.replace(/^\/+|\/+$/g, '').split('/');
  const l = parts.map((p) => p.toLowerCase());
  if (l[0] !== 'subscriptions' || !parts[1]) return undefined;
  const subscription = l[1]!;
  if (parts.length === 2) return { kind: 'subscription', name: parts[1], subscription };
  if (l[2] !== 'resourcegroups' || !parts[3]) return undefined;
  if (parts.length === 4) return { kind: 'resource-group', name: parts[3], subscription };
  if (parts.length === 8 && l[4] === 'providers' && l[5] === 'microsoft.storage' && l[6] === 'storageaccounts')
    return { kind: 'storage', name: parts[7]!, subscription };
  return undefined;
}

export function fromEntra(file: EntraExport, anonymize: boolean): ImportResult {
  const namer = new Namer(anonymize);
  const problems = new Problems();
  const notes: string[] = [];

  const groupById = new Map(file.groups.map((g) => [g.id, g]));
  const personIds = new Set(file.people.map((p) => p.id));
  const unitById = new Map(file.units.map((u) => [u.id, u]));
  const known = (id: string) => groupById.has(id) || personIds.has(id);

  const nameOf = new Map<string, string>();
  for (const g of file.groups) nameOf.set(g.id, namer.name('group', g.name));
  for (const p of file.people) nameOf.set(p.id, namer.name('person', p.name));
  const unitName = new Map(file.units.map((u) => [u.id, namer.name('unit', u.name)]));
  const say = (id: string) => nameOf.get(id) ?? (anonymize ? 'An app or account outside the file' : `An app or account outside the file (${id})`);

  const hiddenRoles = new Map<string, string>();
  function roleName(role: string, common: boolean): string {
    if (!anonymize || common) return role;
    if (!hiddenRoles.has(role)) hiddenRoles.set(role, `Custom role ${hiddenRoles.size + 1}`);
    return hiddenRoles.get(role)!;
  }

  // --- Roles inside an administrative unit, and who they cannot touch. ---
  const auOf = (scope: string) => (scope.toLowerCase().startsWith(AU_SCOPE) ? scope.toLowerCase().slice(AU_SCOPE.length) : undefined);
  const resetUnits = new Set<string>();
  const groupUnits = new Set<string>();
  for (const r of file.roles) {
    const au = auOf(r.scope);
    if (!au || r.eligible || !known(r.who) || !unitById.has(au)) continue;
    if (r.role.toLowerCase() === 'helpdesk administrator') resetUnits.add(au);
    if (r.role.toLowerCase() === 'groups administrator') groupUnits.add(au);
  }
  const outOfReach = new Set<string>();
  for (const g of file.groups) if (g.assignable) for (const p of [...g.members, ...g.owners]) outOfReach.add(p);
  for (const r of file.roles) {
    // A role that is only eligible does not protect anyone: their password can be reset, and the role activated after.
    if (r.eligible || HELPDESK_CAN_RESET.has(r.role.toLowerCase())) continue;
    outOfReach.add(r.who);
    for (const p of groupById.get(r.who)?.members ?? []) outOfReach.add(p);
  }

  // --- One unit per person and group: the one where someone has rights comes first. ---
  const unitOf = new Map<string, string>();
  const elsewhere = new Set<string>();
  let shieldedPeople = 0;
  let shieldedGroups = 0;
  const important = (u: string) => (resetUnits.has(u) || groupUnits.has(u) ? 0 : 1);
  for (const u of [...file.units].sort((a, b) => important(a.id) - important(b.id))) {
    for (const m of u.members) {
      if (!known(m)) continue;
      if (personIds.has(m) && resetUnits.has(u.id) && outOfReach.has(m)) {
        shieldedPeople++;
        continue;
      }
      if (groupUnits.has(u.id) && groupById.get(m)?.assignable) {
        shieldedGroups++;
        continue;
      }
      if (!unitOf.has(m)) unitOf.set(m, u.id);
      else elsewhere.add(`${nameOf.get(m)} is also in ${unitName.get(u.id)}`);
    }
  }

  // --- Lines. ---
  const w = new Writer('azure', anonymize ? undefined : file.domain);
  const counts = { memberships: 0, nestings: 0, owners: 0, roles: 0, azure: 0 };
  let otherMembers = 0;
  let otherOwners = 0;

  const inOrder = [...file.groups].sort((a, b) =>
    `${unitName.get(unitOf.get(a.id) ?? '') ?? ''}\n${nameOf.get(a.id)}`.localeCompare(`${unitName.get(unitOf.get(b.id) ?? '') ?? ''}\n${nameOf.get(b.id)}`)
  );
  for (const g of inOrder) {
    const members = g.members.filter((m) => personIds.has(m)).map((m) => nameOf.get(m)!);
    counts.memberships += members.length;
    otherMembers += g.members.filter((m) => !known(m)).length;
    w.group(nameOf.get(g.id)!, unitName.get(unitOf.get(g.id) ?? ''), members);
  }
  for (const g of inOrder) {
    for (const m of g.members) {
      if (m !== g.id && groupById.has(m) && w.right('az-member-of', nameOf.get(m)!, nameOf.get(g.id)!)) counts.nestings++;
    }
    for (const o of g.owners) {
      if (!personIds.has(o)) otherOwners++;
      else if (w.right('az-owns', nameOf.get(o)!, nameOf.get(g.id)!)) counts.owners++;
    }
  }

  const standing = new Set(file.roles.filter((r) => !r.eligible).map((r) => `${r.who}|${r.role}|${r.scope}`));
  let both = 0;
  for (const r of file.roles) {
    const role = roleName(r.role, r.builtIn);
    const lower = r.role.toLowerCase();
    const how = r.eligible ? 'can activate' : 'holds';
    if (r.eligible && standing.has(`${r.who}|${r.role}|${r.scope}`)) {
      both++;
      continue;
    }
    const au = auOf(r.scope);
    const place = r.scope === '/' ? 'the whole tenant' : au ? unitName.get(au) ?? 'a unit outside the file' : 'one app or object';
    const refuse = (why: string) =>
      problems.add('warn', `${r.who}|${role}|${how}|${why}`, place, (x) => `${say(r.who)} ${how} ${role} for ${x}. ${why}`);

    if (!known(r.who)) refuse('Only groups and people in the file can be written.');
    else if (r.scope === '/') {
      if (!roleFits(role)) refuse('The role name uses words or characters the text cannot hold.');
      else if (w.role(nameOf.get(r.who)!, role, undefined, r.eligible)) counts.roles++;
    } else if (au && unitById.has(au) && !r.eligible && lower === 'helpdesk administrator') {
      if (w.right('az-reset-password', nameOf.get(r.who)!, unitName.get(au)!)) counts.roles++;
    } else if (au && unitById.has(au) && !r.eligible && lower === 'groups administrator') {
      if (w.right('az-add-members', nameOf.get(r.who)!, unitName.get(au)!, true)) counts.roles++;
    } else refuse('There is no sentence for this role in a smaller scope.');
  }

  // --- Azure roles. ---
  const subscriptionName = new Map(file.subscriptions.map((s) => [s.id, s.name]));
  const resources = new Map<string, { name: string; kind: ResourceKind }>();
  for (const r of file.azure) {
    const at = readScope(r.scope);
    const role = roleName(r.role, COMMON_AZURE_ROLES.has(r.role.toLowerCase()));
    const place = anonymize ? (at ? `a ${at.kind.replace('-', ' ')}` : 'another Azure scope') : r.scope;
    const refuse = (why: string) =>
      problems.add('warn', `${r.who}|${role}|azure|${why}`, place, (x) => `${say(r.who)} holds ${role} on ${x}. ${why}`);
    if (!known(r.who)) {
      refuse(r.whoType === 'Unknown' ? 'Azure could not say who this is.' : 'Only groups and people in the file can be written.');
      continue;
    }
    if (!at) {
      refuse('Only subscriptions, resource groups and storage accounts can be written.');
      continue;
    }
    const access = (at.kind === 'storage' ? STORAGE_ROLES : PLAIN_ROLES)[r.role.toLowerCase()];
    if (!access && !roleFits(role)) {
      refuse('The role name uses words or characters the text cannot hold.');
      continue;
    }
    const key = r.scope.toLowerCase().replace(/\/+$/, '');
    let res = resources.get(key);
    if (!res) {
      const subscription = subscriptionName.get(at.subscription);
      const original = at.kind === 'subscription' ? subscription || at.name : at.name;
      res = { name: namer.name('resource', original, subscription), kind: at.kind };
      resources.set(key, res);
      const id = r.scope.replace(/\/+$/, '');
      w.resource(res.name, res.kind, !anonymize && checkAzureId(id).ok ? id : undefined);
    }
    const who = nameOf.get(r.who)!;
    if (access ? w.grant(who, access, res.name) : w.role(who, role, res.name, false)) counts.azure++;
  }

  // --- What to tell. ---
  if (!anonymize && file.people.length) notes.push('People are written by display name with dots for spaces. Emails and sign-in names are not in the file.');
  if (shieldedPeople)
    notes.push(`${shieldedPeople} ${shieldedPeople === 1 ? 'person is' : 'people are'} left out of a unit where Helpdesk can reset passwords. They hold an admin role, and Microsoft does not let Helpdesk reset those.`);
  if (shieldedGroups)
    notes.push(`${shieldedGroups} role-assignable ${shieldedGroups === 1 ? 'group is' : 'groups are'} left out of a unit with a Groups Administrator, who is not allowed to manage ${shieldedGroups === 1 ? 'it' : 'them'}.`);
  if (both) notes.push(`${both} ${both === 1 ? 'role is' : 'roles are'} both active and "just in time". They are written as active, which is how they were when you ran the script.`);
  const SKIPPED: Record<string, string> = {
    eligible: 'Just-in-time roles could not be read (this needs Entra ID P2 or Governance, and a role such as Global Reader). Some admins may be missing.',
    azure: 'Azure roles on subscriptions were not read.',
    units: 'Administrative units could not be read.',
    owners: 'The owners of some groups could not be read.',
    members: 'The members of some groups could not be read, so people may be missing from them.',
    subscription: 'The roles of at least one subscription could not be read.'
  };
  const unsupported = problems.list('places');
  for (const s of new Set(file.skipped)) {
    const text = SKIPPED[s];
    if (text) unsupported.unshift({ level: 'warn', text });
  }
  if (elsewhere.size) {
    const some = [...elsewhere];
    unsupported.push({
      level: 'warn',
      text: `The text allows one unit each, so ${some.length === 1 ? 'this is' : `${some.length} of these are`} missing: ${some.slice(0, 5).join(', ')}${some.length > 5 ? ', ...' : ''}.`
    });
  }
  if (otherMembers) unsupported.push({ level: 'info', text: `${otherMembers} group ${otherMembers === 1 ? 'member is' : 'members are'} not a person or security group in the file (a device, for example).` });
  if (otherOwners) unsupported.push({ level: 'info', text: `${otherOwners} group ${otherOwners === 1 ? 'owner is' : 'owners are'} not a person in the file.` });
  notes.push('Not in the file: MFA and Conditional Access rules, emergency accounts, apps, mail groups, and just-in-time group membership.');

  const { text } = w.finish(
    file.people.map((p) => ({ name: nameOf.get(p.id)!, ...(unitOf.has(p.id) ? { unit: unitName.get(unitOf.get(p.id)!)! } : {}) })),
    unsupported
  );
  return {
    text,
    title: anonymize || !file.domain ? 'Imported Entra ID' : `Imported from ${file.domain}`,
    report: {
      source: 'entra',
      anonymized: anonymize,
      counts: [
        { label: 'groups', one: 'group', n: file.groups.length },
        { label: 'people', one: 'person', n: file.people.length },
        { label: 'units', one: 'unit', n: file.units.length },
        { label: 'memberships', one: 'membership', n: counts.memberships },
        { label: 'groups inside groups', one: 'group inside a group', n: counts.nestings },
        { label: 'owners', one: 'owner', n: counts.owners },
        { label: 'admin roles', one: 'admin role', n: counts.roles },
        { label: 'Azure roles', one: 'Azure role', n: counts.azure }
      ],
      renamed: namer.renamed,
      unsupported,
      notes
    }
  };
}
