/**
 * The control graph: a directed graph built from a Design, where a path means
 * "control (or privilege) flows this way". If you hold the FROM node, you can
 * use or seize the TO node.
 *
 *   - member/inheritance edges (control = false): the member wields the group's
 *     rights, but does not control the group.
 *   - control edges (control = true): the FROM node can take the TO node over.
 *
 * Every edge carries a plain-English sentence and the source line it came from,
 * so any answer the engine gives can be read back as a chain of the user's own
 * lines. Pure data + pure functions; no framework code.
 */
import { memberLine, type AccessRight, type Design, type RightId } from '../lang/design';
import { isAlwaysCritical, rightDef } from '../lang/rights';

export type NodeKind = 'person' | 'group' | 'unit' | 'resource' | 'domain';

export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  critical: boolean;
}

/** The reason an edge exists, for colouring and grouping. */
export type EdgeKind =
  | RightId
  | 'member' // a person is a member of a group (colon syntax)
  | 'grant-read'
  | 'grant-edit'
  | 'grant-own'
  | 'role' // "act as <role> [on <scope>]"
  | 'in-unit-person' // the unit holds this person (reachable once you control the unit's people)
  | 'in-unit-group'; // the unit holds this group

export interface GraphEdge {
  from: string; // node id
  to: string; // node id
  kind: EdgeKind;
  rightId?: RightId; // set when the edge comes from a catalogue right
  control: boolean; // true ⇒ FROM can seize TO; false ⇒ FROM only inherits TO's rights
  label: string; // the sentence, e.g. "Helpdesk can fully control Sales"
  line: number; // 1-based source line, or 0 when synthetic
}

export interface ControlGraph {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  out: Map<string, GraphEdge[]>;
  in: Map<string, GraphEdge[]>;
}

const DOMAIN_ID = 'domain:';

/**
 * A right over a unit reaches only one kind of thing in it: a password reset opens
 * its people, a group right opens its groups, and the others (its computers, new
 * accounts) open neither. So a unit has a separate node for each of the first two,
 * or one team's right would seem to open what only another team's right does.
 * They carry the unit's name, and unitOf() leads back to the unit itself.
 */
const PEOPLE = '#people';
const GROUPS = '#groups';
export function unitOf(id: string): string {
  const i = id.indexOf('#'); // never part of a name
  return i === -1 ? id : id.slice(0, i);
}
/** A node, and for a unit also its people and groups nodes, when it has them. */
export function facesOf(graph: ControlGraph, id: string): string[] {
  return id.startsWith('unit:') ? [id, id + PEOPLE, id + GROUPS].filter((x) => graph.nodes.has(x)) : [id];
}

function idOf(kind: NodeKind, name: string): string {
  return kind === 'domain' ? DOMAIN_ID : `${kind}:${name.toLowerCase()}`;
}

