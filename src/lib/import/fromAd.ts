import type { AdExport, AdGroup, ImportResult, Unsupported } from './types';
import { Namer } from './names';
import { Problems, Writer } from './writer';
import {
  replicators,
  rightsOnGroup,
  rightsOnGroupsInside,
  rightsOnUnit,
  simplify,
  type GroupRight
} from './adRights';

/** Well-known identities. RIDs and SIDs: "Security identifiers" on Microsoft Learn. */
const rid = (sid: string): number => (sid.startsWith('s-1-5-21-') ? Number(sid.slice(sid.lastIndexOf('-') + 1)) : NaN);
const BUILTIN = 's-1-5-32-';
const ADMINISTRATORS = BUILTIN + '544';
const USERS = BUILTIN + '545';
const ACCOUNT_OPERATORS = BUILTIN + '548';
const DOMAIN_USERS = 513;
const PROTECTED_USERS = 525;

/** Groups the app treats as critical by name. Only the real ones may carry that name. */
function criticalName(sid: string): string | undefined {
  if (sid === ADMINISTRATORS) return 'Administrators';
  return { 512: 'Domain Admins', 518: 'Schema Admins', 519: 'Enterprise Admins' }[rid(sid)];
}
const isBuiltIn = (sid: string) => sid.startsWith(BUILTIN) || rid(sid) < 1000;

/** These hold rights over everything by design: the system itself and the top administrators. */
function rulesAnyway(sid: string, domainSid: string): boolean {
  if (['s-1-5-18', 's-1-5-10', 's-1-3-0', 's-1-5-9', ADMINISTRATORS].includes(sid)) return true;
  // 498 and 519 belong to the forest; the others only count in this domain, not in a trusted one.
  return [498, 519].includes(rid(sid)) || ([512, 516, 521].includes(rid(sid)) && sid.startsWith(domainSid + '-'));
}
/** Appendix C, "Protected Accounts and Groups": they never inherit rights from the OU they are in. */
function isProtectedGroup(sid: string): boolean {
  return (
    [544, 548, 549, 550, 551, 552].some((n) => sid === BUILTIN + n) || [512, 516, 518, 519, 521, 526, 527].includes(rid(sid))
  );
}
const isProtectedAccount = (sid: string) => rid(sid) === 500 || rid(sid) === 502; // Administrator, krbtgt

const EVERYONE_LIKE: Record<string, string> = {
  's-1-1-0': 'Everyone',
  's-1-5-11': 'Authenticated Users (everyone who signs in)',
  's-1-5-7': 'Anonymous visitors'
};

const GROUP_VERB: Record<GroupRight | 'owns', string> = {
  'generic-all': 'fully control',
  'generic-write': 'manage',
  'add-members': 'add members to',
  'self-join': 'join',
  'write-dacl': 'change rights on',
  'write-owner': 'take over',
  owns: 'own'
};
/** Rights that also have a "groups in <unit>" sentence. */
const HAS_UNIT_FORM = new Set<GroupRight>(['generic-all', 'generic-write', 'add-members']);

