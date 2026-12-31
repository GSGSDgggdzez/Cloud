<script lang="ts">
  import { tick } from 'svelte';
  import { app } from '../state/app.svelte';
  import { downloadText } from '../download';
  import { ImportError, convertExport, openExport, type ExportFile, type ImportResult } from '../import';
  import adScript from '../import/scripts/export-ad.ps1?raw';
  import entraScript from '../import/scripts/export-entra.ps1?raw';
  import ImportReport from './ImportReport.svelte';

  const SOURCES = {
    ad: {
      label: 'Active Directory',
      script: adScript,
      file: 'export-ad.ps1',
      output: 'ad-export.json',
      reads: 'Groups, people, OUs, who is in which, and who has rights on groups and OUs.',
      run: 'Run it on a computer in the domain that has the ActiveDirectory module (RSAT).'
    },
    entra: {
      label: 'Entra ID',
      script: entraScript,
      file: 'export-entra.ps1',
      output: 'entra-export.json',
      reads: 'Groups, people, administrative units, owners, admin roles and Azure roles.',
      run: 'Run it with an account that has the Global Reader role. An admin may have to approve the read permissions once.'
    }
  } as const;

  let source = $state<keyof typeof SOURCES>(app.target === 'azure' ? 'entra' : 'ad');
  const chosen = $derived(SOURCES[source]);
  let anonymize = $state(false);
  let over = $state(false);
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let fileName = $state('');
  let file: ExportFile | null = null;
  let result = $state.raw<ImportResult | null>(null);
  let picker = $state<HTMLInputElement>();

  function close() {
    app.importDialog = null;
  }

  async function work(job: () => Promise<void> | void) {
    busy = true;
    problem = null;
    await tick();
    await new Promise((r) => setTimeout(r)); // let "Reading..." appear before a big file blocks the page
    try {
      await job();
    } catch (e) {
      result = null;
      problem = e instanceof ImportError ? e.message : 'This file could not be read. Nothing was changed.';
    } finally {
      busy = false;
    }
  }
  function open(f: File | undefined) {
    if (!f || busy) return;
    fileName = f.name;
    file = null;
    result = null;
    void work(async () => {
      file = openExport(await f.arrayBuffer());
      result = convertExport(file, anonymize);
    });
  }
  function reconvert() {
    if (file) void work(() => void (result = convertExport(file!, anonymize)));
  }
  function doImport() {
    if (!result) return;
    app.applyImport(result);
    close();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); // also outside the box: the browser would open the file and leave the app
    over = false;
    if (app.importDialog === 'import') open(e.dataTransfer?.files[0]);
  }
</script>

