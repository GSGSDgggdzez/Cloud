/**
 * Questions you can ask the control graph. Every answer is a chain of edges, so
 * it can be read back as the user's own sentences with line numbers.
 *
 *   rightsOf(x)        — everything x can reach or wield.
 *   whoControls(x)     — everyone who could seize x.
 *   shortestPath(a,b)  — the shortest chain from a to b, if any.
 *   pathsToCritical(x) — the shortest chain from x to each critical target.
 *   compare(a,b)       — what a can reach that b cannot, and the reverse.
 *   findCycles()       — membership/control loops (A → … → A).
 *
 * Pure functions over a ControlGraph. No framework code.
 */
import { facesOf, unitOf, type ControlGraph, type GraphEdge, type GraphNode } from './graph';

/** One reachable node and the chain of edges that gets you there. */
export interface Reach {
  node: GraphNode;
  path: GraphEdge[];
}

/**
 * Breadth-first search: node id → the edge that first reached it. Following those
 * edges back gives the shortest chain, so chains are only built when needed.
 */
function search(graph: ControlGraph, startId: string, way: 'out' | 'in'): Map<string, GraphEdge | null> {
  const queue = facesOf(graph, startId);
  const via = new Map<string, GraphEdge | null>(queue.map((id) => [id, null]));
  for (let i = 0; i < queue.length; i++) {
    for (const e of graph[way].get(queue[i]!) ?? []) {
      const next = way === 'out' ? e.to : e.from;
      if (!via.has(next)) {
        via.set(next, e);
        queue.push(next);
      }
    }
  }
  return via;
}

/** The chain from the search's start to a node (or, searching 'in', from the node to the start). */
function chain(via: Map<string, GraphEdge | null>, id: string, way: 'out' | 'in'): GraphEdge[] {
  const path: GraphEdge[] = [];
  for (let e = via.get(id); e; e = via.get(way === 'out' ? e.from : e.to)) path.push(e);
  return way === 'out' ? path.reverse() : path;
}

/** One answer per unit, however many of its parts were reached: the shortest. */
function byUnit(found: [string, GraphEdge[]][]): Map<string, GraphEdge[]> {
  const out = new Map<string, GraphEdge[]>();
  for (const [id, path] of found) {
    const now = out.get(unitOf(id));
    if (!now || path.length < now.length) out.set(unitOf(id), path);
  }
  return out;
}

/** Forward reachability from start: node id → the shortest edge chain to it. */
function forwardPaths(graph: ControlGraph, startId: string): Map<string, GraphEdge[]> {
  const via = search(graph, startId, 'out');
  return byUnit([...via.keys()].map((id) => [id, chain(via, id, 'out')]));
}

/** Backward reachability to start: node id → the forward chain FROM it TO start. */
function backwardPaths(graph: ControlGraph, startId: string): Map<string, GraphEdge[]> {
  const via = search(graph, startId, 'in');
  return byUnit([...via.keys()].map((id) => [id, chain(via, id, 'in')]));
}

/** The graph as plain number arrays, for the one question asked about every node. */
interface Indexed {
  ids: Map<string, number>;
  nodes: GraphNode[];
  first: Int32Array; // node i's edges are edge[first[i]] .. edge[first[i + 1] - 1]
  edge: GraphEdge[];
  to: Int32Array;
  whole: Int32Array; // the unit a node is a part of, or the node itself
  counted: Uint8Array; // scratch: already counted, so a unit counts once
  via: Int32Array; // scratch: edge each node was reached by
  steps: Int32Array; // scratch: chain length, -1 = not reached
  seized: Uint8Array; // scratch: reached by a chain that includes a control edge
  queue: Int32Array; // scratch
}
const indexes = new WeakMap<ControlGraph, Indexed>();
function indexOf(graph: ControlGraph): Indexed {
  const known = indexes.get(graph);
  if (known) return known;
  const nodes = [...graph.nodes.values()];
  const ids = new Map(nodes.map((n, i) => [n.id, i]));
  const first = new Int32Array(nodes.length + 1);
  const edge: GraphEdge[] = [];
  nodes.forEach((n, i) => {
    first[i] = edge.length;
    for (const e of graph.out.get(n.id) ?? []) edge.push(e);
  });
  first[nodes.length] = edge.length;
  const made: Indexed = {
    ids,
    nodes,
    first,
    edge,
    to: Int32Array.from(edge, (e) => ids.get(e.to)!),
    whole: Int32Array.from(nodes, (n) => ids.get(unitOf(n.id))!),
    counted: new Uint8Array(nodes.length),
    via: new Int32Array(nodes.length),
    steps: new Int32Array(nodes.length),
    seized: new Uint8Array(nodes.length),
    queue: new Int32Array(nodes.length)
  };
  indexes.set(graph, made);
  return made;
}

