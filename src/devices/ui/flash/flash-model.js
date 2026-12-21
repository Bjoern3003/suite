import { t, locale } from '../../../shared/ui/i18n.js';
import { fmtBytes } from '../../../shared/core/format.js';
const portOf = (node) => node?.found?.port ?? node?.live?.port ?? null;
const usbOf = (node) => node?.found?.usb ?? node?.live?.usb ?? null;
import { foundFields, firmwareOfProject } from '../devices-found.js';
import { knxWay, progressView as filesProgress, estimateText } from '../files/files-model.js';

export const WAY_IDS = ['rp-drive', 'rp-usb', 'ota', 'esp-usb', 'knx'];

const identOf = (p) => ({ text: `${p.vendorId}:${p.productId}:${p.usbSerial ?? ''}`, vendorId: p.vendorId, productId: p.productId, serialNumber: p.usbSerial ?? undefined });
function knownChip(found) {
  const d = String(found.drive?.serial ? found.drive.chip ?? '' : '').toLowerCase();
  if (d === 'rp2040' || d === 'rp2350') return d;
  const c = found.port?.state === 'ok' ? found.port.chip : null;
  return c === 'esp32' ? 'esp' : c === 'rp2040' ? 'rp' : null;
}
export const driveIdent = (d) => `${d.id}|${d.since ?? ''}|${d.bootloader?.boardId ?? ''}`;
export const effectiveChip = (way, deviceChip = null) => deviceChip ?? way?.chipKnown ?? null;
const chipFrom = (c, exact = false) => { const s = String(c ?? '').toLowerCase(); return s.startsWith('esp32') ? 'esp' : s === 'rp2350' ? (exact ? 'rp2350' : 'rp') : s === 'rp2040' ? (exact ? 'rp2040' : 'rp') : null; };
export function reportedChipsOf(node) {
  const found = node?.found ?? node?.live ?? null;
  const list = [
    found?.drive?.chip ? chipFrom(found.drive.chip, true) : null,
    found?.port?.chip ? chipFrom(found.port.chip) : null,
    found?.usb?.chip ? chipFrom(found.usb.chip) : null,
    node?.chip?.info?.chip ? chipFrom(node.chip.info.chip) : null,
    node?.managed?.chip ? chipFrom(node.managed.chip) : null,
  ];
  return [...new Set(list.filter(Boolean))];
}
export const fileChipOf = (a) => (a?.kind === 'esp-app' || (a?.kind === 'esp-complete' && a.otaApp) ? 'esp' : a?.kind === 'uf2' ? a.chip : a?.kind === 'bin' || a?.kind === 'gzip' ? 'rp' : null);
export const chipsFit = (file, target) => file === null || target === null || (file === 'esp' ? target === 'esp' : target !== 'esp' && (file === 'rp' || target === 'rp' || file === target));

export function flashWays(node, state = {}, env = {}) {
  const found = node?.found ?? node?.live ?? null;
  if (!found || state.askLocked) return [];
  const ways = [];
  const drive = found.drive;
  const port = portOf(node);
  const usb = usbOf(node);
  if (drive?.kind === 'bootloader' && drive.mount) ways.push({ id: 'rp-drive', mount: drive.mount, chip: drive.chip ?? null, ident: driveIdent(drive) });
  if (port?.chip === 'rp2040' && port.kind !== 'bootloader' && port.path) ways.push({ id: 'rp-usb', path: port.path, ident: identOf(port) });
  if (found.mdns?.otaPort && found.mdns.addresses?.length) ways.push({ id: 'ota', deviceId: found.mdns.id, host: found.mdns.addresses[0], chipKnown: knownChip(found) });
  if (port?.chip === 'esp32' && port.path && state.espLocal) ways.push({ id: 'esp-usb', local: true, path: port.path, comName: port.path, portName: null, usbId: null, ident: identOf(port) });
  else if (env.webSerial && (state.localUsb === false || (state.webSerial && usb?.chip === 'esp32' && !port?.path))) {
    if (usb?.chip === 'esp32') ways.push({ id: 'esp-usb', granted: true, usbId: usb.id, portName: null, comName: null, ident: Number.isInteger(usb.usb?.vendorId) ? { text: '', vendorId: usb.usb.vendorId, productId: usb.usb.productId } : null });
  } else if (env.webSerial) {
    if (port?.chip === 'esp32' && port.path) ways.push({ id: 'esp-usb', portName: env.bridge ? port.path : null, comName: port.path, usbId: usb?.id ?? null, ident: identOf(port) });
    else if (usb?.chip === 'esp32') ways.push({ id: 'esp-usb', portName: null, comName: null, usbId: usb.id, ident: Number.isInteger(usb.usb?.vendorId) ? { text: '', vendorId: usb.usb.vendorId, productId: usb.usb.productId } : null });
  }
  const knx = knxWay(node, state);
  const esp32 = knownChip(found) === 'esp' || found.port?.chip === 'esp32' || found.usb?.chip === 'esp32';
  if (knx?.address && !esp32) ways.push({ id: 'knx', address: knx.address });
  return ways;
}

