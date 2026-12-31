/** Builds small export files the way the PowerShell scripts write them. */
export const D = 'S-1-5-21-1-2-3';
export const RIGHTS = { createChild: 1, self: 8, writeProperty: 32, extended: 256, writeDacl: 262144, writeOwner: 524288, genericWrite: 131112, genericAll: 983551 };
export const GUID = {
  none: '00000000-0000-0000-0000-000000000000',
  member: 'bf9679c0-0de6-11d0-a285-00aa003049e2',
  reset: '00299570-246d-11d0-a768-00aa006e0529',
  changes: '1131f6aa-9c07-11d1-f79f-00c04fc2dcd2',
  changesAll: '1131f6ad-9c07-11d1-f79f-00c04fc2dcd2',
  user: 'bf967aba-0de6-11d0-a285-00aa003049e2',
  group: 'bf967a9c-0de6-11d0-a285-00aa003049e2'
};
type Any = Record<string, unknown>;
export const ace = (who: string, rights: number, more: Any = {}): Any => ({
  who, rights, object: GUID.none, forClass: GUID.none, inherit: 0, deny: false, inherited: false, ...more
});
export const unit = (id: string, name: string, more: Any = {}): Any => ({ id, name, parent: '', container: false, owner: `${D}-512`, acl: [], ...more });
export const group = (rid: number | string, name: string, more: Any = {}): Any => ({
  id: typeof rid === 'number' ? `${D}-${rid}` : rid, name, unit: '', memberOf: [], owner: `${D}-512`, protected: false, acl: [], ...more
});
export const person = (rid: number, name: string, more: Any = {}): Any => ({ id: `${D}-${rid}`, name, unit: '', memberOf: [], primary: 513, ...more });
export const ad = (more: Any = {}): Any => ({
  format: 'cloud-setup-designer-export', version: 1, source: 'ad', domain: 'corp.example.com',
  units: [], groups: [], people: [], others: [], domainAcl: [], unreadableAcls: 0, ...more
});
export const entra = (more: Any = {}): Any => ({
  format: 'cloud-setup-designer-export', version: 1, source: 'entra', domain: 'contoso.com',
  units: [], groups: [], people: [], roles: [], azure: [], subscriptions: [], skipped: [], ...more
});
export const bytes = (v: unknown): ArrayBuffer => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)).buffer as ArrayBuffer;
