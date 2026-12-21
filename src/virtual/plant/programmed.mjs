import { memoryPlan, reconstructValues, reconstructInstances, readModel, sameApp, appLabel, toHex, initialValues, comObjectTableExtent, loadWritesNoAppId } from '../bridge/editor-core.mjs';
import { readTables } from '../device/tables.mjs';

const text = (a) => (a ? appLabel(a) : null);

function appOf(snapApp) {
  if (!snapApp || snapApp.empty) return null;
  const a = { manufacturer: snapApp.manufacturer, number: snapApp.number, version: snapApp.version };
  return { ...a, text: text(a) };
}

function productAppOf(product) {
  if (!product || product.number === null || product.number === undefined) return null;
  const a = { manufacturer: product.manufacturer, number: product.number, version: product.version };
  return { ...a, text: text(a) };
}

function segmentBytes(dev, seg, style) {
  let base;
  let limit = seg.size;
  if (style === 'objects') {
    base = dev.lsm.ptr(seg.object);
    const alloc = dev.lsm.get(seg.object)?.alloc;
    if (!base || !alloc) return null;
    limit = Math.min(limit, alloc.size);
  } else base = seg.address;
  if (base === null || base === undefined) return null;
  const out = new Uint8Array(seg.size);
  for (const [from, to] of seg.ranges) {
    const end = Math.min(to, limit);
    if (end > from) out.set(dev.readMemory(base + from, end - from), from);
  }
  return out;
}

function propertyBytes(dev, prop) {
  const obj = prop.objType !== undefined ? dev.objects.filter((o) => o && o.type === prop.objType)[prop.occurrence ?? 0] : dev.objects[prop.objIndex];
  const p = obj?.props.get(prop.pid);
  if (!p) return null;
  const bytes = Uint8Array.from(p.get());
  const out = new Uint8Array(prop.bytes);
  out.set(bytes.subarray(0, prop.bytes));
  return out;
}

function imageOf(dev, plan) {
  const segments = [];
  for (const s of plan.segments) {
    const bytes = segmentBytes(dev, s, plan.style);
    if (bytes) segments.push({ id: s.id, size: s.size, data: toHex(bytes), ranges: s.ranges });
  }
  const properties = [];
  for (const p of plan.properties) {
    const bytes = propertyBytes(dev, p);
    if (bytes) properties.push({ key: p.key, data: toHex(bytes) });
  }
  return { style: plan.style, segments, properties, tables: null };
}

function tableCounts(dev, plan, model) {
  if (plan.style !== 'mapped' || plan.coupler) return null;
  const at = (base) => { try { return dev.readMemory(base, 1)[0]; } catch { return null; } };
  const out = {};
  const a = plan.tables?.address;
  const s = plan.tables?.association;
  const go = comObjectTableExtent(model, plan.mask);
  if (a && at(a.base) !== null) out.address = at(a.base) - 1;
  if (s && at(s.base) !== null) out.association = at(s.base);
  if (go && at(go.base) !== null) out.groupObject = at(go.base);
  return out;
}

function linkedOf(dev) {
  try {
    const t = readTables(dev);
    return [...new Set((t.associations ?? []).filter((a) => !a.unused && a.ga !== null).map((a) => a.asap))];
  } catch { return []; }
}

export function programmedValues({ dummy, product, lang = null }) {
  const snap = dummy.snapshot();
  const deviceApp = appOf(snap.app);
  const productApp = productAppOf(product);
  const base = { loaded: snap.loaded, deviceApp, productApp, product: product?.key ?? null };
  if (!snap.loaded) return { ...base, state: 'notLoaded' };
  if (!product) return { ...base, state: 'noProduct' };
  let model;
  try { model = product.template?.(lang) ?? product.model(lang); } catch (e) { return { ...base, state: 'noProduct', reason: { text: e.text ?? null, params: e.params ?? null, msg: e.message } }; }
  const found = { manufacturer: snap.app.manufacturer, number: snap.app.number, version: snap.app.version, ...(dummy.family === 'bcu1' ? { short: true } : {}) };
  const expected = { manufacturer: product.manufacturer, number: product.number, version: product.version };
  const unchecked = !!snap.app.unchecked || (dummy.family === 'coupler' && !!snap.app.empty && loadWritesNoAppId(model, dummy.mask));
  if (!unchecked && !sameApp(found, expected)) return { ...base, state: 'otherApp' };
  const tpl = model.template ? model : null;
  const planModel = tpl ? readModel(tpl, {}) : model;
  const plan = memoryPlan(planModel, { mask: dummy.mask });
  if (!plan.ok) return { ...base, state: 'unsupported', code: plan.code, codeParams: plan.params ?? {} };
  const image = imageOf(dummy, plan);
  const known = { hasAp2: product.hasAp2 ?? null, counts: tableCounts(dummy, plan, planModel), mask: dummy.mask };
  const r = tpl ? reconstructInstances(tpl, image, { saved: {}, linked: linkedOf(dummy), ...known }) : reconstructValues(model, image, { saved: {}, defaults: initialValues(model), linked: linkedOf(dummy), ...known });
  return {
    ...base, state: 'ok', ...(unchecked ? { appUnchecked: true } : {}), lang: model.lang ?? null, values: r.values, read: r.params, unreadable: r.unread + r.ambiguous + r.invalid + (r.overwritten ?? 0), overwritten: r.overwritten ?? 0, candidates: r.candidates, changed: r.changed, unstable: r.unstable,
  };
}
