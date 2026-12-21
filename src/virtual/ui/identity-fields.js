import { t } from './bridge/editor-ui.mjs';
import { fdskText, noSerialText } from './labels.js';

const strip = (text) => String(text ?? '').replace(/[\s:_-]/g, '').toUpperCase();
export const serialHex = (text) => { const s = strip(text); return /^[0-9A-F]{12}$/.test(s) ? s : null; };
export const fdskHex = (text) => { const s = strip(text); return /^[0-9A-F]{32}$/.test(s) ? s : null; };

export const serialFormatHint = () => t('Die Seriennummer muss aus 12 Hexziffern bestehen (z. B. 00FA:AF120001).');
export const fdskFormatHint = () => t('Der FDSK muss aus 32 Hexziffern bestehen (z. B. 0713 DD5D FF0F AA64 9179 B0D6 6B46 CF57).');

export function identityProblem(values, { hasSerial = true, secure = false } = {}) {
  if (hasSerial && String(values.serial ?? '').trim() !== '' && !serialHex(values.serial)) return serialFormatHint();
  if (hasSerial && secure && String(values.fdsk ?? '').trim() !== '' && !fdskHex(values.fdsk)) return fdskFormatHint();
  return '';
}

const SERIAL_PLACEHOLDER = () => t('leer: Standard aus der Adresse (00FA:0BBLLGGG)');
const FDSK_PLACEHOLDER = () => t('leer: aus der Seriennummer abgeleitet');
const FDSK_NONE = () => t('nur bei Produkten mit KNX Secure');

export function identityFields(start = {}) {
  return [
    { key: 'serial', label: t('Seriennummer'), value: start.serial ?? '', placeholder: SERIAL_PLACEHOLDER(), serial: true },
    { key: 'fdsk', label: t('FDSK'), value: start.fdsk ?? '', placeholder: FDSK_PLACEHOLDER() },
  ];
}

export function wireIdentity({ root, api, context }) {
  const serial = root.querySelector('[data-key="serial"]');
  const fdsk = root.querySelector('[data-key="fdsk"]');
  let suggestedSerial = '';
  let suggestedFdsk = '';
  let run = 0;
  const untouched = (input, suggested) => input.value.trim() === '' || input.value === suggested;
  const fill = (input, text) => { if (input.value !== text) input.value = text; };

  function lock() {
    const c = context();
    serial.disabled = !c.hasSerial;
    serial.placeholder = c.hasSerial ? SERIAL_PLACEHOLDER() : noSerialText();
    fdsk.disabled = !c.hasSerial || !c.secure;
    fdsk.placeholder = c.hasSerial && !c.secure ? FDSK_NONE() : FDSK_PLACEHOLDER();
    if (!c.hasSerial) { suggestedSerial = ''; fill(serial, ''); }
    if (!c.hasSerial || !c.secure) { suggestedFdsk = ''; fill(fdsk, ''); }
    return c;
  }

  async function refreshFdsk() {
    const c = context();
    if (!c.hasSerial || !c.secure) return;
    const sn = serialHex(serial.value);
    const mine = ++run;
    try {
      const r = sn ? await api.suggestion({ serial: sn }) : null;
      if (mine !== run) return;
      const text = r?.fdsk ? fdskText(r.fdsk) : '';
      if (untouched(fdsk, suggestedFdsk)) { suggestedFdsk = text; fill(fdsk, text); }
    } catch { }
  }

  async function refresh() {
    const c = lock();
    if (!c.hasSerial) return;
    const mine = ++run;
    if (untouched(serial, suggestedSerial)) {
      try {
        const r = await api.suggestion({ line: c.line ?? undefined, ia: c.ia ?? undefined, product: c.product ?? undefined, mask: c.mask ?? undefined, style: c.style ?? undefined });
        if (mine !== run) return;
        if (r?.serialText && untouched(serial, suggestedSerial)) { suggestedSerial = r.serialText; fill(serial, r.serialText); }
      } catch { }
    }
    await refreshFdsk();
  }

  serial.addEventListener('input', () => refreshFdsk());
  return { refresh, refreshFdsk };
}
