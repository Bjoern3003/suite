import { rgbaToGray } from '../../image/convert.js';

export async function decodeImage(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { gray: rgbaToGray(image.data, image.width, image.height), width: image.width, height: image.height, rgba: image };
  } finally { bitmap.close?.(); }
}
