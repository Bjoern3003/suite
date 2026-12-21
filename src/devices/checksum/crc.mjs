
const T16 = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
    t[i] = c;
  }
  return t;
})();

const T32 = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i << 24;
    for (let k = 0; k < 8; k += 1) c = c & 0x80000000 ? ((c << 1) ^ 0x04c11db7) : (c << 1);
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc16Modbus(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) crc = (crc >>> 8) ^ T16[(crc ^ bytes[i]) & 0xff];
  return crc & 0xffff;
}

export function crc32Cksum(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i += 1) crc = ((crc << 8) ^ T32[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

export const fileCrc32 = (bytes) => (bytes.length === 0 ? 0 : crc32Cksum(bytes));

export function createCrc32Cksum() {
  let crc = 0;
  let length = 0;
  return {
    update(bytes) {
      for (let i = 0; i < bytes.length; i += 1) crc = ((crc << 8) ^ T32[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
      length += bytes.length;
    },
    digest: () => (length === 0 ? 0 : (crc ^ 0xffffffff) >>> 0),
    get length() { return length; },
  };
}
