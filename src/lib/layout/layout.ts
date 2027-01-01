import dagre from '@dagrejs/dagre';
import { memberLine, type AccessRight, type Design, type RightId } from '../lang/design';
import { type ColorKey, isAlwaysCritical, rightDef } from '../lang/rights';
import { graphOf, nodeId as graphNodeId } from '../graph/graph';
import { layered, type Box, type Link } from './layered';
import { selectView, type HiddenKeys, type RawEdge, type View } from './view';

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
  graphId?: string; // the matching control-graph node id, for the details panel
  folded?: string; // set when this box stands for a folded OU: the OU's name
}

export type EdgeRel = 'member' | 'grant' | 'admin' | 'right';

/** One line between two boxes. It can stand for several rights: see items. */
export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  rel: EdgeRel; // of the strongest item
  colorKey: ColorKey; // of the strongest item
  items: RawEdge[]; // every relationship this line stands for
  points: { x: number; y: number }[]; // [start, control1, control2, end] — a cubic branch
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
  view: View; // the view really drawn (see Selection)
  leftOut: number; // how many boxes "Everything" would add
  available: ColorKey[]; // colours whose toggle changes something here
  foldedInto: Map<string, string>; // box id -> the folded OU box standing for it
}

const SIZES = {
  person: { w: 150, h: 44 },
  group: { w: 176, h: 58 },
  resource: { w: 196, h: 58 },
  admin: { w: 196, h: 58 },
  password: { w: 196, h: 58 }
} as const;

export const FRAME_PAD = 16;
export const FRAME_HEADER = 22;
/** Width of the unfold arrow at the right end of a folded OU's box. */
export const FOLD_ICON = 24;
const MARGIN = 28;
const FRAME_MARGIN = 12;
const EMPTY_FRAME = { w: 300, h: 64, gap: 20 };

export const badgeWidth = (badge: string) => badge.length * 6.6 + 16;
/** The least width at which a frame's title and its badge fit side by side. */
export const frameTitleWidth = (f: { label: string; badge?: string }) =>
  26 + f.label.length * 7.6 + (f.badge ? 12 + badgeWidth(f.badge) + 10 : 10);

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

export interface LayoutOptions {
  /** Leave people out; each group box already says how many it holds. */
  hidePeople?: boolean;
  /** With hidePeople: groups of at most this many people still show them. */
  smallGroup?: number;
  /** With hidePeople: the one group whose members are shown anyway. */
  openGroup?: string | null;
  /** Which relationships to draw. Default 'all'. */
  view?: View;
  /** Colours toggled off, per view. */
  hidden?: Partial<HiddenKeys>;
  /** OUs folded into one box (names, any letter case). On-premises only. */
  folded?: string[];
  /** The pinned box (graph id or "box:<id>"): drawn even if the view would leave it out. */
  focus?: string | null;
}

/** A group with more people than this stands for them, unless the user asks to see everyone. */
export const SMALL_GROUP = 5;

/**
 * The people to draw. When people are hidden, some still get a box:
 * members of a small group or of the open one, anyone who holds access directly (hiding them would
 * hide a real access line), and anyone in no group (no box would stand for them).
 */
function visiblePeople(design: Design, opts: LayoutOptions): Design['people'] {
  if (!opts.hidePeople) return design.people;
  const lower = (s: string) => s.toLowerCase();
  const groupNames = new Set(design.groups.map((g) => lower(g.name)));
  const subjects = new Set(
    [...design.rights.map((r) => r.from), ...design.grants.map((g) => g.group), ...design.adminRoles.map((a) => a.group)]
      .map(lower)
      .filter((n) => !groupNames.has(n))
  );
  const grouped = new Set(design.groups.flatMap((g) => g.members.map(lower)));
  const open = opts.openGroup ? lower(opts.openGroup) : null;
  const opened = new Set(
    design.groups
      .filter((g) => lower(g.name) === open || g.members.length <= (opts.smallGroup ?? 0))
      .flatMap((g) => g.members.map(lower))
  );
  return design.people.filter((p) => {
    const n = lower(p.name);
    return opened.has(n) || subjects.has(n) || !grouped.has(n);
  });
}

