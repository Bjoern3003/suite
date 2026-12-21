import { N_, iaText } from '../bridge/editor-core.mjs';
import { parseIa } from '../bus/addresses.mjs';
import { doaBytes } from '../bus/rf-frame.mjs';
import { RF_APDU_MAX } from '../device/profiles.mjs';

export const RF_INTERFACE_MASK = 0x2311;
export const RF_INTERFACE_APDU = RF_APDU_MAX;
export const RF_INTERFACE_TUNNELS = 1;
export const RF_INTERFACE_KIND = 'interface';

const hex = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

export function rfInterfaceTunnelIas(ia, n, taken = new Set()) {
  const base = ia & 0xff00;
  const order = [...Array.from({ length: 15 }, (_, i) => 241 + i), ...Array.from({ length: 240 }, (_, i) => 240 - i)];
  const out = [];
  for (const d of order) {
    if (out.length >= n) break;
    const x = base | d;
    if (d !== 0 && !taken.has(x)) out.push(x);
  }
  return out;
}

export function checkRfInterfaces(config, { e, lineKnown, segmentsOf, takeIa }) {
  const lineById = new Map(config.lines.map((l) => [l.id, l]));
  config.interfaces.forEach((x, i) => {
    const path = `interfaces[${i}]`;
    x.doa = null;
    x.bus = x.segment ? `${x.line}#${x.segment}` : x.line;
    if (x.maxApdu > RF_INTERFACE_APDU) e(`${path}.maxApdu`, N_('Die Maske {mask} kann höchstens die APDU-Länge {max}, nicht {value}'), { mask: '2311', max: RF_INTERFACE_APDU, value: x.maxApdu });
    if (!lineKnown(`${path}.line`, x.line)) return;
    const count = segmentsOf(x.line);
    if (x.segment >= count) { e(`${path}.segment`, N_('Die Linie {line} hat nur {count} Segmente: Segment {segment} gibt es nicht'), { line: x.line, count, segment: x.segment }); return; }
    const l = lineById.get(x.line);
    const where = `${path}.${x.segment ? 'segment' : 'line'}`;
    if (/^\d+\.0$/.test(x.line) || l?.media?.[x.segment] !== 'RF') { e(where, N_('Ein RF-Gerät (Maske {mask}) gehört auf eine RF-Linie bzw. ein RF-Segment, nicht auf den TP-Bus {bus}'), { mask: '2311', bus: x.bus }); return; }
    const domain = l.domains?.[x.segment] ?? null;
    if (domain === null) e(where, N_('Die RF-Schnittstelle {ia} braucht die Domänenadresse ihres RF-Busses {bus} („domain“ der Linie): die ETS6 setzt sie über den Tunnel nicht'), { ia: iaText(x.ia), bus: x.bus });
    x.doa = domain;
    if ((x.ia & 0xff) === 0) e(`${path}.ia`, N_('Die Teilnehmeradresse 0 ist den Kopplern vorbehalten: {ia}'), { ia: iaText(x.ia) });
    else if (`${x.ia >> 12}.${(x.ia >> 8) & 15}` !== x.line) e(`${path}.ia`, N_('Die Adresse {ia} gehört nicht zur Linie {line} (erwartet {line}.n)'), { ia: iaText(x.ia), line: x.line });
    takeIa(x.ia, `${path}.ia`);
  });
}

export class RfInterfaceStateError extends Error {
  constructor(text, params = {}) {
    super(Object.entries(params).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, String(v)), text));
    this.name = 'RfInterfaceStateError';
    this.text = text;
    this.params = params;
  }
}
export const RF_STATE_TEXT = Object.freeze({
  kind: N_('Zustand der RF-Schnittstelle {serial} ({id}) verworfen: der Eintrag ist kein Zustand einer RF-Schnittstelle'),
  invalid: N_('Zustand der RF-Schnittstelle {serial} ({id}) verworfen: ungültige Werte'),
  ia: N_('Zustand der RF-Schnittstelle {serial} ({id}) verworfen: die Adresse {ia} liegt nicht auf ihrer Linie {line}'),
  tunnels: N_('Zustand der RF-Schnittstelle {serial} ({id}) verworfen: die Tunneladressen passen nicht zur Config ({count} Tunnel auf der Linie {line})'),
});

