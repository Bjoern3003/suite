
export const RF_TRANSLATE_MAX = 64;
export const RF_TRANSLATE_BASE = 0xe000;
export const RF_BANK_MAX = 0xfff;

const hex = (b) => Array.from(b, (v) => v.toString(16).toUpperCase().padStart(2, '0')).join('');
const toSerial = (v) => {
  if (typeof v === 'string') {
    const h = v.replace(/[\s:_-]/g, '');
    if (!/^[0-9a-f]{12}$/i.test(h)) return null;
    return Uint8Array.from({ length: 6 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  }
  if (v && v.length === 6) return Uint8Array.from(v);
  return null;
};

export const tpGroupOf = (number, index, link) => RF_TRANSLATE_BASE | ((number & 3) << 10) | ((index & 0x3f) << 4) | (link & 0x0f);
export const tpSourceOf = (couplerIa, number, index) => (couplerIa & 0xff00) | ((number & 3) << 6) | (index & 0x3f);
export const splitRfGa = (ga) => ({ bank: (ga >> 4) & RF_BANK_MAX, link: ga & 0x0f });
export const rfGaOf = (bank, link) => ((bank & RF_BANK_MAX) << 4) | (link & 0x0f);

export function createRfTranslation({ number, entries = [], max = RF_TRANSLATE_MAX, touch = () => {} } = {}) {
  if (!Number.isInteger(number) || number < 0 || number > 3) throw new TypeError('Übersetzung: Kopplernummer 0…3 erwartet');
  const num = number;
  const byIndex = new Map();
  const keyOf = (serial, bank) => `${hex(serial)}:${bank}`;
  const byKey = new Map();
  const put = (e) => { byIndex.set(e.index, e); byKey.set(e.key, e.index); };
  const drop = (index) => { const e = byIndex.get(index); if (e) { byIndex.delete(index); byKey.delete(e.key); } };
  for (const x of entries ?? []) {
    const serial = toSerial(x.serial);
    if (!serial || !Number.isInteger(x.bank) || !Number.isInteger(x.index) || x.index < 0 || x.index >= max) continue;
    const key = keyOf(serial, x.bank & RF_BANK_MAX);
    if (byIndex.has(x.index) || byKey.has(key)) continue;
    put({ serial, key, bank: x.bank & RF_BANK_MAX, index: x.index, learned: false });
  }
  const freeIndex = () => { for (let i = 0; i < max; i++) if (!byIndex.has(i)) return i; return null; };

  function indexFor(serial, bank) {
    const key = keyOf(serial, bank);
    if (byKey.has(key)) return byKey.get(key);
    const index = freeIndex();
    if (index === null) return null;
    put({ serial: Uint8Array.from(serial), key, bank, index, learned: true });
    touch();
    return index;
  }

  const inRange = (ga) => (ga & 0xf000) === RF_TRANSLATE_BASE;

  function validLearned(d) {
    if (d === null || typeof d !== 'object' || Array.isArray(d) || !Array.isArray(d.learned)) throw new TypeError('Übersetzungstabelle: ungültige Werte');
    for (const x of d.learned) {
      if (x === null || typeof x !== 'object' || !toSerial(x.serial) || !Number.isInteger(x.bank) || x.bank < 0 || x.bank > RF_BANK_MAX || !Number.isInteger(x.index) || x.index < 0 || x.index >= max) throw new RangeError('Übersetzungstabelle: Eintrag passt nicht');
    }
  }

  return {
    number: num,
    rfToTp({ serial, ga, couplerIa }) {
      const { bank, link } = splitRfGa(ga);
      const index = indexFor(serial, bank);
      if (index === null) return null;
      return { index, src: tpSourceOf(couplerIa, num, index), dst: tpGroupOf(num, index, link) };
    },
    inRange,
    tpToRf(ga) {
      if (!inRange(ga) || ((ga >> 10) & 3) !== num) return null;
      const e = byIndex.get((ga >> 4) & 0x3f);
      return e ? { serial: Uint8Array.from(e.serial), ga: rfGaOf(e.bank, ga & 0x0f) } : null;
    },
    entries: () => [...byIndex.values()].sort((a, b) => a.index - b.index).map((e) => ({ serial: hex(e.serial), bank: e.bank, index: e.index, learned: e.learned })),
    clearLearned() { let any = false; for (const e of [...byIndex.values()]) if (e.learned) { drop(e.index); any = true; } if (any) touch(); },
    exportState: () => ({ learned: [...byIndex.values()].filter((e) => e.learned).sort((a, b) => a.index - b.index).map((e) => ({ serial: hex(e.serial), bank: e.bank, index: e.index })) }),
    restoreState(d, { dryRun = false } = {}) {
      validLearned(d);
      if (dryRun) return;
      for (const e of [...byIndex.values()]) if (e.learned) drop(e.index);
      for (const x of d.learned) {
        const serial = toSerial(x.serial);
        const key = keyOf(serial, x.bank);
        if (byIndex.has(x.index) || byKey.has(key)) continue;
        put({ serial, key, bank: x.bank, index: x.index, learned: true });
      }
    },
  };
}
