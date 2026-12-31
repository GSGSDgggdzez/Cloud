/** Save the map as a picture. Made in the browser; nothing is sent anywhere. */
import { downloadBlob } from '../download';

const SHARP = 3; // pixels per unit: small maps stay sharp when printed or put on a slide
const MAX_SIDE = 16_000; // browsers refuse, or silently blank, a larger canvas
const MAX_AREA = 100_000_000;

/** How many pixels per unit fit. Below 1 the text would be too small to read. */
export function imageScale(width: number, height: number): number {
  return Math.min(SHARP, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
}

export function imageName(title: string, ext: 'png' | 'svg'): string {
  const base = title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'setup';
  return `${base}-map.${ext}`;
}

/**
 * Download an SVG drawing as a PNG. A map too big for a readable PNG is saved as
 * the SVG itself, which stays sharp at any size. Returns which one it was.
 */
export async function saveImage(svg: string, width: number, height: number, title: string): Promise<'png' | 'svg'> {
  const source = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const scale = imageScale(width, height);
  if (scale < 1) {
    downloadBlob(imageName(title, 'svg'), source);
    return 'svg';
  }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!png) throw new Error('The browser could not make the picture.');
    downloadBlob(imageName(title, 'png'), png);
    return 'png';
  } finally {
    URL.revokeObjectURL(url);
  }
}
