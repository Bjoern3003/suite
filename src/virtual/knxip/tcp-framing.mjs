const HEADER_SIZE = 6;
const KNXIP_VERSION = 0x10;

export const hpaiTcpRouteBack = () => Uint8Array.from([0x08, 0x02, 0, 0, 0, 0, 0, 0]);

export const TCP_MAX_FRAME = 1024;

export function createFrameReader({ maxFrame = TCP_MAX_FRAME, onFrame, onMalformed, onSkip } = {}) {
  let buf = Buffer.alloc(0);
  let skip = 0;
  let dead = false;
  return {
    get skipping() { return skip > 0; },
    push(chunk) {
      if (dead) return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
      for (;;) {
        if (skip > 0) {
          const n = Math.min(skip, buf.length);
          buf = buf.subarray(n);
          skip -= n;
          if (skip > 0) return;
        }
        if (buf.length < HEADER_SIZE) return;
        const total = (buf[4] << 8) | buf[5];
        if (buf[0] !== HEADER_SIZE || buf[1] !== KNXIP_VERSION || total < HEADER_SIZE) { dead = true; const head = Uint8Array.from(buf.subarray(0, HEADER_SIZE)); buf = Buffer.alloc(0); onMalformed?.(head); return; }
        if (total > maxFrame) { skip = total; onSkip?.(Uint8Array.from(buf.subarray(0, HEADER_SIZE)), total); continue; }
        if (buf.length < total) return;
        const frame = Uint8Array.from(buf.subarray(0, total));
        buf = buf.subarray(total);
        onFrame?.(frame);
      }
    },
  };
}