/**
 * Finds the boxes that stand for a box id in this model: itself when drawn, or,
 * for a hidden person, the groups they belong to, or the folded OU around either.
 * Keeps findings visible either way. Built once, then asked per finding.
 */
export function boxFinder(design: Design, model: LayoutModel): (id: string) => string[] {
  const drawn = new Set(model.nodes.map((n) => n.id));
  const stand = (x: string) => (drawn.has(x) ? x : model.foldedInto.get(x));
  let groupsOf: Map<string, string[]> | null = null; // person box id -> group box ids
  return (id) => {
    const self = stand(id);
    if (self) return [self];
    if (!id.startsWith('p:')) return [];
    if (!groupsOf) {
      groupsOf = new Map();
      for (const g of design.groups) {
        for (const m of g.members) {
          const list = groupsOf.get(personNodeId(m));
          if (list) list.push(groupNodeId(g.name));
          else groupsOf.set(personNodeId(m), [groupNodeId(g.name)]);
        }
      }
    }
    const found = (groupsOf.get(id) ?? []).map(stand);
    return [...new Set(found)].filter((x) => x !== undefined && drawn.has(x)) as string[];
  };
}
export function boxesFor(design: Design, model: LayoutModel, id: string): string[] {
  return boxFinder(design, model)(id);
}

/** Weakest to strongest: a merged line takes the colour of the strongest right on it. */
const STRENGTH: ColorKey[] = ['eMember', 'eRead', 'eEdit', 'eAdmin', 'eOwn'];
const ACCESS_COLOR: Record<string, ColorKey> = { read: 'eRead', edit: 'eEdit', own: 'eOwn' };

/** Merge everything between the same two boxes, in the same direction, into one line. */
function mergeEdges(raw: RawEdge[]): LayoutEdge[] {
  const byPair = new Map<string, RawEdge[]>();
  for (const e of raw) {
    const id = `${e.from}->${e.to}`;
    const list = byPair.get(id);
    if (list) list.push(e);
    else byPair.set(id, [e]);
  }
  return [...byPair].map(([id, items]) => {
    const top = items.reduce((a, b) => (STRENGTH.indexOf(b.colorKey) > STRENGTH.indexOf(a.colorKey) ? b : a));
    const label =
      items.length === 1
        ? top.label
        : items.every((i) => i.rel === 'member')
          ? `${items.length} members`
          : `${items.length} rights`;
    return {
      id,
      from: top.from,
      to: top.to,
      rel: top.rel,
      colorKey: top.colorKey,
      items,
      ...(label ? { label } : {}),
      points: [],
      labelX: 0,
      labelY: 0
    };
  });
}

