import dagre from '@dagrejs/dagre';
import type { Design } from '../lang/design';

/**
 * Pure diagram layout: Design -> positioned nodes, routed edges, OU frames,
 * and reachability. Consumed by the interactive canvas and the SVG renderer,
 * so neither draws differently from the other.
 */

export type NodeKind = 'person' | 'group' | 'resource' | 'admin' | 'password';

export interface LayoutNode {
  id: string;
  kind: NodeKind;
  label: string;
  sublabel?: string;
  line: number; // source line, for box -> editor selection
  x: number; // top-left
  y: number;
  w: number;
  h: number;
  mfa?: boolean; // group has an MFA rule
  person?: string; // for kind==='person', the canonical name
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  points: { x: number; y: number }[];
  labelX: number;
  labelY: number;
}

export interface LayoutFrame {
  id: string; // ou name
  label: string;
  badge?: string;
  empty?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutModel {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  frames: LayoutFrame[];
  width: number;
  height: number;
}

const SIZES = {
  person: { w: 150, h: 44 },
  group: { w: 176, h: 58 },
  resource: { w: 196, h: 58 },
  admin: { w: 196, h: 58 },
  password: { w: 196, h: 58 }
} as const;

// Fixed column centres keep the three columns under their headers.
const COL_X = { person: 110, group: 440, resource: 800 };
const FRAME_PAD = 16;
const FRAME_HEADER = 22;
const MARGIN = 28;

const RESOURCE_SUB: Record<string, string> = {
  storage: 'Storage account',
  'resource-group': 'Resource group',
  subscription: 'Subscription',
  folder: 'Shared folder'
};

function cap(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}

// Stable node ids, shared with the checks so findings attach to the right box.
export const personNodeId = (name: string) => `p:${name.toLowerCase()}`;
export const groupNodeId = (name: string) => `g:${name.toLowerCase()}`;
export const resourceNodeId = (name: string) => `r:${name.toLowerCase()}`;

export function layout(design: Design): LayoutModel {
  const nodes: LayoutNode[] = [];
  const byId = new Map<string, LayoutNode>();
  const add = (n: LayoutNode) => {
    nodes.push(n);
    byId.set(n.id, n);
  };

  const mfaGroups = new Set<string>();
  const hasEveryoneMfa = design.mfaRules.some((m) => m.subject === 'Everyone');
  for (const m of design.mfaRules) mfaGroups.add(m.subject.toLowerCase());

  const pid = personNodeId;
  const gid = groupNodeId;
  const rid = resourceNodeId;

  // People
  for (const p of design.people) {
    add({ id: pid(p.name), kind: 'person', label: p.name, line: p.source.line, person: p.name, ...zero('person') });
  }
  // Groups
  for (const g of design.groups) {
    const n = g.members.length;
    add({
      id: gid(g.name),
      kind: 'group',
      label: g.name,
      sublabel: `${n} ${n === 1 ? 'person' : 'people'}`,
      line: g.source.line,
      mfa: hasEveryoneMfa || mfaGroups.has(g.name.toLowerCase()),
      ...zero('group')
    });
  }
  // Resources
  for (const r of design.resources) {
    add({
      id: rid(r.name),
      kind: 'resource',
      label: r.name,
      sublabel: RESOURCE_SUB[r.kind] ?? r.kind,
      line: r.source.line,
      ...zero('resource')
    });
  }
  // Admin-role targets
  const adminTargets = new Map<string, string>(); // id -> label, de-duped
  for (const a of design.adminRoles) {
    const targetName = a.scope ?? a.role;
    const id = `a:${targetName.toLowerCase()}`;
    if (!byId.has(id) && !byId.has(rid(targetName))) {
      adminTargets.set(id, targetName);
      add({
        id,
        kind: 'admin',
        label: targetName,
        sublabel: design.target === 'onprem' ? 'Existing group' : a.scope ? 'Azure scope' : 'Entra role',
        line: a.source.line,
        ...zero('admin')
      });
    }
  }
  // Password rules box (on-premises)
  const hasPw =
    design.passwordRules.minLength !== undefined ||
    design.passwordRules.lockoutThreshold !== undefined ||
    design.passwordRules.history !== undefined;
  if (hasPw) {
    const min = design.passwordRules.minLength;
    add({
      id: 'pw',
      kind: 'password',
      label: 'Passwords',
      sublabel: min !== undefined ? `${min}+ characters` : 'password rules',
      line: design.passwordRules.minLengthSource?.line ?? 0,
      ...zero('password')
    });
  }

  // Edges
  const edges: LayoutEdge[] = [];
  const addEdge = (from: string, to: string, label?: string) => {
    if (!byId.has(from) || !byId.has(to)) return;
    edges.push({ id: `${from}->${to}`, from, to, ...(label ? { label } : {}), points: [], labelX: 0, labelY: 0 });
  };
  for (const g of design.groups) for (const m of g.members) addEdge(pid(m), gid(g.name));
  for (const gr of design.grants) addEdge(gid(gr.group), rid(gr.resource), `can ${gr.access}`);
  for (const a of design.adminRoles) {
    const targetName = a.scope ?? a.role;
    const to = byId.has(rid(targetName)) ? rid(targetName) : `a:${targetName.toLowerCase()}`;
    addEdge(gid(a.group), to, a.scope ? `act as ${a.role}` : 'act as');
  }

  // --- dagre for vertical ordering (we fix x by column) ---
  // On-premises, cluster nodes by OU so the OU frames get real vertical
  // separation and never overlap.
  const g = new dagre.graphlib.Graph({ compound: true });
  g.setGraph({ rankdir: 'LR', nodesep: 22, ranksep: 70, marginx: MARGIN, marginy: MARGIN });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: n.w, height: n.h });
  if (design.target === 'onprem') {
    const clusters = new Set<string>();
    const place = (nodeId: string, ou: string | undefined) => {
      if (!ou) return;
      const cid = `ou:${ou.toLowerCase()}`;
      if (!clusters.has(cid)) {
        g.setNode(cid, {});
        clusters.add(cid);
      }
      g.setParent(nodeId, cid);
    };
    for (const p of design.people) place(pid(p.name), p.ou);
    for (const grp of design.groups) place(gid(grp.name), grp.ou);
  }
  for (const e of edges) g.setEdge(e.from, e.to);
  dagre.layout(g);

  let minY = Infinity;
  for (const n of nodes) {
    const dn = g.node(n.id);
    if (dn && Number.isFinite(dn.y)) {
      n.y = dn.y - n.h / 2;
      minY = Math.min(minY, n.y);
    }
  }
  if (!Number.isFinite(minY)) minY = MARGIN;
  const dy = MARGIN - minY;
  for (const n of nodes) {
    n.x = COL_X[n.kind === 'admin' || n.kind === 'password' ? 'resource' : n.kind] - n.w / 2;
    n.y += dy;
  }

  // Route edges as orthogonal steps, right-centre -> left-centre.
  for (const e of edges) {
    const a = byId.get(e.from)!;
    const b = byId.get(e.to)!;
    const sx = a.x + a.w;
    const sy = a.y + a.h / 2;
    const ex = b.x;
    const ey = b.y + b.h / 2;
    const mx = (sx + ex) / 2;
    e.points = [
      { x: sx, y: sy },
      { x: mx, y: sy },
      { x: mx, y: ey },
      { x: ex, y: ey }
    ];
    e.labelX = mx;
    // Centre the label on the connector line so it reads inline (matches the design).
    e.labelY = (sy + ey) / 2;
  }

  // --- OU frames (on-premises) ---
  const frames: LayoutFrame[] = [];
  if (design.target === 'onprem') {
    let stackY = MARGIN;
    for (const ou of design.ous) {
      const members = nodes.filter(
        (n) =>
          (n.kind === 'person' && isPersonInOu(design, n.person!, ou.name)) ||
          (n.kind === 'group' && groupOu(design, n.label) === ou.name)
      );
      const badge = ouBadge(design, ou.name);
      if (members.length === 0) {
        frames.push({
          id: ou.name,
          label: ou.name,
          ...(badge ? { badge } : {}),
          empty: true,
          x: COL_X.person - SIZES.person.w / 2 - FRAME_PAD,
          y: 0, // placed after we know the full height
          w: COL_X.group - COL_X.person + SIZES.group.w,
          h: 64
        });
      } else {
        const x0 = Math.min(...members.map((m) => m.x)) - FRAME_PAD;
        const y0 = Math.min(...members.map((m) => m.y)) - FRAME_PAD - FRAME_HEADER;
        const x1 = Math.max(...members.map((m) => m.x + m.w)) + FRAME_PAD;
        const y1 = Math.max(...members.map((m) => m.y + m.h)) + FRAME_PAD;
        frames.push({ id: ou.name, label: ou.name, ...(badge ? { badge } : {}), x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        stackY = Math.max(stackY, y1);
      }
    }
    // Place empty frames below the populated content.
    for (const f of frames) {
      if (f.empty) {
        f.y = stackY + 20;
        stackY = f.y + f.h;
      }
    }
  }

  // Bounds
  let maxX = 0;
  let maxY = 0;
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  for (const f of frames) {
    maxX = Math.max(maxX, f.x + f.w);
    maxY = Math.max(maxY, f.y + f.h);
  }
  return { nodes, edges, frames, width: maxX + MARGIN, height: maxY + MARGIN };
}

function zero(kind: NodeKind) {
  return { x: 0, y: 0, w: SIZES[kind].w, h: SIZES[kind].h };
}

function groupOu(design: Design, groupName: string): string | undefined {
  return design.groups.find((g) => g.name === groupName)?.ou;
}
function isPersonInOu(design: Design, person: string, ou: string): boolean {
  return design.people.find((p) => p.name === person)?.ou === ou;
}
function ouBadge(design: Design, ou: string): string | undefined {
  const rules = design.ouRules.filter((r) => r.ou === ou);
  if (rules.length === 0) return undefined;
  if (rules.length === 1) {
    const r = rules[0]!;
    if (r.kind === 'lock-screen') return `Locks after ${r.minutes} min`;
  }
  return `${rules.length} rules`;
}

/** Reachability from a person: the node ids and edge ids to keep lit. */
export function reachFrom(model: LayoutModel, personId: string): { nodes: Set<string>; edges: Set<string> } {
  const keepNodes = new Set<string>([personId]);
  const keepEdges = new Set<string>();
  // person -> groups
  for (const e of model.edges) {
    if (e.from === personId) {
      keepNodes.add(e.to);
      keepEdges.add(e.id);
    }
  }
  // groups -> resources / admin targets
  for (const e of model.edges) {
    if (keepNodes.has(e.from) && e.from.startsWith('g:')) {
      keepNodes.add(e.to);
      keepEdges.add(e.id);
    }
  }
  return { nodes: keepNodes, edges: keepEdges };
}

/** One-line summary: "Sara can read finance-files, through Finance." */
export function reachSummary(design: Design, personName: string): string {
  const name = cap(personName);
  const groups = design.groups.filter((g) => g.members.some((m) => m.toLowerCase() === personName.toLowerCase()));
  const parts: string[] = [];
  for (const g of groups) {
    for (const gr of design.grants.filter((x) => x.group === g.name)) {
      parts.push(`can ${gr.access} ${gr.resource}, through ${g.name}`);
    }
    for (const a of design.adminRoles.filter((x) => x.group === g.name)) {
      parts.push(`acts as ${a.role}, through ${g.name}`);
    }
  }
  if (parts.length === 0) return `${name} can reach nothing yet.`;
  return `${name} ${parts.join('; ')}.`;
}
