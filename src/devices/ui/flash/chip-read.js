import { createDialogFrame } from '../../../shared/ui/dialog-frame.js';
import { ask as askDialog } from '../../../shared/ui/dialog.js';
import { el } from '../../../shared/ui/dom.js';
import { t } from '../../../shared/ui/i18n.js';
import { notify as notifyDialog } from '../dialog-kit.js';
import { errorText as apiErrorText } from '../labels.js';
import { progressView, errorText } from './flash-model.js';
import { readEspInfoViaWebSerial } from './esp-flash.js';

export async function readChipInfo({ store, way, beforeRead = async () => {}, ask = askDialog, notify = notifyDialog, readWeb = readEspInfoViaWebSerial, host = document.body } = {}) {
  const go = await ask(t('Das Gerät startet dafür in den Bootloader und danach neu. Es ist dabei einige Sekunden nicht erreichbar (KNX und Netzwerk).'),
    { title: t('Gerätedaten lesen'), kind: 'warning', icon: 'chip', buttons: [{ label: t('Lesen'), value: true }, { label: t('Abbrechen'), value: false, primary: true }] });
  if (!go) return null;

  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Gerätedaten lesen'), icon: 'chip', closable: false, enterSubmits: false });
  const fill = el('div', 'import-bar-fill');
  const phase = el('p', 'flash-info', { 'data-role': 'phase' });
  frame.body.append(el('div', 'import-progress', { 'data-role': 'progress' }, el('div', 'import-bar', {}, fill)), phase);
  const paint = (ev) => { const v = progressView('esp', ev ?? { phase: 'reset' }); fill.style.width = `${Math.round((v.fraction ?? 0) * 100)}%`; phase.textContent = v.text; };
  paint({ phase: 'reset' });
  const abort = new AbortController();
  let jobId = null;
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', 'data-action': 'cancel', text: t('Abbrechen') });
  cancel.addEventListener('click', () => { abort.abort(); if (jobId) store.flashCancel(jobId).catch(() => {}); });
  frame.setButtons([cancel]);
  frame.setLocked(true);
  frame.open(host);
  store.setFlashing?.(true);
  let off = () => {};
  const finish = async (res) => {
    off();
    store.setFlashing?.(false);
    frame.setLocked(false);
    frame.close();
    if (!res.ok) await notify(res.text ?? errorText('esp', res.error), { title: t('Fehler'), kind: 'error' });
    return res;
  };
  try {
    if (way.local) {
      const done = new Promise((resolve) => {
        let runNo = null;
        const apply = (ev) => {
          if (!ev || ev.id !== jobId || ev.run !== runNo) return;
          if (ev.running === false) resolve(ev.ok === true ? { ok: true } : { ok: false, error: ev.error ?? 'internal' });
          else paint(ev);
        };
        off = store.on((e) => {
          if (e.kind === 'flash') apply(e.event);
          else if (e.kind === 'loaded' && jobId) {
            const cur = store.state.flash.get(jobId);
            if (!cur || cur.run !== runNo) resolve({ ok: false, error: 'internal', text: t('Verbindung zum Programm verloren') });
            else apply(cur);
          }
        });
        store.flashEspInfo({ path: way.path, ident: way.ident?.text }).then((r) => {
          jobId = r?.id ?? null; runNo = r?.run ?? null;
          if (abort.signal.aborted && jobId) store.flashCancel(jobId).catch(() => {});
          apply(store.state.flash.get(jobId));
        }, (e) => resolve({ ok: false, error: e?.code ?? 'internal', text: e?.status ? apiErrorText(e) : null }));
      });
      return await finish(await done);
    }
    await beforeRead(way);
    let granted;
    if (way.granted) {
      granted = store.portOfUsb?.(way.usbId) ?? null;
      if (!granted) throw Object.assign(new Error('port-not-found'), { code: 'port-not-found' });
    }
    const ident = way.ident ? { vendorId: way.ident.vendorId, productId: way.ident.productId, serialNumber: way.ident.serialNumber } : undefined;
    let r;
    try { r = await readWeb({ portName: way.portName ?? undefined, port: granted ?? undefined, ident, signal: abort.signal, onProgress: (p) => paint(p) }); } finally { if (way.usbId) store.releasedUsb?.(way.usbId); }
    if (way.usbId) store.noteWebChip?.(way.usbId, r.info);
    try { await store.reportEspInfo(r.info, way.comName ?? null); } catch (e) { return await finish({ ok: false, error: e?.code ?? 'internal', text: apiErrorText(e) }); }
    return await finish({ ok: true, info: r.info });
  } catch (e) {
    return finish({ ok: false, error: e?.code ?? 'internal' });
  }
}
