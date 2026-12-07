// The icons of conditional formatting's icon sets (ScIconSetFormat::getIconName names them as
// upstream's sc/res/icon-set-*.png): Colibre's SVGs, as images for the grid, as URLs for printing
// (SVG pages) and as pixels for the PDF export.
import iconSets from './generated/iconsets.json';
import type { PDFImage } from '@lo/vcl/source/pdf/pdfwriter_impl.ts';
import type { Controller } from './controller.ts';

const SVGS = iconSets as Record<string, string>;

/** An icon's SVG as a data: URL ('' for an unknown name). */
export function iconSetURL(sName: string): string {
  const svg = SVGS[sName];
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : '';
}

const images = new Map<string, HTMLImageElement | 'pending' | 'failed'>();

/** The icon's image for the grid, or null while it loads (repainting when it is ready). */
export function iconSetImage(c: Controller, sName: string): HTMLImageElement | null {
  const d = images.get(sName);
  if (d === undefined) {
    const url = iconSetURL(sName);
    if (!url) { images.set(sName, 'failed'); return null; }
    images.set(sName, 'pending');
    const img = new Image();
    img.src = url;
    img.decode().then(() => { images.set(sName, img); c.onRepaint(); }, () => images.set(sName, 'failed'));
    return null;
  }
  return typeof d === 'string' ? null : d;
}

/** For printing SVG pages: the icon as the SVG writer's image reference. */
export const iconSetSvgImage = (sName: string): CanvasImageSource | null => {
  const href = iconSetURL(sName);
  return href ? ({ svgHref: href } as unknown as CanvasImageSource) : null;
};

/** For the PDF export: every icon's pixels (rendered at 64 × 64), by name. */
export async function iconSetPDFImages(): Promise<Map<string, PDFImage>> {
  const out = new Map<string, PDFImage>();
  const N = 64;
  for (const sName of Object.keys(SVGS)) {
    try {
      const img = new Image(N, N);
      img.src = iconSetURL(sName);
      await img.decode();
      const cv = new OffscreenCanvas(N, N);
      const cx = cv.getContext('2d')!;
      cx.drawImage(img, 0, 0, N, N);
      const data = cx.getImageData(0, 0, N, N).data;
      const rgb = new Uint8Array(N * N * 3), alpha = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) { rgb[i * 3] = data[i * 4]!; rgb[i * 3 + 1] = data[i * 4 + 1]!; rgb[i * 3 + 2] = data[i * 4 + 2]!; alpha[i] = data[i * 4 + 3]!; }
      out.set(sName, { width: N, height: N, rgb, alpha });
    } catch { /* left out */ }
  }
  return out;
}
