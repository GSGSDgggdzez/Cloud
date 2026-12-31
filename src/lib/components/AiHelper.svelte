<script lang="ts">
  import { app } from '../state/app.svelte';
  import { AiError, editDesign } from '../ai/ai';
  import { formatContext, formatLabel, makeProfile, profileHost, type ModelProfile } from '../ai/profiles';
  import ModelProfileModal from './ModelProfileModal.svelte';

  let editing = $state<ModelProfile | null>(null); // the profile being created/edited
  let editingIsNew = $state(false);
  let confirmDelete = $state<string | null>(null); // id pending a delete confirm

  let request = $state('');
  let running = $state.raw<AbortController | null>(null);
  let retrying = $state(false);
  const busy = $derived(running !== null);
  let error = $state<string | null>(null);
  let note = $state<string | null>(null);

  function expand() {
    app.aiPanel = app.aiConnected ? 'prompt' : 'manage';
  }
  function collapse() {
    app.aiPanel = null;
    error = null;
    confirmDelete = null;
  }

  function newProfile() {
    editing = makeProfile();
    editingIsNew = true;
  }
  function editProfile(p: ModelProfile) {
    editing = { ...p };
    editingIsNew = false;
  }
  function onSave(p: ModelProfile) {
    if (app.aiProfiles.some((x) => x.id === p.id)) app.updateProfile(p);
    else app.addProfile(p);
    editing = null;
  }

  /** What to ask for, going by what is wrong right now. */
  const hint = $derived(
    app.hasErrors
      ? 'e.g. Fix the errors'
      : app.findingCounts.high
        ? 'e.g. Fix the high risks'
        : app.target === 'azure'
          ? 'e.g. Give Finance read access to the finance storage and require MFA'
          : 'e.g. Add a Helpdesk group that can reset passwords in the Staff OU'
  );

  async function run() {
    const profile = app.aiActive;
    const asked = request.trim();
    if (busy || !asked || !profile) return;
    const stop = new AbortController();
    const before = app.text;
    running = stop;
    retrying = false;
    error = null;
    note = null;
    try {
      const change = await editDesign(profile, before, asked, { signal: stop.signal, onRetry: () => (retrying = true) });
      if (stop.signal.aborted) return;
      if (change.text.trim() === before.trim()) {
        note = change.note || 'The AI found nothing to change.';
      } else if (app.text !== before) {
        error = 'You changed the text while the AI was working, so its change was not used. Ask again.';
      } else {
        app.applyAi(change, asked);
        request = '';
      }
    } catch (e) {
      if (!stop.signal.aborted) error = e instanceof AiError ? e.message : 'Something went wrong talking to the model.';
    } finally {
      running = null;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      run();
    }
  }
</script>

