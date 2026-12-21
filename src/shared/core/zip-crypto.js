
const toBytes = (x) => (x instanceof Uint8Array ? x : typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x));

const SHA256_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const HASHES = {
  sha1: {
    size: 20,
    init: () => new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]),
    work: () => new Int32Array(80),
    block(h, d, o, w) {
      for (let i = 0; i < 16; i++, o += 4) w[i] = (d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
      this.compress(h, w);
    },
    compress(h, w) {
      for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
      let a = h[0], b = h[1], c = h[2], e = h[4], dd = h[3];
      for (let i = 0; i < 80; i++) {
        const f = i < 20 ? ((b & c) | (~b & dd)) + 0x5a827999 : i < 40 ? (b ^ c ^ dd) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & dd) | (c & dd)) + 0x8f1bbcdc : (b ^ c ^ dd) + 0xca62c1d6;
        const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0;
        e = dd; dd = c; c = (b << 30) | (b >>> 2); b = a; a = t;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + dd) | 0; h[4] = (h[4] + e) | 0;
    },
  },
  sha256: {
    size: 32,
    init: () => new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]),
    work: () => new Int32Array(64),
    block(h, d, o, w) {
      for (let i = 0; i < 16; i++, o += 4) w[i] = (d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
      this.compress(h, w);
    },
    compress(h, w) {
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h[0], b = h[1], c = h[2], dd = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        hh = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + dd) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    },
  },
};

function hashOf(kind) {
  const H = HASHES[kind];
  if (!H) throw new Error(`Unbekannter Hash: ${kind}`);
  return H;
}

function finish(H, state, data, prefix, w) {
  const h = Int32Array.from(state);
  const full = data.length - (data.length % 64);
  for (let o = 0; o < full; o += 64) H.block(h, data, o, w);
  const rest = data.length - full;
  const tail = new Uint8Array(rest + 9 > 64 ? 128 : 64);
  tail.set(data.subarray(full));
  tail[rest] = 0x80;
  const bits = (prefix + data.length) * 8;
  const dv = new DataView(tail.buffer);
  dv.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
  dv.setUint32(tail.length - 4, bits >>> 0);
  for (let o = 0; o < tail.length; o += 64) H.block(h, tail, o, w);
  const out = new Uint8Array(H.size);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < H.size / 4; i++) ov.setInt32(i * 4, h[i]);
  return out;
}

export function hash(kind, data) {
  const H = hashOf(kind);
  return finish(H, H.init(), toBytes(data), 0, H.work());
}

function hmacStates(H, key) {
  let k = toBytes(key);
  if (k.length > 64) k = hash(H === HASHES.sha1 ? 'sha1' : 'sha256', k);
  const pad = new Uint8Array(64);
  const w = H.work();
  const state = (x) => {
    pad.fill(x);
    for (let i = 0; i < k.length; i++) pad[i] ^= k[i];
    const s = H.init();
    H.block(s, pad, 0, w);
    return s;
  };
  return { inner: state(0x36), outer: state(0x5c), w };
}

export function hmac(kind, key, data) {
  const H = hashOf(kind);
  const { inner, outer, w } = hmacStates(H, key);
  return finish(H, outer, finish(H, inner, toBytes(data), 64, w), 64, w);
}

export function pbkdf2(kind, password, salt, iterations, length) {
  const H = hashOf(kind);
  const { inner, outer, w } = hmacStates(H, password);
  const s = toBytes(salt);
  const out = new Uint8Array(length);
  const blockIn = new Uint8Array(s.length + 4);
  blockIn.set(s);
  for (let i = 1, pos = 0; pos < length; i++) {
    new DataView(blockIn.buffer).setUint32(s.length, i);
    let u = finish(H, outer, finish(H, inner, blockIn, 64, w), 64, w);
    const t = Uint8Array.from(u);
    if (iterations > 1) {
      const n = H.size / 4;
      const uw = new Int32Array(n);
      const uv = new DataView(u.buffer, u.byteOffset, u.byteLength);
      for (let j = 0; j < n; j++) uw[j] = uv.getInt32(j * 4);
      const tw = Int32Array.from(uw);
      const h = new Int32Array(n);
      const padLen = (64 + H.size) * 8;
      for (let r = 1; r < iterations; r++) {
        for (let k = 0; k < 2; k++) {
          h.set(k ? outer : inner);
          w.fill(0, n, 16);
          for (let j = 0; j < n; j++) w[j] = uw[j];
          w[n] = 0x80000000;
          w[15] = padLen;
          H.compress(h, w);
          uw.set(h);
        }
        for (let j = 0; j < n; j++) tw[j] ^= uw[j];
      }
      const tv = new DataView(t.buffer);
      for (let j = 0; j < n; j++) tv.setInt32(j * 4, tw[j]);
    }
    out.set(t.subarray(0, Math.min(t.length, length - pos)), pos);
    pos += t.length;
  }
  return out;
}

