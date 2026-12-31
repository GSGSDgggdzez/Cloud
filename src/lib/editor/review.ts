/**
 * The change under review, drawn in the text: new lines are green, lines that
 * went away are shown in red where they were, and each change can be undone by
 * itself. The marks move along while you type.
 */
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import type { Hunk } from '../history/diff';

interface Place {
  from: number; // start of the first new line, or of the line after a removal
  to: number; // end of the last new line; equal to `from` when nothing was added
  added: boolean;
  removed: string[];
  last: boolean; // a removal after the very last line
}

export const setReview = StateEffect.define<Hunk[]>();
const dropPlace = StateEffect.define<number>(); // its index

/** The edit that puts the old lines back in place of the new ones. */
export function undoing(p: Place, length: number): { from: number; to: number; insert: string } {
  const { from, to } = p;
  const old = p.removed.join('\n');
  if (!p.added) return { from, to, insert: p.last ? `\n${old}` : `${old}\n` };
  if (p.removed.length) return { from, to, insert: old };
  // Only new lines: take one line break with them.
  return to < length ? { from, to: to + 1, insert: '' } : { from: Math.max(0, from - 1), to, insert: '' };
}

function undoPlace(view: EditorView, index: number) {
  const p = view.state.field(reviewed).places[index];
  if (!p) return;
  view.dispatch({ changes: undoing(p, view.state.doc.length), effects: dropPlace.of(index) });
  view.focus();
}

export function undoAll(view: EditorView) {
  const { places } = view.state.field(reviewed);
  view.dispatch({ changes: places.map((p) => undoing(p, view.state.doc.length)), effects: setReview.of([]) });
  view.focus();
}

function undoButton(view: EditorView, index: number): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'cm-undo-one';
  b.textContent = 'Undo this';
  b.title = 'Put these lines back as they were';
  b.onmousedown = (e) => e.preventDefault(); // keep the cursor where it is
  b.onclick = () => undoPlace(view, index);
  return b;
}

class RemovedLines extends WidgetType {
  constructor(
    readonly lines: string[],
    readonly index: number
  ) {
    super();
  }
  eq(o: RemovedLines) {
    return o.index === this.index && o.lines.join('\n') === this.lines.join('\n');
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'cm-removed';
    this.lines.forEach((text, i) => {
      const line = document.createElement('div');
      line.className = 'cm-removed-line';
      const del = document.createElement('del');
      del.textContent = text || ' ';
      line.append(del);
      if (i === 0) line.append(undoButton(view, this.index));
      box.append(line);
    });
    return box;
  }
  get estimatedHeight() {
    return this.lines.length * 24;
  }
  ignoreEvent() {
    return true;
  }
}

class UndoAdded extends WidgetType {
  constructor(readonly index: number) {
    super();
  }
  eq(o: UndoAdded) {
    return o.index === this.index;
  }
  toDOM(view: EditorView) {
    return undoButton(view, this.index);
  }
  ignoreEvent() {
    return true;
  }
}

function draw(state: EditorState, places: Place[]): DecorationSet {
  const out: Range<Decoration>[] = [];
  places.forEach((p, index) => {
    if (p.removed.length) {
      out.push(Decoration.widget({ widget: new RemovedLines(p.removed, index), block: true, side: p.last ? 1 : -1 }).range(p.from));
    }
    if (!p.added) return;
    const first = state.doc.lineAt(p.from);
    for (let n = first.number; n <= state.doc.lines; n++) {
      const line = state.doc.line(n);
      if (line.from > p.to) break;
      out.push(Decoration.line({ class: 'cm-added' }).range(line.from));
    }
    if (!p.removed.length) out.push(Decoration.widget({ widget: new UndoAdded(index), side: 1 }).range(first.to));
  });
  return Decoration.set(out, true);
}

export const reviewed = StateField.define<{ places: Place[]; deco: DecorationSet }>({
  create: () => ({ places: [], deco: Decoration.none }),
  update(value, tr) {
    let { places } = value;
    let changed = false;
    if (tr.docChanged && places.length) {
      places = places.map((p) => ({ ...p, from: tr.changes.mapPos(p.from, p.added ? -1 : 1), to: tr.changes.mapPos(p.to, 1) }));
      changed = true;
    }
    for (const e of tr.effects) {
      if (e.is(dropPlace)) places = places.filter((_, i) => i !== e.value);
      else if (e.is(setReview)) {
        const { doc } = tr.state;
        places = e.value.map((h) => {
          const from = h.line > doc.lines ? doc.length : doc.line(h.line).from;
          const to = h.added ? doc.line(Math.min(doc.lines, h.line + h.added - 1)).to : from;
          return { from, to, added: h.added > 0, removed: h.removed, last: h.line > doc.lines };
        });
      } else continue;
      changed = true;
    }
    return changed ? { places, deco: draw(tr.state, places) } : value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco)
});

/** Bring a change into view: the next one below the last one shown, and then round again. */
export function showChange(view: EditorView, index: number): number {
  const { places } = view.state.field(reviewed);
  if (!places.length || view.scrollDOM.clientHeight === 0) return 0;
  const i = index % places.length;
  view.dispatch({ effects: EditorView.scrollIntoView(places[i]!.from, { y: 'center' }) });
  return i;
}
