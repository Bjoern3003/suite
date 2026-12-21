import { createSecureAccessDialog } from './secure-access-dialog.js';
import { t } from './i18n.js';
import { ROUTING_KEY_MISSING, handleBackboneKeyError } from './backbone-key-prompt.js';
import { isCloudTokenCode, askCloudToken } from './cloud-token-prompt.js';

const CODES = new Set(['secureNoAccess', 'secureLogin', ROUTING_KEY_MISSING]);
export const isSecureAccessCode = (code) => CODES.has(code) || isCloudTokenCode(code);

const shared = { running: null };

async function ask({ api, host, forceWrong }) {
  let notice = {};
  for (;;) {
    const r = await askOnce({ api, host, forceWrong, ...notice });
    if (typeof r === 'string') return r;
    notice = r.notice;
  }
}

async function askOnce({ api, host, forceWrong, keyringWrong = false, keyringNotice = null }) {
  const session = api?.diagnostics?.secureSession;
  if (!session) return 'none';
  let pending = null;
  try { pending = await session.pending(); } catch { return 'none'; }
  if (!pending?.key) return 'none';
  const interfaceText = pending.name ? `„${pending.name}“ (${pending.ip}:${pending.port})` : `${pending.ip}:${pending.port}`;
  const dlg = createSecureAccessDialog(host ?? document.body, { interfaceText, purpose: pending.purpose, wrong: forceWrong || pending.wrong === true, keyring: pending.canRemember === true ? (pending.keyring ?? null) : null, keyringWrong, keyringNotice });
  const got = await dlg.result;
  if (!got) return 'cancelled';
  try {
    await session.put({ key: pending.key, serial: pending.serial, purpose: pending.purpose, user: got.user, password: got.password, authCode: got.authCode, ...(got.remember && { remember: true, ...(got.keyringPassword !== undefined && { keyringPassword: got.keyringPassword }) }) });
  } catch (e) {
    const c = e?.data?.code;
    if (e?.status === 403 && c === 'password') return { notice: { keyringWrong: true } };
    if (e?.status === 403 && c === 'locked') return { notice: { keyringNotice: t('Der Schlüsselbund ist gesperrt – bitte zuerst entsperren.') } };
    if (e?.status === 400 && (c === 'invalid' || c === 'format')) return { notice: { keyringNotice: e.message } };
    throw e;
  }
  return 'saved';
}

export async function handleSecureError({ api, code, retry, host = null, unlockProject = null, project = '' } = {}) {
  if (!isSecureAccessCode(code)) return false;
  if (isCloudTokenCode(code)) {
    const outcome = await askCloudToken({ api, project, code, host });
    if (outcome === 'saved') await retry?.();
    return outcome === 'saved';
  }
  if (code === ROUTING_KEY_MISSING) return handleBackboneKeyError({ api, retry, host, unlockProject });
  if (!shared.running) shared.running = ask({ api, host, forceWrong: code === 'secureLogin' }).finally(() => { shared.running = null; });
  let outcome = 'none';
  try { outcome = await shared.running; } catch { outcome = 'none'; }
  if (outcome === 'saved') await retry?.();
  return outcome !== 'none';
}
