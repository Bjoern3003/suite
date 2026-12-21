export const UPDATE_ERROR_CODES = Object.freeze(['no-connection', 'bad-response', 'file-missing', 'checksum', 'not-writable', 'general']);

export class UpdateFailure extends Error {
  constructor(code, detail = code) { super(detail); this.name = 'UpdateFailure'; this.updateCode = code; }
}

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT']);
const WRITE_CODES = new Set(['EACCES', 'EPERM', 'EROFS', 'EBUSY']);

export function classifyError(e) {
  if (e?.updateCode && UPDATE_ERROR_CODES.includes(e.updateCode)) return e.updateCode;
  const code = String(e?.code ?? e?.cause?.code ?? '');
  if (code === 'ERR_CHECKSUM_MISMATCH' || code === 'ERR_UPDATER_NO_CHECKSUM') return 'checksum';
  const fromText = Number(/\bstatus (\d{3})\b/.exec(String(e?.message ?? ''))?.[1]);
  const status = Number.isFinite(e?.statusCode) ? e.statusCode : (Number.isFinite(fromText) && fromText >= 400 ? fromText : null);
  if (status === 404 || code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return 'file-missing';
  if (status !== null) return 'bad-response';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || NETWORK_CODES.has(code) || /net::ERR_(INTERNET|NAME|CONNECTION|NETWORK|TIMED|PROXY|ADDRESS)/.test(String(e?.message ?? ''))) return 'no-connection';
  if (WRITE_CODES.has(code)) return 'not-writable';
  if (e instanceof TypeError && /fetch failed/i.test(String(e.message))) return 'no-connection';
  return 'general';
}

export const knownErrorCode = (v) => (v === null || v === undefined || v === '' ? null : (UPDATE_ERROR_CODES.includes(v) ? v : 'general'));
