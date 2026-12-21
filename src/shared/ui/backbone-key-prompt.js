import { createBackboneKeyDialog } from './backbone-key-dialog.js';
import { t } from './i18n.js';

export const ROUTING_KEY_MISSING = 'routingKeyMissing';
export const backboneProblemText = () => t('Der Router hat den Backbone Key nicht angenommen.');

const shared = { running: null, dialog: null };

async function run({ api, missing, unconfirmed, unlockProject, host }) {
  const session = api?.diagnostics?.routingSecureSession;
  if (!session) return 'none';
  if (missing?.reason === 'projectLocked' && missing.project?.id && typeof unlockProject === 'function') {
    let ok = false;
    try { ok = !!(await unlockProject(missing.project.id, {})); } catch { ok = false; }
    if (ok) return 'unlocked';
  }
  const card = missing?.card ?? unconfirmed?.card ?? '';
  const dlg = createBackboneKeyDialog(host ?? document.body, {
    cardText: card, keyring: missing?.keyring ?? null, problem: unconfirmed ? backboneProblemText() : null,
    onSubmit: async (values) => {
      try {
        await session.put({ ...(values.knxkeys !== undefined ? { knxkeys: values.knxkeys, password: values.password } : { key: values.key }),
          ...(values.remember && { remember: true, ...(values.keyringPassword !== undefined && { keyringPassword: values.keyringPassword }) }) });
        return null;
      } catch (e) {
        if (e?.status === 400 || e?.status === 403) return e.message;
        throw e;
      }
    },
  });
  shared.dialog = dlg;
  const ok = await dlg.result;
  shared.dialog = null;
  return ok ? 'saved' : 'cancelled';
}

export function askBackboneKey(o = {}) {
  if (!shared.running) shared.running = run(o).catch(() => 'none').finally(() => { shared.running = null; });
  return shared.running;
}

export function closeBackboneKeyPrompt() { shared.dialog?.destroy(); shared.dialog = null; }

export async function handleBackboneKeyError({ api, retry, unlockProject = null, host = null } = {}) {
  let st = null;
  try { st = await api?.diagnostics?.state?.(); } catch { st = null; }
  const missing = st?.routingKeyMissing ?? null;
  const unconfirmed = st?.routingKeyUnconfirmed ?? null;
  if (!missing && !unconfirmed && !shared.running) return false;
  const outcome = await askBackboneKey({ api, missing, unconfirmed, unlockProject, host });
  if (outcome === 'saved' || outcome === 'unlocked') await retry?.();
  return outcome !== 'none';
}
