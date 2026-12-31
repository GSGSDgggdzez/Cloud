/**
 * The catalogue of access rights — one entry per right, in one place.
 *
 * The parser, map, checks, scripts and docs all read from here, so adding a
 * right means adding one entry. Each entry carries what the right means, its
 * exact Windows/Azure name, the matching BloodHound edge (for people who know
 * that tool), a level, a line colour, whether it hands control to the other
 * side, how to recognise its sentence, and how to write that sentence back.
 *
 * Pure data + pure functions. No framework code.
 */
import type { RightId, Target } from './design';

export type Level = 'normal' | 'sensitive' | 'dangerous';
/** Colour keys shared with the SVG edge palette (layout/svg.ts). */
export type ColorKey = 'eMember' | 'eRead' | 'eEdit' | 'eOwn' | 'eAdmin';

export interface RightMatch {
  object: string; // the named group / unit / domain on the right of the sentence
  onGroups?: boolean; // "manage groups in Staff" — the right is over the groups in the unit
}

export interface RightDef {
  id: RightId;
  target: Target;
  /** Canonical verb used to write the sentence, e.g. "can add members to". */
  verb: string;
  /** What kind of thing the object is. "unit" = an OU (on-prem) or administrative unit (Azure). */
  toKind: 'group' | 'unit' | 'domain';
  /** For a unit-scoped right, what inside the unit it reaches. */
  unitTargets?: 'people' | 'computers' | 'groups';
  meaning: string; // plain English
  exactName: string; // the precise Windows or Azure name
  edge: string; // BloodHound edge name, '' when there is none
  level: Level;
  color: ColorKey;
  /** True when holding the right gives control over the other side (feeds the engine and checks). */
  givesControl: boolean;
  /**
   * Recognise this right in the words that follow "<subject> can ".
   * Returns the object (and whether it is the groups-in-a-unit form), or null.
   * Member-of is recognised from its own "is a member of" sentence, not here.
   */
  match(predicate: string): RightMatch | null;
  /** Write the canonical sentence for this right. */
  line(from: string, to: string, onGroups?: boolean): string;
}

/** Helper: "<verb> X" or, when allowed, "<verb> groups in X". */
function simple(verb: string): (p: string) => RightMatch | null {
  const re = new RegExp('^' + verb + '\\s+(.+)$', 'i');
  return (p) => {
    const m = p.match(re);
    return m ? { object: m[1]!.trim() } : null;
  };
}
function groupOrUnit(verb: string): (p: string) => RightMatch | null {
  const re = new RegExp('^' + verb + '\\s+(groups\\s+in\\s+)?(.+)$', 'i');
  return (p) => {
    const m = p.match(re);
    if (!m) return null;
    return { object: m[2]!.trim(), onGroups: Boolean(m[1]) };
  };
}

