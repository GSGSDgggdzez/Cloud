import type { Design } from '../lang/design';
import type { Severity } from '../checks/types';
import { layout, type LayoutModel, type LayoutNode } from './layout';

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
export const EDGE_LEGEND: { key: string; label: string }[] = [
  { key: 'eMember', label: 'Member of' },
  { key: 'eRead', label: 'Can read' },
  { key: 'eEdit', label: 'Can edit' },
  { key: 'eOwn', label: 'Owns / full' },
  { key: 'eAdmin', label: 'Admin / acts as' }
];
export function legendColor(key: string, theme: 'light' | 'dark'): string {
  const p = theme === 'dark' ? DARK : LIGHT;
  return (p as unknown as Record<string, string>)[key] ?? p.line;
}

function edgeColor(e: LayoutModel['edges'][number], p: Palette): string {
  if (e.rel === 'member') return p.eMember;
  if (e.rel === 'admin') return p.eAdmin;
  const a = (e.access ?? '').toLowerCase();
  if (/read|view|list|get/.test(a)) return p.eRead;
  if (/edit|write|contribut|modif|change|update/.test(a)) return p.eEdit;
  if (/own|full|manage|admin|delete/.test(a)) return p.eOwn;
  return p.eRead;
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

function node(n: LayoutNode, p: Palette, dim: boolean, selected: boolean, mark?: FindingMark): string {
  const color = kindColor(n.kind, p);
  const op = dim ? 0.28 : 1;
  const markColor = mark ? sevColor(mark.severity, p) : color;
  const stroke = selected ? p.text : mark ? markColor : color;
  const sw = selected ? 2.2 : mark ? 1.8 : 1.4;
  const twoLine = n.sublabel !== undefined;
  const labelY = twoLine ? n.y + n.h / 2 - 4 : n.y + n.h / 2 + 1;

  let out = `<g opacity="${op}">`;
  out += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="5" fill="${p.panel}" stroke="${stroke}" stroke-width="${sw}"/>`;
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
    out += `<rect x="${bx + 10}" y="${by + 7}" width="7" height="6" rx="1" fill="none" stroke="#fff" stroke-width="1.2"/><path d="M${bx + 11.5} ${by + 7}v-1.5a2 2 0 0 1 4 0V7" fill="none" stroke="#fff" stroke-width="1.2"/>`;
    out += `<text x="${bx + 22}" y="${by + 10}" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="#fff" dominant-baseline="middle">MFA</text></g>`;
  }
  out += `</g>`;
  return out;
}

function edge(e: LayoutModel['edges'][number], p: Palette, dim: boolean, animate: boolean): string {
  const color = edgeColor(e, p);
  const op = dim ? 0.14 : animate ? 1 : 0.85;
  const sw = animate ? 2.6 : 1.7;
  const pts = e.points;
  // Cubic branch: M start C control1 control2 end.
  const d =
    pts.length >= 4
      ? `M${pts[0]!.x} ${pts[0]!.y} C${pts[1]!.x} ${pts[1]!.y} ${pts[2]!.x} ${pts[2]!.y} ${pts[3]!.x} ${pts[3]!.y}`
      : pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`).join(' ');
  let out = `<g opacity="${op}">`;
  out += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"${animate ? ' class="flow"' : ''}/>`;
  if (e.label && !dim) {
    const w = e.label.length * 6.4 + 18;
    const fill = animate ? color : p.panel;
    const tcol = animate ? '#fff' : color;
    out += `<rect x="${e.labelX - w / 2}" y="${e.labelY - 10}" width="${w}" height="20" rx="10" fill="${fill}" stroke="${color}" stroke-width="1"/>`;
    out += `<text x="${e.labelX}" y="${e.labelY}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11.5" font-weight="${animate ? 600 : 500}" fill="${tcol}" dominant-baseline="middle">${esc(e.label)}</text>`;
  }
  out += `</g>`;
  return out;
}

function frame(f: LayoutModel['frames'][number], p: Palette): string {
  let out = `<g>`;
  out += `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="8" fill="none" stroke="${p.line}" stroke-width="1.4" stroke-dasharray="4 4"/>`;
  out += `<text x="${f.x + 12}" y="${f.y + 15}" font-family="'IBM Plex Mono', monospace" font-size="12.5" font-weight="600" fill="${p.text}">${esc(f.label)}</text>`;
  if (f.badge) {
    const w = f.badge.length * 6.6 + 16;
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

export function renderModel(model: LayoutModel, opts: SvgOptions = {}): string {
  const p = opts.theme === 'dark' ? DARK : LIGHT;
  const hn = opts.highlightNodes;
  const he = opts.highlightEdges;
  const vb = opts.viewBox ?? `0 0 ${model.width} ${model.height}`;

  let body = '';
  if (opts.background) {
    body += `<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="${p.bg}"/>`;
    body += `<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${p.line}"/></pattern>`;
    body += `<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="url(#dots)"/>`;
  }
  const anim = opts.animateEdges;
  for (const f of model.frames) body += frame(f, p);
  // Draw dimmed/plain edges first, then the live (animated) ones on top.
  const plain = model.edges.filter((e) => !(anim?.has(e.id) ?? false));
  const live = model.edges.filter((e) => anim?.has(e.id) ?? false);
  for (const e of plain) body += edge(e, p, he ? !he.has(e.id) : false, false);
  for (const e of live) body += edge(e, p, false, true);
  for (const n of model.nodes)
    body += node(n, p, hn ? !hn.has(n.id) : false, opts.selected === n.id, opts.findingMarks?.get(n.id));

  const style = `<style>@keyframes dash{to{stroke-dashoffset:-24}}.flow{stroke-dasharray:7 5;animation:dash .5s linear infinite}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${model.width}" height="${model.height}" font-family="'IBM Plex Sans', sans-serif">${style}${body}</svg>`;
}

/** Convenience: lay out a design and render it (used for export + document). */
export function renderSvg(design: Design, opts: SvgOptions = {}): string {
  return renderModel(layout(design), { background: true, ...opts });
}
