import { DATA_BYTES, SymbolFormatError, withCrc } from '../../../core/symbol-format.js';

const decode = (b64) => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

export async function loadLibrary(spec, applicationId) {
  const raw = await spec.library.load();
  const cache = new Map();
  const slotsOf = (generation) => { const v = spec.library.key ? raw[spec.library.key(applicationId, generation)] : raw; return Array.isArray(v) ? v : null; };
  return {
    has: (generation) => !!slotsOf(generation),
    symbol(slot, generation = 1) {
      const slots = slotsOf(generation);
      if (!slots || !Number.isInteger(slot) || slot < 0 || slot >= slots.length) throw new SymbolFormatError('size', `Platz ${slot}`);
      const key = `${generation}:${slot}`;
      let data = cache.get(key);
      if (!data) {
        const bytes = decode(slots[slot]);
        if (bytes.length !== DATA_BYTES) throw new SymbolFormatError('size', 'Bibliothek');
        data = withCrc(bytes);
        cache.set(key, data);
      }
      return data.slice();
    },
  };
}
