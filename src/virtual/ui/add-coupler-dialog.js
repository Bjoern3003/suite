import { t, createFormDialog } from './bridge/editor-ui.mjs';
import { errorText, fieldErrors, couplerKindText, typeText, couplerTypeText, productVersionText } from './labels.js';
import { busMedium } from './plant-model.js';
import { identityFields, identityProblem, wireIdentity, serialHex, fdskHex } from './identity-fields.js';

const styleText = (style) => (style === 'legacy' ? t('Legacy') : style === 'new' ? t('neu') : '');
const CORE = () => [{ value: '1', label: t('Core 1 – nur UDP') }, { value: '2', label: t('Core 2 – UDP und TCP') }];
const TUNNELLING = () => [{ value: '1', label: t('Tunnelling 1') }, { value: '2', label: t('Tunnelling 2 (Feature Services, nur mit Core 2)') }];
const MEDIA = () => [{ value: 'TP', label: t('TP (Twisted Pair)') }, { value: 'RF', label: t('RF (Funk)') }];
const COUPLER_TYPES = ['', 'bridge', 'repeater', 'segment'];
const COUPLER_TYPE_OPTIONS = () => COUPLER_TYPES.map((v) => ({ value: v, label: couplerTypeText(v) }));
const domainHex = (text) => String(text ?? '').replace(/[\s:_-]/g, '').toUpperCase();

const capsOf = (p) => new Set(String(p?.couplerCapabilities ?? '').split(/\s+/).filter(Boolean));
const rfCoupler = (p) => p.mask === '2920' && capsOf(p).has('RfReady');
const GROUPS = [['ipRouter', 'ipRouter'], ['line', 'line'], ['media', 'line'], ['segment', 'segment']];
const groupText = (group) => (group === 'media' ? t('Medienkoppler (TP/RF)') : couplerKindText(group));

function groupOf(kind, { product = null, mask }) {
  if (kind === 'segment') return !product || capsOf(product).has('SegmentCoupler') ? 'segment' : null;
  if (kind === 'line') return (product ? rfCoupler(product) : mask === '2920') ? 'media' : 'line';
  return kind;
}

const maskName = (ty, kind) => ty.names?.[kind]?.[ty.styles?.length ? 'new' : ''] ?? ty.name;

export function couplerOptions(products) {
  const types = products?.couplerTypes ?? [];
  const out = [];
  for (const [group, kind] of GROUPS) {
    const ok = (mask) => types.find((x) => x.mask === mask)?.kinds.includes(kind) && !(kind === 'segment' && String(mask).toUpperCase() === '091A');
    for (const p of (products?.products ?? []).filter((x) => x.kind === 'coupler' && ok(x.mask) && groupOf(kind, { product: x, mask: x.mask }) === group)) {
      const v = p.variant ?? {};
      const style = v.style ?? null;
      out.push({ value: `${kind}|product:${p.key}|${style ?? ''}|${v.core ?? 1}|${v.tunnelling ?? 1}`, label: p.missing ? t('Produkt fehlt: {product}', { product: p.key }) : [[p.name, p.orderNumber, productVersionText(p)].filter(Boolean).join(' · '), style ? `(${styleText(style)})` : ''].filter(Boolean).join(' '), group: groupText(group), mask: p.mask });
    }
    for (const ty of types.filter((x) => ok(x.mask) && groupOf(kind, { mask: x.mask }) === group)) {
      for (const style of ty.styles?.length ? ty.styles : [null]) {
        out.push({ value: `${kind}|mask:${ty.mask}|${style ?? ''}|1|1`, label: `${typeText(maskName(ty, kind))} ${style ? `(${styleText(style)}) ` : ''}(${t('ohne Produkt')})`, group: groupText(group), mask: ty.mask });
      }
    }
  }
  return out.map(({ value, label, group }) => ({ value, label, group }));
}

export function parseVariant(value) {
  const [kind, what, style, core, tunnelling] = String(value ?? '').split('|');
  const [type, id] = String(what ?? '').split(':');
  return { kind, ...(type === 'product' ? { product: id } : { mask: id }), style: style || null, core: Number(core) || 1, tunnelling: Number(tunnelling) || 1 };
}

