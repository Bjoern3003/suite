import { addressChoice, conflictText } from './files/files-model.js';
import { isIp, fwOf } from './reachability.js';
import { t, pt, uiLang } from '../../shared/ui/i18n.js';
import { collatorFor } from '../../shared/ui/collator.js';
import { flashWays, flashHint } from './flash/flash-model.js';
import { chipOf, chipRows, chipMismatchText, chipReadChoice } from './chip-info-model.js';
import { MANUAL_ADD_ICON, MANUAL_REMOVE_ICON, updateFor, successorFor, successorRow, successorTitle, updateRow, updateTitle, UPDATE_ICON, mergeFound, enrichPorts, foundLabel, foundOwnName, firmwareOfProject, nodeTitle, noNameText, foundFields, sourcesText, driveRows, portRows, usbRows, USB_ICON, NET_ICON, PROJECT_ICON, serialErrorText, serialKey, deviceKey, deviceLabel, chipName, mergeAddress } from './devices-found.js';
import { normalizeKnxSerial, reportedName, displayName } from '../core/identity.mjs';
import { DEVICE_ICON } from '../../shared/ui/device-icon.js';
import { spaceType } from '../../shared/core/space-types.js';
import { deviceDescriptionText } from '../../shared/core/device-label.js';

export { deviceKey, deviceLabel };
export const GROUP_AUTO = 'group:auto';
export const GROUP_TAB = 'group:tab';
export const GROUP_MANUAL = 'group:manual';
export const projectActive = (state = {}) => Boolean(state.project?.selected) || (state.projectDevices?.length ?? 0) > 0;
const projectName = (state) => state.project?.selected?.name ?? state.projectDevices?.[0]?.projectName ?? '';
export const productNameOf = (project) => {
  const own = typeof project?.product === 'string' && project.product.trim() ? project.product.trim() : null;
  const tr = project?.productTr?.[uiLang()];
  return (typeof tr === 'string' && tr.trim() ? tr.trim() : null) ?? own;
};
export const managedKey = (id) => `man:${id}`;
export const SERIAL_PATTERN = /^00FA:[0-9A-F]{8}$/;

const paText = (a) => (a === '15.15.255' ? t('15.15.255 (nicht programmiert)') : a);
const NUMERIC = collatorFor(undefined, { numeric: true });
const byLabel = (label) => (a, b) => NUMERIC.compare(label(a), label(b)) || a.id.localeCompare(b.id);

export function statusText(status) {
  if (!status.running) return t('Die Suche nach Geräten läuft nicht');
  const n = status.interfaces.length;
  if (!n) return t('Die Suche läuft, aber keine Netzwerkschnittstelle ist dem mDNS-Netz beigetreten');
  return n === 1 ? t('Suche per mDNS auf {name}', { name: status.interfaces[0].name }) : t('Suche per mDNS auf {n} Netzwerkschnittstellen', { n });
}

export const statusErrors = (status) => (status?.errors ?? []).map((e) => `${e.interface || e.mount ? `${e.interface ?? e.mount}: ` : ''}${e.message}`);

const LOCAL_NET_DENIED = /EHOSTUNREACH|EPERM|EACCES|operation not permitted/i;

export function dedupeErrors(list, interfaces = []) {
  const known = new Set(interfaces.map((i) => i.name));
  const groups = new Map();
  for (const e of list) {
    const g = groups.get(e.message) ?? { message: e.message, names: [] };
    if (e.interface && !g.names.includes(e.interface)) g.names.push(e.interface);
    groups.set(e.message, g);
  }
  return [...groups.values()].map((g) => {
    const everywhere = g.names.length > 1 && known.size > 0 && [...known].every((n) => g.names.includes(n));
    return g.names.length && !everywhere ? `${g.names.join(', ')}: ${g.message}` : g.message;
  });
}

export function networkProblems(status, platform, { desktop = false } = {}) {
  const list = status?.errors ?? [];
  const denied = platform === 'darwin' ? list.filter((e) => LOCAL_NET_DENIED.test(e.message ?? '')) : [];
  if (!denied.length) return { localNetwork: null, errors: dedupeErrors(list, status?.interfaces) };
  return {
    localNetwork: {
      id: 'localNetwork',
      title: t('Kein Zugriff auf das lokale Netzwerk'),
      text: t('Ohne diese Freigabe findet der OpenKNX Gerätemanager keine Geräte im Netzwerk. USB funktioniert weiter.'),
      steps: [t('Systemeinstellungen'), t('Datenschutz & Sicherheit'), t('Lokales Netzwerk'), desktop ? t('OpenKNX Devices') : t('Terminal bzw. das Programm, das Devices gestartet hat')],
      detail: dedupeErrors(denied, status?.interfaces).join('\n'),
      canOpenSettings: Boolean(desktop),
    },
    errors: dedupeErrors(list.filter((e) => !denied.includes(e)), status?.interfaces),
  };
}

