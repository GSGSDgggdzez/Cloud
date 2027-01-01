import type { Design } from '../lang/design';
import type { Severity } from '../checks/types';
import type { ColorKey } from '../lang/rights';
import { badgeWidth, FRAME_HEADER, FRAME_PAD, frameTitleWidth, layout, type LayoutModel, type LayoutNode } from './layout';

export interface FindingMark {
  severity: Severity;
  label: string;
}

/**
 * Pure SVG renderer. The single drawing path for the interactive canvas, the
 * "Export SVG" button and the step-4 document — so they never diverge.
 */

export interface SvgOptions {
  highlightNodes?: Set<string>;
  highlightEdges?: Set<string>;
  selected?: string | null;
  theme?: 'light' | 'dark';
  viewBox?: string;
  background?: boolean; // draw bg + dot grid (for export / document)
  findingMarks?: Map<string, FindingMark>; // nodeId -> most-severe finding on it
  animateEdges?: Set<string>; // edge ids to draw as a live, flowing branch (hover)
  /** A box is pinned: fade everything outside the highlight to almost nothing. */
  pinned?: boolean;
  /** Box or line under the cursor while a box is pinned: kept readable so it can be picked next. */
  peek?: string | null;
  /** 'active' draws connector labels only on highlighted edges. Default 'all'. */
  labels?: 'all' | 'active';
  /** Extra CSS inside the drawing: the fonts, for an image that must stand on its own. */
  css?: string;
}

interface Palette {
  bg: string;
  panel: string;
  text: string;
  quiet: string;
  line: string;
  group: string;
  resource: string;
  rule: string;
  person: string;
  high: string;
  medium: string;
  low: string;
  // Permission-coloured connectors.
  eMember: string;
  eRead: string;
  eEdit: string;
  eOwn: string;
  eAdmin: string;
}

const LIGHT: Palette = {
  bg: '#f4f6f8',
  panel: '#ffffff',
  text: '#16202b',
  quiet: '#5a6775',
  line: '#d5dce3',
  group: '#1f5fbf',
  resource: '#0e7c66',
  rule: '#8a4fbe',
  person: '#5a6775',
  high: '#c0362c',
  medium: '#9a5b00',
  low: '#5a6775',
  eMember: '#97a3b0',
  eRead: '#0e7c66',
  eEdit: '#b4690e',
  eOwn: '#c0362c',
  eAdmin: '#8a4fbe'
};
const DARK: Palette = {
  bg: '#0f1720',
  panel: '#16202b',
  text: '#e6ebf0',
  quiet: '#9aa7b4',
  line: '#2c3a49',
  group: '#6aa6f5',
  resource: '#3cbe99',
  rule: '#c49bec',
  person: '#9aa7b4',
  high: '#e8766c',
  medium: '#d1933f',
  low: '#9aa7b4',
  eMember: '#64717f',
  eRead: '#3cbe99',
  eEdit: '#d1933f',
  eOwn: '#e8766c',
  eAdmin: '#c49bec'
};

/** Connector colour by relationship / access level — the legend's key. */
export const EDGE_LEGEND: { key: ColorKey; label: string }[] = [
  { key: 'eMember', label: 'Member of' },
  { key: 'eRead', label: 'Can read' },
  { key: 'eEdit', label: 'Can edit' },
  { key: 'eOwn', label: 'Owns / full' },
  { key: 'eAdmin', label: 'Admin / acts as' }
];
export type PaletteKey = keyof Palette;
export function legendColor(key: PaletteKey, theme: 'light' | 'dark'): string {
  return (theme === 'dark' ? DARK : LIGHT)[key];
}

