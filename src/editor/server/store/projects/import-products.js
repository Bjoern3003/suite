import { isListFile, MASTER_NAME } from './product-folder.js';
import { productKey } from './product-index.js';
import { productsAt } from './product-store.js';

export function stageFolders({ dir, box, writesAt }) {
  const entries = new Map();
  const lists = new Map();
  const placed = new Set();
  const dropped = new Set();
  const products = productsAt(dir, { entryOf: (pid) => entries.get(pid) ?? null, box });
  const writes = writesAt(dir).fill();
  const makerOf = (name) => name.slice(0, 6);

  function removeDropped() {
    const kept = new Set();
    const makers = new Set();
    for (const [pid, e] of entries) if (!dropped.has(pid)) { e.files.forEach((n) => kept.add(n)); makers.add(e.manufacturerId); }
    for (const m of makers) for (const n of lists.get(m) ?? []) kept.add(n);
    const gone = [...placed].filter((n) => !kept.has(n));
    for (const n of gone) writes.remove(n);
  }
  return {
    products,
    writer: {
      async addProduct({ appId, files, pause = async () => {} }) {
        const pid = productKey(appId);
        const entry = { id: pid, manufacturerId: makerOf(appId), apps: [{ id: appId }], files: [] };
        const refused = new Set();
        for (const f of files) {
          if (f.name === MASTER_NAME) continue;
          if (!placed.has(f.name)) {
            if (!writes.fits(f.name)) { refused.add(f.from); continue; }
            writes.put(f.name, { raw: f.raw(), cp437: f.cp437 });
            placed.add(f.name);
            await pause();
          }
          if (isListFile(f.name)) { const m = makerOf(f.name); lists.set(m, (lists.get(m) ?? new Set()).add(f.name)); } else entry.files.push(f.name);
        }
        if (!lists.get(entry.manufacturerId)?.has(`${entry.manufacturerId}/Hardware.xml`)) entry.noHardware = true;
        entries.set(pid, entry);
        return refused;
      },
      signed: (m, sig, files) => writes.signature(m, sig, files),
      readProduct(pid, appId) {
        const [one] = products.appZips(pid, products.appFilesOf(pid, appId) ?? []);
        return one?.buffer ?? products.bytes(pid);
      },
      dropProduct(pid) { dropped.add(pid); },
    },
    finish(apps) {
      removeDropped();
      return products.list(apps);
    },
    sync: (opts) => writes.sync(opts),
  };
}
