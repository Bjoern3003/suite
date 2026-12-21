import { parseXml, child, writeXml } from '../xml.js';
import { schemaOfXml, ns } from '../schema.js';
import { nlsCompare } from '../apphash.js';
import { emptyReport } from './step20to21.js';
import { walk, unchanged } from './legacy.js';
import { normalizeHardware11 } from '../hardware11.js';

const FROM = 10;
const TO = 11;
export const CV11_HEAD = Object.freeze({ createdBy: 'knxconv', toolVersion: '4.0.1997.50261' });
const DSIG = 'http://www.w3.org/2000/09/xmldsig#';

const normalizeSpace = (s) => s.replace(/[ \t\r\n]+/g, ' ').trim();

const HARDWARE_FILE = /<Hardware[\s>]/;
const TAG = /<[A-Za-z_][\w:.-]*(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>/g;
const attrWhitespace = (text) => text.replace(TAG, (tag) => (/[\t\r\n]/.test(tag)
  ? tag.replace(/(=\s*)("[^"]*"|'[^']*')/g, (m, eq, v) => eq + v.replace(/\r\n|[\r\n\t]/g, ' '))
  : tag));

function sortAndSet(el, name, value) {
  const keys = Object.keys(el.attrs);
  if (!keys.length) return;
  keys.sort(nlsCompare);
  const attrs = {};
  keys.forEach((k, i) => {
    attrs[k] = el.attrs[k];
    if (i === 0 && name !== undefined && attrs[name] === undefined) attrs[name] = value;
  });
  if (name !== undefined) attrs[name] = value;
  el.attrs = attrs;
}

const isSignature = (e) => {
  const [prefix, local] = e.name.includes(':') ? e.name.split(':') : [null, e.name];
  if (local !== 'Signature') return false;
  return prefix ? true : e.attrs.xmlns === DSIG;
};

const headOf = (ctx) => (ctx.options?.head === undefined ? CV11_HEAD : ctx.options.head);

function product(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  const knx = child(parseXml(HARDWARE_FILE.test(text) ? attrWhitespace(text) : text), 'KNX');
  const report = emptyReport();
  const head = headOf(ctx);
  if (head) {
    const attrs = {};
    for (const [k, v] of Object.entries(knx.attrs)) attrs[k] = k === 'CreatedBy' ? head.createdBy : k === 'ToolVersion' ? head.toolVersion : v;
    if (attrs.CreatedBy === undefined) attrs.CreatedBy = head.createdBy;
    if (attrs.ToolVersion === undefined) attrs.ToolVersion = head.toolVersion;
    knx.attrs = attrs;
  }
  walk(knx, (e) => {
    if (e.children.some(isSignature)) e.children = e.children.filter((c) => !isSignature(c));
    if (e.texts) {
      e.texts = e.texts.map((t) => ({ at: t.at, text: normalizeSpace(t.text) })).filter((t) => t.text !== '');
      if (e.texts.length) e.text = e.texts.map((t) => t.text).join(''); else { delete e.texts; delete e.text; }
    } else if (e.text !== undefined) {
      const t = normalizeSpace(e.text);
      if (t) e.text = t; else delete e.text;
    }
  });
  const md = child(knx, 'ManufacturerData');
  let firstApp = true;
  for (const m of md?.children.filter((c) => c.name === 'Manufacturer') ?? []) {
    for (const aps of m.children.filter((c) => c.name === 'ApplicationPrograms')) {
      for (const ap of aps.children.filter((c) => c.name === 'ApplicationProgram')) {
        sortAndSet(ap, 'CreatedFromLegacySchemaVersion', 'true');
        const st = child(ap, 'Static');
        if (st) {
          for (const c of st.children) {
            if (c.name === 'DeviceCompare') sortAndSet(c, 'StandardComTablesExpectable', 'Try');
            if (c.name === 'Options') sortAndSet(c, 'LineCoupler0912NewProgrammingStyle', 'false');
            if (c.name === 'Parameters') for (const p of c.children) if (p.name === 'Parameter') sortAndSet(p, 'SuffixText', '');
            if (c.name === 'ParameterTypes') {
              for (const pt of c.children) if (pt.name === 'ParameterType') for (const t of pt.children) if (t.name === 'TypeDate') sortAndSet(t, 'DisplayTheYear', 'true');
            }
          }
        }
        if (firstApp) {
          firstApp = false;
          const mv = String(ap.attrs.MaskVersion ?? '').slice(4, 6);
          if (st && (mv === '90' || mv === '91' || String(ap.attrs.ProgramType ?? '').toLowerCase() === 'peiprogram')) {
            const n = st.children.length;
            st.children = st.children.filter((c) => !['AddressTable', 'AssociationTable', 'ComObjectTable'].includes(c.name));
            if (st.children.length !== n) report.notes.push({ code: 'ets4ExportTablesRemoved', params: { count: n - st.children.length } });
          }
        }
      }
    }
    for (const bs of m.children.filter((c) => c.name === 'Baggages')) {
      for (const b of bs.children.filter((c) => c.name === 'Baggage')) {
        sortAndSet(b, 'GroupAddresses16BitEnabled', 'false');
        if (!b.children.length) { b.children.push({ name: 'FileInfo', attrs: {}, children: [] }); delete b.text; }
      }
    }
    for (const hws of m.children.filter((c) => c.name === 'Hardware')) {
      walk(hws, (e) => {
        if (e.name === 'RegistrationInfo' && e.attrs.RegistrationDate?.includes('T')) e.attrs.RegistrationDate = e.attrs.RegistrationDate.slice(0, e.attrs.RegistrationDate.indexOf('T'));
        if (e.name === 'Hardware2Program') sortAndSet(e);
        if (e.name === 'ApplicationProgramRef') { e.children = []; delete e.text; delete e.texts; }
      });
    }
  }
  walk(knx, (e) => { if (e.name === 'DeviceInstance') sortAndSet(e); });
  let out = writeXml(knx, { crlf: true }).split(ns(FROM)).join(ns(TO));
  if ((out.includes('<Hardware2Program ') || out.includes('<Product ')) && out.includes('<Hardware ')) {
    const hw = child(parseXml(out), 'KNX');
    normalizeHardware11(hw);
    out = writeXml(hw, { crlf: true });
  }
  return { text: out, changed: true, report };
}

const project = (text) => unchanged(text);

export const step10to11 = { id: 'step10to11', from: FROM, to: TO, project, product };