export function flashHint(node, state = {}) {
  const found = node?.found ?? node?.live ?? null;
  if (!found || state.localUsb !== false || state.espLocal) return null;
  const esp = found.port?.chip === 'esp32' && Boolean(found.port.path);
  return esp && !found.usb ? t('Ein ESP32 lässt sich auf diesem Server-Betriebssystem nicht direkt über USB aufspielen – über „Remote-USB verbinden“ (Web Serial) oder per OTA.') : null;
}

export const deviceIdOf = (node) => { const f = node?.found ?? node?.live ?? null; return f?.port?.deviceId ?? f?.usb?.deviceId ?? (f?.drive?.kind === 'openknx' ? f.drive.board : null) ?? null; };

export const runningFirmware = (node) => { const found = node?.found ?? node?.live ?? null; return found ? foundFields(found).firmware : null; };

export const presetFirmware = (node) => runningFirmware(node) ?? node?.managed?.firmware ?? firmwareOfProject((node?.found ?? node?.live ?? null)?.project) ?? null;

export const deviceSnOf = (node) => { const found = node?.found ?? node?.live ?? null; return (found ? foundFields(found).serial : null) ?? node?.managed?.serial ?? null; };
export function flashJobFor(node, state, visible = () => true) {
  const all = [...(state?.flash?.values() ?? [])].filter((ev) => ev.mode !== 'esp-info' && visible(ev));
  const sn = deviceSnOf(node);
  const byTile = all.filter((ev) => ev.tile && ev.tile === node?.key);
  const list = byTile.length ? byTile : all.filter((ev) => ev.sn && ev.sn === sn);
  if (!list.length) return null;
  const running = list.filter((ev) => ev.running === true);
  const pool = running.length ? running : list;
  return pool.reduce((a, b) => ((b.run ?? 0) > (a.run ?? 0) ? b : a));
}

export const runningVersion = (node) => { const found = node?.found ?? node?.live ?? null; return found ? foundFields(found).version ?? null : null; };

export const placeOf = (node) => {
  const locations = (node?.found ?? node?.live ?? null)?.project?.locations;
  const first = (Array.isArray(locations) ? locations : []).map((levels) => (Array.isArray(levels) ? levels : []).map((l) => l?.name).filter(Boolean)).find((names) => names.length);
  return first ? first.join(' > ') : '';
};

const espChipPart = (chip) => { const c = String(chip ?? '').toLowerCase(); return c.startsWith('esp32') && c !== 'esp32' ? `, ESP32-${c.slice(5).toUpperCase()}` : ''; };
const KIND_TEXT = {
  uf2: (a) => t('{chip}-Firmware (UF2), {size}', { chip: a.chip === 'rp2040' || a.chip === 'rp2350' ? a.chip.toUpperCase() : 'RP2040/RP2350', size: sizeText(a.size) }),
  'esp-app': (a) => t('OTA-Image (ESP32{chip}), {size}', { chip: espChipPart(a.chip), size: sizeText(a.size) }),
  'esp-complete': (a) => t('Factory-Image (ESP32{chip}), {size}', { chip: espChipPart(a.chip), size: sizeText(a.size) }),
  gzip: (a) => t('Komprimiertes OTA-Image (.bin.gz) für RP2040/RP2350, {size}', { size: sizeText(a.size) }),
  bin: (a) => t('Rohes Programm-Image (.bin), {size}', { size: sizeText(a.size) }),
  invalid: () => t('Beschädigte UF2-Datei'),
  unknown: () => t('Unbekannte Datei'),
};
export const sizeText = (n) => fmtBytes(n, locale());

