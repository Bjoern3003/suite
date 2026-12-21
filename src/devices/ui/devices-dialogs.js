import { t, pt } from '../../shared/ui/i18n.js';
import { createFormDialog } from '../../shared/ui/form-dialog.js';
import { ask } from '../../shared/ui/dialog.js';
import { SERIAL_PATTERN } from './devices-model.js';
import { parseAddress } from '../../shared/core/line-scan.js';
import { DEVICE_ICON } from '../../shared/ui/device-icon.js';

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function askDeviceFields(device = null, { suggest = null } = {}) {
  return createFormDialog(document.body, {
    title: device ? t('Gerät bearbeiten') : pt('Titel', 'Gerät anlegen'), icon: DEVICE_ICON,
    fields: [
      { key: 'name', label: t('Name'), value: device?.name ?? '', placeholder: t('Freiwillig – sonst gilt der Name aus der ETS bzw. vom Gerät') },
      { key: 'serial', label: t('OpenKNX-SN'), value: device?.serial ?? '', serial: true },
      { key: 'pa', label: t('Physikalische Adresse'), value: device?.pa ?? '', placeholder: suggest ?? '1.1.20' },
      { key: 'ip', label: t('IP-Adresse'), value: device?.ip ?? '', placeholder: '192.168.1.20' },
      { key: 'vendorSerial', label: t('Hersteller-Seriennummer'), value: device?.vendorSerial ?? '' },
      { key: 'note', label: t('Notiz'), value: device?.note ?? '', multiline: true },
    ],
    validate: (v) => {
      if (v.pa.trim() && (parseAddress(v.pa) === null || parseAddress(v.pa) === 0)) return t('Die Physikalische Adresse passt nicht zur Form Bereich.Linie.Gerät (0–15.0–15.0–255, nicht 0.0.0)');
      if (v.serial.trim() && !SERIAL_PATTERN.test(v.serial.trim().toUpperCase())) return t('Die OpenKNX-SN passt nicht zur Form 00FA:XXXXXXXX (acht Hexadezimalstellen)');
      if (v.ip.trim() && !IPV4.test(v.ip.trim())) return t('Die IP-Adresse passt nicht zur Form 192.168.1.20 (IPv4)');
      return !device && !v.serial.trim() && !v.pa.trim() && !v.ip.trim() ? t('Gib mindestens OpenKNX-SN, Physikalische Adresse oder IP-Adresse an') : '';
    },
  }).result;
}

export function askRemove(name) {
  return ask(t('Das Gerät „{name}“ aus der Liste entfernen? Das Gerät selbst bleibt unverändert.', { name }), {
    title: t('Gerät entfernen'), kind: 'danger', icon: 'delete-outline',
    buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }],
  });
}
