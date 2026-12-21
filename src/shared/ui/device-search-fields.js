import { N_ } from '../core/i18n.js';
import { compileQuery } from '../core/search-query.js';

const KO_FIELDS = [
  { key: 'nr', aliases: ['nummer', 'number'], kind: 'num', label: N_('Nummer'), desc: N_('Nummer des Kommunikationsobjekts') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name des Kommunikationsobjekts (Text mit eingesetzten Parametern)') },
  { key: 'funktion', aliases: ['fn', 'function', 'func'], kind: 'text', label: N_('Objektfunktion'), desc: N_('Objektfunktion des Kommunikationsobjekts') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung des Kommunikationsobjekts') },
  { key: 'dpt', aliases: ['datentyp'], kind: 'text', label: N_('Datentyp'), desc: N_('Datenpunkttyp, wie in der Spalte Datentyp angezeigt (auch die Schreibweise DPST-1-1)') },
  { key: 'flags', kind: 'text', freetext: false, label: N_('Flags'), desc: N_('Gesetzte Flags des Objekts (K L S Ü A I, wie in den Flag-Spalten)') },
  { key: 'laenge', aliases: ['length', 'size'], kind: 'text', freetext: false, label: N_('Länge'), desc: N_('Länge des Objekts, wie in der Spalte Länge angezeigt') },
  { key: 'prio', aliases: ['prioritaet', 'priority'], kind: 'text', freetext: false, label: N_('Priorität'), desc: N_('Priorität des Objekts, wie in der Spalte Priorität angezeigt') },
];
const KO_GA_FIELDS = [
  { key: 'ga', aliases: ['adresse', 'address', 'gruppenadresse', 'group'], kind: 'ga', label: N_('Gruppenadresse'), desc: N_('Alle mit dem Objekt verknüpften Gruppenadressen (4/1/2; 4/ = Hauptgruppe, 4/1/ = Mittelgruppe)') },
  { key: 'verbunden', aliases: ['linked'], kind: 'text', label: N_('Verbunden mit'), desc: N_('Namen der verknüpften Gruppenadressen') },
];
const koFields = (project) => (project ? [...KO_FIELDS.slice(0, 5), ...KO_GA_FIELDS, ...KO_FIELDS.slice(5)] : KO_FIELDS);

const MEMORY_FIELDS = [
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name des Parameters im Speichersegment') },
  { key: 'text', aliases: ['bezeichnung', 'label'], kind: 'text', label: N_('Text'), desc: N_('Text des Parameters (mit eingesetzten Platzhaltern)') },
  { key: 'wert', aliases: ['value'], kind: 'text', freetext: false, history: false, label: N_('Wert'), desc: N_('Gespeicherter Wert, wie in der Spalte Wert angezeigt') },
  { key: 'adresse', aliases: ['address', 'addr'], kind: 'mem', label: N_('Adresse'), desc: N_('Bitadresse im Segment (0x0012.3; mit 0x… ab Adressanfang)') },
];

const TITLE_FIELDS = [{ key: 'name', kind: 'text', label: N_('Name'), desc: N_('Titel der Seite bzw. des Kanals') }];

export function deviceSearchSpec(kind, { project = false } = {}) {
  switch (kind) {
    case 'coms': return { fields: koFields(project), builder: true, named: true };
    case 'memory': return { fields: MEMORY_FIELDS, builder: true, named: true };
    case 'pages': case 'channels': return { fields: TITLE_FIELDS, builder: false, named: false };
    default: return { fields: [], builder: false, named: false };
  }
}

export function deviceHistoryFields() {
  const seen = new Set();
  return ['coms', 'memory', 'pages', 'channels'].flatMap((k) => deviceSearchSpec(k, { project: true }).fields).filter((f) => !seen.has(f.key) && seen.add(f.key));
}

export function compileDevice(kind, text, { project = false, gaStyle } = {}) {
  const spec = deviceSearchSpec(kind, { project });
  const c = compileQuery(text ?? '', spec.fields, { gaStyle, named: spec.named });
  return c.empty ? null : c;
}

export function createDeviceQuery() {
  const last = new Map();
  return (kind, text, opts = {}, slot = '') => {
    const key = `${opts.project ? 1 : 0}|${opts.gaStyle ?? ''}|${text ?? ''}`;
    const id = `${kind}|${slot}`;
    const hit = last.get(id);
    if (hit?.key === key) return hit.q;
    const q = compileDevice(kind, text, opts);
    last.set(id, { key, q });
    return q;
  };
}