export function searchInfo(state, env = {}) {
  const lines = [];
  let search = '';
  let warn = false;
  if (state.status) {
    search = statusText(state.status);
    if (!(state.status.running && state.status.interfaces.length)) warn = true;
  }
  if (state.askLocked) lines.push(t('Ohne Passwort im Netzbetrieb lassen sich ESP32 nicht abfragen (OPENKNX_PASSWORD setzen); ein RP2040 schon.'));
  if (state.webSerial === true && state.usbAvailable === false) lines.push(t('Web Serial nicht verfügbar (Chrome/Edge, https) – lokale USB-Geräte lassen sich so nicht ansprechen'));
  const serialError = state.serialStatus?.error ? [t('USB-Schnittstellen: {reason}', { reason: serialErrorText(state.serialStatus.error, state.serialStatus.platform) })] : [];
  const net = networkProblems(state.status, state.serialStatus?.platform, { desktop: env.desktop === true });
  return { search, warn, lines, localNetwork: net.localNetwork, errors: [...net.errors, ...statusErrors(state.driveStatus), ...serialError] };
}

function iconsOf(found) {
  return { icon: found.mdns ? NET_ICON : (found.port || found.usb || found.drive) ? USB_ICON : PROJECT_ICON, badges: [] };
}

const placesOf = (project) => (Array.isArray(project?.locations) ? project.locations : [])
  .map((levels) => (Array.isArray(levels) ? levels : []).filter((l) => l?.name).map((l) => { const type = spaceType(l.type); return [type ? t(type.label) : null, l.name]; }))
  .filter((levels) => levels.length);
export const placePaths = (node) => placesOf((node?.found ?? node?.live ?? null)?.project).map((levels) => levels.map(([, name]) => name).join(' › '));
const locationLines = (project) => placesOf(project).flatMap((levels, i) => [...(i ? [''] : []), ...levels.map(([kind, name]) => (kind ? `${kind}: ${name}` : name))]);
const locationRows = (project) => placesOf(project).flatMap((levels, i) => [...(i ? [['', '']] : []), ...levels.map(([kind, name]) => [kind ?? t('Ort'), name])]);
const tipOf = (head, rows, project, notes = []) => ({
  title: head,
  rows: [...rows.filter(([, v]) => v), ...(project ? [[t('Projekt'), project.projectName ?? ''], [t('Name in der ETS'), project.name && project.name !== head ? project.name : '']].filter(([, v]) => v) : []), ...locationRows(project)],
  ...(notes.filter(Boolean).length ? { note: notes.filter(Boolean).join('\n') } : {}),
});

const titleOf = (found) => {
  const lines = [foundLabel(found) || noNameText(), t('Erkannt über: {sources}', { sources: sourcesText(found) })];
  if (found.mdns?.addresses?.length) lines.push(found.mdns.addresses.join(', '));
  if (found.port) lines.push(found.port.path);
  if (found.project) lines.push(found.project.name ? t('Projekt „{project}“: {name}', { project: found.project.projectName ?? '', name: found.project.name }) : t('Projekt „{project}“', { project: found.project.projectName ?? '' }));
  lines.push(...locationLines(found.project));
  return lines.join('\n');
};
const liveRows = (found) => [[t('IP-Adresse'), found.mdns?.addresses?.join(', ') ?? ''], [t('Anschluss'), found.port?.path ?? '']];
const foundTip = (found) => tipOf(foundLabel(found) || noNameText(), [[t('Erkannt über'), sourcesText(found)], ...liveRows(found)], found.project);

export function uniqueLabels(found) {
  const out = new Map(found.map((f) => [f, foundLabel(f)]));
  const groups = new Map();
  for (const f of found) groups.set(out.get(f), [...(groups.get(out.get(f)) ?? []), f]);
  for (const [label, list] of groups) {
    if (list.length < 2) continue;
    [...list].sort((a, b) => NUMERIC.compare(a.id, b.id)).forEach((f, i) => out.set(f, `${label} (${i + 1})`));
  }
  return out;
}

const isReal =(f) => Boolean(f) && f.sources.some((s) => s !== 'project');
const keySerialOf = (f) => normalizeKnxSerial(f?.serial) ?? normalizeKnxSerial(f?.project?.serial);
const firstIp = (list) => (list ?? []).find((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a)) ?? null;
const paOfFound = (f) => mergeAddress(f ? foundFields(f).address : null) ?? mergeAddress(f?.project?.address);
const ipOfFound = (f) => firstIp(f?.mdns?.addresses);

