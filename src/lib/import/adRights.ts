import type { RightId } from '../lang/design';
import type { Ace } from './types';

/**
 * What a raw Active Directory permission means in the words of the app.
 * Bit values: System.DirectoryServices.ActiveDirectoryRights (Microsoft Learn).
 * GUIDs: Active Directory schema and control access rights (Microsoft Learn).
 */
const CREATE_CHILD = 1;
const SELF = 8;
const WRITE_PROPERTY = 32;
const EXTENDED_RIGHT = 256;
const WRITE_DACL = 262144;
const WRITE_OWNER = 524288;
const GENERIC_ALL = 983551;
const GENERIC_WRITE = 131112;
/** The same two rights in their unmapped Windows form (ACCESS_MASK generic bits). */
const RAW_GENERIC_ALL = 0x10000000;
const RAW_GENERIC_WRITE = 0x40000000;

const MEMBER = 'bf9679c0-0de6-11d0-a285-00aa003049e2';
const MEMBERSHIP_SET = 'bc0ac240-79a9-11d0-9020-00c04fc2d4cf';
const RESET_PASSWORD = '00299570-246d-11d0-a768-00aa006e0529';
const GET_CHANGES = '1131f6aa-9c07-11d1-f79f-00c04fc2dcd2';
const GET_CHANGES_ALL = '1131f6ad-9c07-11d1-f79f-00c04fc2dcd2';
const USER_CLASS = 'bf967aba-0de6-11d0-a285-00aa003049e2';
const GROUP_CLASS = 'bf967a9c-0de6-11d0-a285-00aa003049e2';
const OU_CLASS = 'bf967aa5-0de6-11d0-a285-00aa003049e2';

/** ActiveDirectorySecurityInheritance: None 0, All 1, Descendents 2, SelfAndChildren 3, Children 4. */
const onItself = (a: Ace, cls: string) => a.inherit !== 2 && a.inherit !== 4 && (a.forClass === '' || a.forClass === cls);
const onChildren = (a: Ace, cls: string) => a.inherit !== 0 && (a.forClass === '' || a.forClass === cls);

function mask(a: Ace): number {
  let r = a.rights;
  if (r & RAW_GENERIC_ALL) r |= GENERIC_ALL;
  if (r & RAW_GENERIC_WRITE) r |= GENERIC_WRITE;
  return r;
}
const isFull = (a: Ace) => (mask(a) & GENERIC_ALL) === GENERIC_ALL && a.object === '';

/** 'other' = a real but narrow right with no words for it here. */
export type GroupRight = Extract<RightId, 'generic-all' | 'generic-write' | 'add-members' | 'self-join' | 'write-dacl' | 'write-owner'>;

function overGroup(a: Ace): { rights: GroupRight[]; other: boolean } {
  if (isFull(a)) return { rights: ['generic-all'], other: false };
  const r = mask(a);
  const rights: GroupRight[] = [];
  let other = false;
  if (r & WRITE_DACL) rights.push('write-dacl');
  if (r & WRITE_OWNER) rights.push('write-owner');
  if (r & WRITE_PROPERTY) {
    if (a.object === '') rights.push('generic-write');
    else if (a.object === MEMBER || a.object === MEMBERSHIP_SET) rights.push('add-members');
    else other = true;
  }
  if (r & SELF) {
    if (a.object === '' || a.object === MEMBER) rights.push('self-join');
    else other = true;
  }
  if (r & (EXTENDED_RIGHT | CREATE_CHILD)) other = true;
  return { rights, other };
}

/** A stronger right makes the weaker ones it includes noise. */
export function simplify(rights: Set<GroupRight>): Set<GroupRight> {
  if (rights.has('generic-all')) return new Set(['generic-all']);
  const out = new Set(rights);
  if (out.has('generic-write')) {
    out.delete('add-members');
    out.delete('self-join');
  } else if (out.has('add-members')) out.delete('self-join');
  return out;
}

/** Rights a permission written on a group gives over that group. */
export function rightsOnGroup(a: Ace): { rights: GroupRight[]; other: boolean } {
  return onItself(a, GROUP_CLASS) ? overGroup(a) : { rights: [], other: false };
}
/** Rights a permission on a unit (or the domain) gives over the groups inside it. */
export function rightsOnGroupsInside(a: Ace): { rights: GroupRight[]; other: boolean } {
  return onChildren(a, GROUP_CLASS) ? overGroup(a) : { rights: [], other: false };
}

export interface PeopleRights {
  reset: boolean;
  create: boolean;
  takeOver: boolean; // may rewrite the accounts themselves; no sentence for it
  unitItself: boolean; // may rewrite the unit's own permissions; no sentence for it
}
/** Rights a permission on a unit gives over the people inside it, and over the unit. */
export function rightsOnUnit(a: Ace, ownClass = OU_CLASS): PeopleRights {
  const r = mask(a);
  const full = isFull(a);
  const people = onChildren(a, USER_CLASS);
  const self = onItself(a, ownClass);
  return {
    reset: people && (full || ((r & EXTENDED_RIGHT) !== 0 && (a.object === '' || a.object === RESET_PASSWORD))),
    create: self && (r & CREATE_CHILD) !== 0 && (a.object === '' || a.object === USER_CLASS),
    takeOver: people && !full && ((r & (WRITE_DACL | WRITE_OWNER)) !== 0 || ((r & WRITE_PROPERTY) !== 0 && a.object === '')),
    unitItself: self && !full && (r & (WRITE_DACL | WRITE_OWNER)) !== 0
  };
}

/** Who may copy every password: both replication rights, or a right that includes them. */
export function replicators(domainAcl: Ace[]): Set<string> {
  const some = new Set<string>();
  const all = new Set<string>();
  for (const a of domainAcl) {
    if (a.deny || a.forClass !== '' || a.inherit === 2 || a.inherit === 4) continue;
    if ((mask(a) & EXTENDED_RIGHT) === 0) continue;
    if (a.object === '' || a.object === GET_CHANGES) some.add(a.who);
    if (a.object === '' || a.object === GET_CHANGES_ALL) all.add(a.who);
  }
  return new Set([...some].filter((s) => all.has(s)));
}
