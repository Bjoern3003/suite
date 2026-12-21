import { N_ } from './i18n.js';
import { storedComment } from './rtf.js';
import { walkGa } from './group-addresses.js';
import { walk as walkSpaces } from './buildings.js';

export const COMPLETION_DEFAULT = 'Undefined';
export const COMPLETION_STATUS = [
  { value: 'Undefined', label: N_('Unbekannt') },
  { value: 'Editing', label: N_('In Bearbeitung') },
  { value: 'FinishedDesign', label: N_('Planung abgeschlossen') },
  { value: 'FinishedCommissioning', label: N_('Inbetriebnahme abgeschlossen') },
  { value: 'Tested', label: N_('Getestet') },
  { value: 'Accepted', label: N_('Freigegeben') },
  { value: 'Locked', label: N_('Gesperrt') },
];
export const isCompletionStatus = (v) => COMPLETION_STATUS.some((x) => x.value === v);

export const PROJECT_TYPE_DEFAULT = 'Other (Commercial)';
export const PROJECT_TYPES = [
  { value: 'Apartment', label: N_('Wohnung') },
  { value: 'Family House', label: N_('Familienhaus') },
  { value: 'Villa', label: N_('Villa') },
  { value: 'Other (Residential)', label: N_('Anderer Wohnsitz') },
  { value: 'Hotel', label: N_('Hotel') },
  { value: 'Airport', label: N_('Flughafen') },
  { value: 'Office Building', label: N_('Bürogebäude') },
  { value: 'Educational', label: N_('Bildung') },
  { value: 'Leisure', label: N_('Erholung') },
  { value: 'Entertainment', label: N_('Unterhaltung') },
  { value: 'Public Building', label: N_('Öffentliches Gebäude') },
  { value: 'Health Care', label: N_('Gesundheitswesen') },
  { value: 'Other (Commercial)', label: N_('Kommerziell') },
  { value: 'Manufacturer', label: N_('Hersteller') },
  { value: 'City Project', label: N_('Stadtprojekt') },
  { value: 'Transportation', label: N_('Transport') },
  { value: 'Other (Other)', label: N_('Anderer Typ') },
];
export const isProjectType = (v) => PROJECT_TYPES.some((x) => x.value === v);

export function projectCounts(p) {
  let groupAddresses = 0;
  walkGa(p?.groupAddresses, (_n, level) => { if (level === 'ga') groupAddresses++; });
  let links = 0;
  for (const d of p?.devices ?? []) for (const list of Object.values(d?.links ?? {})) if (Array.isArray(list)) links += list.length;
  let spaces = 0;
  walkSpaces(p?.buildings, () => { spaces++; });
  return { groupAddresses, links, spaces };
}
export const countsOfRow = (row) => {
  const c = row?.counts;
  return c && ['groupAddresses', 'links', 'spaces'].every((k) => Number.isFinite(c[k])) ? c : null;
};

export const PROJECT_NUMBER_MAX = 50;

export const LOADED_FLAGS = [
  { key: 'address', attr: 'IndividualAddressLoaded', short: 'Adr', label: N_('Physikalische Adresse') },
  { key: 'application', attr: 'ApplicationProgramLoaded', short: 'Prg', label: N_('Applikationsprogramm') },
  { key: 'parameters', attr: 'ParametersLoaded', short: 'Par', label: N_('Parameter') },
  { key: 'groups', attr: 'CommunicationPartLoaded', short: 'Grp', label: N_('Gruppenadressen') },
  { key: 'config', attr: 'MediumConfigLoaded', short: 'Cfg', label: N_('Konfiguration') },
];

export const applicableFlags = (device) => (device?.appId ? LOADED_FLAGS.map((f) => f.key) : ['address']);

export const needsDownload = (device) => !!device && applicableFlags(device).some((k) => !device.loaded?.[k]);

export const downloadRequired = (device) => needsDownload(device) && !!device.address;

export const isDummyApp = (app) => !!app && (/^(?:MV-)?0001(?![0-9A-F])/i.test(String(app.mask ?? '').trim()) || String(app.name ?? '').toLowerCase().includes('dummy'));

export function loadedOf(attrs) {
  const out = {};
  for (const f of LOADED_FLAGS) if (loadedAttrOn(attrs?.[f.attr])) out[f.key] = true;
  return out;
}

export const loadedAttrOn = (v) => v === 'true' || v === '1';

export const DEVICE_COMMENT_ATTRS = Object.freeze({ comment: 'InstallationHints', installationHints: 'Comment' });

export function deviceCommentsOf(attrs) {
  const out = {};
  for (const [key, attr] of Object.entries(DEVICE_COMMENT_ATTRS)) {
    const v = storedComment(attrs?.[attr]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

export function serialText(hex) {
  const h = String(hex ?? '').toUpperCase();
  return /^[0-9A-F]{12}$/.test(h) ? `${h.slice(0, 4)}:${h.slice(4)}` : h;
}

export function serialMask(text, caret = String(text ?? '').length) {
  const s = String(text ?? '');
  const pos = Math.max(0, Math.min(caret, s.length));
  const digitsBefore = s.slice(0, pos).replace(/[^0-9A-Fa-f]/g, '').length;
  const digits = s.replace(/[^0-9A-Fa-f]/g, '').slice(0, 12).toUpperCase();
  const n = Math.min(digitsBefore, digits.length);
  const out = digits.length > 4 ? `${digits.slice(0, 4)}:${digits.slice(4)}` : digits;
  const caretOut = n > 4 ? n + 1 : n;
  return { text: out, caret: caretOut, digits };
}

export function serialFromInput(text) {
  const d = String(text ?? '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (!d) return '';
  return d.length === 12 ? d : null;
}