export function layout(design: Design, opts: LayoutOptions = {}): LayoutModel {
  let nodes: LayoutNode[] = [];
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
    add({
      id: pid(p.name),
      kind: 'person',
      label: p.name,
      line: p.source.line,
      person: p.name,
      graphId: graphNodeId('person', p.name),
      ...zero('person')
    });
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
      graphId: graphNodeId('group', g.name),
      ...zero('group')
    });
  }
  // Resources
  for (const r of design.resources) {
    const parts = [RESOURCE_SUB[r.kind] ?? r.kind];
    if (r.budget) {
      const per = r.budget.period === 'monthly' ? '/mo' : r.budget.period === 'quarterly' ? '/qtr' : '/yr';
      const amt =
        r.budget.amount >= 1000 && r.budget.amount % 100 === 0
          ? `$${r.budget.amount / 1000}k`
          : `$${r.budget.amount}`;
      parts.push(`${amt}${per}`);
    }
    if (r.lock) parts.push(r.lock === 'readonly' ? 'read-only' : 'locked');
    add({
      id: rid(r.name),
      kind: 'resource',
      label: r.name,
      sublabel: parts.join(' · '),
      line: r.source.line,
      graphId: graphNodeId('resource', r.name),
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
        ...(a.scope ? { graphId: graphNodeId('resource', targetName) } : {}),
        ...zero('admin')
      });
    }
  }
  // Unit (OU / administrative unit) and domain targets named by catalogue rights.
  const unitTargets = new Set<string>();
  let needDomain = false;
  for (const r of design.rights) {
    if (r.toKind === 'unit') unitTargets.add(r.to);
    else if (r.toKind === 'domain') needDomain = true;
  }
  const uid = (name: string) => `u:${name.toLowerCase()}`;
  for (const uname of unitTargets) {
    const id = uid(uname);
    if (byId.has(id)) continue;
    const ou = design.ous.find((o) => o.name.toLowerCase() === uname.toLowerCase());
    add({
      id,
      kind: 'admin',
      label: uname,
      sublabel: design.target === 'onprem' ? 'Organisational unit' : 'Administrative unit',
      line: ou?.source.line ?? 0,
      graphId: graphNodeId('unit', uname),
      ...zero('admin')
    });
  }
  if (needDomain && !byId.has('dom:')) {
    add({
      id: 'dom:',
      kind: 'admin',
      label: design.domain ?? 'the domain',
      sublabel: 'Domain',
      line: design.targetLine ?? 0,
      graphId: graphNodeId('domain', ''),
      ...zero('admin')
    });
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

  // Say which boxes are critical, so it is clear where a path ends.
  const graph = graphOf(design);
  for (const n of nodes) {
    const critical = n.graphId ? graph.nodes.get(n.graphId)?.critical : n.kind === 'admin' && isAlwaysCritical(n.label);
    if (critical && n.sublabel) n.sublabel += ' · critical';
  }

  // Every written relationship, one entry each.
  const raw: RawEdge[] = [];
  const addRaw = (e: RawEdge) => {
    if (byId.has(e.from) && byId.has(e.to)) raw.push(e);
  };
  // A subject written on the left of "can"/"act as"/a right may be a group or a person.
  const subjId = (name: string) => (byId.has(gid(name)) ? gid(name) : byId.has(pid(name)) ? pid(name) : gid(name));

  for (const g of design.groups)
    for (const m of g.members)
      addRaw({ from: pid(m), to: gid(g.name), rel: 'member', colorKey: 'eMember', line: memberLine(g, m) });
  for (const gr of design.grants)
    addRaw({
      from: subjId(gr.group),
      to: rid(gr.resource),
      rel: 'grant',
      label: `can ${gr.access}`,
      colorKey: ACCESS_COLOR[gr.access]!,
      line: gr.source.line
    });
  for (const a of design.adminRoles) {
    const targetName = a.scope ?? a.role;
    addRaw({
      from: subjId(a.group),
      to: byId.has(rid(targetName)) ? rid(targetName) : `a:${targetName.toLowerCase()}`,
      rel: 'admin',
      label: a.scope ? `act as ${a.role}` : 'act as',
      colorKey: 'eAdmin',
      line: a.source.line
    });
  }
  // Catalogue rights — coloured by the catalogue, labelled with a short verb.
  for (const r of design.rights) {
    const nested = r.id === 'member-of' || r.id === 'az-member-of';
    addRaw({
      from: subjId(r.from),
      to: nested || r.toKind === 'group' ? gid(r.to) : r.toKind === 'unit' ? uid(r.to) : 'dom:',
      rel: 'right',
      label: rightShort(r),
      colorKey: rightDef(r.id).color,
      line: r.source.line
    });
  }

  // Which of it to draw.
  const focusBox = opts.focus ? (nodes.find((n) => (n.graphId ?? `box:${n.id}`) === opts.focus)?.id ?? null) : null;
  const input = {
    hidden: opts.hidden ?? {},
    boxes: nodes.map((n) => n.id),
    raw,
    graph,
    people: new Set(visiblePeople(design, opts).map((p) => pid(p.name))),
    openGroup: opts.openGroup ? gid(opts.openGroup) : null,
    focus: focusBox
  };
  const chosen = selectView({ ...input, view: opts.view ?? 'all' });

  // Folded OUs: one box stands for the groups and people inside.
  const foldedInto = new Map<string, string>();
  const foldedNames = new Set((opts.folded ?? []).map((f) => f.toLowerCase()));
  const isFolded = (ou: string | undefined) =>
    ou !== undefined && design.target === 'onprem' && foldedNames.has(ou.toLowerCase());
  for (const g of design.groups) if (isFolded(g.ou)) foldedInto.set(gid(g.name), uid(g.ou!));
  for (const p of design.people) if (isFolded(p.ou)) foldedInto.set(pid(p.name), uid(p.ou!));
  const stand = (id: string) => foldedInto.get(id) ?? id;
  const shown = new Set([...chosen.nodes].map(stand));
  const everything = new Set(input.boxes.filter((id) => !id.startsWith('p:') || input.people.has(id)).map(stand));
  const holds = foldedNames.size ? ouCounts(design) : () => '';
  for (const ou of design.ous) {
    if (!isFolded(ou.name)) continue;
    const id = uid(ou.name);
    everything.add(id);
    if (chosen.view === 'all') shown.add(id);
    const box: LayoutNode = byId.get(id) ?? {
      id,
      kind: 'admin',
      label: ou.name,
      line: ou.source.line,
      graphId: graphNodeId('unit', ou.name),
      ...zero('admin')
    };
    box.folded = ou.name;
    box.sublabel = holds(ou.name);
    if (!byId.has(id)) add(box);
  }
  nodes = nodes.filter((n) => shown.has(n.id));
  const refold = (list: RawEdge[]) =>
    list.map((e) => ({ ...e, from: stand(e.from), to: stand(e.to) })).filter((e) => e.from !== e.to);
  const edges = mergeEdges(refold(chosen.edges));
  const placing = refold(chosen.placing);

  // Grow each box to fit its text so long labels (e.g. "Security Administrator")
  // never overflow. Mono label ~7.8px/char, sans sublabel ~6.2px/char.
  for (const n of nodes) n.w = nodeWidth(n.kind, n.label, n.sublabel) + (n.folded ? FOLD_ICON : 0);

  // Position the boxes. On-premises they are clustered by OU, so the OU frames get
  // real vertical separation and never overlap. Every relationship drives placement,
  // so a group that controls another sits to its left and chains read left to right.
  const ouOf = new Map<string, string>(); // box id -> OU name
  if (design.target === 'onprem') {
    for (const p of design.people) if (p.ou) ouOf.set(pid(p.name), p.ou);
    for (const grp of design.groups) if (grp.ou) ouOf.set(gid(grp.name), grp.ou);
  }
  const at = positions(
    nodes.map((n) => ({ id: n.id, w: n.w, h: n.h, cluster: ouOf.get(n.id)?.toLowerCase() })),
    placing
  );
  let minX = Infinity;
  let minY = Infinity;
  for (const n of nodes) {
    const c = at.get(n.id);
    if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
      n.x = c.x - n.w / 2;
      n.y = c.y - n.h / 2;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
    }
  }
  if (!Number.isFinite(minX)) minX = MARGIN;
  if (!Number.isFinite(minY)) minY = MARGIN;
  const dx = MARGIN - minX;
  const dy = MARGIN - minY;
  for (const n of nodes) {
    n.x += dx;
    n.y += dy;
  }

  // Route edges as smooth cubic branches, right-centre -> left-centre. Each
  // edge curves out on its own path, so they fan like a tree instead of
  // stacking into one shared vertical trunk.
  for (const e of edges) {
    const a = byId.get(e.from)!;
    const b = byId.get(e.to)!;
    const sameCol =
      a.kind === b.kind && Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < 12;
    if (sameCol) {
      // Group→group (nesting / control): arc out to the right gutter and back,
      // right-edge to right-edge, so it never crosses the column of boxes.
      const sx = a.x + a.w;
      const ex = b.x + b.w;
      const sy = a.y + a.h / 2;
      const ey = b.y + b.h / 2;
      const outX = Math.max(sx, ex) + 48 + Math.abs(sy - ey) * 0.12;
      e.points = [
        { x: sx, y: sy },
        { x: outX, y: sy },
        { x: outX, y: ey },
        { x: ex, y: ey }
      ];
      e.labelX = outX;
      e.labelY = (sy + ey) / 2;
      continue;
    }
    const sx = a.x + a.w;
    const sy = a.y + a.h / 2;
    const ex = b.x;
    const ey = b.y + b.h / 2;
    const dx = Math.max(34, (ex - sx) * 0.5); // horizontal control-handle length
    e.points = [
      { x: sx, y: sy },
      { x: sx + dx, y: sy },
      { x: ex - dx, y: ey },
      { x: ex, y: ey }
    ];
    // A symmetric cubic passes through its own midpoint at t=0.5.
    e.labelX = (sx + ex) / 2;
    e.labelY = (sy + ey) / 2;
  }

  // --- OU frames (on-premises) ---
  const frames: LayoutFrame[] = [];
  if (design.target === 'onprem') {
    let stackY = MARGIN;
    const inside = new Map<string, LayoutNode[]>();
    for (const n of nodes) {
      const ou = ouOf.get(n.id);
      if (ou === undefined) continue;
      const list = inside.get(ou);
      if (list) list.push(n);
      else inside.set(ou, [n]);
    }
    for (const ou of design.ous) {
      if (isFolded(ou.name)) continue;
      const members = inside.get(ou.name) ?? [];
      const badge = ouBadge(design, ou.name);
      // An OU with nothing in it only belongs in the full picture.
      if (members.length === 0 && chosen.view !== 'all') continue;
      if (members.length === 0) {
        frames.push({
          id: ou.name,
          label: ou.name,
          ...(badge ? { badge } : {}),
          empty: true,
          x: 0, // placed after we know the full size
          y: 0,
          w: EMPTY_FRAME.w,
          h: EMPTY_FRAME.h
        });
      } else {
        const x0 = members.reduce((v, m) => Math.min(v, m.x), Infinity) - FRAME_PAD;
        const y0 = members.reduce((v, m) => Math.min(v, m.y), Infinity) - FRAME_PAD - FRAME_HEADER;
        const x1 = members.reduce((v, m) => Math.max(v, m.x + m.w), 0) + FRAME_PAD;
        const y1 = members.reduce((v, m) => Math.max(v, m.y + m.h), 0) + FRAME_PAD;
        const title = { label: ou.name, ...(badge ? { badge } : {}) };
        frames.push({ id: ou.name, ...title, x: x0, y: y0, w: Math.max(x1 - x0, frameTitleWidth(title)), h: y1 - y0 });
        stackY = Math.max(stackY, y1);
      }
    }
    // Empty frames go below the rest, side by side as far as the map is wide.
    const empty = frames.filter((f) => f.empty);
    if (empty.length) {
      for (const n of nodes) stackY = Math.max(stackY, n.y + n.h);
      const w = empty.reduce((v, f) => Math.max(v, frameTitleWidth(f)), EMPTY_FRAME.w);
      const right = nodes.reduce((v, n) => Math.max(v, n.x + n.w), 0);
      const fits = Math.floor((right - MARGIN + 2 * FRAME_PAD + EMPTY_FRAME.gap) / (w + EMPTY_FRAME.gap));
      const perRow = Math.max(fits, empty.length > 3 ? 2 : 1);
      empty.forEach((f, i) => {
        f.w = w;
        f.x = MARGIN - FRAME_PAD + (i % perRow) * (w + EMPTY_FRAME.gap);
        f.y = stackY + EMPTY_FRAME.gap + Math.floor(i / perRow) * (EMPTY_FRAME.h + EMPTY_FRAME.gap);
      });
    }
  }

  // A frame's title sits above its boxes, so the top one can stick out: move everything down.
  const over = FRAME_MARGIN - frames.reduce((v, f) => Math.min(v, f.y), FRAME_MARGIN);
  if (over > 0) {
    for (const n of nodes) n.y += over;
    for (const f of frames) f.y += over;
    for (const e of edges) {
      for (const p of e.points) p.y += over;
      e.labelY += over;
    }
  }

  // Bounds
  let maxX = 0;
  let maxY = 0;
  for (const e of edges) for (const p of e.points) maxX = Math.max(maxX, p.x); // some curve out to the right
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  for (const f of frames) {
    maxX = Math.max(maxX, f.x + f.w);
    maxY = Math.max(maxY, f.y + f.h);
  }
  return {
    nodes,
    edges,
    frames,
    width: maxX + MARGIN,
    height: maxY + MARGIN,
    view: chosen.view,
    leftOut: [...everything].filter((id) => !shown.has(id)).length,
    available: [...chosen.available],
    foldedInto
  };
}

