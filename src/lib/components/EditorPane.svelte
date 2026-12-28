<script lang="ts">
  import { onMount } from 'svelte';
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
          errorLinter,
          lintGutter(),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) app.setText(u.state.doc.toString());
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
    if (view && incoming !== view.state.doc.toString()) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: incoming } });
    }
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
