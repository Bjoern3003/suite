import { parseResponse, buildSearchRequestExtended, DIB } from '../../core/knxip.js';

export const SEARCH_DIBS = [DIB.DEVICE_INFO, DIB.SUPP_SVC_FAMILIES, DIB.SECURED_SERVICES, DIB.TUNNELLING_INFO, DIB.EXTENDED_DEVICE_INFO];
const HPAI_TCP = 0x02;

export function extendedSearchBytes() {
  const udp = buildSearchRequestExtended('0.0.0.0', 0, { dibs: SEARCH_DIBS });
  const tcp = Uint8Array.from(udp);
  tcp[7] = HPAI_TCP;
  return { udp, tcp };
}

export async function askFrame({ open, bytes, wanted, ip, port, timeoutMs }) {
  let socket;
  let timer = null;
  try {
    socket = await open();
    socket.on('error', () => {});
    const answered = new Promise((resolve) => {
      socket.on('message', (msg) => {
        const r = parseResponse(new Uint8Array(msg));
        if (r?.service === wanted) resolve(r);
      });
      socket.on('lost', () => resolve(null));
      timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref?.();
    });
    await new Promise((resolve, reject) => { socket.send(Buffer.from(bytes), port, ip, (e) => (e ? reject(e) : resolve())); });
    return await answered;
  } catch { return null; } finally {
    clearTimeout(timer);
    try { socket?.close(); } catch { }
  }
}
