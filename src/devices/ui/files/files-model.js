import { t, locale } from '../../../shared/ui/i18n.js';
import { collatorFor } from '../../../shared/ui/collator.js';
import { N_ } from '../../../shared/core/i18n.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { sizeText } from '../catalog-format.js';
import { foundFields } from '../devices-found.js';
import { errorText as apiErrorText } from '../labels.js';

export const UNPROGRAMMED = 0xFFFF;
export const SPEED_MIN = 400;
export const SPEED_MAX = 570;
export const ROOT = '/';

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function addressChoice(node) {
  if (!node || node.kind !== 'device') return { address: null, source: null, reported: null, set: null, conflict: false };
  const reported = clean((node.live ? foundFields(node.live).address : null) ?? (node.found ? foundFields(node.found).address : null));
  const set = clean(node.managed?.pa);
  const seen = clean(node.managed?.address);
  const project = clean(node.live?.project?.address ?? node.found?.project?.address);
  const source = reported ? 'reported' : set ? 'set' : project ? 'project' : seen ? 'seen' : null;
  const same = (a, b) => parseAddress(a) !== null && parseAddress(a) === parseAddress(b);
  return { address: reported ?? set ?? project ?? seen ?? null, source, reported, set, project, conflict: Boolean(reported && set && !same(reported, set)) };
}

export const addressOf = (node) => addressChoice(node).address;

export function conflictText(choice) {
  return choice.conflict ? t('Das Gerät meldet {reported}, gesetzt ist {set} – genutzt wird die vom Gerät gemeldete Adresse', { reported: choice.reported, set: choice.set }) : null;
}

const NO_MODULE = N_('Gerät ohne Dateitransfer-Modul (zuletzt geprüft {time})');
const BAD_VERSION = N_('Dateitransfer-Modul mit nicht passender Version (zuletzt geprüft {time})');
export function supportNote(entry) {
  if (!entry || entry.ok) return null;
  const time = new Date(entry.at).toLocaleTimeString(locale());
  return t(entry.code === 'incompatible' ? BAD_VERSION : NO_MODULE, { time });
}

export function addressProblem(address) {
  if (!address) return 'none';
  const ia = parseAddress(address);
  if (ia === null || ia === 0) return 'invalid';
  if (ia === UNPROGRAMMED) return 'unprogrammed';
  return null;
}

export const knxKind = (active) => (!active ? 'none' : String(active).startsWith('routing:') ? 'routing' : 'tunnel');

const PROBLEMS = {
  none: N_('Das Gerät hat keine bekannte Physikalische Adresse (sie kommt aus der Netzwerk-Erkennung bzw. der Antwort der Firmware auf „info“)'),
  invalid: N_('Die Physikalische Adresse des Geräts ist ungültig'),
  unprogrammed: N_('Das Gerät hat noch keine eigene Physikalische Adresse (15.15.255) – erst in der ETS programmieren'),
};
const NO_CONNECTION = N_('Es ist keine KNX-Verbindung gewählt');
const ROUTING_KEY = N_('Die gewählte Verbindung ist Routing in einem gesicherten Backbone (KNX IP Secure) – im Schlüsselbund fehlt der Backbone Key');
export const LOCKED_HINT = N_('Ohne Passwort im Netzbetrieb nicht erlaubt (OPENKNX_PASSWORD setzen)');

function reasonOf(node, state) {
  const address = addressOf(node);
  const problem = addressProblem(address);
  if (problem) return t(PROBLEMS[problem], undefined);
  const kind = knxKind(state?.knxActive ?? null);
  if (kind === 'none') return t(NO_CONNECTION);
  if (kind === 'routing' && state?.knxKeyMissing) return t(ROUTING_KEY);
  return null;
}

export function filesChoice(node, state = {}) {
  if (!node || node.kind !== 'device') return { enabled: false, hint: null, note: null, target: null };
  const hint = reasonOf(node, state);
  if (hint) return { enabled: false, hint, note: null, target: null };
  const choice = addressChoice(node);
  const address = choice.address;
  const note = [conflictText(choice), supportNote(state?.filesSupport?.get?.(address))].filter(Boolean).join(' · ') || null;
  return { enabled: true, hint: null, note, target: { key: `files:${address}`, address, label: node.label } };
}

