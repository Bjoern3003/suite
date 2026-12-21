import { N_, format } from './i18n.js';
import { openZip, verifyZipEntries } from './knxproj-container.js';
import { parseXml, child, kids, decode } from './xml.js';
import { normPath } from './zip-path.js';
import { SCHEMA_MIN_PRODUCT } from '../knx-convert/src/index.js';

function checkFail(code, text, params = null) {
  const err = new Error(format(text, params));
  err.text = text;
  err.params = params;
  err.zipCode = code;
  err.code = code === 'corrupt' ? 'CORRUPT' : `ZIP_${code}`;
  return err;
}

export function checkKnxprodZip(buffer, { codec }) {
  try {
    return verifyZipEntries(buffer, { codec, fail: checkFail });
  } catch (e) {
    if (e?.code === 'CORRUPT') throw e;
    if (e?.zipCode === 'notZip') return { entries: 0, skipped: 0 };
    throw e;
  }
}

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const hashBytes = (v) => (B64_RE.test(v) && v.length % 4 === 0 ? Math.floor(v.length / 4) * 3 - (v.endsWith('==') ? 2 : v.endsWith('=') ? 1 : 0) : -1);
const APP_ID_RE = /^(M-[0-9A-Fa-f]{4})_A-([0-9A-Fa-f]{4})-([0-9A-Fa-f]{2})-([0-9A-Za-z]{4})(-O[0-9A-Fa-f]{4})?$/;
const APP_FILE_RE = /^(M-[0-9A-Fa-f]{4})\/(M-[0-9A-Fa-f]{4}_A-[^/]+)\.xml$/;
const MAX_DETAIL = 3;
const HASH_BYTES_SHA1 = 20;
const HASH_BYTES_MD5 = 16;

const splitsInto = (rest, parts) => (parts.length === 0
  ? rest === ''
  : parts.some((p, i) => (rest === p || rest.startsWith(`${p}-`)) && splitsInto(rest.slice(p.length + 1), parts.filter((_, j) => j !== i))));

const manufacturerOf = (doc) => child(child(child(doc, 'KNX'), 'ManufacturerData'), 'Manufacturer');

function appHead(text) {
  const tag = /<ApplicationProgram\s[^>]*>/.exec(text.slice(0, 200000))?.[0] ?? '';
  const own = (v) => (v === undefined ? v : (` ${v}`).slice(1));
  const attr = (n) => { const m = new RegExp(`\\s${n}="([^"]*)"`).exec(tag); return m ? own(decode(m[1])) : undefined; };
  const schema = /xmlns="http:\/\/knx\.org\/xml\/project\/(\d+)"/.exec(text.slice(0, 4000))?.[1];
  return { id: attr('Id'), number: attr('ApplicationNumber'), version: attr('ApplicationVersion'), hash: attr('Hash'), schema: schema === undefined ? undefined : Number(schema) };
}

const appHashLength = (schema) => (schema === undefined || schema > SCHEMA_MIN_PRODUCT ? HASH_BYTES_MD5 : schema === SCHEMA_MIN_PRODUCT ? HASH_BYTES_SHA1 : null);

function masterNames(text) {
  const names = new Map();
  for (const x of (text ?? '').matchAll(/<Manufacturer\s[^>]*>/g)) {
    const id = /\sId="([^"]+)"/.exec(x[0])?.[1];
    const name = /\sName="([^"]*)"/.exec(x[0])?.[1];
    if (id && name !== undefined) names.set(id, decode(name));
  }
  return names;
}

export const hasProjectSignature = (container) => (container?.signatures ?? []).some((s) => s.kind === 'signature' && /^P-/.test(s.of ?? ''));