<div class="ai">
  {#if !app.aiPanel}
    <!-- Collapsed: one calm, inviting line. -->
    <button class="bar" onclick={expand}>
      <span class="spark" aria-hidden="true">✦</span>
      <span>Ask AI to write or fix lines{app.aiConnected ? '' : app.aiProfiles.length ? ' (set a model as active first)' : ' (bring your own model)'}</span>
    </button>
  {:else if app.aiPanel === 'prompt' && app.aiActive}
    <div class="panel">
      <div class="row">
        <strong>Say what to add, change or fix</strong>
        <span class="spacer"></span>
        <button class="link" onclick={() => (app.aiPanel = 'manage')}>
          {app.aiActive.name} ▾
        </button>
        <button class="x" aria-label="Close" onclick={collapse}>✕</button>
      </div>
      <textarea
        bind:value={request}
        onkeydown={onKeydown}
        rows="2"
        placeholder={hint}
        disabled={busy}
      ></textarea>
      <div class="actions">
        {#if error}
          <span class="err">{error}</span>
        {:else if note}
          <span class="ok">{note}</span>
        {/if}
        <span class="spacer"></span>
        {#if running}
          <span class="sub-inline" role="status">{retrying ? 'Correcting its mistakes…' : 'Working…'}</span>
          <button class="btn" onclick={() => running?.abort()}>Stop</button>
        {:else}
          <button class="btn" disabled={!request.trim()} onclick={run}>Ask AI</button>
        {/if}
      </div>
    </div>
  {:else}
    <!-- Manage model profiles -->
    <div class="panel">
      <div class="row">
        <strong>Model profiles</strong>
        <span class="spacer"></span>
        {#if app.aiConnected}
          <button class="link" onclick={() => (app.aiPanel = 'prompt')}>Ask AI</button>
        {/if}
        <button class="x" aria-label="Close" onclick={collapse}>✕</button>
      </div>

      {#if app.aiProfiles.length === 0}
        <p class="sub">Bring your own AI: any OpenAI-compatible provider, gateway or local server, or Anthropic. You give the address, the model and your key.</p>
      {/if}

      <ul class="cards">
        {#each app.aiProfiles as p (p.id)}
          <li class={['pcard', { active: p.id === app.aiActiveId }]}>
            {#if confirmDelete === p.id}
              <div class="confirm">
                <span>Remove “{p.name || 'this profile'}”?</span>
                <span class="spacer"></span>
                <button class="link" onclick={() => (confirmDelete = null)}>Cancel</button>
                <button class="link danger" onclick={() => { app.deleteProfile(p.id); confirmDelete = null; }}>Remove</button>
              </div>
            {:else}
              <div class="pmain">
                <div class="pinfo">
                  <div class="pname">
                    {p.name || 'Untitled'}
                    {#if p.id === app.aiActiveId}<span class="badge">Active</span>{/if}
                  </div>
                  <div class="pmeta">
                    <span class="mono">{p.model || 'no model'}</span>
                    {#if p.context}· {formatContext(p.context)} context{/if} · {formatLabel(p.format)} · {profileHost(p)}
                  </div>
                </div>
              </div>
              <div class="prow">
                {#if p.id !== app.aiActiveId}
                  <button class="activate" onclick={() => app.setActiveProfile(p.id)}>Set as active</button>
                {/if}
                <span class="spacer"></span>
                <button class="link" onclick={() => editProfile(p)}>Edit</button>
                <button class="link danger" onclick={() => (confirmDelete = p.id)}>Delete</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>

      <button class="newbtn" onclick={newProfile}>+ New profile</button>
    </div>
  {/if}
</div>

{#if editing}
  <ModelProfileModal
    profile={editing}
    isNew={editingIsNew}
    onsave={onSave}
    oncancel={() => (editing = null)}
  />
{/if}

<style>
  .ai {
    border-top: 1px solid var(--line);
  }
  .bar {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px;
    border: none;
    background: none;
    color: var(--quiet);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .bar:hover {
    background: var(--panel-2);
    color: var(--text);
  }
  .spark {
    color: var(--accent, #4b6bfb);
    font-size: 15px;
  }
  .panel {
    max-height: 45vh;
    overflow: auto;
    padding: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .sub {
    margin: 0 0 10px;
    font-size: var(--fs-13);
    color: var(--quiet);
    line-height: 1.45;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 9px;
    border: 1px solid var(--line-strong, var(--line));
    border-radius: 7px;
    background: var(--bg, #fff);
    color: var(--text);
    font: inherit;
    resize: vertical;
    min-height: 44px;
    margin-bottom: 8px;
  }
  textarea:focus {
    outline: 2px solid var(--accent, #4b6bfb);
    outline-offset: 0;
    border-color: transparent;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .spacer {
    flex: 1;
  }
  .btn {
    border: 1px solid var(--text);
    background: var(--text);
    color: var(--bg, #fff);
    border-radius: 7px;
    padding: 7px 14px;
    font: inherit;
    font-weight: 550;
    cursor: pointer;
  }
  .btn[disabled] {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .cards {
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pcard {
    border: 1px solid var(--line);
    border-radius: 9px;
    padding: 10px;
  }
  .pcard.active {
    border-color: var(--accent, #4b6bfb);
    background: color-mix(in srgb, var(--accent, #4b6bfb) 6%, transparent);
  }
  .pmain {
    display: flex;
    margin-bottom: 8px;
  }
  .pname {
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .badge {
    font-size: 10.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--accent, #4b6bfb);
    border: 1px solid currentColor;
    border-radius: 5px;
    padding: 1px 5px;
  }
  .pmeta {
    font-size: 12px;
    color: var(--quiet);
    margin-top: 3px;
    word-break: break-word;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .prow,
  .confirm {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .newbtn {
    width: 100%;
    border: 1px dashed var(--line-strong, var(--line));
    background: none;
    color: var(--text);
    border-radius: 9px;
    padding: 9px;
    font: inherit;
    cursor: pointer;
  }
  .newbtn:hover {
    background: var(--panel-2, #f5f6f8);
  }
  .activate {
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--text);
    border-radius: 7px;
    padding: 3px 10px;
    font-size: var(--fs-13);
  }
  .activate:hover {
    background: var(--panel-2);
  }
  .link {
    border: none;
    background: none;
    color: var(--accent, #4b6bfb);
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
  .link.danger {
    color: var(--high);
  }
  .x {
    border: none;
    background: none;
    color: var(--quiet);
    cursor: pointer;
    font-size: 13px;
    padding: 2px 4px;
  }
  .x:hover {
    color: var(--text);
  }
  .sub-inline {
    color: var(--quiet);
    font-size: var(--fs-13);
  }
  .err {
    color: var(--high);
    font-size: var(--fs-13);
  }
  .ok {
    color: var(--ok, #1a7f4b);
    font-size: var(--fs-13);
  }
</style>
