import { etsVersion } from '../core/format.js';
import { couplerOf, filterTable } from '../core/filter-table.js';
import { createFilterTableView } from './filter-table-view.js';
import { el } from './dom.js';
import { deviceSearchText } from './device-search-state.js';
import { createCertificateDialog } from './certificate-dialog.js';
import { askSecurityNotice } from './security-notice-dialog.js';
import { secureCommissioningLocked, certificateOf, needsCertificateOnAdd, devicePasswordMask, IP_SECURITY_KEYS } from '../core/device-security.js';
import { deviceLabel } from '../core/device-label.js';
import { gaStyleOf } from '../core/group-addresses.js';
import { slotName, slotDefaultName, slotHasBus } from './tunnel-slot.js';
import { tunnelsOf, tunnelIsHost, tunnelAddressText, syncTunnelFields, tunnelConflict, TUNNEL_ADDRESS_MIN, TUNNEL_ADDRESS_MAX } from '../core/tunnels.js';
import { tunnelPasswordShown, checkTunnelPassword, TUNNEL_PASSWORD_MAX, secureTunnelingActive, secureTunnelingAvailable } from '../core/tunnel-security.js';
import { createKeyringDialog } from './keyring-dialog.js';
import { connectorSecure } from '../core/group-security.js';
import { createTunnelAssocs } from './tunnel-assocs.js';
import { saveBlob } from './catalog-view.js';
import { lineOf, addressOwner, isReservedAddress } from '../core/topology.js';
import { renderInfo } from './project-props.js';
import { COMPLETION_STATUS, COMPLETION_DEFAULT, LOADED_FLAGS, serialText, serialFromInput } from '../core/project-info.js';
import { dlist, dsec, emptyNote } from './props-panel.js';
import { apduRows } from './apdu-view.js';
import { isIPv4, isNetmask, ipToolManaged, IP_MULTICAST_DEFAULT } from '../core/ip-config.js';
import { t, locale } from './i18n.js';
import { busCurrentOf, busCurrentText } from '../core/bus-current.js';
import { displayManufacturerOf } from '../core/meta.js';
import { N_ } from '../core/i18n.js';
import { secureLock } from './schema-lock.js';
import { deviceBusyText } from './device-busy-note.js';
import { fmtDate, topoLabel } from './project-kit.js';
import { projectOp, stepLabel as L } from './project-step.js';

const UNDO_TUNNEL = N_('Tunnel {n} geändert');
const UNDO_SLOT = N_('Zusätzliche physikalische Adresse {address} geändert');
const UNDO_CERT = N_('Gerätezertifikat für „{name}“ hinzugefügt');
const UNDO_TUNNEL_PASSWORD = N_('Tunnel-Passwort geändert');
const UNDO_TUNNEL_LINK = N_('Tunnel {n} mit {ga} verknüpft');
const UNDO_TUNNEL_LINK_MANY = N_('Tunnel {n} mit {count} Gruppenadressen verknüpft');
const UNDO_TUNNEL_UNLINK = N_('Tunnel {n} von {ga} getrennt');
const UNDO_TUNNEL_UNLINK_MANY = N_('Tunnel {n} von {count} Gruppenadressen getrennt');
const UNDO_TUNNEL_COPY = N_('Assoziationen von Tunnel {n} auf Tunnel {target} kopiert');
const UNDO_TUNNEL_COPY_MANY = N_('Assoziationen von Tunnel {n} auf {count} Tunnel kopiert');
const UNDO_GA_TUNNEL_LINK = N_('{ga} mit Tunnel {tunnel} verknüpft');
const UNDO_GA_TUNNEL_LINK_MANY = N_('{ga} mit {count} Tunneln verknüpft');
const UNDO_GA_TUNNEL_UNLINK = N_('{ga} von Tunnel {tunnel} getrennt');
const UNDO_GA_TUNNEL_UNLINK_MANY = N_('{ga} von {count} Tunneln getrennt');

