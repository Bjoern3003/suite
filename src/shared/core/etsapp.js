import { openZip, decodeText } from './knxproj-container.js';
import { parseXml, child, kids } from './xml.js';
import { imageType } from './image-type.js';
import { N_, format } from './i18n.js';
import { parseAppProgramId, helpType } from './etsapp-match.js';

export * from './etsapp-match.js';

export const MANIFEST = 'AddInManifest.xml';
export class EtsAppError extends Error {
  constructor(code, text, params = null) {
    super(format(text, params));
    this.code = code;
    this.text = text;
    this.params = params;
  }
}
export const NOT_AN_ETSAPP = N_('Datei ist keine ETS App.');
const notAnApp = () => new EtsAppError('noEtsApp', NOT_AN_ETSAPP);

function findEntry(names, ...parts) {
  const want = parts.filter((p) => p != null && p !== '').join('/').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/').toLowerCase();
  if (!want || want.split('/').some((p) => p === '..')) return null;
  return names.find((n) => n.toLowerCase() === want) ?? null;
}

const toU8 = (x) => (x instanceof Uint8Array ? x : new Uint8Array(x));

function manifestOf(zip) {
  const name = findEntry(zip.names, MANIFEST);
  if (!name) throw notAnApp();
  let root;
  try { root = child(parseXml(decodeText(zip.read(name))), 'Knxapp'); } catch { throw notAnApp(); }
  const appId = String(root?.attrs.AppId ?? '').trim();
  if (!root || !appId) throw notAnApp();
  const names = {};
  for (const d of kids(child(root, 'DisplayNames'), 'DisplayName')) {
    const lang = String(d.attrs.LanguageId ?? '').trim();
    const text = String(d.attrs.Name ?? '').trim();
    if (lang && text && !names[lang]) names[lang] = text;
  }
  const help = [];
  for (const h of kids(child(root, 'HelpFiles'), 'HelpFile')) {
    const path = findEntry(zip.names, h.attrs.Path, h.attrs.Name);
    if (!path) continue;
    const e = zip.entry(path);
    help.push({ lang: String(h.attrs.LanguageId ?? '').trim(), name: path.split('/').pop(), path, type: helpType(path), size: e?.size ?? 0 });
  }
  const applications = [];
  const seen = new Set();
  for (const a of kids(child(root, 'DeviceConfiguration'), 'ApplicationProgram')) {
    const id = String(a.attrs.Id ?? '').trim();
    const p = parseAppProgramId(id);
    if (!p || seen.has(id)) continue;
    seen.add(id);
    applications.push({ id, manufacturer: p.manufacturer, number: p.number, version: p.version });
  }
  return { appId, names, assembly: String(root.attrs.AddInAssembly ?? ''), iconPath: findEntry(zip.names, root.attrs.Icon), help, applications };
}

export function readEtsApp(bytes, { codec }) {
  let zip;
  try { zip = openZip(toU8(bytes), { codec }); } catch { throw notAnApp(); }
  const m = manifestOf(zip);
  let icon = null;
  if (m.iconPath) {
    try {
      const data = zip.read(m.iconPath);
      const ct = imageType(data);
      if (ct) icon = { data, ...ct };
    } catch { icon = null; }
  }
  const meta = {
    appId: m.appId, names: m.names, assembly: m.assembly, signed: zip.names.some((n) => n.toLowerCase() === '_signature'),
    icon: icon ? { path: m.iconPath, type: icon.type, size: icon.data.length } : null,
    help: m.help, applications: m.applications,
  };
  return { meta, icon };
}

export function etsAppFile(bytes, path, { codec }) {
  try {
    const zip = openZip(toU8(bytes), { codec });
    const name = findEntry(zip.names, path);
    return name ? zip.read(name) : null;
  } catch { return null; }
}

export const isProjectEtsApp = (name) => /^userfiles\/[^/]+\.etsapp$/i.test(String(name ?? ''));
export function projectEtsApps(names, read, { codec, idOf }) {
  const apps = [];
  const unreadable = [];
  for (const name of names.filter(isProjectEtsApp)) {
    const file = name.split('/').pop();
    let bytes;
    try { bytes = read(name); } catch { bytes = null; }
    if (!bytes) { unreadable.push(file); continue; }
    try {
      const { meta, icon } = readEtsApp(bytes, { codec });
      apps.push({ entry: { id: idOf(bytes), file, raw: name, size: bytes.length, ...meta }, icon });
    } catch (e) {
      if (!(e instanceof EtsAppError)) throw e;
      unreadable.push(file);
    }
  }
  return { apps, unreadable };
}