export const kindText = (analysis) => (KIND_TEXT[analysis?.kind] ?? KIND_TEXT.unknown)(analysis ?? {});

export const knxText = (analysis) => (analysis?.knx
  ? t('OpenKNX-Kennzeichnung: Firmware {number}, Applikationsversion {version}, Revision {revision}', { number: analysis.knx.firmwareNumberText, version: analysis.knx.applicationVersion, revision: analysis.knx.firmwareRevision })
  : null);

const reject = (code, text) => ({ ok: false, reject: { code, text }, warn: null, notes: [], plan: null });

const mismatchWarn = (analysis) => (analysis.check?.result === 'mismatch'
  ? { code: 'mismatch', text: t('Die Datei trägt die Firmware-Nummer {expected}, auf dem Gerät läuft {actual}. Das ist eine andere Firmware – wirklich aufspielen?', { expected: analysis.check.expectedText, actual: analysis.check.actualText }) }
  : null);

export function judge(way, analysis, { deviceChip = null } = {}) {
  const r = judgeFile(way, analysis);
  const target = effectiveChip(way, deviceChip);
  const file = analysis?.kind === 'esp-complete' ? 'esp' : fileChipOf(analysis);
  if (r.ok && !chipsFit(file, target)) {
    return { ok: false, reject: { code: 'chip', text: t('Die Datei ({file}) passt nicht zum Chip des Geräts ({device}).', { file: file.toUpperCase(), device: target.toUpperCase() }) }, warn: null, notes: [], plan: null };
  }
  return r;
}

function judgeFile(way, analysis) {
  if (!analysis) return { ok: false, reject: null, warn: null, notes: [], plan: null };
  const k = analysis.kind;
  const notes = [];
  if (k === 'invalid') return reject('invalid', t('Die Datei ist keine gültige UF2-Datei ({reason}).', { reason: errorText('rp', analysis.error) }));
  if (k === 'unknown') return reject('unknown', t('Diese Datei ist keine Firmware, die Devices kennt (erwartet: .uf2, .bin oder .bin.gz).'));

  if (way.id === 'rp-drive' || way.id === 'rp-usb') {
    if (k === 'esp-app' || k === 'esp-complete') return reject('esp-for-rp', t('Das ist ein ESP32-Image, keine Firmware für einen RP2040/RP2350. Wähle eine .uf2.'));
    if (k !== 'uf2') return reject('bin-for-rp', t('Per USB wird eine .uf2 gebraucht. Eine .bin lässt sich nur über das Netzwerk (OTA) aufspielen.'));
    if (way.id === 'rp-drive' && way.chip && analysis.chip && way.chip.toLowerCase() !== analysis.chip) {
      return reject('chip', t('Die Datei ist für einen {file}, das Gerät ist ein {device}.', { file: analysis.chip.toUpperCase(), device: way.chip }));
    }
    if (!analysis.knx) notes.push(t('Die Datei trägt keine OpenKNX-Kennzeichnung; ob sie zur laufenden Firmware passt, lässt sich nicht prüfen.'));
    return { ok: true, reject: null, warn: way.id === 'rp-usb' ? mismatchWarn(analysis) : null, notes, plan: { mode: 'rp' } };
  }

  if (way.id === 'knx') {
    if (k === 'esp-app' || k === 'esp-complete') return reject('esp-for-rp', t('Das ist ein ESP32-Image, keine Firmware für einen RP2040/RP2350. Wähle eine .uf2.'));
    if (k === 'uf2' && analysis.chip !== 'rp2040') return reject('chip', t('Das Update über den KNX-Bus gibt es nur für den RP2040; die Datei ist für einen {file}.', { file: String(analysis.chip ?? '?').toUpperCase() }));
    if (k === 'uf2' && !analysis.knx) notes.push(t('Die Datei trägt keine OpenKNX-Kennzeichnung; ob sie zum Gerät passt, lässt sich nicht prüfen.'));
    const time = estimateText(transferBytes(analysis));
    if (time) notes.push(t('Die Übertragung über den KNX-Bus ist langsam (400 bis 570 Byte/s): etwa {time}.', { time }));
    return { ok: true, reject: null, warn: null, notes, plan: { mode: 'knx', chip: 'rp2040' } };
  }

  if (way.id === 'ota') {
    if (k === 'esp-complete' && analysis.otaApp) return { ok: true, reject: null, warn: null, notes: [t('Per Netzwerk wird nur die Applikation aus dem Factory-Image aufgespielt (Partition ota_0). Bootloader und Partitionstabelle bleiben unverändert.')], plan: { mode: 'ota', chip: 'esp' } };
    if (k === 'esp-complete') return reject('complete-for-ota', t('Ein komplettes ESP32-Image (*.factory.bin) lässt sich nicht per OTA aufspielen – nur das Applikations-Image (firmware.bin). Das komplette Image geht per USB.'));
    if (k === 'esp-app') return { ok: true, reject: null, warn: null, notes, plan: { mode: 'ota', chip: 'esp' } };
    if (k === 'uf2') {
      if (!analysis.knx) notes.push(t('Die Datei trägt keine OpenKNX-Kennzeichnung; ob sie zur laufenden Firmware passt, lässt sich nicht prüfen.'));
      notes.push(t('Die UF2 wird in das OTA-Image (.bin, gzip) umgewandelt und hochgeladen; das Gerät muss ein RP2040/RP2350 sein.'));
      return { ok: true, reject: null, warn: mismatchWarn(analysis), notes, plan: { mode: 'ota', chip: analysis.chip } };
    }
    return { ok: true, reject: null, warn: null, notes: [...notes, t('Das Gerät muss ein RP2040/RP2350 sein; die Datei wird gzip-komprimiert hochgeladen.')], plan: { mode: 'ota', chip: 'rp2040' } };
  }

  if (k === 'uf2') return reject('uf2-for-esp', t('Das ist eine UF2-Datei für einen RP2040/RP2350, keine Firmware für einen ESP32. Wähle eine .bin.'));
  if (k === 'esp-app') return { ok: true, reject: null, warn: null, notes, plan: { mode: 'esp', kind: 'app' } };
  if (k === 'esp-complete') return { ok: true, reject: null, warn: null, notes: [t('Das komplette Image wird ab Adresse 0x0 geschrieben und ersetzt Bootloader, Partitionstabelle und Applikation.')], plan: { mode: 'esp', kind: 'factory' } };
  return reject('not-esp', t('Das ist kein ESP32-Image (erwartet: firmware.bin oder *.factory.bin).'));
}