const SEV_WORD: Record<Severity, string> = { high: 'High', medium: 'Medium', low: 'Low' };
function sevColor(s: Severity, p: Palette): string {
  return s === 'high' ? p.high : s === 'medium' ? p.medium : p.low;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function kindColor(kind: LayoutNode['kind'], p: Palette): string {
  if (kind === 'group' || kind === 'admin') return p.group;
  if (kind === 'resource') return p.resource;
  if (kind === 'password') return p.rule;
  return p.person;
}

function icon(kind: LayoutNode['kind'], x: number, y: number, color: string): string {
  // Small 20x20 glyph at (x, y), drawn in `color`.
  const s = (b: string) => `<g transform="translate(${x},${y})" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${b}</g>`;
  switch (kind) {
    case 'person':
      return s(`<circle cx="10" cy="7" r="3.2"/><path d="M4 16c0-3.3 2.7-5 6-5s6 1.7 6 5"/>`);
    case 'group':
    case 'admin':
      return s(`<circle cx="7.5" cy="7" r="2.8"/><path d="M2.5 16c0-2.8 2.2-4.3 5-4.3"/><circle cx="13.5" cy="8" r="2.4"/><path d="M10 16c0-2.5 1.9-4 4-4s4 1.5 4 4"/>`);
    case 'resource':
      return s(`<path d="M2.5 5.5h4l1.5 2h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1z"/>`);
    case 'password':
      return s(`<rect x="4.5" y="9" width="11" height="7.5" rx="1.2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>`);
  }
}

/** Opacity of things outside the highlight: soft while hovering, near-invisible when pinned. */
const FADE = {
  hover: { node: 0.28, edge: 0.14, frame: 1 },
  pinned: { node: 0.1, edge: 0.04, frame: 0.2 }
} as const;

function node(n: LayoutNode, p: Palette, op: number, selected: boolean, mark?: FindingMark): string {
  const color = kindColor(n.kind, p);
  const markColor = mark ? sevColor(mark.severity, p) : color;
  const stroke = selected ? p.text : mark ? markColor : color;
  const sw = selected ? 2.2 : mark ? 1.8 : 1.4;
  const twoLine = n.sublabel !== undefined;
  const labelY = twoLine ? n.y + n.h / 2 - 4 : n.y + n.h / 2 + 1;

  let out = `<g opacity="${op}">`;
  // A folded OU looks like a small stack, with an arrow to open it.
  if (n.folded) out += `<rect x="${n.x + 5}" y="${n.y + 5}" width="${n.w}" height="${n.h}" rx="5" fill="${p.panel}" stroke="${stroke}" stroke-width="1" opacity="0.6"/>`;
  out += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="5" fill="${p.panel}" stroke="${stroke}" stroke-width="${sw}"/>`;
  if (n.folded) out += chevron(n.x + n.w - 14, n.y + n.h / 2, false, p.quiet);
  out += icon(n.kind, n.x + 12, n.y + (n.h - 20) / 2, color);
  out += `<text x="${n.x + 40}" y="${labelY}" font-family="'IBM Plex Mono', monospace" font-size="13" font-weight="600" fill="${p.text}" dominant-baseline="middle">${esc(n.label)}</text>`;
  if (twoLine) {
    out += `<text x="${n.x + 40}" y="${n.y + n.h / 2 + 12}" font-family="'IBM Plex Sans', sans-serif" font-size="11.5" fill="${p.quiet}" dominant-baseline="middle">${esc(n.sublabel!)}</text>`;
  }
  if (mark) {
    // Severity dot on the top-left corner, and a short tag under the box.
    out += `<circle cx="${n.x}" cy="${n.y}" r="5.5" fill="${markColor}" stroke="${p.panel}" stroke-width="1.5"/>`;
    out += `<text x="${n.x + 2}" y="${n.y + n.h + 13}" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="${markColor}">${esc(SEV_WORD[mark.severity])} · ${esc(mark.label)}</text>`;
  }
  if (n.mfa) {
    const bx = n.x + n.w - 46;
    const by = n.y - 11;
    out += `<g opacity="${op}"><rect x="${bx}" y="${by}" width="52" height="20" rx="10" fill="${p.rule}"/>`;
    out += `<rect x="${bx + 10}" y="${by + 7}" width="7" height="6" rx="1" fill="none" stroke="#fff" stroke-width="1.2"/><path d="M${bx + 11.5} ${by + 7}v-1.5a2 2 0 0 1 4 0v1.5" fill="none" stroke="#fff" stroke-width="1.2"/>`;
    out += `<text x="${bx + 22}" y="${by + 10}" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="#fff" dominant-baseline="middle">MFA</text></g>`;
  }
  out += `</g>`;
  return out;
}

interface EdgeStyle {
  opacity: number;
  width: number;
  label: boolean;
  animate?: boolean;
}

function edge(e: LayoutModel['edges'][number], p: Palette, style: EdgeStyle): string {
  const color = p[e.colorKey];
  const { opacity: op, width: sw, animate = false } = style;
  const pts = e.points;
  // Cubic branch: M start C control1 control2 end.
  const d =
    pts.length >= 4
      ? `M${pts[0]!.x} ${pts[0]!.y} C${pts[1]!.x} ${pts[1]!.y} ${pts[2]!.x} ${pts[2]!.y} ${pts[3]!.x} ${pts[3]!.y}`
      : pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`).join(' ');
  let out = `<g opacity="${op}">`;
  out += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"${animate ? ' class="flow"' : ''}/>`;
  if (e.label && style.label) {
    const w = e.label.length * 6.4 + 18;
    const fill = animate ? color : p.panel;
    const tcol = animate ? '#fff' : color;
    out += `<rect x="${e.labelX - w / 2}" y="${e.labelY - 10}" width="${w}" height="20" rx="10" fill="${fill}" stroke="${color}" stroke-width="1"/>`;
    out += `<text x="${e.labelX}" y="${e.labelY}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11.5" font-weight="${animate ? 600 : 500}" fill="${tcol}" dominant-baseline="middle">${esc(e.label)}</text>`;
  }
  if (e.items.length > 1 && !(e.label && style.label)) {
    // Several rights on one line: say how many. The full label replaces it when active.
    out += `<circle cx="${e.labelX}" cy="${e.labelY}" r="9.5" fill="${p.panel}" stroke="${color}" stroke-width="1.4"/>`;
    out += `<text x="${e.labelX}" y="${e.labelY + 0.5}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="${color}" dominant-baseline="middle">${e.items.length}</text>`;
  }
  out += `</g>`;
  return out;
}

