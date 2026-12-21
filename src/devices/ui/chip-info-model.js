import { t } from '../../shared/ui/i18n.js';
import { chipKnxSerial } from '../core/chip-info.mjs';
import { normalizeKnxSerial } from '../core/identity.mjs';
import { flashWays, flashHint } from './flash/flash-model.js';

const clean = (s) => normalizeKnxSerial(s);

export function chipOf(state, { serials = [], path = null, usbId = null, managedChip = null } = {}) {
  const keys = serials.map(clean).filter(Boolean);
  const web = usbId ? state?.webChip?.get?.(usbId) ?? null : null;
  const live = [...(state?.chipInfo?.values?.() ?? [])]
    .filter((e) => (e.serial && keys.includes(e.serial)) || (e.reportedSerial && keys.includes(e.reportedSerial)) || (path && e.path === path))
    .concat(web ? [web] : [])
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const stored = managedChip?.description ? { info: managedChip, at: managedChip.at ?? null } : null;
  const best = live && (!stored || (live.at ?? 0) >= (stored.at ?? 0)) ? { info: live.info, at: live.at } : stored;
  return best ? { info: best.info, at: best.at ?? null, computedSerial: chipKnxSerial(best.info) } : null;
}

const onOff = (v) => (v === true ? t('an') : v === false ? t('aus') : null);
const hex = (n) => (Number.isInteger(n) ? `0x${n.toString(16).toUpperCase()}` : null);
const sizeOf = (bytes) => (!Number.isInteger(bytes) || bytes <= 0 ? null : bytes >= 1048576 ? `${Math.round((bytes / 1048576) * 100) / 100} MiB`.replace('.', ',') : `${Math.round(bytes / 1024)} KiB`);

export function chipRows(chip, formatTime = (v) => new Date(v).toISOString()) {
  const i = chip?.info;
  if (!i) return [];
  const flash = i.flash ?? {};
  const size = sizeOf(flash.sizeBytes);
  const flashText = [size ?? t('unbekannt'), hex(flash.manufacturerId) ? t('Hersteller {id}', { id: hex(flash.manufacturerId) }) : null, hex(flash.deviceId) ? t('Bauteil {id}', { id: hex(flash.deviceId) }) : null].filter(Boolean).join(' · ');
  return [
    [t('Chip-Typ'), i.description],
    [t('Ausstattung'), i.features?.length ? i.features.join(', ') : null],
    [t('Quarz'), i.crystalMHz ? t('{mhz} MHz', { mhz: String(i.crystalMHz) }) : null],
    [t('Flash'), flashText],
    [t('Secure Boot'), onOff(i.security?.secureBoot)],
    [t('Flash-Verschlüsselung'), onOff(i.security?.flashEncryption)],
    [t('Gelesen am'), chip.at ? formatTime(chip.at) : null],
  ];
}

export function chipMismatchText(chip, serial) {
  const computed = chip?.computedSerial ?? null;
  const reported = clean(serial);
  return computed && reported && computed !== reported
    ? t('Die KNX-SN aus der Hardware ({computed}) weicht von der gemeldeten ({reported}) ab', { computed, reported })
    : null;
}

export function chipReadChoice(node, state = {}, env = {}) {
  const found = node?.found ?? node?.live ?? null;
  const port = found?.port ?? null;
  const usb = found?.usb ?? null;
  const off = (hint) => ({ enabled: false, hint, way: null });
  if (!found || (!port && !usb)) return off(t('Das Gerät hat keinen USB-Anschluss'));
  if ((port?.chip ?? usb?.chip) !== 'esp32') return off(t('Gerätedaten lassen sich nur bei einem ESP32 lesen'));
  if (state.askLocked) return off(t('Ohne Passwort im Netzbetrieb nicht erlaubt (OPENKNX_PASSWORD setzen)'));
  if (env.consoleOpen) return off(t('Die Konsole dieses Anschlusses ist geöffnet – erst schließen'));
  const busy = port?.path && [...(state.flash?.values?.() ?? [])].some((e) => e.running === true && e.target === `port:${port.path}`);
  if (busy || port?.state === 'asking' || usb?.state === 'asking') return off(t('Am Anschluss läuft gerade ein Vorgang'));
  const way = flashWays(node, state, env).find((w) => w.id === 'esp-usb') ?? null;
  if (!way) return off(flashHint(node, state) ?? t('Auf diesem Rechner gibt es keinen Weg zum USB-Anschluss dieses Geräts'));
  return { enabled: true, hint: null, way };
}
