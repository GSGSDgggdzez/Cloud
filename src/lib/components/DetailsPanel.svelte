<script lang="ts">
  import { app } from '../state/app.svelte';
  import { removeLine } from '../lang/edits';
  import { rightDef, type ColorKey } from '../lang/rights';
  import { pathLines } from '../layout/lines';
  import {
    graphOf,
    compare,
    explain,
    nodeId,
    pathsToCritical,
    rightsOf,
    whoControls,
    type GraphNode,
    type Reach
  } from '../graph';

  const KIND_WORD: Record<string, string> = {
    person: 'Person',
    group: 'Group',
    unit: 'Unit',
    resource: 'Resource',
    domain: 'Domain'
  };

  const graph = $derived(graphOf(app.design));
  const node = $derived<GraphNode | null>(app.focus ? (graph.nodes.get(app.focus) ?? null) : null);

  const reach = $derived<Reach[]>(node ? pruneToControl(rightsOf(graph, node.id)) : []);
  const controllers = $derived<Reach[]>(node ? whoControls(graph, node.id) : []);
  const critical = $derived<Reach[]>(node ? pathsToCritical(graph, node.id) : []);

  // Other groups available to compare the focused group with.
  const otherGroups = $derived(
    node && node.kind === 'group'
      ? app.design.groups.map((g) => g.name).filter((n) => n.toLowerCase() !== node.name.toLowerCase())
      : []
  );
  const cmp = $derived.by(() => {
    if (!node || node.kind !== 'group' || !app.compareWith) return null;
    const other = nodeId('group', app.compareWith);
    if (!graph.nodes.has(other)) return null;
    return compare(graph, node.id, other);
  });

  /** Keep reachable targets worth showing (drop the bare inheritance hops to a parent group). */
  function pruneToControl(items: Reach[]): Reach[] {
    return items.filter((r) => r.node.kind !== 'person' || r.path.some((e) => e.control));
  }

  interface WrittenLine {
    text: string;
    line: number;
    color: ColorKey;
    other: string; // the box at the far end
  }
  /** Lines sharing the same two boxes, which the map draws as one line with a count. */
  interface LineSet {
    other: string;
    rows: WrittenLine[];
  }
  function bySide(rows: WrittenLine[]): LineSet[] {
    const sets = new Map<string, LineSet>();
    for (const r of rows.sort((x, y) => x.line - y.line)) {
      const key = r.other.toLowerCase();
      const set = sets.get(key);
      if (set) set.rows.push(r);
      else sets.set(key, { other: r.other, rows: [r] });
    }
    return [...sets.values()];
  }
  const ACCESS_COLOR: Record<string, ColorKey> = { read: 'eRead', edit: 'eEdit', own: 'eOwn' };
  // Every written line, with both ends, so each side of a merged line can list it.
  const allLines = $derived([
    ...app.design.rights.map((r) => ({
      from: r.from,
      to: r.toKind === 'domain' ? 'the domain' : r.to,
      toKind: r.toKind as GraphNode['kind'],
      text: rightDef(r.id).line(r.from, r.to, r.onGroups),
      line: r.source.line,
      color: rightDef(r.id).color
    })),
    ...app.design.grants.map((g) => ({
      from: g.group,
      to: g.resource,
      toKind: 'resource' as GraphNode['kind'],
      text: `${g.group} can ${g.access} ${g.resource}`,
      line: g.source.line,
      color: ACCESS_COLOR[g.access]!
    })),
    ...app.design.adminRoles.map((a) => ({
      from: a.group,
      to: a.scope ?? a.role,
      toKind: (a.scope ? 'resource' : 'role') as GraphNode['kind'] | 'role',
      text: `${a.group} act as ${a.role}${a.scope ? ` on ${a.scope}` : ''}`,
      line: a.source.line,
      color: 'eAdmin' as ColorKey
    }))
  ]);
  /** Lines written FROM this node, and lines others have ON it. Each is removable. */
  const written = $derived.by(() => {
    if (!node) return [];
    const nm = node.name.toLowerCase();
    if (node.kind !== 'person' && node.kind !== 'group') return [];
    return bySide(allLines.filter((l) => l.from.toLowerCase() === nm).map((l) => ({ ...l, other: l.to })));
  });
  const incoming = $derived.by(() => {
    if (!node) return [];
    const nm = node.name.toLowerCase();
    const here = (l: (typeof allLines)[number]) =>
      l.toKind === node.kind && (node.kind === 'domain' || l.to.toLowerCase() === nm);
    return bySide(allLines.filter(here).map((l) => ({ ...l, other: l.from })));
  });
  function removeAt(line: number) {
    app.setText(removeLine(app.text, line));
  }

  function close() {
    app.clearFocus();
  }
  function focusName(name: string, kind: GraphNode['kind']) {
    app.focusOn(kind === 'domain' ? 'domain:' : nodeId(kind, name));
  }
</script>