const reportedOf = (f) => reportedName(f?.port?.deviceName ?? f?.usb?.deviceName ?? f?.mdns?.instance ?? null);

function matchManaged(managedList, all) {
  const claimed = new Set();
  const out = new Map();
  const pick = (hits) => {
    if (hits.length === 1) return hits[0];
    const rest = hits.filter((f) => !f.webOwn);
    return rest.length === 1 ? rest[0] : null;
  };
  const pickSerial = (hits) => pick(hits) ?? pick(hits.filter(isReal));
  for (const m of managedList) {
    const sn = normalizeKnxSerial(m.serial);
    const hit = sn ? pickSerial(all.filter((f) => !claimed.has(f) && keySerialOf(f) === sn)) : null;
    if (hit) { claimed.add(hit); out.set(m.id, hit); }
  }
  const only = (value, of) => {
    if (!value) return null;
    return pick(all.filter((f) => !claimed.has(f) && of(f) === value));
  };
  for (const m of managedList) {
    if (out.has(m.id) || normalizeKnxSerial(m.serial)) continue;
    const hit = only(mergeAddress(m.pa), paOfFound) ?? only(m.ip, ipOfFound);
    if (hit) { claimed.add(hit); out.set(m.id, hit); }
  }
  for (const m of managedList) if (!out.has(m.id)) out.set(m.id, null);
  return out;
}

