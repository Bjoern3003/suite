import { coverUploadType, COVER_MAX } from '../core/image-type.js';
import { N_ } from '../core/i18n.js';

const COVER_JPEG_QUALITY = 0.92;
export const COVER_ACCEPT = 'image/jpeg,image/png,image/gif,image/bmp,.jpg,.jpeg,.png,.gif,.bmp';

export class CoverError extends Error {
  constructor(text, params = null) { super(text); this.text = text; this.params = params; }
}

async function canvasJpeg(file, { quality = COVER_JPEG_QUALITY, doc = globalThis.document } = {}) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new CoverError(N_('Das Bild lässt sich nicht lesen.')); }
  const canvas = doc.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new CoverError(N_('Das Bild lässt sich nicht lesen.'));
  return blob;
}

export async function prepareCover(file, { decode = canvasJpeg } = {}) {
  if (!file || !file.size) throw new CoverError(N_('Keine Datei empfangen.'));
  if (file.size > COVER_MAX) throw new CoverError(N_('Das Projektbild ist zu groß (höchstens 20 MiB).'));
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const type = coverUploadType(head);
  if (!type) throw new CoverError(N_('Unbekanntes Bildformat – möglich sind JPEG, PNG, GIF und BMP.'));
  if (type.ext === 'jpg') return file.type === 'image/jpeg' ? file : new Blob([file], { type: 'image/jpeg' });
  const jpeg = await decode(file);
  if (jpeg.size > COVER_MAX) throw new CoverError(N_('Das Projektbild ist zu groß (höchstens 20 MiB).'));
  return jpeg;
}