function zero(kind: NodeKind) {
  return { x: 0, y: 0, w: SIZES[kind].w, h: SIZES[kind].h };
}

/** Short edge labels for catalogue rights (the full sentence lives in the details panel). */
const RIGHT_SHORT: Partial<Record<RightId, string>> = {
  'member-of': 'member of',
  'az-member-of': 'member of',
  'add-members': 'add members to',
  'self-join': 'can join',
  'generic-write': 'manage',
  'generic-all': 'full control',
  'write-dacl': 'change rights on',
  'write-owner': 'take over',
  owns: 'owns',
  'az-owns': 'owns',
  'force-change-password': 'reset passwords',
  'az-reset-password': 'reset passwords',
  'create-child-user': 'create people',
  'read-laps': 'read admin passwords',
  'admin-to': 'admin on',
  'can-rdp': 'remote into',
  'can-psremote': 'run PowerShell',
  'edit-gpo': 'edit policy',
  dcsync: 'copy all passwords',
  'az-add-members': 'manage groups'
};
function rightShort(r: AccessRight): string {
  const base = RIGHT_SHORT[r.id] ?? rightDef(r.id).verb.replace(/^can /, '');
  return r.onGroups ? `${base} (groups)` : base;
}

// Box width that fits the icon, label (mono 13px) and sublabel (sans 11.5px).
function nodeWidth(kind: NodeKind, label: string, sublabel?: string): number {
  const PAD_L = 40; // icon + gap
  const PAD_R = 18;
  const labelW = PAD_L + label.length * 7.8 + PAD_R;
  const subW = sublabel ? PAD_L + sublabel.length * 6.2 + PAD_R : 0;
  return Math.round(Math.max(SIZES[kind].w, labelW, subW));
}