export function buildTree(state, tab = null, { descriptionInName = false } = {}) {
  const managedList = [...(state.managed ?? new Map()).values()];
  const inProject = projectActive(state);
  const all = mergeFound({ discovered: state.discovered, drives: state.drives, ports: enrichPorts(state.serialPorts, state.serialInfo), usb: state.usb ?? new Map(), project: state.projectDevices ?? [], sameHost: state.sameHost === true && state.localUsb !== false, driveSeen: state.driveSeen ?? null });
  const match = matchManaged(managedList, all);
  const claimed = new Set([...match.values()].filter(Boolean));
  const topFound = all.filter((f) => !claimed.has(f) && !f.project).sort(byLabel(foundLabel));
  const labels = uniqueLabels(topFound);
  const nameOf = (f, m) => {
    const live = tab && isReal(f) ? foundOwnName(f) || null : null;
    const reported = live ?? m?.reported ?? (f?.project ? (isReal(f) ? foundOwnName(f) || null : null) : reportedOf(f));
    const own = { manual: m?.name, project: f?.project?.name, reported };
    if (tab === 'project') {
      return reportedName(own.project) || productNameOf(f?.project) || displayName(own);
    }
    return displayName(own, tab === 'found' ? 'reported' : tab === 'manual' ? 'manual' : 'project');
  };
  const standardOf = (f, m) => {
    const product = productNameOf(f?.project);
    if (product) return product;
    const own = f?.port?.firmwareName ?? f?.usb?.firmwareName ?? null;
    if (own) return own;
    const fw = fwOf({ kind: 'device', found: f, managed: m }, state).firmware ?? firmwareOfProject(f?.project);
    return (fw && (({ app }) => app?.label ?? app?.key)(state.catalogModel?.appOf(fw) ?? {})) || null;
  };
  const originsOf = (f, m) => [...(m ? ['man'] : []), ...(f?.project ? ['prj'] : []), ...(isReal(f) ? ['auto'] : [])];
  const ents = [
    ...topFound.map((f) => ({ found: f, managed: null, label: labels.get(f), standard: null })),
    ...all.filter((f) => !claimed.has(f) && f.project).map((f) => ({ found: f, managed: null, label: nameOf(f, null), standard: standardOf(f, null) })),
    ...managedList.map((m) => ({ found: match.get(m.id), managed: m, label: nameOf(match.get(m.id), m), standard: standardOf(match.get(m.id), m) })),
  ].map((e) => {
    const desc = descriptionInName && tab === 'project' && e.found?.project ? deviceDescriptionText({ description: e.found.project.description }) : '';
    return desc ? { ...e, shownName: `${desc} ${nodeTitle({ label: e.label, standardName: e.standard })}` } : e;
  });
  const withUpdate = (node) => {
    const { firmware, version } = fwOf(node, state);
    const update = updateFor(state.catalogModel ?? null, firmware, version);
    const hint = update ? [updateTitle(update), successorTitle(successorFor(state.catalogModel ?? null, firmware))].filter(Boolean).join(String.fromCharCode(10)) : null;
    return update ? { ...node, update, badges: [...(node.badges ?? []), UPDATE_ICON], title: `${node.title}\n${hint}`, tip: { ...node.tip, note: [node.tip.note, hint].filter(Boolean).join('\n') } } : node;
  };
  const foundNode = (e) => {
    const f = e.found;
    return withUpdate({ key: f.key, kind: 'device', label: e.label, ...(e.shownName && { shownName: e.shownName }), standardName: e.standard, ...iconsOf(f), found: f, chip: chipOf(state, { serials: [f.serial], path: f.port?.path, usbId: f.usb?.id ?? null }), ...(f.mdns ? { device: f.mdns } : {}), title: titleOf(f), tip: foundTip(f), kids: [], origins: originsOf(f, null) });
  };
  const managedNode = (e) => {
    const m = e.managed;
    const live = e.found ?? null;
    const reachable = isReal(live) ? `\n${t('Gerade erreichbar über: {sources}', { sources: sourcesText({ ...live, sources: live.sources.filter((s) => s !== 'project') }) })}` : '';
    return withUpdate({
      key: managedKey(m.id), kind: 'device', label: e.label, ...(e.shownName && { shownName: e.shownName }), standardName: e.standard, icon: DEVICE_ICON, managed: m, live, chip: chipOf(state, { serials: [m.serial, live?.serial], path: live?.port?.path, usbId: live?.usb?.id ?? null, managedChip: m.chipInfo }), badges: [], kids: [], origins: originsOf(live, m),
      title: `${nodeTitle(e)}\n${originText(m.origin)}${reachable}${e.conflict ? `\n${e.conflict.text}` : ''}${locationLines(live?.project).map((l) => `\n${l}`).join('')}`,
      tip: tipOf(nodeTitle(e), [[t('Herkunft'), originText(m.origin)], ...(isReal(live) ? [[t('Gerade erreichbar über'), sourcesText({ ...live, sources: live.sources.filter((s) => s !== 'project') })]] : []), ...(live ? liveRows(live) : [])], live?.project, [e.conflict?.text]),
    });
  };
  const status = state.status;
  const hint = searchInfo(state);
  const hintText = [hint.search, ...hint.lines, hint.localNetwork?.title, ...hint.errors].filter(Boolean).join('\n');
  const hasErrors = hint.errors.length > 0;
  const topEnts = ents.filter((e) => !e.managed && !e.found.project);
  const lowEnts = ents.filter((e) => e.managed || e.found.project);
  const lowPairs = lowEnts.map((e) => ({ e, node: e.managed ? managedNode(e) : foundNode(e) }));
  const lowNodes = lowPairs.map((p) => p.node).sort((a, b) => NUMERIC.compare(a.shownName ?? a.label, b.shownName ?? b.label) || String(a.managed?.id ?? a.found.id).localeCompare(String(b.managed?.id ?? b.found.id)));
  const topNodeOf = new Map(topEnts.map((e) => [e.found, foundNode(e)]));
  const lowNodeOf = new Map(lowPairs.filter((p) => p.e.found).map((p) => [p.e.found, p.node]));
  const topKids = all.filter(isReal).sort(byLabel(foundLabel)).map((f) => topNodeOf.get(f) ?? lowNodeOf.get(f)).filter(Boolean);
  const auto = {
    key: GROUP_AUTO, kind: 'group', label: t('Gefundene Geräte'), icon: 'radar', iconCls: hasErrors ? 'devices-warn' : '', count: topKids.length,
    title: `${t('Per Netzwerk (mDNS) und USB gefundene Geräte')}${status && hintText ? `
${hintText}` : ''}`,
    kids: topKids,
  };
  const manual = inProject ? {
    key: GROUP_MANUAL, kind: 'group', mode: 'project', label: projectName(state), icon: state.project?.selected?.encrypted ? 'lock-open-outline' : PROJECT_ICON, count: lowNodes.length,
    title: t('Die OpenKNX-Geräte des Projekts „{project}“ aus dem Editor (nur gelesen) und die gemerkten Geräte; gefundene Geräte mit gleicher OpenKNX-SN bzw. Physikalischer Adresse sind hier zusammengefasst', { project: projectName(state) }),
    kids: lowNodes,
  } : {
    key: GROUP_MANUAL, kind: 'group', mode: 'manual', label: t('Kein Projekt'), icon: 'folder-outline', count: lowNodes.length,
    title: t('Ohne Projekt: die von Hand angelegten und übernommenen Geräte'),
    kids: lowNodes,
  };
  if (tab) {
    const members = {
      found: topKids,
      manual: lowNodes.filter((n) => n.managed),
      project: lowNodes.filter((n) => (n.managed ? n.live?.project : n.found.project)),
    };
    const group = { key: GROUP_TAB, kind: 'group', mode: tab, label: tab === 'project' ? projectName(state) : tab === 'found' ? auto.label : t('Manuell'), kids: members[tab] ?? [], title: tab === 'found' ? auto.title : '' };
    const byKey = new Map();
    for (const n of [...lowNodes, ...topKids]) if (!byKey.has(n.key)) byKey.set(n.key, n);
    return { nodes: [group], byKey, counts: { found: members.found.length, manual: members.manual.length, project: members.project.length } };
  }
  const nodes = [auto, manual];
  const byKey = new Map();
  const walk = (n) => { if (!byKey.has(n.key)) byKey.set(n.key, n); n.kids.forEach(walk); };
  [manual, auto].forEach(walk);
  return { nodes, byKey };
}

