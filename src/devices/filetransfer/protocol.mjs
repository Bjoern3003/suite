import { N_ } from '../../shared/core/i18n.js';
import { crc16Modbus } from '../checksum/crc.mjs';

export const OBJECT_INDEX = 159;
export const CMD = Object.freeze({
  format: 0, exists: 1, rename: 2, upload: 40, download: 41, remove: 42, info: 43, list: 80, mkdir: 81, rmdir: 82, cancel: 90, version: 100, fwUpdate: 101, features: 102,
});
export const FEATURE = Object.freeze({ resume: 0x01, update: 0x02 });
export const HEARTBEAT_MS = 30000;
export const DIR_FILE = 1;
export const DIR_FOLDER = 2;
export const PATH_MAX_BYTES = 200;

export const DEVICE_ERRORS = Object.freeze({
  0x01: ['fsStart', N_('Das Dateisystem des Geräts konnte nicht gestartet werden')],
  0x02: ['format', N_('Das Formatieren des Dateisystems ist fehlgeschlagen')],
  0x03: ['fsNotReady', N_('Das Dateisystem des Geräts ist nicht bereit')],
  0x04: ['pkgTooBig', N_('Die Paketgröße ist größer als das Gerät erlaubt')],
  0x41: ['fileOpen', N_('Die Datei ist schon geöffnet')],
  0x42: ['fileCantOpen', N_('Die Datei kann nicht geöffnet werden')],
  0x43: ['fileNotOpen', N_('Die Datei ist nicht geöffnet')],
  0x44: ['fileDelete', N_('Die Datei kann nicht gelöscht werden')],
  0x45: ['fileRename', N_('Die Datei kann nicht umbenannt werden')],
  0x46: ['fileSeek', N_('Die Position in der Datei ist nicht erreichbar')],
  0x47: ['fileWrite', N_('Die Datei konnte nicht vollständig geschrieben werden')],
  0x81: ['dirOpen', N_('Der Ordner ist schon geöffnet')],
  0x82: ['dirCantOpen', N_('Der Ordner kann nicht geöffnet werden')],
  0x83: ['dirNotOpen', N_('Der Ordner ist nicht geöffnet')],
  0x84: ['dirDelete', N_('Der Ordner kann nicht gelöscht werden')],
  0x85: ['dirCreate', N_('Der Ordner kann nicht angelegt werden')],
  0x86: ['dirEnd', N_('Der Ordner enthält keine weiteren Dateien')],
});

export const TRANSFER_ERRORS = Object.freeze({
  noReply: N_('Das Gerät antwortet nicht'),
  closed: N_('Die Verbindung zum Gerät wurde beendet'),
  unreachable: N_('Das Gerät ist über die gewählte KNX-Verbindung nicht erreichbar'),
  noFileTransfer: N_('Das Gerät unterstützt den Dateitransfer nicht (kein Dateitransfer-Modul, OFM-FileTransferModule)'),
  badResponse: N_('Das Gerät hat unerwartet geantwortet'),
  crc: N_('Prüfsummenfehler bei der Übertragung'),
  sequence: N_('Das Gerät hat eine falsche Paketnummer gemeldet'),
  tooManyErrors: N_('Zu viele Übertragungsfehler'),
  aborted: N_('Abgebrochen'),
  heartbeat: N_('Das Gerät hat die Datei wegen zu langer Pause geschlossen'),
  apduTooSmall: N_('Der Weg zum Gerät erlaubt zu kleine Telegramme für den Dateitransfer'),
  pathInvalid: N_('Ungültiger Pfad: absolut mit „/“ beginnen, keine Steuerzeichen'),
  pathTooLong: N_('Der Pfad ist zu lang für ein Telegramm'),
  tooDeep: N_('Die Ordner sind zu tief verschachtelt (mehr als {max} Ebenen)'),
  tooLarge: N_('Die Datei ist zu groß für diese Paketgröße (höchstens 65535 Pakete)'),
  noUpdateSupport: N_('Das Gerät unterstützt kein Firmware-Update über den Bus'),
  versionIncompatible: N_('Die Version des Dateitransfer-Moduls im Gerät ({version}) passt nicht'),
  sizeMismatch: N_('Die Datei im Gerät hat nach der Übertragung eine andere Größe ({size} statt {expected} Byte)'),
  firmwareCrcMismatch: N_('Die Prüfsumme der übertragenen Firmware stimmt nicht – die Firmware wurde nicht eingespielt. Bitte erneut hochladen.'),
});

