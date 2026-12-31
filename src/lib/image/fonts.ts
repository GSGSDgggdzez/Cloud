/**
 * The map's fonts, inside the code. A picture cannot use the fonts of the page
 * around it, so it has to carry its own. Loaded only when an image is saved.
 */
import sans500 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2?inline';
import sans600 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?inline';
import mono600 from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2?inline';

const face = (family: string, weight: number, src: string) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url(${src}) format('woff2')}`;

export const FONT_CSS =
  face('IBM Plex Sans', 500, sans500) + face('IBM Plex Sans', 600, sans600) + face('IBM Plex Mono', 600, mono600);