export function originText(origin) {
  if (origin === 'mdns') return t('Übernommen (Netzwerk, mDNS)');
  if (origin === 'usb') return t('Übernommen (USB)');
  if (origin === 'webserial') return t('Übernommen (Web Serial)');
  if (origin === 'manual') return t('Von Hand angelegt');
  return t('Unbekannt');
}

export const portOf = (node) => node?.found?.port ?? node?.live?.port ?? null;
export const usbOf = (node) => node?.found?.usb ?? node?.live?.usb ?? null;
export const canAsk = (node, state = {}) => {
  const p = portOf(node);
  if (p?.path) {
    if (state.askLocked && p.chip !== 'rp2040') return false;
    return p.kind !== 'bootloader' && p.state !== 'asking';
  }
  const u = usbOf(node);
  return Boolean(u) && u.state !== 'asking';
};

export function menuFor(node, state = {}, env = {}) {
  if (!node) return [];
  const ask = portOf(node) || usbOf(node) ? [{ action: 'ask', icon: 'comment-question-outline', label: t('Firmware abfragen'), disabled: !canAsk(node, state) }] : [];
  const hint = flashHint(node, state);
  const flash = hint ? [{ action: 'flash', icon: 'flash-outline', label: t('Firmware aufspielen …'), disabled: true, title: hint }] : flashWays(node, { ...state, askLocked: false }, env).length ? [{ action: 'flash', icon: 'flash-outline', label: t('Firmware aufspielen …'), disabled: !flashWays(node, state, env).length, title: state.askLocked ? t('Ohne Passwort im Netzbetrieb nicht erlaubt (OPENKNX_PASSWORD setzen)') : undefined }] : [];
  const cc = chipReadChoice(node, state, env);
  const chip = node.managed || (node.kind === 'device' && node.found) ? [{ action: 'chipinfo', icon: 'chip', label: t('Gerätedaten lesen …'), disabled: !cc.enabled, ...(cc.hint ? { title: cc.hint } : {}) }] : [];
  const create = { action: 'create', icon: 'plus', label: t('Gerät anlegen …') };
  if (node.managed) return [create, { action: 'edit', icon: 'pencil-outline', label: t('Bearbeiten …') }, ...ask, ...chip, ...flash, { separator: true }, { action: 'remove', icon: MANUAL_REMOVE_ICON, label: t('Entfernen'), shortcut: 'delete' }];
  if (node.kind === 'device' && node.found) {
    const ok = Boolean(node.found.serial);
    return [{ action: 'adopt', icon: MANUAL_ADD_ICON, label: pt('Gerät', 'Übernehmen'), disabled: !ok, title: ok ? t('Das Gerät merken (übernehmen)') : t('Ohne OpenKNX-SN lässt sich das Gerät nicht übernehmen') }, ...ask, ...chip, ...flash];
  }
  if (node.key === GROUP_MANUAL) return [create];
  return [];
}

const yesNo = (v) => (v === true ? t('Ja') : v === false ? t('Nein') : null);

export function deviceRows(d, formatTime = (ms) => new Date(ms).toISOString()) {
  return [
    [t('Name'), d.instance],
    [t('Rechnername'), d.hostname],
    [t('IPv4-Adresse'), d.addresses.length ? d.addresses.join(', ') : null],
    [t('Netzwerkschnittstelle'), d.interface],
    [t('OpenKNX-SN'), d.serial],
    [t('Firmware-Nummer'), d.firmware],
    [t('Firmware-Version'), d.version],
    [t('Physikalische Adresse'), paText(d.address)],
    [t('OTA-Port'), d.otaPort === null || d.otaPort === undefined ? null : String(d.otaPort)],
    [t('Von der ETS programmiert'), yesNo(d.configured)],
    [t('Zuletzt gesehen'), d.lastSeen ? formatTime(d.lastSeen) : null],
  ];
}