export function variantInfo(products, value) {
  if (!value) return { mediaCoupler: false, rfReady: false, choices: [], hasSerial: true, secure: false, tunnels: null };
  const v = parseVariant(value);
  if (v.product) {
    const p = (products?.products ?? []).find((x) => x.key === v.product);
    return { mediaCoupler: !!p?.mediaCoupler, rfReady: !!p && rfCoupler(p), choices: p?.couplerTypeChoices ?? [], hasSerial: p?.hasSerial !== false, secure: !!p?.secure, tunnels: p?.tunnels ?? null };
  }
  const ty = (products?.couplerTypes ?? []).find((x) => x.mask === v.mask);
  return { mediaCoupler: !!ty?.mediaCoupler, rfReady: !!ty?.mediaCoupler, choices: ty?.couplerTypeChoices?.[v.style ?? ''] ?? [], hasSerial: ty?.hasSerial !== false, secure: false, tunnels: null };
}

export function hasTunnels(products, value) {
  if (!value) return false;
  const v = parseVariant(value);
  if (v.kind !== 'ipRouter') return false;
  if (!v.product) return true;
  const n = variantInfo(products, value).tunnels;
  return n === null || n.count > 0;
}

const lineOf = (text) => { const x = /^(\d{1,2})\.(\d{1,2})\.\d{1,3}$/.exec(String(text).trim()); return x ? `${Number(x[1])}.${Number(x[2])}` : null; };
const takenLines = (state) => new Set([...state.entries.values()].filter((e) => e.kind === 'coupler' && e.couplerKind !== 'segment').map((e) => lineOf(e.iaText)).filter(Boolean));

export function nextCouplerIa(state, kind, line = null) {
  const taken = takenLines(state);
  const area = Number.isInteger(state.area) ? state.area : 14;
  const areas = [area, ...Array.from({ length: 15 - area }, (_, i) => area + 1 + i), ...Array.from({ length: area - 1 }, (_, i) => area - 1 - i)].filter((a) => a >= 1 && a <= 15);
  if (kind === 'ipRouter') {
    const a = areas.find((x) => !taken.has(`${x}.0`));
    return a === undefined ? '' : `${a}.0.0`;
  }
  const mains = new Set((state.lines ?? []).filter((b) => b.kind === 'main').map((b) => Number(b.line.split('.')[0])));
  const only = line ? Number(String(line).split('.')[0]) : null;
  const hosts = areas.filter((a) => (only === null || a === only) && (mains.has(a) || (!mains.size && a === area)));
  if (kind === 'line') {
    for (const a of hosts) for (let y = 1; y < 16; y++) if (!taken.has(`${a}.${y}`)) return `${a}.${y}.0`;
    return '';
  }
  const used = new Set([...state.entries.values()].map((e) => e.iaText));
  const places = [];
  for (const a of areas) for (let y = 1; y < 16; y++) if (taken.has(`${a}.${y}`)) places.push(`${a}.${y}`);
  for (const place of line ? [line] : places.length ? places : [`${area}.1`]) for (let n = 64; n < 128; n++) if (!used.has(`${place}.${n}`)) return `${place}.${n}`;
  return '';
}

export function couplerPlaceProblem(state, kind, iaInput) {
  const line = lineOf(iaInput);
  if (kind === 'segment' || !line) return '';
  const clash = [...state.entries.values()].find((e) => e.kind === 'coupler' && e.couplerKind !== 'segment' && lineOf(e.iaText) === line);
  if (!clash) return '';
  const params = { line, ia: clash.iaText };
  if (/\.0$/.test(line)) return clash.couplerKind === 'ipRouter' ? t('Auf der Hauptlinie {line} gibt es schon einen Router ({ia}) – je Linie nur einer', params) : t('Auf der Hauptlinie {line} gibt es schon einen Koppler ({ia}) – je Linie nur einer', params);
  return t('Auf der Linie {line} gibt es schon einen Koppler ({ia}) – je Linie nur einer', params);
}

export function couplerHint(state, bus) {
  if (!bus || bus.kind === 'backbone') return { kind: 'ipRouter', ia: nextCouplerIa(state, 'ipRouter') };
  if (bus.kind === 'main') {
    const ia = nextCouplerIa(state, 'line', bus.line);
    const backbone = [...state.entries.values()].some((e) => e.kind === 'coupler' && e.couplerKind === 'ipRouter' && lineOf(e.iaText) === bus.line);
    return { kind: backbone ? 'line' : 'ipRouter', ia };
  }
  if (bus.kind === 'line' && !takenLines(state).has(bus.line)) return { kind: 'line', ia: `${bus.line}.0`, ...(busMedium(bus) === 'RF' ? { medium: 'RF' } : {}) };
  return { kind: 'segment', ia: nextCouplerIa(state, 'segment', bus.line) };
}

