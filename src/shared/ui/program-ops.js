import { N_ } from '../core/i18n.js';
import { CLOUD_ERROR_TEXT } from '../core/cloud-connect.js';
import { USB_ERROR_TEXT, usbIdOf } from '../core/usb-connect.js';
import { usbNotes } from './usb-info.js';
import { projectDeviceAt } from './usb-context.js';
import { isNoMoreConnections, NO_MORE_CONNECTIONS_TEXT, uniqueErrorText, autoNoneText } from '../core/bus-status-text.js';
import { LOAD_STATE_TEXT, loadStateKey } from '../core/device-info.js';
import { t, pt, locale } from './i18n.js';
import { handleSecureError } from './secure-access-prompt.js';
import { DOWNLOAD_PLUGIN_TEXT } from './program-menu.js';
import { PROGRAM_JOBS, QUEUE_TASKS, isCouplerDevice, isQueueTask } from '../core/program-jobs.js';
import { symbolsProgressText, symbolsTaskErrorText } from './symbols-text.js';
import { APDU_STD } from '../core/apdu.js';
import { kindText } from './program-kind-text.js';

const connectionOf = (s) => (s?.kind ? { kind: s.kind, ia: s.ia ?? null, ...(s.name && { name: s.name }), ...(s.chosen && { chosen: s.chosen }) } : null);

const PROG_FULL_TEXT = N_('Programmieren (Vollständig)');
const JOB_TEXT = {
  'prog-ia-full': N_('PA & Applikation'), 'prog-partial': N_('Programmieren (Partiell)'), 'prog-ia': N_('Physikalische Adresse'), 'prog-overwrite': N_('PA überschreiben'),
  'prog-app': N_('Programmieren (Appl.)'), 'unload-app': N_('Applikation entladen'), 'unload-all': N_('PA & Applikation entladen'), factory: N_('Werksreset'), restart: N_('Neustart'),
};
const ACTION_TYPE = {
  'prog-ia-full': 'iaFull', 'prog-partial': 'partial', 'prog-ia': 'ia', 'prog-overwrite': 'ia', 'prog-app': 'full', 'unload-app': 'unload', 'unload-all': 'unload', factory: 'factory', restart: 'restart', 'symbols-write': 'online',
};
const titleText = (action) => (action === 'symbols-write' ? pt('Symbole', 'Hochladen') : JOB_TEXT[action] ? t(JOB_TEXT[action]) : '');
const PHASE_TEXT = {
  probing: N_('Adresse prüfen'), waitProgMode: N_('Programmiertaste am Gerät drücken'), serialRead: N_('Seriennummer lesen'), writing: N_('Adresse schreiben'),
  verifying: N_('Adresse prüfen'), restarting: N_('Neustart'), checkProgMode: N_('Programmiermodus prüfen'), progModeOn: N_('Programmiermodus einschalten'), progModeOff: N_('Programmiermodus ausschalten'),
  waitCoupler: N_('Wartet, bis der Koppler wieder erreichbar ist'),
  pressButton: N_('Programmiertaste am Gerät drücken'),
  rfMultiType: N_('RF-Typ umschalten'),
  rfBidirTimeout: N_('Empfangsbereitschaft verlängern'),
  foreignProgMode: N_('Ein anderes Gerät ist im Programmiermodus – das gesuchte Gerät noch nicht. Bitte die Programmiertaste am richtigen Gerät drücken.'),
  multipleProgMode: N_('{n} Geräte sind im Programmiermodus – bitte bei allen außer einem die Taste erneut drücken.'),
};
const PHASE_FRACTION = { probing: 0, checkProgMode: 0, progModeOn: 0, waitProgMode: 0, pressButton: 0, multipleProgMode: 0, foreignProgMode: 0, serialRead: 0.2, progModeOff: 0.3, writing: 0.5, verifying: 0.75, rfMultiType: 0.8, rfBidirTimeout: 0.8, restarting: 0.9, done: 1 };
const stepWeight = (steps) => 1 / steps.length;
const RUNNING_TEXT = { full: N_('Herunterladen'), partial: N_('Herunterladen'), unloadApp: N_('Entladen'), unloadIa: N_('Entladen'), unloadAll: N_('Entladen'), factoryReset: N_('Zurücksetzen'), restart: N_('Gerät wird neu gestartet') };
const BYTES_TEXT = N_('{text} – {done} / {total} Byte');