export const changeLock = (state = {}) => (state.askLocked ? t(LOCKED_HINT) : null);

export function knxWay(node, state = {}) {
  if (!node || node.kind !== 'device') return null;
  const hint = reasonOf(node, state);
  if (hint) return { id: 'knx', hint };
  const address = addressOf(node);
  return { id: 'knx', address, label: node.label };
}

export const joinPath = (dir, name) => `${dir === ROOT || !dir ? '' : dir.replace(/\/+$/, '')}/${name}`;
export const parentPath = (path) => { const i = String(path).lastIndexOf('/'); return i <= 0 ? ROOT : path.slice(0, i); };
export const baseName = (path) => (path === ROOT ? '' : String(path).slice(String(path).lastIndexOf('/') + 1));

export function nameProblem(name, parent = ROOT) {
  const n = String(name ?? '').trim();
  if (!n) return t('Bitte einen Namen eingeben');
  if (/[/\\\u0000-\u001f\u007f]/.test(n)) return t('Der Name darf weder „/“ noch „\\“ noch Steuerzeichen enthalten');
  if (n === '.' || n === '..') return t('Dieser Name ist nicht erlaubt');
  if (new TextEncoder().encode(joinPath(parent, n)).length > 200) return t('Der Pfad ist zu lang');
  return '';
}

const NAME_ORDER = collatorFor(undefined, { numeric: true, sensitivity: 'base' });

export const sortEntries = (entries) => [...entries].sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || NAME_ORDER.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export const joinLocal = (dir, name, sep = '/') => `${/[\\/]$/.test(dir) ? dir : `${dir}${sep}`}${name}`;

export function localNameProblem(name) {
  const n = String(name ?? '').trim();
  if (!n) return t('Bitte einen Namen eingeben');
  if (/[/\\\u0000-\u001f\u007f]/.test(n)) return t('Der Name darf weder „/“ noch „\\“ noch Steuerzeichen enthalten');
  if (n === '.' || n === '..') return t('Dieser Name ist nicht erlaubt');
  return '';
}

export function rootLabel(root) {
  switch (root.kind) {
    case 'home': return t('Benutzerordner');
    case 'data': return t('Datenordner');
    case 'network': return t('{name} (Netzlaufwerk)', { name: root.name });
    case 'volume': return root.name;
    case 'root': return root.path;
    default: return root.name ?? root.path;
  }
}

export function rootOf(roots, path) {
  const p = String(path ?? '');
  const inside = (r) => {
    const win = /^([a-z]:|\\\\)/i.test(r.path);
    const a = win ? p.toLowerCase() : p;
    const b = win ? r.path.toLowerCase() : r.path;
    if (!a.startsWith(b)) return false;
    return a.length === b.length || /[\\/]$/.test(b) || (win ? /[\\/]/ : /\//).test(a[b.length]);
  };
  return [...roots].filter(inside).sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}

export const dateText = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '');

const SUPPORT = {
  none: { icon: 'file-question-outline', title: N_('Das Gerät unterstützt den Dateitransfer nicht'), text: N_('Das Gerät hat die Befehle des Dateitransfer-Moduls (OFM-FileTransferModule) nicht beantwortet. Entweder ist das Modul in der Firmware nicht enthalten, oder die Firmware ist zu alt.') },
  unreachable: { icon: 'lan-disconnect', title: N_('Das Gerät ist nicht erreichbar'), text: N_('Das Gerät hat über die gewählte KNX-Verbindung nichts quittiert. Bitte Physikalische Adresse, Verbindung und Linie prüfen.') },
  incompatible: { icon: 'alert-outline', title: N_('Das Dateitransfer-Modul im Gerät passt nicht'), text: N_('Das Modul im Gerät hat eine andere Hauptversion, als Devices sie kennt. Aus Sicherheit liest und ändert Devices dort nichts.') },
  error: { icon: 'alert-circle-outline', title: N_('Die Prüfung des Geräts ist fehlgeschlagen'), text: N_('Das Gerät konnte nicht geprüft werden.') },
};
export function supportView(state) {
  const s = SUPPORT[state];
  return s ? { icon: s.icon, title: t(s.title), text: t(s.text), reason: t(s.title) } : null;
}

