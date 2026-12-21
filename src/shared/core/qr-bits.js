
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

const COUNT_BITS = { numeric: [10, 12, 14], alnum: [9, 11, 13], byte: [8, 16, 16], kanji: [8, 10, 12] };
const countBits = (mode, version) => COUNT_BITS[mode][version <= 9 ? 0 : version <= 26 ? 1 : 2];

export function decodeBytes(bytes, charset) {
  const tryDecode = (label, fatal) => {
    try { return new TextDecoder(label, { fatal }).decode(bytes); } catch { return null; }
  };
  if (charset) { const t = tryDecode(charset, false); if (t !== null) return t; }
  return tryDecode('utf-8', true) ?? Array.from(bytes, (b) => String.fromCharCode(b)).join('');
}

const ECI_CHARSET = { 3: 'iso-8859-1', 20: 'shift_jis', 26: 'utf-8', 27: 'us-ascii', 28: 'big5', 29: 'gb18030', 30: 'euc-kr', 4: 'iso-8859-2', 5: 'iso-8859-3', 6: 'iso-8859-4', 7: 'iso-8859-5', 8: 'iso-8859-6', 9: 'iso-8859-7', 10: 'iso-8859-8', 11: 'windows-1254', 12: 'iso-8859-10', 13: 'windows-874', 15: 'iso-8859-13', 16: 'iso-8859-14', 17: 'iso-8859-15', 18: 'iso-8859-16', 21: 'windows-1250', 22: 'windows-1251', 23: 'windows-1252', 24: 'windows-1256', 25: 'utf-16be' };

export function parseSegments(data, version) {
  let pos = 0;
  const total = data.length * 8;
  const read = (n) => {
    if (pos + n > total) return -1;
    let v = 0;
    for (let i = 0; i < n; i++, pos++) v = (v << 1) | ((data[pos >> 3] >> (7 - (pos & 7))) & 1);
    return v;
  };
  let text = '';
  let pending = [];
  const allBytes = [];
  let charset = null;
  const flush = () => { if (pending.length) { text += decodeBytes(Uint8Array.from(pending), charset); pending = []; } };
  for (;;) {
    const mode = total - pos < 4 ? 0 : read(4);
    if (mode === 0) break;
    if (mode === 7) {
      let n = read(8);
      if (n < 0) return null;
      if (n >= 0xC0) { const x = read(16); if (x < 0) return null; n = ((n & 0x1F) << 16) | x; } else if (n >= 0x80) { const x = read(8); if (x < 0) return null; n = ((n & 0x3F) << 8) | x; }
      flush();
      charset = ECI_CHARSET[n] ?? null;
    } else if (mode === 3) {
      if (read(16) < 0) return null;
    } else if (mode === 5) {
    } else if (mode === 9) {
      if (read(8) < 0) return null;
    } else if (mode === 1) {
      let n = read(countBits('numeric', version));
      if (n < 0) return null;
      flush();
      while (n > 0) {
        const digits = Math.min(3, n);
        const v = read(digits === 3 ? 10 : digits === 2 ? 7 : 4);
        if (v < 0 || v >= 10 ** digits) return null;
        text += String(v).padStart(digits, '0');
        n -= digits;
      }
    } else if (mode === 2) {
      let n = read(countBits('alnum', version));
      if (n < 0) return null;
      flush();
      while (n > 0) {
        if (n >= 2) {
          const v = read(11);
          if (v < 0 || v >= 45 * 45) return null;
          text += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45];
          n -= 2;
        } else {
          const v = read(6);
          if (v < 0 || v >= 45) return null;
          text += ALNUM[v];
          n--;
        }
      }
    } else if (mode === 4) {
      let n = read(countBits('byte', version));
      if (n < 0) return null;
      while (n-- > 0) {
        const b = read(8);
        if (b < 0) return null;
        pending.push(b);
        allBytes.push(b);
      }
    } else if (mode === 8) {
      let n = read(countBits('kanji', version));
      if (n < 0) return null;
      flush();
      const sjis = [];
      while (n-- > 0) {
        const v = read(13);
        if (v < 0) return null;
        let code = (Math.floor(v / 0xC0) << 8) | (v % 0xC0);
        code += code < 0x1F00 ? 0x8140 : 0xC140;
        sjis.push(code >> 8, code & 0xFF);
      }
      text += decodeBytes(Uint8Array.from(sjis), 'shift_jis');
    } else return null;
  }
  flush();
  return { text, bytes: Uint8Array.from(allBytes) };
}
