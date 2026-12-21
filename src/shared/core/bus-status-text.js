import { N_ } from './i18n.js';
import { iaText } from './knxip.js';

export const NO_MORE_CONNECTIONS = 'E_NO_MORE_CONNECTIONS';

export const NO_MORE_CONNECTIONS_TEXT = N_('Alle Tunnel der Schnittstelle sind belegt ({detail}) – bitte andere Verbindungen zu dieser Schnittstelle schließen oder etwas warten, bis die Schnittstelle nicht abgemeldete Verbindungen von selbst freigibt.');

export const isNoMoreConnections = (code, detail) => code === 'status' && detail === NO_MORE_CONNECTIONS;

export const statusTextKey = (code, detail, allgemein) => (isNoMoreConnections(code, detail) ? NO_MORE_CONNECTIONS_TEXT : allgemein);

export const NO_MORE_UNIQUE = 'E_NO_MORE_UNIQUE_CONNECTIONS';
const UNIQUE_TEXT = N_('Die Schnittstelle hat keine eindeutige Tunneladresse frei (E_NO_MORE_UNIQUE_CONNECTIONS).');
const UNIQUE_REASON = N_('Grund: {reasons}.');
const UNIQUE_OPEN = N_('Offene Verbindungen des Editors zu dieser Schnittstelle: {list}.');
const UNIQUE_NONE = N_('Der Editor hat keine weitere Verbindung zu dieser Schnittstelle offen – entweder belegt ein anderes Programm (z. B. Gerätemanager oder ETS) die Tunnel, oder die Tunnelliste der Schnittstelle ist nicht in Ordnung.');
const UNIQUE_SECURE = N_('Über eine gesicherte Verbindung (KNX IP Secure) liest der Editor die Tunneladressen nicht.');
const REASON_DUP = N_('Tunneladresse {address} mehrfach eingetragen (Einträge {indexes})');
const REASON_OWN = N_('Eintrag {indexes} gleicht der eigenen Adresse der Schnittstelle ({ia})');
const REASON_EMPTY = N_('Eintrag {indexes} nicht gesetzt (FFFFh)');
const REASON_DEVICE_NONE = N_('die eigene Adresse der Schnittstelle ist nicht gesetzt (FFFFh)');
const REASON_CLEAN = N_('die Tunnelliste enthält weder doppelte Einträge noch die eigene Adresse der Schnittstelle');
const REASON_UNREADABLE = N_('Tunneladressen nicht lesbar ({reason})');
const UNREADABLE_REASON = {
  mgmtNoReply: N_('keine Antwort auf die Verwaltungsverbindung'),
  mgmtRefused: N_('Verwaltungsverbindung abgelehnt'),
  mgmtBusy: N_('keine freie Verwaltungsverbindung'),
  mgmtError: N_('Verwaltungsverbindung fehlgeschlagen'),
  readFailed: N_('Lesen abgelehnt oder unvollständig'),
  timeout: N_('Zeitüberschreitung'),
};
const ROLE_TEXT = { groupMonitor: N_('Gruppenmonitor'), busMonitor: N_('Busmonitor'), tools: N_('Werkzeuge') };
const LAYER_TEXT = { link: N_('{users} (Link Layer)'), busmon: N_('{users} (Busmonitor-Schicht)') };
const CLOSING_TEXT = N_('eine Verbindung wird gerade getrennt');
const NOBODY_TEXT = N_('ohne Abnehmer');
const LANE_TEXT = N_('{role} „{lane}“');
const LANE_NAMES = {
  Programmieren: N_('Programmieren'), 'Gruppe senden': N_('Gruppe senden'), 'Gruppe senden (Cloud)': N_('Gruppe senden (Cloud)'), Online: N_('Online'),
  Projekt: N_('Projekt'), 'Linien-Scan': N_('Linien-Scan'), 'Linien-Scan, Gerät': N_('Linien-Scan, Gerät'), Gerät: N_('Gerät'),
};
const laneText = (lane, t) => (Object.hasOwn(LANE_NAMES, lane) ? t(LANE_NAMES[lane]) : String(lane));

export const isUniqueError = (code, detail) => code === 'status' && detail === NO_MORE_UNIQUE;

