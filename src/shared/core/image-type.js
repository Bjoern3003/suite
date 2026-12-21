
export const COVER_MAX = 20 * 1024 * 1024;

const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to));
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const TYPES = [
  { ext: 'jpg', type: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', type: 'image/png', test: (b) => PNG_SIG.every((x, i) => b[i] === x) },
  { ext: 'gif', type: 'image/gif', test: (b) => ascii(b, 0, 4) === 'GIF8' },
  { ext: 'webp', type: 'image/webp', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' },
  { ext: 'bmp', type: 'image/bmp', test: (b) => ascii(b, 0, 2) === 'BM' },
];
export const IMAGE_EXTS = TYPES.map((x) => x.ext);
export const COVER_UPLOAD_EXTS = ['jpg', 'png', 'gif', 'bmp'];

export function imageType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  const hit = TYPES.find((x) => x.test(bytes));
  return hit ? { ext: hit.ext, type: hit.type } : null;
}

export function coverUploadType(bytes) {
  const t = imageType(bytes);
  return t && COVER_UPLOAD_EXTS.includes(t.ext) ? t : null;
}
