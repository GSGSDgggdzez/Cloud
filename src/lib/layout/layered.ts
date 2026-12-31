/**
 * A fast left-to-right layered layout for designs too big for dagre, which slows
 * to minutes on a few hundred boxes and can throw ("Not possible to find
 * intersection inside of the rectangle"). Same idea as dagre's result: whoever
 * controls something sits to the left of it. Each cluster (an OU) gets its own
 * horizontal band, so OU frames can never overlap.
 *
 * Close to linear in boxes + lines, no recursion, never throws on loops.
 */

export interface Box {
  id: string;
  w: number;
  h: number;
  cluster?: string | undefined;
}
export interface Link {
  from: string;
  to: string;
}

const GAP_Y = 30;
const RANK_GAP = 104;
const COLUMN_GAP = 36; // between the sub-columns of one crowded rank
const BAND_GAP = 84; // room for a frame's title and padding on both sides

/** Column number per box: longest chain of lines leading to it, with loops cut. */
function ranksOf(ids: string[], out: Map<string, string[]>): Map<string, number> {
  // Depth-first, own stack: finish order gives a topological order once back lines are ignored.
  const state = new Map<string, 1 | 2>(); // 1 = on the stack, 2 = finished
  const order: string[] = [];
  const forward = new Map<string, string[]>();
  for (const root of ids) {
    if (state.has(root)) continue;
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const to = out.get(top.id)![top.next++];
      if (to === undefined) {
        state.set(top.id, 2);
        order.push(top.id);
        stack.pop();
        continue;
      }
      const s = state.get(to);
      if (s === 1) continue; // closes a loop: drawn, but not used for placing
      const kept = forward.get(top.id);
      if (kept) kept.push(to);
      else forward.set(top.id, [to]);
      if (s === undefined) {
        state.set(to, 1);
        stack.push({ id: to, next: 0 });
      }
    }
  }
  const rank = new Map<string, number>(ids.map((id) => [id, 0]));
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    for (const to of forward.get(id) ?? []) rank.set(to, Math.max(rank.get(to)!, rank.get(id)! + 1));
  }
  // Pull starting boxes next to what they lead to, instead of leaving them all in column one.
  for (const id of order) {
    const next = forward.get(id);
    if (!next) continue;
    let nearest = Infinity;
    for (const to of next) nearest = Math.min(nearest, rank.get(to)!);
    rank.set(id, Math.max(rank.get(id)!, nearest - 1));
  }
  return rank;
}

/** Box id -> centre point. Boxes never overlap, nor do the clusters around them. */
export function layered(boxes: Box[], links: Link[]): Map<string, { x: number; y: number }> {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const ids = [...byId.keys()];
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  const near = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const l of links) {
    if (l.from === l.to || !byId.has(l.from) || !byId.has(l.to)) continue;
    out.get(l.from)!.push(l.to);
    near.get(l.from)!.push(l.to);
    near.get(l.to)!.push(l.from);
  }
  const rank = ranksOf(ids, out);

  // Bands: one per cluster, and one per column's worth of loose boxes together.
  const bands = new Map<string, string[]>();
  for (const b of boxes) {
    const key = b.cluster ?? '';
    const list = bands.get(key);
    if (list) list.push(b.id);
    else bands.set(key, [b.id]);
  }

  // A crowded rank wraps into sub-columns, so the picture stays roughly screen shaped.
  const maxRows = Math.max(8, Math.ceil(Math.sqrt(boxes.length) * 0.8));
  const cells = new Map<string, Map<number, string[]>>();
  for (const [key, members] of bands) {
    const cols = new Map<number, string[]>();
    for (const id of members) {
      const r = rank.get(id)!;
      const list = cols.get(r);
      if (list) list.push(id);
      else cols.set(r, [id]);
    }
    cells.set(key, cols);
  }

  // Order: move every band, and every box in its cell, towards the average height
  // of what it is connected to. A few rounds are enough.
  const y = new Map<string, number>();
  let order = [...bands.keys()];
  const place = () => {
    let top = 0;
    for (const key of order) {
      let height = 0;
      for (const list of cells.get(key)!.values()) {
        const rows = Math.min(maxRows, list.length);
        list.forEach((id, i) => y.set(id, top + (i % rows)));
        height = Math.max(height, rows);
      }
      top += height + 1;
    }
  };
  place();
  for (let round = 0; round < 4; round++) {
    const pull = new Map<string, number>();
    for (const id of ids) {
      const around = near.get(id)!;
      let sum = 0;
      for (const n of around) sum += y.get(n)!;
      pull.set(id, around.length ? sum / around.length : y.get(id)!);
    }
    const bandPull = new Map<string, number>();
    for (const [key, members] of bands) {
      let sum = 0;
      for (const id of members) sum += pull.get(id)!;
      bandPull.set(key, sum / members.length);
    }
    order = [...order].sort((a, b) => bandPull.get(a)! - bandPull.get(b)!);
    for (const cols of cells.values()) for (const list of cols.values()) list.sort((a, b) => pull.get(a)! - pull.get(b)!);
    place();
  }

  // Real sizes. Every rank is as wide as its widest cell in any band, so columns line up.
  const chunk = (list: string[]) => {
    const parts: string[][] = [];
    for (let i = 0; i < list.length; i += maxRows) parts.push(list.slice(i, i + maxRows));
    return parts;
  };
  const widthOf = (list: string[]) => list.reduce((w, id) => Math.max(w, byId.get(id)!.w), 0);
  const rankWidth = new Map<number, number>();
  for (const cols of cells.values()) {
    for (const [r, list] of cols) {
      const parts = chunk(list);
      const w = parts.reduce((sum, p) => sum + widthOf(p), 0) + (parts.length - 1) * COLUMN_GAP;
      rankWidth.set(r, Math.max(rankWidth.get(r) ?? 0, w));
    }
  }
  const rankX = new Map<number, number>();
  let x = 0;
  for (const r of [...rankWidth.keys()].sort((a, b) => a - b)) {
    rankX.set(r, x);
    x += rankWidth.get(r)! + RANK_GAP;
  }

  const at = new Map<string, { x: number; y: number }>();
  let top = 0;
  for (const key of order) {
    const heights = new Map<string[], number>();
    let bandH = 0;
    const columns: { x: number; ids: string[] }[] = [];
    for (const [r, list] of cells.get(key)!) {
      let cx = rankX.get(r)!;
      for (const part of chunk(list)) {
        const h = part.reduce((sum, id) => sum + byId.get(id)!.h, 0) + (part.length - 1) * GAP_Y;
        heights.set(part, h);
        bandH = Math.max(bandH, h);
        columns.push({ x: cx, ids: part });
        cx += widthOf(part) + COLUMN_GAP;
      }
    }
    for (const c of columns) {
      let cy = top + (bandH - heights.get(c.ids)!) / 2;
      const w = widthOf(c.ids);
      for (const id of c.ids) {
        const b = byId.get(id)!;
        at.set(id, { x: c.x + w / 2, y: cy + b.h / 2 });
        cy += b.h + GAP_Y;
      }
    }
    top += bandH + BAND_GAP;
  }
  return at;
}