/** Above this many boxes + lines dagre gets slow, so the fast layout takes over. */
const DAGRE_MAX = 400;

/** Box id -> centre point: dagre for everyday designs, the fast layout for big ones. */
function positions(boxes: Box[], links: Link[]): Map<string, { x: number; y: number }> {
  const at = place(boxes, links);
  return splitTall(boxes, links, boxes.some((b) => b.cluster !== undefined) ? at : wrapLong(boxes, at));
}

/** How big a map of this size appears on an ordinary screen: 1 is full size. */
const SCREEN = { w: 1000, h: 600 };
const sizeOnScreen = (w: number, h: number) => Math.min(1, SCREEN.w / w, SCREEN.h / h);
const PART_GAP = 30;
const PART_COLUMN_GAP = 90;

/**
 * Parts with no line between them stack into one tall, narrow column, too small to
 * read. Put them side by side when that makes the map clearly bigger on screen. Parts
 * move as a whole, in the same order, and boxes of one OU always stay together.
 */
function splitTall(boxes: Box[], links: Link[], at: Map<string, { x: number; y: number }>): Map<string, { x: number; y: number }> {
  // Which part each box is in: joined by a line, or by being in the same OU.
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(id) !== undefined && parent.get(id) !== root) {
      const next = parent.get(id)!;
      parent.set(id, root);
      id = next;
    }
    return root;
  };
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const b of boxes) if (b.cluster !== undefined) join(b.id, `ou:${b.cluster}`);
  for (const l of links) if (at.has(l.from) && at.has(l.to)) join(l.from, l.to);

  interface Part { ids: string[]; x0: number; y0: number; x1: number; y1: number }
  const byRoot = new Map<string, Part>();
  for (const b of boxes) {
    const root = find(b.id);
    let part = byRoot.get(root);
    if (!part) byRoot.set(root, (part = { ids: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
    const c = at.get(b.id)!;
    const pad = b.cluster === undefined ? 0 : FRAME_PAD; // leave room for the frame around it
    part.ids.push(b.id);
    part.x0 = Math.min(part.x0, c.x - b.w / 2 - pad);
    part.x1 = Math.max(part.x1, c.x + b.w / 2 + pad);
    part.y0 = Math.min(part.y0, c.y - b.h / 2 - pad - (pad ? FRAME_HEADER : 0));
    part.y1 = Math.max(part.y1, c.y + b.h / 2 + pad);
  }
  const parts = [...byRoot.values()].sort((a, b) => a.y0 - b.y0);
  if (parts.length < 2) return at;

  const heightOf = (col: Part[]) => col.reduce((h, p) => h + p.y1 - p.y0 + PART_GAP, -PART_GAP);
  /** Fill columns top to bottom, none higher than the limit. */
  const fill = (limit: number) => {
    const columns: Part[][] = [];
    let h = Infinity;
    for (const p of parts) {
      const ph = p.y1 - p.y0;
      if (h + PART_GAP + ph > limit) {
        columns.push([p]);
        h = ph;
      } else {
        columns[columns.length - 1]!.push(p);
        h += PART_GAP + ph;
      }
    }
    return columns;
  };
  const tallest = parts.reduce((h, p) => Math.max(h, p.y1 - p.y0), 0);
  const total = heightOf(parts);
  const left = (col: Part[]) => col.reduce((x, p) => Math.min(x, p.x0), Infinity);
  const widthOf = (col: Part[]) => col.reduce((x, p) => Math.max(x, p.x1), -Infinity) - left(col);

  const all = { x0: left(parts), y0: parts[0]!.y0, y1: parts.reduce((y, p) => Math.max(y, p.y1), -Infinity) };
  let best = sizeOnScreen(widthOf(parts), all.y1 - all.y0) * 1.15;
  let chosen: Part[][] | null = null;
  for (let n = 2; n <= Math.min(parts.length, 24); n++) {
    // The lowest height at which everything fits in n columns.
    let lo = tallest;
    let hi = total;
    while (hi - lo > 1) {
      const mid = (lo + hi) / 2;
      if (fill(mid).length <= n) hi = mid;
      else lo = mid;
    }
    const columns = fill(hi);
    const w = columns.reduce((sum, c) => sum + widthOf(c) + PART_COLUMN_GAP, -PART_COLUMN_GAP);
    const size = sizeOnScreen(w, columns.reduce((h, c) => Math.max(h, heightOf(c)), 0));
    if (size > best) {
      best = size;
      chosen = columns;
    }
  }
  if (!chosen) return at;

  const out = new Map<string, { x: number; y: number }>();
  let x = all.x0;
  for (const col of chosen) {
    let y = all.y0;
    const dx = x - left(col);
    for (const p of col) {
      for (const id of p.ids) {
        const c = at.get(id)!;
        out.set(id, { x: c.x + dx, y: c.y + y - p.y0 });
      }
      y += p.y1 - p.y0 + PART_GAP;
    }
    x += widthOf(col) + PART_COLUMN_GAP;
  }
  return out;
}

/** A chain of many boxes makes one endless row, too small to read. Break it into rows, like text. */
const LONG_COLUMNS = 12;
const LONG_SHAPE = 5; // this many times wider than high
const GOOD_SHAPE = 1.8;
function wrapLong(boxes: Box[], at: Map<string, { x: number; y: number }>): Map<string, { x: number; y: number }> {
  const columns = new Map<number, Box[]>();
  for (const b of boxes) {
    const x = Math.round(at.get(b.id)!.x);
    const c = columns.get(x);
    if (c) c.push(b);
    else columns.set(x, [b]);
  }
  if (columns.size <= LONG_COLUMNS) return at;
  const left = Math.min(...boxes.map((b) => at.get(b.id)!.x - b.w / 2));
  const right = Math.max(...boxes.map((b) => at.get(b.id)!.x + b.w / 2));
  const top = Math.min(...boxes.map((b) => at.get(b.id)!.y - b.h / 2));
  const bottom = Math.max(...boxes.map((b) => at.get(b.id)!.y + b.h / 2));
  const rowH = bottom - top + 70;
  if ((right - left) / rowH < LONG_SHAPE) return at;
  const rowW = (right - left) / Math.max(1, Math.round(Math.sqrt((right - left) / (rowH * GOOD_SHAPE))));

  const out = new Map<string, { x: number; y: number }>();
  let row = 0;
  let from = left; // where the current row starts in the old layout
  for (const x of [...columns.keys()].sort((a, b) => a - b)) {
    const start = Math.min(...columns.get(x)!.map((b) => at.get(b.id)!.x - b.w / 2));
    const end = Math.max(...columns.get(x)!.map((b) => at.get(b.id)!.x + b.w / 2));
    if (end - from > rowW * 1.05 && start > from) {
      row++;
      from = start;
    }
    for (const b of columns.get(x)!) {
      const p = at.get(b.id)!;
      out.set(b.id, { x: p.x - from + left, y: p.y + row * rowH });
    }
  }
  return out;
}

function place(boxes: Box[], links: Link[]): Map<string, { x: number; y: number }> {
  if (boxes.length + links.length > DAGRE_MAX) return layered(boxes, links);
  const g = new dagre.graphlib.Graph({ compound: true });
  g.setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 104, marginx: MARGIN, marginy: MARGIN });
  g.setDefaultEdgeLabel(() => ({}));
  // People come in lists, so they may sit closer together than other boxes.
  for (const b of boxes) g.setNode(b.id, { width: b.w, height: b.id.startsWith('p:') ? b.h - 18 : b.h });
  const clusters = new Set<string>();
  for (const b of boxes) {
    if (b.cluster === undefined) continue;
    const cid = `ou:${b.cluster}`;
    if (!clusters.has(cid)) {
      g.setNode(cid, {});
      clusters.add(cid);
    }
    g.setParent(b.id, cid);
  }
  for (const l of links) g.setEdge(l.from, l.to);
  try {
    dagre.layout(g);
  } catch {
    return layered(boxes, links); // a known dagre failure on some clustered graphs
  }
  return new Map(boxes.map((b) => [b.id, g.node(b.id) as { x: number; y: number }]));
}

