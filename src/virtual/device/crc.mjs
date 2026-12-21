
export const CRC_INIT_AUG = 0x1d0f;
export const CRC_INIT_FFFF = 0xffff;

export function crc16Ccitt(bytes, init = CRC_INIT_AUG) {
  let crc = init;
  for (const b of bytes) {
    crc ^= (b & 0xff) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function xorSum(bytes) {
  let x = 0;
  for (const b of bytes) x ^= b & 0xff;
  return x;
}