export function fromAd(file: AdExport, anonymize: boolean): ImportResult {
  const namer = new Namer(anonymize);
  const problems = new Problems();
  const notes: string[] = [];

  const groupById = new Map(file.groups.map((g) => [g.id, g]));
  const personById = new Map(file.people.map((p) => [p.id, p]));
  const unitById = new Map(file.units.map((u) => [u.id, u]));

  // --- Who is directly in what. ---
  const domainUsers = file.groups.find((g) => rid(g.id) === DOMAIN_USERS);
  const people = new Map<string, Set<string>>(file.groups.map((g) => [g.id, new Set<string>()]));
  const children = new Map<string, Set<string>>(file.groups.map((g) => [g.id, new Set<string>()]));
  const byRid = new Map(file.groups.filter((g) => !Number.isNaN(rid(g.id))).map((g) => [rid(g.id), g.id]));
  let unknownParents = 0;
  for (const p of file.people) {
    const primary = p.primary === undefined ? undefined : byRid.get(p.primary);
    for (const g of [...p.memberOf, ...(primary ? [primary] : [])]) {
      if (people.has(g)) people.get(g)!.add(p.id);
      else unknownParents++;
    }
  }
  for (const c of file.groups) {
    for (const g of c.memberOf) {
      if (g === c.id) continue;
      if (children.has(g)) children.get(g)!.add(c.id);
      else unknownParents++;
    }
  }

  /** Everything inside a group, however deep. */
  function insideOf(start: string[]): Set<string> {
    const seen = new Set<string>(start);
    const queue = [...start];
    while (queue.length) {
      const g = queue.pop()!;
      for (const p of people.get(g) ?? []) seen.add(p);
      for (const c of children.get(g) ?? []) if (!seen.has(c)) (seen.add(c), queue.push(c));
    }
    return seen;
  }

  const shielded = insideOf(file.groups.filter((g) => isProtectedGroup(g.id)).map((g) => g.id));
  for (const p of file.people) if (isProtectedAccount(p.id)) shielded.add(p.id);

  const operators = groupById.get(ACCOUNT_OPERATORS);
  const operatorsEmpty = operators !== undefined && ![...insideOf([ACCOUNT_OPERATORS])].some((x) => personById.has(x));

  // --- Whose rights are written at all. ---
  let skippedAdmin = false;
  let skippedOperators = false;
  const anySid = [...groupById.keys(), ...personById.keys()].find((s) => s.startsWith('s-1-5-21-')) ?? '';
  const domainSid = anySid.slice(0, anySid.lastIndexOf('-'));
  const ignore = (sid: string): boolean => {
    if (rulesAnyway(sid, domainSid)) return (skippedAdmin = true);
    if (sid === ACCOUNT_OPERATORS && operatorsEmpty) return (skippedOperators = true);
    return false;
  };
  const known = (sid: string) => groupById.has(sid) || personById.has(sid);

  // --- Rights over each group: its own permissions, plus what it inherits from where it is. ---
  const over = new Map<string, Map<string, Set<GroupRight>>>(); // group -> holder -> rights
  const narrow = new Map<string, number>();
  let denies = 0;
  function give(group: string, who: string, rights: GroupRight[]): void {
    if (rights.length === 0 || who === group) return;
    const m = over.get(group)!;
    const set = m.get(who) ?? new Set<GroupRight>();
    for (const r of rights) set.add(r);
    m.set(who, set);
  }
  for (const g of file.groups) {
    over.set(g.id, new Map());
    for (const a of g.acl) {
      if (a.inherited && !g.protected) continue; // read from the unit instead
      if (ignore(a.who)) continue;
      if (a.deny) {
        denies++;
        continue;
      }
      const { rights, other } = rightsOnGroup(a);
      give(g.id, a.who, rights);
      if (other) narrow.set(a.who, (narrow.get(a.who) ?? 0) + 1);
    }
  }
  const groupsIn = new Map<string, AdGroup[]>();
  const peopleIn = new Map<string, string[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  for (const g of file.groups) push(groupsIn, g.unit && unitById.has(g.unit) ? g.unit : '', g);
  for (const p of file.people) push(peopleIn, p.unit && unitById.has(p.unit) ? p.unit : '', p.id);

  interface UnitRight {
    who: string;
    what: 'reset' | 'create' | 'takeOver' | 'unitItself';
    unit: string;
  }
  const unitRights: UnitRight[] = [];
  const places = [...file.units.map((u) => ({ id: u.id, acl: u.acl })), { id: '', acl: file.domainAcl }];
  for (const u of places) {
    const heirs = (groupsIn.get(u.id) ?? []).filter((g) => !g.protected && !isProtectedGroup(g.id));
    const reachable = (peopleIn.get(u.id) ?? []).some((p) => !shielded.has(p));
    const seen = new Set<string>();
    for (const a of u.acl) {
      if (ignore(a.who)) continue;
      if (a.deny) {
        denies++;
        continue;
      }
      const inside = rightsOnGroupsInside(a);
      for (const g of heirs) give(g.id, a.who, inside.rights);
      const r = rightsOnUnit(a);
      for (const what of ['reset', 'create', 'takeOver', 'unitItself'] as const) {
        if (!r[what] || seen.has(what + a.who)) continue;
        if ((what === 'reset' || what === 'takeOver') && !reachable) continue;
        seen.add(what + a.who);
        unitRights.push({ who: a.who, what, unit: u.id });
      }
    }
  }
  const copiers = [...replicators(file.domainAcl)].filter((s) => !ignore(s));

  // --- Which built-in groups are worth drawing. ---
  const holders = new Set<string>([...copiers, ...unitRights.map((r) => r.who)]);
  for (const m of over.values()) for (const who of m.keys()) holders.add(who);
  for (const g of file.groups) if (g.owner) holders.add(g.owner);

  let domainUsersUsed = false;
  if (domainUsers) {
    domainUsersUsed = holders.has(domainUsers.id) || domainUsers.memberOf.some((g) => g !== USERS && groupById.has(g));
    if (!domainUsersUsed) {
      people.get(domainUsers.id)!.clear();
      for (const c of children.values()) c.delete(domainUsers.id);
      notes.push('Domain Users (everyone) is left out: it holds no rights of its own.');
    }
  }
  const kept = new Set<string>();
  const queue: string[] = [];
  const keepGroup = (id: string) => {
    if (kept.has(id) || (domainUsers?.id === id && !domainUsersUsed)) return;
    kept.add(id);
    queue.push(id);
  };
  for (const g of file.groups) {
    if (!isBuiltIn(g.id) || criticalName(g.id) || people.get(g.id)!.size > 0 || holders.has(g.id)) keepGroup(g.id);
  }
  while (queue.length) for (const parent of groupById.get(queue.pop()!)!.memberOf) if (groupById.has(parent)) keepGroup(parent);
  const emptyBuiltIns = file.groups.length - kept.size - (domainUsers && !domainUsersUsed ? 1 : 0);
  if (emptyBuiltIns > 0) notes.push(`${emptyBuiltIns} empty built-in ${emptyBuiltIns === 1 ? 'group is' : 'groups are'} left out.`);

  // --- Names. Built-in admin groups first, so nothing else can take their names. ---
  const nameOf = new Map<string, string>();
  const groups = file.groups.filter((g) => kept.has(g.id));
  for (const g of groups) {
    const fixed = criticalName(g.id);
    if (fixed) nameOf.set(g.id, namer.keep('group', g.name, fixed));
  }
  for (const g of groups) {
    if (nameOf.has(g.id)) continue;
    // Built-in names are the same in every company, so they give nothing away.
    const builtIn = anonymize && isBuiltIn(g.id);
    nameOf.set(g.id, builtIn ? new Namer(false).name('group', g.name) : namer.name('group', g.name));
    if (builtIn) namer.keep('group', g.name, nameOf.get(g.id)!);
  }
  for (const p of file.people) nameOf.set(p.id, namer.name('person', p.name));
  const unitName = new Map<string, string>();
  for (const u of file.units) {
    const parent = u.parent ? unitById.get(u.parent)?.name : undefined;
    unitName.set(u.id, namer.name('unit', u.container ? `${u.name} container` : u.name, parent));
  }
  const say = (sid: string): string =>
    nameOf.get(sid) ?? EVERYONE_LIKE[sid] ?? (anonymize ? 'An account outside the file' : `An account outside the file (${sid.toUpperCase()})`);

  // --- Lines. ---
  const w = new Writer('onprem', anonymize ? undefined : file.domain);
  const counts = { memberships: 0, nestings: 0, rights: 0, owners: 0 };

  const inOrder = [...groups].sort((a, b) =>
    `${unitName.get(a.unit ?? '') ?? ''}\n${nameOf.get(a.id)}`.localeCompare(`${unitName.get(b.unit ?? '') ?? ''}\n${nameOf.get(b.id)}`)
  );
  for (const g of inOrder) {
    const members = [...people.get(g.id)!].map((p) => nameOf.get(p)!);
    counts.memberships += members.length;
    w.group(nameOf.get(g.id)!, unitName.get(g.unit ?? ''), members);
  }
  for (const g of inOrder) {
    for (const c of children.get(g.id)!) {
      if (!kept.has(c)) continue;
      if (w.right('member-of', nameOf.get(c)!, nameOf.get(g.id)!)) counts.nestings++;
      if (rid(g.id) === PROTECTED_USERS) w.protectedUsers(nameOf.get(c)!);
    }
  }

  function groupRight(who: string, id: GroupRight | 'owns', group: string): void {
    if (known(who)) {
      if (w.right(id, nameOf.get(who)!, nameOf.get(group)!)) id === 'owns' ? counts.owners++ : counts.rights++;
    } else {
      problems.add('warn', `${who}|${id}`, nameOf.get(group)!, (x) => `${say(who)} can ${GROUP_VERB[id]} ${x}. There is no way to write this in the text.`);
    }
  }
  for (const [unit, all] of groupsIn) {
    const list = all.filter((g) => kept.has(g.id));
    const rightsOf = list.map((g) => new Map([...over.get(g.id)!].map(([who, r]) => [who, simplify(r)] as const)));
    const tally = new Map<string, number>(); // holder|right -> how many groups here
    rightsOf.forEach((m) => {
      for (const [who, set] of m) for (const r of set) tally.set(`${who}|${r}`, (tally.get(`${who}|${r}`) ?? 0) + 1);
    });
    // One sentence for the whole unit, only when it is true for every group in it.
    const whole = new Set<string>();
    if (unit !== '' && list.length > 1) {
      for (const [key, n] of tally) {
        const [who, r] = key.split('|') as [string, GroupRight];
        const others = list.length - (list.some((g) => g.id === who) ? 1 : 0);
        if (n === others && known(who) && HAS_UNIT_FORM.has(r)) {
          whole.add(key);
          if (w.right(r, nameOf.get(who)!, unitName.get(unit)!, true)) counts.rights++;
        }
      }
    }
    list.forEach((g, i) => {
      for (const [who, set] of rightsOf[i]!) for (const r of set) if (!whole.has(`${who}|${r}`)) groupRight(who, r, g.id);
    });
  }
  for (const g of inOrder) if (g.owner && g.owner !== g.id && !ignore(g.owner)) groupRight(g.owner, 'owns', g.id);

  for (const r of unitRights) {
    const unit = r.unit === '' ? undefined : unitName.get(r.unit)!;
    const where = unit ?? 'the top of the domain';
    if (unit && known(r.who) && (r.what === 'reset' || r.what === 'create')) {
      if (w.right(r.what === 'reset' ? 'force-change-password' : 'create-child-user', nameOf.get(r.who)!, unit)) counts.rights++;
      continue;
    }
    const verb = {
      reset: 'reset passwords in',
      create: 'create people in',
      takeOver: 'change the accounts of the people in',
      unitItself: 'change the permissions of the unit'
    }[r.what];
    problems.add('warn', `${r.who}|${r.what}`, where, (x) => `${say(r.who)} can ${verb} ${x}. There is no way to write this in the text.`);
  }
  for (const u of file.units) {
    if (!u.owner || ignore(u.owner)) continue;
    const owner = u.owner;
    problems.add('warn', `${owner}|unit-owner`, unitName.get(u.id)!, (x) => `${say(owner)} owns the unit ${x}, so can change its permissions. There is no way to write this in the text.`);
  }
  for (const who of copiers) {
    if (known(who)) {
      if (w.right('dcsync', nameOf.get(who)!, 'the domain')) counts.rights++;
    } else problems.add('warn', `${who}|dcsync`, 'the domain', (x) => `${say(who)} can copy all passwords of ${x}. There is no way to write this in the text.`);
  }
  for (const o of file.others) {
    for (const g of o.memberOf) {
      if (!kept.has(g)) continue;
      const level = shielded.has(g) || g !== USERS ? 'warn' : 'info';
      problems.add(level, `${o.id}|member`, nameOf.get(g)!, (x) => `${say(o.id)} is a member of ${x}. Only groups and people from this domain can be written.`);
    }
  }

  // --- People. Someone an OU's reset right does not reach must not sit in that OU on the map. ---
  const resetUnits = new Set(unitRights.filter((r) => r.what === 'reset' && known(r.who)).map((r) => r.unit));
  let moved = 0;
  const placed = file.people.map((p) => {
    const unit = p.unit && unitById.has(p.unit) ? p.unit : undefined;
    const outside = unit !== undefined && shielded.has(p.id) && resetUnits.has(unit);
    if (outside) moved++;
    return { name: nameOf.get(p.id)!, ...(unit && !outside ? { unit: unitName.get(unit)! } : {}) };
  });

  // --- What to tell. ---
  if (moved) {
    notes.push(
      `${moved} admin ${moved === 1 ? 'account is' : 'accounts are'} written as "in no unit". Windows protects these accounts, so the right to reset passwords in their OU does not reach them.`
    );
  }
  if (skippedAdmin) notes.push('Domain Admins, Enterprise Admins, Administrators and Windows itself control everything by design. Those rights are not repeated line by line.');
  if (skippedOperators) notes.push('Account Operators has built-in rights over most groups, but nobody is in it, so they are left out.');
  if (file.units.some((u) => u.parent && unitById.has(u.parent))) notes.push('OUs inside other OUs are shown side by side. Rights they inherit are included.');
  const unused = file.units.filter((u) => !(groupsIn.get(u.id) ?? []).some((g) => kept.has(g.id)) && !peopleIn.has(u.id)).length;
  if (unused) notes.push(`${unused} ${unused === 1 ? 'OU holds' : 'OUs hold'} no groups or people. An empty OU only appears if someone has rights on it.`);
  if (domainUsersUsed) notes.push('Domain Users is included, because it holds rights: that means everyone in the domain.');
  notes.push('Not in the file: computers, service accounts, policies, folders, password rules, and rights set directly on one person.');

  const unsupported: Unsupported[] = problems.list('places');
  if (file.unreadableAcls > 0) {
    unsupported.unshift({ level: 'warn', text: `The permissions of ${file.unreadableAcls} ${file.unreadableAcls === 1 ? 'item' : 'items'} could not be read, so rights may be missing. Run the script with an account that can read them.` });
  }
  if (denies) unsupported.push({ level: 'info', text: `${denies} "deny" ${denies === 1 ? 'rule was' : 'rules were'} ignored. The map may show a right that a deny rule blocks.` });
  if (unknownParents) unsupported.push({ level: 'info', text: `${unknownParents} ${unknownParents === 1 ? 'membership points' : 'memberships point'} to a group that is not in the file (a mail group, for example).` });
  const narrowTotal = [...narrow.values()].reduce((a, b) => a + b, 0);
  if (narrowTotal) unsupported.push({ level: 'info', text: `${narrowTotal} narrow ${narrowTotal === 1 ? 'right' : 'rights'} on groups (such as changing a description) ${narrowTotal === 1 ? 'was' : 'were'} left out.` });

  const { text } = w.finish(placed, unsupported);
  return {
    text,
    title: anonymize || !file.domain ? 'Imported Active Directory' : `Imported from ${file.domain}`,
    report: {
      source: 'ad',
      anonymized: anonymize,
      counts: [
        { label: 'groups', one: 'group', n: groups.length },
        { label: 'people', one: 'person', n: file.people.length },
        { label: 'OUs', one: 'OU', n: file.units.length - unused },
        { label: 'memberships', one: 'membership', n: counts.memberships },
        { label: 'groups inside groups', one: 'group inside a group', n: counts.nestings },
        { label: 'rights', one: 'right', n: counts.rights },
        { label: 'owners', one: 'owner', n: counts.owners }
      ],
      renamed: namer.renamed,
      unsupported,
      notes
    }
  };
}