/** A small arrow: down for an open frame, right for a folded one. */
function chevron(x: number, y: number, open: boolean, color: string): string {
  const d = open ? 'M-4 -2 L0 2.5 L4 -2' : 'M-2 -4 L2.5 0 L-2 4';
  return `<path transform="translate(${x},${y})" d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function frame(f: LayoutModel['frames'][number], p: Palette, op: number): string {
  let out = `<g opacity="${op}">`;
  out += `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="8" fill="none" stroke="${p.line}" stroke-width="1.4" stroke-dasharray="4 4"/>`;
  out += chevron(f.x + 15, f.y + 11, true, p.quiet);
  out += `<text x="${f.x + 26}" y="${f.y + 15}" font-family="'IBM Plex Mono', monospace" font-size="12.5" font-weight="600" fill="${p.text}">${esc(f.label)}</text>`;
  if (f.badge) {
    const w = badgeWidth(f.badge);
    const bx = f.x + f.w - w - 10;
    out += `<rect x="${bx}" y="${f.y + 4}" width="${w}" height="20" rx="10" fill="${p.rule}"/>`;
    out += `<text x="${bx + w / 2}" y="${f.y + 15}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="#fff">${esc(f.badge)}</text>`;
  }
  if (f.empty) {
    out += `<text x="${f.x + 12}" y="${f.y + f.h / 2 + 8}" font-family="'IBM Plex Sans', sans-serif" font-size="12" fill="${p.quiet}">Empty for now. Move your computers here.</text>`;
  }
  out += `</g>`;
  return out;
}

