import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ImportError,
  type Ace,
  type ExportFile
} from './types';

/**
 * Turn the bytes of an export file into checked data. Nothing in the file is
 * trusted: unknown fields are ignored, wrong types are dropped or refused, and
 * no text from the file is ever run or shown as HTML.
 */

/** Windows PowerShell writes UTF-16 or a BOM depending on how the file was saved. */
export function decodeFile(buffer: ArrayBuffer): string {
  const b = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
  const encoding = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(buffer); // the decoder drops the BOM
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** PowerShell can turn a one-item list into the bare item, and an empty one into null. */
function list(v: unknown): unknown[] {
  if (v === null || v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}
const objects = (v: unknown): Obj[] => list(v).filter(isObj);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Ids are compared without caring about case; GUIDs come in both. */
const id = (v: unknown): string => str(v).trim().toLowerCase();
const ids = (v: unknown): string[] => [...new Set(list(v).map(id).filter((s) => s !== ''))];
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : 0);

function optional<K extends string>(key: K, value: string): { [P in K]?: string } {
  return (value === '' ? {} : { [key]: value }) as { [P in K]?: string };
}

/** Keep the first of each id, and only things that have one. */
function unique<T extends { id: string }>(items: T[]): T[] {
  const seen = new Map<string, T>();
  for (const it of items) if (it.id !== '' && !seen.has(it.id)) seen.set(it.id, it);
  return [...seen.values()];
}

const NO_GUID = '00000000-0000-0000-0000-000000000000';
const guid = (v: unknown): string => {
  const g = id(v);
  return g === NO_GUID ? '' : g;
};

function acl(v: unknown): Ace[] {
  return objects(v)
    .map((a) => ({
      who: id(a.who),
      rights: int(a.rights),
      object: guid(a.object),
      forClass: guid(a.forClass),
      inherit: int(a.inherit),
      deny: a.deny === true,
      inherited: a.inherited === true
    }))
    .filter((a) => a.who !== '' && a.rights !== 0);
}

function domainOf(v: unknown): { domain?: string } {
  const d = str(v).trim();
  return /^[A-Za-z0-9.-]+$/.test(d) && d.includes('.') ? { domain: d } : {};
}

export function readExport(text: string): ExportFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError('This file is not valid JSON. Choose the .json file the export script made. If the script stopped halfway, run it again.');
  }
  if (!isObj(raw) || raw.format !== EXPORT_FORMAT) {
    throw new ImportError('This is not an export made by the Cloud setup designer script.');
  }
  if (raw.version !== EXPORT_VERSION) {
    throw new ImportError('This file was made by a different version of the export script. Download the script again and re-run it.');
  }

  if (raw.source === 'ad') {
    const units = unique(
      objects(raw.units).map((u) => ({
        id: id(u.id),
        name: str(u.name),
        ...optional('parent', id(u.parent)),
        container: u.container === true,
        ...optional('owner', id(u.owner)),
        acl: acl(u.acl)
      }))
    );
    const groups = unique(
      objects(raw.groups).map((g) => ({
        id: id(g.id),
        name: str(g.name),
        ...optional('unit', id(g.unit)),
        memberOf: ids(g.memberOf),
        ...optional('owner', id(g.owner)),
        protected: g.protected === true,
        acl: acl(g.acl)
      }))
    );
    const taken = new Set(groups.map((g) => g.id));
    const people = unique(
      objects(raw.people).map((p) => ({
        id: id(p.id),
        name: str(p.name),
        ...optional('unit', id(p.unit)),
        memberOf: ids(p.memberOf),
        ...(int(p.primary) > 0 ? { primary: int(p.primary) } : {})
      }))
    ).filter((p) => !taken.has(p.id));
    if (groups.length === 0 && people.length === 0) {
      throw new ImportError('The file holds no groups and no people, so there is nothing to import.');
    }
    return {
      source: 'ad',
      ...domainOf(raw.domain),
      units,
      groups,
      people,
      others: unique(objects(raw.others).map((o) => ({ id: id(o.id), memberOf: ids(o.memberOf) }))),
      domainAcl: acl(raw.domainAcl),
      unreadableAcls: int(raw.unreadableAcls)
    };
  }

  if (raw.source === 'entra') {
    const groups = unique(
      objects(raw.groups).map((g) => ({
        id: id(g.id),
        name: str(g.name),
        members: ids(g.members),
        owners: ids(g.owners),
        assignable: g.assignable === true
      }))
    );
    const taken = new Set(groups.map((g) => g.id));
    const people = unique(objects(raw.people).map((p) => ({ id: id(p.id), name: str(p.name) }))).filter((p) => !taken.has(p.id));
    if (groups.length === 0 && people.length === 0) {
      throw new ImportError('The file holds no groups and no people, so there is nothing to import.');
    }
    return {
      source: 'entra',
      ...domainOf(raw.domain),
      units: unique(objects(raw.units).map((u) => ({ id: id(u.id), name: str(u.name), members: ids(u.members) }))),
      groups,
      people,
      roles: objects(raw.roles)
        .map((r) => ({
          who: id(r.who),
          role: str(r.role).trim(),
          builtIn: r.builtIn === true,
          scope: str(r.scope).trim(),
          eligible: r.eligible === true
        }))
        .filter((r) => r.who !== '' && r.role !== ''),
      azure: objects(raw.azure)
        .map((r) => ({ who: id(r.who), whoType: str(r.whoType), role: str(r.role).trim(), scope: str(r.scope).trim() }))
        .filter((r) => r.role !== '' && r.scope !== ''),
      subscriptions: unique(objects(raw.subscriptions).map((s) => ({ id: id(s.id), name: str(s.name) }))),
      skipped: list(raw.skipped).map(str)
    };
  }

  throw new ImportError('The file does not say whether it comes from Active Directory or Entra ID.');
}
