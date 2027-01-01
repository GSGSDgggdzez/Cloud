<script lang="ts">
  import { untrack } from 'svelte';
  import { app } from '../state/app.svelte';
  import {
    layout,
    boxFinder,
    edgesTouching,
    pathsThrough,
    reachSummary,
    FOLD_ICON,
    FRAME_HEADER,
    SMALL_GROUP,
    type LayoutNode
  } from '../layout/layout';
  import { VIEWS, type View } from '../layout/view';
  import { boxLines, edgeAt, edgeLines, followLines } from '../layout/lines';
  import type { ColorKey } from '../lang/rights';
  import { renderImage, renderModel, EDGE_LEGEND, legendColor, type FindingMark } from '../layout/svg';
  import { SEVERITY_ORDER } from '../checks/types';
  import { appendLine, connectOptions } from '../lang/edits';
  import { saveImage } from '../image/image';
  import DetailsPanel from './DetailsPanel.svelte';

  // On-map editing: drag one box onto another to grant a right.
  let dragGuide = $state<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  let connectMenu = $state<{ fromName: string; toLabel: string; x: number; y: number; options: string[] } | null>(
    null
  );
  function addRight(line: string) {
    app.setText(appendLine(app.text, line));
    connectMenu = null;
  }

  let host: HTMLDivElement;
  let canvas: HTMLDivElement;

  // Show the last error-free diagram while the text has errors.
  let lastValid = $state.raw(app.design);
  let lastValidText = $state.raw(app.text);
  $effect(() => {
    if (app.hasErrors) return;
    lastValid = app.design;
    lastValidText = app.text;
  });
  const drawn = $derived(app.hasErrors ? lastValid : app.design);
  const model = $derived(
    layout(drawn, {
      hidePeople: app.people !== 'all',
      smallGroup: app.people === 'small' ? SMALL_GROUP : 0,
      openGroup: app.openGroup,
      view: app.view,
      hidden: app.hidden,
      folded: app.folded,
      focus: app.focus
    })
  );
  // The view really drawn: "Paths to critical" shows everything when there are no paths.
  const shownView = $derived(model.view);
  const legend = $derived(
    EDGE_LEGEND.map((item) => ({
      ...item,
      on: !app.hidden[shownView].includes(item.key),
      usable: model.available.includes(item.key) // its toggle would change something
    }))
  );
  /** In the paths view a box lights its whole path, so the chain can be followed to its end. */
  const trace = (id: string) => (model.view === 'paths' ? pathsThrough(model, id) : edgesTouching(model, id));
  const summary = $derived(app.selectedPerson ? reachSummary(app.design, app.selectedPerson) : '');

  // Live hover highlight: the branch under the cursor, drawn as a flowing path.
  let hovered = $state<string | null>(null);
  let hoveredEdge = $state<string | null>(null);
  let overFold = $state<string | null>(null); // the unit whose fold arrow is under the cursor
  const hover = $derived.by(() => {
    const e = hoveredEdge ? model.edges.find((e) => e.id === hoveredEdge) : null;
    if (e) return { nodes: new Set([e.from, e.to]), edges: new Set([e.id]) };
    if (!hovered || !model.nodes.some((n) => n.id === hovered)) return null;
    return trace(hovered);
  });

  // Most-severe finding per diagram box, for the dots and tags on the canvas.
  const findingMarks = $derived.by(() => {
    const m = new Map<string, FindingMark>();
    const boxesOf = boxFinder(drawn, model);
    for (const f of app.findings) {
      if (!f.nodeId) continue;
      // A hidden person's finding shows on their groups, with their name.
      for (const box of boxesOf(f.nodeId)) {
        const cur = m.get(box);
        if (cur && SEVERITY_ORDER[f.severity] >= SEVERITY_ORDER[cur.severity]) continue;
        const label = f.shortLabel ?? f.id;
        m.set(box, { severity: f.severity, label: box === f.nodeId ? label : `${f.nodeId.slice(2)}: ${label}` });
      }
    }
    return m;
  });

  // The pinned box (also shown in the details panel) and its connections.
  const focusIdOf = (n: LayoutNode) => n.graphId ?? `box:${n.id}`;
  const focusNode = $derived(app.focus ? (model.nodes.find((n) => focusIdOf(n) === app.focus) ?? null) : null);
  const focusHL = $derived(focusNode ? trace(focusNode.id) : null);

  // Colour the lines of text behind what is under the mouse, or else behind the pinned box.
  const marks = $derived.by(() => {
    const e = hoveredEdge ? model.edges.find((e) => e.id === hoveredEdge) : null;
    const box = hovered ?? (overFold ? `u:${overFold.toLowerCase()}` : focusNode?.id);
    const found = e ? edgeLines(e) : box ? boxLines(drawn, box) : [];
    return app.hasErrors ? followLines(found, lastValidText, app.text) : found;
  });
  $effect(() => {
    app.mapMarks = marks;
    app.pointed = hoveredEdge ?? hovered ?? overFold;
  });

  // A pinned box stays pinned: hovering traces other boxes only when nothing is.
  const active = $derived(focusHL ?? hover);
  const svgHtml = $derived(
    renderModel(model, {
      theme: app.theme,
      ...(active ? { highlightNodes: active.nodes, highlightEdges: active.edges } : {}),
      ...(hover && !focusHL ? { animateEdges: hover.edges } : {}),
      pinned: focusHL !== null,
      peek: hovered ?? hoveredEdge,
      labels: 'active',
      selected: focusNode?.id ?? null,
      findingMarks
    })
  );

  /** Save the whole map, also the parts outside the window, or only what a pinned box is connected to. */
  let saving = $state(false);
  let imageNote = $state<string | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  async function downloadImage() {
    if (saving) return;
    saving = true;
    clearTimeout(noteTimer);
    imageNote = null;
    try {
      const { FONT_CSS } = await import('../image/fonts');
      const left = model.leftOut ? ` · ${model.leftOut} ${model.leftOut === 1 ? 'box' : 'boxes'} left out` : '';
      const shows = focusNode ? `What ${focusNode.label} is connected to` : shownView === 'paths' ? `Paths to critical${left}` : 'Everything';
      const { svg, width, height } = renderImage(model, {
        theme: app.theme,
        css: FONT_CSS,
        findingMarks,
        title: drawn.domain ?? 'Access map',
        subtitle: `${drawn.target === 'azure' ? 'Azure and Entra ID' : 'On-premises Active Directory'} · ${shows}`,
        ...(focusHL ? { keep: focusHL, selected: focusNode?.id ?? null } : {})
      });
      if ((await saveImage(svg, width, height, app.title)) === 'svg') {
        imageNote = 'Saved as SVG: this map is too big for a PNG.';
      }
    } catch {
      imageNote = 'Your browser could not make the image.';
    } finally {
      saving = false;
      if (imageNote) noteTimer = setTimeout(() => (imageNote = null), 6000);
    }
  }

  // viewBox (world coords). Aspect is kept equal to the container so hit-testing is linear.
  let vb = $state({ x: 0, y: 0, w: 1000, h: 700 });
  let fitW = 1000;
  let fitted = $state(false);
  let fittedView: typeof vb | null = null; // vb itself while nobody has moved or zoomed it since fit()
  let size = { w: 0, h: 0 }; // the canvas, when vb was last matched to it
  /** The view from before a box was pinned, put back when it is unpinned. */
  let savedView: typeof vb | null = null;

  function rect() {
    return canvas.getBoundingClientRect();
  }

  function fit() {
    const r = rect();
    if (r.width === 0 || r.height === 0) return;
    const pad = 0.94;
    // Fit between the view switch and the legend, so neither covers a box. A
    // handful of boxes is not blown up to fill the canvas.
    const freeH = Math.max(80, r.height - COVERED.top - COVERED.bottom);
    const scale = Math.min(MAX_FIT_SCALE, (r.width / model.width) * pad, (freeH / model.height) * pad);
    const w = r.width / scale;
    const h = r.height / scale;
    vb = { x: (model.width - w) / 2, y: (model.height - freeH / scale) / 2 - COVERED.top / scale, w, h };
    fitW = w;
    fittedView = vb;
    size = { w: r.width, h: r.height };
  }

  // Fit once the canvas truly has a size. A ResizeObserver covers the common
  // case where the canvas still measures 0 on mount (so a single try would miss).
  $effect(() => {
    if (!canvas) return;
    // Untracked: this must follow the canvas size only, not every diagram change.
    const tryFit = () => untrack(() => {
      const r = canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || model.width < 2) return;
      if (fitted) {
        // Resized (a side panel opened or closed). An untouched view is fitted again; otherwise
        // the zoom and the centre stay. The shape must equal the canvas, or clicks land off target.
        if (vb === fittedView) fit();
        else {
          const w = (vb.w * r.width) / size.w;
          const h = (w * r.height) / r.width;
          vb = { x: vb.x + (vb.w - w) / 2, y: vb.y + (vb.h - h) / 2, w, h };
          fitW *= r.width / size.w;
          size = { w: r.width, h: r.height };
        }
        savedView = null;
        return;
      }
      fit();
      fitted = true;
    });
    tryFit();
    const ro = new ResizeObserver(tryFit);
    ro.observe(canvas);
    return () => ro.disconnect();
  });

  // Refit on structural changes (example load, target switch) — never while typing.
  $effect(() => {
    app.fitNonce;
    savedView = null;
    if (fitted) untrack(() => fit());
  });

  // Opening a group re-lays the diagram out. Shift the view with the box that was
  // clicked so it stays under the cursor instead of jumping away.
  function pinInPlace(n: LayoutNode) {
    if (!app.focus) savedView = vb;
    if (focusNode?.id === n.id) app.clearFocus();
    else app.focusOn(focusIdOf(n));
    const after = model.nodes.find((m) => m.id === n.id);
    if (after) vb = { ...vb, x: vb.x + after.x - n.x, y: vb.y + after.y - n.y };
  }

  // Space on the canvas covered by other things, in pixels: the view switch (and
  // the summary bar below it) on top, the details panel on the right, the legend and buttons at the bottom.
  const COVERED = { top: 60, left: 24, right: 24, bottom: 84, panel: 370, summary: 112 };
  const MAX_FIT_SCALE = 1.4;

  /** Move the view as little as possible so the pinned box and its connections all show. */
  function revealPinned() {
    if (!focusHL) return;
    const lit = model.nodes.filter((n) => focusHL.nodes.has(n.id));
    const r = rect();
    if (!lit.length || r.width === 0) return;
    const left = COVERED.left;
    const top = app.selectedPerson ? COVERED.summary : COVERED.top;
    const hasPanel = !app.focus?.startsWith('box:') && r.width > 2 * COVERED.panel;
    const freeW = r.width - left - (hasPanel ? COVERED.panel : COVERED.right);
    const freeH = Math.max(80, r.height - top - COVERED.bottom);
    const x0 = Math.min(...lit.map((n) => n.x));
    const y0 = Math.min(...lit.map((n) => n.y)) - 12; // the MFA badge sits above the box
    const x1 = Math.max(...lit.map((n) => n.x + n.w));
    const y1 = Math.max(...lit.map((n) => n.y + n.h)) + 16; // the finding tag sits below it
    // World units per pixel: zoom out only when it does not fit as it is.
    const per = Math.max(vb.w / r.width, (x1 - x0) / freeW, (y1 - y0) / freeH);
    // Keep the centre where it was when zooming, then clamp the lit area into the free space.
    const w = r.width * per;
    const h = r.height * per;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const x = clamp(vb.x + (vb.w - w) / 2, x1 - (left + freeW) * per, x0 - left * per);
    const y = clamp(vb.y + (vb.h - h) / 2, y1 - (top + freeH) * per, y0 - top * per);
    vb = { x, y, w, h };
  }
  // Runs for clicks on the map and for names picked in the details panel alike.
  $effect(() => {
    if (app.focus) {
      if (fitted) untrack(revealPinned);
    } else if (savedView) {
      vb = savedView;
      savedView = null;
    }
  });

  /** After a change to what is drawn: show it all again, or keep the pinned box in view. */
  function settle() {
    savedView = null; // it belonged to the other layout
    if (!fitted) return;
    if (focusHL) revealPinned();
    else fit();
  }
  /** Settle only when the boxes really moved, so hiding a colour keeps your zoom. */
  function change(apply: () => void) {
    const { width, height } = model;
    apply();
    if (model.width !== width || model.height !== height) settle();
  }
  $effect(() => {
    shownView;
    untrack(settle);
  });

  function setView(v: View) {
    change(() => (app.view = v));
  }
  function toggleColor(key: ColorKey) {
    change(() => app.toggleColor(shownView, key));
  }

  /** The OU whose fold arrow is at a point: an open frame's title bar, or a folded box's right end. */
  function foldAt(wx: number, wy: number): { ou: string; x: number; y: number } | null {
    const n = nodeAt(wx, wy);
    if (n) return n.folded && wx >= n.x + n.w - FOLD_ICON - 6 ? { ou: n.folded, x: n.x, y: n.y } : null;
    const f = model.frames.find((f) => wx >= f.x && wx <= f.x + f.w && wy >= f.y && wy <= f.y + FRAME_HEADER + 2);
    return f ? { ou: f.id, x: f.x, y: f.y } : null;
  }
  function toggleFold(at: { ou: string; x: number; y: number }) {
    app.toggleFold(at.ou);
    savedView = null;
    // Keep what was clicked where it was on screen.
    const now = model.nodes.find((n) => n.folded === at.ou) ?? model.frames.find((f) => f.id === at.ou);
    if (now) vb = { ...vb, x: vb.x + now.x - at.x, y: vb.y + now.y - at.y };
  }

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

  let down:
    | { x: number; y: number; vbx: number; vby: number; moved: boolean; onNode: boolean; node: LayoutNode | null }
    | null = null;

  function worldToCanvas(wx: number, wy: number) {
    const r = rect();
    return { x: ((wx - vb.x) / vb.w) * r.width, y: ((wy - vb.y) / vb.h) * r.height };
  }

  function onPointerDown(e: PointerEvent) {
    if (connectMenu) connectMenu = null;
    canvas.setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    const sn = nodeAt(w.x, w.y);
    down = { x: e.clientX, y: e.clientY, vbx: vb.x, vby: vb.y, moved: false, onNode: !!sn, node: sn };
  }
  /** How close to a line the mouse must be to point at it, in pixels. */
  const EDGE_REACH = 7;
  function leave() {
    hovered = null;
    hoveredEdge = null;
    overFold = null;
  }
  function onPointerMove(e: PointerEvent) {
    if (!down) {
      // Not dragging: track which box is under the cursor for the hover branch.
      // Not under the details panel, the legend or the buttons, which lie on top of the map.
      const t = e.target as Element;
      if (t !== canvas && !t.closest('.svgwrap')) return leave();
      const w = toWorld(e.clientX, e.clientY);
      hovered = nodeAt(w.x, w.y)?.id ?? null;
      overFold = foldAt(w.x, w.y)?.ou ?? null;
      hoveredEdge = hovered || overFold ? null : (edgeAt(model, w.x, w.y, (EDGE_REACH * vb.w) / rect().width)?.id ?? null);
      return;
    }
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) down.moved = true;
    if (down.moved && !down.onNode) {
      leave();
      const r = rect();
      vb = { ...vb, x: down.vbx - (dx / r.width) * vb.w, y: down.vby - (dy / r.height) * vb.h };
    } else if (down.moved && down.node) {
      // Dragging from a box: draw a guide line to the cursor.
      const start = worldToCanvas(down.node.x + down.node.w / 2, down.node.y + down.node.h / 2);
      const r = rect();
      dragGuide = { x1: start.x, y1: start.y, x2: e.clientX - r.left, y2: e.clientY - r.top };
    }
  }
  function onPointerUp(e: PointerEvent) {
    if (!down) return;
    const wasDrag = down.moved;
    const startNode = down.node;
    canvas.releasePointerCapture?.(e.pointerId);
    down = null;
    dragGuide = null;
    if (wasDrag) {
      // A drag that started on a subject box and ended on another box → grant a right.
      const canSubject = startNode?.graphId?.startsWith('person:') || startNode?.graphId?.startsWith('group:');
      if (startNode && canSubject) {
        const w = toWorld(e.clientX, e.clientY);
        const target = nodeAt(w.x, w.y);
        if (target && target.id !== startNode.id && target.graphId) {
          const options = connectOptions(app.target, startNode.label, target.graphId, target.label);
          if (options.length) {
            const r = rect();
            connectMenu = {
              fromName: startNode.label,
              toLabel: target.label,
              x: Math.min(e.clientX - r.left, r.width - 260),
              y: e.clientY - r.top,
              options
            };
          }
        }
      }
      return;
    }
    const w = toWorld(e.clientX, e.clientY);
    const fold = foldAt(w.x, w.y);
    if (fold) {
      toggleFold(fold);
      return;
    }
    const n = nodeAt(w.x, w.y);
    if (!n) {
      app.clearFocus();
      return;
    }
    app.activeLine = n.line;
    pinInPlace(n);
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

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (connectMenu) {
        connectMenu = null;
        return;
      }
      app.clearFocus();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="pane" bind:this={host}>
  <div
    class={['canvas', (hovered || overFold) && 'on-node']}
    bind:this={canvas}
    role="application"
    aria-label="Access diagram"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointerleave={leave}
    onwheel={onWheel}
  >
    {#if app.hasErrors}
      <div class="banner">
        {app.errors.length} line{app.errors.length === 1 ? '' : 's'} have errors. This is the last diagram that
        worked.
      </div>
    {/if}

    {#if app.selectedPerson}
      <div class="summary" role="status" onpointerdown={(e) => e.stopPropagation()}>
        <span>{summary}</span>
        <button class="clear" onclick={() => app.clearFocus()}>Clear (Esc)</button>
      </div>
    {/if}

    <!-- eslint-disable-next-line svelte/no-at-html-tags : trusted, generated by our pure renderer -->
    <div class="svgwrap">{@html svgHtml}</div>

    <DetailsPanel />

    {#if dragGuide}
      <svg class="guide" aria-hidden="true">
        <line
          x1={dragGuide.x1}
          y1={dragGuide.y1}
          x2={dragGuide.x2}
          y2={dragGuide.y2}
          stroke="var(--group, #1f5fbf)"
          stroke-width="2"
          stroke-dasharray="6 5"
        />
      </svg>
    {/if}

    {#if connectMenu}
      <div
        class="connect"
        style="left:{connectMenu.x}px; top:{connectMenu.y}px"
        onpointerdown={(e) => e.stopPropagation()}
        role="menu"
        tabindex="-1"
      >
        <div class="chead">Grant a right</div>
        {#each connectMenu.options as opt (opt)}
          <button class="copt" onclick={() => addRight(opt)}>{opt}</button>
        {/each}
        <button class="ccancel" onclick={() => (connectMenu = null)}>Cancel</button>
      </div>
    {/if}

    <div class="views" role="toolbar" aria-label="What to show" tabindex="-1" onpointerdown={(e) => e.stopPropagation()}>
      <div class="seg">
        {#each VIEWS as v (v.id)}
          <button class={['seg-btn', { active: app.view === v.id }]} aria-pressed={app.view === v.id} onclick={() => setView(v.id)}
            >{v.label}</button
          >
        {/each}
      </div>
      <span class="count">
        {#if app.view !== shownView}
          No paths to critical targets, so everything is shown.
        {:else if model.leftOut > 0}
          {model.leftOut} {model.leftOut === 1 ? 'box' : 'boxes'} left out
        {/if}
      </span>
    </div>

    <div class="legend" role="toolbar" aria-label="Lines to show" tabindex="-1" onpointerdown={(e) => e.stopPropagation()}>
      {#each legend as { on, usable, ...item } (item.key)}
        <button
          class={['lg', { off: !on }]}
          aria-pressed={on}
          disabled={!usable}
          title={usable ? `${on ? 'Hide' : 'Show'} these lines` : 'No such lines to show or hide in this view'}
          onclick={() => toggleColor(item.key)}><i style="background:{legendColor(item.key, app.theme)}"></i>{item.label}</button
        >
      {/each}
      <span class="hint">Hover a box or a line to trace it and see its text · click to pin it · drag one box onto another to grant a right</span>
    </div>

    <div class="controls" role="toolbar" aria-label="Diagram view" tabindex="-1" onpointerdown={(e) => e.stopPropagation()}>
      <div class="zoom">
        <button onclick={() => zoomBy(1 / 1.2)} aria-label="Zoom out">−</button>
        <span>{zoomPct}%</span>
        <button onclick={() => zoomBy(1.2)} aria-label="Zoom in">+</button>
      </div>
      <button class="btn" onclick={fit}>Fit</button>
      <button class="btn" onclick={() => change(() => app.togglePeople())}>
        {app.peopleHidden ? 'Show people' : 'Hide people'}
      </button>
      <button class="btn" disabled={saving || !model.nodes.length} title="Download the map as an image" onclick={downloadImage}>Save image</button>
      {#if imageNote}<span class="imgnote" role="status">{imageNote}</span>{/if}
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
  .canvas {
    position: relative;
    container-type: inline-size;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    user-select: none;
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
  .guide {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 4;
  }
  .connect {
    position: absolute;
    z-index: 6;
    width: 250px;
    max-height: 280px;
    overflow-y: auto;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.16);
    padding: 6px;
  }
  .chead {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--quiet);
    padding: 4px 6px 6px;
  }
  .copt {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    border-radius: 5px;
    padding: 6px 8px;
    cursor: pointer;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 12px;
    color: var(--text);
    line-height: 1.3;
  }
  .copt:hover {
    background: var(--bg);
  }
  .ccancel {
    display: block;
    width: 100%;
    text-align: center;
    margin-top: 4px;
    border: none;
    border-top: 1px solid var(--line);
    background: none;
    padding: 6px;
    cursor: pointer;
    font-size: 12px;
    color: var(--quiet);
  }
  .legend {
    position: absolute;
    left: 16px;
    bottom: 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    max-width: calc(100% - 430px); /* leaves room for .controls */
    padding: 8px 12px;
    background: color-mix(in srgb, var(--panel) 88%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    font-size: 11.5px;
    color: var(--quiet);
    z-index: 4;
    cursor: default;
  }
  .legend .lg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: var(--panel);
    padding: 3px 10px;
    font-size: 11.5px;
    line-height: 1.3;
  }
  .legend .lg:hover:not([disabled]) {
    background: var(--panel-2);
  }
  .legend .lg.off {
    color: var(--quiet);
    border-style: dashed;
    background: transparent;
    text-decoration: line-through;
  }
  .legend .lg.off i {
    opacity: 0.35;
  }
  .legend .lg[disabled] {
    opacity: 0.45;
    cursor: default;
  }
  .views {
    position: absolute;
    top: 14px;
    left: 16px;
    display: flex;
    align-items: center;
    gap: 10px;
    z-index: 5;
    cursor: default;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .seg-btn {
    border: none;
    background: var(--panel);
    color: var(--quiet);
    padding: 5px 10px;
    white-space: nowrap;
  }
  .seg-btn.active {
    background: var(--panel-2);
    color: var(--text);
    font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .count {
    font-size: 12px;
    color: var(--quiet);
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
  /* No room next to the buttons: go above them. */
  @container (max-width: 760px) {
    .legend {
      bottom: 56px;
      max-width: calc(100% - 32px);
    }
    .legend .hint {
      display: none;
    }
  }
  .svgwrap :global(svg) {
    display: block;
  }
  .banner {
    position: absolute;
    top: 58px;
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
    top: 58px;
    left: 24px;
    right: min(368px, 45%); /* clear of the details panel */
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
    right: 16px;
    bottom: 14px;
    z-index: 5;
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .imgnote {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    white-space: nowrap;
    padding: 6px 10px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    font-size: var(--fs-13);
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
</style>
