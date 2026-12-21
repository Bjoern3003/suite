import { N_, iaText } from '../bridge/editor-core.mjs';
import { MASKS, profileOf, maxApduOf } from '../device/profiles.mjs';
import { COUPLER_MASKS } from '../device/profiles-coupler.mjs';
import { kindOfIa, lineOfIa, couplerLines, createLineForest } from '../bus/topology.mjs';
import { parseConfig, normalizeSerial, serialUsable, FACTORY_IA } from './schema.mjs';
import { couplerTypesOf, couplerTypeChoices } from './area.mjs';
import { derivedSerial, hasSerial, wasWithoutSerial, keyOfEntry } from './serial.mjs';
import { createProducts, ProductError, isSecureProduct } from './products.mjs';
import { makeError } from './errors.mjs';
import { isIpDevice, BACKBONE_LINE } from './ip-device.mjs';
import { busMedium, mediumVerdict } from './medium.mjs';
import { checkRf } from './rf-device.mjs';
import { checkRfInterfaces, rfInterfaceTunnelIas } from './rf-interface.mjs';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

export const toleranceKey = (key, code) => JSON.stringify([key, code]);

export function violationSig(code, e) {
  if (code === 'mediumMismatch') return JSON.stringify([e.product ?? null, e.mask, e.line, e.segment ?? 0]);
  if (code === 'routerBelowBackbone' || code === 'routerAboveLine') return JSON.stringify([e.kind, Number.isInteger(e.ia) ? [(e.ia >> 12) & 0xf, ((e.ia >> 8) & 0xf) === 0] : null]);
  if (code === 'tunnelCountMismatch') return JSON.stringify([e.product ?? null, Array.isArray(e.tunnelIas) ? e.tunnelIas.length : null]);
  return JSON.stringify([e.product ?? null, e.mask, e.endpoint?.core ?? null, e.endpoint?.tunnelling ?? null]);
}

function checkApdu(entry, path, e) {
  let limit;
  try { limit = maxApduOf(profileOf(entry.mask, { style: entry.style ?? undefined })); } catch { return; }
  const hex = entry.mask.toString(16).toUpperCase().padStart(4, '0');
  const over = (value, where) => {
    if (value === null || value === undefined || value <= limit) return;
    e(where, limit === 15 ? N_('Die Maske {mask} kennt nur Standardrahmen (größte APDU 15), nicht {value}') : N_('Die Maske {mask} kann höchstens die APDU-Länge {max}, nicht {value}'), { mask: hex, max: limit, value });
  };
  over(entry.maxApdu, `${path}.maxApdu`);
}

