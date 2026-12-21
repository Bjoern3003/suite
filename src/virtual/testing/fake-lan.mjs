import { EventEmitter } from 'node:events';

export function createFakeLan({ bindError = null, joinError = null, loopback = true } = {}) {
  const lan = {
    sockets: [],
    created: [],
    sent: [],
    calls: [],
    bindError, joinError, loopback,
    createSocket(opts) {
      lan.created.push(opts);
      const s = new EventEmitter();
      Object.assign(s, {
        opts, bound: null, groups: [], closed: false, iface: null,
        bind(o, cb) {
          lan.calls.push(['bind', o]);
          if (lan.bindError) { queueMicrotask(() => s.emit('error', Object.assign(new Error('bind'), { code: lan.bindError }))); return s; }
          s.bound = typeof o === 'object' ? { port: o.port, address: o.address ?? '0.0.0.0', exclusive: o.exclusive } : { port: o, address: '0.0.0.0' };
          queueMicrotask(() => cb?.());
          return s;
        },
        address: () => ({ address: s.bound?.address ?? '0.0.0.0', port: s.bound?.port ?? 0, family: 'IPv4' }),
        addMembership(group, iface) {
          lan.calls.push(['addMembership', group, iface]);
          if (lan.joinError) throw Object.assign(new Error('addMembership'), { code: lan.joinError });
          s.groups.push({ group, iface });
        },
        dropMembership(group, iface) { lan.calls.push(['dropMembership', group, iface]); s.groups = s.groups.filter((g) => g.group !== group); },
        send(buf, port, address, cb) {
          lan.calls.push(['send', port, address]);
          lan.sent.push({ buf: Buffer.from(buf), port, address, at: Date.now() });
          if (/^22[4-9]\.|^23\d\./.test(String(address))) {
            const from = { address: s.iface ?? '192.168.50.10', port: s.bound?.port ?? 0 };
            const copy = Buffer.from(buf);
            setImmediate(() => deliver(copy, from, address, lan.loopback ? null : s));
          }
          cb?.();
        },
        setMulticastInterface(a) { s.iface = a; lan.calls.push(['setMulticastInterface', a]); },
        setMulticastTTL(n) { lan.calls.push(['setMulticastTTL', n]); },
        setMulticastLoopback(on) { lan.calls.push(['setMulticastLoopback', on]); },
        close(cb) { s.closed = true; lan.calls.push(['close']); queueMicrotask(() => cb?.()); },
      });
      lan.sockets.push(s);
      return s;
    },
    multicast(buf, from = { address: '192.168.50.20', port: 40000 }, group = '224.0.23.12') { return deliver(buf, from, group, null); },
    joins: () => lan.calls.filter((c) => c[0] === 'addMembership'),
    peer({ address = '192.168.50.99', port = 3671, group = '224.0.23.12' } = {}) {
      const socket = lan.createSocket({ type: 'udp4', reuseAddr: true });
      const inbox = [];
      socket.bound = { port, address: '0.0.0.0', exclusive: false };
      socket.groups.push({ group, iface: address });
      socket.on('message', (msg, rinfo) => { inbox.push({ buf: new Uint8Array(msg), from: rinfo.address, at: Date.now() }); });
      lan.created.pop();
      return { socket, inbox, address, send: (buf) => deliver(buf, { address, port }, group, socket) };
    },
  };
  function deliver(buf, from, group, except) {
    let n = 0;
    for (const s of lan.sockets) {
      if (s === except || s.closed || !s.bound || !s.groups.some((g) => g.group === group)) continue;
      s.emit('message', Buffer.from(buf), { address: from.address, port: from.port, family: 'IPv4', size: buf.length });
      n++;
    }
    return n;
  }
  lan.createSocket.fake = true;
  return lan;
}
