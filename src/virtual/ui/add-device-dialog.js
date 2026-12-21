import { t, createFormDialog } from './bridge/editor-ui.mjs';
import { withProgress } from './busy-progress.js';
import { OWN_GROUP, productGroups, importedEntries, importedLabel, applicationOptions, pendingProblem, confirmReconstruct } from './own-products.js';
import { busLabel, errorText, fieldErrors, typeText, productVersionText } from './labels.js';
import { nextFreeIa, busMedium } from './plant-model.js';
import { identityFields, identityProblem, wireIdentity, serialHex, fdskHex } from './identity-fields.js';

const BACKBONE = '0.0';

const FAMILIES = [['bcu1', 'BCU 1'], ['bcu2', 'BCU 2'], ['bim', 'BIM M112'], ['systemB', 'System B']];
const familyName = (f) => FAMILIES.find(([k]) => k === f)?.[1] ?? String(f ?? '');
const familyRank = (f) => { const i = FAMILIES.findIndex(([k]) => k === f); return i < 0 ? FAMILIES.length : i; };

export const chosenProduct = (values) => (values.application ? `product:${values.application}` : values.product);

export function productOptions(products) {
  const own = (products?.products ?? []).filter((p) => p.kind === 'device' && p.source !== 'imported');
  const covered = new Set(own.map((p) => p.mask));
  const list = [
    ...own.map((p) => ({ value: `product:${p.key}`, label: p.missing ? t('Produkt fehlt: {product}', { product: p.key }) : [p.name, p.orderNumber, productVersionText(p)].filter(Boolean).join(' · '), family: p.family, mask: p.mask, ipMedium: !!p.ipMedium, rfMedium: !!p.rfMedium, secure: !!p.secure })),
    ...(products?.deviceTypes ?? []).filter((d) => !covered.has(d.mask)).map((d) => ({ value: `mask:${d.mask}`, label: `${typeText(d.name)} (${t('ohne Produkt')})`, family: d.family, mask: d.mask, ipMedium: !!d.ipMedium, rfMedium: !!d.rfMedium })),
  ];
  const sorted = list.sort((a, b) => familyRank(a.family) - familyRank(b.family) || a.mask.localeCompare(b.mask) || a.label.localeCompare(b.label, 'de'))
    .map(({ value, label, family, ipMedium, rfMedium, secure }) => ({ value, label, group: familyName(family), ...(ipMedium ? { ipMedium: true } : {}), ...(rfMedium ? { rfMedium: true } : {}), ...(secure ? { secure: true } : {}) }));
  const imported = productGroups(importedEntries(products).filter((p) => p.kind === 'device')).map(({ first: p, apps }) => ({
    value: `product:${p.key}`, label: p.missing ? t('Produkt fehlt: {product}', { product: p.key }) : importedLabel(p, apps.length === 1, apps.some((a) => a.reconstruct?.pending)), group: OWN_GROUP(),
    ...(p.ipMedium ? { ipMedium: true } : {}), ...(p.rfMedium ? { rfMedium: true } : {}), ...(p.secure ? { secure: true } : {}),
  }));
  return [...sorted, ...imported];
}

export function isRfProduct(products, value) {
  const [kind, id] = String(value).split(':');
  const p = kind === 'product' ? (products?.products ?? []).find((x) => x.key === id) : (products?.deviceTypes ?? []).find((x) => x.mask === id);
  return !!p?.rfMedium;
}

export function placeProblem(state, values) {
  values = { ...values, product: chosenProduct(values) };
  const ip = isIpProduct(state.products, values.product);
  if (values.line === BACKBONE) return ip ? '' : t('Auf 0.0 IP-Backbone gehören nur IP-Geräte; ein TP-Gerät braucht eine TP-Linie.');
  const rfBus = busMedium(state.lines.find((b) => b.id === values.line)) === 'RF';
  const rf = isRfProduct(state.products, values.product);
  if (rf && !rfBus) return state.lines.some((b) => busMedium(b) === 'RF') ? t('Ein RF-Gerät gehört auf eine RF-Linie bzw. ein RF-Segment.') : t('Ein RF-Gerät gehört auf eine RF-Linie bzw. ein RF-Segment; die Anlage hat noch keine – zuerst einen TP/RF-Medienkoppler (2920) mit Medium RF anlegen.');
  if (!rf && rfBus) return t('Auf einer RF-Linie bzw. einem RF-Segment gehören nur RF-Geräte.');
  return '';
}

