<script lang="ts">
  import { app } from '../state/app.svelte';
  import { downloadText } from '../download';

  type Tab = 'checks' | 'script' | 'document';
  let tab = $state<Tab>('checks');
  let collapsed = $state(false);
  let copied = $state(false);

  const errors = $derived(app.errors);
  const findings = $derived(app.findings);
  const counts = $derived(app.findingCounts);
  const SEV_WORD = { high: 'High', medium: 'Medium', low: 'Low' } as const;

  const artifacts = $derived(app.artifacts);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
    }
  }
</script>

<section class={['panel', { collapsed }]}>
  <div class="tabs">
    <button class={['tab', { active: tab === 'checks' }]} onclick={() => (tab = 'checks')}>
      {#if app.hasErrors}
        <span class="err">Errors</span><span class="count err-count">{errors.length}</span>
      {:else if findings.length}
        Checks<span class="count checks-count">{findings.length}</span>
      {:else}
        Checks
      {/if}
    </button>
    <button class={['tab', { active: tab === 'script' }]} onclick={() => (tab = 'script')}>Script</button>
    <button class={['tab', { active: tab === 'document' }]} onclick={() => (tab = 'document')}
      >Document</button
    >
    <span class="spacer"></span>
    {#if app.hasErrors}<span class="hint quiet">Fix the errors to download.</span>{/if}
    <button class="linkbtn" onclick={() => (collapsed = !collapsed)}>{collapsed ? 'Show' : 'Hide'}</button>
  </div>

  {#if !collapsed}
    <div class="body">
      {#if tab === 'checks'}
        {#if app.hasErrors}
          <ul class="rows">
            {#each errors as e (e.line + ':' + e.col + e.message)}
              <li class="row">
                <button class="lineref" onclick={() => (app.activeLine = e.line)}>Line {e.line}</button>
                <div class="rowtext">
                  <div class="rowtitle">{e.message}</div>
                  {#if e.suggestion}<div class="rowdesc quiet">{e.suggestion}</div>{/if}
                </div>
              </li>
            {/each}
          </ul>
        {:else if findings.length}
          <div class="summary">
            {#if counts.high}<span class="pill high">{counts.high} high</span>{/if}
            {#if counts.medium}<span class="pill medium">{counts.medium} medium</span>{/if}
            {#if counts.low}<span class="pill low">{counts.low} low</span>{/if}
          </div>
          <ul class="rows">
            {#each findings as f (f.id + ':' + f.line + ':' + f.message)}
              <li class="row">
                <button class="lineref sev-{f.severity}" onclick={() => (app.activeLine = f.line)}>
                  <span class="dot sev-bg-{f.severity}"></span>Line {f.line}
                </button>
                <div class="rowtext">
                  <div class="rowtitle">
                    {f.message}
                    <span class="sev sev-{f.severity}">{SEV_WORD[f.severity]}</span>
                    <span class="checkid">{f.id}</span>
                  </div>
                  <div class="rowdesc quiet">{f.reason}</div>
                </div>
                {#if f.fix}
                  <button class="fixbtn" onclick={() => app.applyFix(f.fix!)}>{f.fix.label}</button>
                {/if}
              </li>
            {/each}
          </ul>
        {:else}
          <p class="empty quiet">No problems found. Your setup looks safe.</p>
        {/if}
      {:else if tab === 'script'}
        {#if !artifacts}
          <p class="empty quiet">Fix the errors above, then the setup script appears here.</p>
        {:else}
          <div class="docbar">
            <span class="fname">{artifacts.scriptName}</span>
            <span class="spacer"></span>
            <button class="minibtn" onclick={() => copy(artifacts.script)}>{copied ? 'Copied' : 'Copy'}</button>
            <button class="minibtn" onclick={() => downloadText(artifacts.scriptName, artifacts.script, 'application/x-powershell')}>Download .ps1</button>
          </div>
          <pre class="code">{artifacts.script}</pre>
        {/if}
      {:else if !artifacts}
        <p class="empty quiet">Fix the errors above, then the explaining document appears here.</p>
      {:else}
        <div class="docbar">
          <span class="fname">{artifacts.documentName}</span>
          <span class="spacer"></span>
          <button class="minibtn" onclick={() => copy(artifacts.document)}>{copied ? 'Copied' : 'Copy'}</button>
          <button class="minibtn" onclick={() => downloadText(artifacts.documentName, artifacts.document, 'text/markdown')}>Download .md</button>
        </div>
        <pre class="doc">{artifacts.document}</pre>
      {/if}
    </div>
  {/if}
</section>

<style>
  .panel {
    border-top: 1px solid var(--line);
    background: var(--panel);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--line);
  }
  .tab {
    border: none;
    background: none;
    color: var(--quiet);
    padding: 6px 10px;
    border-radius: var(--radius);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .tab.active {
    color: var(--text);
    font-weight: 600;
  }
  .count {
    display: inline-flex;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    align-items: center;
    justify-content: center;
    border-radius: 9px;
    font-size: 12px;
    font-weight: 600;
  }
  .err {
    color: var(--high);
  }
  .err-count {
    background: var(--high);
    color: #fff;
  }
  .checks-count {
    background: var(--line);
    color: var(--text);
  }
  .summary {
    display: flex;
    gap: 8px;
    padding: 10px 14px 4px;
  }
  .pill {
    font-size: 12px;
    font-weight: 600;
    padding: 2px 9px;
    border-radius: 9px;
    color: #fff;
  }
  .pill.high {
    background: var(--high);
  }
  .pill.medium {
    background: var(--medium);
  }
  .pill.low {
    background: var(--low);
  }
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-right: 6px;
    vertical-align: middle;
  }
  .sev-bg-high {
    background: var(--high);
  }
  .sev-bg-medium {
    background: var(--medium);
  }
  .sev-bg-low {
    background: var(--low);
  }
  .sev-high {
    color: var(--high);
  }
  .sev-medium {
    color: var(--medium);
  }
  .sev-low {
    color: var(--low);
  }
  .sev {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    margin-left: 6px;
  }
  .checkid {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--quiet);
    margin-left: 6px;
  }
  .fixbtn {
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    padding: 4px 10px;
    border-radius: var(--radius);
    font-size: var(--fs-13);
    white-space: nowrap;
    align-self: center;
  }
  .fixbtn:hover {
    background: var(--panel-2);
    border-color: var(--quiet);
  }
  .spacer {
    flex: 1;
  }
  .hint {
    font-size: var(--fs-13);
    margin-right: 6px;
  }
  .linkbtn {
    border: none;
    background: none;
    color: var(--text);
    padding: 5px 8px;
    border-radius: var(--radius);
  }
  .linkbtn:hover {
    background: var(--panel-2);
  }
  .body {
    overflow: auto;
    max-height: 30vh;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    gap: 14px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
    align-items: baseline;
  }
  .lineref {
    border: none;
    background: none;
    color: var(--high);
    font-weight: 600;
    padding: 0;
    white-space: nowrap;
    min-width: 54px;
    text-align: left;
    text-decoration: underline;
  }
  .lineref.sev-medium {
    color: var(--medium);
  }
  .lineref.sev-low {
    color: var(--low);
  }
  .rowtitle {
    font-weight: 600;
  }
  .rowdesc {
    font-size: var(--fs-13);
  }
  .empty {
    padding: 16px;
  }
  .docbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--line);
    position: sticky;
    top: 0;
    background: var(--panel);
    z-index: 1;
  }
  .fname {
    font-family: var(--mono);
    font-size: var(--fs-13);
    color: var(--quiet);
  }
  .minibtn {
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    padding: 3px 10px;
    border-radius: var(--radius);
    font-size: var(--fs-13);
  }
  .minibtn:hover {
    background: var(--panel-2);
    border-color: var(--quiet);
  }
  .code,
  .doc {
    margin: 0;
    padding: 12px 16px;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--text);
  }
  .doc {
    font-family: var(--sans, inherit);
    font-size: var(--fs-14);
    line-height: 1.6;
  }
</style>
