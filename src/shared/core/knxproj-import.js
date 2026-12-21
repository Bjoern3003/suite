import { N_ } from './i18n.js';
import { ETS_CHARSET_IDS } from './charset.js';
import { apduOfAttrs, routerApduOfAttrs } from './apdu.js';
import { MEDIA, MAX_SEGMENT_NUMBER, newArea, findLine } from './topology.js';
import { unsupportedMediumName } from './topology-media.js';
import { hasUsage, canHoldDevices } from './buildings.js';
import { DPT_RE } from './group-addresses.js';
import { deviceOrigin, mainSegmentOf, walkGroupAddresses, walkSpaces } from './knxproj-read.js';
import { deviceLabel } from './device-label.js';
import { comSettingsOf, COM_SETTING_ATTRS } from './com-settings.js';
import { storedComment } from './rtf.js';
import { tunnelsOfAttrs, linkBusInterfaces, busInterfacesOfRefs, fillTunnelSlots, realSlotCount } from './tunnels.js';
import { ipConfigOf, isIPv4 } from './ip-config.js';
import { backboneSecurityFromEts } from './backbone-security.js';
import { latencyMsFromEts, syncFractionFromEts } from './backbone-latency.js';
import { tagsOfAttrs, validNamespace } from './project-tags.js';
import { certificatesOfAttrs, passwordFlags } from './device-security.js';
import { isCompletionStatus, isProjectType, loadedOf, deviceCommentsOf, PROJECT_NUMBER_MAX } from './project-info.js';

const NAME_MAX = 200;

export function charsetOfCodePage(codePage) {
  const cp = String(codePage ?? '').trim().toLowerCase();
  if (!cp) return null;
  if (ETS_CHARSET_IDS.includes(cp)) return { charset: cp, exact: true };
  if (/^iso-8859-\d+$/.test(cp)) return { charset: 'iso-8859-1', exact: false };
  return { charset: 'utf-8', exact: false };
}