export function hasNoSerial(products, value) {
  const [kind, id] = String(value).split(':');
  const p = kind === 'product' ? (products?.products ?? []).find((x) => x.key === id) : (products?.deviceTypes ?? []).find((x) => x.mask === id);
  return p?.hasSerial === false;
}

export function isSecureProduct(products, value) {
  const [kind, id] = String(value).split(':');
  return kind === 'product' && !!(products?.products ?? []).find((x) => x.key === id)?.secure;
}

export function isIpProduct(products, value) {
  const [kind, id] = String(value).split(':');
  const p = kind === 'product' ? (products?.products ?? []).find((x) => x.key === id) : (products?.deviceTypes ?? []).find((x) => x.mask === id);
  return !!p?.ipMedium;
}

export function lineOptions(lines, fit = null) {
  const list = lines.some((b) => b.id === BACKBONE) ? lines : [{ id: BACKBONE, name: BACKBONE, kind: 'backbone', line: BACKBONE, segment: 0 }, ...lines];
  return list.map((b) => {
    const f = fit?.byId.get(b.id);
    return { value: b.id, label: busLabel(b), ...(f && !f.fits ? { disabled: true, title: f.reason } : {}) };
  });
}

export function fitOf(answer, { ip = false } = {}) {
  const byId = new Map();
  for (const b of answer?.lines ?? []) byId.set(b.id, { fits: b.fits !== false, reason: b.fits === false ? (b.reason?.text ? t(b.reason.text, b.reason.params ?? undefined) : String(b.reason?.msg ?? '')) : '' });
  if (!byId.has(BACKBONE)) byId.set(BACKBONE, ip ? { fits: true, reason: '' } : { fits: false, reason: t('Auf 0.0 IP-Backbone gehören nur IP-Geräte; ein TP-Gerät braucht eine TP-Linie.') });
  return { byId, media: answer?.media ?? [], none: ![...byId.values()].some((x) => x.fits) };
}

export function fitProblem(fit, line) {
  if (!fit) return '';
  if (fit.none) return t('Für dieses Produkt (Medium {media}) gibt es in der Anlage keine passende Linie; zuerst eine passende Linie oder einen passenden Koppler anlegen.', { media: fit.media.join(', ') || '–' });
  const f = fit.byId.get(line);
  return f && !f.fits ? f.reason : '';
}

export function deviceSpec(values, store) {
  const bus = store.state.lines.find((b) => b.id === values.line);
  values = { ...values, product: chosenProduct(values) };
  const [kind, id] = String(values.product).split(':');
  const serial = serialHex(values.serial) ?? String(values.serial ?? '').trim();
  const fdsk = fdskHex(values.fdsk) ?? String(values.fdsk ?? '').trim();
  return {
    line: isIpProduct(store.state.products, values.product) ? BACKBONE : bus?.line ?? values.line,
    ...(bus?.segment && !isIpProduct(store.state.products, values.product) ? { segment: bus.segment } : {}),
    ...(kind === 'product' ? { product: id } : { mask: id }),
    ...(serial && !hasNoSerial(store.state.products, values.product) ? { serial } : {}),
    ...(fdsk && isSecureProduct(store.state.products, values.product) && !hasNoSerial(store.state.products, values.product) ? { fdsk } : {}),
    ...(values.factory ? {} : { ia: String(values.ia).trim() }),
  };
}

const FIELD_OF = { line: 'line', segment: 'line', mask: 'product', product: 'product', application: 'application', serial: 'serial', fdsk: 'fdsk', ia: 'ia' };