export const byteText = (n) => sizeText(n);
export const rateText = (rate) => (Number.isFinite(rate) && rate > 0 ? t('{n} Byte/s', { n: Math.round(rate) }) : '');

export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.round(seconds);
  if (s < 60) return t('{s} s', { s });
  if (s < 3600) return t('{m} min {s} s', { m: Math.floor(s / 60), s: s % 60 });
  return t('{h} h {m} min', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
}

export function estimateText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return t('{from} bis {to}', { from: durationText(bytes / SPEED_MAX), to: durationText(bytes / SPEED_MIN) });
}

const OPS = {
  upload: N_('Hochladen'), download: N_('Herunterladen'), fwupdate: N_('Firmware-Update'),
  delete: N_('Löschen'), rename: N_('Umbenennen'), mkdir: N_('Neuer Ordner'), rmdir: N_('Ordner löschen'), rmtree: N_('Ordner löschen'), format: N_('Formatieren'), list: N_('Lesen'), info: N_('Lesen'), exists: N_('Lesen'), version: N_('Lesen'),
};
export const opTitle = (op) => t(OPS[op] ?? N_('Vorgang'));

const PHASES = {
  connect: N_('Verbindung zum Gerät …'),
  start: N_('Das Gerät startet mit der neuen Firmware neu …'),
  'restart-wait': N_('Warten auf Neustart …'),
  done: N_('Fertig'),
};

export function progressView(ev = {}) {
  const phase = ev.phase ?? '';
  const fraction = ev.total > 0 && Number.isFinite(ev.done) && phase !== 'connect' && phase !== 'restart-wait' ? Math.min(1, ev.done / ev.total) : null;
  if (PHASES[phase]) return { fraction: phase === 'done' ? 1 : fraction, text: t(PHASES[phase]) };
  if (ev.retry) return { fraction, text: ev.retry.of ? t('Wird fortgesetzt … Versuch {n} von {of}', { n: ev.retry.n, of: ev.retry.of }) : t('Wird fortgesetzt … Versuch {n}', { n: ev.retry.n }) };
  if (ev.op === 'rmtree' && ev.total > 0) return { fraction, text: `${opTitle(ev.op)} – ${t('{done} von {total} Einträgen', { done: ev.done ?? 0, total: ev.total })}` };
  const parts = [opTitle(ev.op)];
  if (ev.total > 0) parts.push(t('{done} von {total}', { done: byteText(ev.done ?? 0), total: byteText(ev.total) }));
  const rate = rateText(ev.rate);
  if (rate) parts.push(rate);
  if (Number.isFinite(ev.etaS)) parts.push(t('noch {time}', { time: durationText(ev.etaS) }));
  return { fraction, text: parts.join(' – ') };
}

export function eventError(ev) {
  const e = ev?.error;
  if (!e) return null;
  return apiErrorText({ text: e.text, params: e.params, message: e.code });
}

const ISSUES = {
  openKnxId: N_('Die Firmware ist für ein anderes OpenKNX-Gerät als das, auf dem sie jetzt läuft (andere OpenKNX-Kennung). Das Gerät bekäme danach die Adresse 15.15.255.'),
  appNumber: N_('Die Firmware gehört zu einer anderen Applikation als die im Gerät. Das Gerät bekäme danach die Adresse 15.15.255.'),
  older: N_('Die Firmware ist älter als die im Gerät (Downgrade).'),
  same: N_('Die Firmware hat dieselbe Version wie die im Gerät.'),
  noTag: N_('Die Datei trägt keine OpenKNX-Kennzeichnung – ob sie zum Gerät passt, lässt sich nicht prüfen.'),
  noDevice: N_('Die Firmware im Gerät ließ sich nicht lesen – ob die Datei dazu passt, lässt sich nicht prüfen.'),
};
export const issueTexts = (codes) => (Array.isArray(codes) ? codes : String(codes ?? '').split(',')).map((c) => c.trim()).filter(Boolean).map((c) => t(ISSUES[c] ?? N_('Unbekannter Hinweis ({code})'), { code: c }));