/** The boxes, lines and frames, without the <svg> around them. */
function drawing(model: LayoutModel, p: Palette, opts: SvgOptions): string {
  const hn = opts.highlightNodes;
  const he = opts.highlightEdges;
  let body = '';
  const anim = opts.animateEdges;
  const fade = opts.pinned ? FADE.pinned : FADE.hover;
  const lit = hn ? model.nodes.filter((n) => hn.has(n.id)) : null;
  const holdsLit = (f: LayoutModel['frames'][number]) =>
    !lit || lit.some((n) => n.x >= f.x && n.x + n.w <= f.x + f.w && n.y >= f.y && n.y + n.h <= f.y + f.h);
  for (const f of model.frames) body += frame(f, p, holdsLit(f) ? 1 : fade.frame);
  const labelAll = opts.labels !== 'active';
  // Draw faded and plain edges first, then the highlighted ones on top.
  const onTop = (e: LayoutModel['edges'][number]) => (anim?.has(e.id) || he?.has(e.id) || opts.peek === e.id) ?? false;
  for (const e of model.edges) {
    if (onTop(e)) continue;
    body += edge(e, p, he ? { opacity: fade.edge, width: 1.7, label: false } : { opacity: 0.85, width: 1.7, label: labelAll });
  }
  for (const e of model.edges) {
    if (!onTop(e)) continue;
    const animate = anim?.has(e.id) ?? false;
    const bright = animate || opts.pinned;
    body += edge(e, p, { opacity: bright ? 1 : 0.85, width: animate ? 2.6 : opts.pinned ? 2.3 : 1.7, label: true, animate });
  }
  for (const n of model.nodes) {
    const shown = !hn || hn.has(n.id) || opts.peek === n.id;
    body += node(n, p, shown ? 1 : fade.node, opts.selected === n.id, opts.findingMarks?.get(n.id));
  }
  return body;
}

