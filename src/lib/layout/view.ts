/**
 * What the diagram shows. A view picks the relationships worth drawing, the
 * legend toggles hide colours within it, and boxes follow from the lines left.
 * Pure functions; layout.ts then folds, merges and positions the result.
 */
import type { ColorKey } from '../lang/rights';
import { unitOf, type ControlGraph } from '../graph/graph';
import { criticalPathEdges } from '../graph/queries';
import type { EdgeRel } from './layout';

export type View = 'paths' | 'all';

export const VIEWS: { id: View; label: string }[] = [
  { id: 'paths', label: 'Paths to critical' },
  { id: 'all', label: 'Everything' }
];

export type HiddenKeys = Record<View, ColorKey[]>;

/** Colours switched off to begin with: in the paths view, those that give no control. */
export function defaultHidden(): HiddenKeys {
  return { paths: ['eMember', 'eRead'], all: [] };
}

/** One written relationship between two boxes, before merging. */
export interface RawEdge {
  from: string; // box id
  to: string; // box id
  rel: EdgeRel;
  label?: string;
  colorKey: ColorKey;
  line: number; // source line
}

export interface Selection {
  view: View; // the view really drawn: 'paths' falls back to 'all' when there are none
  nodes: Set<string>;
  edges: RawEdge[]; // to draw
  placing: RawEdge[]; // to position boxes with; can include lines that are toggled off
  available: Set<ColorKey>; // colours whose toggle changes something in this view
}

export interface SelectInput {
  view: View;
  hidden: Partial<HiddenKeys>;
  boxes: string[];
  raw: RawEdge[];
  graph: ControlGraph;
  /** People drawn in their own right (see visiblePeople in layout.ts). */
  people: Set<string>;
  openGroup: string | null; // box id
  focus: string | null; // box id; always drawn, even when the view would leave it out
}

const BOX_PREFIX: Record<string, string> = { person: 'p:', group: 'g:', unit: 'u:', resource: 'r:' };
/** The diagram box id for a control-graph node id. */
function boxOf(graphId: string): string {
  const i = graphId.indexOf(':');
  const kind = graphId.slice(0, i);
  return kind === 'domain' ? 'dom:' : (BOX_PREFIX[kind] ?? '') + unitOf(graphId).slice(i + 1);
}

/** The drawn lines that are steps on a path to something critical. */
function pathSteps(graph: ControlGraph, raw: RawEdge[]): RawEdge[] {
  const written = new Set<string>();
  const held: RawEdge[] = [];
  for (const e of criticalPathEdges(graph)) {
    if (e.kind === 'in-unit-person' || e.kind === 'in-unit-group') {
      // Never drawn elsewhere (frames show it), but the chain breaks without it.
      held.push({ from: boxOf(e.from), to: boxOf(e.to), rel: 'member', label: 'holds', colorKey: 'eMember', line: e.line });
    } else {
      written.add(`${boxOf(e.from)}|${e.line}`);
    }
  }
  return [...raw.filter((e) => written.has(`${e.from}|${e.line}`)), ...held];
}

export function selectView(input: SelectInput): Selection {
  const { raw, people, openGroup, focus } = input;
  const isPerson = (id: string) => id.startsWith('p:');
  const mayDraw = (id: string) => !isPerson(id) || people.has(id);
  const opened = (e: RawEdge) => e.rel === 'member' && e.to === openGroup;

  const steps = input.view === 'paths' ? pathSteps(input.graph, raw) : [];
  const view: View = input.view === 'paths' && steps.length === 0 ? 'all' : input.view;
  const hidden = new Set(input.hidden[view] ?? []);
  const on = (e: RawEdge) => !hidden.has(e.colorKey);
  const available = new Set<ColorKey>();

  if (view === 'all') {
    const nodes = new Set(input.boxes.filter(mayDraw));
    const placing = raw.filter((e) => nodes.has(e.from) && nodes.has(e.to));
    for (const e of placing) if (!opened(e)) available.add(e.colorKey);
    return { view, nodes, placing, edges: placing.filter((e) => on(e) || opened(e)), available };
  }

  const edges = new Set<RawEdge>();
  const nodes = new Set<string>();
  const draw = (e: RawEdge) => {
    edges.add(e);
    nodes.add(e.from);
    nodes.add(e.to);
  };
  const offer = (e: RawEdge) => {
    available.add(e.colorKey);
    if (on(e)) draw(e);
  };

  // A membership inside a chain stays whatever the toggle says, or the chain would break.
  for (const e of steps) {
    if (e.colorKey === 'eMember') draw(e);
    else offer(e);
  }

  // A box pinned from the details panel can sit outside the view: bring it and its lines in.
  if (focus && input.boxes.includes(focus) && !nodes.has(focus)) {
    nodes.add(focus);
    for (const e of raw) {
      if (e.from !== focus && e.to !== focus) continue;
      if (!mayDraw(e.from === focus ? e.to : e.from)) continue;
      if (on(e) || (e.rel === 'member' && e.from === focus)) draw(e);
    }
  }

  // Quieter lines are only worth offering when they lead into what is already drawn.
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of raw) {
      if (edges.has(e) || (e.colorKey !== 'eMember' && e.colorKey !== 'eRead')) continue;
      if (!nodes.has(e.to) || !mayDraw(e.from)) continue;
      if (opened(e)) draw(e);
      else offer(e);
      if (edges.has(e)) grew = true;
    }
  }

  const drawn = [...edges];
  return { view, nodes, edges: drawn, placing: drawn, available };
}
