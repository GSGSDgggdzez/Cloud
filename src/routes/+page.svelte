<script lang="ts">
  import TopBar from '../lib/components/TopBar.svelte';
  import EditorPane from '../lib/components/EditorPane.svelte';
  import DiagramPane from '../lib/components/DiagramPane.svelte';
  import BottomPanel from '../lib/components/BottomPanel.svelte';
  import ImportModal from '../lib/components/ImportModal.svelte';
  import AiHelper from '../lib/components/AiHelper.svelte';
  import ReviewBar from '../lib/components/ReviewBar.svelte';
  import Versions from '../lib/components/Versions.svelte';
  import { app } from '../lib/state/app.svelte';

  // The line between text and diagram: click it to close or open the text, drag it to resize.
  const CLOSE_BELOW = 12; // % of the window: let go of a drag narrower than this and the text closes
  let drag = $state<{ x: number; width: number; moved: boolean } | null>(null);

  function startDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    drag = { x: e.clientX, width: app.sideWidth, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDrag(e: PointerEvent) {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
    if (!drag.moved) return;
    const pct = (e.clientX / window.innerWidth) * 100;
    app.sideOpen = pct >= CLOSE_BELOW;
    if (app.sideOpen) app.sideWidth = Math.min(75, Math.max(20, pct));
  }
  function endDrag() {
    if (drag && !drag.moved) app.sideOpen = !app.sideOpen;
    else if (drag && !app.sideOpen) app.sideWidth = drag.width; // dragged shut: open at the old width next time
    drag = null;
  }
  function onDividerKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') app.sideOpen = !app.sideOpen;
    else if (app.sideOpen && e.key === 'ArrowLeft') app.sideWidth = Math.max(20, app.sideWidth - 2);
    else if (app.sideOpen && e.key === 'ArrowRight') app.sideWidth = Math.min(75, app.sideWidth + 2);
    else return;
    e.preventDefault();
  }

  // Autosave to localStorage.
  $effect(() => {
    app.persist();
  });
</script>

<!-- For when you come back from the docs; the HTML itself gets both from hooks.server.ts. -->
<svelte:head>
  <title>Mendraft</title>
</svelte:head>

<div class="app">
  <TopBar />

  <div class="split" style="grid-template-columns: {app.sideOpen ? `${app.sideWidth}%` : '0'} {app.sideOpen ? 6 : 16}px minmax(0, 1fr);">
    <!-- LEFT: editor -->
    <!-- Only hidden when closed, so the editor keeps its undo history. -->
    <div class={['left', { closed: !app.sideOpen }]}>
      <div class="toolbar">
        <span class="editor-label">Describe your setup</span>
        <span class="right-side">
          <Versions />
          {#if app.lastImport}
            <button class="small" onclick={() => (app.importDialog = 'report')}>Import report</button>
            <button class="small" title="Go back to the design you had before the import" onclick={() => app.undoImport()}
              >Undo import</button
            >
          {/if}
          {#if app.saved}
            <span class="saved quiet">Saved in this browser</span>
          {:else}
            <span class="saved unsaved" title="The browser has no room left for a design this big. Copy the text to keep it.">Not saved: too big</span>
          {/if}
        </span>
      </div>

      <ReviewBar />

      <div class="editorwrap">
        <EditorPane />
      </div>

      <AiHelper />
    </div>

    <!-- DIVIDER -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class={['divider', { closed: !app.sideOpen, dragging: drag?.moved }]}
      role="separator"
      aria-orientation="vertical"
      aria-label={app.sideOpen ? 'Hide the text panel' : 'Show the text panel'}
      aria-valuenow={app.sideOpen ? Math.round(app.sideWidth) : 0}
      title={app.sideOpen ? 'Click to hide the text, drag to resize' : 'Click to show the text'}
      tabindex="0"
      onpointerdown={startDrag}
      onpointermove={onDrag}
      onpointerup={endDrag}
      onpointercancel={() => (drag = null)}
      onkeydown={onDividerKey}
    >
      <svg class="arrow" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </div>

    <!-- RIGHT: live diagram -->
    <div class="right">
      <DiagramPane />
    </div>
  </div>

  <BottomPanel />
</div>

{#if app.importDialog}
  <ImportModal />
{/if}

<style>
  .app {
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .split {
    flex: 1;
    display: grid;
    min-height: 0;
    /* One row that fills the container height (not the content), so each pane is
       the viewport and the diagram canvas can measure and fit correctly. */
    grid-template-rows: minmax(0, 1fr);
  }
  .left {
    grid-column: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-right: 1px solid var(--line);
    background: var(--panel);
  }
  .toolbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--line);
  }
  .editor-label {
    font-weight: 600;
  }
  .saved {
    font-size: var(--fs-13);
  }
  .unsaved {
    color: var(--high);
    font-weight: 600;
  }
  .right-side {
    display: flex;
    align-items: center;
    gap: 8px;
    white-space: nowrap;
  }
  .small {
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    padding: 2px 9px;
    border-radius: var(--radius);
    font-size: var(--fs-13);
  }
  .small:hover {
    background: var(--panel-2);
    border-color: var(--quiet);
  }
  .editorwrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .left.closed {
    display: none;
  }
  .divider {
    grid-column: 2;
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--line);
    color: var(--quiet);
    cursor: pointer;
    touch-action: none;
    user-select: none;
  }
  .divider.dragging {
    cursor: col-resize;
  }
  /* Room around the line, mostly on the diagram side, so it need not be hit exactly. */
  .divider::before {
    content: '';
    position: absolute;
    inset: 0 -8px 0 -2px;
  }
  .divider.closed {
    background: var(--panel);
    border-right: 1px solid var(--line);
  }
  .divider.closed .arrow {
    transform: rotate(180deg);
  }
  .divider:hover,
  .divider:focus-visible {
    background: var(--line-strong);
    color: var(--text);
  }
  .arrow {
    flex: none;
  }
  .right {
    grid-column: 3;
    min-width: 0;
    overflow: hidden;
  }
</style>