/**
 * How far one node's control goes, without building every chain: how many nodes
 * it can seize, and the nearest critical one (with its chain).
 */
export function controlReach(graph: ControlGraph, startId: string): { seizable: number; critical: Reach | null } {
  const { ids, nodes, first, edge, to, whole, counted, via, steps, seized, queue } = indexOf(graph);
  const start = ids.get(startId)!;
  steps.fill(-1);
  seized.fill(0);
  counted.fill(0);
  steps[start] = 0;
  queue[0] = start;
  let count = 1;
  let seizable = 0;
  let nearest = -1;
  for (let i = 0; i < count; i++) {
    const from = queue[i]!;
    for (let k = first[from]!; k < first[from + 1]!; k++) {
      const next = to[k]!;
      if (steps[next] !== -1) continue;
      steps[next] = steps[from]! + 1;
      via[next] = k;
      queue[count++] = next;
      if (!seized[from] && !edge[k]!.control) continue;
      seized[next] = 1;
      if (!counted[whole[next]!]) {
        counted[whole[next]!] = 1;
        seizable++;
      }
      if (!nodes[next]!.critical) continue;
      const closer =
        nearest === -1 ||
        steps[next]! < steps[nearest]! ||
        (steps[next] === steps[nearest] && nodes[next]!.name.localeCompare(nodes[nearest]!.name) < 0);
      if (closer) nearest = next;
    }
  }
  if (nearest === -1) return { seizable, critical: null };
  const path: GraphEdge[] = [];
  for (let at = nearest; at !== start; at = ids.get(path[path.length - 1]!.from)!) path.push(edge[via[at]!]!);
  return { seizable, critical: { node: nodes[nearest]!, path: path.reverse() } };
}

const byPathLenThenName = (a: Reach, b: Reach) =>
  a.path.length - b.path.length || a.node.name.localeCompare(b.node.name);

/** Everything the node can reach or wield (what it can do). */
export function rightsOf(graph: ControlGraph, startId: string): Reach[] {
  const out: Reach[] = [];
  for (const [id, path] of forwardPaths(graph, startId)) {
    if (id === startId) continue;
    const node = graph.nodes.get(id);
    if (node) out.push({ node, path });
  }
  return out.sort(byPathLenThenName);
}

/**
 * Everyone who could seize the target. A node A controls the target when A can
 * reach some node X that holds a *control* edge directly into the target
 * (reaching X means A wields X's privileges).
 */
export function whoControls(graph: ControlGraph, targetId: string): Reach[] {
  const best = new Map<string, GraphEdge[]>();
  for (const seize of facesOf(graph, targetId).flatMap((id) => graph.in.get(id) ?? [])) {
    if (!seize.control) continue; // inheritance in ⇒ not a takeover
    // Everyone who can reach the controller X (including X itself) controls the target.
    for (const [controllerId, pathToX] of backwardPaths(graph, seize.from)) {
      if (controllerId === targetId) continue;
      const full = [...pathToX, seize];
      const existing = best.get(controllerId);
      if (!existing || full.length < existing.length) best.set(controllerId, full);
    }
  }
  const out: Reach[] = [];
  for (const [id, path] of best) {
    const node = graph.nodes.get(id);
    if (node) out.push({ node, path });
  }
  return out.sort(byPathLenThenName);
}

/**
 * The nearest person or group who could seize the target. A unit is only a place,
 * so for something inside one the answer is who holds the right over that unit.
 */
export function nearestController(graph: ControlGraph, targetId: string): Reach | null {
  let best: Reach | null = null;
  let looped = false;
  for (const seize of graph.in.get(targetId) ?? []) {
    if (!seize.control) continue;
    if (seize.from === targetId) {
      looped = true;
      continue;
    }
    const holds = seize.from.startsWith('unit:') ? (graph.in.get(seize.from) ?? []).filter((e) => e.control) : [seize];
    for (const h of holds) {
      if (h.from === targetId) continue;
      const node = graph.nodes.get(h.from)!;
      const path = h === seize ? [seize] : [h, seize];
      const closer = !best || path.length < best.path.length || (path.length === best.path.length && node.name.localeCompare(best.node.name) < 0);
      if (closer) best = { node, path };
    }
  }
  return best ?? (looped ? (whoControls(graph, targetId)[0] ?? null) : null);
}

/** The shortest chain from a to b, or null if none. */
export function shortestPath(graph: ControlGraph, aId: string, bId: string): GraphEdge[] | null {
  const via = search(graph, aId, 'out');
  const ends = facesOf(graph, bId).filter((id) => via.has(id)).map((id) => chain(via, id, 'out'));
  return ends.length ? ends.reduce((a, b) => (b.length < a.length ? b : a)) : null;
}

