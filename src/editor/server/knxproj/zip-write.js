import { writeZip as coreWriteZip, writeZipSteps } from '../../../shared/core/zip-write.js';
import { KnxprojFileError } from '../../../shared/core/knxproj-container.js';
import { StoreError } from '../store/projects.js';
import { nodeCodec } from './codec.js';

export function mapError(e) {
  if (e instanceof KnxprojFileError && e.code === 'exportTooLarge') return new StoreError(413, e.text, { code: 'exportTooLarge' }, e.params);
  return e;
}
const toBuffer = (out) => Buffer.from(out.buffer, out.byteOffset, out.byteLength);
const checkPassword = (password) => { if (password !== null && !Buffer.isBuffer(password)) throw new Error('writeZip: Passwort muss als Buffer übergeben werden'); };

export function writeZip(entries, { password = null, salt = null, zipCrypto = false, date = null, comment = null } = {}) {
  checkPassword(password);
  try { return toBuffer(coreWriteZip(entries, { password, salt, codec: nodeCodec, zipCrypto, date, comment })); } catch (e) { throw mapError(e); }
}

export async function writeZipYielding(entries, { password = null, salt = null, zipCrypto = false, date = null, comment = null } = {}, pause = async () => {}) {
  checkPassword(password);
  try {
    const it = writeZipSteps(entries, { password, salt, codec: nodeCodec, zipCrypto, date, comment });
    let r;
    while (!(r = it.next()).done) await pause();
    return toBuffer(r.value);
  } catch (e) { throw mapError(e); }
}