/** What each OU holds: "2 groups · 3 people · 7 rules". Counted in one pass, for designs with thousands of people. */
function ouCounts(design: Design): (ou: string) => string {
  const tally = (names: (string | undefined)[]) => {
    const m = new Map<string, number>();
    for (const n of names) if (n !== undefined) m.set(n.toLowerCase(), (m.get(n.toLowerCase()) ?? 0) + 1);
    return m;
  };
  const kinds = [
    { of: tally(design.groups.map((g) => g.ou)), one: 'group', many: 'groups' },
    { of: tally(design.people.map((p) => p.ou)), one: 'person', many: 'people' },
    { of: tally(design.ouRules.map((r) => r.ou)), one: 'rule', many: 'rules' }
  ];
  return (ou) => {
    const parts = kinds.flatMap(({ of, one, many }) => {
      const n = of.get(ou.toLowerCase()) ?? 0;
      return n ? [`${n} ${n === 1 ? one : many}`] : [];
    });
    return parts.join(' · ') || 'Empty';
  };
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

/**
 * Everything connected to a hovered node, for the live highlight:
 * - a person: what they can reach (downstream).
 * - a group: its members (upstream) and what it can reach (downstream).
 * - a resource / admin target: the groups that reach it and their members
 *   (people or nested groups), but not who controls those groups.
 */
export function edgesTouching(model: LayoutModel, nodeId: string): { nodes: Set<string>; edges: Set<string> } {
  if (nodeId.startsWith('p:')) return reachFrom(model, nodeId);

  const nodes = new Set<string>([nodeId]);
  const edges = new Set<string>();
  if (nodeId.startsWith('g:')) {
    for (const e of model.edges) {
      if (e.to === nodeId || e.from === nodeId) {
        edges.add(e.id);
        nodes.add(e.to === nodeId ? e.from : e.to);
      }
    }
    return { nodes, edges };
  }
  // resource / admin target / folded OU
  for (const e of model.edges) {
    if (e.from === nodeId) {
      edges.add(e.id);
      nodes.add(e.to);
    }
    if (e.to !== nodeId) continue;
    edges.add(e.id);
    nodes.add(e.from);
    for (const e2 of model.edges) {
      if (e2.to === e.from && e2.items.some((i) => i.colorKey === 'eMember')) {
        edges.add(e2.id);
        nodes.add(e2.from);
      }
    }
  }
  return { nodes, edges };
}

/** Every drawn path that runs through a box: all that leads to it, and all it leads to. */
export function pathsThrough(model: LayoutModel, nodeId: string): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([nodeId]);
  const edges = new Set<string>();
  for (const [near, far] of [['from', 'to'], ['to', 'from']] as const) {
    const queue = [nodeId];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      for (const e of model.edges) {
        if (e[near] !== queue[i]) continue;
        edges.add(e.id);
        nodes.add(e[far]);
        if (!seen.has(e[far])) {
          seen.add(e[far]);
          queue.push(e[far]);
        }
      }
    }
  }
  return { nodes, edges };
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