const CHIP_NAME = { esp: 'ESP32', rp2040: 'RP2040', rp2350: 'RP2350', rp: 'RP2040/RP2350' };
export function noWayReason(ways, analysis, { deviceChip = null } = {}) {
  if (!analysis) return null;
  const file = analysis.kind === 'esp-complete' ? 'esp' : fileChipOf(analysis);
  if (file && deviceChip && !chipsFit(file, deviceChip)) return t('Die Datei ist für einen {fileChip}. Das Gerät ist ein {deviceChip}.', { fileChip: CHIP_NAME[file] ?? String(file).toUpperCase(), deviceChip: CHIP_NAME[deviceChip] ?? String(deviceChip).toUpperCase() });
  if (!ways?.length || ways.some((w) => judge(w, analysis).ok)) return null;
  const k = analysis.kind;
  if (k === 'esp-complete' && !ways.some((w) => w.id === 'esp-usb')) return t('Ein Factory-Image geht nur über USB. Das Gerät ist aktuell nicht über USB angeschlossen.');
  if ((k === 'esp-app' || k === 'bin' || k === 'gzip') && !ways.some((w) => w.id === 'ota')) return t('Ein OTA-Image geht nur über das Netzwerk. Das Gerät ist aktuell nicht im Netzwerk erreichbar.');
  return judge(ways[0], analysis).reject?.text ?? null;
}

export function bestWay(ways, analysis) {
  if (!ways.length) return null;
  return (analysis && ways.find((w) => judge(w, analysis).ok)) || ways[0];
}