export function foundRows(found, formatTime, catalog = null) {
  const f = foundFields(found);
  const rows = found.mdns ? deviceRows(found.mdns, formatTime) : [
    [t('Name'), foundLabel(found)], [t('OpenKNX-SN'), f.serial], [t('Firmware-Nummer'), f.firmware], [t('Firmware-Version'), f.version],
    [t('Physikalische Adresse'), paText(f.address ?? f.projectAddress)], [t('Von der ETS programmiert'), yesNo(f.configured)],
  ];
  rows.splice(1, 0, [t('Herkunft'), found.project ? (found.sources.length > 1 ? t('Projekt „{project}“, zusätzlich gefunden', { project: found.project.projectName ?? '' }) : t('Projekt „{project}“', { project: found.project.projectName ?? '' })) : t('Gefunden (nicht im Projekt)')]);
  rows.push([t('Erkannt über'), sourcesText(found)]);
  if (found.project) rows.push(...projectRows(found.project, f.address));
  if (found.port) rows.push(...portRows(found.port));
  if (found.usb) rows.push(...usbRows(found.usb, { identity: !found.port }));
  if (found.drive) rows.push(...driveRows(found.drive));
  const up = updateRow(updateFor(catalog, f.firmware, f.version));
  if (up) rows.splice(rows.findIndex((r) => r[0] === t('Erkannt über')), 0, up);
  return rows;
}

export function projectRows(p, reported = null) {
  const diff = reported && p.address && reported !== p.address ? t('Das Gerät meldet {reported}', { reported }) : null;
  return [[t('Projekt'), p.projectName], [t('Name im Projekt'), p.name], [t('Physikalische Adresse im Projekt'), p.address ? (diff ? `${p.address} (${diff})` : p.address) : null], [t('Applikation im Projekt'), p.app], [t('Produkt im Projekt'), p.product]];
}

export function managedRows(m, live = null, formatTime = (v) => new Date(v).toISOString(), catalog = null) {
  const found = live && !live.sources ? { mdns: live, port: null, usb: null, drive: null, sources: ['mdns'] } : live;
  const now = found ? foundFields(found) : null;
  const choice = addressChoice({ kind: 'device', managed: m, live: found });
  const rows = [
    [t('Name'), m.name],
    [t('Herkunft'), originText(m.origin)],
    [t('OpenKNX-SN'), m.serial],
    [t('Hersteller-Seriennummer'), m.vendorSerial],
    [t('Notiz'), m.note],
    [t('Gerade erreichbar über'), found?.sources?.some((s) => s !== 'project') ? sourcesText({ ...found, sources: found.sources.filter((s) => s !== 'project') }) : t('Nicht erreichbar')],
    [t('Rechnername'), now?.hostname ?? m.hostname],
    [t('IPv4-Adresse'), (now?.addresses?.length ? now.addresses : m.addresses)?.length ? (now?.addresses?.length ? now.addresses : m.addresses).join(', ') : null],
    [t('Firmware-Nummer'), now?.firmware ?? m.firmware],
    [t('Firmware-Version'), now?.version ?? m.version],
    [t('Physikalische Adresse'), paText(choice.address)],
  ];
  if (m.pa) rows.push([t('Gesetzte Physikalische Adresse'), m.pa]);
  if (choice.conflict) rows.push([t('Hinweis'), conflictText(choice)]);
  const up = updateRow(updateFor(catalog, now?.firmware ?? m.firmware, now?.version ?? m.version));
  if (up) rows.splice(rows.findIndex((r) => r[0] === t('Physikalische Adresse')) + 1, 0, up);
  if (found?.mdns) {
    const d = found.mdns;
    rows.push([t('Netzwerkschnittstelle'), d.interface], [t('OTA-Port'), d.otaPort === null || d.otaPort === undefined ? null : String(d.otaPort)],
      [t('Von der ETS programmiert'), yesNo(d.configured)], [t('Zuletzt gesehen'), d.lastSeen ? formatTime(d.lastSeen) : null]);
  }
  if (found?.port) rows.push(...portRows(found.port));
  if (found?.usb) rows.push(...usbRows(found.usb, { identity: !found.port }));
  if (found?.drive) rows.push(...driveRows(found.drive));
  if (found?.project) rows.push(...projectRows(found.project, now?.address));
  rows.push([t('Angelegt'), m.created ? formatTime(m.created) : null], [t('Geändert'), m.modified ? formatTime(m.modified) : null]);
  return rows;
}

export function tabKeyOf(node) {
  if (!node?.managed && node?.found?.webOwn) return `device:${node.key}`;
  const sn = serialKey(node?.managed?.serial ?? node?.found?.serial ?? node?.live?.serial);
  return `device:${sn ?? node?.key}`;
}

export const nodeForTab = (tree, tabKey) => [...tree.byKey.values()].find((n) => n.kind === 'device' && tabKeyOf(n) === tabKey) ?? null;

export const TILE_ICON = DEVICE_ICON;

