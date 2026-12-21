import { t, ask, messageBox, writeClipboard, createFormDialog } from './bridge/editor-ui.mjs';
import { entryLabel, maxApduFixedHint, errorText, errorDetail, fieldErrors, serialEts, noSerial, noSerialHint, fdskCopyHint } from './labels.js';
import { nextFreeIa, iaParts } from './plant-model.js';
import { createIaNumber, iaNumberValid, iaNumberError } from './ia-number.js';
import { askMove, moveByDrop } from './move-dialog.js';

const YES_NO_SAFE = () => [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }];
const removeHint = (entry) => (entry?.kind !== 'coupler' ? t('Das Gerät aus der Anlage entfernen') : entry.couplerKind === 'ipRouter' ? t('Den IP-Router aus der Anlage entfernen (offene Tunnel werden getrennt)') : t('Den Koppler aus der Anlage entfernen'));

function announceStatus(text) {
  if (typeof document === 'undefined') return;
  let region = document.getElementById('virtual-status');
  if (!region) {
    region = document.createElement('div');
    region.id = 'virtual-status';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    Object.assign(region.style, { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' });
    document.body.append(region);
  }
  region.textContent = '';
  region.textContent = text;
}

async function askIa({ api, store, entry, serial }) {
  const { prefix } = iaParts(entry);
  let number = entry.factory ? String(nextFreeIa(store.state, entry.line) ?? '').split('.').pop() : iaParts(entry).number;
  let error = '';
  for (;;) {
    const dlg = createFormDialog(document.body, {
      title: t('Physikalische Adresse ändern'), icon: 'pencil-outline', okLabel: t('Ändern'), error,
      fields: [{ key: 'ia', label: t('Physikalische Adresse'), value: `${prefix}.${number}` }],
      validate: (v) => (iaNumberValid(String(v.ia).split('.').pop()) ? '' : iaNumberError()),
      note: () => t('Die Adresse wird direkt am Gerät gesetzt, ohne Bus; Seriennummer, Speicher und Ladezustand bleiben.'),
    });
    const hidden = dlg.element.querySelector('[data-key="ia"]');
    const num = createIaNumber({ prefix, value: number, label: t('Physikalische Adresse'), placeholder: '–', onInput: () => sync() });
    const sync = () => {
      hidden.value = `${prefix}.${num.input.value.trim()}`;
      num.invalid(false);
      hidden.dispatchEvent(new Event('input', { bubbles: true }));
    };
    num.input.id = hidden.id;
    hidden.removeAttribute('id');
    hidden.style.display = 'none';
    hidden.after(num.element);
    num.invalid(!!error);
    num.input.addEventListener('input', sync);
    num.input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); hidden.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); } });
    num.input.focus();
    num.input.select();
    const values = await dlg.result;
    if (!values) return null;
    number = String(values.ia).split('.').pop().trim();
    try { return await api.changeIa(serial, `${prefix}.${Number(number)}`); } catch (err) {
      const errors = fieldErrors(err);
      error = errors.length ? errors.map((x) => x.text).join('; ') : errorText(err);
    }
  }
}

