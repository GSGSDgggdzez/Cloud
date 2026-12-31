import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { countLines, diffLines, linesOf } from '../../src/lib/history/diff';
import {
  NO_HISTORY,
  backId,
  commit,
  currentVersion,
  forwardId,
  goTo,
  readHistory,
  record,
  trim,
  type History
} from '../../src/lib/history/versions';

/** Rebuild the new text from the old one and the changes. */
function patch(before: string, after: string): string {
  const old = linesOf(before);
  const now = linesOf(after);
  const out: string[] = [];
  let o = 0;
  for (const h of diffLines(before, after)) {
    while (out.length < h.line - 1) out.push(old[o++]!);
    expect(old.slice(o, o + h.removed.length)).toEqual(h.removed);
    o += h.removed.length;
    out.push(...now.slice(h.line - 1, h.line - 1 + h.added));
  }
  return [...out, ...old.slice(o)].join('\n');
}

describe('diffLines', () => {
  it('names added, removed and changed lines', () => {
    expect(diffLines('a\nb\nc', 'a\nb\nc')).toEqual([]);
    expect(diffLines('a\nb\nc', 'a\nX\nc')).toEqual([{ line: 2, added: 1, removed: ['b'] }]);
    expect(diffLines('a\nc', 'a\nb\nc')).toEqual([{ line: 2, added: 1, removed: [] }]);
    expect(diffLines('a\nb', 'a')).toEqual([{ line: 2, added: 0, removed: ['b'] }]);
    expect(diffLines('a\nb\nc\nd\ne', 'b\nc\nd\nX\ne')).toEqual([
      { line: 1, added: 0, removed: ['a'] },
      { line: 4, added: 1, removed: [] }
    ]);
  });
  it('is always complete and correct', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = () => Array.from({ length: rnd(14) }, () => 'abcd'[rnd(4)]).join('\n');
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [text(), text()];
      expect(patch(a, b)).toBe(b);
    }
  });
  it('stays quick on two big texts with nothing in common', () => {
    const big = (p: string) => Array.from({ length: 20000 }, (_, i) => p + i).join('\n');
    const t = performance.now();
    expect(countLines(diffLines(big('a'), big('b')))).toEqual({ added: 20000, removed: 20000 });
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('versions', () => {
  const now = (text: string) => ({ text, title: 'T', at: 1 });
  const ai = (h: History, text: string) => record(h, { ...now(text), by: 'ai', note: text });
  const text = (h: History) => currentVersion(h)?.text;
  const back = (h: History) => goTo(h, backId(h)!);
  const forward = (h: History) => goTo(h, forwardId(h)!);

  it('goes back and forward', () => {
    let h = ai(ai(commit(NO_HISTORY, now('one')), 'two'), 'three');
    expect(forwardId(h)).toBeNull();
    h = back(back(h));
    expect([text(h), backId(h)]).toEqual(['one', null]);
    h = forward(forward(h));
    expect(text(h)).toBe('three');
  });
  it('keeps your own edits before it moves', () => {
    let h = ai(commit(NO_HISTORY, now('one')), 'two');
    expect(commit(h, now('two'))).toBe(h);
    h = commit(h, now('two and mine'));
    expect(currentVersion(h)).toMatchObject({ by: 'you', note: 'Your edits', added: 1, removed: 1 });
    expect(text(back(h))).toBe('two');
  });
  it('loses nothing when you go back and then change something else', () => {
    let h = back(ai(commit(NO_HISTORY, now('one')), 'two'));
    h = ai(h, 'other');
    expect(h.list.map((v) => v.text)).toEqual(['one', 'two', 'other']);
    expect(text(back(h))).toBe('one'); // where it was made from, not "two"
    expect(text(forward(back(h)))).toBe('other');
    h = goTo(h, h.list[1]!.id);
    expect(text(forward(back(h)))).toBe('two'); // and back to wherever you were
  });
  it('drops the oldest first, never the current one or the one before it', () => {
    let h = commit(NO_HISTORY, now('v0'));
    for (let i = 1; i < 8; i++) h = ai(h, `v${i}`);
    expect(trim(h, 3).list.map((v) => v.text)).toEqual(['v5', 'v6', 'v7']);
    expect(trim(h, 3).list[0]!.from).toBeNull();
    const old = back(goTo(h, 2));
    expect(trim(old, 2).list.map((v) => v.text)).toContain('v0');
    expect(trim(h, 99, 1).list.map((v) => v.text)).toEqual(['v6', 'v7']);
  });
  it('survives saving, and ignores damaged data', () => {
    const h = ai(commit(NO_HISTORY, now('one')), 'two');
    expect(readHistory(JSON.stringify(h))).toEqual(h);
    for (const bad of [null, '', '{', '[]', '{"list":[{}],"current":1}', '{"list":[],"current":1}']) {
      expect(readHistory(bad)).toEqual(NO_HISTORY);
    }
  });
});

describe('undoing coloured changes', () => {
  it('puts the old text back, for every kind of change', async () => {
    const { reviewed, setReview, undoing } = await import('../../src/lib/editor/review');
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = () => Array.from({ length: 1 + rnd(9) }, () => 'abc'[rnd(3)]).join('\n');
    for (let i = 0; i < 1500; i++) {
      const [before, after] = [text(), text()];
      let state = EditorState.create({ doc: after, extensions: [reviewed] });
      state = state.update({ effects: setReview.of(diffLines(before, after)) }).state;
      const { places } = state.field(reviewed);
      const undone = state.update({ changes: places.map((p) => undoing(p, state.doc.length)) }).state;
      expect(undone.doc.toString(), JSON.stringify([before, after])).toBe(before);
    }
  });
});
