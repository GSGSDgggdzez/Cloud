/**
 * The Design object: the whole meaning of the text, as pure data. Produced by
 * the parser, consumed by layout, checks and generators. No framework code.
 *
 * The text is the only saved state; a Design is always derivable from it.
 */

export type Target = 'azure' | 'onprem';

/** Where an item came from in the source text. Every item carries one. */
export interface SourceRef {
  line: number; // 1-based
  col: number; // 1-based, start of the item on the line
  raw: string; // the full source line, verbatim
}

export interface Person {
  name: string; // token as first used; the account name derives from this
  fullName?: string; // from "sara is Sara Peeters"
  ou?: string; // onprem: OU of the FIRST group that named them
  source: SourceRef; // first appearance
}

export interface Group {
  name: string;
  members: string[]; // person names, first-seen order
  ou?: string; // onprem: from "Finance in Staff: ..."
  protectedUsers?: boolean; // onprem: from "Admins must be protected users" (feeds AD-10)
  source: SourceRef;
}

export interface Ou {
  name: string;
  holdsPeople: boolean; // true if a group placed here has members (feeds check AD-4)
  source: SourceRef;
}

export type ResourceKind = 'storage' | 'resource-group' | 'subscription' | 'folder';

/** A monthly/quarterly/yearly Azure cost budget on a resource group or subscription. */
export interface Budget {
  amount: number; // in the subscription's billing currency
  period: 'monthly' | 'quarterly' | 'annually';
  alertThreshold?: number; // notify at this percent of the amount (1..1000); default 80
  alertEmail?: string; // who to email; absent ⇒ notify the scope's Owners
  source: SourceRef;
}

/** A management lock on an Azure resource or resource group. */
export type LockLevel = 'delete' | 'readonly';

export interface Resource {
  name: string; // declared name, or the \\server\share path for a folder
  kind: ResourceKind;
  azureId?: string; // from "... at /subscriptions/..."
  publicAccess?: boolean; // storage: true = "allows public access", false = "blocks public access" (STOR-1/2)
  secureTransfer?: boolean; // storage: true = "requires secure transfer" / HTTPS (STOR-3)
  budget?: Budget; // "<rg> has a monthly budget of $5000" (COST-1)
  lock?: LockLevel; // "lock <rg> from deletion" (LOCK-1)
  lockSource?: SourceRef;
  tags?: Record<string, string>; // "tag <rg> with owner=Engineering"
  tagsSource?: SourceRef;
  source: SourceRef;
}

export type Access = 'read' | 'edit' | 'own';
export interface Grant {
  group: string;
  resource: string; // resource name or folder path
  access: Access;
  source: SourceRef;
}

export interface AdminRole {
  group: string;
  role: string; // role name as written
  scope?: string; // the THING after "on" (Azure custom scope); absent = Entra admin role / AD group
  justInTime?: boolean; // from "... just in time" — eligible via PIM, not standing (PIM-1)
  source: SourceRef;
}

export interface MfaRule {
  subject: string; // group name, or 'Everyone'
  except: string[]; // pre-existing emergency accounts
  source: SourceRef;
}

export type OuRuleKind =
  | 'lock-screen'
  | 'block-usb'
  | 'disable-llmnr'
  | 'log-powershell'
  | 'require-smb-signing'
  | 'use-laps'
  | 'restrict-ntlm'
  | 'disable-smb1';
export interface OuRule {
  ou: string; // subject before "must"
  kind: OuRuleKind;
  minutes?: number; // lock-screen only
  source: SourceRef;
}

/** Tenant/forest-wide controls, from single-line statements like "Block legacy sign-in". */
export type ControlId =
  | 'block-legacy' // azure: block legacy authentication (CA-1)
  | 'require-compliant-devices' // azure: require compliant/managed devices (CA-2)
  | 'jit-admin' // azure: use PIM / just-in-time admin (PIM-1 default)
  | 'audit-logging'; // both: turn on audit logging (LOG-1)

export interface EmergencyAccount {
  name: string;
  source: SourceRef;
}

/**
 * A tenant/subscription-wide Azure Policy guardrail (a built-in Deny policy).
 * Assigned by display-name lookup, so no definition GUID is hardcoded.
 */
export type PolicyGuardrail =
  | { kind: 'allowed-locations'; locations: string[]; source: SourceRef } // "only allow resources in West Europe"
  | { kind: 'require-tag'; tag: string; source: SourceRef } // "require an owner tag"
  | { kind: 'allowed-vm-sizes'; sizes: string[]; source: SourceRef }; // "only allow VM sizes Standard_B2s"

export interface PasswordRules {
  minLength?: number;
  minLengthSource?: SourceRef;
  lockoutThreshold?: number;
  lockoutSource?: SourceRef;
  history?: number;
  historySource?: SourceRef;
}

export interface Design {
  target: Target;
  domain?: string; // undefined ⇒ the script asks when it runs
  people: Person[];
  groups: Group[];
  ous: Ou[];
  resources: Resource[];
  grants: Grant[];
  adminRoles: AdminRole[];
  mfaRules: MfaRule[];
  ouRules: OuRule[];
  passwordRules: PasswordRules;
  controls: Partial<Record<ControlId, SourceRef>>; // present ⇒ the control is declared
  emergencyAccounts: EmergencyAccount[];
  policies: PolicyGuardrail[]; // Azure Policy guardrails (allowed locations, required tags, VM sizes)
}

/** An empty design for the given target. */
export function emptyDesign(target: Target): Design {
  return {
    target,
    people: [],
    groups: [],
    ous: [],
    resources: [],
    grants: [],
    adminRoles: [],
    mfaRules: [],
    ouRules: [],
    passwordRules: {},
    controls: {},
    emergencyAccounts: [],
    policies: []
  };
}
