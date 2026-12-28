<script lang="ts">
  import TopBar from '../lib/components/TopBar.svelte';
  import EditorPane from '../lib/components/EditorPane.svelte';
  import DiagramPane from '../lib/components/DiagramPane.svelte';
  import BottomPanel from '../lib/components/BottomPanel.svelte';
  import { app } from '../lib/state/app.svelte';

  let leftPct = $state(40); // left pane width %, resizable
  let dragging = false;

  function startDrag(e: PointerEvent) {
    dragging = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDrag(e: PointerEvent) {
    if (!dragging) return;
    const pct = (e.clientX / window.innerWidth) * 100;
    leftPct = Math.min(70, Math.max(25, pct));
  }
  function endDrag(e: PointerEvent) {
    dragging = false;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
  }

  // Theme -> <html data-theme>, and autosave to localStorage.
  $effect(() => {
    document.documentElement.dataset.theme = app.theme;
  });
  $effect(() => {
    app.persist();
  });
</script>

<div class="app">
  <TopBar />

  <div class="split" style="grid-template-columns: {leftPct}% 6px 1fr;">
    <!-- LEFT: editor -->
    <div class="left">
      <div class="toolbar">
        <div class="tools">
          <button class="t" disabled title="Arrives later">Insert a line</button>
          <button class="t" disabled title="Arrives later">Import</button>
          <button class="t" disabled title="Arrives later">Export</button>
        </div>
        <span class="saved quiet">Saved in this browser</span>
      </div>

      <div class="editorwrap">
        <EditorPane />
      </div>

      <div class="aibox">
        <div>
          <div class="aibox-title">Rather describe it in your own words?</div>
          <div class="quiet aibox-sub">Connect your own AI and it writes the lines for you.</div>
        </div>
        <button class="btn" disabled title="Arrives in step 6">Connect your AI</button>
      </div>
    </div>

    <!-- DIVIDER -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="divider"
      role="separator"
      aria-orientation="vertical"
      tabindex="0"
      onpointerdown={startDrag}
      onpointermove={onDrag}
      onpointerup={endDrag}
    ></div>

    <!-- RIGHT: live diagram -->
    <div class="right">
      <DiagramPane />
    </div>
  </div>

  <BottomPanel />
</div>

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
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-right: 1px solid var(--line);
    background: var(--panel);
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--line);
  }
  .tools {
    display: flex;
    gap: 14px;
  }
  .t {
    border: none;
    background: none;
    color: var(--text);
    padding: 0;
    font-weight: 500;
  }
  .t[disabled] {
    color: var(--quiet);
    cursor: not-allowed;
  }
  .saved {
    font-size: var(--fs-13);
  }
  .editorwrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .aibox {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px;
    border-top: 1px solid var(--line);
  }
  .aibox-title {
    font-weight: 600;
  }
  .aibox-sub {
    font-size: var(--fs-13);
  }
  .divider {
    background: var(--line);
    cursor: col-resize;
  }
  .divider:hover,
  .divider:focus-visible {
    background: var(--line-strong);
  }
  .right {
    min-width: 0;
    overflow: hidden;
  }
</style>