const PHASES = {
  rp: {
    check: () => t('Datei wird geprüft …'),
    prelude: () => t('Das Gerät speichert seine Zustände …'),
    touch: () => t('Das Gerät startet in den Bootloader …'),
    'wait-drive': () => t('Warten auf das Bootloader-Laufwerk …'),
    copy: (p) => t('Kopieren: {done} von {total}', { done: sizeText(p.done ?? 0), total: sizeText(p.total ?? 0) }),
    eject: () => t('Warten auf den Neustart des Geräts …'),
    confirm: () => t('Warten, bis das Gerät wieder am USB erscheint …'),
    'restart-wait': () => t('Warten auf Neustart …'),
    done: () => t('Fertig'),
  },
  ota: {
    queued: () => t('Wird gestartet …'),
    invite: () => t('Das Gerät wird angesprochen …'),
    auth: () => t('Anmeldung am Gerät …'),
    connect: () => t('Warten auf die Verbindung des Geräts …'),
    upload: (p) => t('Hochladen: {done} von {total}', { done: sizeText(p.done ?? 0), total: sizeText(p.total ?? 0) }),
    finish: () => t('Das Gerät schreibt die Firmware …'),
    'restart-wait': () => t('Warten auf Neustart …'),
    done: () => t('Fertig'),
  },
  esp: {
    reset: () => t('Das Gerät wird in den Bootloader versetzt …'),
    sync: () => t('Verbindung zum Bootloader …'),
    detect: () => t('Chip wird erkannt …'),
    read: () => t('Gerätedaten werden gelesen …'),
    attach: () => t('Flash wird vorbereitet …'),
    baud: () => t('Übertragungsrate wird eingestellt …'),
    erase: () => t('Flash wird gelöscht …'),
    write: (p) => t('Schreiben: {done} von {total}', { done: sizeText(p.done ?? 0), total: sizeText(p.total ?? 0) }),
    verify: () => t('Prüfsumme wird geprüft …'),
    reboot: () => t('Das Gerät startet neu …'),
    done: () => t('Fertig'),
  },
};
const COUNTED = { rp: 'copy', ota: 'upload', esp: 'write' };

export const transferBytes = (analysis) => (analysis?.kind === 'uf2' ? Math.round((analysis.size ?? 0) / 2) : (analysis?.size ?? 0));

export function progressView(mode, event = {}) {
  if (mode === 'knx') return filesProgress(event);
  const phase = event.phase ?? '';
  const text = (PHASES[mode]?.[phase] ?? (() => t('Läuft …')))(event);
  const counted = COUNTED[mode] === phase && event.total > 0;
  return { fraction: counted ? Math.min(1, (event.done ?? 0) / event.total) : null, text };
}

