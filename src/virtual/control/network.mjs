import os from 'node:os';
import { N_ } from '../bridge/editor-core.mjs';
import { ControlError } from './control-error.mjs';

const prefixOf = (mask) => String(mask ?? '').split('.').reduce((n, p) => n + (Number(p) >>> 0).toString(2).replace(/0/g, '').length, 0);
const LOOPBACK = '127.0.0.1';
export const VIRTUAL_NAME = /vethernet \(default switch\)|vethernet \(wsl|dockernat|docker|virtualbox|vbox|vmnet[18]\b|^veth[0-9]|virbr|^br-|tailscale|zerotier|^zt|wireguard|\btap\b|^tun\d|^utun|bluetooth|vpn|npcap|loopback/i;

export function autoCard(cards) {
  return (cards ?? []).find((c) => !c.internal && c.usable !== false && !/^169\.254\./.test(c.address) && !VIRTUAL_NAME.test(c.name)) ?? null;
}

export function listInterfaces({ networkInterfaces = () => os.networkInterfaces() } = {}) {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces() ?? {})) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      const internal = !!a.internal;
      out.push({
        name, address: a.address, netmask: a.netmask, prefix: prefixOf(a.netmask), mac: a.mac && a.mac !== '00:00:00:00:00:00' ? a.mac.toUpperCase() : null,
        internal, usable: !internal, ...(internal ? { reason: 'loopback' } : {}),
      });
    }
  }
  return out;
}

export function resolveCard(selected, cards) {
  if (!selected) return null;
  return cards.find((c) => c.address === selected.address && (!selected.name || c.name === selected.name))
    ?? cards.find((c) => c.address === selected.address)
    ?? (selected.name ? cards.find((c) => c.name === selected.name && !c.internal) : null) ?? null;
}

export function createNetwork({ plant, settings, networkInterfaces, override = null, start: startIn = null } = {}) {
  let start = startIn;
  let startBefore = null;
  let searchBefore = null;
  const cards = () => listInterfaces({ networkInterfaces });
  const sim = () => plant?.sim ?? null;
  const canRebind = () => typeof sim()?.rebindAll === 'function';

  function state() {
    const list = cards();
    const selected = settings?.get().network ?? null;
    const card = resolveCard(selected, list);
    const s = sim();
    const search = s?.search ?? { joined: false, reason: 'off' };
    return {
      interfaces: list, selected, card, auto: autoCard(list), missing: !!selected && !card, overridden: !!override, start: start ? { interface: start.interface, found: start.found } : null,
      current: { host: s?.routers?.[0]?.host ?? s?.host ?? null, advertise: s?.routers?.[0]?.advertise ?? s?.advertise ?? null, multicast: !!search.joined, search: { joined: !!search.joined, reason: search.reason ?? null, error: search.error ?? null } },
      canRebind: canRebind(),
    };
  }

  async function use(selected) {
    startBefore = null;
    if (override) return { applied: false, disconnected: 0, overridden: true };
    if (!canRebind()) return { applied: false, disconnected: 0 };
    const list = cards();
    const card = selected ? resolveCard(selected, list) : null;
    if (selected && !card) throw new ControlError('networkFailed', N_('Die Netzwerkkarte {name} ({address}) gibt es auf diesem Rechner nicht'), { name: selected.name || '–', address: selected.address }, 409);
    const host = (card ?? autoCard(list))?.address ?? LOOPBACK;
    const s = sim();
    const current = s.routers?.[0]?.host ?? s.host;
    searchBefore = s.searchWanted ?? null;
    const prevStart = start;
    startBefore = start;
    start = null;
    if (current === host) return { applied: false, disconnected: 0 };
    try {
      const r = await s.rebindAll({ host, multicast: !!(card ?? autoCard(list)) && !(card ?? autoCard(list)).internal });
      return { applied: true, disconnected: r.disconnected, ...(r.uncoupled ? { uncoupled: true } : {}), ...(r.coupled ? { coupled: true } : {}) };
    } catch (e) {
      start = prevStart;
      throw new ControlError('networkFailed', N_('Auf der Netzwerkkarte {address} lässt sich nicht binden: {reason}'), { address: host, reason: e?.code ? `${e.code}` : e?.message ?? String(e) }, 409);
    }
  }

  async function restore({ host, multicast } = {}) {
    if (startBefore) { start = startBefore; startBefore = null; }
    if (!canRebind() || !host) return { applied: false, disconnected: 0 };
    const r = await sim().rebindAll({ host, multicast: sim().enabled === false && searchBefore !== null ? searchBefore : !!multicast });
    return { applied: true, disconnected: r.disconnected };
  }

  return { interfaces: cards, state, use, restore };
}