export function couplerSpec(values, products = null) {
  const v = parseVariant(values.variant);
  const ia = String(values.ia).trim();
  const serial = serialHex(values.serial) ?? String(values.serial ?? '').trim();
  const fdsk = fdskHex(values.fdsk) ?? String(values.fdsk ?? '').trim();
  const info = products === null ? null : variantInfo(products, values.variant);
  const domain = domainHex(values.domain);
  const explicitTp = values.medium === 'TP' && products !== null && variantInfo(products, values.variant).mediaCoupler;
  return {
    kind: v.kind, ...(v.product ? { product: v.product } : { mask: v.mask }), ...(v.style ? { style: v.style } : {}), ia,
    ...(serial && info?.hasSerial !== false ? { serial } : {}),
    ...(fdsk && info?.secure && info?.hasSerial !== false ? { fdsk } : {}),
    ...(v.kind === 'ipRouter' ? { core: Number(values.core) } : {}),
    ...(v.kind === 'ipRouter' && (products === null || hasTunnels(products, values.variant)) ? { tunnelling: Number(values.tunnelling), ...(v.product ? {} : { tunnels: Number(String(values.tunnels).trim()) }) } : {}),
    ...(v.kind !== 'ipRouter' && values.medium === 'RF' ? { medium: 'RF', ...(domain ? { domain } : {}) } : {}),
    ...(v.kind !== 'ipRouter' && explicitTp ? { medium: 'TP' } : {}),
    ...(v.kind === 'segment' && values.couplerType ? { couplerType: values.couplerType } : {}),
  };
}

export function sideProblem(products, values) {
  const v = parseVariant(values.variant);
  const info = variantInfo(products, values.variant);
  if (values.medium === 'RF' && v.kind !== 'ipRouter') {
    if (!info.mediaCoupler) return t('Eine RF-Linie bzw. ein RF-Segment braucht einen TP/RF-Medienkoppler (Maske 2920).');
    if (!info.rfReady) return t('Dieses Produkt ist ein TP-Koppler ohne RF-Fähigkeit (RfReady); eine RF-Linie bzw. ein RF-Segment braucht einen TP/RF-Medienkoppler mit RF-Fähigkeit.');
    const d = domainHex(values.domain);
    if (d && (!/^[0-9A-F]{12}$/.test(d) || d === '000000000000' || d === 'FFFFFFFFFFFF')) return t('Die Domänenadresse besteht aus 12 Hexziffern (z. B. 00FA:0000E107); 0000:00000000 und FFFF:FFFFFFFF sind nicht möglich.');
  }
  if (v.kind === 'segment' && values.couplerType && !info.choices.includes(values.couplerType)) {
    return t('Der Kopplertyp „{type}“ ist mit dieser Variante nicht möglich (möglich: {list}).', { type: couplerTypeText(values.couplerType), list: info.choices.map(couplerTypeText).join(', ') || '–' });
  }
  return '';
}

const SECURE_IP_WHY = () => t('KNX IP Secure arbeitet nur mit Core v2 (TCP) und Tunnelling v2');
const tunnelNote = (products, value) => {
  const n = variantInfo(products, value).tunnels;
  if (!n || n.count === 0) return '';
  return `${n.declared ? t('Zahl der Tunnel: {n} (legt die knxprod des Produkts fest).', { n: n.count }) : t('Zahl der Tunnel: {n} (die knxprod des Produkts nennt keine Zahl, Standard).', { n: n.count })} `;
};
export const isSecureRouter = (products, value) => !!value && parseVariant(value).kind === 'ipRouter' && variantInfo(products, value).secure;

const FIELD_OF = { kind: 'variant', mask: 'variant', product: 'variant', style: 'variant', ia: 'ia', serial: 'serial', fdsk: 'fdsk', core: 'core', tunnelling: 'tunnelling', tunnels: 'tunnels', medium: 'medium', media: 'medium', domain: 'domain', couplerType: 'couplerType' };