const RP_ERRORS = {
  empty: () => t('Die Datei ist leer'),
  'esp-image': () => t('Das ist ein ESP32-Image, keine UF2-Datei'),
  'not-uf2': () => t('Das ist keine UF2-Datei'),
  'bad-size': () => t('Die Größe passt nicht zu einer UF2-Datei'),
  'bad-block': () => t('Ein Block der UF2-Datei ist beschädigt'),
  'no-family': () => t('Die UF2-Datei nennt keinen Chip'),
  'wrong-family': () => t('Die UF2-Datei ist nicht für einen RP2040/RP2350'),
  'mixed-family': () => t('Die UF2-Datei mischt mehrere Chips'),
  'no-target': () => t('Es gibt weder einen Anschluss noch ein Laufwerk'),
  'bad-drive': () => t('Das Laufwerk ist kein UF2-Bootloader'),
  'chip-mismatch': () => t('Der Chip des Laufwerks passt nicht zur Datei'),
  'touch-failed': () => t('Das Gerät ließ sich nicht in den Bootloader schicken (Anschluss belegt oder ohne Zugriff). BOOTSEL-Taste beim Einstecken halten und über das Laufwerk aufspielen'),
  'no-drive': () => t('Nach dem Anstoßen erschien kein Bootloader-Laufwerk'),
  'ambiguous-drive': () => t('Es erschienen mehrere neue Laufwerke – welches gemeint ist, lässt sich nicht sagen'),
  'copy-failed': () => t('Das Kopieren auf das Laufwerk ist fehlgeschlagen'),
  'drive-lost': () => t('Das Laufwerk ist während des Kopierens verschwunden'),
  'no-reboot': () => t('Das Gerät hat nach dem Kopieren nicht neu gestartet'),
  unconfirmed: () => t('Die Firmware wurde vollständig kopiert, der Neustart des Geräts ließ sich aber nicht bestätigen: es erschien nicht wieder am USB. Bitte prüfen, ob das Gerät läuft (ggf. kurz aus- und einstecken).'),
};
const OTA_ERRORS = {
  invalid: () => t('Die Datei passt nicht zu diesem Gerät'),
  'not-app-image': () => t('Per OTA geht nur ein Applikations-Image, kein komplettes Image'),
  'esp-image-for-rp': () => t('Das ist ein ESP32-Image, keine Firmware für einen RP2040/RP2350'),
  'wrong-chip': () => t('Die Datei ist für einen anderen Chip'),
  'unknown-image': () => t('Unbekannter Dateityp (erwartet: .uf2, .bin oder .bin.gz)'),
  'auth-required': () => t('Das Gerät verlangt ein Passwort für das OTA'),
  'auth-failed': () => t('Das Passwort des Geräts wurde nicht angenommen'),
  'no-response': () => t('Das Gerät antwortet nicht auf die Einladung zum OTA'),
  'bad-answer': () => t('Das Gerät hat unerwartet geantwortet'),
  'listen-failed': () => t('Dieser Rechner konnte keinen Port für die Verbindung des Geräts öffnen'),
  'device-not-connected': () => t('Das Gerät hat sich nicht mit diesem Rechner verbunden (Firewall?)'),
  'upload-error': () => t('Beim Hochladen ist ein Fehler aufgetreten'),
  'device-error': () => t('Das Gerät meldet einen Fehler'),
  aborted: () => t('Abgebrochen'),
};
const ESP_ERRORS = {
  'unsupported-platform': () => t('Das Aufspielen direkt vom Programm wird auf diesem Betriebssystem nicht unterstützt'),
  'wrong-port': () => t('Der gewählte Anschluss gehört nicht zu diesem Gerät (andere USB-Kennung) – es wurde nichts gesendet'),
  unsupported: () => t('Dieser Browser kann Web Serial nicht (Chrome oder Edge, https oder localhost)'),
  'port-denied': () => t('Der Anschluss wurde nicht freigegeben'),
  cancelled: () => t('Es wurde kein Anschluss gewählt'),
  'port-not-found': () => t('Der Anschluss ist nicht mehr da'),
  'open-failed': () => t('Der Anschluss lässt sich nicht öffnen'),
  busy: () => t('Der Anschluss wird von einem anderen Programm benutzt'),
  'port-lost': () => t('Die Verbindung zum Gerät ist abgebrochen'),
  'no-sync': () => t('Der ROM-Bootloader des ESP32 antwortet nicht (BOOT-Taste halten und erneut versuchen)'),
  'unsupported-chip': () => t('Dieser Chip wird nicht unterstützt'),
  'bad-image': () => t('Das Image passt nicht zum Chip'),
  'image-too-big': () => t('Die Firmware ist zu groß für den Speicher des Geräts'),
  'command-failed': () => t('Der Bootloader hat einen Befehl abgelehnt'),
  'timeout-response': () => t('Der Bootloader hat nicht rechtzeitig geantwortet'),
  timeout: () => t('Das Aufspielen hat zu lange gedauert'),
  aborted: () => t('Abgebrochen'),
  'md5-mismatch': () => t('Die Prüfsumme im Flash passt nicht zur Datei'),
  'flash-empty': () => t('Der Flash des Geräts ist leer'),
  'baud-failed': () => t('Die Übertragungsrate ließ sich nicht umstellen'),
  'bad-args': () => t('Ungültige Angaben'),
};
const KNX_ERRORS = {
  aborted: () => t('Abgebrochen'),
  noUpdateSupport: () => t('Das Gerät meldet kein Firmware-Update über den Bus (das gibt es nur beim RP2040 mit aktuellem Dateitransfer-Modul).'),
};
const SERVER_ERRORS = {
  internal: () => t('Interner Fehler im Programm'),
};

export function errorText(mode, code) {
  const table = mode === 'rp' ? RP_ERRORS : mode === 'ota' ? OTA_ERRORS : mode === 'knx' ? KNX_ERRORS : ESP_ERRORS;
  return (table[code] ?? SERVER_ERRORS[code] ?? (() => t('Unbekannter Fehler ({code})', { code: String(code ?? '') })))();
}

const ESP_ERASED_PHASES = new Set(['erase', 'write', 'verify']);

