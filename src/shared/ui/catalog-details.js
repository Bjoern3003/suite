import { fmtBytes } from '../core/format.js';
import { busCurrentOf, busCurrentText } from '../core/bus-current.js';
import { el } from './dom.js';
import { t, locale } from './i18n.js';

const hex4 = (n) => `0x${Number(n).toString(16).toUpperCase().padStart(4, '0')}`;

export function appIdParts(id) {
  const m = /_A-([0-9A-F]+)-[0-9A-F]+-([0-9A-F]{4})(?:-O[0-9A-F]+)?$/i.exec(String(id ?? ''));
  return m ? { number: parseInt(m[1], 16), fingerprint: parseInt(m[2], 16) } : {};
}

export function numberWithHex(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : /^\d+$/.test(String(v).trim()) ? Number(v) : NaN;
  return Number.isInteger(n) ? `${n} (${hex4(n)})` : String(v);
}

export function appNumberPairs(app) {
  const parts = appIdParts(app?.id);
  const fp = parts.fingerprint;
  return [[t('Nummer'), numberWithHex(app?.number ?? parts.number)], [t('Fingerprint'), fp === undefined ? null : fp.toString(16).toUpperCase().padStart(4, '0')]];
}

export function detailSection(title, pairs) {
  const dl = el('dl', 'details-list');
  for (const [k, v] of pairs) if (v !== undefined && v !== null && v !== '') dl.append(el('dt', '', { text: k }), el('dd', '', { text: String(v) }));
  return dl.children.length ? el('section', 'details-section', {}, el('h3', '', { text: title }), dl) : null;
}

export function catalogDetailSections(r, { withFile = true } = {}) {
  const pr = r.it?.product ?? {};
  const yesNo = (b) => (b === undefined ? null : b ? t('Ja') : t('Nein'));
  const p = r.p ?? {};
  return [
    detailSection(t('Produkt'), [
      [t('Bestellnummer'), r.order], [t('Katalog'), r.it?.section], [t('Medientyp'), r.medium],
      [t('Hutschiene'), yesNo(pr.railMounted)], [t('Breite'), pr.widthMm ? `${pr.widthMm} mm` : null],
      [t('Busstrom'), busCurrentOf(pr.busCurrent) ? t('{n} mA', { n: busCurrentText(pr.busCurrent, locale()) }) : null], [t('Registrierung'), r.it?.registration],
      [t('Applikation'), r.app ? null : t('ohne Applikationsprogramm')],
    ]),
    detailSection(t('Hardware'), [[t('Name'), pr.hardware], [t('Seriennummer'), pr.serial], [t('Version'), pr.hwVersion]]),
    r.app ? detailSection(t('Applikation'), [
      [t('Name'), r.appName], ...appNumberPairs(r.app), [t('Version'), r.version], [t('Maskenversion'), r.app?.mask],
      [t('Sprachen'), [r.app?.defaultLanguage, ...(r.app?.languages ?? [])].filter((v, i, a) => v && a.indexOf(v) === i).join(', ')],
    ]) : null,
    withFile ? detailSection(t('Datei'), [
      [t('Name'), p.file], [t('Größe'), p.size === undefined ? null : fmtBytes(p.size, locale())],
      [t('Importiert'), p.added ? new Date(p.added).toLocaleString(locale()) : null],
    ]) : null,
  ];
}

export function catalogInfo(r, { extra = [], withFile = true } = {}) {
  return el('div', 'details', {},
    el('header', 'details-head', {}, el('h2', '', { text: r.name }), el('div', 'muted', { text: r.manufacturer })),
    ...catalogDetailSections(r, { withFile }), ...extra);
}
