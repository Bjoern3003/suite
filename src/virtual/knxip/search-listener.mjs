import dgram from 'node:dgram';
import { parseFrame, SERVICE, KNXIP_MULTICAST, KNXIP_PORT } from '../bridge/editor-core.mjs';

export const BLOCKING_ENV = ['VITEST', 'CI'];

export function blockedBy(env = process.env) {
  return BLOCKING_ENV.find((k) => env?.[k] && !['0', 'false'].includes(String(env[k]).toLowerCase())) ?? null;
}

export const joinable = (address) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(address ?? '')) && !/^127\./.test(address) && address !== '0.0.0.0';

export async function startSearchListener({
  interface: address, port = KNXIP_PORT, group = KNXIP_MULTICAST, endpoints = () => [], createSocket = null, env = process.env, maxPerSecond = 100, now = () => Date.now(),
} = {}) {
  const info = { joined: false, interface: address ?? null, port, group };
  const off = (reason, extra = {}) => ({ ...info, reason, ...extra, stop: async () => {} });
  if (!joinable(address)) return off('interface');
  if (!createSocket) {
    const by = blockedBy(env);
    if (by) return off('tests', { env: by });
  }
  const socket = (createSocket ?? ((o) => dgram.createSocket(o)))({ type: 'udp4', reuseAddr: true });
  socket.on('error', () => { });
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind({ port, address: '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
    });
    socket.addMembership(group, address);
  } catch (e) {
    try { socket.close(); } catch { }
    return off('error', { error: { code: e?.code ?? null, message: String(e?.message ?? e) } });
  }
  let stopped = false;
  let window = { start: now(), n: 0 };
  socket.on('message', (msg, rinfo) => {
    if (stopped) return;
    const f = parseFrame(new Uint8Array(msg));
    if (!f || (f.service !== SERVICE.SEARCH_REQUEST && f.service !== SERVICE.SEARCH_REQUEST_EXTENDED)) return;
    const t = now();
    if (t - window.start >= 1000) window = { start: t, n: 0 };
    if (++window.n > maxPerSecond) return;
    for (const ep of endpoints()) { try { ep.answerSearch(msg, rinfo); } catch { } }
  });
  return {
    ...info, joined: true,
    async stop() {
      if (stopped) return;
      stopped = true;
      try { socket.dropMembership(group, address); } catch { }
      await new Promise((resolve) => { try { socket.close(resolve); } catch { resolve(); } });
    },
  };
}
