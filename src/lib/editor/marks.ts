import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';

/** A line to colour in the editor. `color` is a CSS colour from our own palette. */
export interface EditorMark {
  line: number;
  color: string;
  main: boolean;
}

export const setMarks = StateEffect.define<EditorMark[]>();

/** Lines behind whatever the mouse points at on the map or in the lists. */
export const markedLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const doc = tr.state.doc;
      deco = Decoration.set(
        e.value
          .filter((m) => m.line >= 1 && m.line <= doc.lines)
          .map((m) =>
            Decoration.line({
              class: m.main ? 'cm-pointed cm-pointed-main' : 'cm-pointed',
              attributes: { style: `--mark: ${m.color}` }
            }).range(doc.line(m.line).from)
          ),
        true
      );
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f)
});

/** Bring a line into view, only when it is not already there. Never moves the cursor. */
export function showLine(view: EditorView, line: number) {
  if (line < 1 || line > view.state.doc.lines) return;
  const box = view.scrollDOM;
  if (box.clientHeight === 0) return; // the text panel is closed
  const pos = view.state.doc.line(line).from;
  const at = view.lineBlockAt(pos);
  if (at.top >= box.scrollTop && at.bottom <= box.scrollTop + box.clientHeight) return;
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
}