export function verifyView(verify, { app = '', version = '', needsRestart = false, knx = false } = {}) {
  if (!verify?.state) return null;
  if (needsRestart) return { text: t('Die Firmware ist aufgespielt. Bitte das Gerät neu starten.'), warn: true };
  if (verify.defaultIa === true) {
    if (verify.state === 'other') return { text: verify.version ? t('Die Firmware wurde aufgespielt, auf dem Gerät läuft aber {version}, und zwar unter der Standardadresse 15.15.255 – die Physikalische Adresse muss neu gesetzt werden.', { version: verify.version }) : t('Die Firmware wurde aufgespielt, auf dem Gerät läuft aber eine andere Firmware, und zwar unter der Standardadresse 15.15.255 – die Physikalische Adresse muss neu gesetzt werden.'), warn: true };
    if (verify.state !== 'ok') return { text: t('Die Firmware wurde aufgespielt; das Gerät meldet sich unter der Standardadresse 15.15.255 – die Physikalische Adresse muss neu gesetzt werden.'), warn: true };
    return { text: t('{app} {version} läuft, aber unter der Standardadresse 15.15.255 – die Physikalische Adresse muss neu gesetzt werden.', { app: app || t('Firmware'), version: verify.version ?? version }).replace(/\s+/g, ' ').trim(), warn: true };
  }
  if (verify.state === 'ok') return { text: t('{app} {version} läuft', { app: app || t('Firmware'), version: verify.version ?? version }).replace(/\s+/g, ' ').trim(), warn: false };
  if (verify.state === 'other') return { text: verify.version ? t('Die Firmware wurde aufgespielt, auf dem Gerät läuft aber {version}.', { version: verify.version }) : t('Die Firmware wurde aufgespielt, auf dem Gerät läuft aber eine andere Firmware.'), warn: true };
  if (verify.state === 'timeout') return { text: knx ? t('Die Firmware wurde aufgespielt, das Gerät hat sich aber nicht zurückgemeldet. Es ist womöglich auf die Standardadresse 15.15.255 zurückgefallen und über diese Verbindung dort nicht erreichbar.') : t('Die Firmware wurde aufgespielt, das Gerät hat sich aber nicht zurückgemeldet.'), warn: true };
  return { text: t('Die Firmware wurde aufgespielt.'), warn: false };
}

export function resultView(mode, result = {}, { rp = false, phase = null } = {}) {
  if (result.ok) {
    if (mode === 'knx') return { ok: true, text: result.text ?? t('Die Firmware wurde übertragen, das Gerät startet neu und installiert sie.'), hint: null };
    return { ok: true, text: mode === 'rp' ? t('Die Firmware wurde aufgespielt, das Gerät startet neu.') : mode === 'ota' ? t('Die Firmware wurde hochgeladen, das Gerät startet neu.') : t('Die Firmware wurde aufgespielt und geprüft, das Gerät startet neu.'), hint: null };
  }
  const unconfirmed = mode === 'rp' && result.error === 'unconfirmed';
  return { ok: false, ...(unconfirmed ? { unconfirmed: true } : {}), text: result.text ?? errorText(mode, result.error), hint: result.error === 'no-response' ? otaHint(rp) : noDriveHint(mode, result) ?? (mode === 'esp' && ESP_ERASED_PHASES.has(phase) ? t('Der Flash des Geräts war schon gelöscht oder teilweise beschrieben: das Gerät läuft erst wieder, wenn die Firmware erneut vollständig aufgespielt wurde.') : null) };
}

const noDriveHint = (mode, result) => (mode === 'rp' && result.error === 'no-drive' && result.message === 'linux'
  ? t('Unter Linux ohne Desktop wird das Bootloader-Laufwerk nicht von selbst eingehängt: das Laufwerk „RPI-RP2“ von Hand einhängen (z. B. mit „udisksctl mount -b /dev/sdX1“ oder „mount“) und die Firmware dann über das Laufwerk aufspielen.')
  : null);

const otaHint = (rp) => (rp
  ? t('OTA ist am Gerät womöglich nicht freigegeben: das Gerät in den Programmiermodus schalten oder in der ETS den Parameter für OTA auf „immer“ (nicht „nie“) stellen.')
  : t('OTA ist am Gerät womöglich nicht freigegeben: das Gerät in den Programmiermodus schalten.'));
