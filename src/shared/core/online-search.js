import { N_ } from './i18n.js';
import { compileQuery } from './search-query.js';
import { openKnxMaker } from './meta.js';

export const ONLINE_FIELDS = [
  { key: 'hersteller', aliases: ['manufacturer'], kind: 'text', label: N_('Hersteller'), desc: N_('Hersteller des Produkts') },
  { key: 'bestellnr', aliases: ['bestellnummer', 'order'], kind: 'text', label: N_('Bestellnummer'), desc: N_('Bestellnummer des Produkts') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Produktname in allen Sprachen des Produkts') },
  { key: 'applikation', aliases: ['app', 'application'], kind: 'text', label: N_('Applikation'), desc: N_('Name der Applikation in allen Sprachen des Produkts') },
  { key: 'medium', aliases: ['medientyp'], kind: 'text', label: N_('Medientyp'), desc: N_('Medientyp (z. B. TP, IP, RF)') },
];

export function entryMaker(e) {
  if (e?.m !== 0xFA || typeof e.app !== 'string') return null;
  const no = /^M-00FA_([0-9A-F]{4})_/i.exec(e.app)?.[1];
  return no ? openKnxMaker('M-00FA', Number.parseInt(no, 16)) : null;
}

export const entryMakerName = (e) => entryMaker(e) ?? e.mn;

const list = (o) => Object.values(o ?? {}).filter(Boolean);

export function onlineValue(e, key) {
  switch (key) {
    case 'hersteller': return entryMakerName(e) || undefined;
    case 'bestellnr': return e.o || undefined;
    case 'name': return list(e.n);
    case 'applikation': return list(e.a);
    case 'medium': return e.md?.length ? e.md : undefined;
    default: return undefined;
  }
}

export const compileOnline = (text) => compileQuery(text ?? '', ONLINE_FIELDS);
