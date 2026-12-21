import { CATALOG_SEARCH } from './catalog-search-fields.js';
import { N_, createI18n } from '../core/i18n.js';
import { LOADED_FLAGS, COMPLETION_STATUS } from '../core/project-info.js';
import { SPACE_TYPES } from '../core/buildings.js';
import { compileQuery } from '../core/search-query.js';
import { FOLDER_KINDS } from '../core/search-folders.js';
import { t } from './i18n.js';

export { FOLDER_KINDS };

const EN = createI18n('en');
const both = (shown, de) => [...new Set([shown, de, EN.t(de)])];

const some = (v) => (v === '' || v === undefined || v === null ? undefined : v);
const text = (row, k) => some(row[k]);

const LINE_FIELDS = [
  { key: 'pa', aliases: ['adresse', 'address'], kind: 'pa', levels: 2, label: N_('Adresse'), desc: N_('Adresse der Linie bzw. des Bereichs (1. = Bereich 1, 1.1 = Linie 1.1)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name der Linie bzw. des Bereichs') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung der Linie bzw. des Bereichs') },
  { key: 'medium', kind: 'text', label: N_('Medium'), desc: N_('Medium (z. B. TP, IP, RF)') },
  { key: 'geraete', aliases: ['devices'], kind: 'num', freetext: false, label: N_('Geräte'), desc: N_('Anzahl der Geräte') },
];
const lineGet = (d, k) => {
  switch (k) {
    case 'pa': return text(d, 'address');
    case 'name': return text(d, 'name');
    case 'beschreibung': return text(d, 'description');
    case 'medium': return text(d, 'medium');
    case 'geraete': return d.devices == null ? undefined : String(d.devices);
    default: return undefined;
  }
};

const GA_FIELDS = [
  { key: 'ga', aliases: ['adresse', 'address', 'gruppenadresse', 'group'], kind: 'ga', label: N_('Adresse'), desc: N_('Gruppenadresse (4/1/2; 4/ = Hauptgruppe, 4/1/ = Mittelgruppe)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name der Gruppenadresse') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung der Gruppenadresse') },
  { key: 'zentral', aliases: ['central'], kind: 'text', freetext: false, label: N_('Zentral'), desc: N_('Spalte Zentral (Ja oder Nein)') },
  { key: 'dpt', aliases: ['datentyp'], kind: 'text', label: N_('Datentyp'), desc: N_('Datenpunkttyp, wie in der Spalte Datentyp angezeigt') },
  { key: 'laenge', aliases: ['length', 'size'], kind: 'text', label: N_('Länge'), desc: N_('Länge laut Datentyp oder verknüpften Objekten') },
  { key: 'anzahl', aliases: ['count'], kind: 'num', freetext: false, label: N_('Anzahl'), desc: N_('Anzahl der Verknüpfungen') },
  { key: 'wert', aliases: ['value', 'last'], kind: 'text', label: N_('Letzter Wert'), desc: N_('Letzter Wert (Spalte Letzter Wert)') },
  { key: 'funktion', aliases: ['func', 'function'], kind: 'text', label: N_('Gebäudefunktion'), desc: N_('Gebäudefunktionen, die die Gruppenadresse nutzen') },
  { key: 'teil', aliases: ['gebaeudeteil', 'part'], kind: 'text', label: N_('Gebäudeteil'), desc: N_('Gebäudeteile (Orte) der Funktionen, die die Gruppenadresse nutzen') },
];
const gaGet = (d, k) => {
  switch (k) {
    case 'ga': return text(d, 'address');
    case 'name': return text(d, 'name');
    case 'beschreibung': return text(d, 'description');
    case 'zentral': return d.centralOn === undefined ? text(d, 'central') : yesNo(!!d.centralOn);
    case 'dpt': return text(d, 'dpt');
    case 'laenge': return text(d, 'length');
    case 'anzahl': return text(d, 'count');
    case 'wert': return text(d, 'last');
    case 'funktion': return text(d, 'func');
    case 'teil': return text(d, 'part');
    default: return undefined;
  }
};

const ASSOC_FIELDS = [
  { key: 'nr', aliases: ['nummer', 'number'], kind: 'num', label: N_('Objektnummer'), desc: N_('Nummer des Kommunikationsobjekts') },
  { key: 'objekt', aliases: ['object', 'ko'], kind: 'text', label: N_('Objekt'), desc: N_('Spalte Objekt (Nummer, Name und Funktion des Kommunikationsobjekts)') },
  { key: 'geraet', aliases: ['device', 'name'], kind: 'text', label: N_('Gerät'), desc: N_('Name des Geräts (ohne Adresse)') },
  { key: 'pa', aliases: ['phys', 'ia'], kind: 'pa', label: N_('Physikalische Adresse'), desc: N_('Physikalische Adresse des Geräts (1.1.5; 1.1. = Linie)') },
  { key: 'ga', aliases: ['gruppenadresse', 'group'], kind: 'ga', label: N_('Gruppenadresse'), desc: N_('Alle mit dem Objekt verknüpften Gruppenadressen (4/1/2; 4/ = Hauptgruppe)') },
  { key: 'dpt', aliases: ['datentyp'], kind: 'text', label: N_('Datentyp'), desc: N_('Datenpunkttyp, wie in der Spalte Datentyp angezeigt') },
  { key: 'flags', kind: 'text', label: N_('Flags'), desc: N_('Gesetzte Flags des Objekts (K L S Ü A)') },
  { key: 'senden', aliases: ['send', 'sendend'], kind: 'text', freetext: false, label: N_('Senden'), desc: N_('Spalte Senden (S = sendende Verknüpfung)') },
  { key: 'laenge', aliases: ['length', 'size'], kind: 'text', label: N_('Länge'), desc: N_('Länge des Objekts') },
  { key: 'prio', aliases: ['prioritaet', 'priority'], kind: 'text', label: N_('Priorität'), desc: N_('Priorität des Objekts') },
  { key: 'produkt', aliases: ['product'], kind: 'text', label: N_('Produkt'), desc: N_('Produkt des Geräts') },
  { key: 'applikation', aliases: ['app', 'application'], kind: 'text', label: N_('Applikation'), desc: N_('Applikation des Geräts') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung des Geräts') },
];
const assocGet = (d, k) => {
  switch (k) {
    case 'nr': return d.number == null ? undefined : String(d.number);
    case 'objekt': return text(d, 'object');
    case 'geraet': return some(d.devName ?? d.device);
    case 'pa': return text(d, 'address');
    case 'ga': { const l = String(d.gas ?? '').split(', ').filter(Boolean); return l.length ? l : undefined; }
    case 'dpt': return text(d, 'dpt');
    case 'flags': { const f = [d.c, d.r, d.w, d.t, d.u].filter((x) => x && x !== '-').join(' '); return some(f); }
    case 'senden': return text(d, 'send');
    case 'laenge': return text(d, 'size');
    case 'prio': return text(d, 'priority');
    case 'produkt': return text(d, 'product');
    case 'applikation': return text(d, 'app');
    case 'beschreibung': return text(d, 'description');
    default: return undefined;
  }
};

const DEVICE_FIELDS = [
  { key: 'pa', aliases: ['phys', 'ia', 'adresse', 'address'], kind: 'pa', label: N_('Adresse'), desc: N_('Physikalische Adresse des Geräts (1.1.5; 1.1. = Linie, 1. = Bereich)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name des Geräts') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung des Geräts') },
  { key: 'produkt', aliases: ['product'], kind: 'text', label: N_('Produkt'), desc: N_('Produktname') },
  { key: 'bestellnr', aliases: ['bestellnummer', 'order'], kind: 'text', label: N_('Bestellnummer'), desc: N_('Bestellnummer des Produkts') },
  { key: 'hersteller', aliases: ['manufacturer'], kind: 'text', label: N_('Hersteller'), desc: N_('Hersteller des Produkts') },
  { key: 'applikation', aliases: ['app', 'application'], kind: 'text', label: N_('Applikationsprogramm'), desc: N_('Applikationsprogramm mit Version') },
  { key: 'teil', aliases: ['raum', 'ort', 'room', 'part'], kind: 'text', label: N_('Raum'), desc: N_('Raum bzw. Gebäudeteil, dem das Gerät zugeordnet ist') },
  { key: 'teiltyp', aliases: ['raumtyp', 'spacetype'], kind: 'text', freetext: false, label: N_('Typ des Gebäudeteils'), desc: N_('Typ des Gebäudeteils, in dem das Gerät liegt (z. B. Schaltschrank)') },
  { key: 'seriennr', aliases: ['serial', 'seriennummer'], kind: 'text', label: N_('Seriennummer'), desc: N_('Seriennummer (XXXX:XXXXXXXX)') },
  { key: 'status', kind: 'text', freetext: false, label: N_('Status'), desc: N_('Programmierstatus: geladene Teile als Adr, Prg, Par, Grp, Cfg') },
  { key: 'busstrom', aliases: ['current'], kind: 'num', freetext: false, label: N_('Busstrom'), desc: N_('Busstrom in mA laut Produktdaten') },
  { key: 'linie', aliases: ['line', 'linienadresse'], kind: 'pa', levels: 2, freetext: false, label: N_('Linie'), desc: N_('Linie des Geräts (1.1 = Linie 1.1, 1. = Bereich 1)') },
  { key: 'linienname', aliases: ['linename'], kind: 'text', freetext: false, label: N_('Linienname'), desc: N_('Name der Linie des Geräts') },
  { key: 'gewerk', aliases: ['trade'], kind: 'text', label: N_('Gewerk'), desc: N_('Gewerk, dem das Gerät zugeordnet ist') },
  { key: 'fertig', aliases: ['fertigstellung', 'completion'], kind: 'text', freetext: false, label: N_('Fertigstellungsstatus'), desc: N_('Fertigstellungsstatus des Geräts, wie angezeigt') },
  { key: 'adr', aliases: ['adressegeladen', 'addressloaded'], kind: 'text', freetext: false, label: N_('Physikalische Adresse geladen'), desc: N_('Physikalische Adresse im Gerät geladen (Ja oder Nein)') },
  { key: 'prg', aliases: ['programmgeladen', 'programloaded'], kind: 'text', freetext: false, label: N_('Applikationsprogramm geladen'), desc: N_('Applikationsprogramm im Gerät geladen (Ja oder Nein)') },
  { key: 'par', aliases: ['parametergeladen', 'parametersloaded'], kind: 'text', freetext: false, label: N_('Parameter geladen'), desc: N_('Parameter im Gerät geladen (Ja oder Nein)') },
  { key: 'grp', aliases: ['kommgeladen', 'commloaded'], kind: 'text', freetext: false, label: N_('Kommunikationsteil geladen'), desc: N_('Kommunikationsteil (Gruppenadressen) im Gerät geladen (Ja oder Nein)') },
  { key: 'cfg', aliases: ['mediumgeladen', 'mediumloaded'], kind: 'text', freetext: false, label: N_('Mediumkonfiguration geladen'), desc: N_('Mediumkonfiguration im Gerät geladen (Ja oder Nein)') },
  { key: 'programmiert', aliases: ['download', 'programmed'], kind: 'text', freetext: false, label: N_('Letzte Programmierung'), desc: N_('Zeitpunkt der letzten Programmierung (JJJJ-MM-TT hh:mm)') },
  { key: 'geaendert', aliases: ['modified', 'changed'], kind: 'text', freetext: false, label: N_('Zuletzt geändert'), desc: N_('Zeitpunkt der letzten Änderung (JJJJ-MM-TT hh:mm)') },
  { key: 'verknuepft', aliases: ['linked'], kind: 'text', freetext: false, label: N_('Verknüpft'), desc: N_('Gerät hat verknüpfte Kommunikationsobjekte (Ja oder Nein)') },
];
const LOADED_KEY = Object.fromEntries(LOADED_FLAGS.map((f) => [f.short.toLowerCase(), f.key]));
const yesNo = (on) => (on ? both(t('Ja'), 'Ja') : both(t('Nein'), 'Nein'));
const completionValues = (d) => {
  const o = COMPLETION_STATUS.find((x) => x.value === d.completionKey);
  return some([...new Set([d.completion, ...(o ? [...both(t(o.label), o.label), o.value] : [])].filter(Boolean))]);
};
export function stampText(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const etsSpaceType = (key) => (key === 'cabinet' ? 'DistributionBoard' : key[0].toUpperCase() + key.slice(1));
const spaceTypeValues = (d) => {
  const st = SPACE_TYPES.find((x) => x.key === d.spaceType);
  return st ? some([...new Set([...both(t(st.label), st.label), st.key, etsSpaceType(st.key)].filter(Boolean))]) : undefined;
};
const deviceGet = (d, k) => {
  switch (k) {
    case 'pa': return text(d, 'address');
    case 'name': return text(d, 'name');
    case 'beschreibung': return text(d, 'description');
    case 'produkt': return text(d, 'product');
    case 'bestellnr': return text(d, 'order');
    case 'hersteller': return text(d, 'manufacturer');
    case 'applikation': return text(d, 'app');
    case 'teil': return text(d, 'room');
    case 'teiltyp': return spaceTypeValues(d);
    case 'seriennr': return text(d, 'serial');
    case 'status': return some(LOADED_FLAGS.filter((f) => d.loaded?.[f.key]).map((f) => f.short).join(' '));
    case 'busstrom': return d.busCurrent == null ? undefined : String(d.busCurrent);
    case 'linie': return text(d, 'line');
    case 'linienname': return text(d, 'lineName');
    case 'gewerk': return text(d, 'trade');
    case 'fertig': return completionValues(d);
    case 'adr': case 'prg': case 'par': case 'grp': case 'cfg': return yesNo(!!d.loaded?.[LOADED_KEY[k]]);
    case 'programmiert': return text(d, 'programmed');
    case 'geaendert': return text(d, 'changed');
    case 'verknuepft': return d.linked === undefined ? undefined : yesNo(!!d.linked);
    default: return undefined;
  }
};

const textField = (key, label) => ({ key, kind: 'text', label, desc: label });
const NAMED_FIELDS = [textField('name', N_('Name')), textField('beschreibung', N_('Beschreibung')), textField('nummer', N_('Nummer'))];
const NAMED_OF = { name: 'name', beschreibung: 'description', nummer: 'number' };
const namedGet = (d, k) => some(d[NAMED_OF[k]]);
const ENTRY_FIELDS = [...CATALOG_SEARCH.products.fields, textField('version', N_('Version')), textField('verwendet', N_('Verwendet von')), textField('global', N_('Im globalen Katalog'))];
const entryGet = (d, k) => {
  switch (k) {
    case 'name': return some(d.name);
    case 'bestellnr': return some(d.order);
    case 'hersteller': return some(d.manufacturer);
    case 'applikation': return some(d.appName);
    case 'medium': return d.medium ? String(d.medium).split(',') : undefined;
    case 'datei': return some(d.file);
    case 'version': return some(d.version);
    case 'verwendet': return some(d.used);
    case 'global': return some(d.global);
    default: return undefined;
  }
};

export const SEARCH_SPECS = {
  lines: { fields: LINE_FIELDS, get: lineGet, feldsuche: true },
  gas: { fields: GA_FIELDS, get: gaGet, feldsuche: true },
  assocs: { fields: ASSOC_FIELDS, get: assocGet, feldsuche: true },
  devices: { fields: DEVICE_FIELDS, get: deviceGet, feldsuche: true },
  spaces: { fields: NAMED_FIELDS, get: namedGet, feldsuche: false },
  entries: { fields: ENTRY_FIELDS, get: entryGet, feldsuche: true },
};
SEARCH_SPECS.areas = SEARCH_SPECS.lines;
const SEGMENT_FIELDS = [textField('name', N_('Name')), textField('beschreibung', N_('Beschreibung')), textField('medium', N_('Medientyp')), textField('domaene', N_('Domänenadresse'))];
const SEGMENT_OF = { name: 'name', beschreibung: 'description', medium: 'medium', domaene: 'domain' };
SEARCH_SPECS.segments = { fields: SEGMENT_FIELDS, get: (d, k) => some(d[SEGMENT_OF[k]]), feldsuche: false };
SEARCH_SPECS.funcs = SEARCH_SPECS.spaces;
SEARCH_SPECS.trades = SEARCH_SPECS.spaces;

export function folderSpec(kind) {
  return FOLDER_KINDS.includes(kind) ? SEARCH_SPECS[kind === 'gas' ? 'gas' : 'devices'] : undefined;
}

export function folderFilter(kind, query, gaStyle) {
  const spec = folderSpec(kind);
  if (!spec) return { ok: false, error: String(kind), errors: [{ term: String(kind), code: 'kind', message: String(kind) }], empty: false, match: () => false };
  const q = compileQuery(query, spec.fields, { gaStyle, named: true });
  if (q.errors.length) return { ok: false, error: q.errors[0].message, errors: q.errors, empty: false, match: () => false };
  return { ok: true, error: '', errors: [], empty: !!q.empty, match: q.empty ? () => true : (row) => q.match((key) => spec.get(row, key)) };
}

export const searchOptions = (kind, gaStyle) => ({ gaStyle, named: !!SEARCH_SPECS[kind].feldsuche });

export function queryFilter(kind, q) {
  if (q.empty) return null;
  const get = SEARCH_SPECS[kind].get;
  return (row) => q.match((key) => get(row, key));
}

export const rowFilter = (kind, text, gaStyle) => queryFilter(kind, compileQuery(text, SEARCH_SPECS[kind].fields, searchOptions(kind, gaStyle)));

const NAMED_COLUMNS = { name: 'name', description: 'beschreibung', number: 'nummer' };
export const SEARCH_COLUMNS = {
  lines: { address: 'pa', name: 'name', description: 'beschreibung', medium: 'medium', devices: 'geraete' },
  segments: { name: 'name', description: 'beschreibung', medium: 'medium', domain: 'domaene' },
  spaces: NAMED_COLUMNS,
  funcs: NAMED_COLUMNS,
  gas: { address: 'ga', name: 'name', description: 'beschreibung', central: 'zentral', dpt: 'dpt', length: 'laenge', count: 'anzahl', last: 'wert', func: 'funktion', part: 'teil' },
  assocs: { object: 'objekt', device: 'geraet', send: 'senden', dpt: 'dpt', product: 'produkt', app: 'applikation', size: 'laenge', priority: 'prio',
    gas: { field: 'ga', sep: ', ' }, description: 'beschreibung' },
  devices: { address: 'pa', room: 'teil', description: 'beschreibung', app: 'applikation', manufacturer: 'hersteller', serial: 'seriennr', order: 'bestellnr', product: 'produkt', name: 'name' },
  entries: { manufacturer: 'hersteller', name: 'name', order: 'bestellnr', medium: { field: 'medium', sep: ',' }, appName: 'applikation', version: 'version', used: 'verwendet', global: 'global' },
};

const THEME_KINDS = { adressen: ['gas', 'assocs'], projekt: ['lines', 'devices', 'spaces'], kataloge: ['entries'] };
export function historyThemeFields(theme, extra = []) {
  const seen = new Set();
  return [...(THEME_KINDS[theme] ?? []).flatMap((k) => SEARCH_SPECS[k].fields), ...extra].filter((f) => !seen.has(f.key) && seen.add(f.key));
}