export function createProjectDeviceProps(sh) {
  const { ctx, api, fieldRefusal, P, RO, routeHint, setStatus, tabKey } = sh;
  const { entryOf, G, itemOf, makerOfDevice } = sh;
  const { act } = sh;
  const { renderWindow } = sh;
  const { editingProps } = sh;
  const { undoLabel, undoWrap } = sh;
  const redrawDevice = (...a) => sh.redrawDevice?.(...a);
  const { patchDevice, pwCache, pwKey } = sh;
  const { head, optionLabel, options } = sh;
  const appChange = (...a) => sh.appChange(...a);
  const appLabel = (...a) => sh.appLabel(...a);

  async function autoDeviceAddress(d, dv) {
    const line = dv.address ? lineOf(dv.address) : dv.parkedOn;
    if (RO || !line) return;
    await patchDevice(d, dv.id, 'line', line);
  }
  const PROGRAM_KEYS = new Set(['address', 'serialNumber', 'secureCommissioning', 'secureTunneling', 'deviceCertificate', 'unicastBroadcastBlocking', 'rfRetransmitter']);
  function lockForProgram(d, dv, fields, keys = PROGRAM_KEYS) {
    const kind = sh.deviceBusy(d, dv.id);
    if (!kind) return fields;
    const why = deviceBusyText(kind);
    return fields.map((f) => (!keys || keys.has(f.key) ? { ...f, readonly: true, disabled: true, title: why, onClear: undefined, onAuto: undefined } : f));
  }

  function addressField(d, dv) {
    const topo = d.project.topology ?? { areas: [] };
    const lines = [];
    for (const a of topo.areas ?? []) {
      lines.push(`${a.address}.0`);
      for (const l of a.lines ?? []) lines.push(`${a.address}.${l.address}`);
    }
    const own = dv.address ? lineOf(dv.address) : dv.parkedOn;
    if (own && !lines.includes(own)) lines.push(own);
    return {
      key: 'address', label: t('Physikalische Adresse'), kind: 'address', readonly: RO,
      fill: true, park: true, autoNeedsLine: true, onAuto: () => autoDeviceAddress(d, dv),
      value: dv.address ?? (dv.parkedOn ? `${dv.parkedOn}.` : ''),
      lines: lines.map((ln) => ({ value: ln, label: topoLabel(topo, ln) })),
      validate: (v) => !isReservedAddress(v) && !addressOwner(d.project.devices, v, dv.id),
      invalidTitle: (v) => (isReservedAddress(v) ? t('{address} ist reserviert: der Editor nutzt sie für seine Routing-Verbindung.', { address: v }) : t('Die physikalische Adresse {address} ist bereits vergeben.', { address: v })),
      markInitial: true,
    };
  }

  const secureStateIcon = (on) => (on ? { icon: 'shield', iconCls: 'secure-icon is-device' } : { icon: 'shield-remove-outline', iconCls: 'secure-icon is-off is-inactive' });
  function secureFields(d, dv) {
    if (!entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure) return [];
    const schemaLock = secureLock(d.project, 'secure', { viewer: RO });
    const hasCert = !!certificateOf(d.project.deviceCertificates, dv.serialNumber);
    const on = dv.secureCommissioning === true;
    const certWhy = t('Zuerst ein Gerätezertifikat für die Seriennummer des Geräts eintragen.');
    const noCert = !hasCert && !RO && !schemaLock.disabled;
    const locked = schemaLock.disabled || secureCommissioningLocked(dv);
    const why = schemaLock.disabled ? schemaLock.title : locked ? t('Das Gerät wurde sicher programmiert – ein Gerätezertifikat lässt sich nicht mehr hinzufügen.') : undefined;
    return [
      { key: 'secureCommissioning', label: t('Sichere Inbetriebnahme'), kind: 'select', ...secureStateIcon(on),
        disabled: RO || schemaLock.disabled || (noCert && !on), title: schemaLock.disabled ? schemaLock.title : noCert ? certWhy : undefined,
        value: on ? 'on' : 'off', options: [{ value: 'off', label: t('Deaktiviert') }, { value: 'on', label: t('Aktiviert'), ...(noCert && { disabled: true, title: certWhy }) }] },
      ...subnetIsolationField(d, dv, schemaLock, on),
      ...(hasCert ? [] : [{ key: 'deviceCertificate', kind: 'button', text: t('Gerätezertifikat hinzufügen'), readonly: RO, disabled: locked, title: why, onClick: () => addCertificate(d, dv) }]),
      ...secureTunnelingField(d, dv, schemaLock, on),
    ];
  }
  function subnetIsolationField(d, dv, schemaLock, commissioningOn) {
    if (!commissioningOn || !/^\d+\.\d+\.0$/.test(String(dv.address ?? ''))) return [];
    const it = itemOf(entryOf(d, dv), dv);
    if (it?.securityProxy !== true) return [];
    const lock = secureLock(d.project, 'subnetIsolation', { viewer: RO });
    return [{
      key: 'unicastBroadcastBlocking', label: t('Subnetz-Isolierung'), kind: 'select', value: dv.unicastBroadcastBlocking ?? 'auto',
      disabled: RO || lock.disabled, title: lock.disabled ? lock.title : undefined,
      options: [{ value: 'auto', label: t('Automatisch') }, { value: 'on', label: t('Erzwungen an') }, { value: 'off', label: t('Erzwungen aus') }],
    }];
  }
  function retransmitterFields(d, dv) {
    if (itemOf(entryOf(d, dv), dv)?.rf?.retransmitter !== true) return [];
    return [{ key: 'rfRetransmitter', kind: 'check', heading: t('RF Weiterleitung'), text: t('Retransmitter'), value: dv.rfRetransmitter === true, disabled: RO }];
  }
  function secureTunnelingField(d, dv, schemaLock, commissioningOn) {
    if (!secureTunnelingAvailable(dv, true)) return [];
    const active = secureTunnelingActive(dv);
    return [{
      key: 'secureTunneling', label: t('Secure Tunneling'), kind: 'select',
      ...secureStateIcon(active),
      disabled: RO || schemaLock.disabled || !commissioningOn, title: schemaLock.disabled ? schemaLock.title : !commissioningOn && !RO ? t('Zuerst die sichere Inbetriebnahme aktivieren.') : undefined,
      value: active ? 'on' : 'off', options: [{ value: 'off', label: t('Deaktiviert') }, { value: 'on', label: t('Aktiviert') }],
    }];
  }
  async function addCertificate(d, dv) {
    if (RO || secureCommissioningLocked(dv) || secureLock(d.project, 'secure').disabled) return;
    const { value, takeOver } = await certificateDialog(d, dv, {});
    if (!value) return;
    await storeCertificate(d, dv, value, { takeOver });
    ctx.renderProps();
  }
  async function certificateDialog(d, dv, opts = {}) {
    const assignedTo = (sn) => { const o = d.project.devices.find((x) => x.id !== dv.id && String(x.serialNumber ?? '').toUpperCase() === sn); return o ? deviceLabel(o) : null; };
    const dlg = createCertificateDialog(document.body, { device: deviceLabel(dv), serial: dv.serialNumber || null, assignedTo, ...opts });
    const value = await dlg.result;
    return { value, takeOver: !!value && dlg.takesOver() };
  }
  async function storeCertificate(d, dv, value, { takeOver = false } = {}) {
    try {
      const r = await projectOp(api, {
        label: L(UNDO_CERT, { name: deviceLabel(dv) }),
        object: { kind: 'device', id: dv.id, text: deviceLabel(dv) },
        jump: { view: 'device', dev: dv.id, kind: 'device', focus: { kind: 'prop', key: 'deviceCertificate' } },
      }, () => api.projects.devices.addCertificate(d.id, dv.id, value, { takeOver }));
      if (r.tookOver) d.project.devices = d.project.devices.map((x) => { if (x.id !== r.tookOver) return x; const { serialNumber: _s, ...rest } = x; return rest.secureCommissioning === true ? { ...rest, secureCommissioning: false } : rest; });
      const list = (d.project.deviceCertificates ?? []).filter((c) => c.serialNumber !== r.serialNumber);
      d.project.deviceCertificates = [...list, { serialNumber: r.serialNumber }];
      if (!dv.serialNumber) d.project.devices = d.project.devices.map((x) => (x.id === dv.id ? { ...x, serialNumber: r.serialNumber } : x));
      setStatus(r.replaced ? t('Gerätezertifikat ersetzt.') : t('Gerätezertifikat gespeichert.'));
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }
  async function askCertificates(d, devices) {
    if (RO || secureLock(d.project, 'secure').disabled) return;
    for (const { id } of devices) {
      const dv = d.project.devices.find((x) => x.id === id);
      if (!dv) continue;
      const secureApp = !!entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure;
      if (!needsCertificateOnAdd(dv, { secureApp, certificates: d.project.deviceCertificates })) continue;
      const { value, takeOver } = await certificateDialog(d, dv, { adding: true });
      if (value && (await storeCertificate(d, dv, value, { takeOver }))) { renderWindow(d); ctx.renderProps(); }
    }
  }
  async function confirmDeactivation(d, dv) {
    let impact = null;
    try { impact = await api.projects.devices.secureImpact(d.id, dv.id); } catch (e) { setStatus(e.message, e); renderWindow(d); ctx.renderProps(); return false; }
    if (impact?.active) {
      const go = await askSecurityNotice(document.body, {
        subtitle: t('Gerätesicherheit von {device} deaktiviert.', { device: deviceLabel(dv) }), toolKey: true, groupAddresses: impact.groupAddresses ?? [],
      });
      if (!go) { renderWindow(d); ctx.renderProps(); return false; }
    }
    return true;
  }
  async function changeSecureCommissioning(d, dv, on) {
    if (!on && dv.secureCommissioning === true && !(await confirmDeactivation(d, dv))) return null;
    return patchDevice(d, dv.id, 'secureCommissioning', on);
  }
  async function changeSerialNumber(d, dv, sn) {
    const next = sn === '' ? null : sn;
    if (dv.secureCommissioning !== true || !dv.serialNumber) return patchDevice(d, dv.id, 'serialNumber', next);
    if (dv.serialNumber === next) return null;
    if (!(await confirmDeactivation(d, dv))) return null;
    return patchDevice(d, dv.id, 'serialNumber', next, { secureCommissioning: false });
  }

  function deviceSettings(d, dv) {
    const st = ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state;
    const changed = [dv.modified ?? dv.created, st?.changedAt].filter(Boolean).sort().pop();
    const std = dv.product?.text ?? '';
    const own = dv.name && dv.name !== std ? dv.name : '';
    return sh.renderSettings(lockForProgram(d, dv, [
      { key: 'name', label: t('Name'), kind: 'text', value: own, placeholder: std || undefined, editDefault: true, readonly: RO, onClear: !RO && own && std ? () => patchDevice(d, dv.id, 'name', '') : undefined },
      addressField(d, dv),
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: dv.description ?? '' },
      {
        key: 'serialNumber', label: t('Seriennummer'), kind: 'text', readonly: RO, value: serialText(dv.serialNumber),
        serial: true, validate: (v) => serialFromInput(v) !== null,
      },
      ...secureFields(d, dv),
      ...retransmitterFields(d, dv),
      { key: 'status', label: t('Status'), kind: 'select', value: dv.status || COMPLETION_DEFAULT, options: options(COMPLETION_STATUS) },
      { key: 'modified', label: t('Zuletzt geändert'), kind: 'readonly', value: fmtDate(changed) },
      { key: 'lastDownload', label: t('Letzte Programmierung'), kind: 'readonly', value: fmtDate(dv.lastDownload) },
    ]), (k, v) => {
      if (k === 'serialNumber') {
        const sn = serialFromInput(v);
        return sn === null ? null : changeSerialNumber(d, dv, sn);
      }
      if (k === 'secureCommissioning') return RO ? null : changeSecureCommissioning(d, dv, v === 'on');
      if (k === 'secureTunneling') {
        if (RO) return null;
        for (const key of [...tunnelPasswords.keys()]) if (key.startsWith(`${d.id}:${dv.id}:`)) tunnelPasswords.delete(key);
        return patchDevice(d, dv.id, 'secureTunneling', v === 'on');
      }
      if (k !== 'name') return patchDevice(d, dv.id, k, v);
      const nm = String(v ?? '').trim();
      if (std && (!nm || nm === std)) {
        if (own) return patchDevice(d, dv.id, 'name', '');
        renderWindow(d); ctx.renderProps(); return null;
      }
      if (!nm) { renderWindow(d); ctx.renderProps(); return null; }
      return patchDevice(d, dv.id, 'name', nm);
    });
  }

  const liveIp = { devices: [], at: 0, busy: false, target: undefined };
  function liveIpOf(dv) {
    const ser = String(dv.serialNumber ?? '').toUpperCase();
    const norm = (x) => String(x ?? '').replace(':', '').toUpperCase();
    const hit = liveIp.devices.find((x) => ser && norm(x.serial) === ser) ?? (dv.address ? liveIp.devices.find((x) => x.individualAddress === dv.address) : null);
    if (!hit) return null;
    const ip = hit.ipCurConfig?.ip && hit.ipCurConfig.ip !== '0.0.0.0' ? hit.ipCurConfig.ip : hit.control?.ip;
    return { ip: ip || undefined, mac: hit.mac ? String(hit.mac).replace(/:/g, '-').toUpperCase() : undefined };
  }
  function refreshLiveIp(d, dv) {
    const diag = ctx.config.api?.diagnostics;
    const state = diag?.projectConnection?.get && d?.id ? () => diag.projectConnection.get(d.id) : diag?.state;
    if (RO || !state || liveIp.busy || (Date.now() - liveIp.at < 5000 && liveIp.prj === d?.id)) return;
    liveIp.busy = true;
    liveIp.prj = d?.id ?? null;
    const before = JSON.stringify([liveIpOf(dv), liveIp.target]);
    Promise.resolve().then(() => state()).then((s) => { liveIp.devices = Array.isArray(s?.result?.devices) ? s.result.devices : []; liveIp.target = s?.tools?.target ?? null; }, () => {})
      .finally(() => { liveIp.busy = false; liveIp.at = Date.now(); if (JSON.stringify([liveIpOf(dv), liveIp.target]) !== before && !editingProps()) ctx.renderProps(); });
  }

  function passwordFields(d, dv, app) {
    if (RO || !app?.secure || !api.projects?.devices?.passwords) return [];
    const schemaLock = secureLock(d.project, 'secure');
    if (schemaLock.disabled) {
      return [[N_('Inbetriebnahmepasswort'), 'managementPassword'], [N_('Authentifizierungscode'), 'authenticationCode']].map(([label, k]) => (
        { key: k, label: t(label), kind: 'text', labelIcon: 'shield', strength: true, value: '', readonly: true, disabled: true, title: schemaLock.title, mask: devicePasswordMask }));
    }
    if (dv.secureCommissioning !== true) return [];
    const key = pwKey(d, dv);
    if (pwCache.key !== key) {
      pwCache.key = key;
      pwCache.values = null;
      Promise.resolve().then(() => api.projects.devices.passwords(d.id, dv.id)).then((v) => {
        if (pwCache.key !== key) return;
        pwCache.values = v ?? {};
        ctx.renderProps();
      }, (e) => { if (pwCache.key === key) pwCache.key = ''; setStatus(e.message, e); });
    }
    const sec = pwCache.values;
    const field = (k, label) => ({ key: k, label, kind: 'text', labelIcon: 'shield', strength: true, value: sec?.[k] ?? '', readonly: !sec, mask: devicePasswordMask });
    return [field('managementPassword', t('Inbetriebnahmepasswort')), field('authenticationCode', t('Authentifizierungscode'))];
  }

  const ipRead = { busy: false };
  function readIpButton(d, dv) {
    const read = ctx.config.api.diagnostics?.device?.readIp;
    if (RO || !read) return [];
    const why = !dv.address ? t('Das Gerät hat keine physikalische Adresse.')
      : liveIp.target === null ? t('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.') : '';
    return [{ key: 'readIp', kind: 'button', text: t('Aus Gerät lesen'), disabled: !!why || ipRead.busy, title: why || t('Die zugewiesene IP-Adresse aus dem Gerät lesen (nur lesende Telegramme).'), onClick: () => readIpFromDevice(d, dv) }];
  }
  async function readIpFromDevice(d, dv) {
    if (ipRead.busy) return;
    ipRead.busy = true;
    ctx.renderProps();
    try {
      const r = await api.diagnostics.device.readIp(dv.address, { project: d.id });
      if (!r?.ip) setStatus(t('Das Gerät hat noch keine IP-Adresse.'), 'hint');
      else {
        await patchDevice(d, dv.id, 'assignedIp', r.ip);
        setStatus(t('IP-Adresse {ip} aus dem Gerät gelesen.', { ip: r.ip }));
      }
    } catch (e) { setStatus(e.message, e); } finally { ipRead.busy = false; ctx.renderProps(); }
  }

  function deviceIp(d, dv) {
    const app = entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId);
    const custom = !ipToolManaged({ mask: app?.mask, ipEnabled: itemOf(entryOf(d, dv), dv)?.product?.ipEnabled === true, ipConfig: app?.ipConfig ?? null, hasConfig: !!dv.ipConfig });
    refreshLiveIp(d, dv);
    const live = liveIpOf(dv);
    const cfg = dv.ipConfig ?? { assign: 'Auto' };
    const liveCfg = { ...cfg, ...(live?.ip && { ip: live.ip }), ...(live?.mac && { mac: live.mac }) };
    const fixed = cfg.assign === 'Fixed';
    const lock = RO || custom;
    const addr = (key, label, value) => ({ key, label, kind: 'text', value: value ?? '', readonly: lock, disabled: custom, placeholder: t('Unbekannt'), validate: key === 'mask' ? isNetmask : isIPv4 });
    const shown = { key: 'ip', label: t('Zugewiesene IP-Adresse'), kind: 'text', value: liveCfg.ip ?? '', disabled: true, placeholder: t('Unbekannt') };
    return sh.renderSettings(lockForProgram(d, dv, [
      ...(custom ? [] : [{ key: 'assign', kind: 'radios', label: t('IP-Adressvergabe'), value: cfg.assign, readonly: RO, items: [
        { value: 'Auto', text: t('IP-Adresse automatisch beziehen') }, { value: 'Fixed', text: t('Feste IP-Adresse verwenden') }] }]),
      ...(fixed && !custom ? [addr('ip', t('Zugewiesene IP-Adresse'), cfg.ip)] : [shown, ...readIpButton(d, dv)]),
      ...(fixed && !custom ? [addr('mask', t('Subnetzmaske'), cfg.mask), addr('gateway', t('Standardgateway'), cfg.gateway)] : []),
      ...(custom ? [] : [
        { key: 'mac', label: t('MAC Adresse'), kind: 'text', value: liveCfg.mac ?? '', disabled: true },
        { key: 'multicast', label: t('Multicast Adresse'), kind: 'text', value: d.project.ipMulticast || IP_MULTICAST_DEFAULT, disabled: true }]),
      ...passwordFields(d, dv, app),
    ], null), (k, v) => (RO ? null : IP_SECURITY_KEYS.includes(k) ? patchDevice(d, dv.id, 'ipSecurity', { [k]: v }) : patchDevice(d, dv.id, 'ipConfig', { [k]: v })));
  }

  function tunnelTarget() {
    const root = P.data.get(P.active);
    if (!root?.project || (ctx.view !== 'project' && ctx.view !== 'device')) return null;
    const x = act(root);
    const s = x.sel;
    if (s?.kind !== 'dev' || s.tunnel === undefined || ['products', 'catalog'].includes(x.panel)) return null;
    const dv = root.project.devices.find((v) => v.id === s.dev);
    if (!dv || s.tunnel >= tunnelsOf(dv).length) return null;
    const st = x === root ? (ctx.view === 'device' ? P.upperState : null) : P.lowerState;
    if (st && st.dev === s.dev && st.focus) return null;
    return { d: root, dv, index: s.tunnel };
  }
  function clearDeviceFocus(st, lower) {
    if (!st) return;
    if (lower) { if (st.split && st.split.areaFocus !== undefined) st.split.areaFocus = null; } else if (st.areaFocus !== undefined) st.areaFocus = null;
    st.focus = null;
  }
  function tunnelOf(st, area = 'main') {
    const d = st?.prj ? P.data.get(st.prj) : null;
    if (!d?.project || P.active !== d.id) return null;
    if (area === 'split' ? !(P.lowerState === st && d.lowerOpen) : P.upperState !== st) return null;
    const sel = area === 'split' ? d.lower.sel : d.sel;
    if (sel?.kind !== 'dev' || sel.dev !== st.dev || sel.tunnel === undefined) return null;
    const dv = d.project.devices.find((x) => x.id === sel.dev);
    if (!dv || sel.tunnel >= tunnelsOf(dv).length) return null;
    return { d, dv, index: sel.tunnel, count: tunnelAssocRows(d, dv, sel.tunnel).length, noBus: !slotHasBus(tunnelsOf(dv)[sel.tunnel]) };
  }
  function tunnelAssocRows(d, dv, index) {
    const slot = tunnelsOf(dv)[index];
    if (!slot?.groups?.length) return [];
    const byId = new Map(G.allRows(d).map((r) => [r.id, r]));
    return slot.groups.map((id) => byId.get(id) && { r: byId.get(id), id }).filter(Boolean).map(({ r, id }) => ({
      id, address: r.address, name: r.name, description: r.description, dpt: r.dpt, central: r.central, secure: connectorSecure(G.secureOf(d, id), { secureGroups: slot.secureGroups }),
    }));
  }
  async function changeTunnelGroups(d, changes, label, jump, object) {
    if (RO || sh.frozen?.(d.id)) return false;
    const lock = secureLock(d.project, 'busInterfaces');
    if (lock.disabled) { setStatus(lock.title, routeHint()); return false; }
    const todo = changes.filter((c) => tunnelsOf(c.dv)[c.index]?.bus !== undefined).map((c) => {
      const cur = new Set(tunnelsOf(c.dv)[c.index]?.groups ?? []);
      return { ...c, add: [...new Set(c.add ?? [])].filter((g) => !cur.has(g)), remove: [...new Set(c.remove ?? [])].filter((g) => cur.has(g)) };
    }).filter((c) => c.add.length || c.remove.length);
    if (!todo.length) return false;
    let ok = true;
    const save = async () => {
      for (const c of todo) {
        try {
          const r = await api.projects.devices.updateTunnelGroups(d.id, c.dv.id, c.index, { add: c.add, remove: c.remove });
          for (let i = 0; i < 5 && (d.refreshPending ?? 0) > 0; i++) { try { await d.refreshing; } catch { } }
          for (const dv of new Set([c.dv, d.project?.devices?.find((x) => x.id === c.dv.id)])) {
            if (!dv) continue;
            dv.tunnels = r.tunnels;
            syncTunnelFields(dv);
          }
        } catch (e) { setStatus(e.message, e); ok = false; return; }
      }
      setStatus(t('Gespeichert.'));
    };
    await projectOp(api, { label: label(todo), object, jump }, save);
    renderWindow(d);
    redrawDevice(d);
    ctx.renderProps();
    return ok;
  }
  const gaAddress = (d, id) => G.allRows(d).find((r) => r.id === id)?.address ?? '';
  function tunnelGroups(tun, { add = [], remove = [] }) {
    const { d, dv, index } = tun;
    const one = (add.length ? add : remove)[0];
    const label = (list) => {
      const c = list[0];
      const ids = add.length ? c.add : c.remove;
      const many = ids.length > 1;
      const params = { n: index + 1, ...(many ? { count: ids.length } : { ga: gaAddress(d, ids[0] ?? one) }) };
      return L(add.length ? (many ? UNDO_TUNNEL_LINK_MANY : UNDO_TUNNEL_LINK) : (many ? UNDO_TUNNEL_UNLINK_MANY : UNDO_TUNNEL_UNLINK), params);
    };
    return changeTunnelGroups(d, [{ dv, index, add, remove }], label, { view: 'device', dev: dv.id, kind: 'tunnel', tunnel: index }, { kind: 'device', id: dv.id, text: deviceLabel(dv) });
  }
  function gaTunnels(d, ga, items, mode) {
    const changes = items.map((x) => ({ dv: d.project.devices.find((v) => v.id === x.dev), index: x.index, [mode]: [ga] })).filter((c) => c.dv && c.index < tunnelsOf(c.dv).length);
    const label = (todo) => {
      const many = todo.length > 1;
      const params = { ga: gaAddress(d, ga), ...(many ? { count: todo.length } : { tunnel: slotName(tunnelsOf(todo[0].dv)[todo[0].index], todo[0].index) }) };
      return L(mode === 'add' ? (many ? UNDO_GA_TUNNEL_LINK_MANY : UNDO_GA_TUNNEL_LINK) : (many ? UNDO_GA_TUNNEL_UNLINK_MANY : UNDO_GA_TUNNEL_UNLINK), params);
    };
    return changeTunnelGroups(d, changes, label, { view: 'groups', select: { kind: 'ga', ga } }, { kind: 'groupAddress', id: ga, text: gaAddress(d, ga) });
  }
  function copyTargetsOf(tun) {
    return tunnelsOf(tun.dv).map((slot, i) => ({ slot, i })).filter(({ slot, i }) => i !== tun.index && slotHasBus(slot))
      .map(({ slot, i }) => ({ value: String(i), label: slotName(slot, i) }));
  }
  function copyTunnelGroups(tun, ids, target) {
    const { d, dv, index } = tun;
    const dests = copyTargetsOf(tun).map((x) => Number(x.value)).filter((i) => target === '*' || i === Number(target));
    const changes = dests.map((i) => ({ dv, index: i, add: ids }));
    const missing = changes.filter((c) => { const cur = new Set(tunnelsOf(dv)[c.index]?.groups ?? []); return ids.some((g) => !cur.has(g)); });
    if (!missing.length) { setStatus(t('Nichts zu kopieren: die Assoziationen sind beim Ziel schon vorhanden.')); return false; }
    const label = (todo) => L(todo.length > 1 ? UNDO_TUNNEL_COPY_MANY : UNDO_TUNNEL_COPY, { n: index + 1, ...(todo.length > 1 ? { count: todo.length } : { target: todo[0].index + 1 }) });
    return changeTunnelGroups(d, missing, label, { view: 'device', dev: dv.id, kind: 'tunnel', tunnel: index }, { kind: 'device', id: dv.id, text: deviceLabel(dv) });
  }
  const tunnelAssocsViews = new Map();
  function renderTunnelAssocs(host, { area = 'main', st = null, tools = null } = {}) {
    const stOf = () => (area === 'split' ? st : ctx.S);
    const tunnelNow = () => tunnelOf(stOf(), area);
    const tun = tunnelNow();
    let tunnelAssocsView = tunnelAssocsViews.get(area) ?? null;
    if (tunnelAssocsView?.host !== host || !tunnelAssocsView.view.attached()) {
      tunnelAssocsView?.view.destroy();
      tunnelAssocsView = { host, view: createTunnelAssocs(host, {
        linkDrag: sh.linkDrag, readonly: () => RO || !!sh.frozen?.(P.active), lock: () => secureLock(tunnelNow()?.d.project, 'busInterfaces'),
        onDropGas: (ids) => { const cur = tunnelNow(); if (cur) tunnelGroups(cur, { add: ids }); },
        onUnlink: (ids) => { const cur = tunnelNow(); if (cur) tunnelGroups(cur, { remove: ids }); },
        tools: tools ?? (area === 'main' ? document.getElementById('assoc-tools') : null),
        targets: () => { const cur = tunnelNow(); return cur ? copyTargetsOf(cur) : []; },
        onCopy: (ids, target) => { const cur = tunnelNow(); if (cur) copyTunnelGroups(cur, ids, target); },
      }) };
      tunnelAssocsViews.set(area, tunnelAssocsView);
    }
    tunnelAssocsView.view.update({ rows: tun ? tunnelAssocRows(tun.d, tun.dv, tun.index) : [], search: deviceSearchText(ctx, area, 'assocs'), label: tun ? slotName(tunnelsOf(tun.dv)[tun.index], tun.index) : '' });
  }

  const tunnelPasswords = new Map();
  async function loadTunnelPassword({ d, dv, index }) {
    const key = `${d.id}:${dv.id}:${index}`;
    if (tunnelPasswords.has(key)) return;
    tunnelPasswords.set(key, null);
    try { tunnelPasswords.set(key, (await api.projects.devices.tunnelPassword(d.id, dv.id, index)).password ?? ''); }
    catch (e) { tunnelPasswords.delete(key); setStatus(e.message, e); return; }
    ctx.renderProps();
  }
  async function patchTunnel({ d, dv, index }, body) {
    const save = async () => {
      try {
        const r = await api.projects.devices.updateTunnel(d.id, dv.id, index, body);
        dv.tunnels = r.tunnels;
        if ('password' in body) tunnelPasswords.set(`${d.id}:${dv.id}:${index}`, body.password);
        if (r.loaded) dv.loaded = r.loaded;
        syncTunnelFields(dv);
        setStatus(t('Gespeichert.'));
      } catch (e) { setStatus(e.message, fieldRefusal(e, 'address' in body || 'number' in body)); }
    };
    const tab = 'comment' in body ? 'comment' : 'settings';
    if ('password' in body) await projectOp(api, { label: L(UNDO_TUNNEL_PASSWORD), object: { kind: 'device', id: dv.id, text: deviceLabel(dv) }, jump: { view: 'device', dev: dv.id, kind: 'tunnel', tunnel: index, tab } }, save);
    else await undoWrap(d, dv.id, { label: (slotHasBus(tunnelsOf(dv)[index]) ? undoLabel(UNDO_TUNNEL, { n: index + 1 }) : undoLabel(UNDO_SLOT, { address: tunnelAddressText(dv, tunnelsOf(dv)[index]) })), parts: ['tunnels'], jump: { kind: 'tunnel', tunnel: index, tab } }, save);
    renderWindow(d);
    ctx.renderProps();
  }
  async function exportKeyring({ d, dv, index }) {
    if (RO) return;
    const answer = await createKeyringDialog(document.body).result;
    if (!answer) return;
    const { password } = answer;
    try {
      const { blob, name } = await api.projects.devices.tunnelKeyring(d.id, dv.id, index, password);
      saveBlob(blob, name);
      setStatus(t('Schlüsselbund exportiert.'));
    } catch (e) { setStatus(e.message, e); }
  }
  function tunnelSettings(tt) {
    const { d, dv, index } = tt;
    const slot = tunnelsOf(dv)[index];
    const line = (dv.address ? lineOf(dv.address) : dv.parkedOn) ?? '';
    const dflt = slotDefaultName(slot, index);
    const own = slot.name && slot.name !== dflt ? slot.name : '';
    const numberOf = (v) => v.split('.')[2];
    const taken = (v) => (numberOf(v) ? !!tunnelConflict(d.project.devices, dv, index, Number(numberOf(v))) : false);
    if (!RO && tunnelPasswordShown(dv, slot, entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure)) loadTunnelPassword(tt);
    return sh.renderSettings(lockForProgram(d, dv, [
      { key: 'name', label: t('Name'), kind: 'text', value: own, placeholder: dflt, editDefault: true, readonly: RO, onClear: !RO && own ? () => patchTunnel(tt, { name: '' }) : undefined },
      ...(tunnelIsHost(slot) ? [{ key: 'address', label: t('Physikalische Adresse'), kind: 'address', readonly: true, lineLocked: true, tnLocked: true, lines: line ? [{ value: line, label: topoLabel(d.project.topology, line) }] : [], value: dv.address ?? '' }] : [
      { key: 'address', label: t('Physikalische Adresse'), kind: 'address', readonly: RO, lineLocked: true, tnLocked: !dv.address, tnMin: 1, fill: true, park: true, onAuto: () => patchTunnel(tt, { auto: true }),
        lines: line ? [{ value: line, label: topoLabel(d.project.topology, line) }] : [], value: line ? `${line}.${slot.address ?? ''}` : '',
        validate: (v) => !taken(v),
        invalidTitle: (v) => (!/^\d{1,3}$/.test(numberOf(v) ?? '') || Number(numberOf(v)) < TUNNEL_ADDRESS_MIN || Number(numberOf(v)) > TUNNEL_ADDRESS_MAX ? t('Ungültiger Teilnehmer (1 bis 255).')
            : isReservedAddress(v) ? t('{address} ist reserviert: der Editor nutzt sie für seine Routing-Verbindung.', { address: v })
            : t('Die physikalische Adresse {address} ist bereits vergeben.', { address: v })) },
      ]),
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: slot.description ?? '', readonly: RO },
      ...(!RO && tunnelPasswordShown(dv, slot, entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure) ? [
        { key: 'password', label: t('Passwort'), labelIcon: 'shield', kind: 'text', value: tunnelPasswords.get(`${d.id}:${dv.id}:${index}`) ?? '', readonly: tunnelPasswords.get(`${d.id}:${dv.id}:${index}`) == null, maxLength: TUNNEL_PASSWORD_MAX,
          validate: (v) => !!checkTunnelPassword(v).ok, invalidTitle: () => t('Das Passwort darf nur ASCII-Zeichen enthalten.') },
      ] : []),
      ...(slot.bus !== undefined && slot.busType !== 'Internal' ? [
        { key: 'secureGroups', label: t('Sichere Gruppenadresse'), kind: 'select', disabled: true, value: slot.secureGroups === false ? 'off' : 'on',
          options: [{ value: 'on', label: t('Unterstützt') }, { value: 'off', label: t('Nicht unterstützt') }] },
        { key: 'exportInterface', kind: 'button', icon: 'export', text: t('Schnittstellen-Informationen exportieren'), readonly: RO,
          disabled: secureLock(d.project, 'secure').disabled || !tunnelPasswordShown(dv, slot, entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure),
          ...(secureLock(d.project, 'secure').disabled && { title: secureLock(d.project, 'secure').title }), onClick: () => exportKeyring(tt) },
      ] : []),
    ], null), (k, v) => {
      if (RO) return null;
      if (k === 'password' && (v === '' || !checkTunnelPassword(v).ok)) { ctx.renderProps(); return null; }
      const body = k === 'name' ? { name: v === dflt ? '' : v } : k === 'address' ? { address: v.split('.')[2] ? Number(v.split('.')[2]) : null } : { [k]: v };
      return patchTunnel(tt, body);
    });
  }
  function tunnelComment(tt) {
    const slot = tunnelsOf(tt.dv)[tt.index];
    return sh.renderSettings(lockForProgram(tt.d, tt.dv, [{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: slot.comment ?? '', readonly: RO }], null), (k, v) => (RO ? null : patchTunnel(tt, { [k]: v })));
  }

  function deviceComments(d, dv) {
    return sh.renderSettings([
      { key: 'comment', label: t('Kommentar'), kind: 'rich', value: dv.comment ?? '', readonly: RO },
      { key: 'installationHints', label: t('Installationshinweise'), kind: 'rich', value: dv.installationHints ?? '', readonly: RO },
    ], (k, v) => (RO ? null : patchDevice(d, dv.id, k, v)));
  }

  function apduSection(dv) {
    return dsec(t('Maximale APDU-Länge'), apduRows(dv.apdu));
  }

  function programmingSection(dv) {
    const loaded = dv.loaded ?? {};
    return dsec(t('Programmierung'), [
      ...(RO ? [[t('Status'), optionLabel(COMPLETION_STATUS, dv.status || COMPLETION_DEFAULT)], [t('Seriennummer'), serialText(dv.serialNumber) || null]] : []),
      [t('Zuletzt'), dv.lastDownload ? fmtDate(dv.lastDownload) : t('nie'), t('Letzte Programmierung')],
      ...LOADED_FLAGS.map((f) => [f.short, loaded[f.key] ? t('geladen') : t('nicht geladen'), t(f.label)]),
    ]);
  }

  function deviceInfo(d, dv) {
    const e = entryOf(d, dv);
    const app = e?.apps?.find((a) => a.id === dv.appId);
    const it = itemOf(e, dv);
    const pr = it?.product ?? {};
    const noApp = !dv.appId;
    const catalog = el('div', 'details', {}, head(it?.name ?? dv.product?.text ?? dv.name, makerOfDevice(e, app, dv) ?? ''),
      dlist([[t('Bestellnummer'), pr.orderNumber ?? dv.product?.orderNumber], [t('Hutschienenmontage'), pr.widthMm ? `${pr.widthMm} mm` : null], [t('Busstrom'), busCurrentOf(pr.busCurrent) ? t('{n} mA', { n: busCurrentText(pr.busCurrent, locale()) }) : null], [t('Medientyp'), it?.medium?.join(', ')],
        [t('Applikation'), noApp ? t('ohne Applikationsprogramm') : null]]));
    const application = noApp
      ? el('div', 'details', {}, dlist([[t('Hersteller'), makerOfDevice(e, app, dv)], [t('Produkt'), dv.product?.text], [t('Bestellnummer'), dv.product?.orderNumber]]),
        emptyNote(t('Gerät ohne Applikationsprogramm – keine Parameter und keine Kommunikationsobjekte.')))
      : el('div', 'details', {},
        dlist([[t('Hersteller'), e ? displayManufacturerOf(e, app) : null], [t('Produkt'), it?.name], [t('Applikation'), app ? appLabel(app) : null], [t('Programmversion'), app ? etsVersion(app.version) : null],
          [t('Nummer'), app?.number]]),
        app ? appChange(d, dv, app) : null, programmingSection(dv), RO ? null : apduSection(dv));
    const tabs = [{ key: 'catalog', label: t('Katalog'), content: catalog }, { key: 'application', label: t('Applikation'), content: application }];
    P.filterView?.destroy();
    P.filterView = null;
    if (couplerOf(dv)) {
      const host = el('div', 'filter-table-host');
      if (P.infoTab === 'filter') P.filterView = createFilterTableView(host, { result: filterTable(d.project, dv), devices: d.project.devices, gaStyle: gaStyleOf(d.project.groupAddresses) });
      tabs.push({ key: 'filter', label: t('Filtertabelle'), content: host });
    }
    return renderInfo(tabs, P.infoTab, (k) => { P.infoTab = k; ctx.renderProps(); });
  }

  return { askCertificates, tunnelOf, renderTunnelAssocs, gaTunnels, tunnelGroups, copyTunnelGroups, gaAddressText: gaAddress, deviceSettings, deviceIp, tunnelTarget, clearDeviceFocus, tunnelSettings, tunnelComment, deviceComments, deviceInfo };
}
