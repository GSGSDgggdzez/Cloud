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
    <!-- One per theme, picked in CSS, so the prerendered page never shows the wrong one. -->
    <img class="mark light" src="/mendraft-mark.svg" alt="" width="24" height="24" />
    <img class="mark dark" src="/mendraft-mark-dark.svg" alt="" width="24" height="24" />
    <span class="name">Mendraft</span>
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
            <li><button onclick={() => pick(ex.id)}><b>{ex.title}</b><span>{ex.about}</span></button></li>
          {/each}
        </ul>
      {/if}
    </div>

    <button class="linkbtn" onclick={() => (app.importDialog = 'import')}>Import</button>

    <a class="linkbtn" href="/docs/">Docs</a>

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
  .mark {
    flex: none;
  }
  .mark.dark,
  :global([data-theme='dark']) .mark.light {
    display: none;
  }
  :global([data-theme='dark']) .mark.dark {
    display: block;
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
  .linkbtn:hover {
    background: var(--panel-2);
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
    min-width: 300px;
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
  .dropdown b {
    display: block;
    font-weight: 550;
  }
  .dropdown span {
    color: var(--quiet);
    font-size: var(--fs-13);
  }
  .dropdown button:hover {
    background: var(--panel-2);
  }
  .download {
    margin-left: 4px;
  }
</style>
