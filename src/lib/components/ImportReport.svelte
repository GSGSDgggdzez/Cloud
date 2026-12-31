<script lang="ts">
  import type { ImportReport } from '../import';

  let { report }: { report: ImportReport } = $props();

  const ROWS = 100;
  let allRenamed = $state(false);
  let allProblems = $state(false);
  const counts = $derived(report.counts.filter((c) => c.n > 0));
  const problems = $derived(allProblems ? report.unsupported : report.unsupported.slice(0, ROWS));
  const renamed = $derived(allRenamed ? report.renamed : report.renamed.slice(0, ROWS));
</script>

<div class="report">
  <h3>Imported</h3>
  <p class="counts">
    {#each counts as c (c.label)}
      <span class="count"><b>{c.n.toLocaleString('en')}</b> {c.n === 1 ? c.one : c.label}</span>
    {/each}
  </p>

  <h3>Not supported <span class="quiet">{report.unsupported.length}</span></h3>
  {#if report.unsupported.length === 0}
    <p class="quiet none">Everything in the file could be written.</p>
  {:else}
    <ul>
      {#each problems as u, i (i)}
        <li class={u.level}>{u.text}</li>
      {/each}
    </ul>
    {#if problems.length < report.unsupported.length}
      <button class="more" onclick={() => (allProblems = true)}>Show all {report.unsupported.length}</button>
    {/if}
  {/if}

  <h3>Renamed <span class="quiet">{report.renamed.length}</span></h3>
  {#if report.anonymized}
    <p class="quiet none">Names were replaced by numbers. Built-in admin groups and built-in roles keep their names.</p>
  {:else if report.renamed.length === 0}
    <p class="quiet none">All names fit as they are.</p>
  {:else}
    <table>
      <tbody>
        {#each renamed as r, i (i)}
          <tr><td class="quiet">{r.kind}</td><td>{r.from}</td><td class="quiet">→</td><td>{r.to}</td></tr>
        {/each}
      </tbody>
    </table>
    {#if renamed.length < report.renamed.length}
      <button class="more" onclick={() => (allRenamed = true)}>Show all {report.renamed.length}</button>
    {/if}
  {/if}

  <h3>Good to know</h3>
  <ul>
    {#each report.notes as n, i (i)}
      <li>{n}</li>
    {/each}
  </ul>
</div>

<style>
  .report {
    font-size: var(--fs-13);
    line-height: 1.5;
  }
  h3 {
    margin: 14px 0 6px;
    font-size: var(--fs-14);
    font-weight: 600;
  }
  h3:first-child {
    margin-top: 0;
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
  }
  .count {
    border: 1px solid var(--line);
    border-radius: 9px;
    padding: 2px 9px;
  }
  .none {
    margin: 0;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 4px 0 4px 10px;
    border-left: 3px solid var(--line);
    margin-bottom: 4px;
    overflow-wrap: anywhere;
  }
  li.warn {
    border-left-color: var(--medium);
  }
  table {
    border-collapse: collapse;
  }
  td {
    padding: 2px 10px 2px 0;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .more {
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    border-radius: var(--radius);
    padding: 3px 10px;
    margin-top: 6px;
    font-size: var(--fs-13);
  }
  .more:hover {
    background: var(--panel-2);
  }
</style>
