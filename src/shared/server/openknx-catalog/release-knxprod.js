import { N_ } from '../../core/i18n.js';
import { listZip, readZipFile, firmwareFiles, ZipError } from './zip-reader.mjs';
import { writeZip } from './zip-writer.js';

const MAX_XML_BYTES = 160 * 1024 * 1024;
const MAX_BAGGAGE_BYTES = 64 * 1024 * 1024;
const BOM = '﻿';

export const knxprodNameOf = (assetName) => `${String(assetName).replace(/\.zip$/i, '').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'openknx'}.knxprod`;

export class ReleaseError extends Error {
  constructor(code, text, params = null) {
    super(params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text);
    this.name = 'ReleaseError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}
const bad = (detail) => new ReleaseError('bad-xml', N_('Die Applikationsdatei des Releases hat nicht die erwartete Form ({detail})'), { detail });

const TAG_RE = /<!--|<\?|<!\[CDATA\[|<!DOCTYPE[^>]*>|<(\/)?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>/g;
const SPECIAL = { '<!--': '-->', '<?': '?>', '<![CDATA[': ']]>' };

function scan(text, from, to, maxDepth) {
  const out = [];
  const stack = [];
  TAG_RE.lastIndex = from;
  for (let m = TAG_RE.exec(text); m && m.index < to; m = TAG_RE.exec(text)) {
    const kind = m[0];
    if (kind in SPECIAL) {
      const e = text.indexOf(SPECIAL[kind], m.index + kind.length);
      TAG_RE.lastIndex = e < 0 ? to : e + SPECIAL[kind].length;
      continue;
    }
    if (m[2] === undefined) continue;
    const end = m.index + kind.length;
    if (m[1]) {
      const top = stack.pop();
      if (!top) throw bad(`</${m[2]}>`);
      if (top.name !== m[2]) throw bad(`</${m[2]}> statt </${top.name}>`);
      if (top.rec) { top.rec.closeStart = m.index; top.rec.end = end; }
      continue;
    }
    const depth = stack.length + 1;
    const rec = depth <= maxDepth ? { name: m[2], depth, start: m.index, openEnd: end, closeStart: end, end, selfClosing: !!m[4], parent: stack[stack.length - 1]?.rec ?? null } : null;
    if (rec) out.push(rec);
    if (!m[4]) stack.push({ name: m[2], rec });
  }
  if (stack.length) throw bad(`<${stack[stack.length - 1].name}> nicht geschlossen`);
  return out;
}

const CATEGORY = (refId) => {
  const id = String(refId ?? '').slice(6);
  if (id.startsWith('_A-')) return 'app';
  if (id.startsWith('_CS-') || (id.startsWith('_H-') && id.includes('_CI-'))) return 'catalog';
  if (id.startsWith('_H-')) return 'hardware';
  return null;
};
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1, 3).find((v) => v !== undefined) ?? null;
const APP_ID_RE = /^M-[0-9A-F]{4}_A-[0-9A-F]{4}-[0-9A-F]{2}-[0-9A-F]{4}(?:-O[0-9A-F]{4}-[0-9A-F]{4})?$/;

function splitLanguages(text, langs) {
  const groups = { catalog: new Map(), hardware: new Map(), app: new Map() };
  for (const lang of scan(text, langs.openEnd, langs.closeStart, 1)) {
    if (lang.name !== 'Language') continue;
    const startTag = text.slice(lang.start, lang.openEnd);
    for (const unit of scan(text, lang.openEnd, lang.closeStart, 1)) {
      const refId = attr(text.slice(unit.start, unit.openEnd), 'RefId');
      const cat = CATEGORY(refId);
      if (!cat) throw bad(`translation ${refId ?? '?'}`);
      const map = groups[cat];
      if (!map.has(startTag)) map.set(startTag, []);
      map.get(startTag).push(text.slice(unit.start, unit.end));
    }
  }
  const startTag = text.slice(langs.start, langs.openEnd);
  const render = (map) => (map.size ? `${startTag}${[...map].map(([tag, units]) => `${tag}${units.join('')}</Language>`).join('')}</Languages>` : '');
  return { catalog: render(groups.catalog), hardware: render(groups.hardware), app: render(groups.app) };
}

export function splitReleaseXml(input) {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const schema = Number(/<KNX\s[^>]*?\bxmlns="http:\/\/knx\.org\/xml\/project\/(\d+)"/.exec(text.slice(0, 4000))?.[1]);
  if (!Number.isInteger(schema)) throw bad('Schema');
  const nodes = scan(text, 0, text.length, 4);
  const root = nodes.find((n) => n.depth === 1);
  const mdata = nodes.find((n) => n.depth === 2 && n.name === 'ManufacturerData');
  const manu = nodes.find((n) => n.depth === 3 && n.name === 'Manufacturer');
  if (root?.name !== 'KNX' || !mdata || !manu) throw bad('KNX/ManufacturerData/Manufacturer');
  const manufacturerId = attr(text.slice(manu.start, manu.openEnd), 'RefId');
  if (!/^M-[0-9A-F]{4}$/.test(manufacturerId ?? '')) throw bad('Manufacturer@RefId');
  const kids = nodes.filter((n) => n.depth === 4 && n.parent === manu);
  const kid = (name) => kids.find((k) => k.name === name) ?? null;
  const cat = kid('Catalog');
  const hw = kid('Hardware');
  const apps = kid('ApplicationPrograms');
  const bag = kid('Baggages');
  const langs = kid('Languages');
  if (!cat || !hw || !apps) throw bad('missing sections');
  const firstApp = /<ApplicationProgram\s[^>]*>/.exec(text.slice(apps.openEnd, Math.min(apps.end, apps.openEnd + 20000)));
  const applicationId = firstApp ? attr(firstApp[0], 'Id') : null;
  if (!applicationId || !APP_ID_RE.test(applicationId)) throw bad('ApplicationProgram@Id');
  if (!applicationId.startsWith(`${manufacturerId}_A-`)) throw bad('ApplicationProgram@Id passt nicht zum Hersteller');

  const head = text.slice(0, manu.openEnd).replace(/<\?xml-model[^>]*\?>\s*/g, '');
  const lead = text.slice(manu.openEnd, kids[0].start);
  const trail = text.slice(kids[kids.length - 1].end, manu.closeStart);
  const foot = text.slice(manu.closeStart);
  const tr = langs ? splitLanguages(text, langs) : { catalog: '', hardware: '', app: '' };
  const doc = (section, languages) => `${BOM}${head}${lead}${text.slice(section.start, section.end)}${languages ? `${lead}${languages}` : ''}${trail}${foot}`;
  const files = {
    'Catalog.xml': doc(cat, tr.catalog),
    'Hardware.xml': doc(hw, tr.hardware),
    [`${applicationId}.xml`]: doc(apps, tr.app),
  };
  if (bag) files['Baggages.xml'] = doc(bag, '');
  return { schema, manufacturerId, applicationId, files };
}

const MEDIA = [['MT-0', 0, 'TP', 'TP', 0], ['MT-1', 1, 'PL', 'PL', 8], ['MT-2', 2, 'RF', 'RF', 48], ['MT-5', 5, 'IP', 'IP', 0]];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function minimalMaster({ schema, manufacturerId, maskVersion = 'MV-07B0', datapoints = [] }) {
  const hex = String(maskVersion).replace(/^MV-/, '');
  const maskNumber = parseInt(hex, 16);
  const medium = hex === '57B0' ? 'MT-5' : hex === '2920' ? 'MT-2' : 'MT-0';
  const knxId = parseInt(manufacturerId.slice(2), 16);
  const byMain = new Map();
  for (const d of datapoints) {
    const m = /^DPS?T-(\d+)(?:-(\d+))?$/.exec(d);
    if (!m) continue;
    if (!byMain.has(+m[1])) byMain.set(+m[1], new Set());
    if (m[2]) byMain.get(+m[1]).add(+m[2]);
  }
  const sub = (main, s) => `            <DatapointSubtype Id="DPST-${main}-${s}" Number="${s}" Name="DPT_${main}_${s}" Text="${main}.${String(s).padStart(3, '0')}" />`;
  const dpts = [...byMain].sort((a, b) => a[0] - b[0]).map(([main, subs]) => {
    const inner = subs.size ? `\n          <DatapointSubtypes>\n${[...subs].sort((a, b) => a - b).map((s) => sub(main, s)).join('\n')}\n          </DatapointSubtypes>\n        ` : '';
    return `        <DatapointType Id="DPT-${main}" Number="${main}" Name="${main}.xxx" Text="DPT ${main}" SizeInBit="8">${inner}</DatapointType>`;
  });
  const media = MEDIA.map(([id, n, name, text, len]) => `      <MediumType Id="${id}" Number="${n}" Name="${name}" Text="${text}" DomainAddressLength="${len}" />`);
  return `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/${schema}" CreatedBy="OpenKNX Editor" ToolVersion="1.0.0">
  <MasterData Id="MD-1" Version="0">
    <DatapointTypes>
${dpts.join('\n')}
    </DatapointTypes>
    <MediumTypes>
${media.join('\n')}
    </MediumTypes>
    <MaskVersions>
      <MaskVersion Id="MV-${esc(hex)}" MaskVersion="${maskNumber}" Name="${esc(hex)}" ManagementModel="SystemB" MediumTypeRefId="${medium}" />
    </MaskVersions>
    <Manufacturers>
      <Manufacturer Id="${manufacturerId}" KnxManufacturerId="${knxId}" Name="${manufacturerId === 'M-00FA' ? 'OpenKNX' : manufacturerId}" ImportRestriction="None" />
    </Manufacturers>
  </MasterData>
</KNX>
`;
}

const isStored = (name) => /\.(zip|png|jpe?g|gif|knxprod|etsapp)$/i.test(name);
const zipFail = (e) => new ReleaseError('not-zip', N_('Das Release ist kein lesbares Zip ({detail})'), { detail: e.code });

function xmlEntryOf(entries) {
  const xml = entries.filter((e) => /^data\/[^/]+\.xml$/i.test(e.name) && !/^data\/content\.xml$/i.test(e.name));
  if (xml.length !== 1) throw new ReleaseError('no-xml', xml.length ? N_('Das Release enthält mehrere Applikationsdateien (data/*.xml)') : N_('Das Release enthält keine Applikationsdatei (data/*.xml)'));
  return xml[0];
}

export async function buildKnxprodFromRelease(zip, { master = null, maxXmlBytes = MAX_XML_BYTES } = {}) {
  let entries;
  try { entries = listZip(zip); } catch (e) { throw e instanceof ZipError ? zipFail(e) : e; }
  const xmlEntry = xmlEntryOf(entries);
  if (xmlEntry.usize > maxXmlBytes) throw new ReleaseError('too-large', N_('Die Applikationsdatei des Releases ist zu groß'));
  const base = xmlEntry.name.replace(/^data\//, '').replace(/\.xml$/i, '');
  let xmlText;
  try { xmlText = readZipFile(zip, xmlEntry, { maxFileBytes: maxXmlBytes }).toString('utf8'); } catch (e) { throw e instanceof ZipError ? zipFail(e) : e; }
  const split = splitReleaseXml(xmlText);
  const warnings = [];

  const prefix = `data/${base}.baggages/`;
  const baggageEntries = entries.filter((e) => e.name.startsWith(prefix));
  const others = entries.some((e) => /^data\/[^/]+\.baggages\//i.test(e.name) && !e.name.startsWith(prefix));
  if (others) warnings.push({ text: N_('Das Release enthält weitere Baggages-Ordner, nur „{name}.baggages“ wird übernommen'), params: { name: base } });
  const m = split.manufacturerId;
  const files = Object.entries(split.files).map(([name, text]) => ({ name: `${m}/${name}`, data: Buffer.from(text, 'utf8') }));
  const names = new Set();
  for (const e of baggageEntries) {
    const rel = e.name.slice(prefix.length);
    let data;
    try { data = readZipFile(zip, e, { maxFileBytes: MAX_BAGGAGE_BYTES }); } catch (err) {
      throw new ReleaseError('bad-baggages', N_('Eine Datei der Baggages ist nicht lesbar ({detail})'), { detail: `${rel}: ${err.code ?? err.message}` });
    }
    names.add(rel);
    files.push({ name: `${m}/Baggages/${rel}`, data, store: isStored(rel) });
  }
  for (const b of (split.files['Baggages.xml'] ?? '').matchAll(/<Baggage\s[^>]*>/g)) {
    const target = (attr(b[0], 'TargetPath') ?? '').replace(/\\/g, '/');
    const file = `${target ? `${target}/` : ''}${attr(b[0], 'Name') ?? ''}`;
    if (!names.has(file)) warnings.push({ text: N_('Die Baggage „{file}“ fehlt im Release'), params: { file } });
  }

  let masterKind = 'official';
  let masterBytes = null;
  let given = null;
  try { given = typeof master === 'function' ? await master(split.schema) : master; } catch { given = null; }
  if (given) {
    const head = Buffer.from(given.subarray(0, 4000)).toString('utf8');
    if (head.includes(`http://knx.org/xml/project/${split.schema}"`) && head.includes('<MasterData')) masterBytes = Buffer.from(given);
  }
  const appText = split.files[`${split.applicationId}.xml`];
  if (!masterBytes) {
    masterKind = 'minimal';
    const datapoints = [...new Set(appText.match(/\bDPS?T-\d+(?:-\d+)?\b/g) ?? [])];
    const mask = /<ApplicationProgram\s[^>]*\bMaskVersion="([^"]+)"/.exec(appText)?.[1];
    masterBytes = Buffer.from(minimalMaster({ schema: split.schema, manufacturerId: m, maskVersion: mask, datapoints }), 'utf8');
    warnings.push({ text: N_('Die offiziellen Stammdaten (knx_master.xml) waren nicht verfügbar – das Paket enthält vereinfachte Stammdaten') });
  }
  const appTag = /<ApplicationProgram\s[^>]*>/.exec(appText)?.[0] ?? '';
  return {
    bytes: writeZip([{ name: 'knx_master.xml', data: masterBytes }, ...files]),
    fileName: `${base}.knxprod`, name: attr(appTag, 'Name') ?? base, schema: split.schema, manufacturerId: m, applicationId: split.applicationId, masterKind, warnings,
  };
}

export function readReleaseInfo(zip, { maxXmlBytes = MAX_XML_BYTES } = {}) {
  const entries = listZip(zip);
  const hasFirmware = firmwareFiles(entries).length > 0;
  const xml = entries.find((e) => /^data\/[^/]+\.xml$/i.test(e.name) && !/^data\/content\.xml$/i.test(e.name));
  const info = { hasApp: Boolean(xml), hasFirmware, name: null, version: null, appIds: [] };
  if (!xml || xml.usize > maxXmlBytes) return info;
  let text;
  try { text = readZipFile(zip, xml, { maxFileBytes: maxXmlBytes }).toString('utf8'); } catch { return info; }
  const ids = new Set();
  for (const m of text.matchAll(/<ApplicationProgram\s[^>]*>/g)) {
    const tag = m[0];
    const id = /_A-([0-9A-Fa-f]{4})-/.exec(attr(tag, 'Id') ?? '')?.[1];
    const number = Number(attr(tag, 'ApplicationNumber'));
    const hex = id ?? (Number.isInteger(number) && number >= 0 && number <= 0xffff ? number.toString(16).padStart(4, '0') : null);
    if (hex) ids.add(`$${hex.toUpperCase()}`);
    if (info.name === null) {
      info.name = attr(tag, 'Name');
      const v = Number(attr(tag, 'ApplicationVersion'));
      if (Number.isInteger(v) && v >= 0 && v <= 255) info.version = `${v >> 4}.${v & 15}`;
    }
  }
  info.appIds = [...ids];
  return info;
}