/** The shortest chain from the node to each critical target it can reach, shortest first. */
export function pathsToCritical(graph: ControlGraph, startId: string): Reach[] {
  return rightsOf(graph, startId).filter((r) => r.node.critical);
}

/**
 * Every edge on a path to something critical. A path starts where a person or
 * group holds control over something, and ends at the first critical node, so
 * plain membership of a privileged group does not count by itself. All routes
 * are kept, not only the shortest: closing one must not hide another.
 */
export function criticalPathEdges(graph: ControlGraph): Set<GraphEdge> {
  const reaches = new Set<string>();
  const back = [...graph.nodes.values()].filter((n) => n.critical).map((n) => n.id);
  for (const id of back) reaches.add(id);
  for (let i = 0; i < back.length; i++) {
    for (const e of graph.in.get(back[i]!) ?? []) {
      if (reaches.has(e.from)) continue;
      reaches.add(e.from);
      back.push(e.from);
    }
  }

  const steps = new Set<GraphEdge>();
  const queue: string[] = [];
  const seen = new Set<string>();
  const take = (e: GraphEdge) => {
    steps.add(e);
    if (seen.has(e.to) || graph.nodes.get(e.to)!.critical) return;
    seen.add(e.to);
    queue.push(e.to);
  };
  for (const e of graph.edges) {
    const from = graph.nodes.get(e.from)!;
    const holder = from.kind === 'person' || from.kind === 'group';
    if (e.control && holder && !from.critical && reaches.has(e.to)) take(e);
  }
  for (let i = 0; i < queue.length; i++) {
    for (const e of graph.out.get(queue[i]!) ?? []) if (reaches.has(e.to)) take(e);
  }
  return steps;
}

export interface Comparison {
  onlyA: GraphNode[];
  onlyB: GraphNode[];
  shared: GraphNode[];
}

/** What a can reach that b cannot, what b can reach that a cannot, and what both can. */
export function compare(graph: ControlGraph, aId: string, bId: string): Comparison {
  const a = new Set(rightsOf(graph, aId).map((r) => r.node.id));
  const b = new Set(rightsOf(graph, bId).map((r) => r.node.id));
  const onlyA: GraphNode[] = [];
  const onlyB: GraphNode[] = [];
  const shared: GraphNode[] = [];
  for (const id of a) {
    const n = graph.nodes.get(id)!;
    (b.has(id) ? shared : onlyA).push(n);
  }
  for (const id of b) {
    if (!a.has(id)) onlyB.push(graph.nodes.get(id)!);
  }
  const byName = (x: GraphNode, y: GraphNode) => x.name.localeCompare(y.name);
  return { onlyA: onlyA.sort(byName), onlyB: onlyB.sort(byName), shared: shared.sort(byName) };
}

/**
 * Every simple loop in the graph (A → … → A), as the edge chain that closes it.
 * Catches membership cycles and control cycles. Each loop is reported once.
 */
export function findCycles(graph: ControlGraph): GraphEdge[][] {
  const cycles: GraphEdge[][] = [];
  const seen = new Set<string>(); // canonical signatures already reported
  const WHITE = 0, GREY = 1, BLACK = 2;
  const colour = new Map<string, number>();
  const stackEdges: GraphEdge[] = [];

  // Depth-first with its own stack: a long chain of groups must not overflow the call stack.
  function visit(root: string): void {
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    colour.set(root, GREY);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const e = graph.out.get(top.id)?.[top.next++];
      if (!e) {
        colour.set(top.id, BLACK);
        stack.pop();
        if (stack.length) stackEdges.pop();
        continue;
      }
      const c = colour.get(e.to) ?? WHITE;
      if (c === GREY) {
        // Found a back-edge: close the loop from e.to up the current stack.
        const start = stackEdges.findIndex((se) => se.from === e.to);
        if (start !== -1) {
          const loop = [...stackEdges.slice(start), e];
          const sig = canonical(loop);
          if (!seen.has(sig)) {
            seen.add(sig);
            cycles.push(loop);
          }
        }
      } else if (c === WHITE) {
        stackEdges.push(e);
        colour.set(e.to, GREY);
        stack.push({ id: e.to, next: 0 });
      }
    }
  }

  for (const id of graph.nodes.keys()) if ((colour.get(id) ?? WHITE) === WHITE) visit(id);
  return cycles;
}

function canonical(loop: GraphEdge[]): string {
  const ids = loop.map((e) => e.from);
  let min = 0;
  for (let i = 1; i < ids.length; i++) if (ids[i]! < ids[min]!) min = i;
  return [...ids.slice(min), ...ids.slice(0, min)].join('>');
}

/** Render a chain as one readable line of the user's own sentences. */
export function explain(path: GraphEdge[]): string {
  return path.map((e) => e.label).join('  →  ');
}