/** Build the control graph from a design. Deterministic and side-effect free. */
export function buildGraph(design: Design): ControlGraph {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const groupNames = new Set(design.groups.map((g) => g.name.toLowerCase()));
  const personNames = new Set(design.people.map((p) => p.name.toLowerCase()));
  /** Is a written subject a person or a group? Groups win ties. */
  const kindOf = (name: string): NodeKind =>
    !groupNames.has(name.toLowerCase()) && personNames.has(name.toLowerCase()) ? 'person' : 'group';

  const criticalByName = new Set(design.critical.map((c) => c.name.toLowerCase()));
  const isCriticalName = (name: string) => criticalByName.has(name.toLowerCase()) || isAlwaysCritical(name);

  function node(kind: NodeKind, name: string): GraphNode {
    const id = idOf(kind, name);
    let n = nodes.get(id);
    if (!n) {
      n = { id, kind, name, critical: kind === 'domain' ? true : isCriticalName(name) };
      nodes.set(id, n);
    }
    return n;
  }

  /** The part of a unit that holds its people or its groups. */
  function face(unit: string, part: string): GraphNode {
    const whole = node('unit', unit);
    const id = whole.id + part;
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { ...whole, id }));
    return n;
  }

  // The domain node always exists: it is the forest root / tenant, and critical.
  const domain = node('domain', design.domain ?? 'the domain');

  // --- Nodes for every named thing. ---
  for (const p of design.people) node('person', p.name);
  for (const g of design.groups) node('group', g.name);
  for (const o of design.ous) node('unit', o.name);
  for (const r of design.resources) node('resource', r.name);

  function edge(
    from: GraphNode,
    to: GraphNode,
    kind: EdgeKind,
    control: boolean,
    label: string,
    line: number,
    rightId?: RightId
  ): void {
    edges.push({ from: from.id, to: to.id, kind, control, label, line, ...(rightId ? { rightId } : {}) });
  }

  // --- Membership (colon syntax): a member wields its group's rights. ---
  for (const g of design.groups) {
    const gn = node('group', g.name);
    for (const m of g.members) {
      edge(node('person', m), gn, 'member', false, `${m} is a member of ${g.name}`, memberLine(g, m));
    }
  }

  // Which units a password reset / group-admin right reaches into.
  const pwResetUnits = new Set<string>();
  const groupAdminUnits = new Set<string>();

  // --- Catalogue rights. ---
  for (const r of design.rights) {
    const from = node(kindOf(r.from), r.from);
    const def = rightDef(r.id);
    const label = def.line(r.from, r.to, r.onGroups);

    if (r.id === 'member-of' || r.id === 'az-member-of') {
      edge(from, node('group', r.to), r.id, false, label, r.source.line, r.id);
      continue;
    }
    if (r.toKind === 'domain') {
      edge(from, domain, r.id, def.givesControl, label, r.source.line, r.id);
      continue;
    }
    if (r.toKind === 'group') {
      edge(from, node('group', r.to), r.id, def.givesControl, label, r.source.line, r.id);
      continue;
    }
    // r.toKind === 'unit'
    const opensPeople = r.id === 'force-change-password' || r.id === 'az-reset-password';
    const opensGroups = r.onGroups || r.id === 'az-add-members';
    const unit = opensPeople ? face(r.to, PEOPLE) : opensGroups ? face(r.to, GROUPS) : node('unit', r.to);
    edge(from, unit, r.id, def.givesControl, label, r.source.line, r.id);
    if (opensPeople) pwResetUnits.add(r.to.toLowerCase());
    if (opensGroups) groupAdminUnits.add(r.to.toLowerCase());
  }

  // --- Resource grants. ---
  for (const g of design.grants) {
    const from = node(kindOf(g.group), g.group);
    const kind: EdgeKind = g.access === 'read' ? 'grant-read' : g.access === 'edit' ? 'grant-edit' : 'grant-own';
    edge(from, node('resource', g.resource), kind, g.access !== 'read', `${g.group} can ${g.access} ${g.resource}`, g.source.line);
  }

  // --- Admin roles ("act as <role> [on <scope>]"). ---
  for (const a of design.adminRoles) {
    const from = node(kindOf(a.group), a.group);
    if (a.scope !== undefined) {
      edge(from, node('resource', a.scope), 'role', true, `${a.group} act as ${a.role} on ${a.scope}`, a.source.line);
    } else if (isAlwaysCritical(a.role)) {
      // A tenant/forest-wide privileged role effectively controls everything.
      edge(from, domain, 'role', true, `${a.group} act as ${a.role}`, a.source.line);
    }
    // Other unscoped roles are shown on the node itself, not as a control path.
  }

  // --- Expand units into the people/groups they hold, where a right reaches them. ---
  if (pwResetUnits.size || groupAdminUnits.size) {
    for (const p of design.people) {
      if (p.ou && pwResetUnits.has(p.ou.toLowerCase())) {
        edge(face(p.ou, PEOPLE), node('person', p.name), 'in-unit-person', true, `${p.name} is in ${p.ou}`, p.ouLine ?? p.source.line);
      }
    }
    for (const g of design.groups) {
      if (g.ou && groupAdminUnits.has(g.ou.toLowerCase())) {
        edge(face(g.ou, GROUPS), node('group', g.name), 'in-unit-group', true, `${g.name} is in ${g.ou}`, g.ouLine ?? g.source.line);
      }
    }
  }

  // Adjacency.
  const out = new Map<string, GraphEdge[]>();
  const inc = new Map<string, GraphEdge[]>();
  for (const id of nodes.keys()) {
    out.set(id, []);
    inc.set(id, []);
  }
  for (const e of edges) {
    out.get(e.from)!.push(e);
    inc.get(e.to)!.push(e);
  }

  return { nodes, edges, out, in: inc };
}

/** The graph of a design, built once: the checks and the diagram both need it. */
const graphs = new WeakMap<Design, ControlGraph>();
export function graphOf(design: Design): ControlGraph {
  let g = graphs.get(design);
  if (!g) graphs.set(design, (g = buildGraph(design)));
  return g;
}

export function nodeId(kind: NodeKind, name: string): string {
  return idOf(kind, name);
}
