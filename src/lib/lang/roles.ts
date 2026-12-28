import type { Access, ResourceKind } from './design';

/**
 * Exact role names for "can read / can edit / can own", by resource kind.
 * These strings are used verbatim in the generated scripts and in the
 * line-end annotations, so they must match the real role names.
 */
const ROLE_TABLE: Record<ResourceKind, Record<Access, string>> = {
  storage: {
    read: 'Storage Blob Data Reader',
    edit: 'Storage Blob Data Contributor',
    own: 'Storage Blob Data Owner'
  },
  'resource-group': {
    read: 'Reader',
    edit: 'Contributor',
    own: 'Owner'
  },
  subscription: {
    read: 'Reader',
    edit: 'Contributor',
    own: 'Owner'
  },
  folder: {
    read: 'Read',
    edit: 'Modify',
    own: 'Full Control'
  }
};

/** The exact role (Azure RBAC) or NTFS right that an access level maps to. */
export function roleFor(kind: ResourceKind, access: Access): string {
  return ROLE_TABLE[kind][access];
}
