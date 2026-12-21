import { toGray, binarize } from './qr-binarize.js';
import { decodeQrBits } from './qr-decode.js';
import { decodeDataMatrixBits } from './dm-detect.js';
import { decodeAztecBits } from './aztec-detect.js';

export function decodeBarcode(image) {
  const { gray, width, height } = toGray(image);
  if (width < 21 || height < 21) return null;
  for (const mode of ['local', 'global']) {
    const bits = binarize(gray, width, height, { mode });
    const qrCtx = { tried: 0 };
    const qr = decodeQrBits(bits, width, height, qrCtx);
    if (qr) return { text: qr.text, format: 'qr' };
    const dm = decodeDataMatrixBits(bits, width, height);
    if (dm) return { text: dm.text, format: 'datamatrix' };
    const az = decodeAztecBits(bits, width, height);
    if (az) return { text: az.text, format: 'aztec' };
    if (!qrCtx.tried) break;
  }
  return null;
}