export function tileInfo(node, state = {}) {
  const live = node.found ?? node.live ?? null;
  const now = live ? foundFields(live) : null;
  const m = node.managed ?? null;
  const { firmware, version: fwVersion } = fwOf(node, state);
  const projectOnly = Boolean(live?.project) && live.sources.length === 1;
  const boot = live?.port?.kind === 'bootloader' || live?.drive?.kind === 'bootloader';
  const fwNumber = firmware ?? (projectOnly ? firmwareOfProject(live.project) : null);
  const fwHit = fwNumber && state.catalogModel ? state.catalogModel.appOf(fwNumber) : null;
  const art = boot ? t('Bootloader') : live?.port?.firmwareName ?? live?.usb?.firmwareName ?? live?.drive?.firmwareName ?? fwHit?.app?.label ?? fwHit?.app?.key ?? null;
  const ip = (now?.addresses?.length ? now.addresses : m?.addresses)?.[0] ?? m?.ip ?? null;
  return {
    name: node.shownName ?? nodeTitle(node), ownName: nodeTitle(node), icon: TILE_ICON,
    ways: ways(node, live), art, version: fwVersion, update: node.update ?? null,
    address: addressChoice(node).address, where: ip ?? live?.port?.path ?? (live?.usb ? t('Web Serial') : null), origins: node.origins ?? [], reachable: m ? Boolean(node.live?.sources?.some((s) => s !== 'project')) : !(live?.sources?.length === 1 && live.sources[0] === 'project'),
  };
}

export const DEVICE_SEARCH_FIELDS = [
  { key: 'name', kind: 'text' },
  { key: 'firmware', kind: 'text' },
  { key: 'pa', kind: 'pa', levels: 4 },
  { key: 'ip', kind: 'text' },
  { key: 'serial', kind: 'text' },
  { key: 'port', kind: 'text' },
  { key: 'place', kind: 'text' },
];
export const DEVICE_SEARCH_OPTIONS = { named: false };

export function searchValues(node, state = {}) {
  const info = tileInfo(node, state);
  const live = node.found ?? node.live ?? null;
  const now = live ? foundFields(live) : null;
  const m = node.managed ?? null;
  const path = live?.port?.path ?? null;
  const ips = [...new Set([...(now?.addresses ?? []), ...(m?.addresses ?? []), m?.ip, info.where && info.where !== path && isIp(info.where) ? info.where : null].filter(Boolean))];
  return {
    name: info.ownName ?? '',
    firmware: [info.art, info.version].filter(Boolean).join(' '),
    pa: info.address ?? '',
    ip: ips,
    serial: [m?.serial, now?.serial, live?.project?.serial].filter(Boolean),
    port: path ?? '',
    place: placesOf(live?.project).flatMap((levels) => levels.map(([, name]) => name)),
  };
}

export function ways(node, live = node.found ?? node.live ?? null) {
  const out = [];
  if (live?.mdns) {
    const ips = live.mdns.addresses?.length ? live.mdns.addresses.join(', ') : null;
    out.push({ id: 'net', label: 'NET', title: ips ? t('NET: im Netzwerk gefunden (mDNS), IP {ip}', { ip: ips }) : t('NET: im Netzwerk gefunden (mDNS)') });
  }
  const usbLines = [];
  if (live?.port) usbLines.push(live.port.kind === 'bootloader' ? t('Bootloader (BOOTSEL)') : t('Schnittstelle {path}', { path: live.port.path }));
  if (live?.drive?.kind === 'bootloader' && live.port?.kind !== 'bootloader') usbLines.push(t('Bootloader (BOOTSEL)'));
  if (live?.usb) usbLines.push(t('Web Serial'));
  if (usbLines.length || live?.drive) out.push({ id: 'usb', label: 'USB', title: usbLines.length ? `${t('USB: angeschlossen')} – ${usbLines.join(', ')}` : t('USB: angeschlossen') });
  return out;
}

const PROPS_USED = () => new Set([t('Name'), t('OpenKNX-SN'), t('Hersteller-Seriennummer'), t('Hersteller-Seriennummer (vom USB)'), t('Chip'), t('Firmware-Nummer'), t('Firmware-Version'),
  t('Physikalische Adresse'), t('Rechnername'), t('IPv4-Adresse'), t('Erkannt über'), t('Gerade erreichbar über'), t('Zuletzt gesehen'), t('Projekt'), t('Name im Projekt')]);