function openDialog({ api, store, bus, values, error, bad }) {
  const products = store.state.products;
  const options = couplerOptions(products);
  const hint = bus ? couplerHint(store.state, bus) : null;
  const ofKind = (o) => o.value.startsWith(`${hint?.kind ?? 'ipRouter'}|`);
  const first = (hint?.medium === 'RF' ? options.find((o) => ofKind(o) && variantInfo(products, o.value).rfReady) : null) ?? options.find(ofKind) ?? options[0];
  const startVariant = values?.variant ?? first?.value ?? '';
  const sv = startVariant ? parseVariant(startVariant) : { kind: 'ipRouter', core: 1, tunnelling: 1 };
  const start = values ?? {
    variant: startVariant, ia: hint && hint.kind === sv.kind ? hint.ia : nextCouplerIa(store.state, sv.kind), medium: hint?.medium === 'RF' && variantInfo(products, startVariant).rfReady ? 'RF' : 'TP', domain: '', couplerType: '',
    core: String(sv.core), tunnelling: String(sv.tunnelling), tunnels: '4', serial: '', fdsk: '',
  };
  const fields = [
    { key: 'variant', label: t('Variante'), type: 'select', value: start.variant, options },
    { key: 'ia', label: t('Physikalische Adresse'), value: start.ia, placeholder: '14.0.0' },
    ...identityFields(start),
    { key: 'medium', label: t('Medium der Linie bzw. des Segments'), type: 'select', value: start.medium, options: MEDIA(), search: false },
    { key: 'domain', label: t('Domänenadresse (RF)'), value: start.domain, placeholder: t('leer: Werkszustand, die ETS vergibt sie (z. B. 00FA:0000E107)') },
    { key: 'couplerType', label: t('Kopplertyp (Segmentkoppler)'), type: 'select', value: start.couplerType, options: COUPLER_TYPE_OPTIONS(), search: false },
    { key: 'core', label: t('Core-Version des Routers'), type: 'select', value: start.core, options: CORE(), search: false },
    { key: 'tunnelling', label: t('Tunnelling-Version des Routers'), type: 'select', value: start.tunnelling, options: TUNNELLING(), search: false },
    { key: 'tunnels', label: t('Anzahl der Tunnel'), value: start.tunnels, placeholder: '4' },
  ];
  const dlg = createFormDialog(document.body, {
    title: t('Koppler hinzufügen'), icon: 'router', size: 'l', okLabel: t('Hinzufügen'), fields, error,
    validate: (v) => {
      if (!v.variant) return t('Es gibt keine Variante zur Auswahl (die Produktliste ließ sich nicht laden).');
      const kind = parseVariant(v.variant).kind;
      if (!/^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(String(v.ia).trim())) return t('Die Physikalische Adresse muss wie „{example}“ aussehen.', { example: kind === 'ipRouter' ? '14.0.0' : kind === 'line' ? '14.1.0' : '14.1.64' });
      const place = couplerPlaceProblem(store.state, kind, v.ia);
      if (place) return place;
      const info = variantInfo(products, v.variant);
      const identity = identityProblem(v, { hasSerial: info.hasSerial, secure: info.secure });
      if (identity) return identity;
      if (hasTunnels(products, v.variant) && !parseVariant(v.variant).product && !/^\d{1,2}$/.test(String(v.tunnels).trim())) return t('Die Anzahl der Tunnel muss eine Zahl von 1 bis 16 sein.');
      if (hasTunnels(products, v.variant) && v.tunnelling === '2' && v.core !== '2') return t('Tunnelling v2 braucht Core v2');
      return sideProblem(products, v);
    },
    note: (v) => (parseVariant(v.variant).kind === 'ipRouter' ? `${tunnelNote(products, v.variant)}${isSecureRouter(products, v.variant) ? t('Der Router öffnet sofort eine eigene KNXnet/IP-Schnittstelle mit eigenem Port; der Port wird in der Anlagendatei gespeichert. KNX IP Secure arbeitet nur mit Core v2 (TCP) und Tunnelling v2.') : t('Der Router öffnet sofort eine eigene KNXnet/IP-Schnittstelle mit eigenem Port; der Port wird in der Anlagendatei gespeichert.')}`
      : v.medium === 'RF' ? t('Der TP/RF-Medienkoppler schließt eine neue RF-Linie bzw. ein neues RF-Segment an (Primärseite TP, Sekundärseite RF); die Domänenadresse ist der Startwert, die ETS kann sie neu vergeben.')
        : t('Der Koppler verbindet seine Linie mit der Hauptlinie bzw. die Segmente einer Linie; die Linie entsteht, wenn es sie noch nicht gibt.')),
  });

  const q = (k) => dlg.element.querySelector(`[data-key="${k}"]`);
  const variant = q('variant');
  const ia = q('ia');
  let suggested = start.ia;
  const fill = (input, text) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const syncRouter = () => {
    const router = parseVariant(variant.value).kind === 'ipRouter';
    const secure = isSecureRouter(products, variant.value);
    const tunnels = hasTunnels(products, variant.value);
    q('core').closest('.form-field').hidden = !router;
    q('tunnelling').closest('.form-field').hidden = !tunnels;
    q('tunnels').closest('.form-field').hidden = !tunnels || !!parseVariant(variant.value).product;
    for (const k of ['core', 'tunnelling', 'tunnels']) q(k).disabled = !router;
    for (const k of ['core', 'tunnelling']) {
      if (secure) { q(k).value = '2'; q(k).disabled = true; q(k).setAttribute('title', SECURE_IP_WHY()); } else q(k).removeAttribute('title');
    }
    dlg.update({});
  };
  const medium = q('medium');
  const syncSide = () => {
    const kind = parseVariant(variant.value).kind;
    const free = kind !== 'ipRouter' && variantInfo(products, variant.value).mediaCoupler;
    if (!free && medium.value !== 'TP') { medium.value = 'TP'; medium.dispatchEvent(new Event('change')); }
    medium.disabled = !free;
    q('domain').disabled = !free || medium.value !== 'RF';
    q('couplerType').disabled = kind !== 'segment';
  };
  medium.addEventListener('change', syncSide);
  variant.addEventListener('change', () => {
    const v = parseVariant(variant.value);
    if (ia.value.trim() === '' || ia.value === suggested) { suggested = nextCouplerIa(store.state, v.kind); fill(ia, suggested); }
    if (v.kind === 'ipRouter') { q('core').value = String(v.core); q('core').dispatchEvent(new Event('change')); q('tunnelling').value = String(v.tunnelling); q('tunnelling').dispatchEvent(new Event('change')); }
    syncRouter();
    syncSide();
  });
  const identity = wireIdentity({
    root: dlg.element, api,
    context: () => {
      const v = variant.value ? parseVariant(variant.value) : {};
      const info = variantInfo(products, variant.value);
      return { hasSerial: info.hasSerial, secure: info.secure, line: null, ia: lineOf(ia.value) ? ia.value.trim() : null, product: v.product, mask: v.mask, style: v.style ?? undefined };
    },
  });
  variant.addEventListener('change', () => identity.refresh());
  ia.addEventListener('change', () => identity.refresh());
  syncRouter();
  syncSide();
  identity.refresh();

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

export function mainErrors(errors) {
  const first = errors.find((x) => FIELD_OF[x.field] === 'ia');
  return first ? [first] : errors;
}

export async function askAddCoupler({ api, store, bus = null }) {
  let values = null;
  let error = '';
  let bad = [];
  for (;;) {
    values = await openDialog({ api, store, bus, values, error, bad });
    if (!values) return null;
    try {
      return await api.addCoupler(couplerSpec(values, store.state.products));
    } catch (e) {
      const errors = mainErrors(fieldErrors(e));
      const label = { variant: t('Variante'), ia: t('Physikalische Adresse'), serial: t('Seriennummer'), fdsk: t('FDSK'), medium: t('Medium der Linie bzw. des Segments'), domain: t('Domänenadresse (RF)'), couplerType: t('Kopplertyp (Segmentkoppler)'), core: t('Core-Version des Routers'), tunnelling: t('Tunnelling-Version des Routers'), tunnels: t('Anzahl der Tunnel') };
      bad = errors.map((x) => FIELD_OF[x.field]).filter(Boolean);
      error = errors.length ? errors.map((x) => (FIELD_OF[x.field] ? `${label[FIELD_OF[x.field]]}: ${x.text}` : x.text)).join('; ') : errorText(e);
    }
  }
}