export function checkConfig(raw, { products = null, baseDir = process.cwd(), migrateIp = false, imported = [], tolerate = null } = {}) {
  const parsed = parseConfig(raw);
  if (parsed.errors.length) return { config: null, errors: parsed.errors };
  const { config } = parsed;
  const errors = [];
  const e = (path, text, params, code) => errors.push(makeError(path, text, params, code));
  const warnings = [];
  const pending = [];
  const rule = (entry, path, code, text, params) => { pending.push({ entry, path, code, text, params }); };
  const reg = products ?? createProducts({ manifest: config.products.manifest, baseDir, imported });
  if (!products && reg.manifestError) e('products.manifest', reg.manifestError.text, reg.manifestError.params);

  const lines = new Map();
  const listed = new Set();
  config.lines.forEach((l, i) => {
    if (listed.has(l.id)) e(`lines[${i}].id`, N_('Die Linie {line} ist doppelt aufgeführt'), { line: l.id });
    listed.add(l.id);
    lines.set(l.id, l.segments);
    if (/^\d+\.0$/.test(l.id)) {
      const text = N_('Die Linie {line} kann nicht RF sein: Hauptlinien x.0 sind TP und der IP-Backbone 0.0 ist IP (RF gibt es nur auf Linien x.y und ihren Segmenten)');
      if (l.mediaGiven) l.media.forEach((m, k) => { if (m === 'RF') e(`lines[${i}].media[${k}]`, text, { line: l.id }); });
      else if (l.medium === 'RF') e(`lines[${i}].medium`, text, { line: l.id });
    }
  });
  const lineKnown = (path, line, ia = null) => {
    if (lines.has(line) || /^\d+\.0$/.test(line)) return true;
    e(path, ia === null ? N_('Die Linie {line} ist nicht in „lines“ aufgeführt') : N_('Die Linie {line} des Kopplers {ia} ist nicht in „lines“ aufgeführt'), { line, ia: ia === null ? '' : iaText(ia) });
    return false;
  };

  const resolve = (entry, path) => {
    if (!entry.product) return;
    try {
      if (entry.product.key !== undefined) {
        const p = reg.get(entry.product.key);
        if (!p) throw new ProductError(config.products.manifest ? N_('Das Produkt „{key}“ steht nicht im Manifest (verfügbar: {keys})') : N_('Das Produkt „{key}“ lässt sich nicht finden: es ist kein Manifest angegeben (products.manifest)'), { key: entry.product.key, keys: reg.keys().join(', ') || '–' });
        entry.info = p;
      } else entry.info = reg.fromFile(entry.product.file, { appId: entry.product.appId ?? null, productId: entry.product.productId ?? null });
    } catch (err) {
      if (!(err instanceof ProductError)) throw err;
      e(entry.product.key !== undefined ? `${path}.product` : `${path}.product.file`, err.text, err.params);
    }
  };
  const settleMask = (entry, path, fallback) => {
    if (entry.info) {
      if (entry.mask === null) entry.mask = entry.info.mask;
      else if (entry.mask !== entry.info.mask) e(`${path}.product`, N_('Die Maske des Produkts „{product}“ ({productMask}) passt nicht zur Maske des Geräts ({mask})'), { product: entry.info.key, productMask: hex4(entry.info.mask), mask: hex4(entry.mask) });
    }
    if (entry.mask === null) entry.mask = fallback;
  };

  const serials = new Map();
  const pendingSerials = [];
  const checkSerial = (entry, path) => {
    if (!hasSerial(entry.mask, entry.style, { extObjects: entry.info?.extendedPropertyServices === true })) { entry.serial = null; return; }
    const raw0 = entry.serial;
    if (raw0 === null || raw0.trim() === '') { entry.serial = null; pendingSerials.push({ entry, path }); return; }
    const hex = normalizeSerial(raw0);
    if (hex === null) { e(`${path}.serial`, N_('Die Seriennummer „{value}“ muss aus 12 Hexziffern bestehen (z. B. 00FAAF120001)'), { value: raw0 }); entry.serial = null; return; }
    if (!serialUsable(hex)) { e(`${path}.serial`, N_('Die Seriennummer {serial} ist nicht verwendbar: sie darf nicht nur aus 0 bzw. nur aus F bestehen'), { serial: hex }); entry.serial = null; return; }
    if (serials.has(hex)) e(`${path}.serial`, N_('Die Seriennummer {serial} ist doppelt (auch bei {other})'), { serial: hex, other: serials.get(hex) });
    else serials.set(hex, path);
    entry.serial = hex;
  };
  const ids = new Map();
  const checkId = (entry, path, prefix, index) => {
    if (entry.id === null) { let n = index + 1; while (ids.has(`${prefix}-${n}`)) n++; entry.id = `${prefix}-${n}`; ids.set(entry.id, path); return; }
    if (ids.has(entry.id)) e(`${path}.id`, N_('Die Kennung „{id}“ ist doppelt (auch bei {other})'), { id: entry.id, other: ids.get(entry.id) });
    else ids.set(entry.id, path);
  };

  const owners = new Map();
  const takeIa = (ia, path) => {
    if (owners.has(ia)) e(path, N_('Die Physikalische Adresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(ia), other: owners.get(ia) });
    else owners.set(ia, path);
  };

  const forest = createLineForest();
  const star = new Map();
  const routerTunnels = [];
  config.couplers.forEach((c, i) => {
    const path = `couplers[${i}]`;
    checkId(c, path, 'coupler', i);
    resolve(c, path);
    if (c.info?.source === 'file' && /\.products$/i.test(String(c.product?.file ?? '').split(/[\\/]+/).filter(Boolean).slice(-2, -1)[0] ?? '')) {
      e(`${path}.product.file`, N_('Koppler und Router werden nicht mehr aus eigenen knxprods eingelesen: das Produkt „{file}“ ist nicht mehr eingelesen'), { file: c.product.file });
      c.info = undefined;
    }
    settleMask(c, path, c.kind === 'ipRouter' ? 0x091a : 0x0912);
    checkSerial(c, path);
    checkApdu(c, path, e);
    takeIa(c.ia, `${path}.ia`);
    if (!COUPLER_MASKS.includes(c.mask)) e(`${path}.mask`, N_('Die Maske {mask} ist kein Koppler (verfügbar: {list})'), { mask: hex4(c.mask), list: COUPLER_MASKS.map(hex4).join(', ') });
    else if (c.kind !== 'area' && !couplerTypesOf(c.kind).includes(c.mask)) e(`${path}.mask`, N_('Die Maske {mask} ist für die Kopplerart „{kind}“ nicht verfügbar (verfügbar: {list})'), { mask: hex4(c.mask), kind: c.kind, list: couplerTypesOf(c.kind).map(hex4).join(', ') });
    if (c.style !== null && c.mask !== 0x0912 && c.mask !== 0x091a) e(`${path}.style`, N_('Der Stil gilt nur für die Masken 0912 und 091A'));
    if (c.couplerType) {
      const choices = couplerTypeChoices(c.mask, c.style);
      if (c.kind !== 'segment') e(`${path}.couplerType`, N_('Den Kopplertyp (couplerType) gibt es nur beim Segmentkoppler x.y.d: Linienkoppler, Bereichskoppler und Router werten PID 59 nicht aus'));
      else if (!COUPLER_MASKS.includes(c.mask) || choices.includes(c.couplerType)) { }
      else if (c.mask === 0x0912 && c.style !== 'new') e(`${path}.couplerType`, N_('Der Kopplertyp „{type}“ braucht bei der Maske 0912 den Stil „new“: PID 59 gibt es nur mit Property-basierter Konfiguration (AN195)'), { type: c.couplerType });
      else e(`${path}.couplerType`, N_('Der Kopplertyp „{type}“ ist mit der Maske {mask} nicht möglich (möglich: {list})'), { type: c.couplerType, mask: hex4(c.mask), list: choices.join(', ') || '–' });
    }
    if (c.gas.length && c.preload !== 'loaded') e(`${path}.gas`, N_('Die Gruppenadressen der Filtertabelle wirken nur mit preload „loaded“'));
    const ipCoupler = c.kind === 'ipRouter' || (c.kind === 'segment' && c.mask === 0x091a);
    if (!ipCoupler) {
      if (c.tunnelsGiven) e(`${path}.tunnels`, N_('Tunnel gibt es nur beim IP-Router'));
      if (c.endpoint) e(`${path}.endpoint`, N_('Eine eigene Schnittstelle (endpoint) gibt es nur beim IP-Router'));
    }
    const addrKind = kindOfIa(c.ia);
    const ia = iaText(c.ia);
    let wellFormed = true;
    if (c.kind === 'line' && addrKind !== 'line') { e(`${path}.ia`, N_('Ein Linienkoppler braucht eine Adresse x.y.0 (y ungleich 0), nicht {ia}'), { ia }); wellFormed = false; }
    if (c.kind === 'area' && addrKind !== 'area') { e(`${path}.ia`, N_('Ein Bereichskoppler braucht eine Adresse x.0.0, nicht {ia}'), { ia }); wellFormed = false; }
    if (c.kind === 'segment' && addrKind !== 'segment') { e(`${path}.ia`, N_('Ein Segmentkoppler braucht eine Teilnehmernummer ungleich 0 (z. B. 14.1.64), nicht {ia}'), { ia }); wellFormed = false; }
    if (c.kind === 'ipRouter' && addrKind === 'segment') { e(`${path}.ia`, N_('Ein IP-Router braucht eine Adresse x.y.0, nicht {ia}'), { ia }); wellFormed = false; }
    if (c.kind !== 'segment' && c.segments) e(`${path}.segments`, N_('Segmente gibt es nur beim Segmentkoppler'));
    const line = lineOfIa(c.ia);
    if (c.line !== null && c.line !== line) { e(`${path}.line`, N_('Der Koppler {ia} gehört zur Linie {found}, nicht zur Linie {line}'), { ia, found: line, line: c.line }); wellFormed = false; }
    if (c.kind !== 'area' && !lineKnown(`${path}.ia`, line, c.ia)) wellFormed = false;
    if (c.kind === 'segment' && c.mask !== null) {
      if (c.mask === 0x091a && line !== BACKBONE_LINE) { e(`${path}.ia`, N_('Der IP-TP-Segmentkoppler (Maske 091A) gehört auf die Linie 0.0 IP-Backbone, nicht auf die Linie {line}'), { line }); wellFormed = false; }
      if (c.mask !== 0x091a && line === BACKBONE_LINE) { e(`${path}.ia`, N_('Auf der Linie 0.0 IP-Backbone ist nur der IP-TP-Segmentkoppler 091A als Segmentkoppler möglich, nicht die Maske {mask}'), { mask: hex4(c.mask) }); wellFormed = false; }
    }
    let segments = c.segments;
    if (c.kind === 'segment' && wellFormed) {
      if (!segments) { const n = (star.get(line) ?? 0) + 1; star.set(line, n); segments = [0, n]; }
      const count = lines.get(line) ?? 1;
      const bad = segments.find((s) => s >= count);
      if (bad !== undefined) { e(`${path}.${c.segments ? 'segments' : 'ia'}`, N_('Der Segmentkoppler {ia} braucht das Segment {segment}, aber die Linie {line} hat nur {count} Segmente'), { ia, segment: bad, line, count }); wellFormed = false; }
      else if (segments[0] === segments[1]) { e(`${path}.segments`, N_('Ein Segmentkoppler verbindet zwei verschiedene Segmente')); wellFormed = false; }
    }
    if (wellFormed && c.kind !== 'area') {
      const ends = couplerLines({ kind: c.kind === 'ipRouter' ? addrKind : c.kind, ia: c.ia, ipSide: c.kind === 'ipRouter', segments: segments ?? [0, 1] });
      c.ends = ends;
      if (!forest.connect(ends.primary, ends.secondary)) e(path, N_('Schleife: der Koppler {ia} verbindet die Linien {primary} und {secondary}, die schon verbunden sind'), { ia, primary: ends.primary, secondary: ends.secondary });
      if (ipCoupler) routerTunnels.push({ c, path, line: ends.secondary.split('#')[0] });
    }
    if (c.kind === 'segment' && segments) c.segments = segments;
  });
  const routers = config.couplers.map((c, i) => ({ c, i })).filter(({ c }) => c.kind === 'ipRouter' && Number.isInteger(c.ia));
  for (const { c, i } of routers) {
    const area = (c.ia >> 12) & 0xf;
    const backbone = ((c.ia >> 8) & 0xf) === 0;
    const other = routers.find(({ c: o, i: j }) => j < i && ((o.ia >> 12) & 0xf) === area && (((o.ia >> 8) & 0xf) === 0) !== backbone);
    if (!other) continue;
    const params = { ia: iaText(c.ia), area, other: iaText(other.c.ia) };
    if (backbone) rule(c, `couplers[${i}].ia`, 'routerAboveLine', N_('Der Router {ia} ist ein Bereichskoppler (x.0.0), im Bereich {area} gibt es aber schon den Linien-Router {other} (x.y.0): nach der KNX-IP-Spezifikation (03_02_06 §1.5 Rule 2/3) schließen sich beide aus'), params);
    else rule(c, `couplers[${i}].ia`, 'routerBelowBackbone', N_('Der Router {ia} ist ein Linien-Router (x.y.0), im Bereich {area} gibt es aber schon den Bereichskoppler {other} (x.0.0): nach der KNX-IP-Spezifikation (03_02_06 §1.5 Rule 2/3) schließen sich beide aus'), params);
  }
  const SECURE_CORE = N_('KNX IP Secure braucht Core v2 (TCP): Core 1 ist für {ia} nicht möglich (03_08_09 §2.2.3, AN216)');
  const SECURE_TUNNELLING = N_('KNX IP Secure braucht Tunnelling v2: Tunnelling 1 ist für {ia} nicht möglich (03_08_09 §2.2.3, AN216)');
  config.couplers.forEach((c, i) => {
    if (!isSecureProduct(c.info) || (c.kind !== 'ipRouter' && !(c.kind === 'segment' && c.mask === 0x091a))) return;
    if (c.endpoint?.core === 1) rule(c, `couplers[${i}].endpoint.core`, 'secureCoreV1', SECURE_CORE, { ia: iaText(c.ia) });
    if (c.endpoint?.tunnelling === 1) rule(c, `couplers[${i}].endpoint.tunnelling`, 'secureTunnellingV1', SECURE_TUNNELLING, { ia: iaText(c.ia) });
  });
  config.couplers.forEach((c, i) => {
    const declared = c.info?.additionalAddresses;
    if (!Number.isInteger(declared) || !Array.isArray(c.tunnelIas) || (c.kind !== 'ipRouter' && !(c.kind === 'segment' && c.mask === 0x091a))) return;
    if (c.tunnelIas.length !== declared) rule(c, `couplers[${i}].tunnels`, 'tunnelCountMismatch', N_('Die knxprod des Produkts legt {declared} Tunnel fest, {ia} hat {count}'), { ia: iaText(c.ia), declared, count: c.tunnelIas.length });
  });
  const segmentCouplers = config.couplers.filter((c) => c.kind === 'segment' && Array.isArray(c.segments));
  config.couplers.forEach((c, i) => {
    if (c.kind !== 'segment' || c.couplerType !== 'segment' || !Array.isArray(c.segments)) return;
    const line = lineOfIa(c.ia);
    const other = segmentCouplers.find((d) => d !== c && lineOfIa(d.ia) === line && c.segments.includes(d.segments[1]));
    if (other) e(`couplers[${i}].segments`, N_('Der Segmentkoppler {ia} hängt an Segment {segment} der Linie {line}, das schon die Sekundärseite des Kopplers {other} ist (AN195: nie an das Sekundärsegment eines anderen Segmentkopplers, Repeaters oder einer Brücke)'), { ia: iaText(c.ia), segment: other.segments[1], line, other: iaText(other.ia) });
  });

  const moved = [];
  config.devices.forEach((d, i) => {
    const path = `devices[${i}]`;
    checkId(d, path, 'device', i);
    resolve(d, path);
    settleMask(d, path, null);
    const ip = isIpDevice(d.mask);
    if (ip && d.line !== BACKBONE_LINE) {
      if (migrateIp) { moved.push({ index: i, from: d.line, ia: d.ia }); d.line = BACKBONE_LINE; d.segment = 0; d.ia = null; }
      else e(`${path}.line`, N_('Ein IP-Gerät (Maske {mask}) gehört auf die Linie 0.0 IP-Backbone, nicht auf {line}'), { mask: hex4(d.mask), line: d.line }, 'mediumMismatch');
    } else if (!ip && d.mask !== null && d.line === BACKBONE_LINE) {
      if (d.segment === 0) { }
      else if (!config.couplers.some((c) => c.kind === 'segment' && c.mask === 0x091a && lineOfIa(c.ia) === BACKBONE_LINE && Array.isArray(c.segments) && c.segments[1] === d.segment)) e(`${path}.segment`, N_('Ein TP-Gerät (Maske {mask}) auf 0.0 gehört in ein TP-Segment hinter einem IP-TP-Segmentkoppler 091A; das Segment {segment} ist keine Sekundärseite eines solchen Kopplers'), { mask: hex4(d.mask), segment: d.segment });
    }
    if (!ip && (d.endpoint || d.tunnelsGiven)) e(`${path}.${d.endpoint ? 'endpoint' : 'tunnels'}`, N_('Eine eigene KNXnet/IP-Schnittstelle (endpoint, tunnels) haben nur IP-Geräte'));
    checkSerial(d, path);
    if (d.mask !== null) checkApdu(d, path, e);
    if (d.mask !== null && !MASKS.includes(d.mask)) {
      e(`${path}.mask`, COUPLER_MASKS.includes(d.mask) ? N_('Die Maske {mask} ist ein Koppler: Koppler gehören in „couplers“') : N_('Für die Maske {mask} gibt es keinen Gerätedummy (verfügbar: {list})'), { mask: hex4(d.mask), list: MASKS.map(hex4).join(', ') });
    }
    const count = lines.get(d.line) ?? 1;
    if (lineKnown(`${path}.line`, d.line) && d.segment >= count) e(`${path}.segment`, N_('Die Linie {line} hat nur {count} Segmente: Segment {segment} gibt es nicht'), { line: d.line, count, segment: d.segment });
    if (d.ia === FACTORY_IA) d.ia = null;
    if (d.info?.hasIndividualAddress === false && (d.ia !== null || (d.projectIa !== null && d.projectIa !== undefined))) e(`${path}.ia`, N_('Das Produkt „{product}“ hat keine Individuelle Adresse (Hardware ohne PA): „ia“ und „projectIa“ müssen leer sein'), { product: d.info.key });
    if (d.ia !== null) {
      if ((d.ia & 0xff) === 0) e(`${path}.ia`, N_('Die Teilnehmeradresse 0 ist den Kopplern vorbehalten: {ia}'), { ia: iaText(d.ia) });
      else if (lineOfIa(d.ia) !== d.line) e(`${path}.ia`, N_('Die Adresse {ia} gehört nicht zur Linie {line} (erwartet {line}.n)'), { ia: iaText(d.ia), line: d.line });
      takeIa(d.ia, `${path}.ia`);
    }
    if (d.projectIa !== null && d.projectIa !== undefined) {
      if (d.ia !== null) e(`${path}.projectIa`, N_('„projectIa“ gibt es nur bei Geräten ohne eigene Adresse („ia“ ist null)'));
      else if ((d.projectIa & 0xff) === 0) e(`${path}.projectIa`, N_('Die Teilnehmeradresse 0 ist den Kopplern vorbehalten: {ia}'), { ia: iaText(d.projectIa) });
      else if (lineOfIa(d.projectIa) !== d.line) e(`${path}.projectIa`, N_('Die Adresse {ia} gehört nicht zur Linie {line} (erwartet {line}.n)'), { ia: iaText(d.projectIa), line: d.line });
      else takeIa(d.projectIa, `${path}.projectIa`);
    }
    if (d.preload === 'loaded' && !d.product) e(`${path}.preload`, N_('„loaded“ braucht ein Produkt: das Speicherabbild der Applikation'));
    else if (d.preload === 'loaded' && d.info?.noApplication) e(`${path}.preload`, N_('„loaded“ geht nicht mit dem Produkt „{product}“: es hat kein Applikationsprogramm, es gibt kein Speicherabbild'), { product: d.info.key });
  });

  checkRf(config, e);

  config.devices.forEach((d, i) => {
    const path = `devices[${i}]`;
    if (d.mask === null) return;
    const who = { ia: d.ia === null ? d.id : iaText(d.ia) };
    if (!errors.some((x) => x.path === `${path}.line` || x.path === `${path}.segment`)) {
      const why = mediumVerdict({ info: d.info ?? null, mask: d.mask, device: who.ia }, { line: d.line, segment: d.segment, medium: busMedium(config, d.line, d.segment) });
      if (why) rule(d, `${path}.${d.segment ? 'segment' : 'line'}`, why.code, why.text, why.params);
    }
    if (isIpDevice(d.mask) && isSecureProduct(d.info)) {
      if (d.endpoint?.core === 1) rule(d, `${path}.endpoint.core`, 'secureCoreV1', SECURE_CORE, who);
      if (d.endpoint?.tunnelling === 1 && d.tunnelCount > 0) rule(d, `${path}.endpoint.tunnelling`, 'secureTunnellingV1', SECURE_TUNNELLING, who);
    }
  });

  config.interfaces.forEach((x, i) => {
    checkId(x, `interfaces[${i}]`, 'interface', i);
    if (x.serial !== null && x.serial.trim() !== '') checkSerial(x, `interfaces[${i}]`);
    else x.serial = null;
  });
  checkRfInterfaces(config, { e, lineKnown, segmentsOf: (l) => lines.get(l) ?? 1, takeIa });

  const externBuses = new Set();
  const externPortsUsed = new Set();
  config.externPorts.forEach((x, i) => {
    const path = `externPorts[${i}]`;
    if (x.port !== undefined) {
      if (externPortsUsed.has(x.port)) e(`${path}.port`, N_('Der Port {port} ist für den externen Zugang doppelt vergeben'), { port: x.port });
      else externPortsUsed.add(x.port);
    }
    if (!lineKnown(`${path}.line`, x.line)) return;
    const count = lines.get(x.line) ?? 1;
    if (x.segment >= count) { e(`${path}.segment`, N_('Die Linie {line} hat nur {count} Segmente: Segment {segment} gibt es nicht'), { line: x.line, count, segment: x.segment }); return; }
    const bus = x.segment ? `${x.line}#${x.segment}` : x.line;
    const medium = busMedium(config, x.line, x.segment);
    if (medium !== 'TP') { e(`${path}.line`, N_('Ein externer Zugang gehört an eine TP-Linie bzw. ein TP-Segment, nicht an {bus} (Medium {medium})'), { bus, medium }); return; }
    if (externBuses.has(bus)) e(`${path}.line`, N_('Der Bus {bus} hat den externen Zugang schon'), { bus });
    else externBuses.add(bus);
  });

  for (const { entry } of pendingSerials) {
    const offered = wasWithoutSerial(entry.mask, entry.style) ? normalizeSerial(String(entry.info?.serial ?? '')) : null;
    const hex = offered && serialUsable(offered) && !serials.has(offered) ? offered : derivedSerial({ ia: entry.ia ?? null, line: entry.line ?? lineOfIa(entry.ia), used: new Set(serials.keys()) });
    serials.set(hex, 'derived');
    entry.serial = hex;
  }
  for (const x of config.interfaces) {
    if (x.serial !== null) continue;
    x.serial = derivedSerial({ ia: x.ia, line: x.line, used: new Set(serials.keys()) });
    serials.set(x.serial, 'derived');
  }

  for (const { entry, path, code, text, params } of pending) {
    const key = keyOfEntry(entry);
    const sig = violationSig(code, entry);
    if (tolerate === 'all' || (tolerate instanceof Map && tolerate.get(toleranceKey(key, code)) === sig)) warnings.push({ id: entry.id, key, sig, ...makeError(path, text, params, code) });
    else errors.push(makeError(path, text, params, code));
  }

  const tunnelOwners = new Map();
  const checkTunnels = (list, base, given, line, what) => {
    list.forEach((ia, k) => {
      const path = given ? `${base}.tunnels[${k}]` : `${base}.tunnels`;
      if ((ia & 0xff) === 0) e(path, N_('Die Teilnehmeradresse 0 ist den Kopplern vorbehalten: {ia}'), { ia: iaText(ia) });
      if (lineOfIa(ia) !== line) e(path, what === 'router' ? N_('Die Tunneladresse {ia} liegt nicht auf der Router-Linie {line}') : N_('Die Tunneladresse {ia} liegt nicht auf der Linie {line} der Schnittstelle'), { ia: iaText(ia), line });
      if (tunnelOwners.has(ia)) e(path, N_('Die Tunneladresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(ia), other: tunnelOwners.get(ia) });
      else if (owners.has(ia)) e(path, N_('Die Tunneladresse {ia} ist schon als Physikalische Adresse vergeben (bei {other})'), { ia: iaText(ia), other: owners.get(ia) });
      else tunnelOwners.set(ia, path);
    });
  };
  for (const { c, path, line } of routerTunnels) checkTunnels(c.tunnelIas ?? [], path, c.tunnelsGiven, line, 'router');
  config.interfaces.forEach((x, i) => { if (x.tunnelIas) checkTunnels(x.tunnelIas, `interfaces[${i}]`, true, x.line, 'interface'); });
  const ipDevices = config.devices.map((d, i) => ({ d, path: `devices[${i}]` })).filter(({ d }) => isIpDevice(d.mask));
  for (const { d, path } of ipDevices) if (d.tunnelIas) checkTunnels(d.tunnelIas, path, true, BACKBONE_LINE, 'ipDevice');
  const taken = () => new Set([...owners.keys(), ...tunnelOwners.keys()].map((n) => iaText(n)));
  for (const { d, path } of ipDevices) {
    if (d.tunnelIas) continue;
    d.tunnelIas = [];
    for (let k = 0; k < d.tunnelCount; k++) {
      let n = 230;
      const used = taken();
      while (used.has(`0.0.${n}`) && n < 255) n++;
      if (used.has(`0.0.${n}`)) { e(path, N_('Keine freie Standard-Tunneladresse auf der Linie 0.0 (0.0.230 bis 0.0.255)')); break; }
      const ia = (n & 0xff);
      d.tunnelIas.push(ia);
      tunnelOwners.set(ia, 'default');
    }
  }
  for (const x of config.interfaces) {
    if (x.tunnelIas) continue;
    x.tunnelIas = rfInterfaceTunnelIas(x.ia, x.tunnelCount, new Set([...owners.keys(), ...tunnelOwners.keys()]));
    for (const ia of x.tunnelIas) tunnelOwners.set(ia, 'default');
  }

  return errors.length ? { config: null, errors, moved, warnings } : { config, errors, moved, warnings };
}

export const validate = (raw, options) => checkConfig(raw, options).errors;
