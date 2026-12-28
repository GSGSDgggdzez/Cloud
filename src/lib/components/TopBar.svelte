<script lang="ts">
  import { app } from '../state/app.svelte';
  import { EXAMPLES } from '../examples';
  import { downloadText } from '../download';

  let examplesOpen = $state(false);

  function pick(id: string) {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (ex) app.loadExample(ex);
    examplesOpen = false;
  }

  const artifacts = $derived(app.artifacts);
  const downloadTitle = $derived(
    app.hasErrors ? 'Fix the errors to download' : 'Download the setup script and document'
  );

  function download() {
    if (!artifacts) return;
    downloadText(artifacts.scriptName, artifacts.script, 'application/x-powershell');
    downloadText(artifacts.documentName, artifacts.document, 'text/markdown');
  }
</script>

<header class="topbar">
  <div class="brand">
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2" y="2" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="19" y="19" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2" />
      <path d="M13 7h9v12" fill="none" stroke="currentColor" stroke-width="2" />
    </svg>
    <span class="name">Cloud setup designer</span>
    <span class="divider" aria-hidden="true"></span>
    <span class="title quiet">{app.title}</span>
  </div>

  <div class="actions">
    <div class="seg" role="group" aria-label="Target">
      <button
        class={['seg-btn', { active: app.target === 'azure' }]}
        aria-pressed={app.target === 'azure'}
        onclick={() => app.setTarget('azure')}>Azure</button
      >
      <button
        class={['seg-btn', { active: app.target === 'onprem' }]}
        aria-pressed={app.target === 'onprem'}
        onclick={() => app.setTarget('onprem')}>On-premises</button
      >
    </div>

    <div class="menu">
      <button class="linkbtn" aria-expanded={examplesOpen} onclick={() => (examplesOpen = !examplesOpen)}
        >Examples</button
      >
      {#if examplesOpen}
        <ul class="dropdown">
          {#each EXAMPLES as ex (ex.id)}
            <li><button onclick={() => pick(ex.id)}>{ex.title}</button></li>
          {/each}
        </ul>
      {/if}
    </div>

    <a class="linkbtn" href="/docs">Docs</a>
    <button class="linkbtn" disabled title="Arrives in step 6">Connect AI</button>
    <button class="linkbtn" disabled title="Arrives in a later step">Share</button>

    <button class="icon" title="Toggle theme" aria-label="Toggle theme" onclick={() => app.toggleTheme()}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" />
        <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
      </svg>
    </button>

    <button
      class="btn btn-filled download"
      disabled={app.hasErrors || !artifacts}
      title={downloadTitle}
      onclick={download}>Download</button
    >
  </div>
</header>

<style>
  .topbar {
    height: var(--topbar-h);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .name {
    font-weight: 600;
    white-space: nowrap;
  }
  .divider {
    width: 1px;
    height: 20px;
    background: var(--line);
  }
  .title {
    font-size: var(--fs-14);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    margin-right: 4px;
  }
  .seg-btn {
    border: none;
    background: var(--panel);
    color: var(--quiet);
    padding: 5px 10px;
  }
  .seg-btn.active {
    background: var(--panel-2);
    color: var(--text);
    font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .linkbtn {
    border: none;
    background: none;
    color: var(--text);
    padding: 5px 8px;
    border-radius: var(--radius);
    text-decoration: none;
    display: inline-block;
  }
  .linkbtn:hover:not([disabled]) {
    background: var(--panel-2);
  }
  .linkbtn[disabled] {
    color: var(--quiet);
    opacity: 0.6;
    cursor: not-allowed;
  }
  .icon {
    border: none;
    background: none;
    color: var(--text);
    padding: 4px;
    border-radius: var(--radius);
    display: inline-flex;
  }
  .icon:hover {
    background: var(--panel-2);
  }
  .menu {
    position: relative;
  }
  .dropdown {
    position: absolute;
    top: 100%;
    right: 0;
    margin: 4px 0 0;
    padding: 4px;
    list-style: none;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    min-width: 200px;
    z-index: 20;
  }
  .dropdown button {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    color: var(--text);
    padding: 7px 10px;
    border-radius: var(--radius);
  }
  .dropdown button:hover {
    background: var(--panel-2);
  }
  .download {
    margin-left: 4px;
  }
</style>