function aesTables() {
  const xtime = (a) => ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff;
  const exp = new Uint8Array(256);
  const log = new Uint8Array(256);
  for (let i = 0, p = 1; i < 255; i++) { exp[i] = p; log[p] = i; p ^= xtime(p); }
  const rotl8 = (b, n) => ((b << n) | (b >>> (8 - n))) & 0xff;
  const sbox = new Uint8Array(256);
  for (let a = 0; a < 256; a++) {
    const b = a ? exp[(255 - log[a]) % 255] : 0;
    sbox[a] = b ^ rotl8(b, 1) ^ rotl8(b, 2) ^ rotl8(b, 3) ^ rotl8(b, 4) ^ 0x63;
  }
  const T = [new Int32Array(256), new Int32Array(256), new Int32Array(256), new Int32Array(256)];
  for (let a = 0; a < 256; a++) {
    const s = sbox[a];
    const s2 = xtime(s);
    const t = (s2 << 24) | (s << 16) | (s << 8) | (s2 ^ s);
    T[0][a] = t;
    T[1][a] = (t >>> 8) | (t << 24);
    T[2][a] = (t >>> 16) | (t << 16);
    T[3][a] = (t >>> 24) | (t << 8);
  }
  return { sbox, T, xtime };
}

export function aesEncryptor(key) {
  const k = toBytes(key);
  if (![16, 24, 32].includes(k.length)) throw new Error(`AES-Schlüssel mit ${k.length} Byte`);
  const { sbox, T: [T0, T1, T2, T3], xtime } = aesTables();
  const nk = k.length / 4;
  const nr = nk + 6;
  const rk = new Int32Array(4 * (nr + 1));
  for (let i = 0; i < nk; i++) rk[i] = (k[4 * i] << 24) | (k[4 * i + 1] << 16) | (k[4 * i + 2] << 8) | k[4 * i + 3];
  const sub = (x) => (sbox[x >>> 24] << 24) | (sbox[(x >>> 16) & 255] << 16) | (sbox[(x >>> 8) & 255] << 8) | sbox[x & 255];
  for (let i = nk, rcon = 1; i < rk.length; i++) {
    let x = rk[i - 1];
    if (i % nk === 0) { x = sub((x << 8) | (x >>> 24)) ^ (rcon << 24); rcon = xtime(rcon); }
    else if (nk > 6 && i % nk === 4) x = sub(x);
    rk[i] = rk[i - nk] ^ x;
  }
  return function encrypt(input) {
    const d = toBytes(input);
    if (d.length % 16) throw new Error('AES: Länge kein Vielfaches von 16');
    const out = new Uint8Array(d.length);
    for (let o = 0; o < d.length; o += 16) {
      let s0 = ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) ^ rk[0];
      let s1 = ((d[o + 4] << 24) | (d[o + 5] << 16) | (d[o + 6] << 8) | d[o + 7]) ^ rk[1];
      let s2 = ((d[o + 8] << 24) | (d[o + 9] << 16) | (d[o + 10] << 8) | d[o + 11]) ^ rk[2];
      let s3 = ((d[o + 12] << 24) | (d[o + 13] << 16) | (d[o + 14] << 8) | d[o + 15]) ^ rk[3];
      let r = 4;
      for (let round = 1; round < nr; round++, r += 4) {
        const t0 = T0[s0 >>> 24] ^ T1[(s1 >>> 16) & 255] ^ T2[(s2 >>> 8) & 255] ^ T3[s3 & 255] ^ rk[r];
        const t1 = T0[s1 >>> 24] ^ T1[(s2 >>> 16) & 255] ^ T2[(s3 >>> 8) & 255] ^ T3[s0 & 255] ^ rk[r + 1];
        const t2 = T0[s2 >>> 24] ^ T1[(s3 >>> 16) & 255] ^ T2[(s0 >>> 8) & 255] ^ T3[s1 & 255] ^ rk[r + 2];
        const t3 = T0[s3 >>> 24] ^ T1[(s0 >>> 16) & 255] ^ T2[(s1 >>> 8) & 255] ^ T3[s2 & 255] ^ rk[r + 3];
        s0 = t0; s1 = t1; s2 = t2; s3 = t3;
      }
      const last = (a, b, c, e) => (sbox[a >>> 24] << 24) | (sbox[(b >>> 16) & 255] << 16) | (sbox[(c >>> 8) & 255] << 8) | sbox[e & 255];
      const words = [last(s0, s1, s2, s3) ^ rk[r], last(s1, s2, s3, s0) ^ rk[r + 1], last(s2, s3, s0, s1) ^ rk[r + 2], last(s3, s0, s1, s2) ^ rk[r + 3]];
      for (let i = 0; i < 4; i++) {
        const x = words[i];
        out[o + 4 * i] = x >>> 24; out[o + 4 * i + 1] = (x >>> 16) & 255; out[o + 4 * i + 2] = (x >>> 8) & 255; out[o + 4 * i + 3] = x & 255;
      }
    }
    return out;
  };
}

export function crcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
export function createCrc32() {
  const table = crcTable();
  return (data) => {
    const d = toBytes(data);
    let c = 0xffffffff;
    for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
}
export const crc32 = (data) => createCrc32()(data);

export function createJsCodec({ inflateRaw, deflateRaw, randomBytes }) {
  return {
    pbkdf2: (password, salt, iterations, length, kind) => pbkdf2(kind, password, salt, iterations, length),
    hmacSha1: (key, data) => hmac('sha1', key, data),
    aesEcb: (key) => aesEncryptor(key),
    crc32: createCrc32(),
    inflateRaw,
    deflateRaw,
    randomBytes,
  };
}
