import AdmZip from 'adm-zip';
import { cp437Decode } from './knxproj-container.js';

const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const zipNames = {
  efs: true,
  encode: (name) => Buffer.from(name, 'utf8'),
  decode: (bytes) => { try { return strict.decode(bytes); } catch { return cp437Decode(bytes); } },
};

export default function AdmZipNames(input, options) {
  return new AdmZip(input, { decoder: zipNames, ...options });
}