{#snippet lineSets(sets: LineSet[], word: string)}
  {#each sets as set (set.other)}
    {#if set.rows.length > 1}<div class="setname">{set.rows.length} rights {word} {set.other}</div>{/if}
    {#each set.rows as w (w.line + w.text)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class={['wrow', { inset: set.rows.length > 1 }]}
        onpointerenter={() => (app.listMarks = [{ line: w.line, color: w.color, main: true }])}
        onpointerleave={() => (app.listMarks = null)}
      >
        <code title={w.text}>{w.text}</code>
        <button class="rm" onclick={() => removeAt(w.line)} aria-label="Remove this line" title="Remove this line">✕</button>
      </div>
    {/each}
  {/each}
{/snippet}

{#if node}
  <aside class="panel" onpointerdown={(e) => e.stopPropagation()}>
    <header>
      <div class="title">
        <span class="kind">{KIND_WORD[node.kind] ?? node.kind}</span>
        <strong>{node.name}</strong>
        {#if node.critical}<span class="crit">critical</span>{/if}
      </div>
      <button class="x" onclick={close} aria-label="Close">✕</button>
    </header>

    {#if written.length}
      <section class="written">
        <h4>Written here — click ✕ to remove</h4>
        {@render lineSets(written, 'on')}
      </section>
    {/if}

    {#if incoming.length}
      <section>
        <h4>What others have on it</h4>
        {@render lineSets(incoming, 'from')}
      </section>
    {/if}

    {#if critical.length}
      <section class="danger">
        <h4>Reaches {critical.length} critical target{critical.length === 1 ? '' : 's'}</h4>
        {#each critical.slice(0, 8) as r (r.node.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="row" onpointerenter={() => (app.listMarks = pathLines(r.path))} onpointerleave={() => (app.listMarks = null)}>
            <button class="target" onclick={() => focusName(r.node.name, r.node.kind)}>{r.node.name}</button>
            <div class="chain">{explain(r.path)}</div>
          </div>
        {/each}
      </section>
    {/if}

    <section>
      <h4>What it can reach ({reach.length})</h4>
      {#if reach.length === 0}
        <p class="empty">Nothing yet.</p>
      {:else}
        {#each reach.slice(0, 40) as r (r.node.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="row" onpointerenter={() => (app.listMarks = pathLines(r.path))} onpointerleave={() => (app.listMarks = null)}>
            <button class="target" onclick={() => focusName(r.node.name, r.node.kind)}>{r.node.name}</button>
            <div class="chain">{explain(r.path)}</div>
          </div>
        {/each}
      {/if}
    </section>

    <section>
      <h4>Who can control it ({controllers.length})</h4>
      {#if controllers.length === 0}
        <p class="empty">No one takes it over.</p>
      {:else}
        {#each controllers.slice(0, 40) as r (r.node.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="row" onpointerenter={() => (app.listMarks = pathLines(r.path))} onpointerleave={() => (app.listMarks = null)}>
            <button class="target" onclick={() => focusName(r.node.name, r.node.kind)}>{r.node.name}</button>
            <div class="chain">{explain(r.path)}</div>
          </div>
        {/each}
      {/if}
    </section>

    {#if node.kind === 'group' && otherGroups.length}
      <section>
        <h4>Compare with</h4>
        <select bind:value={app.compareWith}>
          <option value={null}>— pick a group —</option>
          {#each otherGroups as g (g)}
            <option value={g}>{g}</option>
          {/each}
        </select>
        {#if cmp}
          <div class="cmp">
            <div><b>Only {node.name}:</b> {cmp.onlyA.map((n) => n.name).join(', ') || '—'}</div>
            <div><b>Only {app.compareWith}:</b> {cmp.onlyB.map((n) => n.name).join(', ') || '—'}</div>
            <div><b>Both:</b> {cmp.shared.map((n) => n.name).join(', ') || '—'}</div>
          </div>
        {/if}
      </section>
    {/if}
  </aside>
{/if}

<style>
  .panel {
    position: absolute;
    top: 14px;
    right: 14px;
    width: 340px;
    max-height: calc(100% - 92px);
    overflow-y: auto;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 10px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
    padding: 12px 14px 14px;
    font-size: var(--fs-13);
    z-index: 5;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .title strong {
    font-family: 'IBM Plex Mono', monospace;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kind {
    color: var(--quiet);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .crit {
    color: #fff;
    background: var(--high, #c0362c);
    border-radius: 9px;
    padding: 1px 7px;
    font-size: 10.5px;
    font-weight: 600;
  }
  .x {
    border: none;
    background: none;
    color: var(--quiet);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
  }
  section {
    border-top: 1px solid var(--line);
    padding-top: 8px;
    margin-top: 8px;
  }
  section.danger {
    border-top: none;
    margin-top: 10px;
    padding-top: 0;
  }
  .written {
    border-top: none;
    margin-top: 0;
    padding-top: 0;
  }
  .wrow {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }
  .wrow.inset {
    padding-left: 10px;
    border-left: 2px solid var(--line);
    margin-bottom: 0;
    padding-bottom: 4px;
  }
  .wrow.inset:last-child {
    padding-bottom: 0;
  }
  .setname {
    margin: 6px 0 4px;
    font-weight: 600;
    color: var(--text);
    font-size: 12px;
  }
  .wrow code {
    flex: 1;
    min-width: 0;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11.5px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rm {
    border: none;
    background: none;
    color: var(--quiet);
    cursor: pointer;
    font-size: 12px;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 4px;
  }
  .rm:hover {
    color: var(--high, #c0362c);
    background: var(--bg);
  }
  h4 {
    margin: 0 0 6px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--quiet);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .danger h4 {
    color: var(--high, #c0362c);
  }
  .row {
    margin-bottom: 7px;
  }
  .target {
    border: none;
    background: none;
    padding: 0;
    cursor: pointer;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--group, #1f5fbf);
  }
  .target:hover {
    text-decoration: underline;
  }
  .chain {
    color: var(--quiet);
    font-size: 11.5px;
    line-height: 1.35;
  }
  .empty {
    color: var(--quiet);
    margin: 2px 0;
  }
  select {
    width: 100%;
    padding: 4px 6px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
  }
  .cmp {
    margin-top: 7px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--text);
    font-size: 12px;
    line-height: 1.35;
  }
  .cmp b {
    color: var(--quiet);
    font-weight: 600;
  }
</style>
