<script lang="ts">
  import { app, type Health } from '../state/app.svelte';

  const review = $derived(app.review);
  const v = $derived(app.review?.version);
  const NAMES: [keyof Health, string][] = [
    ['errors', 'Errors'],
    ['high', 'High'],
    ['medium', 'Medium'],
    ['low', 'Low']
  ];
  /** The numbers that moved. With errors on one side there are no findings to compare. */
  const moved = $derived.by(() => {
    if (!review) return [];
    const { before, after } = review;
    const names = before.errors || after.errors ? NAMES.slice(0, 1) : NAMES;
    return names.filter(([k]) => before[k] !== after[k]).map(([k, name]) => ({ name, from: before[k], to: after[k] }));
  });
</script>

{#if review && v}
  <div class="review" role="status">
    <div class="line">
      <strong>{v.by === 'ai' ? 'AI changed' : 'You changed'}</strong>
      {#if v.added}<span class="plus">+{v.added}</span>{/if}
      {#if v.removed}<span class="minus">−{v.removed}</span>{/if}
      {#each moved as m (m.name)}
        <span class={['moved', m.to > m.from ? 'minus' : 'plus']}>{m.name} {m.from} → {m.to}</span>
      {/each}
      <span class="spacer"></span>
      {#if review.hunks.length > 1}
        <button class="link" onclick={() => (app.nextChange = {})}>Next change</button>
      {/if}
      <button class="btn small" title="Take back every coloured change. What you typed yourself stays" onclick={() => (app.undoReview = {})}>Undo all</button>
      <button class="btn btn-filled small" title="Keep these changes and remove the colours" onclick={() => (app.review = null)}>Keep</button>
    </div>
    {#if v.said}<p>{v.said}</p>{/if}
    {#if review.risks.length}
      <p class="minus">New high risk: {review.risks.slice(0, 3).join('; ')}{review.risks.length > 3 ? `; and ${review.risks.length - 3} more` : ''}.</p>
    {/if}
  </div>
{/if}

<style>
  .review {
    padding: 8px 12px;
    border-bottom: 1px solid var(--line);
    background: var(--panel-2);
    font-size: var(--fs-13);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .spacer {
    flex: 1;
  }
  .plus {
    color: var(--resource);
  }
  .minus {
    color: var(--high);
  }
  .moved {
    white-space: nowrap;
  }
  p {
    margin: 6px 0 0;
    max-height: 6em;
    overflow: auto;
    overflow-wrap: anywhere;
  }
  .small {
    padding: 4px 10px;
  }
  .link {
    border: none;
    background: none;
    color: var(--group);
    padding: 4px 0;
  }
</style>