export function propsSections(node, formatTime = (v) => new Date(v).toISOString(), catalog = null, reach = null, state = null) {
  const m = node.managed ?? null;
  const raw = node.managed ? node.live ?? null : node.found ?? null;
  const live = raw && !raw.sources ? { mdns: raw, port: null, usb: null, drive: null, sources: ['mdns'] } : raw;
  const now = live ? foundFields(live) : null;
  const choice = addressChoice(node);
  const ips = now?.addresses?.length ? now.addresses : m?.addresses?.length ? m.addresses : m?.ip ? [m.ip] : [];
  const serial = m?.serial ?? now?.serial ?? null;
  const { firmware, version } = fwOf(node, state);
  const hit = firmware && catalog ? catalog.appOf(firmware) : null;
  const chipSrc = live?.port ?? live?.usb ?? null;
  const chipText = chipSrc ? chipName(chipSrc) : m?.chip ? (m.chip === 'esp32' ? 'ESP32' : m.chip === 'rp2040' ? 'RP2040' : String(m.chip).toUpperCase()) : null;
  const app = live?.port?.firmwareName ?? live?.usb?.firmwareName ?? hit?.app?.label ?? hit?.app?.key ?? live?.project?.app ?? null;
  const vendor = node.chip?.info?.mac ?? m?.vendorSerial ?? (live?.port?.usbSerialOf === 'chip' ? live.port.manufacturerSerialCandidate : null) ?? null;
  const reachable = live?.sources?.some((s) => s !== 'project');
  const up = updateRow(updateFor(catalog, firmware, version));
  const succ = successorRow(successorFor(catalog, firmware));
  const lastSeen = live?.mdns?.lastSeen ?? null;
  const old = m ? managedRows(m, node.live ?? null, formatTime, catalog) : foundRows(node.found, formatTime, catalog);
  const take = (labels) => { const set = new Set(labels.map((k) => t(k))); return old.filter(([k]) => set.has(k)); };
  const device = [[t('OpenKNX-SN'), serial], ...take(['Herkunft'])];
  const ways = [
    [m ? t('Gerade erreichbar über') : t('Erkannt über'), reachable ? sourcesText({ ...live, sources: live.sources.filter((s) => s !== 'project') }) : reach?.text ?? t('Nicht erreichbar')],
    [t('Zuletzt gesehen'), lastSeen ? formatTime(lastSeen) : null],
    ...take(['Netzwerkschnittstelle', 'Anschluss', 'USB-Kennung', 'Anbindung', 'Produkt', 'USB-Hersteller']),
  ];
  const fwRows = [[t('Applikation'), app], ...take(['Firmware-Name']), [t('Firmware-Nummer'), firmware], [t('Firmware-Version'), version], ...take(['Gerätename']), ...(up ? [up] : []), ...(succ ? [succ] : [])];
  const progRows = take(['Maske', 'KNX-Typ', 'Applikationsnummer', 'Applikationsversion', 'Von der ETS programmiert', 'OTA-Port', 'Zustand der USB-Abfrage', 'Zustand', 'Bootloader-Version', 'Modell', 'Board-ID', 'Board', 'Prozessormodus']);
  const sections = [
    { id: 'device', tab: 'general', title: t('Gerät'), rows: device },
    { id: 'addresses', tab: 'general', title: t('Adressen'), rows: [[t('Physikalische Adresse'), choice.address ? paText(choice.address) : null], [t('IP-Adresse'), ips.length ? ips.join(', ') : null], [t('Rechnername'), now?.hostname ?? m?.hostname ?? null]] },
    { id: 'ways', tab: 'general', title: t('Erreichbar über'), rows: ways },
  ];
  const read = node.chip ? chipRows(node.chip, formatTime) : [];
  const chipSection = {
    id: 'chip', tab: 'hardware', title: t('Chip'),
    rows: [[t('Chip-Typ'), read[0]?.[1] ?? chipText], [t('Hersteller-Seriennummer'), vendor], ...read.slice(1)],
    ...(node.chip ? {} : { empty: t('Noch nicht gelesen – „Gerätedaten lesen …“') }),
  };
  if (live?.project) sections.push({ id: 'project', tab: 'general', title: t('Projekt'), rows: [[t('Projekt'), live.project.projectName ?? null], [t('Name in der ETS'), live.project.name ?? null], [t('Beschreibung in der ETS'), live.project.description ?? null],
    ...(locationLines(live.project).length ? [[t('Ort im Gebäude'), locationLines(live.project).join('\n')]] : [])] });
  const used = PROPS_USED();
  if (!m) used.delete(t('Name'));
  const rest = old.filter(([k]) => !used.has(k) && k !== up?.[0]);
  const moved = new Set([...device, ...ways, ...fwRows, ...progRows].map((r) => r[0]));
  const left = rest.filter(([k]) => !moved.has(k));
  if (left.length) sections.push({ id: 'details', tab: 'general', title: t('Einzelheiten'), rows: left });
  sections.push(chipSection, { id: 'firmware', tab: 'firmware', title: t('Firmware'), rows: fwRows }, { id: 'programming', tab: 'firmware', title: t('Programmierung'), rows: progRows });
  const title = nodeTitle(node);
  const sub = [app === title ? null : app, version].filter(Boolean).join(' · ');
  return { title, sub, chipWarning: chipMismatchText(node.chip, serial), sections };
}
