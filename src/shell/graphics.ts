// Graphics in the browser, shared by the apps: the decoder of SVG images (vcl's Manager decodes
// SVG, and WMF and EMF drawn as SVG, through it), the MIME type of image data, and the decoded
// images of the drawing layer's graphics that the apps paint.
import { ImportBitmap, SetSvgDecoder } from '@lo/vcl/source/graphic/Manager.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import { IsEMF, IsWMF } from '@lo/vcl/source/filter/wmf/wmf.ts';

/** The graphic's mime type: the file's, or WMF and EMF by their header (browsers do not name them alike). */
export const graphicMime = (data: Uint8Array, type: string): string => (IsWMF(data) ? 'image/x-wmf' : IsEMF(data) ? 'image/x-emf' : type || 'image/png');

/** The image types the apps' Insert > Image accepts. */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml,image/bmp,image/tiff,.tif,.tiff,.wmf,.emf';

// createImageBitmap does not decode SVG in every browser (graphics in SVG, and WMF and EMF drawn
// as SVG): an image element decodes it, drawn on a canvas of the requested size.
SetSvgDecoder(async (svg, width, height) => {
  const url = URL.createObjectURL(svg);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = width ?? (img.naturalWidth || 300), h = height ?? (img.naturalHeight || 150);
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return cv.transferToImageBitmap();
  } finally {
    URL.revokeObjectURL(url);
  }
});

/** Decoded images by graphic (a graphic's bytes are never changed, only replaced). */
const images = new WeakMap<SdrGraphic, ImageBitmap | 'pending' | 'failed'>();

/** The decoded image of a graphic, or null while it decodes (fnReady repaints when it is ready) or when it cannot be decoded. */
export function graphicImage(g: SdrGraphic, fnReady: () => void): ImageBitmap | null {
  const d = images.get(g);
  if (d === undefined) {
    images.set(g, 'pending');
    ImportBitmap(g.maData, g.maMimeType)
      .then((b) => { images.set(g, b); fnReady(); })
      .catch(() => images.set(g, 'failed'));
    return null;
  }
  return typeof d === 'string' ? null : d;
}