function backdrop(width: number, height: number, p: Palette): string {
  return (
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${p.bg}"/>` +
    `<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${p.line}"/></pattern>` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="url(#dots)"/>`
  );
}

export function renderModel(model: LayoutModel, opts: SvgOptions = {}): string {
  const p = opts.theme === 'dark' ? DARK : LIGHT;
  const vb = opts.viewBox ?? `0 0 ${model.width} ${model.height}`;
  const body = (opts.background ? backdrop(model.width, model.height, p) : '') + drawing(model, p, opts);
  const style = `<style>${opts.css ?? ''}@keyframes dash{to{stroke-dashoffset:-24}}.flow{stroke-dasharray:7 5;animation:dash .5s linear infinite}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${model.width}" height="${model.height}" font-family="'IBM Plex Sans', sans-serif">${style}${body}</svg>`;
}

/** Convenience: lay out a design and render it (used for export + document). */
export function renderSvg(design: Design, opts: SvgOptions = {}): string {
  return renderModel(layout(design), { background: true, ...opts });
}

/** Only the given boxes and lines, with the unit frames drawn tightly around what is left. */
function only(model: LayoutModel, keep: { nodes: Set<string>; edges: Set<string> }): LayoutModel {
  const nodes = model.nodes.filter((n) => keep.nodes.has(n.id));
  const frames = model.frames.flatMap((f) => {
    const inside = nodes.filter((n) => n.x >= f.x && n.x + n.w <= f.x + f.w && n.y >= f.y && n.y + n.h <= f.y + f.h);
    if (!inside.length) return [];
    const x = Math.min(...inside.map((n) => n.x)) - FRAME_PAD;
    const y = Math.min(...inside.map((n) => n.y)) - FRAME_PAD - FRAME_HEADER;
    const right = Math.max(x + frameTitleWidth(f), ...inside.map((n) => n.x + n.w + FRAME_PAD));
    const bottom = Math.max(...inside.map((n) => n.y + n.h)) + FRAME_PAD;
    return [{ ...f, x, y, w: right - x, h: bottom - y }];
  });
  return { ...model, nodes, frames, edges: model.edges.filter((e) => keep.edges.has(e.id)) };
}

/** The area everything drawn takes up, with labels, tags and badges, so nothing is cut off. */
function extent(model: LayoutModel, marks?: Map<string, FindingMark>) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (l: number, t: number, r: number, b: number) => {
    x0 = Math.min(x0, l);
    y0 = Math.min(y0, t);
    x1 = Math.max(x1, r);
    y1 = Math.max(y1, b);
  };
  for (const n of model.nodes) {
    add(n.x - 6, n.y - (n.mfa ? 12 : 6), n.x + n.w + 7, n.y + n.h + 6);
    const m = marks?.get(n.id);
    if (m) add(n.x, n.y, n.x + 2 + textWidth(`${SEV_WORD[m.severity]} · ${m.label}`, 11), n.y + n.h + 18);
  }
  for (const f of model.frames) add(f.x, f.y, f.x + f.w, f.y + f.h);
  for (const e of model.edges) {
    for (const q of e.points) add(q.x, q.y, q.x, q.y);
    const half = e.label ? (e.label.length * 6.4 + 18) / 2 : 0;
    add(e.labelX - half, e.labelY - 10, e.labelX + half, e.labelY + 10);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A safe guess at how wide a text is, on the wide side. */
const textWidth = (s: string, size: number) => s.length * size * 0.6;

export interface ImageOptions extends Pick<SvgOptions, 'theme' | 'css' | 'findingMarks' | 'selected'> {
  title: string;
  subtitle: string;
  /** Draw only these boxes and lines. */
  keep?: { nodes: Set<string>; edges: Set<string> };
}

/** A picture to put in a report: title, the whole map with room around it, and what the colours mean. */
export function renderImage(full: LayoutModel, opts: ImageOptions): { svg: string; width: number; height: number } {
  const p = opts.theme === 'dark' ? DARK : LIGHT;
  const model = opts.keep ? only(full, opts.keep) : full;
  const map = extent(model, opts.findingMarks);
  const PAD = 40;
  const HEADER = 74;
  const FOOTER = 52;

  const used = EDGE_LEGEND.filter((l) => model.edges.some((e) => e.colorKey === l.key));
  const itemW = (label: string) => 30 + textWidth(label, 13) + 18;
  const legendW = used.reduce((w, l) => w + itemW(l.label), 0);
  const inner = Math.max(map.w, legendW, textWidth(opts.title, 22), textWidth(opts.subtitle, 13));
  const width = Math.ceil(inner + 2 * PAD);
  const height = Math.ceil(PAD + HEADER + map.h + (used.length ? FOOTER : 0) + PAD);

  let out = backdrop(width, height, p);
  out += `<text x="${PAD}" y="${PAD + 18}" font-size="22" font-weight="600" fill="${p.text}">${esc(opts.title)}</text>`;
  out += `<text x="${PAD}" y="${PAD + 40}" font-size="13" font-weight="500" fill="${p.quiet}">${esc(opts.subtitle)}</text>`;
  const left = PAD + (inner - map.w) / 2 - map.x;
  const top = PAD + HEADER - map.y;
  out += `<g transform="translate(${left},${top})">${drawing(model, p, { findingMarks: opts.findingMarks, selected: opts.selected })}</g>`;
  let x = PAD;
  const y = height - PAD - 4;
  for (const l of used) {
    out += `<rect x="${x}" y="${y - 6}" width="20" height="4" rx="2" fill="${p[l.key]}"/>`;
    out += `<text x="${x + 28}" y="${y}" font-size="13" font-weight="500" fill="${p.text}">${esc(l.label)}</text>`;
    x += itemW(l.label);
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="'IBM Plex Sans', sans-serif">` +
    `<style>${opts.css ?? ''}</style>${out}</svg>`;
  return { svg, width, height };
}
