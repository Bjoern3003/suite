
export const DOA_HEX_LENGTH = 12;
const DOA_MAX = (1n << 48n) - 1n;
const DOA_MIN = 1n << 32n;
const HEX12 = /^[0-9A-F]{12}$/;

export function parseDoa(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(':', '').replace(/\s+/g, '').toUpperCase();
  return HEX12.test(t) ? t : null;
}

export function formatDoa(doa) {
  const h = parseDoa(String(doa ?? ''));
  return h ? `${h.slice(0, 4)}:${h.slice(4)}` : '';
}

export function isValidDoa(doa) {
  const h = parseDoa(String(doa ?? ''));
  return !!h && BigInt(`0x${h}`) >= DOA_MIN && h !== 'F'.repeat(DOA_HEX_LENGTH);
}

export function newDoa(rng = Math.random) {
  for (;;) {
    let out = '00FA';
    for (let i = 0; i < 4; i++) out += Math.min(255, Math.floor(rng() * 256)).toString(16).padStart(2, '0').toUpperCase();
    if (isValidDoa(out)) return out;
  }
}

export function isDoaTooSmall(doa) {
  const h = parseDoa(String(doa ?? ''));
  return !!h && BigInt(`0x${h}`) < DOA_MIN;
}

export function newUniqueDoa(taken, rng = Math.random, tries = 100) {
  for (let i = 0; i < tries; i++) {
    const d = newDoa(rng);
    if (!taken?.has(d)) return d;
  }
  return null;
}

const isRfElement = (x) => String(x?.medium ?? '').toUpperCase() === 'RF';

function collectDoas(topology, except, sublines) {
  const out = new Set();
  const add = (x) => { const d = x !== except && isRfElement(x) ? parseDoa(String(x.domainAddress ?? '')) : null; if (d) out.add(d); };
  for (const a of topology?.areas ?? []) {
    add(a);
    for (const l of a.lines ?? []) { if (sublines || !isRfElement(a)) add(l); for (const g of l.segments ?? []) add(g); }
  }
  return out;
}

export const takenDoas = (topology, except = null) => collectDoas(topology, except, true);

export function doaRuleViolation(topology, target, doa, area = null, medium = target?.medium) {
  const h = parseDoa(String(doa ?? ''));
  if (!h) return null;
  if (area && isRfElement(area) && isRfElement({ medium }) && target !== area) {
    const main = parseDoa(String(area.domainAddress ?? ''));
    return main && main !== h ? { reason: 'subline', main } : null;
  }
  const taken = collectDoas(topology, target, false);
  return taken.has(h) ? { reason: 'taken' } : null;
}

export function secureRng() {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}

export function doaFromXml(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,20}$/.test(t)) return null;
  const n = BigInt(t);
  return n > DOA_MAX ? null : n.toString(16).toUpperCase().padStart(DOA_HEX_LENGTH, '0');
}

export function doaToXml(doa) {
  const h = parseDoa(String(doa ?? ''));
  return h ? BigInt(`0x${h}`).toString() : null;
}
