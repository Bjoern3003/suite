import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { categoryLabel } from '../../shared/core/openknx-categories.js';
import { compileQuery } from '../../shared/core/search-query.js';
import { NATURAL_BASE } from '../../shared/ui/collator.js';

const NETWORK = { 'knx-tp': N_('KNX TP'), 'knx-rf': N_('KNX RF'), lan: N_('LAN'), wifi: N_('WLAN') };
const POWER = { 'knx-tp': N_('KNX-Bus'), dc: N_('Gleichspannung'), ac: N_('Netzspannung'), poe: N_('PoE'), usb: N_('USB') };
const AVAILABILITY = { opensource: N_('Open Source'), kit: N_('Bausatz'), pcb: N_('Platine'), assembled: N_('Fertig aufgebaut'), commercial: N_('Im Handel') };
const LISTS = { network: NETWORK, power: POWER, availability: AVAILABILITY };

const word = (map, v) => (v ? (map[v] ? t(map[v]) : String(v)) : null);
const STATUS = { stable: N_('Stabil'), alpha: N_('Alpha'), beta: N_('Beta'), deprecated: N_('Veraltet') };
export const statusText = (v) => (v ? (STATUS[v] ? t(STATUS[v]) : String(v)) : null);
export const categoryText = (v) => (v ? categoryLabel(v, t) : null);
export const listWords = (kind, values) => (values ?? []).map((v) => word(LISTS[kind], v));
export const listText = (kind, values) => listWords(kind, values).join(', ') || null;

export const connectionText = (d) => [d.network?.includes('knx-tp') && 'TP', d.ip === true && 'IP'].filter(Boolean).join(' + ');

export function formFactorText(ff) {
  if (!ff?.type) return null;
  if (ff.type === 'reg') return Number.isFinite(ff.units) ? t(N_('REG, {n} TE'), { n: ff.units }) : t(N_('REG'));
  if (ff.type === 'other') return t(N_('Sonstige'));
  if (ff.type === 'up') return ff.frame === true ? t(N_('UP mit Rahmen')) : ff.frame === false ? t(N_('UP ohne Rahmen')) : t(N_('UP'));
  return String(ff.type).toUpperCase();
}

const plain = (fields) => (text) => compileQuery(String(text ?? '').trim(), fields.map((key) => ({ key })), { named: false });
export const deviceQuery = plain(['name', 'id', 'nr', 'mcu']);
export const appQuery = plain(['key', 'productName', 'description', 'appIds']);
export const importQuery = plain(['name', 'appName', 'version', 'app']);
export const deviceHit = (dev, q) => q.match((k) => (k === 'mcu' ? dev.processors ?? [] : dev[k]));
export const appHit = (a, q) => q.match((k) => (k === 'appIds' ? a.appIds.map((x) => x.appId) : a[k]));
export const importHit = (i, q, app) => q.match((k) => (k === 'app' ? app : i[k]));

const byText = (a, b) => NATURAL_BASE.compare(String(a), String(b));
export const sortedDevices = (model, { hit = () => true } = {}) => (model?.devices ?? []).filter(hit).sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id));

export function newestFirmware(model, dev, app) {
  if (!model || !app) return null;
  const hits = model.binariesFor(dev.id, app.key);
  return hits.find((h) => !h.asset.prerelease) ?? hits[0] ?? null;
}

export const deviceRows = (model, dev) => dev.applications.map((a) => ({
  key: a.key, app: a.app, label: a.app?.label ?? a.key, category: a.app?.category ?? null, status: a.app?.status ?? null, since: a.since, last: a.last, hit: newestFirmware(model, dev, a.app),
}));
