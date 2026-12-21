import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { ask, createDialog, messageBlocks } from '../../shared/ui/dialog.js';
import { loadingBox } from '../../shared/ui/loading-box.js';
import { saveBlob } from '../../shared/ui/save-blob.js';
import { signHintShown, setSignHintShown } from './sign-hint.js';

const SIGN_WHY = { unsupported: N_('Die Produktdatei kann nicht signiert werden. Voraussetzung ist die Desktopversion des Gerätemanagers unter Windows sowie eine originale ETS inkl. gültiger Lizenz.'), 'no-ets': N_('Die Produktdatei kann nicht signiert werden, weil auf diesem Rechner keine passende ETS gefunden wurde. Voraussetzung ist eine originale ETS inkl. gültiger Lizenz.'), failed: N_('Die Produktdatei konnte nicht signiert werden. Voraussetzung ist eine originale ETS inkl. gültiger Lizenz.') };

export function createKnxprodExport({ store, onError = () => {}, setStatus = () => {}, isAlive = () => true, signal = new AbortController().signal }) {
  async function guard(fn) { try { return await fn(); } catch (e) { if (isAlive()) onError(e); return null; } }

  async function signing(ref) {
    const ctl = new AbortController();
    let finished = false;
    const wait = createDialog(document.body, {
      title: t('Produktdatei wird signiert …'), kind: 'info', icon: 'information-outline', text: '',
      content: loadingBox(t('Die ETS signiert die Produktdatei. Das kann einen Moment dauern.'), true),
      buttons: [{ label: t('Abbrechen'), value: 'cancel', cancel: true }],
    });
    wait.result.then(() => { if (!finished) ctl.abort(); });
    const close = () => wait.destroy();
    signal.addEventListener('abort', close, { once: true });
    try {
      return await store.knxprodExport({ ...ref, sign: true, signal: ctl.signal });
    } catch (e) {
      if (!ctl.signal.aborted && isAlive()) onError(e);
      return null;
    } finally {
      finished = true;
      signal.removeEventListener('abort', close);
      wait.destroy();
    }
  }

  async function exportKnxprod(ref, fileName) {
    const sign = await guard(() => store.knxprodSign());
    if (!sign) return;
    const unsignedOk = async (why, error = null) => {
      if (!signHintShown()) return true;
      const r = await ask(t(SIGN_WHY[why] ?? SIGN_WHY.unsupported), {
        title: t('Produktdatei kann nicht signiert werden'), kind: 'warning', icon: 'alert-outline',
        buttons: [{ label: t('Unsigniert herunterladen'), value: true, primary: true }, { label: t('Abbrechen'), value: false }],
        check: { label: t('Diesen Dialog erneut anzeigen'), checked: true },
        ...(error?.params?.reason ? { content: messageBlocks([t('Ursache: {reason}', { reason: error.params.reason })]) } : {}),
      });
      if (r.value && !r.checked) setSignHintShown(false);
      return r.value;
    };
    if (!sign.available && (!(await unsignedOk(sign.reason)) || !isAlive())) return;
    const out = sign.available ? await signing(ref) : await guard(() => store.knxprodExport(ref));
    if (!out || !isAlive()) return;
    if (sign.available && out.sign !== 'signed' && (!(await unsignedOk(out.sign ?? 'failed', out.sign === 'failed' ? out.signError : null)) || !isAlive())) return;
    saveBlob(out.blob, out.name ?? `${String(fileName ?? '').replace(/\.zip$/i, '')}${out.sign === 'signed' ? '' : '.nosign'}.knxprod`);
    for (const w of out.warnings ?? []) setStatus(t(w.text, w.params ?? undefined), 'hint');
  }

  return { exportKnxprod };
}
