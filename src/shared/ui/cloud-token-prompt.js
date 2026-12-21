import { createCloudTokenDialog } from './cloud-token-dialog.js';
import { cloudSerialOf } from '../core/cloud-connect.js';
import { t } from './i18n.js';

export const isCloudTokenCode = (code) => code === 'cloudToken' || code === 'cloudTokenRejected';

const shared = { running: null };

async function deviceOf(api, project) {
  let conn = null;
  try { conn = await api?.diagnostics?.projectConnection?.get(project); } catch { return null; }
  const list = Array.isArray(conn?.cloud) ? conn.cloud : [];
  const bySerial = (s) => (s ? list.find((c) => String(c.serial ?? '').toUpperCase() === s) : null);
  const bare = list.filter((c) => !c.token);
  return bySerial(cloudSerialOf(conn?.active)) ?? bySerial(cloudSerialOf(conn?.chosen)) ?? (list.length === 1 ? list[0] : null) ?? (bare.length === 1 ? bare[0] : null);
}

async function run({ api, project, code, host }) {
  const put = api?.diagnostics?.cloudToken?.set;
  if (!put || !project) return 'none';
  const dev = await deviceOf(api, project);
  const serial = dev?.serial ? String(dev.serial).toUpperCase() : null;
  if (!serial) return 'none';
  const dlg = createCloudTokenDialog(host ?? document.body, {
    deviceText: dev.name || dev.individualAddress || serial, rejected: code === 'cloudTokenRejected',
    onSubmit: async (token) => {
      try { await put(project, serial, token); return null; } catch (e) {
        if (e?.status === 400 || e?.status === 404) return e.message || t('Ungültiges Zugangs-Token (1 bis {max} sichtbare Zeichen ohne Leerzeichen).', { max: 1024 });
        throw e;
      }
    },
  });
  return (await dlg.result) ? 'saved' : 'cancelled';
}

export function askCloudToken(o = {}) {
  if (!shared.running) shared.running = run(o).catch(() => 'none').finally(() => { shared.running = null; });
  return shared.running;
}
