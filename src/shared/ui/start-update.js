import { createUpdateClient } from '../core/update-client.js';
import { createUpdateStatus } from './update-status.js';
import { createUpdateAction } from './update-action.js';
import { openUpdateDialog } from './update-dialog.js';

export function wireStartUpdate({ doc = document, fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  const foot = doc.querySelector('.start-foot');
  if (!foot) return null;
  const client = createUpdateClient((method, sub) => fetchImpl(`_update${sub}`, { method, cache: 'no-store', credentials: 'same-origin' }));
  const status = createUpdateStatus(client);
  let dialog = null;
  const action = createUpdateAction(status, { onOpen: () => { if (!dialog) dialog = openUpdateDialog(status, { host: doc.body, onClose: () => { dialog = null; } }); } });
  foot.append(action.el);
  status.load().catch(() => {});
  return { status, destroy() { dialog?.destroy(); action.destroy(); status.destroy(); } };
}
