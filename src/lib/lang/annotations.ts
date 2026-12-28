import type { Design } from './design';
import { roleFor } from './roles';

/**
 * The quiet right-edge note for each line: the exact role or effect of that
 * line, e.g. "Storage Blob Data Reader" or "Applies to people". Pure over the
 * Design; keyed by 1-based line number.
 */
export function lineAnnotations(design: Design): Map<number, string> {
  const out = new Map<number, string>();
  const resourceKind = new Map(design.resources.map((r) => [r.name, r.kind]));

  for (const r of design.resources) {
    if (r.kind !== 'folder' && r.azureId === undefined) {
      out.set(r.source.line, 'The script asks for its Azure ID');
    }
  }

  for (const g of design.grants) {
    const kind = resourceKind.get(g.resource);
    if (!kind) continue;
    const role = roleFor(kind, g.access);
    out.set(g.source.line, kind === 'folder' ? `Folder permission: ${role}` : role);
  }

  for (const a of design.adminRoles) {
    if (design.target === 'onprem') {
      out.set(a.source.line, 'Joins the existing group');
    } else if (a.scope === undefined) {
      out.set(a.source.line, 'Entra admin role (needs P1)');
    } else {
      out.set(a.source.line, a.role);
    }
  }

  for (const m of design.mfaRules) {
    out.set(m.source.line, 'Report-only until you switch it on');
  }

  for (const r of design.ouRules) {
    const text =
      r.kind === 'lock-screen'
        ? 'Applies to people'
        : r.kind === 'disable-llmnr'
          ? 'Stops a common password theft'
          : 'Applies to computers';
    out.set(r.source.line, text);
  }

  return out;
}