const lineText = (ia) => `${ia >> 12}.${(ia >> 8) & 15}`;
function iaOf(v) {
  if (Number.isInteger(v) && v >= 0 && v <= 0xffff) return v;
  if (typeof v === 'string') { try { return parseIa(v); } catch { return null; } }
  return null;
}

export function createRfInterface(entry) {
  const start = { doa: doaBytes(entry.doa ?? null), ia: entry.ia, tunnelIas: [...(entry.tunnelIas ?? [])] };
  const cur = { doa: Uint8Array.from(start.doa), ia: start.ia, serverIa: null, tunnelIas: [...start.tunnelIas] };
  const written = new Set();
  const listeners = new Set();
  const touch = (field) => { written.add(field); for (const fn of [...listeners]) { try { fn(); } catch { } } };
  const serial = entry.serial;
  return {
    id: entry.id, entry, serial, kind: 'rf',
    cell: entry.cells ?? null,
    serialBytes: Uint8Array.from({ length: 6 }, (_, i) => parseInt(String(serial ?? '').slice(i * 2, i * 2 + 2) || '0', 16)),
    doa: () => cur.doa,
    setDoa(b) {
      const v = Uint8Array.from(b ?? []);
      if (v.length !== 6 || v.every((x) => x === 0)) throw new RangeError('RF-Schnittstelle: ungültige Domänenadresse');
      cur.doa = v;
      touch('doa');
    },
    ia: () => cur.ia,
    setIa(n) { cur.ia = n & 0xffff; touch('ia'); },
    serverIa: () => cur.serverIa ?? cur.ia,
    setServerIa(n) { cur.serverIa = n & 0xffff; touch('serverIa'); },
    tunnelIas: () => cur.tunnelIas,
    setTunnelIas(list) { cur.tunnelIas = list.map((n) => n & 0xffff); touch('tunnels'); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    persist() {
      const out = {};
      if (written.has('doa') && hex(cur.doa) !== hex(start.doa)) out.doa = hex(cur.doa);
      if (written.has('ia') && cur.ia !== start.ia) out.ia = iaText(cur.ia);
      if (written.has('serverIa') && cur.serverIa !== null) out.serverIa = iaText(cur.serverIa);
      if (written.has('tunnels') && cur.tunnelIas.join() !== start.tunnelIas.join()) out.tunnels = cur.tunnelIas.map(iaText);
      return Object.keys(out).length ? out : null;
    },
    restore(rec) {
      const bad = (key, params = {}) => new RfInterfaceStateError(RF_STATE_TEXT[key], params);
      if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) throw bad('invalid');
      const next = {};
      if (rec.doa !== undefined) {
        if (!/^[0-9a-f]{12}$/i.test(String(rec.doa)) || /^0{12}$/.test(String(rec.doa))) throw bad('invalid');
        next.doa = doaBytes(String(rec.doa));
      }
      if (rec.ia !== undefined) {
        const ia = iaOf(rec.ia);
        if (ia === null) throw bad('invalid');
        if (lineText(ia) !== entry.line || (ia & 0xff) === 0) throw bad('ia', { ia: iaText(ia), line: entry.line });
        next.ia = ia;
      }
      if (rec.serverIa !== undefined && rec.serverIa !== null) {
        const ia = iaOf(rec.serverIa);
        if (ia === null) throw bad('invalid');
        next.serverIa = ia;
      }
      if (rec.tunnels !== undefined) {
        const list = Array.isArray(rec.tunnels) ? rec.tunnels.map(iaOf) : null;
        if (!list || list.includes(null)) throw bad('invalid');
        if (list.length !== start.tunnelIas.length || list.some((ia) => lineText(ia) !== entry.line || (ia & 0xff) === 0)) throw bad('tunnels', { count: start.tunnelIas.length, line: entry.line });
        next.tunnelIas = list;
      }
      Object.assign(cur, next);
      for (const k of Object.keys(next)) written.add(k === 'tunnelIas' ? 'tunnels' : k);
    },
    snapshot: () => ({ id: entry.id, kind: 'rf', serial, line: entry.line, segment: entry.segment, bus: entry.bus, ia: cur.ia, iaText: iaText(cur.ia), serverIa: cur.serverIa ?? cur.ia, doa: hex(cur.doa), tunnelIas: [...cur.tunnelIas], name: entry.name ?? null }),
  };
}