const ONPREM: RightDef[] = [
  {
    id: 'member-of', target: 'onprem', verb: 'is a member of', toKind: 'group',
    meaning: 'Group nesting: the member can do everything the group can do.',
    exactName: 'Group membership', edge: 'MemberOf', level: 'normal', color: 'eMember', givesControl: false,
    match: () => null, line: (f, t) => `${f} is a member of ${t}`
  },
  {
    id: 'add-members', target: 'onprem', verb: 'can add members to', toKind: 'group',
    meaning: 'Can add members to the group, so gains everything the group can do.',
    exactName: 'Write the member attribute', edge: 'AddMember', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: groupOrUnit('can add members to'),
    line: (f, t, g) => `${f} can add members to ${g ? 'groups in ' : ''}${t}`
  },
  {
    id: 'self-join', target: 'onprem', verb: 'can join', toKind: 'group',
    meaning: 'Can add itself to the group, so gains everything the group can do.',
    exactName: 'Add self (write member, self)', edge: 'AddSelf', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can join'), line: (f, t) => `${f} can join ${t}`
  },
  {
    id: 'generic-write', target: 'onprem', verb: 'can manage', toKind: 'group',
    meaning: 'Full write over the group, so can change its members.',
    exactName: 'Generic Write', edge: 'GenericWrite', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: groupOrUnit('can manage'),
    line: (f, t, g) => `${f} can manage ${g ? 'groups in ' : ''}${t}`
  },
  {
    id: 'generic-all', target: 'onprem', verb: 'can fully control', toKind: 'group',
    meaning: 'Full control of the group.',
    exactName: 'Generic All (Full Control)', edge: 'GenericAll', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: groupOrUnit('can fully control'),
    line: (f, t, g) => `${f} can fully control ${g ? 'groups in ' : ''}${t}`
  },
  {
    id: 'write-dacl', target: 'onprem', verb: 'can change rights on', toKind: 'group',
    meaning: 'Can rewrite the group’s permissions, so can grant itself anything over it.',
    exactName: 'Write DACL', edge: 'WriteDacl', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: simple('can change rights on'), line: (f, t) => `${f} can change rights on ${t}`
  },
  {
    id: 'write-owner', target: 'onprem', verb: 'can take over', toKind: 'group',
    meaning: 'Can make itself the owner, then take full control.',
    exactName: 'Write Owner', edge: 'WriteOwner', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: simple('can take over'), line: (f, t) => `${f} can take over ${t}`
  },
  {
    id: 'owns', target: 'onprem', verb: 'can own', toKind: 'group',
    meaning: 'Is the owner of the group, so can change its permissions and take full control.',
    exactName: 'Owner', edge: 'Owns', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: simple('can own'), line: (f, t) => `${f} can own ${t}`
  },
  {
    id: 'force-change-password', target: 'onprem', verb: 'can reset passwords in', toKind: 'unit', unitTargets: 'people',
    meaning: 'Can reset the passwords of the people in the unit, so can sign in as them.',
    exactName: 'Reset Password extended right', edge: 'ForceChangePassword', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can reset passwords in'), line: (f, t) => `${f} can reset passwords in ${t}`
  },
  {
    id: 'create-child-user', target: 'onprem', verb: 'can create people in', toKind: 'unit', unitTargets: 'people',
    meaning: 'Can create new user accounts in the unit.',
    exactName: 'Create Child (user object)', edge: '', level: 'sensitive', color: 'eEdit', givesControl: false,
    match: simple('can create people in'), line: (f, t) => `${f} can create people in ${t}`
  },
  {
    id: 'read-laps', target: 'onprem', verb: 'can read local admin passwords in', toKind: 'unit', unitTargets: 'computers',
    meaning: 'Can read the local administrator password of computers in the unit.',
    exactName: 'Windows LAPS password read right', edge: 'ReadLAPSPassword', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can read local admin passwords in'), line: (f, t) => `${f} can read local admin passwords in ${t}`
  },
  {
    id: 'admin-to', target: 'onprem', verb: 'can administer computers in', toKind: 'unit', unitTargets: 'computers',
    meaning: 'Is a local administrator on the computers in the unit.',
    exactName: 'Local Administrators membership', edge: 'AdminTo', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can administer computers in'), line: (f, t) => `${f} can administer computers in ${t}`
  },
  {
    id: 'can-rdp', target: 'onprem', verb: 'can remote into computers in', toKind: 'unit', unitTargets: 'computers',
    meaning: 'Can sign in to the computers in the unit over Remote Desktop.',
    exactName: 'Remote Desktop Users membership', edge: 'CanRDP', level: 'sensitive', color: 'eEdit', givesControl: false,
    match: simple('can remote into computers in'), line: (f, t) => `${f} can remote into computers in ${t}`
  },
  {
    id: 'can-psremote', target: 'onprem', verb: 'can run PowerShell on computers in', toKind: 'unit', unitTargets: 'computers',
    meaning: 'Can run PowerShell on the computers in the unit (Remote Management Users).',
    exactName: 'Remote Management Users membership', edge: 'CanPSRemote', level: 'sensitive', color: 'eEdit', givesControl: false,
    match: simple('can run powershell on computers in'), line: (f, t) => `${f} can run PowerShell on computers in ${t}`
  },
  {
    id: 'edit-gpo', target: 'onprem', verb: 'can edit policies on', toKind: 'unit', unitTargets: 'computers',
    meaning: 'Can edit the group policy of the unit, so controls its computers and the people who sign in there.',
    exactName: 'GenericWrite on the linked GPO', edge: 'GenericWrite (GPO)', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: simple('can edit policies on'), line: (f, t) => `${f} can edit policies on ${t}`
  },
  {
    id: 'dcsync', target: 'onprem', verb: 'can copy all passwords of the domain', toKind: 'domain',
    meaning: 'Can replicate every password hash from the domain, so effectively controls the domain.',
    exactName: 'DS-Replication-Get-Changes and Get-Changes-All', edge: 'DCSync', level: 'dangerous', color: 'eOwn', givesControl: true,
    match: (p) => (/^can copy all passwords of the domain$/i.test(p.trim()) ? { object: 'the domain' } : null),
    line: (f) => `${f} can copy all passwords of the domain`
  }
];