export function tunnelReasons(tunnels, t) {
  if (!tunnels || typeof tunnels !== 'object') return [];
  const idx = (a) => (Array.isArray(a) ? a.join(', ') : '');
  if (tunnels.state === 'unreadable') {
    const r = Object.hasOwn(UNREADABLE_REASON, tunnels.detail ?? '') ? t(UNREADABLE_REASON[tunnels.detail]) : String(tunnels.detail ?? '?');
    return [t(REASON_UNREADABLE, { reason: r })];
  }
  if (tunnels.state !== 'ok') return [];
  const out = [];
  for (const d of tunnels.duplicates ?? []) out.push(t(REASON_DUP, { address: iaText(d.address), indexes: idx(d.indexes) }));
  if (tunnels.own?.length) out.push(t(REASON_OWN, { indexes: idx(tunnels.own), ia: iaText(tunnels.deviceIa) }));
  if (tunnels.empty?.length) out.push(t(REASON_EMPTY, { indexes: idx(tunnels.empty) }));
  if (tunnels.deviceNone) out.push(t(REASON_DEVICE_NONE));
  if (!out.length) out.push(t(REASON_CLEAN));
  return out;
}

export function uniqueErrorText(err, t) {
  const code = err?.code;
  const detail = err?.detail ?? '';
  if (!isUniqueError(code, detail)) return null;
  const params = err?.params ?? {};
  const parts = [t(UNIQUE_TEXT)];
  const reasons = tunnelReasons(params.tunnels, t);
  if (reasons.length) parts.push(t(UNIQUE_REASON, { reasons: reasons.join('; ') }));
  if (params.tunnels?.state === 'secure') parts.push(t(UNIQUE_SECURE));
  if (Array.isArray(params.open)) {
    const items = params.open.map((o) => {
      if (o?.state === 'closing') return t(CLOSING_TEXT);
      const users = (o?.users ?? []).map((u) => { const r = ROLE_TEXT[u?.kind]; const name = r ? t(r) : String(u?.kind ?? '?'); return u?.lane ? t(LANE_TEXT, { role: name, lane: laneText(u.lane, t) }) : name; });
      return t(LAYER_TEXT[o?.layer] ?? LAYER_TEXT.link, { users: users.length ? users.join(', ') : t(NOBODY_TEXT) });
    });
    parts.push(items.length ? t(UNIQUE_OPEN, { list: items.join('; ') }) : t(UNIQUE_NONE));
  }
  return parts.join(' ');
}

export const AUTO_NONE = 'autoNone';
const AUTO_NONE_TEXT = N_('Automatisch: keine Schnittstelle war nutzbar. Geprüft: {list}.');
const AUTO_ITEM = N_('{name} ({reason})');
const AUTO_REASON = {
  probeBusy: N_('kein freier Tunnel'),
  probeSilent: N_('antwortet nicht'),
  timeout: N_('antwortet nicht'),
  connect: N_('Verbindung fehlgeschlagen'),
  bind: N_('Netzwerkkarte nicht nutzbar'),
  none: N_('nicht gefunden'),
  secureLogin: N_('Anmeldung (KNX IP Secure) fehlgeschlagen'),
  secureServer: N_('Authentifizierungscode passt nicht'),
  secureSession: N_('gesicherte Sitzung fehlgeschlagen'),
  secureNoAccess: N_('gesichert, keine Zugangsdaten'),
  secureNeedsTcp: N_('gesichert, nur über TCP'),
  busmonitorBusy: N_('Busmonitor braucht die Schnittstelle allein'),
  busmonitorUnsupported: N_('kein Busmonitor möglich'),
  busmonitorRouter: N_('Router ohne Busmonitor'),
};
const AUTO_REFUSED = N_('lehnt ab: {detail}');
const AUTO_REFUSED_WHY = N_('lehnt ab: {detail} – {reasons}');
const AUTO_OTHER = N_('Fehler {code}');

export function autoNoneText(err, t) {
  if (err?.code !== AUTO_NONE) return null;
  const tried = Array.isArray(err?.params?.tried) ? err.params.tried : [];
  const refused = (x) => { const why = tunnelReasons(x?.tunnels, t); return why.length ? t(AUTO_REFUSED_WHY, { detail: x.detail ?? '', reasons: why.join('; ') }) : t(AUTO_REFUSED, { detail: x.detail ?? '' }); };
  const reason = (x) => (x?.code === 'status' ? refused(x) : Object.hasOwn(AUTO_REASON, x?.code ?? '') ? t(AUTO_REASON[x.code]) : t(AUTO_OTHER, { code: String(x?.code ?? '') }));
  const list = tried.map((x) => t(AUTO_ITEM, { name: String(x?.name ?? x?.key ?? '?'), reason: reason(x) })).join('; ');
  return t(AUTO_NONE_TEXT, { list });
}
