import { mergeDevice, buildDescriptionRequestNat, SERVICE, FAMILY, tunnelSlotsState } from '../../../shared/core/knxip.js';
import { askFrame, extendedSearchBytes } from '../../../shared/server/knxip/extended-search.js';
import { openTcpSocket } from '../../../shared/server/knxip/tcp-socket.js';

export const PROBE_TIMING = { probeMs: 1000 };

export function createTunnelProbe({ createUdp, openTcp = openTcpSocket, timing = {} } = {}) {
  const T = { ...PROBE_TIMING, ...timing };
  return async function probe({ ip, port, protocol = null } = {}) {
    if (typeof ip !== 'string' || !ip || !Number.isInteger(port)) return { state: 'unknown', source: null };
    let local = false;
    const openUdp = async () => {
      try {
        const socket = createUdp();
        await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind({ port: 0, address: '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); }); });
        return socket;
      } catch (e) { local = true; throw e; }
    };
    const ask = (open, bytes, wanted) => askFrame({ open, bytes, wanted, ip, port, timeoutMs: T.probeMs });
    const { udp, tcp } = extendedSearchBytes();
    let r = protocol === 'tcp' ? null : await ask(openUdp, udp, SERVICE.SEARCH_RESPONSE_EXTENDED);
    if (!r && protocol !== 'udp') r = await ask(() => openTcp({ ip, port, timing: { connectMs: T.probeMs } }), tcp, SERVICE.SEARCH_RESPONSE_EXTENDED);
    if (r) {
      const dev = mergeDevice(null, r);
      const secured = (dev.secured ?? []).some((f) => f.id === FAMILY.TUNNELLING && f.version > 0);
      return { state: tunnelSlotsState(dev.tunnelling, { secured }), source: 'searchExtended' };
    }
    if (protocol === 'tcp') return { state: 'unreachable', source: null };
    const d = await ask(openUdp, buildDescriptionRequestNat(), SERVICE.DESCRIPTION_RESPONSE);
    return d ? { state: 'unknown', source: 'description' } : { state: local ? 'unknown' : 'unreachable', source: null };
  };
}
