import net from 'node:net';
import { EventEmitter } from 'node:events';

export const TCP_TIMING = { connectMs: 5000 };
const MAX_FRAME = 4096;

export class TcpError extends Error {
  constructor(code, detail = '') { super(detail || code); this.name = 'TcpError'; this.code = code; this.detail = detail; }
}

const globalTimers = { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (t) => globalThis.clearTimeout(t) };

export function openTcpSocket({ ip, port, createConnection = (o) => net.createConnection(o), timing = {}, timers = globalTimers }) {
  const T = { ...TCP_TIMING, ...timing };
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: ip, port });
    const out = new EventEmitter();
    let stage = 'connect';
    let buf = Buffer.alloc(0);
    let deliberate = false;
    let settled = false;
    const local = { address: '0.0.0.0', port: 0 };
    const settle = (fn, v) => { if (settled) return; settled = true; fn(v); };
    let timer = null;
    function shutdown() { timers.clearTimeout(timer); stage = 'closed'; try { sock.destroy(); } catch { } }
    function fail(code, detail = '') { shutdown(); settle(reject, new TcpError(code, detail)); }
    function lost(reason) {
      if (stage === 'closed') return;
      const wasOpen = stage === 'open';
      shutdown();
      if (wasOpen && !deliberate) out.emit('lost', reason);
    }
    timer = timers.setTimeout(() => fail('timeout', 'connect'), T.connectMs);
    timer.unref?.();
    sock.on('data', (d) => {
      buf = buf.length ? Buffer.concat([buf, d]) : Buffer.from(d);
      while (buf.length >= 6 && stage === 'open') {
        const total = (buf[4] << 8) | buf[5];
        if (buf[0] !== 0x06 || buf[1] !== 0x10 || total < 6 || total > MAX_FRAME) { lost('invalid frame'); return; }
        if (buf.length < total) break;
        const f = Buffer.from(buf.subarray(0, total));
        buf = buf.subarray(total);
        out.emit('message', f, { address: ip, port, family: 'IPv4', size: f.length });
      }
    });
    sock.on('error', (e) => { if (stage === 'connect') fail('connect', String(e?.message ?? e)); else lost('tcp error'); });
    sock.on('close', () => { if (stage === 'connect') fail('connect', 'closed'); else lost('tcp closed'); });
    out.send = (bytes, _port, _ip, cb) => {
      if (stage !== 'open') { const e = new TcpError('closed'); if (cb) cb(e); else out.emit('error', e); return; }
      sock.write(Buffer.from(bytes), (e) => cb?.(e ?? null));
    };
    out.close = () => {
      if (stage === 'closed') return;
      deliberate = true;
      timers.clearTimeout(timer);
      stage = 'closed';
      try { sock.end(); } catch { }
      const t = timers.setTimeout(() => { try { sock.destroy(); } catch { } }, 200);
      t.unref?.();
    };
    out.address = () => ({ ...local });
    sock.once('connect', () => {
      if (stage !== 'connect') return;
      timers.clearTimeout(timer);
      try { local.address = sock.localAddress ?? local.address; local.port = sock.localPort ?? 0; sock.setNoDelay?.(true); } catch { }
      stage = 'open';
      settle(resolve, out);
    });
  });
}