export class FileTransferError extends Error {
  constructor(code, { device = null, params = null, text = null } = {}) {
    const t = text ?? TRANSFER_ERRORS[code] ?? N_('Dateitransfer fehlgeschlagen');
    super(params ? t.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : t);
    this.name = 'FileTransferError';
    this.code = code;
    this.device = device;
    this.text = t;
    this.params = params;
  }
}

export function deviceError(status) {
  const known = DEVICE_ERRORS[status];
  if (known) return new FileTransferError(known[0], { device: status, text: known[1] });
  return new FileTransferError('device', { device: status, text: N_('Das Gerät meldet den Fehler 0x{code}'), params: { code: status.toString(16).toUpperCase().padStart(2, '0') } });
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

export function pathBytes(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[\u0000-\u001f\u007f]/.test(path)) throw new FileTransferError('pathInvalid');
  const b = enc.encode(path);
  if (b.length + 1 > PATH_MAX_BYTES) throw new FileTransferError('pathTooLong');
  return Uint8Array.from([...b, 0]);
}

export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export const u16le = (v) => Uint8Array.from([v & 0xff, (v >> 8) & 0xff]);
export const readU16be = (b, o = 0) => (b[o] << 8) | b[o + 1];
export const readU32be = (b, o = 0) => ((b[o] * 0x1000000) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0;

export const uploadStart = ({ pkg, resume = false, path, legacy = false }) => concat(Uint8Array.from([0, 0, pkg]), legacy ? new Uint8Array(0) : Uint8Array.from([resume ? 1 : 0]), pathBytes(path));
export const uploadPacket = (seq, payload) => concat(u16le(seq), Uint8Array.from([payload.length]), payload);
export const UPLOAD_END = Uint8Array.from([0xff, 0xff]);
export const downloadStart = ({ pkg, path }) => concat(Uint8Array.from([0, 0, pkg]), pathBytes(path));
export const downloadRequest = (seq) => u16le(seq);

export function checkStatus(resp) {
  if (!resp || resp.length < 1) throw new FileTransferError('badResponse');
  if (resp[0] !== 0) throw deviceError(resp[0]);
  return resp;
}

export function checkUploadAck(resp, seq, sent) {
  checkStatus(resp);
  if (resp.length < 5) throw new FileTransferError('badResponse');
  if (readU16be(resp, 1) !== seq) throw new FileTransferError('sequence');
  if (readU16be(resp, 3) !== crc16Modbus(sent)) throw new FileTransferError('crc');
}

export function parseDownloadStart(resp) {
  checkStatus(resp);
  if (resp.length < 5) throw new FileTransferError('badResponse');
  return readU32be(resp, 1);
}

export function parseDownloadPacket(resp, seq) {
  checkStatus(resp);
  if (resp.length < 6) throw new FileTransferError('badResponse');
  const len = resp[3];
  if (resp.length < len + 6) throw new FileTransferError('badResponse');
  if (readU16be(resp, 1) !== seq) throw new FileTransferError('sequence');
  if (readU16be(resp, len + 4) !== crc16Modbus(resp.subarray(1, len + 4))) throw new FileTransferError('crc');
  return resp.subarray(4, 4 + len);
}

export function parseDirEntry(resp) {
  checkStatus(resp);
  if (resp.length < 2) throw new FileTransferError('badResponse');
  if (resp[1] === 0) return null;
  if (resp[1] !== DIR_FILE && resp[1] !== DIR_FOLDER) throw new FileTransferError('badResponse');
  return { type: resp[1] === DIR_FILE ? 'file' : 'dir', name: dec.decode(resp.subarray(2)) };
}

export const isSafeEntryName = (name) => typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\\u0000-\u001f\u007f]/.test(name);

export function parseFileInfo(resp) {
  checkStatus(resp);
  if (resp.length < 9) throw new FileTransferError('badResponse');
  return { size: readU32be(resp, 1), crc32: readU32be(resp, 5) };
}

export function parseVersion(resp) {
  if (!resp || resp.length < 6) throw new FileTransferError('badResponse');
  const major = readU16be(resp, 0);
  const minor = readU16be(resp, 2);
  const revision = readU16be(resp, 4);
  return { major, minor, revision, text: `${major}.${minor}.${revision}` };
}

export const maxPayload = (apdu) => Math.max(0, Math.min(255, apdu - 9));
