import net from 'node:net';
import { MSG, createExternReader, encode, encodeHello } from '../bus/extern-protocol.mjs';

export function connectExtern({ host = '127.0.0.1', port, name } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    socket.setNoDelay(true);
    const messages = [];
    const telegrams = [];
    const waiters = [];
    const taken = new Set();
    let isClosed = false;
    let done;
    const closed = new Promise((r) => { done = r; });

    const reader = createExternReader({
      onMessage(type, payload) {
        const m = { type, payload };
        messages.push(m);
        if (type === MSG.TELEGRAM) telegrams.push(payload);
        if (type === MSG.BUS_VOLTAGE) client.voltage = payload[0];
        for (const w of [...waiters]) {
          if (w.type === type && !taken.has(m)) { taken.add(m); waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(m); }
        }
      },
      onMalformed() { socket.destroy(); },
    });
    socket.on('data', (c) => reader.push(c));
    socket.on('error', (e) => { if (!client.connected) reject(e); });
    socket.on('close', () => {
      isClosed = true;
      for (const w of waiters.splice(0)) { clearTimeout(w.timer); w.reject(new Error('connection closed')); }
      done();
    });

    const client = {
      connected: false,
      voltage: null,
      messages,
      telegrams,
      closed,
      get isClosed() { return isClosed; },
      send: (tp1) => socket.write(encode(MSG.TELEGRAM, tp1)),
      sendRaw: (bytes) => socket.write(Uint8Array.from(bytes)),
      next(type, timeoutMs = 2000) {
        const have = messages.find((m) => m.type === type && !taken.has(m));
        if (have) { taken.add(have); return Promise.resolve(have); }
        return new Promise((res, rej) => {
          const w = { type, resolve: res, reject: rej, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error(`timeout waiting for message ${type}`)); }, timeoutMs) };
          waiters.push(w);
        });
      },
      close() { socket.destroy(); return closed; },
    };
    socket.once('connect', () => {
      client.connected = true;
      if (name !== undefined && name !== null) socket.write(encodeHello(name));
      resolve(client);
    });
  });
}