<svelte:window
  onkeydown={(e) => e.key === 'Escape' && close()}
  ondragover={(e) => e.preventDefault()}
  ondrop={onDrop}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && close()}>
  <div class="card" role="dialog" aria-modal="true" aria-label={app.importDialog === 'report' ? 'Import report' : 'Import a setup'}>
    <div class="head">
      <h2>{app.importDialog === 'report' ? 'Import report' : 'Import an existing setup'}</h2>
      <button class="x" aria-label="Close" onclick={close}>✕</button>
    </div>

    {#if app.importDialog === 'report'}
      {#if app.lastImport}
        <div class="scroll"><ImportReport report={app.lastImport.report} /></div>
      {/if}
      <div class="foot">
        <span class="spacer"></span>
        <button class="plain" onclick={close}>Close</button>
      </div>
    {:else}
      <p class="note">
        This app never connects to your directory. You run a read-only script yourself, and drop the file it makes here.
      </p>

      <div class="seg" role="group" aria-label="Where from">
        {#each Object.entries(SOURCES) as [id, s] (id)}
          <button
            class={['seg-btn', { active: source === id }]}
            aria-pressed={source === id}
            onclick={() => (source = id as keyof typeof SOURCES)}>{s.label}</button
          >
        {/each}
      </div>

      <div class="step">
        <span class="num">1</span>
        <div>
          <b>Get the script, and read it</b>
          <p class="quiet">{chosen.reads} No passwords, emails or other details.</p>
          <button class="plain" onclick={() => downloadText(chosen.file, chosen.script, 'application/x-powershell')}
            >Download {chosen.file}</button
          >
          <details>
            <summary>Show the script</summary>
            <pre>{chosen.script}</pre>
          </details>
        </div>
      </div>
      <div class="step">
        <span class="num">2</span>
        <div>
          <b>Run it yourself</b>
          <p class="quiet">{chosen.run} It makes <code>{chosen.output}</code>. That file is confidential.</p>
        </div>
      </div>
      <div class="step">
        <span class="num">3</span>
        <div class="grow">
          <b>Drop the file here</b>
          <button
            class={['drop', { over }]}
            ondragenter={() => (over = true)}
            ondragleave={() => (over = false)}
            onclick={() => picker?.click()}
          >
            {#if busy}Reading {fileName}...{:else if fileName}{fileName} (click to choose another){:else}Drop the .json file, or click to choose it{/if}
          </button>
          <input
            bind:this={picker}
            type="file"
            accept=".json,application/json"
            aria-label="Export file"
            hidden
            onchange={(e) => {
              open(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
          <label class="check">
            <input type="checkbox" bind:checked={anonymize} disabled={busy} onchange={reconvert} />
            <span>Anonymize names <span class="quiet">(Group 1, person1, Unit 1, no domain)</span></span>
          </label>
        </div>
      </div>

      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      {#if result && !busy}
        <div class="scroll boxed"><ImportReport report={result.report} /></div>
      {/if}

      <div class="foot">
        <span class="quiet tail">
          Names are saved in this browser only. The AI helper sends your text to your AI provider if you use it.
        </span>
        <button class="plain" onclick={close}>Cancel</button>
        <button class="go" disabled={!result || busy} onclick={doImport}>Import</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 18, 28, 0.42);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 40px 16px;
    overflow: auto;
    z-index: 50;
  }
  .card {
    width: 100%;
    max-width: 620px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 14px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
    padding: 20px;
  }
  .head {
    display: flex;
    align-items: center;
    margin-bottom: 4px;
  }
  .head h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 650;
    flex: 1;
  }
  .x {
    border: none;
    background: none;
    color: var(--quiet);
    font-size: 14px;
    padding: 2px 4px;
  }
  .x:hover {
    color: var(--text);
  }
  .note {
    margin: 0 0 14px;
    font-size: var(--fs-13);
    color: var(--quiet);
    line-height: 1.45;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    margin-bottom: 14px;
  }
  .seg-btn {
    border: none;
    background: var(--panel);
    color: var(--quiet);
    padding: 5px 12px;
  }
  .seg-btn.active {
    background: var(--panel-2);
    color: var(--text);
    font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .step {
    display: flex;
    gap: 12px;
    margin-bottom: 14px;
  }
  .step > div {
    min-width: 0;
  }
  .grow {
    flex: 1;
  }
  .num {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
  }
  .step p {
    margin: 2px 0 8px;
    font-size: var(--fs-13);
    line-height: 1.45;
  }
  details {
    margin-top: 8px;
    font-size: var(--fs-13);
  }
  summary {
    cursor: pointer;
  }
  pre {
    max-height: 240px;
    overflow: auto;
    margin: 6px 0 0;
    padding: 10px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--panel-2);
    font-size: 11.5px;
    line-height: 1.5;
  }
  .drop {
    display: block;
    width: 100%;
    margin: 6px 0 10px;
    padding: 20px 12px;
    border: 1.5px dashed var(--line-strong);
    border-radius: 9px;
    background: var(--panel-2);
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .drop:hover,
  .drop.over {
    border-color: var(--text);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-13);
  }
  .bad {
    margin: 0 0 12px;
    font-size: var(--fs-13);
    color: var(--high);
  }
  .scroll {
    max-height: 46vh;
    overflow: auto;
    margin-bottom: 14px;
  }
  .boxed {
    border: 1px solid var(--line);
    border-radius: 9px;
    padding: 12px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    border-top: 1px solid var(--line);
    padding-top: 14px;
  }
  .spacer {
    flex: 1;
  }
  .tail {
    flex: 1;
    font-size: 12px;
    line-height: 1.4;
  }
  .plain {
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--text);
    border-radius: 9px;
    padding: 7px 14px;
  }
  .plain:hover {
    background: var(--panel-2);
  }
  .go {
    border: 1px solid var(--text);
    background: var(--text);
    color: var(--panel);
    border-radius: 9px;
    padding: 7px 18px;
    font-weight: 550;
  }
  .go[disabled] {
    opacity: 0.5;
    cursor: default;
  }
</style>