function openDialog({ api, store, line, values, error, bad }) {
  const lines = store.state.lines;
  const products = productOptions(store.state.products);
  const isRfBus = (b) => busMedium(b) === 'RF';
  const first = lines.find((b) => b.id === line) ?? lines.find((b) => b.kind === 'line' && !isRfBus(b)) ?? lines.find((b) => b.kind === 'line') ?? lines[0];
  const tpFirst = lines.find((b) => b.kind === 'line' && !isRfBus(b)) ?? lines.find((b) => (b.kind === 'main' || b.kind === 'segment') && !isRfBus(b)) ?? null;
  const rfFirst = lines.find(isRfBus) ?? null;
  const onBackbone = line === BACKBONE;
  const ipFirst = onBackbone ? products.find((p) => p.ipMedium) : null;
  const rfStart = !onBackbone && first && isRfBus(first) ? products.find((p) => p.rfMedium) : null;
  const plain = products.find((p) => !p.ipMedium && !p.rfMedium);
  const start = values ?? {
    line: onBackbone ? BACKBONE : first?.id ?? '', product: ipFirst?.value ?? rfStart?.value ?? plain?.value ?? products[0]?.value ?? '', serial: '', fdsk: '', factory: true, ia: onBackbone ? (nextFreeIa(store.state, BACKBONE) ?? '') : first ? (nextFreeIa(store.state, first.line) ?? '') : '',
  };
  const fields = [
    { key: 'line', label: t('Linie'), type: 'select', value: start.line, options: lineOptions(lines), search: false },
    { key: 'product', label: t('Produkt'), type: 'select', value: start.product, options: products },
    { key: 'application', label: t('Applikation'), type: 'select', value: start.application ?? '', options: [], search: false },
    ...identityFields(start),
    { key: 'factory', label: t('Werkszustand (ohne Physikalische Adresse)'), type: 'checkbox', value: start.factory },
    { key: 'ia', label: t('Physikalische Adresse'), value: start.ia, placeholder: '14.1.5' },
  ];
  let fit = null;
  const dlg = createFormDialog(document.body, {
    title: t('Gerät hinzufügen'), icon: 'plus-box-outline', size: 'l', okLabel: t('Hinzufügen'), fields, error,
    validate: (v) => (fit?.none ? fitProblem(fit, v.line) : '')
      || placeProblem(store.state, v)
      || fitProblem(fit, v.line)
      || pendingProblem(store.state.products, chosenProduct(v).slice(8))
      || identityProblem(v, { hasSerial: !hasNoSerial(store.state.products, chosenProduct(v)), secure: isSecureProduct(store.state.products, chosenProduct(v)) })
      || (!v.factory && !/^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(String(v.ia).trim()) ? t('Die Physikalische Adresse muss wie „14.1.5“ aussehen – oder das Gerät bleibt im Werkszustand.') : ''),
    note: (v) => (v.factory ? t('Im Werkszustand hat das Gerät die Adresse 15.15.255; die ETS vergibt die Adresse beim Programmieren.') : ''),
  });

  const q = (k) => dlg.element.querySelector(`[data-key="${k}"]`);
  const lineSel = q('line');
  const ia = q('ia');
  const factory = q('factory');
  const productSel = q('product');
  const appSel = q('application');
  const syncApplication = () => {
    const opts = productSel.value.startsWith('product:') ? applicationOptions(store.state.products, productSel.value.slice(8)) : [];
    appSel.setOptions(opts);
    appSel.value = opts.find((o) => o.value === start.application)?.value ?? opts[0]?.value ?? '';
    appSel.closest('.form-field').hidden = !opts.length;
    dlg.update({});
  };
  let suggestedIa = start.ia;
  const fill = (input, text) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const syncPlaceholder = () => { const bus = store.state.lines.find((b) => b.id === lineSel.value); ia.placeholder = nextFreeIa(store.state, bus?.line ?? lineSel.value) ?? '14.1.5'; };
  lineSel.addEventListener('change', syncPlaceholder);
  syncPlaceholder();
  lineSel.addEventListener('change', () => {
    const bus = store.state.lines.find((b) => b.id === lineSel.value);
    if (ia.value.trim() !== '' && ia.value !== suggestedIa) return;
    suggestedIa = nextFreeIa(store.state, bus?.line ?? lineSel.value) ?? '';
    fill(ia, suggestedIa);
  });
  lineSel.addEventListener('change', () => identity.refresh());
  const sync = () => { ia.disabled = factory.checked; };
  factory.addEventListener('change', sync);
  sync();
  const adr = /^\d{1,2}\.\d{1,2}\.\d{1,3}$/;
  const identity = wireIdentity({
    root: dlg.element, api,
    context: () => ({
      hasSerial: !hasNoSerial(store.state.products, chosenProduct({ product: productSel.value, application: appSel.value })), secure: isSecureProduct(store.state.products, chosenProduct({ product: productSel.value, application: appSel.value })),
      line: store.state.lines.find((b) => b.id === lineSel.value)?.line ?? lineSel.value, ia: !factory.checked && adr.test(ia.value.trim()) ? ia.value.trim() : null,
      ...(chosenProduct({ product: productSel.value, application: appSel.value }).startsWith('product:') ? { product: chosenProduct({ product: productSel.value, application: appSel.value }).slice(8) } : { mask: productSel.value.slice(5) }),
    }),
  });
  productSel.addEventListener('change', () => { syncApplication(); identity.refresh(); });
  appSel.addEventListener('change', () => identity.refresh());
  ia.addEventListener('change', () => identity.refresh());
  factory.addEventListener('change', () => identity.refresh());
  const syncLine = () => {
    const ip = isIpProduct(store.state.products, productSel.value);
    const rf = isRfProduct(store.state.products, productSel.value);
    const onBackbone = lineSel.value === BACKBONE;
    const onRf = isRfBus(store.state.lines.find((b) => b.id === lineSel.value));
    const target = ip ? (onBackbone ? null : BACKBONE) : rf ? (onRf ? null : rfFirst?.id ?? null) : onBackbone || onRf ? tpFirst?.id ?? null : null;
    if (target === null) return;
    lineSel.value = target;
    lineSel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  productSel.addEventListener('change', syncLine);
  let fitSeq = 0;
  const refreshFit = async () => {
    if (typeof api.linesFor !== 'function') return;
    const seq = ++fitSeq;
    fit = null;
    const chosen = chosenProduct({ product: productSel.value, application: appSel.value });
    const [kind, id] = chosen.split(':');
    let answer;
    try { answer = await api.linesFor(kind === 'product' ? { product: id } : { mask: id }); } catch { return; }
    if (seq !== fitSeq || !dlg.element.isConnected) return;
    fit = fitOf(answer, { ip: isIpProduct(store.state.products, chosen) });
    lineSel.setOptions(lineOptions(store.state.lines, fit));
    const ok = (b) => fit.byId.get(b.id)?.fits;
    const keep = lineSel.value;
    if (!fit.byId.get(keep)?.fits) {
      const all = lineOptions(store.state.lines).map((o) => store.state.lines.find((b) => b.id === o.value) ?? { id: o.value, kind: 'backbone' });
      const target = all.find((b) => ok(b) && b.kind === 'line') ?? all.find(ok);
      lineSel.value = target?.id ?? keep;
      if (target) lineSel.dispatchEvent(new Event('change', { bubbles: true }));
    } else lineSel.value = keep;
    dlg.update({});
  };
  productSel.addEventListener('change', refreshFit);
  appSel.addEventListener('change', refreshFit);
  syncApplication();
  syncLine();
  refreshFit();
  identity.refresh();
  const off = store.on((ev) => { if (ev.kind === 'products') dlg.update({}); });
  dlg.result.then(off, off);

  for (const k of new Set(bad)) {
    const input = q(k);
    if (!input) continue;
    input.classList.add('is-invalid');
    const clear = () => input.classList.remove('is-invalid');
    input.addEventListener('input', clear, { once: true });
    input.addEventListener('change', clear, { once: true });
  }
  return dlg.result;
}

export async function askAddDevice({ api, store, line = null }) {
  let values = null;
  let error = '';
  let bad = [];
  await store.refreshProducts?.();
  for (;;) {
    values = await openDialog({ api, store, line, values, error, bad });
    if (!values) return null;
    if (!(await confirmReconstruct(store.state.products, chosenProduct(values).slice(8)))) { error = ''; bad = []; continue; }
    try {
      const label = productOptions(store.state.products).find((o) => o.value === chosenProduct(values))?.label ?? t('Gerät');
      return await withProgress({ title: t('Gerät hinzufügen'), text: t('{name}: Gerät wird angelegt …', { name: label }) }, () => api.addDevice(deviceSpec(values, store)));
    } catch (e) {
      const errors = fieldErrors(e);
      const label = { line: t('Linie'), product: t('Produkt'), serial: t('Seriennummer'), fdsk: t('FDSK'), ia: t('Physikalische Adresse') };
      bad = errors.map((x) => FIELD_OF[x.field]).filter(Boolean);
      error = errors.length ? errors.map((x) => (FIELD_OF[x.field] ? `${label[FIELD_OF[x.field]]}: ${x.text}` : x.text)).join('; ') : errorText(e);
    }
  }
}
