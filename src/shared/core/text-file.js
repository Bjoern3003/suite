import { charByte, byteChar } from './charset.js';

export const FILE_CHARSETS = ['utf-8', 'utf-8-bom', 'windows-1252', 'iso-8859-1'];
export const isFileCharset = (cs) => FILE_CHARSETS.includes(cs);
export const UNMAPPABLE_BYTE = 0x3f;
const BOM = [0xef, 0xbb, 0xbf];

const SINGLE = ['windows-1252', 'iso-8859-1'];
const DECODE = Object.fromEntries(SINGLE.map((cs) => [cs, Array.from({ length: 256 }, (_, b) => byteChar(b, cs))]));

const check = (charset) => { if (!isFileCharset(charset)) throw new Error(`Zeichensatz ${charset} nicht unterstützt`); };

export function encodeText(text, charset) {
  check(charset);
  const s = String(text ?? '');
  if (charset === 'utf-8' || charset === 'utf-8-bom') {
    const body = new TextEncoder().encode(s);
    if (charset === 'utf-8') return { bytes: body, unmappable: [] };
    const bytes = new Uint8Array(body.length + 3);
    bytes.set(BOM, 0);
    bytes.set(body, 3);
    return { bytes, unmappable: [] };
  }
  const out = new Uint8Array(s.length);
  const missing = new Set();
  let n = 0;
  for (const ch of s) {
    const b = charByte(ch, charset);
    if (b === null) missing.add(ch);
    out[n++] = b ?? UNMAPPABLE_BYTE;
  }
  return { bytes: out.subarray(0, n), unmappable: [...missing] };
}

export const bomCharset = (bytes) => (bytes?.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2] ? 'utf-8-bom' : null);

export function decodeText(bytes, charset) {
  check(charset);
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (charset === 'utf-8' || charset === 'utf-8-bom') return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bomCharset(b) ? b.subarray(3) : b);
  const table = DECODE[charset];
  let out = '';
  for (const x of b) out += table[x];
  return out;
}