export function mapKnxprojStructure(model, { newId, now = () => new Date().toISOString(), deviceApp = () => ({}), deviceAppSig = null, memo = null } = {}) {
  const warnings = [];
  const notMapped = [];
  const infos = [];
  const note = (code, text, params = null) => infos.push({ code, text, params });
  const warn = (code, text, params = null) => warnings.push({ code, text, params });
  const keep = (code, text, params = null) => notMapped.push({ code, text, params });
  const used = new Set();
  const makeId = (onId) => (kind, etsId) => { let x, n = 0; do x = newId(kind, etsId, n++); while (used.has(x)); used.add(x); onId?.(x, n, etsId); return x; };
  const id = makeId();

  const info = model.project?.info ?? {};
  const inst = model.installations[0] ?? null;

  const topology = mapTopology(inst, { warn, keep });
  const buildings = mapBuildings(inst, topology, { id, warn });
  const ga = memoSection(memo, inst?.groupAddresses, { used, makeId, warn, keep }, (ids, w, k) => mapGroupAddresses(inst, { id: ids, warn: w, keep: k }));
  const devices = mapDevices(inst, topology, buildings.byEts, { id, now, warn, keep, note, deviceApp, deviceAppSig, gaIds: ga.ids, memo, makeId, used });
  const devIds = new Map(devices.map((x) => [x.ets.id, x.device.id]));
  const channelInstances = new Map();
  for (const D of inst?.devices ?? []) for (const c of D.channelInstances ?? []) if (c.id && c.refId && devIds.has(D.id)) channelInstances.set(c.id, { device: devIds.get(D.id), channel: c.refId });
  const fns = mapFunctions(inst, buildings.byEts, ga.ids, { id, keep, channelInstances });
  const trades = mapTrades(inst?.trades, new Map(devices.map((x) => [x.ets.id, x.device.id])), { id, warn });

  const cs = charsetOfCodePage(info.codePage);
  if (cs && !cs.exact) warn('codePage', N_('Zeichensatz „{codePage}“ des Projekts wird nicht unterstützt – als „{charset}“ übernommen, der Originalwert bleibt aufbewahrt.'), { codePage: info.codePage, charset: cs.charset });

  const todos = todosOf(model.project?.todos, id);
  const { tags, skipped } = tagsOfAttrs(model.project?.tags);
  for (const x of skipped) warn('tagInvalid', N_('Tag „{text}“ (Farbe „{color}“) ist ungültig – nicht übernommen, bleibt in den Rohdaten.'), { text: x.text, color: x.color });

  const deviceCertificates = certificatesOfAttrs(model.project?.deviceCertificates).map(({ serialNumber }) => ({ serialNumber }));

  return {
    todos, tags, deviceCertificates, ...(validNamespace(model.schema?.namespace) && { namespace: model.schema.namespace }),
    name: (info.name || '').trim().slice(0, NAME_MAX), description: storedComment(info.comment) ?? '', ...(cs && { charset: cs.charset }),
    ...(isoTime(info.projectStart) && { projectStart: isoTime(info.projectStart) }),
    ...(isoTime(info.projectEnd) && { projectEnd: isoTime(info.projectEnd) }),
    ...(isoTime(info.archivedVersion) && { archivedVersion: isoTime(info.archivedVersion) }),
    ...projectInfoOf(info),
    ...(isIPv4(inst?.attrs.IPRoutingMulticastAddress) && { ipMulticast: inst.attrs.IPRoutingMulticastAddress }),
    ...(backboneSecurityFromEts(inst?.attrs.IPRoutingBackboneSecurity) && { backboneSecurity: backboneSecurityFromEts(inst.attrs.IPRoutingBackboneSecurity) }),
    ...(latencyMsFromEts(inst?.attrs.IPRoutingLatencyTolerance) !== null && { routingLatency: latencyMsFromEts(inst.attrs.IPRoutingLatencyTolerance) }),
    ...(syncFractionFromEts(inst?.attrs.IPSyncLatencyFraction) !== null && { syncLatencyFraction: syncFractionFromEts(inst.attrs.IPSyncLatencyFraction) }),
    ...(backboneBusAccessOf(inst) && { backboneBusAccess: backboneBusAccessOf(inst) }),
    ...(/^\d{1,2}$/.test(inst?.attrs.InstallationId ?? '') && +inst.attrs.InstallationId <= 15 && { installationId: +inst.attrs.InstallationId }),
    topology, buildings: { spaces: buildings.spaces }, trades: { trades: trades.trades }, groupAddresses: { mains: ga.mains, ...(ga.style && { style: ga.style }), ...(ga.ranges && { ranges: ga.ranges }) }, devices, gaIds: ga.ids,
    report: { warnings, notMapped, infos },
    counts: {
      areas: topology.areas.filter((a) => a.ets).length,
      lines: topology.areas.reduce((n, a) => n + (a.ets?.line ? 1 : 0) + a.lines.length, 0),
      spaces: buildings.count, mainGroups: ga.ranges ? ga.ranges.length : ga.mains.length, middleGroups: ga.ranges ? countNested(ga.ranges) : ga.mains.reduce((n, m) => n + m.middles.length, 0),
      groupAddresses: ga.ids.size, devices: devices.length,
      parkedDevices: devices.filter((x) => x.device.parkedOn).length,
      comSettings: devices.reduce((n, x) => n + Object.keys(x.device.coms ?? {}).length, 0),
      functions: fns.count, functionGroupAddresses: fns.refs, functionChannels: fns.channels, trades: trades.count,
    },
  };
}

function memoSection(memo, src, { used, makeId, warn, keep }, run) {
  if (!memo || !src) return run(makeId(), warn, keep);
  const hit = memo.ga;
  if (hit && hit.src === src) {
    for (const x of hit.ids) used.add(x);
    for (const [fn, args] of hit.effects) (fn === 'w' ? warn : keep)(...args);
    return hit.value;
  }
  const effects = [];
  const ids = [];
  let stable = true;
  const id = makeId((x, n, etsId) => { ids.push(x); if (n > 1 || etsId === undefined || etsId === null) stable = false; });
  const value = run(id, (...a) => { effects.push(['w', a]); warn(...a); }, (...a) => { effects.push(['k', a]); keep(...a); });
  memo.ga = stable ? { src, value, ids, effects } : null;
  return value;
}

const countNested = (ranges) => ranges.reduce((n, r) => n + r.ranges.length + countNested(r.ranges), 0);

