import { describe, expect, it } from 'vitest';
import { imageName, imageScale } from '../../src/lib/image/image';
import { layout } from '../../src/lib/layout/layout';
import { renderImage } from '../../src/lib/layout/svg';
import { EXAMPLES } from '../../src/lib/examples';
import { pathsThrough } from '../../src/lib/layout/layout';
import { defaultHidden } from '../../src/lib/layout/view';
import { parse } from '../../src/lib/lang';

describe('saving the map as an image', () => {
  it('is sharp for a normal map and stays within what a browser can draw for a big one', () => {
    expect(imageScale(900, 500)).toBe(3);
    for (const [w, h] of [[14336, 3194], [20000, 300], [300, 20000], [9000, 9000]] as const) {
      const s = imageScale(w, h);
      expect(w * s).toBeLessThanOrEqual(16_000.001);
      expect(h * s).toBeLessThanOrEqual(16_000.001);
      expect(w * h * s * s).toBeLessThanOrEqual(100_000_001);
    }
    expect(imageScale(14336, 3194)).toBeGreaterThan(1); // 2000 groups
  });
  it('names the file after the design', () => {
    expect(imageName('Risky by design', 'png')).toBe('risky-by-design-map.png');
    expect(imageName('../..', 'svg')).toBe('setup-map.svg');
  });
  it('stands on its own: a background, the fonts, and a label on every line', () => {
    const m = layout(parse('Azure\nFinance: sara\nfiles is storage\nFinance can read files').design, { hidePeople: true });
    const { svg } = renderImage(m, { title: 'contoso.com', subtitle: 'Everything', css: '@font-face{font-family:x}' });
    expect(svg).toContain('>contoso.com</text>');
    expect(svg).toContain('>Can read</text>'); // what the colour means
    expect(svg).toContain('@font-face{font-family:x}');
    expect(svg).toContain('url(#dots)');
    expect(svg).toContain('>can read</text>');
    expect(svg).not.toMatch(/(href|src)="http|url\(http/);
  });

  /** Every rectangle and text start in the picture, in picture coordinates. */
  const places = (svg: string) => {
    const [, tx, ty] = svg.match(/<g transform="translate\((-?[\d.]+),(-?[\d.]+)\)"><g/)!;
    const map = svg.slice(svg.indexOf('<g transform="translate('));
    return [...map.matchAll(/<rect x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="(?:5|8|10)"/g)].map((r) => {
      const [x, y, w, h] = r.slice(1).map(Number) as [number, number, number, number];
      return { l: x + Number(tx), t: y + Number(ty), r: x + w + Number(tx), b: y + h + Number(ty) };
    });
  };
  it('cuts nothing off, in any example or view, with room on every side', () => {
    for (const ex of EXAMPLES)
      for (const view of ['all', 'paths'] as const)
        for (const hidePeople of [true, false]) {
          const m = layout(parse(ex.text).design, { view, hidePeople, hidden: defaultHidden() });
          for (const f of m.frames) expect(f.y, `${ex.id}: on screen`).toBeGreaterThanOrEqual(0);
          const pictures = [undefined, ...m.nodes.map((n) => pathsThrough(m, n.id))];
          for (const keep of pictures) {
            const { svg, width, height } = renderImage(m, { title: 'x', subtitle: 'y', keep });
            const found = places(svg);
            expect(found.length).toBeGreaterThan(0);
            for (const q of found) {
              expect(q.l, ex.id).toBeGreaterThanOrEqual(39);
              expect(q.t, ex.id).toBeGreaterThanOrEqual(100); // below the title
              expect(q.r, ex.id).toBeLessThanOrEqual(width - 39);
              expect(q.b, ex.id).toBeLessThanOrEqual(height - 39);
            }
          }
        }
  });
  it('shows only the connections of a selected box', () => {
    const m = layout(parse('Azure\nA: x\nB: y\nf is storage\ng is storage\nA can read f\nB can edit g').design, { hidePeople: true });
    const { svg } = renderImage(m, { title: 'x', subtitle: 'y', keep: pathsThrough(m, 'g:a') });
    expect(svg).toContain('>A</text>');
    expect(svg).toContain('>f</text>');
    expect(svg).not.toContain('>B</text>');
    expect(svg).not.toContain('>Can edit</text>');
  });
});
