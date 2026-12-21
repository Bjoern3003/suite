import { N_ } from '../core/i18n.js';

const some = (v) => (v === '' || v === undefined || v === null ? undefined : String(v));

const PRODUCT_FIELDS = [
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Produktname') },
  { key: 'bestellnr', aliases: ['bestellnummer', 'order'], kind: 'text', label: N_('Bestellnummer'), desc: N_('Bestellnummer des Produkts') },
  { key: 'hersteller', aliases: ['manufacturer'], kind: 'text', label: N_('Hersteller'), desc: N_('Hersteller des Produkts') },
  { key: 'applikation', aliases: ['app', 'application'], kind: 'text', label: N_('Applikation'), desc: N_('Name der Applikation des Produkts') },
  { key: 'medium', aliases: ['medientyp'], kind: 'text', label: N_('Medientyp'), desc: N_('Medientyp (z. B. TP, IP, RF)') },
  { key: 'datei', aliases: ['file'], kind: 'text', label: N_('Datei'), desc: N_('Name der importierten knxprod-Datei') },
];
const productGet = (r, k) => {
  switch (k) {
    case 'name': return some(r.name);
    case 'bestellnr': return some(r.order);
    case 'hersteller': return some(r.manufacturer);
    case 'applikation': return some(r.appName);
    case 'medium': return r.medium ? String(r.medium).split(',') : undefined;
    case 'datei': return some(r.p?.file);
    default: return undefined;
  }
};

export const CATALOG_SEARCH = {
  products: { fields: PRODUCT_FIELDS, get: productGet, columns: { name: 'name', order: 'bestellnr', manufacturer: 'hersteller', appName: 'applikation', medium: 'medium' }, lists: { medium: ',' } },
};
