import * as core from '../../../shared/core/knxproj-container.js';
import { StoreError } from '../store/projects.js';
import { nodeCodec } from './codec.js';

export { ETS_PASSWORD_SALT, ETS_PASSWORD_ITERATIONS, PASSWORD_SCHEMES, decodeText, cp437Decode, signatureFiles, projectXmlTexts } from '../../../shared/core/knxproj-container.js';

export const MAX_UNPACKED_BYTES = 16 * 1024 * 1024 * 1024;

const fail = (code, text, params) => new StoreError(code === 'tooLarge' ? 413 : 400, text, { code }, params);
const asBuffer = (u8) => (Buffer.isBuffer(u8) ? u8 : Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
const opts = (o = {}) => ({ ...o, codec: nodeCodec, fail });

export const deriveZipPassword = (password) => core.deriveZipPassword(password, nodeCodec);
export const readZipDirectory = (buf) => core.readZipDirectory(buf, { fail });
export const zipComment = (buf) => asBuffer(core.zipComment(buf, { fail }));
export const zipPasswordBytes = (password, scheme) => asBuffer(core.zipPasswordBytes(password, scheme, nodeCodec));
export const checkAesPassword = (buf, e, pwBytes) => core.checkAesPassword(buf, e, pwBytes, opts());
export const checkZipCryptoPassword = (buf, e, pwBytes) => core.checkZipCryptoPassword(buf, e, pwBytes, opts());
export const readZipEntry = (buf, e, o) => asBuffer(core.readZipEntry(buf, e, opts(o)));

export function rawZipEntry(buf, e) {
  const r = core.rawZipEntry(buf, e, { fail });
  return { ...r, data: asBuffer(r.data) };
}

function withBuffers(z) {
  const read = (name) => asBuffer(z.read(name));
  return { ...z, read, ...(z.raw && { raw: (name) => { const r = z.raw(name); return { ...r, data: asBuffer(r.data) }; } }) };
}

export const openZip = (buf, o) => withBuffers(core.openZip(buf, opts(o)));

export function openKnxproj(buf, { password, verify = false } = {}) {
  const kp = withBuffers(core.openKnxproj(buf, opts({ password, verify, maxUnpackedBytes: MAX_UNPACKED_BYTES })));
  return { ...kp, projects: kp.projects.map(withBuffers) };
}
