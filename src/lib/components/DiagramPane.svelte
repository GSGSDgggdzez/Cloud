<script lang="ts">
  import { untrack } from 'svelte';
  import { app } from '../state/app.svelte';
  import { layout, reachFrom, edgesTouching, reachSummary, type LayoutModel } from '../layout/layout';
  import { renderModel, renderSvg, EDGE_LEGEND, legendColor, type FindingMark } from '../layout/svg';
  import { SEVERITY_ORDER } from '../checks/types';

  let host: HTMLDivElement;
  let canvas: HTMLDivElement;

  // Show the last error-free diagram while the text has errors.
  let lastValid = $state<LayoutModel>(layout(app.design));
  $effect(() => {
    if (!app.hasErrors) lastValid = layout(app.design);
  });
  const model = $derived(app.hasErrors ? lastValid : layout(app.design));

  // Reachability highlight for the selected person.
  const selectedId = $derived(app.selectedPerson ? `p:${app.selectedPerson.toLowerCase()}` : null);
  const highlight = $derived.by(() => {
    if (!selectedId) return null;
    if (!model.nodes.some((n) => n.id === selectedId)) return null;
    return reachFrom(model, selectedId);
  });
  const summary = $derived(app.selectedPerson ? reachSummary(app.design, app.selectedPerson) : '');

  // Live hover highlight: the branch under the cursor, drawn as a flowing path.
  let hovered = $state<string | null>(null);
  const hover = $derived.by(() => {
    if (!hovered || !model.nodes.some((n) => n.id === hovered)) return null;
    return edgesTouching(model, hovered);
  });

  const checksLabel = $derived.by(() => {
    const c = app.findingCounts;
    return [c.high && `${c.high} high`, c.medium && `${c.medium} medium`, c.low && `${c.low} low`]
      .filter(Boolean)
      .join(', ');
  });

  // Most-severe finding per diagram box, for the dots and tags on the canvas.
  const findingMarks = $derived.by(() => {
    const m = new Map<string, FindingMark>();
    for (const f of app.findings) {
      if (!f.nodeId) continue;
      const cur = m.get(f.nodeId);
      if (!cur || SEVERITY_ORDER[f.severity] < SEVERITY_ORDER[cur.severity]) {
        m.set(f.nodeId, { severity: f.severity, label: f.shortLabel ?? f.id });
      }
    }
    return m;
  });

  // Hover (while just pointing) wins over the click selection for what lights up.
  const active = $derived(hover ?? highlight);
  const svgHtml = $derived(
    renderModel(model, {
      theme: app.theme,
      ...(active ? { highlightNodes: active.nodes, highlightEdges: active.edges } : {}),
      ...(hover ? { animateEdges: hover.edges } : {}),
      selected: selectedId,
      findingMarks
    })
  );

  // viewBox (world coords). Aspect is kept equal to the container so hit-testing is linear.
  let vb = $state({ x: 0, y: 0, w: 1000, h: 700 });
  let fitW = 1000;
  let fitted = $state(false);

  function rect() {
    return canvas.getBoundingClientRect();
  }

  function fit() {
    const r = rect();
    if (r.width === 0 || r.height === 0) return;
    const pad = 0.94;
    const scale = Math.min(r.width / model.width, r.height / model.height) * pad;
    const w = r.width / scale;
    const h = r.height / scale;
    vb = { x: (model.width - w) / 2, y: (model.height - h) / 2, w, h };
    fitW = w;
  }

  // Fit once the canvas truly has a size. A ResizeObserver covers the common
  // case where the canvas still measures 0 on mount (so a single try would miss).
  $effect(() => {
    if (!canvas) return;
    const tryFit = () => {
      if (fitted) return;
      const r = canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || untrack(() => model.width) < 2) return;
      fit();
      fitted = true;
    };
    tryFit();
    const ro = new ResizeObserver(tryFit);
    ro.observe(canvas);
    return () => ro.disconnect();
  });

  // Refit on structural changes (example load, target switch) — never while typing.
  $effect(() => {
    app.fitNonce;
    if (fitted) untrack(() => fit());
  });

  // Push viewBox to the live <svg> without re-stringifying on pan/zoom.
  $effect(() => {
    void svgHtml; // re-grab the element after re-render
    const el = canvas?.querySelector('svg');
    if (el) {
      el.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
      el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      el.setAttribute('width', '100%');
      el.setAttribute('height', '100%');
    }
  });

  const zoomPct = $derived(Math.round((fitW / vb.w) * 100));

  function toWorld(clientX: number, clientY: number) {
    const r = rect();
    return {
      x: vb.x + ((clientX - r.left) / r.width) * vb.w,
      y: vb.y + ((clientY - r.top) / r.height) * vb.h
    };
  }

  function nodeAt(wx: number, wy: number) {
    // topmost last-drawn first
    for (let i = model.nodes.length - 1; i >= 0; i--) {
      const n = model.nodes[i]!;
      if (wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + n.h) return n;
    }
    return null;
  }

  let down: { x: number; y: number; vbx: number; vby: number; moved: boolean; onNode: boolean } | null = null;

  function onPointerDown(e: PointerEvent) {
    canvas.setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    down = { x: e.clientX, y: e.clientY, vbx: vb.x, vby: vb.y, moved: false, onNode: !!nodeAt(w.x, w.y) };
  }
  function onPointerMove(e: PointerEvent) {
    if (!down) {
      // Not dragging: track which box is under the cursor for the hover branch.
      const w = toWorld(e.clientX, e.clientY);
      const n = nodeAt(w.x, w.y);
      const id = n ? n.id : null;
      if (id !== hovered) hovered = id;
      return;
    }
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) down.moved = true;
    if (down.moved && !down.onNode) {
      if (hovered) hovered = null;
      const r = rect();
      vb = { ...vb, x: down.vbx - (dx / r.width) * vb.w, y: down.vby - (dy / r.height) * vb.h };
    }
  }
  function onPointerUp(e: PointerEvent) {
    if (!down) return;
    const wasDrag = down.moved;
    const onNode = down.onNode;
    canvas.releasePointerCapture?.(e.pointerId);
    down = null;
    if (wasDrag) return;
    const w = toWorld(e.clientX, e.clientY);
    const n = nodeAt(w.x, w.y);
    if (!n) {
      app.selectedPerson = null;
      return;
    }
    app.activeLine = n.line;
    if (n.kind === 'person' && n.person) {
      app.selectedPerson = app.selectedPerson === n.person ? null : n.person;
    }
    void onNode;
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const r = rect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    const wx = vb.x + fx * vb.w;
    const wy = vb.y + fy * vb.h;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nw = Math.min(model.width * 3, Math.max(120, vb.w / factor));
    const nh = nw * (vb.h / vb.w);
    vb = { x: wx - fx * nw, y: wy - fy * nh, w: nw, h: nh };
  }
  function zoomBy(factor: number) {
    const nw = Math.min(model.width * 3, Math.max(120, vb.w / factor));
    const nh = nw * (vb.h / vb.w);
    vb = { x: vb.x + (vb.w - nw) / 2, y: vb.y + (vb.h - nh) / 2, w: nw, h: nh };
  }

  function exportSvg() {
    const svg = renderSvg(app.design, { theme: app.theme, background: true, findingMarks });
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${app.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'diagram'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') app.selectedPerson = null;
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="pane" bind:this={host}>
  <div class="colheads">
    <span>People</span><span>Groups</span><span>What they can reach</span>
  </div>

  <div
    class={['canvas', hovered && 'on-node']}
    bind:this={canvas}
    role="application"
    aria-label="Access diagram"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointerleave={() => (hovered = null)}
    onwheel={onWheel}
  >
    {#if app.hasErrors}
      <div class="banner">
        {app.errors.length} line{app.errors.length === 1 ? '' : 's'} have errors. This is the last diagram that
        worked.
      </div>
    {/if}

    {#if app.selectedPerson}
      <div class="summary">
        <span>{summary}</span>
        <button class="clear" onclick={() => (app.selectedPerson = null)}>Clear (Esc)</button>
      </div>
    {/if}

    <!-- eslint-disable-next-line svelte/no-at-html-tags : trusted, generated by our pure renderer -->
    <div class="svgwrap">{@html svgHtml}</div>

    <div class="legend">
      {#each EDGE_LEGEND as item (item.key)}
        <span class="lg"><i style="background:{legendColor(item.key, app.theme)}"></i>{item.label}</span>
      {/each}
      <span class="hint">Hover a box to trace its access</span>
    </div>

    <div class="controls">
      <div class="zoom">
        <button onclick={() => zoomBy(1 / 1.2)} aria-label="Zoom out">−</button>
        <span>{zoomPct}%</span>
        <button onclick={() => zoomBy(1.2)} aria-label="Zoom in">+</button>
      </div>
      <button class="btn" onclick={fit}>Fit</button>
      <button class="btn" onclick={exportSvg}>Export SVG</button>
    </div>

    <div class="status">
      <div class="card"><div class="k quiet">Domain</div><div class="v">{app.design.domain ?? '—'}</div></div>
      <div class="card">
        <div class="k quiet">Drawn</div>
        <div class="v">{app.design.people.length} people, {app.design.groups.length} groups</div>
      </div>
      <div class="card">
        <div class="k quiet">Checks</div>
        <div class="v">
          {#if app.hasErrors}
            Paused, {app.errors.length} errors
          {:else if app.findings.length}
            {checksLabel}
          {:else}
            No problems
          {/if}
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    background: var(--bg);
  }
  .colheads {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    padding: 10px 24px;
    color: var(--quiet);
    font-size: var(--fs-13);
    border-bottom: 1px solid var(--line);
  }
  .canvas {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background-image: radial-gradient(var(--line) 1px, transparent 1px);
    background-size: 18px 18px;
    cursor: grab;
    touch-action: none;
  }
  .canvas:active {
    cursor: grabbing;
  }
  .canvas.on-node {
    cursor: pointer;
  }
  .svgwrap {
    position: absolute;
    inset: 0;
  }
  .legend {
    position: absolute;
    left: 16px;
    bottom: 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    max-width: 60%;
    padding: 8px 12px;
    background: color-mix(in srgb, var(--panel) 88%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    font-size: 11.5px;
    color: var(--quiet);
    z-index: 4;
    pointer-events: none;
  }
  .legend .lg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
  }
  .legend .lg i {
    width: 14px;
    height: 3px;
    border-radius: 2px;
    display: inline-block;
  }
  .legend .hint {
    font-style: italic;
  }
  .svgwrap :global(svg) {
    display: block;
  }
  .banner {
    position: absolute;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--panel);
    border: 1px solid var(--high);
    color: var(--text);
    border-radius: var(--radius);
    padding: 10px 16px;
    z-index: 5;
  }
  .summary {
    position: absolute;
    top: 16px;
    left: 24px;
    right: 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--btn-bg);
    color: var(--btn-fg);
    border-radius: var(--radius);
    padding: 10px 14px;
    z-index: 6;
  }
  .clear {
    border: 1px solid color-mix(in srgb, var(--btn-fg) 40%, transparent);
    background: transparent;
    color: var(--btn-fg);
    border-radius: var(--radius);
    padding: 4px 10px;
    white-space: nowrap;
  }
  .controls {
    position: absolute;
    left: 16px;
    bottom: 16px;
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .zoom {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    padding: 2px 8px;
    background: var(--panel);
  }
  .zoom button {
    border: none;
    background: none;
    color: var(--text);
    font-size: 16px;
    line-height: 1;
  }
  .zoom span {
    font-size: var(--fs-13);
    min-width: 38px;
    text-align: center;
  }
  .status {
    position: absolute;
    right: 16px;
    bottom: 16px;
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    background: var(--panel);
  }
  .card {
    padding: 8px 14px;
    border-right: 1px solid var(--line);
  }
  .card:last-child {
    border-right: none;
  }
  .k {
    font-size: var(--fs-13);
  }
  .v {
    font-size: var(--fs-13);
    font-weight: 500;
  }
</style>