export function checkProductData(source, { refTargets = false, signatureInfo = true } = {}) {
  const real = new Map(source.names.map((n) => [normPath(n), n]));
  const names = [...real.keys()];
  const files = { text: (n) => source.text(real.get(n) ?? n), ...(source.head && { head: (n, max) => source.head(real.get(n) ?? n, max) }) };
  const ids = [...new Set(names.map((n) => /^(M-[0-9A-Fa-f]{4})\//.exec(n)?.[1]).filter(Boolean))].sort();
  let master = null;
  const masterText = () => (master ??= names.includes('knx_master.xml') ? masterNames(files.text('knx_master.xml')) : new Map());
  const out = { warnings: [], info: [], manufacturers: [] };
  for (const id of ids) {
    const problems = [];
    const apps = new Map();
    try {
      for (const n of names) {
        const m = APP_FILE_RE.exec(n);
        if (!m || m[1] !== id) continue;
        const head = appHead(files.head ? files.head(n, 1 << 20) : files.text(n));
        if (!head.id) continue;
        apps.set(head.id, head);
        const parts = APP_ID_RE.exec(head.id);
        const wrongId = !parts || parts[1] !== id
          || (head.number !== undefined && Number(head.number) !== parseInt(parts[2], 16))
          || (head.version !== undefined && Number(head.version) !== parseInt(parts[3], 16));
        if (wrongId) problems.push(`ApplicationProgram ${head.id} ↔ ApplicationNumber/ApplicationVersion`);
        const want = appHashLength(head.schema);
        if (head.hash !== undefined && want !== null && hashBytes(head.hash) !== want) problems.push(`ApplicationProgram ${head.id}: Hash`);
      }
      const hw = `${id}/Hardware.xml`;
      if (names.includes(hw)) {
        for (const h of kids(child(manufacturerOf(parseXml(files.text(hw))), 'Hardware'), 'Hardware')) {
          for (const p of kids(child(h, 'Products'), 'Product')) {
            if (p.attrs.Hash !== undefined && hashBytes(p.attrs.Hash) !== HASH_BYTES_SHA1) problems.push(`Product ${p.attrs.Id}: Hash`);
          }
          for (const hp of kids(child(h, 'Hardware2Programs'), 'Hardware2Program')) {
            if (hp.attrs.Hash !== undefined && hashBytes(hp.attrs.Hash) !== HASH_BYTES_SHA1) problems.push(`Hardware2Program ${hp.attrs.Id}: Hash`);
            const tail = (s, mark) => (s.includes(mark) ? s.slice(s.indexOf(mark) + mark.length) : null);
            const targets = kids(hp, 'ApplicationProgramRef').map((ref) => ref.attrs.RefId ?? '');
            const tails = targets.map((target) => tail(target, '_A-'));
            const b = tail(hp.attrs.Id ?? '', '_HP-');
            const fits = b !== null && !tails.includes(null) && splitsInto(b, tails);
            for (const target of targets) {
              if (!fits) problems.push(`Hardware2Program ${hp.attrs.Id} ↔ ApplicationProgramRef ${target}`);
              else if (refTargets && !apps.has(target)) problems.push(`ApplicationProgramRef ${target}`);
            }
          }
        }
      }
    } catch {
      continue;
    }
    const name = masterText().get(id) ?? id;
    const signature = names.includes(`${id}.signature`);
    const unique = [...new Set(problems)];
    out.manufacturers.push({ id, name, signature, problems: unique });
    if (unique.length) {
      const detail = unique.length > MAX_DETAIL ? `${unique.slice(0, MAX_DETAIL).join('; ')}; …` : unique.join('; ');
      out.warnings.push({
        code: 'productHash',
        text: N_('Produktdaten von {manufacturer}: Hash-Angaben passen nicht zusammen ({detail}) – die Daten wurden vermutlich nachträglich verändert; die ETS6 nimmt sie so evtl. nicht an.'),
        params: { manufacturer: name, detail },
      });
    }
    if (!signature && signatureInfo) {
      out.info.push({
        code: 'signature',
        text: N_('Signatur von {manufacturer}: fehlt'),
        params: { manufacturer: name },
      });
    }
  }
  return out;
}

export function translateProductCheck(check, t = format) {
  const tr = (list) => (list ?? []).map(({ code, text, params }) => ({ code, message: t(text, params ?? undefined), ...(params && { params }) }));
  return { warnings: tr(check?.warnings), productData: tr(check?.info) };
}

export function checkKnxprod(buffer, { codec }) {
  const empty = { warnings: [], info: [], manufacturers: [] };
  checkKnxprodZip(buffer, { codec });
  let zip;
  try {
    zip = openZip(buffer, { codec, fail: checkFail });
  } catch {
    return empty;
  }
  return checkProductData({ names: zip.names, text: zip.text }, { refTargets: true });
}
