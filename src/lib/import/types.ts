/**
 * The shape of an export file after it has been checked, and of the report the
 * user sees. The file comes from outside, so nothing in it is trusted: read.ts
 * copies only the fields below and ignores everything else.
 */

export const EXPORT_FORMAT = 'cloud-setup-designer-export';
export const EXPORT_VERSION = 1;

/** One raw Active Directory permission, exactly as Windows reports it. */
export interface Ace {
  who: string; // SID
  rights: number; // ActiveDirectoryRights bit mask
  object: string; // GUID the right is limited to, '' = everything
  forClass: string; // GUID of the kind of child that inherits it, '' = every kind
  inherit: number; // ActiveDirectorySecurityInheritance (0..4)
  deny: boolean;
  inherited: boolean;
}

export interface AdUnit {
  id: string;
  name: string;
  parent?: string;
  container: boolean; // a built-in container such as CN=Users, not an OU
  owner?: string;
  acl: Ace[];
}
export interface AdGroup {
  id: string; // SID
  name: string;
  unit?: string;
  memberOf: string[];
  owner?: string;
  protected: boolean; // permission inheritance is switched off
  acl: Ace[];
}
export interface AdPerson {
  id: string; // SID
  name: string; // sign-in name
  unit?: string;
  memberOf: string[];
  primary?: number; // primary group RID; Windows leaves that group out of memberOf
}
export interface AdExport {
  source: 'ad';
  domain?: string;
  units: AdUnit[];
  groups: AdGroup[];
  people: AdPerson[];
  others: { id: string; memberOf: string[] }[]; // e.g. Authenticated Users, accounts from other domains
  domainAcl: Ace[];
  unreadableAcls: number;
}

export interface EntraUnit {
  id: string;
  name: string;
  members: string[];
}
export interface EntraGroup {
  id: string;
  name: string;
  members: string[];
  owners: string[];
  assignable: boolean; // role-assignable, so shielded from ordinary group admins
}
export interface EntraRole {
  who: string;
  role: string;
  builtIn: boolean;
  scope: string; // '/', '/administrativeUnits/<id>' or something else
  eligible: boolean;
}
export interface AzureRole {
  who: string;
  whoType: string;
  role: string;
  scope: string;
}
export interface EntraExport {
  source: 'entra';
  domain?: string;
  units: EntraUnit[];
  groups: EntraGroup[];
  people: { id: string; name: string }[];
  roles: EntraRole[];
  azure: AzureRole[];
  subscriptions: { id: string; name: string }[];
  skipped: string[]; // which parts the script could not read
}

export type ExportFile = AdExport | EntraExport;

/** A problem with the file as a whole. The message is shown to the user as is. */
export class ImportError extends Error {}

export interface Renamed {
  kind: string;
  from: string;
  to: string;
}
/** Something in the file the text cannot say. 'warn' = it gives someone power, so look at it. */
export interface Unsupported {
  level: 'warn' | 'info';
  text: string;
}
export interface ImportReport {
  source: 'ad' | 'entra';
  anonymized: boolean;
  counts: { label: string; one: string; n: number }[];
  renamed: Renamed[];
  unsupported: Unsupported[];
  notes: string[];
}
export interface ImportResult {
  text: string;
  title: string;
  report: ImportReport;
}