export function todosOf(items, id) {
  const seen = new Map();
  return (items ?? []).map((t) => {
    const description = String(t.Description ?? '');
    const objectPath = t.ObjectPath !== undefined && t.ObjectPath !== '' ? String(t.ObjectPath) : undefined;
    const base = `${description}\0${objectPath ?? ''}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return {
      id: id('todo', `${base}\0${n}`), description, status: t.Status === 'Accomplished' ? 'Accomplished' : 'Open',
      ...(objectPath !== undefined && { objectPath }),
    };
  });
}

export const todosBaseline = (todos) => (todos ?? []).map(({ description, status, objectPath }) => ({ description, status, ...(objectPath !== undefined && { objectPath }) }));

export function projectInfoOf(info) {
  const out = {};
  if (info?.projectNumber) out.projectNumber = String(info.projectNumber).slice(0, PROJECT_NUMBER_MAX);
  if (info?.contractNumber) out.contractNumber = String(info.contractNumber).slice(0, PROJECT_NUMBER_MAX);
  if (isProjectType(info?.projectType)) out.projectType = info.projectType;
  if (isCompletionStatus(info?.completionStatus)) out.status = info.completionStatus;
  return out;
}

function backboneBusAccessOf(inst) {
  const main = (inst?.topology.areas ?? []).find((a) => a.address === 0)?.lines.find((l) => l.address === 0);
  return main ? (mainSegmentOf(main.segments)?.busAccess ?? main.busAccess ?? null) : null;
}

function mapTopology(inst, { warn }) {
  const areas = [];
  const label = (b, l) => `${b}.${l}`;
  const rawOf = (L) => unsupportedMediumName(L && (mainSegmentOf(L.segments)?.mediumTypeRefId ?? L.attrs?.MediumTypeRefId));
  const rawField = (L) => { const r = rawOf(L); return r ? { mediumRaw: r } : {}; };
  const mediumOf = (L, fallback, line) => {
    if (!L) return fallback;
    if (!L.medium) return fallback;
    if (MEDIA.includes(L.medium)) return L.medium;
    warn('medium', N_('Linie {line}: Medium „{medium}“ wird noch nicht unterstützt – als {fallback} übernommen.'), { line, medium: L.medium, fallback });
    return fallback;
  };
  const mainNumberOf = (L) => { const m = L ? mainSegmentOf(L.segments) : null; return Number.isInteger(m?.number) && m.number !== 0 ? m.number : null; };
  const groupsOf = (list) => [...new Set(list ?? [])].sort((x, y) => x - y);
  const mainGroups = (L) => { const m = L ? mainSegmentOf(L.segments) : null; return groupsOf(m?.filterGroups?.length ? m.filterGroups : L?.filterGroups); };
  const extraSegments = (L, line) => {
    if (!L) return [];
    const main = mainSegmentOf(L.segments);
    const out = [];
    for (const S of L.segments) {
      if (S === main) continue;
      if (!Number.isInteger(S.number) || S.number < 1 || S.number > MAX_SEGMENT_NUMBER || out.some((x) => x.number === S.number)) {
        warn('segment', N_('Linie {line}: Segment „{name}“ (Nummer {number}) ist ungültig oder doppelt – nicht übernommen, unverändert aufbewahrt.'), { line, name: S.name, number: S.number ?? '' });
        continue;
      }
      let medium = S.medium;
      let mediumRaw;
      if (!MEDIA.includes(medium)) {
        warn('medium', N_('Linie {line}: Medium „{medium}“ wird noch nicht unterstützt – als {fallback} übernommen.'), { line: `${line} ${S.name || S.number}`, medium: medium ?? S.mediumTypeRefId, fallback: 'TP' });
        medium = 'TP';
        mediumRaw = unsupportedMediumName(S.mediumTypeRefId) ?? undefined;
      }
      const cm = storedComment(S.attrs?.Comment);
      out.push({ number: S.number, name: S.name, description: S.description, ...(cm !== undefined && { comment: cm }), medium, ...(mediumRaw && { mediumRaw }), ...(isCompletionStatus(S.completionStatus) && { status: S.completionStatus }), ...(S.attrs?.DomainAddress !== undefined && { domain: S.attrs.DomainAddress }), ...(S.domainAddress && { domainAddress: S.domainAddress }), ...(S.filterGroups?.length && { filterGroups: groupsOf(S.filterGroups) }), ets: { id: S.id, puid: S.puid } });
    }
    return out.sort((x, y) => x.number - y.number);
  };
  const statusOf = (L, fallbackAttrs) => {
    if (L && isCompletionStatus(L.completionStatus)) return L.completionStatus;
    if (isCompletionStatus(fallbackAttrs)) return fallbackAttrs;
    return undefined;
  };
  for (const A of inst?.topology.areas ?? []) {
    if (!Number.isInteger(A.address) || A.address < 0 || A.address > 15 || areas.some((x) => x.address === A.address)) {
      warn('area', N_('Bereich „{name}“ (Adresse {address}) ist ungültig oder doppelt – nicht übernommen, unverändert aufbewahrt.'), { name: A.name, address: A.address ?? '' });
      continue;
    }
    const main = A.lines.find((l) => l.address === 0) ?? null;
    const fallback = A.address === 0 ? 'IP' : 'TP';
    const areaStatus = statusOf(main, A.completionStatus);
    const areaSegments = extraSegments(main, label(A.address, 0));
    const area = {
      address: A.address, name: main?.name || '', description: main?.description || A.description || '',
      medium: mediumOf(main, fallback, label(A.address, 0)), ...rawField(main),
      ...(areaStatus !== undefined && { status: areaStatus }),
      ...(areaSegments.length && { segments: areaSegments }),
      ...(mainNumberOf(main) && { mainNumber: mainNumberOf(main) }),
      ...(main?.domainAddress && { domainAddress: main.domainAddress }),
      ...(mainGroups(main).length && { filterGroups: mainGroups(main) }),
      lines: [],
      ...(A.name && { areaName: A.name }),
      ...(storedComment(A.attrs?.Comment) !== undefined && { comment: storedComment(A.attrs.Comment) }),
      ets: { id: A.id, puid: A.puid, ...(main && { line: { id: main.id, puid: main.puid } }) },
    };
    for (const L of A.lines) {
      if (L === main) continue;
      if (!Number.isInteger(L.address) || L.address < 1 || L.address > 15 || area.lines.some((x) => x.address === L.address)) {
        warn('line', N_('Linie „{name}“ (Adresse {address}) in Bereich {area} ist ungültig oder doppelt – nicht übernommen, unverändert aufbewahrt.'), { name: L.name, address: L.address ?? '', area: A.address });
        continue;
      }
      const segs = extraSegments(L, label(A.address, L.address));
      area.lines.push({
        address: L.address, name: L.name, description: L.description, medium: mediumOf(L, 'TP', label(A.address, L.address)), ...rawField(L),
        ...(isCompletionStatus(L.completionStatus) && { status: L.completionStatus }),
        ...(storedComment(L.attrs?.Comment) !== undefined && { comment: storedComment(L.attrs.Comment) }),
        ...(segs.length && { segments: segs }),
        ...(mainNumberOf(L) && { mainNumber: mainNumberOf(L) }),
        ...(L.domainAddress && { domainAddress: L.domainAddress }),
        ...(mainGroups(L).length && { filterGroups: mainGroups(L) }),
        ets: { id: L.id, puid: L.puid },
      });
    }
    area.lines.sort((x, y) => x.address - y.address);
    areas.push(area);
  }
  if (!areas.some((a) => a.address === 0)) areas.push(newArea(0));
  areas.sort((x, y) => x.address - y.address);
  return { areas };
}

function mapBuildings(inst, topology, { id, warn }) {
  const byEts = new Map();
  let count = 0;
  const map = (S) => {
    let type = S.type;
    if (!type) {
      type = S.devices.length ? 'room' : 'buildingPart';
      warn('spaceType', type === 'room'
        ? N_('Ort „{name}“: unbekannter Typ „{type}“ – als Raum übernommen.')
        : N_('Ort „{name}“: unbekannter Typ „{type}“ – als Gebäudeteil übernommen.'), { name: S.name, type: S.etsType });
    }
    const sp = { id: id('space', S.id), type, name: S.name, number: S.number, description: S.description, usage: '', spaces: [], ets: { id: S.id, puid: S.puid } };
    if (S.usage && S.usageKey) {
      if (hasUsage(type)) sp.usage = S.usageKey;
      else warn('usageType', N_('Ort „{name}“: Nutzung gibt es nur bei Raum, Treppenhaus und Flur – nicht übernommen.'), { name: S.name });
    }
    const cm = storedComment(S.attrs?.Comment);
    if (cm !== undefined) sp.comment = cm;
    if (isCompletionStatus(S.status)) sp.status = S.status;
    if (S.line && findLine(topology, S.line)) sp.line = S.line;
    else if (S.defaultLine) warn('spaceLine', N_('Ort „{name}“: Aktuelle Linie fehlt in der Topologie – nicht übernommen.'), { name: S.name });
    byEts.set(S.id, sp);
    count++;
    sp.spaces = S.spaces.map(map);
    return sp;
  };
  const spaces = (inst?.buildings.spaces ?? []).map(map);
  return { spaces, byEts, count };
}

export function mapFunction(F, gaIds, id, channelInstances = null) {
  const func = { id: id('function', F.id), name: F.name, type: F.type, number: F.number, description: F.description, groupAddresses: [], ets: { id: F.id, puid: F.puid } };
  const c = storedComment(F.attrs?.Comment);
  if (c !== undefined) func.comment = c;
  if (isCompletionStatus(F.status)) func.status = F.status;
  let dropped = 0;
  for (const R of F.refs) {
    const ga = gaIds.get(R.refId);
    if (!ga) { dropped++; continue; }
    const r = { ga };
    if (R.role !== null && R.role !== undefined) r.role = R.role;
    if (R.name) r.name = R.name;
    r.ets = { id: R.id, puid: R.puid };
    func.groupAddresses.push(r);
  }
  const channels = [];
  for (const token of channelInstances ? F.implements ?? [] : []) {
    const c = channelInstances.get(token);
    if (c && !channels.some((x) => x.device === c.device && x.channel === c.channel)) channels.push({ device: c.device, channel: c.channel, ets: { id: token } });
  }
  if (channels.length) func.channels = channels;
  return { func, dropped };
}

function mapFunctions(inst, spaces, gaIds, { id, keep, channelInstances = null }) {
  let count = 0, refs = 0, dropped = 0, channels = 0;
  walkSpaces(inst?.buildings, (S) => {
    if (!S.functions?.length) return;
    const sp = spaces.get(S.id);
    if (!sp) return;
    sp.functions = S.functions.map((F) => {
      const m = mapFunction(F, gaIds, id, channelInstances);
      count++;
      refs += m.func.groupAddresses.length;
      channels += m.func.channels?.length ?? 0;
      dropped += m.dropped;
      return m.func;
    });
  });
  if (dropped) keep('functionRefs', dropped === 1 ? N_('1 Gruppenadresse in Funktionen verweist auf eine nicht übernommene Gruppenadresse – unverändert aufbewahrt.') : N_('{count} Gruppenadressen in Funktionen verweisen auf nicht übernommene Gruppenadressen – unverändert aufbewahrt.'), { count: dropped });
  return { count, refs, channels };
}

export function mapTrades(T, devIds, { id, warn = () => {} }) {
  let count = 0;
  const seen = new Set();
  const map = (x) => {
    count++;
    const t = { id: id('trade', x.id), name: x.name, number: x.number, description: x.description, trades: [], devices: [], ets: { id: x.id, puid: x.puid } };
    const c = storedComment(x.attrs?.Comment);
    if (c !== undefined) t.comment = c;
    if (isCompletionStatus(x.status)) t.status = x.status;
    for (const d of x.devices) {
      const dev = devIds.get(d);
      if (!dev) continue;
      if (seen.has(dev)) { warn('deviceTrades', N_('Ein Gerät liegt in mehreren Gewerken – übernommen wird das erste.')); continue; }
      seen.add(dev);
      t.devices.push(dev);
    }
    t.trades = x.trades.map(map);
    return t;
  };
  return { trades: (T?.trades ?? []).map(map), count };
}

const etsOf = (x) => ({ id: x.id, puid: x.puid });
const withDesc = (node, d) => { if (d) node.description = d; return node; };
const withExtra = (node, R) => {
  const c = storedComment(R?.attrs?.Comment);
  if (c !== undefined) node.comment = c;
  if (R?.unfiltered) node.unfiltered = true;
  return node;
};
function gaNode(G, id, warn, address) {
  const node = withExtra(withDesc({ id: id('ga', G.id), address, name: G.name }, G.description), G);
  if (G.dpt) {
    const first = G.dpt.trim().split(/\s+/)[0];
    if (DPT_RE.test(first)) {
      node.dpt = first;
      if (first !== G.dpt.trim()) warn('gaDpt', N_('Gruppenadresse {address}: mehrere Datentypen „{dpt}“ – nur der erste übernommen.'), { address: G.text, dpt: G.dpt });
    } else warn('gaDpt', N_('Gruppenadresse {address}: Datentyp „{dpt}“ nicht übernommen (unbekannte Form).'), { address: G.text, dpt: G.dpt });
  }
  if (G.central) node.central = true;
  if (G.security !== 'auto') node.security = G.security;
  if (G.attrs?.Key) node.keyed = true;
  node.ets = etsOf(G);
  return node;
}

function mapFreeRanges(gas, { id, warn, keep, ids }) {
  const seen = new Set();
  const range = (R) => {
    const node = withExtra(withDesc({ id: id('gaRange', R.id), name: R.name, start: R.start, end: R.end }, R.description), R);
    if (R.security && R.security !== 'auto') node.security = R.security;
    node.ets = etsOf(R);
    node.ranges = R.ranges.map(range);
    node.addresses = [];
    for (const G of R.addresses) {
      const a = G.address;
      if (!Number.isInteger(a) || a < 1 || a > 0xffff) {
        warn('gaAddress', N_('Gruppenadresse „{name}“ hat keine gültige Adresse – nicht übernommen, unverändert aufbewahrt.'), { name: G.name });
        continue;
      }
      if (seen.has(a)) {
        warn('gaDuplicate', N_('Gruppenadresse {address} („{name}“) ist doppelt – nur die erste übernommen.'), { address: G.text, name: G.name });
        continue;
      }
      seen.add(a);
      const ga = gaNode(G, id, warn, a);
      node.addresses.push(ga);
      ids.set(G.id, ga.id);
    }
    return node;
  };
  const ranges = gas.ranges.map(range);
  if (gas.addresses?.length) keep('gaFreeRoot', gas.addresses.length === 1 ? N_('1 Gruppenadresse liegt in keinem Gruppenbereich – nicht übernommen, unverändert aufbewahrt.') : N_('{count} Gruppenadressen liegen in keinem Gruppenbereich – nicht übernommen, unverändert aufbewahrt.'), { count: gas.addresses.length });
  return ranges;
}

function mapGroupAddresses(inst, { id, warn, keep }) {
  const ids = new Map();
  const mains = [];
  const gas = inst?.groupAddresses;
  if (!gas) return { mains, ids };
  let total = 0;
  walkGroupAddresses(gas, () => { total++; });
  const two = gas.style === 'TwoLevel';
  if (gas.style === 'Free') return { mains, ids, style: 'Free', ranges: mapFreeRanges(gas, { id, warn, keep, ids }) };
  if (gas.style && gas.style !== 'ThreeLevel' && !two) {
    if (total) keep('gaStyle', total === 1 ? N_('Gruppenadressen im Stil „{style}“ werden noch nicht unterstützt (dreistufig und zweistufig) – 1 Gruppenadresse nicht übernommen, unverändert aufbewahrt.') : N_('Gruppenadressen im Stil „{style}“ werden noch nicht unterstützt (dreistufig und zweistufig) – {count} Gruppenadressen nicht übernommen, unverändert aufbewahrt.'), { style: gas.style, count: total });
    return { mains, ids };
  }
  const ets = etsOf;
  const mainOf = (a, R = null) => {
    let m = mains.find((x) => x.address === a);
    if (!m) {
      m = withExtra(withDesc({ id: id('gaMain', R?.id ?? `a${a}`), address: a, name: R?.name ?? '', middles: [], ...(two && { addresses: [] }), ...(R && { ets: ets(R) }) }, R?.description), R);
      if (R && R.security && R.security !== 'auto') m.security = R.security;
      mains.push(m);
    }
    return m;
  };
  const middleOf = (main, a, R = null) => {
    let mi = main.middles.find((x) => x.address === a);
    if (!mi) {
      mi = withExtra(withDesc({ id: id('gaMiddle', R?.id ?? `a${main.address}/${a}`), address: a, name: R?.name ?? '', addresses: [], ...(R && { ets: ets(R) }) }, R?.description), R);
      if (R && R.security && R.security !== 'auto') mi.security = R.security;
      main.middles.push(mi);
    }
    return mi;
  };
  for (const R of gas.ranges) {
    const m = mainOf(R.start >> 11, R);
    for (const R2 of two ? [] : R.ranges) {
      if ((R2.start >> 11) !== m.address) continue;
      middleOf(m, (R2.start >> 8) & 7, R2);
    }
  }
  walkGroupAddresses(gas, (G) => {
    const a = G.address;
    if (!Number.isInteger(a) || a < 0 || a > 0xffff) {
      warn('gaAddress', N_('Gruppenadresse „{name}“ hat keine gültige Adresse – nicht übernommen, unverändert aufbewahrt.'), { name: G.name });
      return;
    }
    if (a === 0) {
      warn('gaZero', two ? N_('Gruppenadresse 0/0 („{name}“) ist nicht erlaubt – nicht übernommen, unverändert aufbewahrt.')
        : N_('Gruppenadresse 0/0/0 („{name}“) ist nicht erlaubt – nicht übernommen, unverändert aufbewahrt.'), { name: G.name });
      return;
    }
    const holder = two ? mainOf(a >> 11) : middleOf(mainOf(a >> 11), (a >> 8) & 7);
    const sub = two ? a & 0x7ff : a & 0xff;
    if (holder.addresses.some((x) => x.address === sub)) {
      warn('gaDuplicate', N_('Gruppenadresse {address} („{name}“) ist doppelt – nur die erste übernommen.'), { address: G.text, name: G.name });
      return;
    }
    const node = gaNode(G, id, warn, sub);
    holder.addresses.push(node);
    ids.set(G.id, node.id);
  });
  const byAddress = (list) => list.sort((x, y) => x.address - y.address);
  byAddress(mains);
  for (const m of mains) { byAddress(m.middles); for (const mi of m.middles) byAddress(mi.addresses); if (two) byAddress(m.addresses); }
  return { mains, ids, ...(two && { style: 'TwoLevel' }) };
}

export function isoTime(v) {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export const extraAddresses = (list) => (list ?? []).map((a) => String(a.Address ?? '')).filter((v) => /^\d{1,3}$/.test(v)).map(Number).filter((n) => n >= 1 && n <= 255);

export const etsDeviceLabel = (D, name = D.name) => deviceLabel({
  address: D.individualAddress, line: Number.isInteger(D.areaAddress) && Number.isInteger(D.lineAddress) ? `${D.areaAddress}.${D.lineAddress}` : null, name, description: D.description,
});

function devicePure(D, app, created, normalize) {
  const name = (D.name || '').slice(0, NAME_MAX);
  const shown = name || (app.productText || app.product?.text || app.appName || '').slice(0, NAME_MAX);
  const label = etsDeviceLabel(D, shown);
  const head = { name, created };
  if (app.pid && !app.appId) head.pid = app.pid;
  let appWarn = null;
  if (app.pid && app.appId) { head.pid = app.pid; head.appId = app.appId; }
  else if (app.reason !== 'noApplication') appWarn = ['appMissing', N_('Gerät „{device}“: Applikation fehlt in der Datei oder ist nicht lesbar – ohne Applikation übernommen, Werte unverändert aufbewahrt.'), { device: label }];
  const before = {};
  if (app.product && Object.keys(app.product).length) before.product = app.product;
  if (D.description) before.description = D.description;
  if (D.serialHex) before.serialNumber = D.serialHex;
  const extra = extraAddresses(D.additionalAddresses);
  if (extra.length) before.additionalAddresses = extra;
  const appIfs = app.busInterfaces?.length ? app.busInterfaces : app.reason === 'appMissing' ? busInterfacesOfRefs(D.busInterfaces) : [];
  const slotCount = Number.isInteger(app.tunnelSlots) ? app.tunnelSlots : 0;
  if (D.additionalAddresses.length || slotCount > 0 || appIfs.some((b) => b.addressIndex === 0)) {
    before.tunnels = fillTunnelSlots(tunnelsOfAttrs(D.additionalAddresses), slotCount);
    if (appIfs.length) linkBusInterfaces(before.tunnels, D.busInterfaces, appIfs);
    if (realSlotCount(before.tunnels)) before.additionalAddressCount = realSlotCount(before.tunnels);
  }
  const after = {};
  const ip = ipConfigOf(D.ipConfig);
  if (ip) after.ipConfig = ip;
  if (D.completionStatus) after.status = D.completionStatus;
  if (D.secureCommissioning) after.secureCommissioning = true;
  if (D.secureLoaded) after.secureLoaded = true;
  if (D.unicastBroadcastBlocking && D.unicastBroadcastBlocking !== 'auto') after.unicastBroadcastBlocking = D.unicastBroadcastBlocking;
  if (D.rfRetransmitter) after.rfRetransmitter = true;
  if (D.rfFastAckSlots?.length) after.rfFastAckSlots = D.rfFastAckSlots.map((s) => ({ ...s }));
  const flags = passwordFlags(D.ipSecurity);
  if (flags) after.ipSecurity = flags;
  Object.assign(after, deviceCommentsOf(D.attrs));
  after.loaded = loadedOf(D.attrs);
  const apdu = apduOfAttrs(D.attrs);
  if (apdu) after.apdu = apdu;
  const routerApdu = routerApduOfAttrs(D.attrs);
  if (routerApdu) after.routerApdu = routerApdu;
  const lastDownload = isoTime(D.lastDownload);
  if (lastDownload) after.lastDownload = lastDownload;
  if (Number.isInteger(D.downloadCounter)) after.downloadCounter = D.downloadCounter;
  if (head.appId) after.coms = comSettingsOf(D.comObjects);
  const comExtras = D.comObjects.some((c) => Object.keys(c.attrs).some((k) => !['Id', 'RefId', 'Links', 'ChannelId'].includes(k) && !COM_SETTING_ATTRS.has(k)));
  const last = {};
  const modified = isoTime(D.lastModified);
  if (modified) last.modified = modified;
  last.ets = { id: D.id, puid: D.puid };
  const norm = normalize ? (x) => JSON.parse(JSON.stringify(x)) : (x) => x;
  return { head: norm(head), before: norm(before), after: norm(after), last: norm(last), shown, label, appWarn, comExtras };
}

function mapDevices(inst, topology, spaces, { id, now, warn, keep, deviceApp, deviceAppSig = null, gaIds = new Map(), memo = null, makeId = null, used = null }) {
  const out = [];
  const taken = new Map();
  const segmentNumbers = new Map();
  for (const A of topology.areas) for (const L of [A, ...(A.lines ?? [])]) for (const S of L.segments ?? []) if (S.ets?.id) segmentNumbers.set(S.ets.id, S.number);
  const placed = new Map();
  const countRefs = (list) => { for (const s of list ?? []) { for (const d of s.devices) placed.set(d, (placed.get(d) ?? 0) + 1); countRefs(s.spaces); } };
  countRefs(inst?.buildings.spaces);
  let withoutAddress = 0, comExtras = 0;
  const created = now();
  const prevDevs = memo?.devs ?? new Map();
  const nextDevs = new Map();
  const sigOf = `${deviceAppSig}|${created}`;
  for (const D of inst?.devices ?? []) {
    const origin = memo && deviceAppSig !== null ? deviceOrigin(D) : null;
    let entry = origin && prevDevs.get(origin);
    if (entry && entry.sig !== sigOf) entry = undefined;
    let devId;
    if (entry?.id && !used.has(entry.id)) { devId = entry.id; used.add(devId); }
    else if (origin) {
      let stable = true;
      devId = makeId((x, n, etsId) => { if (n > 1 || etsId === undefined || etsId === null) stable = false; })('device', D.id);
      if (!entry) { entry = devicePure(D, deviceApp(D) ?? {}, created, true); entry.sig = sigOf; memo.mapped = (memo.mapped ?? 0) + 1; }
      entry.id = stable ? devId : null;
    } else {
      devId = id('device', D.id);
      entry ??= devicePure(D, deviceApp(D) ?? {}, created, !!memo);
    }
    if (origin) nextDevs.set(origin, entry);
    const { shown, label, appWarn } = entry;
    const dev = { id: devId, ...entry.head };
    if (appWarn) warn(...appWarn);
    const addr = D.individualAddress;
    if (addr) {
      const other = taken.get(addr);
      if (other) {
        warn('deviceAddress', N_('Gerät „{device}“: physikalische Adresse {address} hat schon „{other}“ – ohne Adresse übernommen.'), { device: shown, address: addr, other: other.name || other.product?.text || '' });
        const line = `${D.areaAddress}.${D.lineAddress}`;
        if (Number.isInteger(D.areaAddress) && Number.isInteger(D.lineAddress) && findLine(topology, line)) dev.parkedOn = line;
      }
      else if (!findLine(topology, `${D.areaAddress}.${D.lineAddress}`)) warn('deviceLine', N_('Gerät „{device}“: Linie {line} fehlt in der Topologie – ohne Adresse übernommen.'), { device: shown, line: `${D.areaAddress}.${D.lineAddress}` });
      else { dev.address = addr; taken.set(addr, dev); }
    } else {
      if (Number.isInteger(D.areaAddress) && Number.isInteger(D.lineAddress) && findLine(topology, `${D.areaAddress}.${D.lineAddress}`)) dev.parkedOn = `${D.areaAddress}.${D.lineAddress}`;
      else withoutAddress++;
    }
    if (D.segmentId && segmentNumbers.has(D.segmentId) && (dev.address || dev.parkedOn)) dev.segment = segmentNumbers.get(D.segmentId);
    Object.assign(dev, entry.before);
    if (dev.tunnels) {
      dev.tunnels = dev.tunnels.map((x) => {
        if (!x.gas) return x;
        const { gas, ...rest } = x;
        const groups = gas.map((g) => gaIds.get(g)).filter(Boolean);
        return groups.length ? { ...rest, groups } : rest;
      });
    }
    Object.assign(dev, entry.after);
    if (dev.rfFastAckSlots) dev.rfFastAckSlots = dev.rfFastAckSlots.map((x) => ({ ...x, ga: gaIds.get(x.ga) ?? x.ga }));
    if (entry.comExtras) comExtras++;
    if (D.space) {
      const sp = spaces.get(D.space);
      if (sp && canHoldDevices(sp.type)) dev.space = sp.id;
      else if (sp) warn('deviceSpace', N_('Gerät „{device}“ liegt in „{space}“ – dort können keine Geräte liegen, ohne Ort übernommen.'), { device: label, space: sp.name });
      if ((placed.get(D.id) ?? 0) > 1) warn('deviceSpaces', N_('Gerät „{device}“ liegt in mehreren Orten – übernommen wird der erste.'), { device: label });
    }
    Object.assign(dev, entry.last);
    out.push({ device: dev, ets: D });
  }
  if (memo && deviceAppSig !== null) memo.devs = nextDevs;
  if (withoutAddress) keep('withoutAddress', withoutAddress === 1 ? N_('1 Gerät ohne physikalische Adresse und ohne Linie – unter „Keiner Linie zugewiesen“ übernommen.') : N_('{count} Geräte ohne physikalische Adresse und ohne Linie – unter „Keiner Linie zugewiesen“ übernommen.'), { count: withoutAddress });
  if (comExtras) keep('comExtras', comExtras === 1 ? N_('Weitere Angaben an Kommunikationsobjekten (z. B. Bestätigungs-Adressen) an 1 Gerät – noch nicht abbildbar, unverändert aufbewahrt.') : N_('Weitere Angaben an Kommunikationsobjekten (z. B. Bestätigungs-Adressen) an {count} Geräten – noch nicht abbildbar, unverändert aufbewahrt.'), { count: comExtras });
  return out;
}