const AZURE: RightDef[] = [
  {
    id: 'az-member-of', target: 'azure', verb: 'is a member of', toKind: 'group',
    meaning: 'Group nesting: Azure roles on resources pass through to the member.',
    exactName: 'Group membership', edge: 'AZMemberOf', level: 'normal', color: 'eMember', givesControl: false,
    match: () => null, line: (f, t) => `${f} is a member of ${t}`
  },
  {
    id: 'az-owns', target: 'azure', verb: 'can own', toKind: 'group',
    meaning: 'Owns the group, so can change its members and its other owners.',
    exactName: 'Group owner', edge: 'AZOwns', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can own'), line: (f, t) => `${f} can own ${t}`
  },
  {
    id: 'az-reset-password', target: 'azure', verb: 'can reset passwords in', toKind: 'unit', unitTargets: 'people',
    meaning: 'Helpdesk Administrator for the administrative unit, so can reset its people’s passwords.',
    exactName: 'Helpdesk Administrator, scoped to the administrative unit', edge: 'AZResetPassword', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: simple('can reset passwords in'), line: (f, t) => `${f} can reset passwords in ${t}`
  },
  {
    id: 'az-add-members', target: 'azure', verb: 'can manage groups in', toKind: 'unit', unitTargets: 'groups',
    meaning: 'Groups Administrator for the administrative unit, so can manage its groups’ membership.',
    exactName: 'Groups Administrator, scoped to the administrative unit', edge: 'AZAddMembers', level: 'sensitive', color: 'eEdit', givesControl: true,
    match: (p) => {
      const m = p.match(/^can manage groups in\s+(.+)$/i);
      return m ? { object: m[1]!.trim(), onGroups: true } : null;
    },
    line: (f, t) => `${f} can manage groups in ${t}`
  }
];

export const RIGHTS: RightDef[] = [...ONPREM, ...AZURE];

const BY_ID = new Map<RightId, RightDef>(RIGHTS.map((r) => [r.id, r]));
export const rightDef = (id: RightId): RightDef => BY_ID.get(id)!;

/** The catalogue entries valid for a target, for the parser to try in order. */
export function rightsFor(target: Target): RightDef[] {
  return RIGHTS.filter((r) => r.target === target && r.id !== 'member-of' && r.id !== 'az-member-of');
}

/** The member-of entry for a target (recognised from its own sentence). */
export function memberOfDef(target: Target): RightDef {
  return rightDef(target === 'azure' ? 'az-member-of' : 'member-of');
}

/**
 * Always-critical things (reset for every design). Matched case-insensitively.
 * These are the high-value groups and identities an attacker aims for.
 */
export const ALWAYS_CRITICAL: string[] = [
  'Domain Admins',
  'Enterprise Admins',
  'Schema Admins',
  'Administrators',
  'Global Administrator',
  'Privileged Role Administrator',
  'Privileged Authentication Administrator'
];

export function isAlwaysCritical(name: string): boolean {
  const n = name.trim().toLowerCase();
  return ALWAYS_CRITICAL.some((c) => c.toLowerCase() === n) || n === 'the domain';
}
