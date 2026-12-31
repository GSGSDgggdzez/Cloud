<script lang="ts">
  import {
    AI_FORMATS,
    MODEL_CATALOG,
    canReach,
    defaultBaseUrl,
    formatContext,
    headersToText,
    parseHeaders,
    profileValid,
    type AiFormat,
    type CatalogModel,
    type ModelProfile
  } from '../ai/profiles';
  import { AiError, listModels, testConnection } from '../ai/ai';

  let {
    profile,
    isNew,
    onsave,
    oncancel
  }: {
    profile: ModelProfile;
    isNew: boolean;
    onsave: (p: ModelProfile) => void;
    oncancel: () => void;
  } = $props();

  // A one-time snapshot to seed the editable copy (the modal remounts per edit).
  // svelte-ignore state_referenced_locally
  const seed = $state.snapshot(profile) as ModelProfile;
  let name = $state(seed.name);
  let format = $state<AiFormat>(seed.format);
  let model = $state(seed.model);
  let baseUrl = $state(seed.baseUrl);
  let key = $state(seed.key);
  // Number inputs give a number, or nothing when empty.
  let maxTokens = $state<number | null | undefined>(seed.advanced?.maxTokens);
  let temperature = $state<number | null | undefined>(seed.advanced?.temperature);
  let headersText = $state(headersToText(seed.advanced?.headers));

  let advancedOpen = $state(false);
  let catalogOpen = $state(false);
  let search = $state('');
  let fetched = $state.raw<{ from: string; models: CatalogModel[] } | null>(null); // the provider's own list
  let testing = $state(false);
  let refreshing = $state(false);
  let msg = $state<string | null>(null);
  let msgOk = $state(false);

  /** A list belongs to one address; another address needs its own. */
  const source = $derived(`${format} ${baseUrl.trim()}`);
  const loaded = $derived(fetched?.from === source);
  const catalog = $derived(loaded ? fetched!.models : MODEL_CATALOG[format]);
  const shown = $derived(catalog.filter((m) => m.id.toLowerCase().includes(search.trim().toLowerCase())));
  const context = $derived(
    catalog.find((m) => m.id === model.trim())?.context ??
      (seed.model === model.trim() && `${seed.format} ${seed.baseUrl}` === source ? seed.context : undefined)
  );

  function draft(): ModelProfile {
    const advanced: NonNullable<ModelProfile['advanced']> = {};
    if (maxTokens && maxTokens >= 1) advanced.maxTokens = Math.floor(maxTokens);
    if (typeof temperature === 'number' && format === 'openai') advanced.temperature = temperature;
    const hdrs = parseHeaders(headersText);
    if (Object.keys(hdrs).length) advanced.headers = hdrs;
    return {
      id: profile.id,
      name: name.trim(),
      format,
      model: model.trim(),
      baseUrl: baseUrl.trim(),
      key: key.trim(),
      ...(context ? { context } : {}),
      ...(Object.keys(advanced).length ? { advanced } : {})
    };
  }

  const valid = $derived(profileValid(draft()));
  const reachable = $derived(canReach(draft()));

  function pick(id: string) {
    model = id;
    catalogOpen = false;
  }

  function toggleCatalog() {
    catalogOpen = !catalogOpen;
    search = '';
    if (catalogOpen && !loaded && reachable) void refresh();
  }

  async function refresh() {
    if (refreshing || !reachable) return;
    const from = source;
    refreshing = true;
    msg = null;
    try {
      const models = await listModels(draft());
      if (models.length) {
        fetched = { from, models };
        catalogOpen = true;
      } else {
        msg = 'The provider returned no models. Type the model name yourself.';
        msgOk = false;
      }
    } catch (e) {
      msg = e instanceof AiError ? e.message : 'Could not list models.';
      msgOk = false;
    } finally {
      refreshing = false;
    }
  }

  async function test() {
    if (testing) return;
    testing = true;
    msg = null;
    try {
      msg = await testConnection(draft());
      msgOk = true;
    } catch (e) {
      msg = e instanceof AiError ? e.message : 'Connection failed.';
      msgOk = false;
    } finally {
      testing = false;
    }
  }

  function save() {
    if (valid) onsave(draft());
  }

  function onBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) oncancel();
  }
  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') oncancel();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onBackdrop}>
  <div class="card" role="dialog" aria-modal="true" aria-label={isNew ? 'New model profile' : 'Edit model profile'}>
    <div class="head">
      <h2>{isNew ? 'New model profile' : 'Edit model profile'}</h2>
      <button class="x" aria-label="Close" onclick={oncancel}>✕</button>
    </div>
    <p class="note">
      {#if isNew}New profiles are not activated automatically; use "Set as active" on its card to enable it.
      {:else}Changes are used from your next request.{/if}
    </p>

    <div class="grid2">
      <label class="fld">
        <span>Name</span>
        <input placeholder="e.g. OpenAI production" bind:value={name} />
      </label>
      <label class="fld">
        <span>Format</span>
        <select bind:value={format}>
          {#each AI_FORMATS as f (f.id)}
            <option value={f.id}>{f.label}</option>
          {/each}
        </select>
      </label>
    </div>

    <div class="fld">
      <span>Model</span>
      <div class="modelrow">
        <input class="code" aria-label="Model" placeholder="claude-opus-5-6" spellcheck="false" bind:value={model} />
        <button class="ghost" aria-expanded={catalogOpen} onclick={toggleCatalog}>
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="M12 6v14M12 6c-2-1.6-5-2-9-2v14c4 0 7 .4 9 2 2-1.6 5-2 9-2V4c-4 0-7 .4-9 2z" />
          </svg>
          Catalog
        </button>
        <button class="ghost icon" title={reachable ? 'Load the models your provider offers' : 'Fill in the base URL and key first'} aria-label="Load models" onclick={refresh} disabled={refreshing || !reachable}>
          <svg class={{ spin: refreshing }} width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 11a8 8 0 0 0-14-4.5L3 9M3 4v5h5M4 13a8 8 0 0 0 14 4.5l3-2.5M21 20v-5h-5" />
          </svg>
        </button>
      </div>
      {#if catalogOpen}
        <div class="catalog">
          {#if catalog.length > 8}
            <input class="search" placeholder="Search {catalog.length} models" aria-label="Search models" bind:value={search} />
          {/if}
          {#each shown as m (m.id)}
            <button class="opt" onclick={() => pick(m.id)}>
              <span>{m.id}</span>
              {#if m.context}<span class="size">{formatContext(m.context)}</span>{/if}
            </button>
          {/each}
          <div class="cathint">
            {#if refreshing}Loading the models your provider offers...
            {:else if !reachable && !catalog.length}Fill in the base URL first, then your provider's models appear here.
            {:else if !catalog.length}No list from this provider. Type the model name yourself.
            {:else if !shown.length}No model matches.
            {:else if loaded}From your provider.
            {:else}Known models. Add your key to load the full list.{/if}
          </div>
        </div>
      {/if}
      <small>
        {#if context}Context: {formatContext(context)}{:else if model.trim()}Context: not given by the provider{:else}Pick from the catalog, or type any model name.{/if}
      </small>
    </div>

    <label class="fld">
      <span>Base URL {format === 'openai' ? '(required)' : '(optional)'}</span>
      <input
        class="code"
        type="url"
        spellcheck="false"
        placeholder={format === 'anthropic' ? defaultBaseUrl('anthropic') : 'https://<host>/v1'}
        bind:value={baseUrl}
      />
      <small>
        {#if format === 'anthropic'}
          Leave blank to use Anthropic's API directly.
        {:else}
          Enter the OpenAI-compatible base URL from your provider or gateway, usually ending in /v1.
        {/if}
      </small>
    </label>

    <label class="fld">
      <span>API Key {format === 'openai' ? '(empty for a local server without one)' : ''}</span>
      <input type="password" placeholder="sk-…" autocomplete="off" spellcheck="false" bind:value={key} />
      <small>Saved only in this browser, and sent only to the address above.</small>
    </label>

    <div class="adv">
      <button class="advtoggle" onclick={() => (advancedOpen = !advancedOpen)}>
        <span class={['chev', { open: advancedOpen }]}>▸</span> Advanced settings
      </button>
      {#if advancedOpen}
        <div class="advbody">
          <div class="grid2">
            <label class="fld">
              <span>Max tokens</span>
              <input type="number" min="1" placeholder={format === 'anthropic' ? '16000' : 'provider default'} bind:value={maxTokens} />
            </label>
            {#if format === 'openai'}
              <label class="fld">
                <span>Temperature</span>
                <input type="number" step="0.1" min="0" max="2" placeholder="provider default" bind:value={temperature} />
              </label>
            {/if}
          </div>
          <label class="fld">
            <span>Custom headers (one per line, "Name: value")</span>
            <textarea rows="2" placeholder="HTTP-Referer: https://my-app.example" bind:value={headersText}></textarea>
          </label>
        </div>
      {/if}
    </div>

    {#if msg}
      <p class={['msg', { ok: msgOk, bad: !msgOk }]}>{msg}</p>
    {/if}

    <div class="foot">
      <button class="test" onclick={test} disabled={!valid || testing}>
        {testing ? 'Testing…' : 'Test connection'}
      </button>
      <span class="spacer"></span>
      <button class="cancel" onclick={oncancel}>Cancel</button>
      <button class="create" onclick={save} disabled={!valid}>{isNew ? 'Create' : 'Save'}</button>
    </div>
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
    padding: 48px 16px;
    overflow: auto;
    z-index: 50;
  }
  .card {
    width: 100%;
    max-width: 580px;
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
  .note {
    margin: 0 0 16px;
    font-size: var(--fs-13);
    color: var(--quiet);
    line-height: 1.45;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-bottom: 14px;
    font-size: var(--fs-13);
  }
  .fld > span {
    font-weight: 550;
  }
  .fld small {
    color: var(--quiet);
    font-size: 12px;
    line-height: 1.4;
  }
  input,
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 9px 11px;
    border: 1px solid var(--line-strong, var(--line));
    border-radius: 9px;
    background: var(--panel);
    color: var(--text);
    font: inherit;
  }
  textarea {
    resize: vertical;
    font-family: var(--font-mono);
    font-size: 12px;
  }
  input:focus,
  select:focus,
  textarea:focus {
    outline: 2px solid var(--accent, #4b6bfb);
    outline-offset: 0;
    border-color: transparent;
  }
  .modelrow {
    display: flex;
    gap: 8px;
  }
  .modelrow input {
    flex: 1;
  }
  .ghost {
    border: 1px solid var(--line-strong, var(--line));
    background: var(--panel-2, #f5f6f8);
    color: var(--text);
    border-radius: 9px;
    padding: 0 12px;
    font: inherit;
    cursor: pointer;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .ghost:hover:not([disabled]) {
    border-color: var(--quiet);
  }
  .ghost.icon {
    padding: 0 11px;
    font-size: 15px;
  }
  .ghost[disabled] {
    opacity: 0.5;
    cursor: default;
  }
  .catalog {
    margin-top: 6px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--panel-2, #f7f8fa);
    padding: 6px;
    max-height: 190px;
    overflow: auto;
  }
  .code {
    font-family: var(--font-mono);
  }
  .search {
    padding: 6px 8px;
    border-radius: 6px;
    margin-bottom: 4px;
  }
  .size {
    color: var(--quiet);
  }
  .spin {
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .opt {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    color: var(--text);
    font: inherit;
    font-family: var(--font-mono);
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
  }
  .opt:hover {
    background: var(--accent-soft);
  }
  .cathint {
    color: var(--quiet);
    font-size: 11.5px;
    padding: 6px 8px 2px;
  }
  .adv {
    border-top: 1px solid var(--line);
    padding-top: 12px;
    margin-bottom: 12px;
  }
  .advtoggle {
    border: none;
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 550;
    cursor: pointer;
    padding: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .chev {
    display: inline-block;
    transition: transform 0.12s ease;
    color: var(--quiet);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .advbody {
    margin-top: 12px;
  }
  .msg {
    margin: 0 0 12px;
    font-size: var(--fs-13);
    line-height: 1.4;
  }
  .msg.ok {
    color: var(--ok, #1a7f4b);
  }
  .msg.bad {
    color: var(--high);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    border-top: 1px solid var(--line);
    padding-top: 16px;
  }
  .spacer {
    flex: 1;
  }
  .test,
  .cancel {
    border: 1px solid var(--line-strong, var(--line));
    background: var(--panel);
    color: var(--text);
    border-radius: 9px;
    padding: 8px 14px;
    font: inherit;
    cursor: pointer;
  }
  .test:hover:not([disabled]),
  .cancel:hover {
    background: var(--panel-2, #f5f6f8);
  }
  .create {
    border: 1px solid var(--text);
    background: var(--text);
    color: var(--panel);
    border-radius: 9px;
    padding: 8px 18px;
    font: inherit;
    font-weight: 550;
    cursor: pointer;
  }
  .create[disabled],
  .test[disabled] {
    opacity: 0.5;
    cursor: default;
  }
  .x {
    border: none;
    background: none;
    color: var(--quiet);
    cursor: pointer;
    font-size: 14px;
    padding: 2px 4px;
  }
  .x:hover {
    color: var(--text);
  }
</style>