async function askMaxApdu({ api, entry, serial }) {
  const max = entry.maxApduMax;
  const text = (v) => (v === null || v === undefined ? '' : String(v));
  let values = { maxApdu: text(entry.maxApduSet) };
  let error = '';
  const parse = (x) => { const s = String(x ?? '').trim(); return s === '' ? null : /^\d+$/.test(s) ? Number(s) : NaN; };
  const bad = (x) => { const n = parse(x); return n !== null && (Number.isNaN(n) || n < 15 || n > max); };
  for (;;) {
    const dlg = createFormDialog(document.body, {
      title: t('APDU'), icon: 'arrow-expand-horizontal', okLabel: t('Ändern'), error,
      fields: [
        { key: 'maxApdu', label: t('APDU'), value: values.maxApdu, placeholder: t('Standard ({max})', { max }) },
      ],
      validate: (v) => (bad(v.maxApdu) ? t('Die APDU muss eine ganze Zahl von 15 bis {max} sein (leer = Standard).', { max }) : ''),
      note: () => t('Die ETS nutzt lange Rahmen (Extended Frames) nur, wenn der ganze Weg sie kann: Schnittstelle, Router und Gerät. Der kleinste Wert gilt. Höchstwert dieser Maske: {max}.', { max }),
    });
    const got = await dlg.result;
    if (!got) return null;
    values = { maxApdu: String(got.maxApdu ?? '') };
    const body = { maxApdu: parse(values.maxApdu) };
    try { return await api.changeMaxApdu(serial, body); } catch (err) {
      const errors = fieldErrors(err);
      error = errors.length ? errors.map((x) => x.text).join('; ') : errorText(err);
    }
  }
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function downloadKnxprodOf({ api, entry, save = saveBlob }) {
  try {
    if (!entry?.productKey) throw new Error(t('Dieses Gerät hat kein Produkt mit mitgelieferter knxprod.'));
    const { blob, name } = await api.downloadKnxprod(entry.productKey);
    save(blob, name);
    return 'done';
  } catch (err) {
    await messageBox(errorDetail(err), { title: t('OpenKNX Virtual'), kind: 'error' });
    return 'failed';
  }
}

export async function downloadAllKnxprods({ api, save = saveBlob }) {
  try {
    const { blob, name } = await api.downloadAllKnxprods();
    save(blob, name);
    return 'done';
  } catch (err) {
    await messageBox(errorDetail(err), { title: t('OpenKNX Virtual'), kind: 'error' });
    return 'failed';
  }
}

export function createDeviceActions({ api, store, open = null, copy = writeClipboard, announce = announceStatus, save = saveBlob }) {
  return {
    items(entry, { withOpen = true } = {}) {
      if (!entry) return [];
      return [
        ...(withOpen && open ? [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen') }, { separator: true }] : []),
        { action: 'prog', icon: 'gesture-tap-button', label: t('Programmiertaste') },
        { action: 'restart', icon: 'restart', label: t('Neustart') },
        { action: 'power', icon: entry.powered ? 'power-plug-off-outline' : 'power-plug-outline', label: entry.powered ? t('Spannung aus') : t('Spannung ein') },
        { action: 'unload', icon: 'tray-remove', label: t('Entladen (PA bleibt)') },
        { action: 'factory', icon: 'factory', label: t('Werkszustand') },
        ...(entry.kind === 'coupler' ? [] : [{ action: 'changeIa', icon: 'pencil-outline', label: t('Physikalische Adresse ändern …') }]),
        { action: 'maxApdu', icon: 'arrow-expand-horizontal', label: t('APDU …'), disabled: !(entry.maxApduMax > 15), title: entry.maxApduMax > 15 ? undefined : maxApduFixedHint() },
        ...(entry.kind === 'coupler' ? [] : [{ action: 'move', icon: 'folder-move-outline', label: t('Verschieben nach …') }]),
        { separator: true },
        { action: 'download', icon: 'download', label: t('knxprod herunterladen') },
        { action: 'copySerial', icon: 'content-copy', label: t('Seriennummer kopieren'), disabled: noSerial(entry), title: noSerial(entry) ? noSerialHint() : undefined },
        ...(entry.certificate ? [{ action: 'copyFdsk', icon: 'content-copy', label: t('FDSK kopieren'), title: fdskCopyHint() }] : []),
        { separator: true },
        { action: 'remove', icon: 'delete-outline', label: t('Entfernen') },
      ];
    },

    async unloadAll(keys, scope = null) {
      if (!keys.length) return 'done';
      try {
        const question = scope === null
          ? t('Alle {n} Geräte der Anlage entladen? Applikation und Tabellen gehen verloren, die Physikalischen Adressen bleiben; danach lässt sich alles in einem Rutsch mit der ETS programmieren.', { n: keys.length })
          : t('Alle {n} Geräte von „{scope}“ entladen? Applikation und Tabellen gehen verloren, die Physikalischen Adressen bleiben.', { n: keys.length, scope });
        if (!(await ask(question, { title: t('Geräte entladen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return 'cancelled';
        for (const d of await api.unloadAll(keys)) store.apply(d);
        return 'done';
      } catch (err) {
        await messageBox(errorDetail(err), { title: t('OpenKNX Virtual'), kind: 'error' });
        return 'failed';
      }
    },

    async run(action, serial, options = {}) {
      const e = store.entry(serial);
      if (!e) return 'failed';
      try {
        if (action === 'open') { open?.(serial); return 'done'; }
        if (action === 'download') return await downloadKnxprodOf({ api, entry: e, save });
        if (action === 'copySerial') {
          if (noSerial(e)) return 'done';
          if (await copy(serialEts(e.serial))) announce(t('Kopiert.'));
          else await messageBox(t('Das Kopieren in die Zwischenablage ist nicht möglich.'), { title: t('OpenKNX Virtual'), kind: 'error' });
          return 'done';
        }
        if (action === 'copyFdsk') {
          if (!e.certificate) return 'done';
          if (await copy(e.certificate)) announce(t('Kopiert.'));
          else await messageBox(t('Das Kopieren in die Zwischenablage ist nicht möglich.'), { title: t('OpenKNX Virtual') });
          return 'done';
        }
        if (action === 'changeIa') {
          if (e.kind === 'coupler') return 'done';
          const d = await askIa({ api, store, entry: e, serial });
          if (!d) return 'cancelled';
          store.apply(d);
          await store.reload();
          return 'done';
        }
        if (action === 'maxApdu') {
          if (!(e.maxApduMax > 15)) return 'done';
          const d = await askMaxApdu({ api, entry: e, serial });
          if (!d) return 'cancelled';
          store.apply(d);
          return 'done';
        }
        if (action === 'move' || action === 'moveTo') {
          const bus = options.bus ? store.state.lines.find((b) => b.id === options.bus) ?? null : null;
          if (e.kind === 'coupler') return 'done';
          if (action === 'moveTo' && !bus) return 'failed';
          const d = action === 'move' ? await askMove({ api, store, entry: e, serial, bus }) : await moveByDrop({ api, store, entry: e, bus });
          if (!d) return 'cancelled';
          store.apply(d);
          await store.reload();
          return 'done';
        }
        if (action === 'prog') store.apply(await api.progButton(serial));
        else if (action === 'restart') store.apply(await api.restart(serial));
        else if (action === 'power') store.apply(await api.power(serial, !e.powered));
        else if (action === 'unload') {
          if (!(await ask(t('Das Gerät „{name}“ entladen? Applikation und Tabellen gehen verloren, die Physikalische Adresse bleibt.', { name: entryLabel(e) }), { title: t('Gerät entladen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return 'cancelled';
          store.apply(await api.unload(serial));
        } else if (action === 'factory') {
          if (!(await ask(t('Das Gerät „{name}“ in den Werkszustand zurücksetzen? Adresse und Programmierung gehen verloren.', { name: entryLabel(e) }), { title: t('Werkszustand'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return 'cancelled';
          store.apply(await api.factoryReset(serial));
        } else if (action === 'remove') {
          const question = e.kind !== 'coupler' ? t('Das Gerät „{name}“ aus der Anlage entfernen?', { name: entryLabel(e) })
            : e.couplerKind === 'ipRouter' ? t('Den IP-Router „{name}“ aus der Anlage entfernen? Offene Tunnel werden getrennt, die Hauptlinie ist danach von außen nicht mehr erreichbar.', { name: entryLabel(e) })
              : t('Den Koppler „{name}“ aus der Anlage entfernen? Die Linie dahinter ist danach nicht mehr erreichbar.', { name: entryLabel(e) });
          if (!(await ask(question, { title: t('Gerät entfernen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return 'cancelled';
          await api.removeDevice(serial);
          await store.reload();
          return 'removed';
        }
        return 'done';
      } catch (err) {
        await messageBox(errorDetail(err), { title: t('OpenKNX Virtual'), kind: 'error' });
        return 'failed';
      }
    },
  };
}

export { removeHint };
