import { t } from './i18n.js';
import { dptById } from '../core/group-addresses.js';
import { directValues } from './dpt-direct-values.js';

const bitTexts = (dpts, dpt) => { const v = dptById(dpts, dpt)?.values ?? []; return [0, 1].map((n) => v.find((x) => Number(x.value) === n)?.text || String(n)); };

export function writeDirectList(dpt, dpts, codable = null) {
  return dpt ? directValues(dpt, bitTexts(dpts, dpt), dptById(dpts, dpt)?.values ?? null, { codable: codable ? !!codable(dpt) : true }) : null;
}

export function writeMenuItems({ nums, dpt, mixed }, { dpts = null, codable = null, press = null, release = null } = {}) {
  const icon = 'send-outline';
  if (!nums.length) return [{ action: 'writevalue:dialog', icon, label: t('Wert schreiben …'), disabled: true }];
  if (mixed) return [{ action: 'writevalue:dialog', icon, label: t('Wert schreiben …'), disabled: true, title: t('Die markierten Gruppenadressen haben verschiedene Datentypen.') }];
  if (!dpt) return [{ action: 'writevalue:dialog', icon, label: t('Wert schreiben …'), disabled: true, title: nums.length > 1 ? t('Die markierten Gruppenadressen haben keinen Datentyp.') : t('Die Gruppenadresse hat keinen Datentyp.') }];
  const direct = writeDirectList(dpt, dpts, codable);
  if (!direct) return [{ action: 'writevalue:dialog', icon, label: t('Wert schreiben …'), title: t('Sendet einen Wert über den Bus an die Gruppenadresse.') }];
  return [{ icon, label: t('Wert schreiben'), items: [...direct.map((v) => (v.hold
    ? { action: `writehold:${v.raw}`, label: v.label, hold: true, onPress: () => press?.(v.raw), onRelease: () => release?.(v.raw) }
    : { action: v.raw === undefined ? `writevalue:#${direct.indexOf(v)}` : `writevalue:${v.raw}`, label: v.label })), { separator: true }, { action: 'writevalue:dialog', label: t('Wert eingeben …') }] }];
}

export function writeOptions(mode, { dpt, label }, { dpts = null, codable = null } = {}) {
  const entry = mode.startsWith('#') ? writeDirectList(dpt, dpts, codable)?.[Number(mode.slice(1))] : null;
  if (mode.startsWith('#') && !entry) return null;
  return { raw: mode === 'dialog' || entry ? null : Number(mode), ...(entry && { quick: entry.now ? { now: true } : { value: entry.value } }), dpt, label, dpts: dpts ?? null };
}

export function createHoldWriter(write) {
  let held = null;
  return {
    press(project, nums, dpt, raw) {
      if (!nums.length || held) return;
      const send = (r) => write?.(project, nums, { raw: r, dpt, hold: true });
      held = { ok: Promise.resolve(send(raw)).then((n) => n > 0, () => false), send };
    },
    async release(raw) {
      const h = held;
      held = null;
      if (h && await h.ok) await h.send(raw & 8);
    },
  };
}
