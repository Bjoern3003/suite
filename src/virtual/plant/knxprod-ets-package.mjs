import { N_, KnxprojFileError, readZipDirectory, readZipEntry, rawZipEntry, isCp437Name, writeZip, checkMaster, schemaOf, masterInfo, isPublicMaster } from '../bridge/editor-core.mjs';

const isPlaceholderMaster = (text) => { const info = masterInfo(text); return info !== null && !isPublicMaster(info); };
const HARDWARE_RE = /^M-[0-9A-Fa-f]{4}\/Hardware\.xml$/;
const SIGNATURE_RE = /^M-[0-9A-Fa-f]{4}\.signature$/i;
const slash = (n) => n.replace(/\\/g, '/');

const fail = (code, text, params = null) => new KnxprojFileError(code, text, params);
const decode = (u8) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(u8);

const TAG = /<(\/?)(Hardware|Product|Hardware2Program|ApplicationProgramRef|RegistrationInfo)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const REG_PRODUCT = '<RegistrationInfo RegistrationStatus="Registered" />';
const attr = (s, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(s)?.[1];

function appVersion(refId) {
  const m = refId === undefined ? null : /_A-[0-9A-Fa-f]+-([0-9A-Fa-f]+)(?:-|$)/.exec(refId);
  return m ? parseInt(m[1], 16) : 0;
}

export function withRegistration(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = (at) => text.lastIndexOf('\n', at - 1) + 1;
  const indentOf = (at) => /^[ \t]*/.exec(text.slice(lineStart(at), at))[0];
  const edits = [];
  const stack = [];
  let hwVersion = 1;
  const regOf = (el) => (el.name === 'Product' ? REG_PRODUCT
    : `<RegistrationInfo RegistrationStatus="Registered" RegistrationNumber="0001/${hwVersion}${appVersion(el.ref)}" />`);
  for (const m of text.matchAll(TAG)) {
    const [whole, closing, name, rest] = m;
    const self = rest.endsWith('/');
    const top = stack[stack.length - 1];
    if (name === 'RegistrationInfo') { if (!closing && top) top.hasReg = true; continue; }
    if (name === 'ApplicationProgramRef') { if (!closing && top?.name === 'Hardware2Program' && top.ref === undefined) top.ref = attr(rest, 'RefId') ?? ''; continue; }
    if (name === 'Hardware') {
      if (closing) { stack.pop(); continue; }
      const v = attr(rest, 'VersionNumber');
      if (v !== undefined && /^\d+$/.test(v)) hwVersion = Number(v);
      if (!self) stack.push({ name });
      continue;
    }
    if (!closing && self) {
      const el = { name, hasReg: false, ref: undefined };
      const indent = indentOf(m.index);
      const open = whole.replace(/\s*\/>$/, '>');
      edits.push({ from: m.index, to: m.index + whole.length, insert: `${open}${eol}${indent}  ${regOf(el)}${eol}${indent}</${name}>` });
    } else if (!closing) {
      stack.push({ name, at: m.index, hasReg: false, ref: undefined });
    } else {
      const el = stack.pop();
      if (!el || el.name !== name || el.hasReg) continue;
      const before = text.slice(lineStart(m.index), m.index);
      const indent = indentOf(el.at);
      if (/^[ \t]*$/.test(before)) edits.push({ from: lineStart(m.index), to: lineStart(m.index), insert: `${indent}  ${regOf(el)}${eol}` });
      else edits.push({ from: m.index, to: m.index, insert: `${eol}${indent}  ${regOf(el)}${eol}${indent}` });
    }
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

const entriesOf = (bytes) => readZipDirectory(bytes, { fail });
const hardwareEntries = (entries) => entries.filter((e) => !e.dir && HARDWARE_RE.test(slash(e.name)));
const textOf = (bytes, e, codec) => decode(readZipEntry(bytes, e, { codec, fail }));

export function isSignedPackage(bytes, { codec }) {
  const entries = entriesOf(bytes);
  if (entries.some((e) => !e.dir && SIGNATURE_RE.test(slash(e.name)))) return true;
  return hardwareEntries(entries).some((e) => /\sRegistrationSignature="/.test(textOf(bytes, e, codec)));
}

export function packageSchema(bytes, { codec }) {
  const [first] = hardwareEntries(entriesOf(bytes));
  return first ? schemaOf(textOf(bytes, first, codec)) : null;
}

export function packMaster(master, codec) {
  return { method: 8, crc: codec.crc32(master) >>> 0, size: master.length, data: codec.deflateRaw(master) };
}

const MASTER_REASON = {
  empty: N_('Es wurde kein Master (knx_master.xml) übergeben.'),
  tooLarge: N_('Der übergebene Master ist zu groß.'),
  notMaster: N_('Der übergebene Master ist keine gültige knx_master.xml (Wurzel KNX, Namensraum, MasterData).'),
  truncated: N_('Der übergebene Master ist unvollständig (Ende der Datei fehlt).'),
};

export function etsPackage(bytes, { master, masterRaw = null, codec, allowForeign = false } = {}) {
  if (!codec) throw new Error('etsPackage: Codec fehlt');
  const entries = entriesOf(bytes);
  if (isSignedPackage(bytes, { codec })) return bytes;
  const hardware = hardwareEntries(entries);
  if (!hardware.length) throw fail('noHardware', N_('Die Datei enthält keine Hardware.xml eines Herstellers – es gibt nichts zu registrieren.'));
  const schema = schemaOf(textOf(bytes, hardware[0], codec));
  const check = checkMaster(master);
  if (!check.ok) throw fail('masterInvalid', MASTER_REASON[check.reason] ?? MASTER_REASON.notMaster);
  if (schema !== null && check.info.schema !== schema) {
    throw fail('masterSchema', N_('Der Master gehört zum Schema {master}, die Datei zum Schema {file}.'), { master: check.info.schema, file: schema });
  }
  const own = entries.find((e) => !e.dir && slash(e.name) === 'knx_master.xml');
  if (!allowForeign && !(own && isPlaceholderMaster(textOf(bytes, own, codec)))) {
    throw fail('foreign', N_('Die Datei stammt nicht vom Bau-Werkzeug der Testgeräte – sie wird nicht verändert.'));
  }
  const out = entries.map((e) => {
    const name = slash(e.name);
    const legacy = !e.dir && isCp437Name(e) ? { cp437: true } : {};
    if (e.dir) return { name: e.name };
    if (name === 'knx_master.xml') return masterRaw ? { name: e.name, raw: masterRaw, ...legacy } : { name: e.name, data: master, ...legacy };
    if (HARDWARE_RE.test(name)) return { name: e.name, data: new TextEncoder().encode(withRegistration(textOf(bytes, e, codec))), ...legacy };
    return { name: e.name, raw: () => rawZipEntry(bytes, e, { fail }), ...legacy };
  });
  if (!own) out.unshift({ name: 'knx_master.xml', ...(masterRaw ? { raw: masterRaw } : { data: master }) });
  return writeZip(out, { codec });
}
