<script lang="ts">
  import { app } from '../state/app.svelte';
  import type { Version } from '../history/versions';

  let open = $state(false);
  let root = $state<HTMLDivElement>();

  const rows = $derived([...app.history.list].reverse());
  const WHO = { ai: 'AI', you: 'You', load: 'New' } as const;

  const isNow = (v: Version) => v.id === app.history.current && !app.edited;

  function when(at: number): string {
    const d = new Date(at);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString()
      ? time
      : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
  }
  function pick(v: Version) {
    app.goToVersion(v.id);
    open = false;
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (open && !root?.contains(e.target as Node)) open = false;
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') open = false;
  }}
/>

{#if app.history.list.length > 1}
  <div class="versions" bind:this={root}>
    <button class="step" title="Back to the version before this one" aria-label="Back one version" disabled={!app.canGoBack} onclick={() => app.back()}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6L4 11l5 5M4 11h10a6 6 0 0 1 0 12" transform="translate(0 -3)" /></svg>
    </button>
    <button class="step" title="Forward one version" aria-label="Forward one version" disabled={!app.canGoForward} onclick={() => app.forward()}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l5 5-5 5M20 11H10a6 6 0 0 0 0 12" transform="translate(0 -3)" /></svg>
    </button>
    <button class={['open', { on: open }]} aria-expanded={open} onclick={() => (open = !open)}>Versions</button>

    {#if open}
      <ul class="list">
        {#if app.edited}
          <li class="row now"><span class="who">You</span><span class="note">Your edits since then</span><span class="tag">Now</span></li>
        {/if}
        {#each rows as v (v.id)}
          <li>
            <button class={['row', { now: isNow(v) }]} title={v.said || v.note} onclick={() => pick(v)}>
              <span class={['who', v.by]}>{WHO[v.by]}</span>
              <span class="note">{v.note}</span>
              {#if v.added}<span class="plus">+{v.added}</span>{/if}
              {#if v.removed}<span class="minus">−{v.removed}</span>{/if}
              {#if isNow(v)}<span class="tag">Now</span>{:else}<span class="time">{when(v.at)}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .versions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .step,
  .open {
    border: 1px solid transparent;
    background: none;
    color: var(--text);
    border-radius: var(--radius);
    height: 26px;
    font-size: var(--fs-13);
  }
  .step {
    display: grid;
    place-items: center;
    width: 28px;
    padding: 0;
  }
  .step path {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .step[disabled] {
    color: var(--line-strong);
    cursor: default;
  }
  .open {
    padding: 0 8px;
  }
  .step:not([disabled]):hover,
  .open:hover,
  .open.on {
    background: var(--panel-2);
    border-color: var(--line);
  }
  /* Over the text, as wide as the text panel. */
  .list {
    position: absolute;
    z-index: 5;
    top: 100%;
    left: 0;
    right: 0;
    max-height: 50vh;
    overflow: auto;
    margin: 0;
    padding: 4px;
    list-style: none;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-top: none;
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
  }
  .row {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
    border: none;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font-size: var(--fs-13);
    text-align: left;
  }
  button.row:hover {
    background: var(--panel-2);
  }
  .row.now {
    background: var(--accent-soft);
  }
  .who {
    flex: none;
    width: 30px;
    color: var(--quiet);
    font-weight: 600;
  }
  .who.ai {
    color: var(--group);
  }
  .note {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plus {
    color: var(--resource);
  }
  .minus {
    color: var(--high);
  }
  .time {
    color: var(--quiet);
  }
  .tag {
    font-weight: 600;
  }
</style>
