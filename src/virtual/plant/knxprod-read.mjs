import { createHash } from 'node:crypto';
import { N_, readKnxprod, knxprodProducts, localize, appLang, importErrorMessage, checkProductFileName, reconstructCheck, CHECK_VERSION, instantiate, hardwareTypeOfModel } from '../bridge/editor-core.mjs';
import { loadPropsOf, loadPropsOfTemplate, hardwareTypeOfLoadProps, hardwareTypeOfLoadPropsTemplate } from './load-props.mjs';
import { MASKS, COUPLER_MASKS } from '../device/profiles.mjs';
import { ProductError, maskOfModel } from './products.mjs';

export const sha1Of = (buffer) => createHash('sha1').update(buffer).digest('hex');
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

export const CORE_STAMP = `v${CHECK_VERSION}-${sha1Of(String(reconstructCheck)).slice(0, 8)}`;

export function readFailure(e) {
  if (e instanceof ProductError) return e;
  const m = importErrorMessage(e);
  const d = m.params?.detail;
  if (d && typeof d === 'object') return new ProductError(m.text, { ...m.params, detail: String(e?.message ?? e) });
  return new ProductError(m.text, m.params);
}

const SKIP_TEXT = {
  noApplication: N_('Die Datei enthält nur Produkte ohne Applikationsprogramm'),
  ap2: N_('Die Datei enthält nur zweite Applikationsprogramme (AP2/PEI), die sich nicht als Gerät einlesen lassen'),
  noMask: N_('Die Applikationen der Datei nennen keine Maskenversion'),
  coupler: N_('Koppler und Router werden nur als mitgelieferte Testprodukte nachgebildet'),
  noProfile: N_('Für die Maske der Datei gibt es keinen Gerätedummy (z. B. {mask})'),
  appMissing: N_('Die Applikationen, die die Produkte der Datei nennen, stehen nicht in der Datei'),
};

export function checkFileName(name) {
  try { checkProductFileName(name); } catch (e) { throw readFailure(e); }
}

export function describeKnxprod(buffer) {
  let products;
  let apps;
  try {
    apps = readKnxprod(buffer, { assets: false });
    products = knxprodProducts(buffer);
  } catch (e) { throw readFailure(e); }
  const entries = [];
  const skipped = [];
  let i = 0;
  const maskSeen = [];
  for (const p of products) {
    if (!p.appIds.length) { skipped.push({ productId: p.id, name: p.text, reason: 'noApplication' }); i++; continue; }
    for (const appId of p.appIds) {
      const index = i++;
      const app = apps.find((a) => a.id === appId);
      if (!app) { skipped.push({ productId: p.id, name: p.text, reason: 'appMissing' }); continue; }
      if (app.programType === 'PeiProgram') { skipped.push({ productId: p.id, name: p.text, reason: 'ap2' }); continue; }
      const mask = maskOfModel(app);
      if (mask === null) { skipped.push({ productId: p.id, name: p.text, reason: 'noMask' }); continue; }
      if (COUPLER_MASKS.includes(mask)) { skipped.push({ productId: p.id, name: p.text, reason: 'coupler' }); continue; }
      if (!MASKS.includes(mask)) { maskSeen.push(hex4(mask)); skipped.push({ productId: p.id, name: p.text, reason: 'noProfile' }); continue; }
      const prog = p.programs?.find((x) => x.appId === appId);
      const words = (v) => String(v ?? '').split(/\s+/).filter(Boolean);
      const first = (v) => words(v)[0] ?? null;
      const rx = first(prog?.rfRx);
      const tx = first(prog?.rfTx);
      const rfCapabilities = rx || tx ? { rx, tx } : prog?.runtimeUnidirectional ? { rx: null, tx: 'Ready' } : null;
      entries.push({
        i: index, rfCapabilities, productId: p.id, orderNumber: p.orderNumber || null, name: p.text, appId, appName: app.name ?? '', appVersion: Number.parseInt(app.version, 10),
        mask: hex4(mask), hasAp2: p.hasAp2 === true, secure: app.secure === true, mediumTypes: String(prog?.mediumTypes ?? '').trim() || null,
      });
    }
  }
  if (!entries.length) {
    const reasons = [...new Set(skipped.map((s) => s.reason))];
    if (reasons.length === 1) throw new ProductError(SKIP_TEXT[reasons[0]], { mask: maskSeen[0] ?? '' });
    throw new ProductError(N_('Die Datei enthält kein Produkt, das sich einlesen lässt (ohne Applikationsprogramm, nur AP2/PEI, Koppler/Router oder Maske ohne Gerätedummy)'));
  }
  return { entries, skipped };
}

export function analyzeApp({ buffer, appId, hasAp2 = null }) {
  const raw = readKnxprod(buffer, { assets: false, appId }).find((a) => a.id === appId);
  if (!raw) throw new Error(`Applikation ${appId} fehlt`);
  const r = reconstructCheck(localize(raw, appLang(raw, 'de-DE')), { hasAp2 });
  return { ergebnis: r.ergebnis, hersteller: r.hersteller, zahlen: JSON.parse(JSON.stringify(r.zahlen)), coreStamp: CORE_STAMP };
}

export function prepareApp({ buffer, appId }) {
  const raw = readKnxprod(buffer, { assets: false, appId }).find((a) => a.id === appId);
  if (!raw) throw new Error(`Applikation ${appId} fehlt`);
  const base = localize(raw, appLang(raw, 'de-DE'));
  const template = base?.template ? base : null;
  let loadProps = [];
  try { loadProps = template ? loadPropsOfTemplate(template) : loadPropsOf(base); } catch { loadProps = []; }
  let hardwareType = null;
  try { hardwareType = hardwareTypeOfModel(template ? instantiate(base, {}) : base) ?? (template ? hardwareTypeOfLoadPropsTemplate(template) : hardwareTypeOfLoadProps(base)); } catch { hardwareType = null; }
  return { hardwareType, loadProps };
}
