import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { MASTER_MAX_BYTES } from '../../../shared/core/knxproj-master.js';

export function adoptMasterBytes(masterSource, data, { log = (m) => console.warn(m) } = {}) {
  try {
    const r = masterSource.adopt(data);
    if (r.error) log(`Master aus der Datei nicht übernommen: ${r.error}`);
    else if (r.adopted) log(`Master für Schema ${r.schema}, Version ${r.version} aus der Datei in den Zwischenspeicher übernommen.`);
    return r;
  } catch (e) {
    log(`Master aus der Datei nicht übernommen: ${String(e?.message ?? e).slice(0, 120)}`);
    return { adopted: false, error: String(e?.message ?? e).slice(0, 120) };
  }
}

export function adoptKnxprodMaster(masterSource, buffer, { log = (m) => console.warn(m) } = {}) {
  try {
    const entry = new AdmZip(buffer).getEntries().find((x) => !x.isDirectory && /(^|\/)knx_master\.xml$/i.test(x.entryName));
    if (!entry || entry.header.size > MASTER_MAX_BYTES) return { adopted: false };
    return adoptMasterBytes(masterSource, entry.getData(), { log });
  } catch (e) {
    log(`Master aus der knxprod nicht übernommen: ${String(e?.message ?? e).slice(0, 120)}`);
    return { adopted: false, error: String(e?.message ?? e).slice(0, 120) };
  }
}