const ERROR_TEXT = {
  noAddress: N_('Das Gerät hat keine physikalische Adresse.'),
  invalidDevices: N_('Die Geräteauswahl ist ungültig.'),
  serialMissing: N_('Das Gerät hat keine Seriennummer.'),
  serialUnusable: N_('Die Seriennummer ist nicht verwendbar (nur Nullen oder nur F).'),
  serialDuplicate: N_('Die Seriennummer kommt im Projekt mehrfach vor.'),
  serialNoReply: N_('Kein Gerät mit dieser Seriennummer antwortet.'),
  serialAmbiguous: N_('Mehrere Geräte antworten auf diese Seriennummer.'),
  oldIaInvalid: N_('Die alte physikalische Adresse ist ungültig.'),
  oldIaNoReply: N_('An der alten physikalischen Adresse antwortet kein Gerät.'),
  invalidIa: N_('Die physikalische Adresse ist ungültig.'),
  iaIsOwn: N_('Die physikalische Adresse ist die des Editors.'),
  iaOccupied: N_('Die physikalische Adresse {ia} wird bereits von einem anderen Gerät verwendet.'),
  multipleProgMode: N_('Mehr als ein Gerät ist im Programmiermodus.'),
  progModeUnsupported: N_('Dieses Gerät unterstützt das Schalten des Programmiermodus nicht.'),
  progModeNoReply: N_('Das Gerät antwortet nicht auf den Programmiermodus.'),
  progModeNotSet: N_('Das Gerät hat den Programmiermodus nicht übernommen.'),
  noProgMode: N_('Kein Gerät im Programmiermodus gefunden.'),
  foreignProgMode: N_('Es wurde nur ein anderes Gerät im Programmiermodus gefunden, nicht das gesuchte (Seriennummer {serial}).'),
  masterResetUnsupported: N_('Dieses Gerät unterstützt den Werkszustand (Master Reset) nicht.'),
  masterResetNoReply: N_('Das Gerät kann keinen Werkszustand – es wurde nur neu gestartet.'),
  unsupportedEraseCode: N_('Das Gerät unterstützt diesen Werkszustand (Erase Code) nicht – es wurde nichts verändert.'),
  accessDenied: N_('Das Gerät verweigert den Werkszustand (keine ausreichenden Rechte) – es wurde nichts verändert.'),
  maskUnknown: N_('Die Maske des Geräts ist unbekannt.'),
  rfNoDomain: N_('Das Gerät hat eine RF-Maske, liegt im Projekt aber nicht in einer RF-Linie oder einem RF-Segment.'),
  rfNoDomainAddress: N_('Für die RF-Linie bzw. das RF-Segment des Geräts fehlt die Domänenadresse – bitte in der Topologie eintragen oder neu erzeugen.'),
  rfMultiInArea: N_('Das Gerät ist ein RF-Multi-Gerät in der RF-Domäne eines Bereichs (Hauptlinie mit RF-Linien) – das ist nicht erlaubt. Bitte die RF-Domäne auf eine Linie oder ein Segment verkleinern.'),
  rfDoaTooSmall: N_('Domänenadresse zu klein (Mindestwert 0001:00000000) – bitte in der Topologie eine neue Domänenadresse erzeugen.'),
  rfNoCoupler: N_('Der Weg zum RF-Gerät führt über einen Medienkoppler, der im Projekt fehlt oder kein RF-Koppler ist – bitte den RF-Koppler anlegen oder das Werkzeug an die RF-Domäne anschließen.'),
  rfConnectionMismatch: N_('Der Weg zum RF-Gerät {address} wurde für die Verbindung {planned} geplant, der Auftrag läuft aber über {used} – es wurde nichts gesendet. Bitte das Gerät allein oder mit der passenden Verbindung programmieren.'),
  maskUnsupported: N_('Diese Maske wird noch nicht unterstützt.'),
  unsupportedMask: N_('Diese Maske wird noch nicht unterstützt.'),
  maskMismatch: N_('Die Maske des Geräts passt nicht zum Projekt.'),
  manufacturerMismatch: N_('Der Hersteller des Geräts passt nicht zum Projekt.'),
  incompatibleTargetDevice: N_('Die Kennung der Applikation im Gerät nennt einen Hersteller ({found}), der nicht zur Applikation ({expected}) passt – das Gerät wurde nicht verändert.'),
  targetInUse: N_('Mit diesem Gerät besteht über dieselbe Schnittstelle schon eine Verbindung eines anderen Auftrags.'),
  addressConflict: N_('Unter dieser physikalischen Adresse antworten mehrere Geräte – es wurde nichts geschrieben. Bitte die Topologie und die Adressen prüfen.'),
  differentProgramLoaded: N_('Im Gerät ist eine andere Applikation geladen als im Projekt – die Applikation passt nicht zum Gerät. Es wurde nichts geändert.'),
  ap2Unavailable: N_('Das zweite Applikationsprogramm (PEI-Programm) dieses Geräts fehlt im Projektkatalog oder lässt sich nicht lesen – bitte die Produktdaten mit dem PEI-Programm in den Projektkatalog aufnehmen. Es wurde nichts an das Gerät gesendet.'),
  ap2FullOnly: N_('Mit zweitem Applikationsprogramm (PEI) kann das Gerät nur vollständig programmiert werden.'),
  ap2Unsupported: N_('Das zweite Applikationsprogramm (PEI-Programm) dieses Geräts wird beim Programmieren noch nicht unterstützt – es wurde nichts an das Gerät gesendet.'),
  ap2Incompatible: N_('Das zweite Applikationsprogramm (PEI-Programm) dieses Geräts passt nicht zur Applikation (Ladeprozedur oder Maske) – es wurde nichts an das Gerät gesendet.'),
  ap2ProgramMismatch: N_('Im Gerät steht für das PEI-Programm (zweites Applikationsprogramm) eine andere Kennung als im Projekt – bitte das Gerät einmal vollständig programmieren. Es wurde nichts geändert.'),
  lsmUnknown: N_('Die Ladeprozedur der Applikation verlangt den Ladezustandsautomaten {lsm}, den die Maske {mask} nicht hat – es wurde nichts an das Gerät gesendet.'),
  moduleMerge: N_('Die Ladeprozedur der Applikation enthält Ladeschritte eines Moduls (MergeId {mergeId}), die sich nicht auflösen lassen – es wurde nichts an das Gerät gesendet.'),
  identityMismatch: N_('Die Kennung der Applikation im Plan stimmt nicht ({expected} erwartet, {actual} im Plan) – es wurde nichts an das Gerät gesendet.'),
  hardwareTypeMismatch: N_('Der Hardwaretyp des Geräts passt nicht zum Projekt.'),
  assocFormatUnknown: N_('Das Gerät meldet das Format seiner Assoziationstabelle nicht.'),
  assocFormatUnsupported: N_('Das Gerät meldet ein unbekanntes Format seiner Assoziationstabelle.'),
  assocFormatRange: N_('Die Assoziationstabelle passt nicht in das vom Gerät verlangte Format.'),
  secureUnsupported: N_('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
  secureNoSync: N_('Das Gerät antwortet nicht auf den gesicherten Zugriff – weder der Tool Key des Projekts noch der FDSK des Gerätezertifikats passen. Bitte das Gerätezertifikat prüfen oder das Gerät in den Werkszustand zurücksetzen.'),
  secureDeactivate: N_('Die Gerätesicherheit konnte nicht ausgeschaltet werden (Schritt „{step}“, Rückgabecode {returnCode}). Das Gerät bleibt gesichert; bitte erneut versuchen oder das Gerät zurücksetzen.'),
  secureInit: N_('Die sichere Inbetriebnahme des Geräts ist fehlgeschlagen (Schritt „{step}“, Rückgabecode {returnCode}).'),
  secureRestartLinkLost: N_('Das Gerät hat beim Neustart der sicheren Inbetriebnahme die Verbindung mitgenommen und ist nicht wieder erreichbar. Bitte den Vorgang wiederholen.'),
  proxyWhiteList: N_('Die zeitweise Freigabe des Geräts über den Security Proxy {address} ist fehlgeschlagen (Schritt „{step}“, Rückgabecode {returnCode}).'),
  secureTables: N_('Die Schlüssel der gesicherten Gruppenadressen sind unvollständig ({reason}) – es wurde nichts an das Gerät gesendet.'),
  secureNoCertificate: N_('Für die sichere Inbetriebnahme fehlt das Gerätezertifikat (FDSK) – bitte im Eigenschaften-Panel des Geräts hinzufügen.'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt nur {apdu} Oktette je Telegramm; für KNX Secure sind mindestens {minimum} nötig.'),
  noApplication: N_('Das Gerät hat kein Applikationsprogramm.'),
  downloadPlugin: DOWNLOAD_PLUGIN_TEXT,
  applicationNotLoadable: N_('Die Applikation dieses Produkts lässt sich laut Produktdaten nicht in das Gerät laden – es wurde nichts an das Gerät gesendet.'),
  noMaster: N_('Die Maskenbeschreibung (knx_master.xml) fehlt.'),
  inconsistentProduct: N_('Die Produktdaten sind unstimmig (Einsprung des Masterprogramms fehlt).'),
  notLoadable: N_('Dieses Gerät kann nicht über den Bus geladen werden. In der Produktdokumentation erfahren Sie, wie Sie das Gerät konfigurieren.'),
  noProcedure: N_('Die Applikation enthält keine passende Ladeprozedur.'),
  tables: N_('Die Tabellen des Geräts lassen sich nicht berechnen.'),
  segmentCouplerNoSegment: N_('Der Segmentkoppler liegt in keinem Segment – im Projekt einem Segment zuordnen.'),
  verify: N_('Das Gerät hat den geschriebenen Wert nicht bestätigt.'),
  rfCouplerNoReply: N_('Der Medienkoppler {ia} antwortet nicht – das RF-Gerät lässt sich nicht erreichen. Bitte Adresse und Verbindung des Kopplers prüfen. Hat der Medienkoppler noch keine physikalische Adresse, ihn zuerst programmieren.'),
  rfCouplerDoaMismatch: N_('Der Medienkoppler {ia} hat die Domänenadresse {have}, das Projekt {want} – Medienkoppler zuerst laden.'),
  rfCouplerNoRouter: N_('Der Medienkoppler {ia} hat kein Router-Objekt für die RF-Seite.'),
  rfCouplerRefused: N_('Der Medienkoppler {ia} lehnt das Öffnen bzw. Schließen für System-Broadcast ab (Rückgabecode {returnCode}).'),
  rfMultiSwitchFailed: N_('Das RF-Multi-Gerät {ia} ließ sich nicht auf RF Multi umschalten (Schritt {step}).'),
  rfSlowTimeoutFailed: N_('Das RF-Gerät {ia} bestätigte die verlängerte Empfangsbereitschaft nicht.'),
  doaVerifyFailed: N_('Das RF-Gerät hat die Domänenadresse nicht übernommen – beim Prüflesen kam eine andere Adresse zurück.'),
  verifyFailed: N_('Das Gerät hat den geschriebenen Wert nicht bestätigt.'),
  verifyMismatch: N_('Das Zurücklesen stimmt nicht mit dem Geschriebenen überein.'),
  lsmError: N_('Das Gerät meldet einen Ladefehler.'),
  lsmTimeout: N_('Das Gerät hat das Laden nicht rechtzeitig abgeschlossen.'),
  lsmUnexpected: N_('Das Gerät meldet einen unerwarteten Ladezustand.'),
  clearFilterTable: N_('Das Gerät hat die Filtertabelle nicht gelöscht.'),
  functionFailed: N_('Das Gerät hat die Funktion der Eigenschaft nicht ausgeführt.'),
  filterClear: N_('Das Gerät hat die Filtertabelle im Testmodus nicht gelöscht.'),
  rfDisconnectedExt: N_('Das Gerät hat das Umschalten des RF-Typs mit erweiterten Diensten (PropertyExt) nicht bestätigt.'),
  basePointerChanged: N_('Der Basiszeiger des Geräts hat sich verändert – der Vorgang wurde abgebrochen.'),
  crcMismatch: N_('Die Prüfsumme des Geräts passt nicht zu den geschriebenen Parametern – der Stand wurde nicht übernommen.'),
  noReply: N_('Das Gerät antwortet nicht.'),
  refused: N_('Das Gerät hat die Anfrage abgelehnt.'),
  closed: N_('Die Verbindung wurde getrennt.'),
  connectionClosed: N_('Die Verbindung zum Gerät wurde beendet, bevor die Programmierung abgeschlossen war.'),
  busError: N_('Beim Zugriff auf den Bus ist ein Fehler aufgetreten.'),
  compareMismatch: N_('Eine Prüfung im Ladeablauf ist fehlgeschlagen: Der Wert im Gerät weicht vom erwarteten ab.'),
  authorizeDenied: N_('Das Gerät gewährt keine ausreichende Zugriffsstufe zum Programmieren (Stufe {level}).'),
  resourceNotFound: N_('Das Gerät kennt ein Objekt oder eine Eigenschaft nicht, die der Ladeablauf braucht.'),
  blockTooLong: N_('Ein Datenblock ist länger als die ausgehandelte APDU-Länge erlaubt – dieser Block wurde nicht gesendet.'),
  apduUnknown: N_('Das Gerät hat seine maximale Telegrammlänge (APDU, PID 56) nicht gemeldet. Ohne diese Angabe gilt der Standardrahmen von {apdu} Oktetten; der Ablauf braucht {need} Oktette – dieser Block wurde nicht gesendet.'),
  masterReset: N_('Das Gerät hat den Master Reset mit einem Fehler beantwortet (Code {errorCode}).'),
  unsupported: N_('Das Gerät unterstützt einen dafür nötigen Dienst oder eine Eigenschaft nicht.'),
  baseAddressMissing: N_('Das Gerät meldet für das Objekt keine Basisadresse.'),
  addressRange: N_('Die Ladeprozedur greift auf den Speicherbereich ab {address} ({size} Byte) zu, der im Gerät nicht erlaubt oder nicht vorhanden ist – dieser Zugriff wurde nicht gesendet.'),
  missingImage: N_('Für einen Schritt der Ladeprozedur ({op}) fehlt der Speicherinhalt der Applikation – die Programmierung wurde abgelehnt.'),
  missingValue: N_('Für einen Schritt der Ladeprozedur ({op}) fehlt ein Wert ({name}) – die Programmierung wurde abgelehnt.'),
  unknownStep: N_('Die Ladeprozedur der Applikation enthält einen unbekannten Schritt ({op}) – es wurde nichts an das Gerät gesendet.'),
  unsupportedStep: N_('Die Ladeprozedur der Applikation enthält einen Schritt ({op}), der noch nicht unterstützt wird.'),
  badStep: N_('Die Ladeprozedur der Applikation enthält einen Schritt ({op}) mit unbrauchbaren Angaben – die Programmierung wurde abgelehnt.'),
  timeout: N_('Die Schnittstelle hat nicht rechtzeitig geantwortet.'),
  status: N_('Die Schnittstelle hat mit Fehler {detail} geantwortet.'),
  busy: N_('Es läuft bereits ein anderer Programmiervorgang.'),
  busmonitorActive: N_('Die Schnittstelle ist im Busmonitor-Modus.'),
  none: N_('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
  connect: N_('Verbindung fehlgeschlagen: {detail}'),
  notFound: N_('Der Auftrag ist dem Server nicht mehr bekannt.'),
  secureNoAccess: N_('Die Schnittstelle ist gesichert (KNX IP Secure) – für sie sind keine Zugangsdaten hinterlegt.'),
  secureNeedsTcp: N_('Der Tunnel ist gesichert (KNX IP Secure) und geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.'),
  secureLogin: N_('Anmeldung an der gesicherten Schnittstelle fehlgeschlagen – Benutzer oder Passwort stimmen nicht.'),
  secureServer: N_('Die Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus – der Code oder das Gerät stimmt nicht.'),
  secureSession: N_('Die gesicherte Sitzung mit der Schnittstelle konnte nicht aufgebaut werden ({detail}).'),
  routingKeyMissing: N_('Das Routing ist gesichert (KNX IP Secure), es fehlt der Backbone Key.'),
  ...CLOUD_ERROR_TEXT,
  ...USB_ERROR_TEXT,
};
const LSM_EVENT_TEXT = { 1: N_('Laden starten'), 2: N_('Laden abschließen'), 3: N_('Zusätzliche Ladesteuerung'), 4: N_('Entladen') };
const LSM_CODES = new Set(['lsmUnexpected', 'lsmError', 'lsmTimeout']);
const GENERIC = N_('Die Programmierung ist nicht möglich ({code}).');
const IP_CONFIG_FAILED = N_('Die physikalische Adresse ist gesetzt, die IP-Konfiguration wurde nicht geschrieben (Gerät nicht neu gestartet).');
const NOTE_IP_CONFIG_SKIPPED = N_('Die IP-Konfiguration wurde nicht geschrieben – das Gerät kann die Schritte nicht ausführen.');

function appIdText(id) {
  const h = String(id ?? '').toUpperCase();
  if (h.length === 10) return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8)}`;
  return h.length === 8 ? `${h.slice(0, 2)}-${h.slice(2, 6)}-${h.slice(6)}` : h;
}
function deviceText(found) {
  if (!found) return '';
  if (found.id) {
    const h = String(found.id).toUpperCase();
    return t('Applikation {id}', { id: h.length === 10 ? appIdText(h) : h });
  }
  const key = loadStateKey(found.state);
  if (key === 'unloaded') return pt('Rückfrage', 'Entladen');
  return key ? t(LOAD_STATE_TEXT[key]) : '';
}
const projectText = (p) => (p?.name ? `${p.name}${p.version ? `/${p.version}` : ''}` : '');

const addressText = (ia) => (Number.isInteger(ia) ? `${ia >> 12}.${(ia >> 8) & 15}.${ia & 255}` : String(ia ?? ''));

const lsmStateText = (n) => { const key = loadStateKey(n); return key ? t(LOAD_STATE_TEXT[key]) : String(n); };
function lsmDetail(code, raw) {
  if (!LSM_CODES.has(code) || !Number.isInteger(raw?.lsm) || !Number.isInteger(raw?.state)) return '';
  const e = LSM_EVENT_TEXT[raw.event];
  const params = { lsm: raw.lsm, event: e ? t(e) : String(raw.event ?? ''), state: lsmStateText(raw.state), wanted: (raw.wanted ?? []).map(lsmStateText).join(' / ') };
  return params.wanted ? t('LSM {lsm}, Ereignis „{event}“, gelesener Zustand „{state}“, erwartet „{wanted}“.', params) : t('LSM {lsm}, Ereignis „{event}“, gelesener Zustand „{state}“.', params);
}

export function appMessageOf(err) {
  const m = typeof err?.params?.message === 'string' ? err.params.message.trim() : '';
  return !m || err.code === 'busError' ? '' : m;
}

export function errorText(err) {
  const code = String(err?.code ?? '');
  const raw = err?.params ?? {};
  const params = { ...raw, coupler: addressText(raw.coupler), have: raw.have ?? '', want: raw.want ?? '', ia: addressText(raw.ia), progModeIa: addressText(raw.progModeIa), n: Number.isFinite(raw.timeoutMs) ? Math.round(raw.timeoutMs / 60000) : '', oldIa: addressText(raw.oldIa), detail: err?.detail ?? raw.detail ?? '', code, op: raw.op ?? '', name: raw.name ?? '', size: raw.size ?? '', ...(code === 'addressRange' && Number.isInteger(raw.address) ? { address: `0x${raw.address.toString(16).toUpperCase().padStart(4, '0')}` } : {}),
     ...(Number.isInteger(raw.ga) ? { ga: `${raw.ga >> 11}/${(raw.ga >> 8) & 7}/${raw.ga & 255}` } : {}),
    ...(code === 'differentProgramLoaded' || code === 'ap2ProgramMismatch' ? { found: appIdText(raw.found), expected: appIdText(raw.expected) } : {}) };
  const msg = isNoMoreConnections(code, params.detail) ? NO_MORE_CONNECTIONS_TEXT
    : code === 'maskMismatch' && raw.written === true ? N_('Das Gerät im Programmiermodus ist nicht kompatibel mit dem projektierten Applikationsprogramm (gelesen: {found}, erwartet: {expected}). Das Gerät hat jetzt die {ia}.')
    : code === 'maskMismatch' && Number.isInteger(raw.progModeIa) ? N_('Das Gerät im Programmiermodus ist nicht kompatibel mit dem projektierten Applikationsprogramm (gelesen: {found}, erwartet: {expected}). Es wurde nichts geschrieben.')
    : code === 'noProgMode' && Number.isFinite(raw.timeoutMs) && raw.timeoutMs >= 60000 ? (Math.round(raw.timeoutMs / 60000) === 1 ? N_('Kein Gerät im Programmiermodus nach einer Minute.') : N_('Kein Gerät im Programmiermodus nach {n} Minuten.'))
    : code === 'secureUnsupported' && (raw.reason === 'project' || raw.reason === 'notYet')
    ? N_('Für das Gerät ist die sichere Inbetriebnahme aktiviert (KNX Secure), aber der gesicherte Zugriff ist hier nicht möglich.')
    : code === 'tables' && raw.reason === 'duplicateFastAckSlot' ? N_('Der Fast-Ack-Slot {slot} ist in der RF-Domäne für die Gruppenadresse {ga} doppelt vergeben – es wurde nichts an das Gerät gesendet.')
    : code === 'tables' && raw.reason === 'proxyTableOverflow' ? N_('Die Proxy-Tabelle des Kopplers fasst höchstens {max} Gruppenadressen, das Projekt braucht {count} – es wurde nichts an das Gerät gesendet.')
      : code === 'secureTables' && raw.reason === 'tableTooBig' && raw.table === 'groupKeys' ? N_('Die Gruppenschlüssel-Tabelle der Applikation fasst höchstens {max} Einträge, das Projekt braucht {count} – es wurde nichts an das Gerät gesendet.')
        : code === 'secureTables' && raw.reason === 'tableTooBig' ? N_('Die Tabelle der Security-Individualadressen der Applikation fasst höchstens {max} Einträge, das Projekt braucht {count} – es wurde nichts an das Gerät gesendet.')
        : code === 'secureTables' && raw.reason === 'keyMissing' && raw.ga !== undefined ? N_('Für die Gruppenadresse {ga} fehlt der Gruppenschlüssel – es wurde nichts an das Gerät gesendet.')
        : code === 'noProcedure' && raw.reason === 'noLoadProcedures' && raw.detail === 'mergeOnly' ? N_('Die Ladeprozedur der Applikation (ProductProcedure) enthält nur Einschübe mit MergeId, aber keinen eigenen Ablauf – es wurde nichts an das Gerät gesendet.')
        : code === 'moduleMerge' && raw.reason === 'cycle' ? N_('Die Ladeschritte der Module verweisen im Kreis aufeinander (MergeId {mergeId}) – es wurde nichts an das Gerät gesendet.')
        : code === 'moduleMerge' && raw.reason === 'argMissing' ? N_('Für die Ladeschritte des Moduls {module} fehlt der Zahlenwert des Arguments {arg} – es wurde nichts an das Gerät gesendet.')
        : code === 'busError' && raw.message ? N_('Beim Zugriff auf den Bus ist ein Fehler aufgetreten: {message}')
        : code === 'differentProgramLoaded' && raw.found && raw.expected ? N_('Im Gerät ist eine andere Applikation geladen als im Projekt (Gerät {found}, Projekt {expected}) – die Applikation passt nicht zum Gerät. Es wurde nichts geändert.')
        : code === 'ap2ProgramMismatch' && raw.found && raw.expected ? N_('Im Gerät steht für das PEI-Programm (zweites Applikationsprogramm) eine andere Kennung als im Projekt (Gerät {found}, Projekt {expected}) – bitte das Gerät einmal vollständig programmieren. Es wurde nichts geändert.')
      : code === 'rfCouplerRefused' && (raw.pid === 79 || raw.pid === 114) ? (raw.returnCode === null ? N_('Der Medienkoppler {ia} hat das Umschalten des RF-Multi-Modus (PID {pid}) nicht beantwortet.') : N_('Der Medienkoppler {ia} lehnt das Umschalten des RF-Multi-Modus ab (PID {pid}, Rückgabecode {returnCode}).'))
      : code === 'rfCouplerRefused' && raw.returnCode === null ? N_('Der Medienkoppler {ia} hat das Öffnen bzw. Schließen für System-Broadcast nicht beantwortet.')
        : code === 'verifyFailed' && raw.coupler !== undefined && raw.coupler !== null ? N_('Das Gerät hat den geschriebenen Wert nicht bestätigt. Bei einem RF-Gerät hinter dem Medienkoppler {coupler} bitte den Koppler prüfen (Domänenadresse, physikalische Adresse, Funkverbindung).')
          : code === 'timeout' && err?.detail === 'ack' ? N_('Die Schnittstelle hat ein Telegramm nicht bestätigt – die Verbindung wurde beendet.')
            : code === 'unsupportedStep' && raw.reason === 'family' ? ERROR_TEXT.unsupported : ERROR_TEXT[code];
  const unique = uniqueErrorText({ code, detail: params.detail, params: raw }, t);
  const autoNone = autoNoneText({ code, params: raw }, t);
  let text = unique ?? autoNone ?? (msg ? t(msg, params) : t(GENERIC, params));
  const lsm = lsmDetail(code, raw);
  if (lsm) text += ` ${lsm}`;
  const appMessage = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (appMessage && !text.includes(appMessage)) text += ` ${t('Meldung der Applikation: {message}', { message: appMessage })}`;
  if (err?.unloaded) text += ` ${err.deviceUnloaded === false ? t('Applikation nicht geladen – Gerät erneut programmieren.') : t('Das Gerät wurde dabei entladen.')}`;
  if (err?.ipConfig) text += ` ${t(IP_CONFIG_FAILED)}`;
  return text;
}
const FULL_USED = new Set(['all', 'full']);
const titleOf = (r, item) => {
  const full = r.action === 'prog-partial' && FULL_USED.has(item?.fallback?.used);
  return full ? { kindText: t(PROG_FULL_TEXT), type: 'full' } : { kindText: r.title, type: r.type };
};

const ipReadHint = (state) => (state === 'failed' ? t('Die zugewiesene IP-Adresse konnte nicht aus dem Gerät gelesen werden.') : '');

const NOTE_NO_ASSOCIATION = N_('Die Applikation legt keine Assoziationstabelle an – {n} Verknüpfungen wurden nicht ins Gerät geschrieben (wie in der ETS6).');
const NOTE_NO_ASSOCIATION_ONE = N_('Die Applikation legt keine Assoziationstabelle an – 1 Verknüpfung wurde nicht ins Gerät geschrieben (wie in der ETS6).');
export const notesHint = (result) => (result?.notes ?? []).filter((x) => (x?.code === 'associationNotPlaced' && x.links > 0) || (x?.code === 'ipConfigSkipped' && x.reason === 'unsupported'))
  .map((x) => (x.code === 'ipConfigSkipped' ? t(NOTE_IP_CONFIG_SKIPPED) : t(x.links === 1 ? NOTE_NO_ASSOCIATION_ONE : NOTE_NO_ASSOCIATION, { n: x.links }))).join(' ');

const rfCloseHint = (result) => {
  const f = result?.rf?.couplerCloseFailed;
  return f ? t('Das Gerät ist programmiert, aber der Medienkoppler ließ sich danach nicht schließen ({reason}). Er schließt sich von selbst nach spätestens 10 Minuten.', { reason: errorText(f).replace(/[.\s]+$/, '') }) : '';
};

const APDU_IGNORED_ONE = N_('Koppler {couplers} antwortet nicht – nicht berücksichtigt.');
const APDU_IGNORED_MANY = N_('Koppler {couplers} antworten nicht – nicht berücksichtigt.');
const apduIgnoredHint = (apdu) => {
  const list = (apdu?.ignored ?? []).map((c) => c.address).filter(Boolean);
  return list.length ? t(list.length === 1 ? APDU_IGNORED_ONE : APDU_IGNORED_MANY, { couplers: list.join(', ') }) : '';
};

const APDU_SILENT = N_('Die Schnittstelle hat ihre maximale Telegrammlänge (APDU) nicht gemeldet – es wurde mit {apdu} programmiert, das dauert länger.');
export const apduSilentHint = (apdu) => (apdu?.interfaceSilent === true ? t(APDU_SILENT, { apdu: APDU_STD }) : '');

const NEGOTIATING = new Set(['full', 'partial', 'unloadApp', 'unloadAll']);
export function apduText(kind, a) {
  if (kind === 'symbols') return '';
  if (!NEGOTIATING.has(kind)) return t('{n} (Standardrahmen)', { n: APDU_STD });
  if (!Number.isInteger(a?.used)) return '';
  if (a.adapted && Number.isInteger(a.from)) return t('{n} (zurückgefallen von {from})', { n: a.used, from: a.from });
  const parts = [];
  if (Number.isInteger(a.device)) parts.push(t('Gerät {n}', { n: a.device }));
  if (Number.isInteger(a.way)) parts.push(t('Weg {n}', { n: a.way }));
  return parts.length ? `${a.used} (${parts.join(' · ')})` : String(a.used);
}
export { kindText };
const taskErrorText = (error) => symbolsTaskErrorText(error, (e) => (ERROR_TEXT[e?.code] || autoNoneText(e, t) ? errorText(e) : null));

const labelOf = (d) => d.label || [d.address, d.name].filter(Boolean).join(' ');
const stepsOf = (action) => (PROGRAM_JOBS[action] ?? QUEUE_TASKS[action]).map((s) => ({ ...s }));
const RANK = { error: 0, ask: 1, running: 2, queued: 3 };

export { isCouplerDevice };

const BATCH_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function batchId() {
  const c = globalThis.crypto;
  const bytes = typeof c?.getRandomValues === 'function' ? c.getRandomValues(new Uint8Array(16)) : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  return Array.from(bytes, (b) => BATCH_CHARS[b & 63]).join('');
}
const DEVICE_KEYS = ['id', 'label', 'address', 'name', 'adr', 'coupler', 'segmentCoupler', 'mask'];
const deviceBody = (d) => ({
  ...Object.fromEntries(DEVICE_KEYS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])),
  ...(d.offer && typeof d.offer === 'object' && { offer: { usable: d.offer.usable === true } }),
});
const actionFor = (action, d) => (action === 'prog-partial' && d.adr === false ? 'prog-ia-full' : action);

const RETRY_MAX_MS = 30_000;

export function createProgramOps(ctx, { onFinished, pollMs = 600, readOnly = () => false } = {}) {
  let alive = true;
  const scripted = [];
  const failed = [];
  const history = [];
  const subs = new Set();
  let seq = 0;
  const sweepFailed = () => {
    for (let i = failed.length - 1; i >= 0; i--) {
      const f = failed[i];
      const open = scripted.some((x) => x.project === f.project) || mirror.open.some((o) => o.e.project === f.project)
        || pending.some((p) => p.group.project === f.project);
      if (!open) { history.unshift(f.entry); failed.splice(i, 1); }
    }
  };
  const emit = () => { sweepFailed(); for (const fn of [...subs]) { try { fn(); } catch { } } };
  const stamp = () => Date.now();
  function setView(r, view) {
    r.view = view;
    const ask = (view?.items ?? []).find((x) => x.state === 'running' && x.ask?.kind === 'fullDownload')?.ask;
    if (!ask) r.askUntil = null;
    else if (r.askUntil === null || r.askUntil === undefined) r.askUntil = Number.isFinite(ask.remainingMs) ? stamp() + ask.remainingMs : null;
  }
  const startOf = (r) => ms(r.view?.startedAt) ?? r.startMs ?? null;
  const ms = (iso) => { const v = iso ? Date.parse(iso) : NaN; return Number.isFinite(v) ? v : null; };
  const num = (n) => Number(n).toLocaleString(locale());

  function entryOf(r, item, over = {}, fraction = 0, at = '') {
    const dev = r.devices.find((d) => d.id === item.id);
    const label = labelOf({ label: dev?.label, address: item.address ?? dev?.address, name: item.name ?? dev?.name });
    const kind = r.steps[r.steps.length - 1].kind;
    let state = item.state;
    let text;
    let hint = '';
    if (state === 'done') {
      text = item.upToDate ? t('Bereits aktuell') : t('Abgeschlossen');
      hint = [ipReadHint(item.ipRead), rfCloseHint(item.result), notesHint(item.result), apduIgnoredHint(item.apdu), apduSilentHint(item.apdu)].filter(Boolean).join(' ');
    } else if (state === 'error') {
      const appMsg = appMessageOf(item.error);
      if (appMsg) {
        text = appMsg;
        if (item.error.unloaded) hint = item.error.deviceUnloaded === false ? t('Applikation nicht geladen – Gerät erneut programmieren.') : t('Das Gerät wurde dabei entladen.');
        if (item.error.ipConfig) hint = [hint, t(IP_CONFIG_FAILED)].filter(Boolean).join(' ');
      } else text = isQueueTask(r.action) ? taskErrorText(item.error) : errorText(item.error);
    } else if (state === 'cancelled') {
      const res = item.result;
      const c = res?.cleanup;
      if (res?.unloaded !== true) text = t('Abgebrochen');
      else if (!c || (c.unloaded?.length > 0 && !(c.failed?.length > 0))) text = t('Abgebrochen. Das Gerät wurde dabei entladen.');
      else text = t('Abgebrochen. Das Entladen des Geräts ließ sich nicht bestätigen – es kann halb geladen sein.');
      if (item.deviceDone) hint = [ipReadHint(item.ipRead), rfCloseHint(res), notesHint(res)].filter(Boolean).join(' ');
    } else { state = 'skipped'; text = t('Übersprungen'); }
    if (item.projectError) {
      const note = t('Der Stand des Geräts konnte im Projekt nicht gespeichert werden ({detail}) – die Ladeflags stimmen womöglich nicht mit dem Gerät überein.', { detail: item.projectError.detail || item.projectError.code || '' });
      if (state === 'error') text += ` ${note}`; else hint = hint ? `${hint} ${note}` : note;
    }
    if (item.sentError) {
      const note = t('Der Übertragungsstand konnte im Projekt nicht gespeichert werden ({detail}) – die Symbole gelten weiter als geändert.', { detail: item.sentError.detail || item.sentError.code || '' });
      if (state === 'error') text = `${text.replace(/\.$/, '')}. ${note}`; else hint = [hint, note].filter(Boolean).join(' ');
    }
    if (state !== 'done') hint = [hint, apduIgnoredHint(item.apdu), apduSilentHint(item.apdu)].filter(Boolean).join(' ');
    const detail = { start: startOf(r), end: ms(r.view?.finishedAt) ?? stamp(), connection: connectionOf(r.view?.source) };
    return { key: `h${++seq}`, project: r.project, label, kind, ...titleOf(r, item), apduText: apduText(kind, item.apdu), state, text, hint, time: stamp(), fraction: state === 'done' ? 1 : fraction ?? 0, at: state === 'error' || state === 'cancelled' ? at : '', bytes: item.bytes?.known && Number.isFinite(item.bytes.done) ? { done: item.bytes.done, total: item.bytes.total } : null, ...detail, ...over };
  }

  const fractionOf = (r, x) => {
    const own = stepFractionOf(r, x);
    if (x?.part?.count > 1 && !(r.progress && r.progress.fraction !== null && r.progress.fraction !== undefined)) {
      const total = (x.part.index + (own ?? 0)) / x.part.count;
      return x.state === 'running' ? Math.min(0.99, Math.max(0.01, total)) : Math.min(1, total);
    }
    if (r.steps.length < 2) return own;
    if (r.progress && r.progress.fraction !== null && r.progress.fraction !== undefined) return own;
    const weights = r.steps.map(() => stepWeight(r.steps));
    const i = Math.min(r.i, r.steps.length - 1);
    const done = weights.slice(0, i).reduce((a, b) => a + b, 0);
    const total = done + weights[i] * (own ?? 0);
    return x?.state === 'running' ? Math.min(0.99, Math.max(0.01, total)) : Math.min(1, total);
  };

  const stepFractionOf = (r, x) => {
    const step = r.steps[r.i] ?? r.steps[0];
    if (x?.state === 'pending') return 0;
    if (r.progress && r.progress.fraction !== null && r.progress.fraction !== undefined) return r.progress.fraction;
    if (x?.work?.total > 0) return Math.min(x.state === 'running' ? 0.99 : 1, Math.max(0.01, x.work.done / x.work.total));
    if (x?.bytes?.known && x.bytes.total > 0) return Math.min(1, x.bytes.done / x.bytes.total);
    if (step.kind === 'ia') return PHASE_FRACTION[x?.phase] ?? 0;
    return x?.step?.count > 0 ? Math.min(1, x.step.index / x.step.count) : null;
  };

  const hasOwnText = (r, x) => !!r.progress?.text || x.state === 'pending' || (!isQueueTask(r.action) && (r.steps[r.i] ?? r.steps[0]).kind !== 'ia') || !!PHASE_TEXT[x.phase];

  function textOf(r, x) {
    const step = r.steps[r.i] ?? r.steps[0];
    if (r.progress?.text) return r.progress.text;
    if (step.kind === 'symbols') return x?.symbols ? symbolsProgressText(x.symbols.done, x.symbols.total) : t('Läuft …');
    if (x?.state === 'pending') return t('Wartet');
    if (step.kind === 'ia' && x?.phase === 'foreignProgMode') return t(PHASE_TEXT.foreignProgMode);
    if (step.kind === 'ia' && x?.phase === 'multipleProgMode') return t(PHASE_TEXT.multipleProgMode, { n: x.progModeCount ?? 2 });
    if (step.kind === 'ia') return t(PHASE_TEXT[x?.phase] ?? N_('Läuft …'));
    if (x?.phase === 'waitCoupler' && !x.bytes && !x.step) return t(PHASE_TEXT.waitCoupler);
    if (x?.phase === 'pressButton') return t(PHASE_TEXT.pressButton);
    const base = t(RUNNING_TEXT[step.kind] ?? RUNNING_TEXT.full);
    return x?.bytes?.known && x.bytes.total > 0 ? t(BYTES_TEXT, { text: base, done: num(x.bytes.done), total: num(x.bytes.total) }) : base;
  }

  function usbHints(r) {
    const key = r.view?.source?.key;
    if (!usbIdOf(key)) return [];
    const context = { deviceAt: (ia) => projectDeviceAt(ctx.projectModel?.(r.project), ia) };
    return usbNotes(ctx.connectionSelect?.usbInfo?.(key), context).map((n) => n.text);
  }
  function rowOf(r, x, key) {
    const step = r.steps[r.i] ?? r.steps[0];
    const dev = r.devices.find((d) => d.id === x?.id) ?? r.device;
    return {
      key, deviceId: x?.id ?? dev?.id, kind: step.kind, label: labelOf({ label: dev?.label, address: x?.address ?? dev?.address, name: x?.name ?? dev?.name }), ...titleOf(r, x),
      apduText: apduText(step.kind, x?.apdu), connection: connectionOf(r.view?.source), usbHints: usbHints(r), start: startOf(r), end: null, text: textOf(r, x), fraction: fractionOf(r, x), status: 'running', waiting: false, question: null, serialOffer: false, serialAll: false, scripted: !!r.progress?.text,
    };
  }
  const failedRow = (f) => ({
    project: f.project, key: f.entry.key, type: f.entry.type, connection: f.entry.connection, at: f.entry.at, bytes: f.entry.bytes ?? null, deviceId: f.deviceId, kind: f.kind, label: f.entry.label, kindText: f.kindText, start: f.entry.start ?? null, end: f.entry.end ?? f.entry.time, text: f.entry.text, fraction: f.fraction,
    status: 'error', waiting: false, serialOffer: false, serialAll: false, error: true, apduText: f.entry.apduText ?? '', canOpen: !!f.entry.open, log: f.entry.log ?? null,
  });
  const failedRows = () => failed.map(failedRow);

  const mirror = { server: null, open: [], failed: [], history: [], historyRev: null, wantRev: null, openIds: new Map(), jobs: new Map(), loaded: false };
  let reqSeq = 0;
  let appliedSeq = 0;
  let histSeq = 0;
  let histApplied = 0;
  let inflight = null;
  let again = false;
  let pollTimer = null;
  let failures = 0;
  const pending = [];
  const asked = new Map();
  const qapi = () => ctx.config?.api?.diagnostics?.device?.program?.queue ?? null;
  const itemOfEntry = (e) => { const items = e.view?.items ?? []; return items.find((x) => x.id === e.device?.id) ?? items[0] ?? null; };
  function jobFrom(e, r) {
    const device = { ...e.device };
    const steps = e.steps?.length ? e.steps.map((s) => ({ ...s })) : stepsOf(e.action);
    return Object.assign(r, {
      project: e.project, projectName: e.projectName, device, devices: [device], action: e.action, title: titleText(e.action), type: ACTION_TYPE[e.action] ?? 'full',
      steps, i: Math.min(Math.max(0, e.i ?? 0), steps.length - 1), mode: e.mode, startMs: e.startedAt ?? null, batch: e.batch ?? null,
    });
  }
  function openJobOf(e) {
    let r = mirror.jobs.get(e.id);
    if (!r) { r = { qid: e.id, progress: null, askUntil: null, view: null }; mirror.jobs.set(e.id, r); }
    jobFrom(e, r);
    setView(r, e.state === 'preparing' ? null : e.view ?? null);
    return r;
  }
  function closedOf(e) {
    const r = jobFrom(e, { qid: e.id, progress: null, askUntil: null, view: e.view ?? null });
    const x = itemOfEntry(e);
    const item = { ...(x ?? {}), id: e.device?.id, state: e.state, error: e.error ?? x?.error ?? null, deviceDone: x?.state === 'done' };
    const fraction = x ? fractionOf(r, x) ?? 0 : 0;
    const time = e.finishedAt ?? ms(e.view?.finishedAt) ?? stamp();
    const entry = entryOf(r, item, { key: e.id, time, start: e.startedAt ?? startOf(r), end: time }, fraction, x && hasOwnText(r, x) ? textOf(r, x) : '');
    if (e.state === 'cancelled' && e.reason === 'takeover') entry.text = t('Abgebrochen – Bearbeitung übernommen');
    if (isQueueTask(e.action)) entry.task = { device: e.device?.id, action: e.action };
    return { entry, project: e.project, deviceId: e.device?.id, kind: entry.kind, kindText: entry.kindText, fraction };
  }
  const QUEUE_OPEN = new Set(['queued', 'preparing', 'running', 'ask']);
  function applyState(seq, st) {
    if (!alive || seq <= appliedSeq || !Array.isArray(st?.entries)) return false;
    appliedSeq = seq;
    const known = new Set(st.entries.map((e) => e.id));
    const inBatch = (p) => p.batch && st.entries.some((e) => e.batch === p.batch && e.device?.id === p.device.id);
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      if (inBatch(p) || (p.bound && ((p.entryId && known.has(p.entryId)) || seq > p.knownAt))) pending.splice(i, 1);
    }
    if (mirror.server !== null && st.server !== mirror.server) { mirror.history = []; mirror.historyRev = null; mirror.jobs.clear(); }
    mirror.server = st.server ?? null;
    mirror.wantRev = st.historyRev;
    const openIds = new Map(st.entries.filter((e) => QUEUE_OPEN.has(e.state)).map((e) => [e.id, e.project]));
    for (const id of [...mirror.jobs.keys()]) if (!openIds.has(id)) mirror.jobs.delete(id);
    mirror.open = st.entries.filter((e) => QUEUE_OPEN.has(e.state)).map((e) => ({ e, r: openJobOf(e) }));
    mirror.failed = st.entries.filter((e) => e.state === 'error').map(closedOf);
    const ended = [...mirror.openIds].filter(([id]) => !openIds.has(id)).map(([, p]) => p);
    mirror.openIds = openIds;
    if (!mirror.loaded) { mirror.loaded = true; if (openIds.size) ctx.showOps?.(); }
    return ended;
  }
  function applyHistory(seq, h) {
    if (!alive || seq <= histApplied || !Array.isArray(h?.history)) return false;
    histApplied = seq;
    mirror.historyRev = h.historyRev;
    mirror.history = h.history.map((e) => closedOf(e).entry);
    return true;
  }
  async function loadHistory(q) {
    const seq = ++histSeq;
    let h;
    try { h = await q.history(); } catch { return false; }
    applyHistory(seq, h);
    return Array.isArray(h?.history);
  }
  async function afterState(q, st, ended) {
    if (st.historyRev === mirror.historyRev || await loadHistory(q)) failures = 0; else failures++;
    if (!alive) return;
    emit();
    for (const p of new Set(ended)) Promise.resolve(onFinished?.(p)).catch(() => {});
    askAccess();
  }
  async function cycle() {
    const q = qapi();
    if (!q) return;
    const seq = ++reqSeq;
    let st;
    try { st = await q.state(); } catch { failures++; return; }
    if (!Array.isArray(st?.entries)) { failures++; return; }
    const ended = applyState(seq, st);
    if (ended === false) return;
    await afterState(q, st, ended);
  }
  function act(call) {
    const q = qapi();
    if (!alive || !q) return Promise.resolve();
    const seq = ++reqSeq;
    return Promise.resolve().then(() => call(q)).then(async (st) => {
      const ended = applyState(seq, st);
      if (ended === false) { if (alive) refresh(); return true; }
      await afterState(q, st, ended);
      if (!inflight) schedulePoll();
      return true;
    }, () => { if (alive) refresh(); return false; });
  }
  function actHistory(call) {
    const q = qapi();
    if (!alive || !q) return Promise.resolve();
    const seq = ++histSeq;
    return Promise.resolve().then(() => call(q)).then((h) => { if (applyHistory(seq, h)) emit(); }, () => { if (alive) refresh(); });
  }
  const projectsOf = (project, list) => (project !== undefined ? [project] : [...new Set(list)].filter((p) => p !== undefined && p !== null && p !== ''));

  function askAccess() {
    if (!qapi()) return;
    for (const { e } of mirror.open) {
      const a = e.ask;
      if (a?.kind !== 'secureAccess' || readOnly(e.project)) continue;
      const k = `${e.id}:${a.n}`;
      const before = asked.get(k);
      if (before && stamp() < before.until) continue;
      const mark = { tries: (before?.tries ?? 0) + 1, until: Infinity };
      asked.set(k, mark);
      const answer = (yes) => act((q) => q.answer(e.id, yes)).then((ok) => { if (ok === false) mark.until = stamp() + Math.min(pollMs * 2 ** Math.min(mark.tries, 16), RETRY_MAX_MS); });
      let retried = false;
      const retry = () => { retried = true; return answer(true); };
      Promise.resolve().then(() => handleSecureError({ api: ctx.config?.api, unlockProject: ctx.unlockProjectFor, project: e.project, code: a.code, retry }))
        .catch(() => {}).then(() => { if (!retried && alive) answer(false); });
    }
  }

  const lockedDevice = (project, id) => scripted.some((j) => j.lock && j.project === project && j.device?.id === id);
  function startMirror({ project, projectName, devices, action, oldIas, payload = null }) {
    const group = { project, projectName, action, oldIas, payload };
    const order = [...devices.filter(isCouplerDevice), ...devices.filter((d) => !isCouplerDevice(d))];
    const rows = order.map((device) => ({ qid: `v${++seq}`, group, device, deferred: lockedDevice(project, device.id) }));
    const queued = mirror.open.length > 0 || rows[0].deferred;
    pending.push(...rows);
    emit();
    const now = rows.filter((p) => !p.deferred);
    if (now.length) sendStart(group, now);
    schedulePoll();
    return queued ? { ok: true, queued: true } : { ok: true };
  }
  function sendStart(group, rows) {
    const { project, projectName, action, oldIas } = group;
    const batch = batchId();
    const task = isQueueTask(action);
    const { id, label, address, name } = rows[0].device;
    const body = task ? { project, projectName, device: { id, label, address, name }, ...group.payload, batch }
      : { project, projectName, action, devices: rows.map((p) => deviceBody(p.device)), batch, ...(oldIas && { oldIas }) };
    for (const p of rows) p.batch = body.batch;
    const drop = () => { for (const p of rows) { const i = pending.indexOf(p); if (i >= 0) pending.splice(i, 1); } };
    act(async (qq) => {
      let st;
      try { st = await (task ? qq.startSymbols(body) : qq.start(body)); } catch (e) { drop(); failLocal(group, rows.filter((p) => !p.discarded).map((p) => p.device), e); throw e; }
      const started = new Set(Array.isArray(st?.started) ? st.started : []);
      const entryFor = (p) => (st?.entries ?? []).find((x) => (started.size ? started.has(x.id) : x.batch === body.batch) && x.device?.id === p.device.id) ?? null;
      for (const p of rows) {
        const e = entryFor(p);
        if (p.discarded) { if (e) act((q2) => q2.cancel(e.id)); continue; }
        p.bound = true;
        p.entryId = e?.id ?? null;
        p.knownAt = reqSeq;
      }
      return st;
    });
  }
  function failLocal(group, devices, e) {
    const data = e?.data && typeof e.data === 'object' ? e.data : null;
    const err = data ? { code: data.code, params: data.params, detail: data.detail } : { code: 'connect', detail: e?.message ?? String(e) };
    const said = typeof data?.error === 'string' && (!ERROR_TEXT[data.code] || data.code === 'notFound') ? data.error : '';
    for (const d of devices) {
      const a = actionFor(group.action, d);
      const r = { devices: [d], project: group.project, action: a, title: titleText(a), type: ACTION_TYPE[a], steps: stepsOf(a), i: 0, view: null, progress: null, startMs: stamp() };
      const entry = entryOf(r, { id: d.id, state: 'error', error: err }, said ? { text: said } : {});
      failed.push({ entry, project: group.project, deviceId: d.id, kind: entry.kind, kindText: entry.kindText, fraction: 0 });
    }
    emit();
  }
  function releaseDeferred() {
    const free = pending.filter((p) => p.deferred && !lockedDevice(p.group.project, p.device.id));
    const groups = new Map();
    for (const p of free) { p.deferred = false; groups.set(p.group, [...(groups.get(p.group) ?? []), p]); }
    for (const [group, rows] of groups) sendStart(group, rows);
  }
  function discardPending(key) {
    const i = pending.findIndex((p) => p.qid === key);
    if (i < 0) return false;
    const p = pending[i];
    p.discarded = true;
    pending.splice(i, 1);
    if (p.bound && p.entryId) act((q) => q.cancel(p.entryId));
    emit();
    return true;
  }
  const pendingRow = (p, active) => {
    const a = actionFor(p.group.action, p.device);
    return {
      key: p.qid, type: ACTION_TYPE[a], deviceId: p.device.id, kind: stepsOf(a)[0].kind, label: labelOf(p.device), kindText: titleText(a), apduText: '', start: null, end: null,
      text: active && active.project !== p.group.project ? t('Wartet (Auftrag in Projekt {name} läuft)', { name: active.projectName || active.project }) : t('Wartet'),
      fraction: 0, status: 'queued', waiting: false, serialOffer: false, serialAll: false, queued: true, project: p.group.project,
    };
  };
  const pollDelay = () => (failures > 1 ? Math.min(pollMs * 2 ** Math.min(failures - 1, 16), Math.max(pollMs, RETRY_MAX_MS)) : pollMs);
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (alive && qapi() && (mirror.openIds.size || !mirror.loaded || pending.length || failures || mirror.historyRev !== mirror.wantRev)) pollTimer = setTimeout(() => { pollTimer = null; refresh(); }, pollDelay());
  }
  function refresh() {
    if (!alive || !qapi()) return Promise.resolve();
    if (inflight) { again = true; return inflight; }
    clearTimeout(pollTimer);
    pollTimer = null;
    inflight = (async () => {
      try {
        do { again = false; await cycle(); } while (again && alive);
      } catch (e) { console.warn('Stand der Programmier-Warteschlange:', e); } finally { inflight = null; schedulePoll(); }
    })();
    return inflight;
  }
  function serverRows() {
    const active = mirror.open.find((o) => o.e.state !== 'queued')?.e ?? null;
    return [...mirror.failed.map(failedRow), ...mirror.open.map(({ e, r }) => {
      if (e.state === 'queued') {
        return {
          key: e.id, type: r.type, deviceId: e.device?.id, kind: r.steps[0].kind, label: labelOf(r.device), kindText: r.title, apduText: '', start: null, end: null,
          text: active && active.project !== e.project ? t('Wartet (Auftrag in Projekt {name} läuft)', { name: active.projectName || active.project }) : t('Wartet'),
          fraction: 0, status: 'queued', waiting: false, serialOffer: false, serialAll: false, queued: true, project: e.project,
        };
      }
      if (e.ask?.kind === 'secureAccess') return failedRow(closedOf({ ...e, state: 'error', error: e.error ?? { code: e.ask.code } }));
      const x = e.state === 'preparing' ? null : itemOfEntry(e);
      const item = !x ? { id: e.device?.id, state: 'running' } : x.state === 'pending' || x.state === 'running' ? x : { ...x, state: 'running' };
      const a = e.ask;
      const waiting = a?.kind === 'progButton';
      const src = x?.ask?.kind === 'fullDownload' ? x.ask : a;
      const question = a?.kind === 'fullDownload' ? { kind: 'fullDownload', device: deviceText(src?.found), project: projectText(src?.project), until: r.askUntil ?? null } : null;
      return {
        ...rowOf(r, item, e.id), project: e.project, waiting, question, serialOffer: waiting && a.serialOffer === true, serialAll: waiting && a.serialOffer === true && a.serialAll === true,
        text: question ? t('Wartet auf Antwort') : textOf(r, item), status: waiting || question ? 'ask' : 'running',
      };
    })];
  }
  const sorted = (rows) => rows.map((r, i) => [r, i]).sort((a, b) => RANK[a[0].status] - RANK[b[0].status] || a[1] - b[1]).map(([r]) => r);

  function cancelScripted(j) {
    if (j.canceling) return;
    j.canceling = true;
    emit();
    try { j.onCancel?.(); } catch (e) { console.warn('Abbrechen des Laufs:', e); }
  }
  const scriptedRows = () => scripted.map((j) => ({
    key: j.qid, deviceId: j.device.id, kind: 'online', label: labelOf(j.device), kindText: j.title, type: j.type, connection: j.connection, start: j.startMs, end: null,
    text: j.canceling ? t('Wird abgebrochen …') : j.text || t('Läuft …'), fraction: j.fraction, status: 'running', waiting: false, question: null, serialOffer: false, serialAll: false, scripted: true, apduText: j.apdu ? String(j.apdu) : '', project: j.project, lock: j.lock, log: j.log,
  }));
  function cancelQueued(key) {
    const j = scripted.find((x) => x.qid === key);
    if (j) cancelScripted(j);
    else if (!discardPending(key)) act((q) => q.cancel(key));
  }

  const ops = {
    start({ project, projectName, devices, action, oldIas }) {
      if (!alive || !qapi()) return { error: 'unavailable' };
      if (!devices?.length || !PROGRAM_JOBS[action]) return { error: 'unavailable' };
      return startMirror({ project, projectName, devices, action, oldIas });
    },
    startTask({ project, projectName, device, action, payload }) {
      if (!alive || !qapi()?.startSymbols || !device?.id || !isQueueTask(action)) return { error: 'unavailable' };
      return startMirror({ project, projectName, devices: [device], action, payload });
    },
    lastEnded(project, deviceId, action) {
      const list = [...mirror.failed.map((f) => f.entry), ...mirror.history].filter((x) => x.project === project && x.task?.device === deviceId && x.task.action === action);
      return list.reduce((a, b) => (a && a.time >= b.time ? a : b), null)?.key ?? null;
    },
    cancelAll({ project, localOnly = false } = {}) {
      const projects = projectsOf(project, [...mirror.open.map((o) => o.e.project), ...pending.map((p) => p.group.project)]);
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i];
        if ((localOnly && !p.deferred) || (project !== undefined && p.group.project !== project)) continue;
        p.discarded = true;
        pending.splice(i, 1);
      }
      for (const j of [...scripted]) if (project === undefined || j.project === project) cancelScripted(j);
      if (!localOnly) for (const p of projects) if (!readOnly(p)) act((q) => q.cancelAll(p));
      emit();
    },
    cancelJob: cancelQueued,
    track({ project, projectName, device, title, type = 'online', onCancel, lock = false }) {
      if (!alive) return null;
      const j = { qid: `q${++seq}`, project, projectName, device, title, type, onCancel, lock: lock === true, log: [], startMs: stamp(), text: '', fraction: null, apdu: null, connection: null, canceling: false };
      scripted.push(j);
      emit();
      return {
        key: j.qid,
        progress({ text, fraction, apdu, connection, cancelable } = {}) {
          if (!scripted.includes(j)) return;
          if (cancelable === true) j.canceling = false;
          if (typeof text === 'string') j.text = text;
          if (connection !== undefined) j.connection = connectionOf(connection);
          if (Number.isInteger(apdu) && apdu > 0) j.apdu = apdu;
          if (fraction !== undefined) j.fraction = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : null;
          emit();
        },
        log(kind, text) {
          if (!scripted.includes(j) || typeof text !== 'string' || !text) return;
          j.log.push({ at: stamp(), kind: ['ok', 'warn', 'error'].includes(kind) ? kind : 'info', text });
          if (j.log.length > 1000) j.log.shift();
          emit();
        },
        finish({ state = 'done', text = '', hint = '', open = null } = {}) {
          const i = scripted.indexOf(j);
          if (i < 0) return undefined;
          scripted.splice(i, 1);
          const ok = state === 'done';
          const entry = {
            key: `h${++seq}`, project, label: labelOf(device), kind: 'online', type, kindText: title, apduText: j.apdu ? String(j.apdu) : '', connection: j.connection, state, text: text || (ok ? t('Abgeschlossen') : state === 'cancelled' ? t('Abgebrochen') : t('Fehler')), hint, time: stamp(),
            fraction: ok ? 1 : j.fraction ?? 0, at: '', log: j.log, start: j.startMs, end: stamp(), open: typeof open === 'function' ? open : null, canOpen: typeof open === 'function',
          };
          if (state === 'error') failed.push({ entry, project, deviceId: device.id, kind: 'online', kindText: title, fraction: j.fraction ?? 0 });
          else { history.unshift(entry); if (history.length > 500) history.length = 500; }
          emit();
          if (j.lock && alive) releaseDeferred();
          return entry.key;
        },
      };
    },
    open(key) {
      const e = history.find((x) => x.key === key) ?? failed.find((f) => f.entry.key === key)?.entry;
      if (!e?.open) return false;
      e.open();
      return true;
    },
    setOpener(key, fn) {
      const e = history.find((x) => x.key === key) ?? failed.find((f) => f.entry.key === key)?.entry;
      if (!e) return;
      e.open = typeof fn === 'function' ? fn : null;
      e.canOpen = !!e.open;
      emit();
    },
    cancelQueued,
    cancel() {
      const active = mirror.open.find((o) => o.e.state !== 'queued')?.e;
      if (active) act((q) => q.cancel(active.id));
    },
    useSerial(key, { all = false } = {}) { act((q) => q.useSerial(key, { all: all === true })); },
    answer(key, yes) { act((q) => q.answer(key, yes === true)); },
    setProgress(key, text, fraction = null) {
      const j = mirror.jobs.get(key);
      if (!j) return;
      j.progress = text === null || text === undefined ? null : { text: String(text), fraction };
      emit();
    },
    dismiss(key) {
      const i = failed.findIndex((f) => f.entry.key === key);
      if (i < 0) {
        if (mirror.open.some((o) => o.e.id === key && o.e.ask?.kind === 'secureAccess')) act((q) => q.answer(key, false));
        else if (mirror.failed.some((f) => f.entry.key === key)) act((q) => q.dismiss(key));
        return;
      }
      history.unshift(failed[i].entry);
      failed.splice(i, 1);
      emit();
    },
    clearHistory({ project } = {}) {
      if (project === undefined) history.length = 0;
      else for (let i = history.length - 1; i >= 0; i--) if (history[i].project === project) history.splice(i, 1);
      emit();
      for (const p of projectsOf(project, mirror.history.map((h) => h.project))) if (!readOnly(p)) actHistory((q) => q.clearHistory({ project: p }));
    },
    removeHistory(key) {
      const i = history.findIndex((h) => h.key === key);
      if (i < 0) {
        const h = mirror.history.find((x) => x.key === key);
        if (h) actHistory((q) => q.clearHistory({ project: h.project, entry: key }));
        return;
      }
      history.splice(i, 1);
      emit();
    },
    clearDone({ project } = {}) {
      let n = 0;
      for (let i = history.length - 1; i >= 0; i--) if (history[i].state === 'done' && (project === undefined || history[i].project === project)) { history.splice(i, 1); n++; }
      if (n) emit();
      for (const p of projectsOf(project, mirror.history.filter((h) => h.state === 'done').map((h) => h.project))) if (!readOnly(p)) actHistory((q) => q.clearHistory({ project: p, state: 'done' }));
    },
    state({ project } = {}) {
      const mine = (x) => project === undefined || x.project === project;
      const active = mirror.open.find((o) => o.e.state !== 'queued')?.e ?? null;
      const lock = (x) => (readOnly(x.project) ? { ...x, locked: true } : x);
      const rows = sorted([...failedRows(), ...serverRows().map(lock), ...scriptedRows(), ...pending.map((p) => pendingRow(p, active))].filter(mine));
      const serverOpen = mirror.open.some((o) => mine(o.e)) || pending.some((p) => mine(p.group));
      const hist = mirror.history.length ? [...history, ...mirror.history.map(lock)].filter(mine).sort((a, b) => b.time - a.time) : history.filter(mine);
      return {
        running: scripted.some(mine) || serverOpen,
        queued: mirror.open.filter((o) => o.e.state === 'queued' && mine(o.e)).length + pending.filter((p) => mine(p.group)).length, rows, history: hist,
      };
    },
    busy(project, deviceId) {
      if (scripted.some((j) => j.lock && j.project === project && j.device?.id === deviceId)) return 'running';
      const mine = mirror.open.filter((o) => o.e.project === project && o.e.device?.id === deviceId);
      if (mine.some((o) => o.e.state !== 'queued')) return 'running';
      return mine.length || pending.some((p) => p.group.project === project && p.device.id === deviceId) ? 'queued' : null;
    },
    refresh,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    destroy() { for (const j of [...scripted]) cancelScripted(j); alive = false; clearTimeout(pollTimer); pollTimer = null; subs.clear(); scripted.length = 0; failed.length = 0; pending.length = 0; },
  };
  return ops;
}
