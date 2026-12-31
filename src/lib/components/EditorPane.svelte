<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { EditorState } from '@codemirror/state';
  import {
    EditorView,
    keymap,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
    drawSelection
  } from '@codemirror/view';
  import { history, defaultKeymap, historyKeymap } from '@codemirror/commands';
  import { lintGutter } from '@codemirror/lint';
  import { highlighter, errorLinter } from '../editor/language';
  import { markedLines, setMarks, showLine } from '../editor/marks';
  import { reviewed, setReview, showChange, undoAll } from '../editor/review';
  import { legendColor } from '../layout/svg';
  import { app } from '../state/app.svelte';

  let host: HTMLDivElement;
  let view: EditorView | undefined;

  const theme = EditorView.theme({
    '&': {
      height: '100%',
      backgroundColor: 'var(--panel)',
      color: 'var(--text)',
      fontSize: 'var(--fs-14)'
    },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7' },
    '.cm-content': { caretColor: 'var(--text)' },
    '.cm-gutters': {
      backgroundColor: 'var(--panel)',
      color: 'var(--quiet)',
      border: 'none',
      paddingRight: '8px'
    },
    '.cm-activeLineGutter, .cm-activeLine': { backgroundColor: 'var(--panel-2)' },
    '.cm-line.cm-pointed': {
      backgroundColor: 'color-mix(in srgb, var(--mark) 11%, transparent)',
      boxShadow: 'inset 3px 0 0 color-mix(in srgb, var(--mark) 55%, transparent)'
    },
    '.cm-line.cm-pointed-main': {
      backgroundColor: 'color-mix(in srgb, var(--mark) 24%, transparent)',
      boxShadow: 'inset 3px 0 0 var(--mark)'
    },
    '.cm-line.cm-added': {
      backgroundColor: 'color-mix(in srgb, var(--resource) 14%, transparent)',
      boxShadow: 'inset 3px 0 0 var(--resource)'
    },
    '.cm-removed': {
      backgroundColor: 'color-mix(in srgb, var(--high) 10%, transparent)',
      boxShadow: 'inset 3px 0 0 var(--high)',
      color: 'var(--quiet)'
    },
    '.cm-removed-line': { padding: '0 2px 0 6px', whiteSpace: 'pre' },
    '.cm-undo-one': {
      marginLeft: '14px',
      padding: '0 8px',
      border: '1px solid var(--line-strong)',
      borderRadius: 'var(--radius)',
      background: 'var(--panel)',
      color: 'var(--text)',
      font: '12px/1.5 var(--font-ui)',
      cursor: 'pointer'
    },
    '.cm-undo-one:hover': { borderColor: 'var(--text)' },
    '.cm-cursor': { borderLeftColor: 'var(--text)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-t-comment': { color: 'var(--quiet)', fontStyle: 'italic' },
    '.cm-t-target': { color: 'var(--text)', fontWeight: '600' },
    '.cm-t-group': { color: 'var(--group)' },
    '.cm-t-resource': { color: 'var(--resource)' },
    '.cm-t-person': { color: 'var(--person)' },
    '.cm-t-rule': { color: 'var(--rule)' },
    '.cm-t-keyword': { color: 'var(--text)' },
    '.cm-t-number': { color: 'var(--text)' }
  });

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: app.text,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          highlighter,
          markedLines,
          reviewed,
          errorLinter,
          lintGutter(),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) app.setText(u.state.doc.toString());
            const left = u.state.field(reviewed).places.length;
            if (!left && u.startState.field(reviewed).places.length) app.review = null; // each one undone
            if (u.selectionSet) {
              const head = u.state.selection.main.head;
              app.activeLine = u.state.doc.lineAt(head).number;
            }
          })
        ]
      })
    });
    return () => view?.destroy();
  });

  // External text changes (example load, target switch) flow back into the view.
  $effect(() => {
    const incoming = app.text;
    const now = view?.state.doc.toString() ?? '';
    if (!view || incoming === now) return;
    // Only the part that differs, so the cursor and the scroll position stay where they are.
    let from = 0;
    while (from < now.length && now[from] === incoming[from]) from++;
    let end = 0;
    while (end < Math.min(now.length, incoming.length) - from && now.at(-1 - end) === incoming.at(-1 - end)) end++;
    view.dispatch({ changes: { from, to: now.length - end, insert: incoming.slice(from, incoming.length - end) } });
  });

  // Colour the change under review and show its first line. After the text itself has changed, above.
  let shown = 0;
  $effect(() => {
    const hunks = app.review?.hunks ?? [];
    if (!view) return;
    view.dispatch({ effects: setReview.of(hunks) });
    shown = 0;
    if (hunks.length) showChange(view, 0);
  });
  $effect(() => {
    if (!view || !app.nextChange) return;
    shown = showChange(view, shown + 1);
  });
  $effect(() => {
    if (!view || !app.undoReview) return;
    app.undoReview = null;
    undoAll(view);
  });

  let lastFocus: string | null = null; // a name picked in the details panel pins a box too
  // Colour the lines behind what the mouse is on, and bring the first one into view.
  $effect(() => {
    const marks = app.marks.map((m) => ({ ...m, color: legendColor(m.color, app.theme) }));
    app.text; // a new text drops the marks, so put them back
    const v = view;
    if (!v) return;
    v.dispatch({ effects: setMarks.of(marks) });
  });
  $effect(() => {
    const pinned = app.focus !== lastFocus && app.focus !== null;
    lastFocus = app.focus;
    // Only on arriving somewhere. Leaving must not scroll: you may be on your way to edit that line.
    if ((!app.listMarks && !app.pointed && !pinned) || !app.sideOpen) return;
    // A short wait, so the text does not jump around while the mouse crosses the map.
    const timer = setTimeout(() => {
      const first = app.marks[0];
      if (view && first) showLine(view, first.line);
    }, 120);
    return () => clearTimeout(timer);
  });

  // "Line 12" in the checks: select that line and bring it into view.
  $effect(() => {
    const jump = app.jump;
    if (!view || !jump) return;
    const v = view;
    app.jump = null;
    // After the side panel has opened, so the editor has a size to scroll in.
    void tick().then(() => {
      const line = v.state.doc.line(Math.min(Math.max(jump.line, 1), v.state.doc.lines));
      v.dispatch({
        selection: { anchor: line.from, head: line.to },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' })
      });
      v.focus();
    });
  });
</script>

<div class="editor" bind:this={host}></div>

<style>
  .editor {
    height: 100%;
    overflow: hidden;
  }
  .editor :global(.cm-editor) {
    height: 100%;
  }
</style>
