
import crypto from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { canHoldDevices, effectiveLine, lineForCopy, lineForDevice, spaceLine, typeIn } from '../../../../shared/core/buildings.js';
import { applyComPatch, checkComPatch, comRef } from '../../../../shared/core/com-settings.js';
import { deviceName } from '../../../../shared/core/device-label.js';
import { mediumMismatch } from '../../../../shared/core/device-medium.js';
import { applyIpSecurity, newDevicePassword, passwordFlags, withNewPasswords } from '../../../../shared/core/device-security.js';
import { COM_KEY_RE, walkGa } from '../../../../shared/core/group-addresses.js';
import { resolveModelKey } from '../../../../shared/core/id-zeros.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { applyIpConfig, isIPv4 } from '../../../../shared/core/ip-config.js';
import { restoreOverlay, VALUES_SCHEMA } from '../../../../shared/core/logic.js';
import { sharedInitialValues } from '../../../../shared/core/initial-values.js';
import { activeComRefsKey, comRelevantKey, comRelevantRefs } from '../../../core/device-tables.js';
import { instanceModelFor, ModelDeferred, onDropMemory } from './derive.js';
import { catalogItemRefs, deviceProduct, hardware2ProgramMedia, hardwareFlagsOfProduct, hardwareItemFor, hardwareProducts, manufacturerName } from '../../../../shared/core/meta.js';
import { COMPLETION_DEFAULT } from '../../../../shared/core/project-info.js';
import { etsCaps } from '../../../../shared/core/schema-caps.js';
import { startValues } from '../../../../shared/core/start-values.js';
import { addressOwner, deviceCopy, deviceLine, ensureLine, findLine, isReservedAddress, lineOf, nextFreeAddress } from '../../../../shared/core/topology.js';
import { secureTunnelingAvailable, secureTunnelSlots, tunnelPasswordShown } from '../../../../shared/core/tunnel-security.js';
import { applyTunnelPatch, assignTunnelAddresses, autoTunnelAddress, busInterfacesOfText, checkTunnelPatch, moveTunnels, newTunnelSlots, retargetTunnels, slotCountOfText, syncTunnelFields, tunnelConflict, tunnelNumbersMandatory, tunnelsOf } from '../../../../shared/core/tunnels.js';
import { fullValues, moveComSettings, unlinkComs } from '../../../../shared/core/upgrade.js';
import { changedKeys, isId, NAME_MAX, newId, nextAt, now, rawComs, rawComSettings, sameValues, StoreError, TEXT_MAX, isDeviceRef } from './base.js';
import { checkAddress, checkComment, checkDeviceSegment, checkIndex, checkLineTarget, checkName, checkStatus, checkText, KEEP, resetLoaded, resetMediumConfig } from './checks.js';
import { late } from './ctx.js';
import { stepsOf } from './state-steps.js';
import { runInUnit, unitOf } from './unit-scope.js';

export function createDevices(ctx) {
  const { tunnelAppCache } = ctx;
  const { residentTemplate } = late(ctx, 'residentTemplate');
  const { appStamp, parAffected, koTreeOf, activeFor, activeOf, activeRekey, storeActive, localizedTemplate, xmlDeviceState, fastAckAround, fastAckRelease, fastAckSlots, deviceModels, loadDeviceModel, xmlStageValues, xmlStageView, writeView, appSecure, applyAssignedIp, checkAppId, checkComKey, checkPid, checkProductCapabilities, checkProductSchema, checkpoint, currentPasswords, entrySchema, findSpaceOr404, getCatalogEntry, getProduct, appLanguages, requireApp, publicIndex, ipCapable, listDpts, pidOfApp, productView, rawExtras, readIndex, readProject, readProjectShared, readState, requireSchemaFeature, saveProject, backboneAfterDeviceSecurity, autoGroupKeys, gasAffected, proxyFacts, stateFile, tunnelPasswordOf, writePasswordOverrides, writeTunnelPassword } = late(ctx, 'appStamp', 'parAffected', 'koTreeOf', 'activeFor', 'activeOf', 'activeRekey', 'storeActive', 'localizedTemplate', 'xmlDeviceState', 'fastAckAround', 'fastAckRelease', 'fastAckSlots', 'deviceModels', 'loadDeviceModel', 'xmlStageValues', 'xmlStageView', 'writeView', 'appSecure', 'applyAssignedIp', 'checkAppId', 'checkComKey', 'checkPid', 'checkProductCapabilities', 'checkProductSchema', 'checkpoint', 'currentPasswords', 'entrySchema', 'findSpaceOr404', 'getCatalogEntry', 'getProduct', 'appLanguages', 'requireApp', 'publicIndex', 'ipCapable', 'listDpts', 'pidOfApp', 'productView', 'rawExtras', 'readIndex', 'readProject', 'readProjectShared', 'readState', 'requireSchemaFeature', 'saveProject', 'backboneAfterDeviceSecurity', 'autoGroupKeys', 'gasAffected', 'proxyFacts', 'stateFile', 'tunnelPasswordOf', 'writePasswordOverrides', 'writeTunnelPassword');

  function findDevice(p, dev) {
    if (!isId(dev)) throw new StoreError(400, 'Ungültige Gerätekennung.');
    const d = p.devices.find((x) => x.id === dev);
    if (!d) throw new StoreError(404, 'Gerät nicht gefunden.');
    return d;
  }
  function listDevices(prj) { return readProjectShared(prj).devices.map(withoutImage); }

  function catalogProduct(prj, entry, item) {
    const it = typeof item === 'string' && item.length <= 1000 ? (entry.items ?? []).find((x) => x.id === item) : null;
    if (!it) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    let refs = null;
    try { refs = catalogItemRefs(productView(prj, entry.id), it.id); } catch { }
    const manufacturer = manufacturerName(entry.manufacturer);
    return {
      itemId: it.id,
      ...(entry.manufacturerId && { manufacturerId: entry.manufacturerId }),
      ...(manufacturer && { manufacturer }),
      ...(it.product?.orderNumber && { orderNumber: it.product.orderNumber }),
      ...((it.product?.text ?? it.name) && { text: it.product?.text ?? it.name }),
      ...(refs?.productRefId && { productRefId: refs.productRefId }),
      ...(refs?.hardware2ProgramRefId && { hardware2ProgramRefId: refs.hardware2ProgramRefId }),
    };
  }
  function catalogHardware(prj, pid, appId) {
    checkPid(pid);
    checkAppId(appId);
    const entry = readIndex(prj).find((e) => e.id === pid);
    if (!entry) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    try { return hardwareProducts(productView(prj, entry.id), appId); } catch { return []; }
  }
  function hardwareProduct(prj, entry, appId, productRef) {
    const hit = catalogHardware(prj, entry.id, appId).find((x) => x.productRefId === productRef);
    if (!hit) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    const manufacturer = manufacturerName(entry.manufacturer);
    return {
      ...(entry.manufacturerId && { manufacturerId: entry.manufacturerId }),
      ...(manufacturer && { manufacturer }),
      ...(hit.orderNumber && { orderNumber: hit.orderNumber }),
      ...(hit.text && { text: hit.text }),
      productRefId: hit.productRefId, hardware2ProgramRefId: hit.hardware2ProgramRefId,
    };
  }
  function onlyHardwareProduct(prj, p, entry, appId) {
    const list = (entry.hardwareItems ?? []).filter((x) => x.appId === appId);
    if (!list.length) return undefined;
    const hit = hardwareItemFor(entry, appId, p.devices);
    if (!hit) {
      throw new StoreError(409, N_('Zu dieser Applikation gibt es mehrere Produkte ({products}). Bitte eines wählen, es wurde kein Gerät angelegt.'),
        { code: 'productChoice', products: list.map((x) => ({ productRefId: x.productRefId, orderNumber: x.product.orderNumber ?? '', text: x.product.text ?? '' })) },
        { products: list.map((x) => x.product.orderNumber || x.product.text).join(', ') });
    }
    return hardwareProduct(prj, entry, appId, hit.productRefId);
  }
  function hasNoAddress(prj, pid, productRefId) {
    if (!pid || !productRefId) return false;
    try { return hardwareFlagsOfProduct(productView(prj, pid), productRefId)?.hasIndividualAddress === false; } catch { return false; }
  }
  function checkMediumFits(prj, p, d, line, segment) {
    if (!line || !d.pid || !d.product?.hardware2ProgramRefId) return;
    let media = null;
    try { media = hardware2ProgramMedia(productView(prj, d.pid), d.product.hardware2ProgramRefId); } catch { return; }
    const bad = mediumMismatch({ topology: p.topology, line, segment, productMedia: media, coupler: isCoupler(prj, d) || /\.0$/.test(d.address ?? ''), ipCapable: ipCapable(prj, d) });
    if (!bad) return;
    const name = d.product?.text ?? d.name ?? '';
    const extra = { code: 'mediumMismatch', name, ...(d.product?.manufacturer && { manufacturer: d.product.manufacturer }) };
    if (bad.kind === 'worldCoupler') throw new StoreError(400, N_('Ein Weltenkoppler kann nur benutzt werden, wenn der Medientyp des Backbones TP ist.'), extra);
    throw new StoreError(400, N_("Das Gerät '{name}' ist nicht kompatibel zu dem Medientyp der Linie."), extra, { name });
  }
  function isCoupler(prj, d) {
    if (d.address && /\.0$/.test(d.address)) return true;
    if (!d.pid) return false;
    if (d.product?.productRefId) {
      try { if (hardwareFlagsOfProduct(productView(prj, d.pid), d.product.productRefId)?.isCoupler === true) return true; } catch { }
    }
    if (!d.appId) return false;
    try {
      const list = catalogHardware(prj, d.pid, d.appId);
      const hit = list.find((x) => x.productRefId === d.product?.productRefId) ?? (d.product?.productRefId ? null : list[0]);
      return hit?.coupler === true;
    } catch { return false; }
  }
  function addressOnLine(prj, p, d, ln, exceptId = null, keepOwn = true) {
    return Number(ln.split('.')[0]) > 0 && isCoupler(prj, d) ? `${ln}.0` : nextFreeAddress(p.devices, ln, exceptId, keepOwn);
  }
  function withoutImage(d) { if (!d || d.image === undefined) return d; const { image, ...rest } = d; return rest; }
  function getDevice(prj, dev) { return withoutImage(findDevice(readProjectShared(prj), dev)); }

  function appTunnelFacts(prj, pid, appId) {
    const key = `${prj}/${pid}|${appId}`;
    const stamp = appStamp(prj, pid, appId);
    let hit = tunnelAppCache.get(key, stamp);
    if (hit) return hit;
    try {
      if (!publicIndex(prj).some((e) => e.id === pid)) return null;
      const zip = productView(prj, pid);
      const entry = zip.getEntries().find((e) => e.entryName === `${appId}.xml` || e.entryName.endsWith(`/${appId}.xml`));
      if (!entry) return null;
      const text = zip.readAsText(entry);
      hit = Object.freeze({ interfaces: Object.freeze(busInterfacesOfText(text).map((b) => Object.freeze(b))), count: slotCountOfText(text) });
      tunnelAppCache.set(key, stamp, hit);
      return hit;
    } catch { return null; }
  }
  function warmTunnelSlots(prj, pid, appId) { appTunnelFacts(prj, pid, appId); }
  function appTunnelSlots(prj, d) {
    const f = appTunnelFacts(prj, d.pid, d.appId);
    return f ? newTunnelSlots(f.interfaces.map((b) => ({ ...b })), f.count) : null;
  }
  function tunnelsForApp(prj, p, d) {
    const slots = appTunnelSlots(prj, d);
    if (!slots) return false;
    const old = tunnelsOf(d).filter((x) => x?.host !== true);
    if (!slots.length && !old.length) return false;
    const before = JSON.stringify(tunnelsOf(d));
    d.tunnels = slots.map((x, i) => {
      const o = old[i];
      if (!o || x.host === true) return x;
      const keep = { ...x, ...(o.address !== undefined && { address: o.address }) };
      if (x.bus === undefined && o.bus === undefined) for (const k of ['name', 'description', 'comment']) if (o[k] !== undefined) keep[k] = o[k];
      return keep;
    });
    syncTunnelFields(d);
    assignTunnelAddresses(p.devices, d, p.etsSchema);
    return JSON.stringify(d.tunnels) !== before;
  }

  const birthStamp = () => ({ modified: now() });
  function addDevice(prj, { pid, appId, name, address, line, space, description, index, item, productRef, serialNumber, adopt, segment } = {}, { lang, t = KEEP } = {}) {
    if (adopt === true) checkpoint(prj, 'adoptDevice');
    const p = readProject(prj);
    checkPid(pid);
    if (serialNumber !== undefined && !/^[0-9A-Fa-f]{12}$/.test(String(serialNumber))) throw new StoreError(400, 'Ungültige Seriennummer (12 Hexadezimalziffern erwartet).');
    const noApp = appId === undefined || appId === null;
    if (!noApp) checkAppId(appId);
    const entry = readIndex(prj).find((e) => e.id === pid);
    if (!entry) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    checkProductSchema(p, entrySchema(entry));
    if (!noApp) {
      requireApp(prj, pid, appId, startLangOf(prj, pid, appId, lang));
      checkProductCapabilities(p, () => productView(prj, pid), appId);
    }
    const given = name === '' ? '' : checkName(name, false);
    let fallback;
    let d;
    if (noApp) {
      const it = typeof item === 'string' ? (entry.items ?? []).find((x) => x.id === item) : null;
      if (!it) throw new StoreError(400, 'Ungültige Applikationskennung.');
      if (it.appId) throw new StoreError(404, 'Applikation nicht im Produkt.');
      fallback = it.name || it.id;
      d = { id: '', name: '', pid, ...birthStamp() };
    } else {
      const app = (entry.apps ?? []).find((a) => a.id === appId);
      if (!app) throw new StoreError(404, 'Applikation nicht im Produkt.');
      fallback = app.name || appId;
      d = { id: '', name: '', pid, appId, ...birthStamp() };
    }
    if (serialNumber !== undefined) d.serialNumber = String(serialNumber).toUpperCase();
    if (item !== undefined && item !== null) d.product = catalogProduct(prj, entry, item);
    else if (!noApp && typeof productRef === 'string') d.product = hardwareProduct(prj, entry, appId, productRef);
    else if (!noApp) { const product = onlyHardwareProduct(prj, p, entry, appId); if (product) d.product = product; }
    d.name = given ?? (d.product?.text ? '' : fallback);
    let addr = checkAddress(address);
    const noPa = hasNoAddress(prj, d.pid, d.product?.productRefId);
    if (noPa && addr) throw new StoreError(400, 'Dieses Produkt hat keine physikalische Adresse.');
    const sp = checkDeviceSpace(p, space);
    let parkLine = null;
    let notice = null;
    const couplerParks = (a, ln) => {
      if (!a.endsWith('.0') || !isCoupler(prj, d)) return false;
      notice = takenNotice(p, a, ln);
      return !!notice;
    };
    if (line !== undefined && line !== null && line !== '') {
      if (addr) throw new StoreError(400, 'Entweder Adresse oder Linie angeben.');
      const ln = checkLineTarget(line);
      if (!findLine(p.topology, ln)) throw new StoreError(404, 'Linie {line} gibt es nicht.', {}, { line: ln });
      if (noPa) parkLine = ln;
      else {
        addr = addressOnLine(prj, p, d, ln);
        if (addr && couplerParks(addr, ln)) { parkLine = ln; addr = null; }
        else if (!addr) throw new StoreError(409, 'Linie {line} hat keine freie Teilnehmeradresse.', {}, { line: ln });
      }
    } else if (sp && addr === undefined && !noPa) {
      const { line: cur } = effectiveLine(p.buildings, sp);
      if (cur && findLine(p.topology, cur)) {
        addr = addressOnLine(prj, p, d, cur);
        if (addr && couplerParks(addr, cur)) { parkLine = cur; addr = null; }
        else if (!addr) throw new StoreError(409, 'Linie {line} hat keine freie Teilnehmeradresse.', {}, { line: cur });
      }
    }
    if (addr) { assertFreeAddress(p, addr); ensureLine(p.topology, lineOf(addr)); d.address = addr; }
    else d.parkedOn = parkLine ?? lineForDevice(p.topology, p.buildings, sp);
    const seg = checkDeviceSegment(p, deviceLine(d), segment);
    if (seg) d.segment = seg;
    checkMediumFits(prj, p, d, deviceLine(d), seg ?? null);
    if (sp) d.space = sp;
    const text = checkText(description);
    if (text) d.description = text;
    do d.id = newId(); while (p.devices.some((x) => x.id === d.id) || fs.existsSync(stateFile(prj, d.id)));
    checkIndex(index, p.devices.length);
    if (!noApp) stageStartValues(prj, p, d, lang);
    if (!noApp) {
      const slots = appTunnelSlots(prj, d);
      if (slots?.length) { d.tunnels = slots; syncTunnelFields(d); assignTunnelAddresses(p.devices, d, p.etsSchema); }
    }
    p.devices.push(d);
    const newPasswords = d.secureCommissioning === true && ipCapable(prj, d) ? withNewPasswords({}) : null;
    if (newPasswords) d.ipSecurity = passwordFlags(newPasswords);
    if (newPasswords) writePasswordOverrides(prj, d, newPasswords, p);
    saveProject(p, { t });
    if (d.secureCommissioning === true && newToolKey(prj, p, d)) saveProject(p, { t });
    if (!noApp) { try { ctx.primeNewDeviceFacts?.(prj, d); ctx.primeAfterAdd?.(prj, d); } catch { } }
    return notice ? { ...d, notice } : d;
  }

  function takenNotice(p, addr, line, exceptId = null) {
    const own = addressOwner(p.devices, addr, exceptId);
    return own ? { code: 'addressTaken', address: addr, line, device: own.device.id, name: deviceName(own.device) } : null;
  }

  function newToolKey(prj, p, d) {
    return backboneAfterDeviceSecurity(prj, p, d);
  }

  function startLangOf(prj, pid, appId, uiLang) {
    const a = uiLang ? appLanguages(prj, pid, appId) : null;
    return a ? [a.defaultLanguage, ...(a.languages ?? [])].find((l) => l && l.toLowerCase().split('-')[0] === uiLang) : undefined;
  }
  const startSaved = new WeakMap();
  function startValuesOf(prj, d, uiLang) {
    try {
      const lang = startLangOf(prj, d.pid, d.appId, uiLang);
      const tpl = localizedTemplate(prj, d.pid, d.appId, lang);
      if (!tpl) return {};
      let saved = startSaved.get(tpl);
      if (!saved) {
        const model = instanceModelFor(tpl, {});
        saved = startValues(model, { defaults: sharedInitialValues(model) }).saved;
        startSaved.set(tpl, saved);
      }
      return { ...saved };
    } catch { return null; }
  }
  function stageStartValues(prj, p, d, uiLang) {
    const saved = startValuesOf(prj, d, uiLang);
    if (!saved || !Object.keys(saved).length) return false;
    xmlStageValues(p, d.id, { values: saved });
    return true;
  }
  function deactivateSecurity(prj, p, d) {
    d.secureCommissioning = false;
    dropTunnelPasswords(prj, p, d);
    return { keyChange: 'off', pwNext: {} };
  }
  function toolIpConfig(prj, d) {
    let app = null;
    try { app = d.pid && d.appId ? getProduct(prj, d.pid, { appId: d.appId })?.apps?.find((a) => a.id === d.appId) ?? null : null; } catch { app = null; }
    return app?.ipConfig !== 'Custom';
  }
  function requireTunnelOrder(p, d) {
    if (!Array.isArray(d.tunnels) && d.ets?.id && p.imported?.kind === 'knxproj' && tunnelsOf(d).length) {
      throw new StoreError(409, N_('Die Reihenfolge der Tunnel dieses Geräts ist nicht bekannt – das Projekt bitte neu importieren.'), { code: 'tunnelOrder' });
    }
  }
  function applySecureTunneling(prj, p, d, on, { renew = false } = {}) {
    requireTunnelOrder(p, d);
    const list = tunnelsOf(d);
    const next = list.map((x) => ({ ...x }));
    let changed = false;
    for (const i of secureTunnelSlots(list)) {
      const cur = next[i];
      if (on === (cur.hasPassword === true) && !(on && renew)) continue;
      if (on) {
        writeTunnelPassword(prj, d, cur, newDevicePassword(), p);
        cur.hasPassword = true;
      } else delete cur.hasPassword;
      changed = true;
    }
    if (!changed) return false;
    d.tunnels = next;
    syncTunnelFields(d);
    resetMediumConfig(d, 'secureTunneling');
    return true;
  }
  function dropTunnelPasswords(prj, p, d) {
    if (tunnelsOf(d).some((x) => x.hasPassword === true)) applySecureTunneling(prj, p, d, false);
  }

  function updateSecureCommissioning(prj, c, secureCommissioning) {
    const { p, d } = c;
    if (secureCommissioning === undefined) return;
    if (typeof secureCommissioning !== 'boolean') throw new StoreError(400, 'Ungültiger Wert für die sichere Inbetriebnahme.');
    if ((d.secureCommissioning === true) !== secureCommissioning) requireSchemaFeature(p, 'secure');
    if (!appSecure(prj, d)) throw new StoreError(400, 'Die Applikation des Geräts unterstützt keine sichere Inbetriebnahme.');
    if ((d.secureCommissioning === true) !== secureCommissioning) {
      if (!secureCommissioning) ({ keyChange: c.keyChange, pwNext: c.pwNext } = deactivateSecurity(prj, p, d));
      else {
        d.secureCommissioning = true;
        c.keyChange = 'on';
        c.activated = true;
      }
      if (secureCommissioning && ipCapable(prj, d)) c.pwNext = withNewPasswords(currentPasswords(prj, d));
      c.filled = true;
    }
  }
  function updateBlocking(prj, c, value) {
    const { p, d } = c;
    if (value === undefined) return;
    if (!['auto', 'on', 'off'].includes(value)) throw new StoreError(400, 'Ungültiger Wert für die Subnetz-Isolierung.');
    if ((d.unicastBroadcastBlocking ?? 'auto') === value) return;
    requireSchemaFeature(p, 'subnetIsolation');
    if (d.secureCommissioning !== true || !proxyFacts(prj, p, d).proxy) throw new StoreError(409, N_('Die Subnetz-Isolierung gibt es nur an einem Security-Proxy-Koppler mit aktivierter sicherer Inbetriebnahme.'), { code: 'subnetIsolation' });
    if (value === 'auto') delete d.unicastBroadcastBlocking; else d.unicastBroadcastBlocking = value;
    resetLoaded(d, 'groups');
    c.filled = true;
  }
  function updateRetransmitter(prj, c, value) {
    const { d } = c;
    if (value === undefined) return;
    if (typeof value !== 'boolean') throw new StoreError(400, 'Ungültiger Wert für den Retransmitter.');
    if ((d.rfRetransmitter === true) === value) return;
    if (value === true) {
      const entry = d.pid ? getCatalogEntry(prj, d.pid) : null;
      if (!deviceProduct(entry, d, { exact: true })?.rf?.retransmitter) throw new StoreError(400, 'Dieses Produkt kann kein Retransmitter sein.');
    }
    d.rfRetransmitter = value;
    resetMediumConfig(d, 'rfRetransmitter');
    c.filled = true;
  }
  function updateSecureTunneling(prj, c, secureTunneling) {
    const { p, d } = c;
    let tunneling = secureTunneling;
    if (tunneling !== undefined && typeof tunneling !== 'boolean') throw new StoreError(400, 'Ungültiger Wert für Secure Tunneling.');
    if (tunneling !== undefined) {
      requireSchemaFeature(p, 'secure');
      if (!appSecure(prj, d)) throw new StoreError(400, 'Die Applikation des Geräts unterstützt keine sichere Inbetriebnahme.');
      if (d.secureCommissioning !== true) throw new StoreError(409, N_('Secure Tunneling braucht die aktivierte sichere Inbetriebnahme des Geräts.'), { code: 'secureTunneling' });
      if (!secureTunnelingAvailable({ tunnels: tunnelsOf(d) }, true)) throw new StoreError(409, N_('Dieses Gerät hat keinen Tunnel, den sich sichern lässt.'), { code: 'secureTunneling' });
    } else if (c.activated && appSecure(prj, d) && secureTunnelingAvailable({ tunnels: tunnelsOf(d) }, true)) tunneling = true;
    if (tunneling !== undefined && applySecureTunneling(prj, p, d, tunneling, { renew: c.activated })) c.filled = true;
  }
  function updateSerialNumber(prj, c, serialNumber) {
    const { p, d } = c;
    if (serialNumber === undefined) return;
    let nextSn = null;
    if (serialNumber !== null && serialNumber !== '') {
      if (!/^[0-9A-Fa-f]{12}$/.test(String(serialNumber))) throw new StoreError(400, 'Ungültige Seriennummer (12 Hexadezimalziffern erwartet).');
      nextSn = String(serialNumber).toUpperCase();
    }
    if ((d.serialNumber ?? null) !== nextSn) {
      const deactivates = d.secureCommissioning === true && !!d.serialNumber;
      if (deactivates) ({ keyChange: c.keyChange, pwNext: c.pwNext } = deactivateSecurity(prj, p, d));
      if (nextSn) d.serialNumber = nextSn; else delete d.serialNumber;
      c.filled = true;
    }
  }
  function updateIpSecurity(prj, c, ipSecurity) {
    const { p, d } = c;
    if (ipSecurity !== undefined) {
      requireSchemaFeature(p, 'secure');
      if (!appSecure(prj, d)) throw new StoreError(400, 'Die Applikation des Geräts unterstützt keine sichere Inbetriebnahme.');
      if (d.secureCommissioning !== true) throw new StoreError(400, 'Die sichere Inbetriebnahme des Geräts ist nicht aktiviert.');
      const r = applyIpSecurity(c.pwNext ?? currentPasswords(prj, d), ipSecurity);
      if (r.error) throw new StoreError(400, r.error.text, {}, Object.fromEntries(Object.entries(r.error.params).map(([k, v]) => [k, typeof v === 'string' && !isDeviceRef(k) ? (tr) => tr(v) : v])));
      c.pwNext = r.value;
    }
    const pwNext = c.pwNext;
    if (pwNext) {
      const flags = passwordFlags(pwNext);
      if (!isDeepStrictEqual(flags, d.ipSecurity)) { if (flags) d.ipSecurity = flags; else delete d.ipSecurity; c.filled = true; }
      const before = currentPasswords(prj, d);
      if (!isDeepStrictEqual(pwNext, before)) c.filled = true;
      if ((pwNext.managementPassword ?? '') !== (before.managementPassword ?? '')) resetMediumConfig(d, 'managementPassword');
      if ((pwNext.authenticationCode ?? '') !== (before.authenticationCode ?? '')) resetMediumConfig(d, 'authenticationCode');
    }
  }
  function updateAssignedIp(c, assignedIp) {
    const { d } = c;
    if (assignedIp === undefined) return;
    if (!isIPv4(assignedIp)) throw new StoreError(400, 'Ungültige IPv4-Adresse für „{field}“ (z. B. 192.168.1.10).', {}, { field: (tr) => tr(N_('Zugewiesene IP-Adresse')) });
    if (d.ipConfig?.assign === 'Fixed') throw new StoreError(409, 'Bei fester IP-Adresse gibt es keine zugewiesene Adresse aus dem Gerät.', { code: 'ipFixed' });
    if (applyAssignedIp(d, assignedIp)) c.filled = true;
  }
  function checkIpConfig(d, ipConfig) {
    if (ipConfig === undefined) return { changed: false, next: null };
    const r = applyIpConfig(d.ipConfig, ipConfig);
    if (r.error) throw new StoreError(400, r.error.text, {}, Object.fromEntries(Object.entries(r.error.params).map(([k, v]) => [k, isDeviceRef(k) ? v : (tr) => tr(v)])));
    return { changed: !isDeepStrictEqual(r.config, d.ipConfig ?? { assign: 'Auto' }), next: r.config };
  }
  function fillProduct(prj, c, { item, productRef }) {
    const { d } = c;
    if (item !== undefined && item !== null && !d.product) {
      const entry = d.pid ? readIndex(prj).find((e) => e.id === d.pid) : null;
      if (!entry) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
      const it = (entry.items ?? []).find((x) => x.id === item);
      if (it && d.appId && it.appId && it.appId !== d.appId) throw new StoreError(409, 'Das Produkt gehört zu einer anderen Applikation als das Gerät.');
      d.product = catalogProduct(prj, entry, item);
      c.filled = true;
    } else if (typeof productRef === 'string' && !d.product && d.pid && d.appId) {
      const raw = readIndex(prj).find((e) => e.id === d.pid);
      if (!raw) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
      d.product = hardwareProduct(prj, raw, d.appId, productRef);
      c.filled = true;
    }
  }
  function checkDeviceName(prj, d, name, hadProduct) {
    let n = name === '' ? '' : checkName(name, false);
    if (n === '' && !d.product?.text) throw new StoreError(400, 'Name fehlt.');
    if (n === undefined && !hadProduct && d.product?.text && d.name) {
      const raw = d.pid ? readIndex(prj).find((e) => e.id === d.pid) : null;
      const appName = d.appId ? raw?.apps?.find((a) => a.id === d.appId)?.name : undefined;
      if (d.name === (appName || d.appId)) n = '';
    }
    return n;
  }
  function resolveAddress(prj, p, d, address, line) {
    let addr = checkAddress(address);
    const noPa = hasNoAddress(prj, d.pid, d.product?.productRefId);
    if (noPa && address !== undefined && address !== null && address !== '' && address !== d.address) throw new StoreError(400, 'Dieses Produkt hat keine physikalische Adresse.');
    let park = (d.address ? lineOf(d.address) : d.parkedOn) ?? null;
    const oldLine = park;
    let notice = null;
    if (line !== undefined) {
      if (address !== undefined && address !== null) throw new StoreError(400, 'Entweder Adresse oder Linie angeben.');
      if (line === null || line === '') addr = null;
      else {
        const ln = checkLineTarget(line);
        if (!findLine(p.topology, ln)) throw new StoreError(404, 'Linie {line} gibt es nicht.', {}, { line: ln });
        if (address === null) { addr = null; park = ln; }
        else {
          addr = lineOf(d.address) === ln ? d.address : addressOnLine(prj, p, d, ln, d.id, oldLine === ln);
          if (!addr) throw new StoreError(409, 'Linie {line} hat keine freie Teilnehmeradresse.', { code: 'lineFull' }, { line: ln });
          if (addr !== d.address && addr.endsWith('.0') && (notice = takenNotice(p, addr, ln, d.id))) { addr = null; park = ln; }
        }
      }
    }
    if (noPa && addr && addr !== d.address) { park = line ? checkLineTarget(line) : park; addr = null; }
    return { addr, park, oldLine, notice };
  }
  function applyTexts(prj, d, { n, text, cm, hints, st }) {
    if (n !== undefined && n !== (d.name ?? '') && d.loaded?.config && ipCapable(prj, d) && toolIpConfig(prj, d)) resetMediumConfig(d, 'deviceName');
    if (n !== undefined) d.name = n;
    if (text === '') delete d.description;
    else if (text !== undefined) d.description = text;
    if (cm !== undefined) d.comment = cm;
    if (hints !== undefined) d.installationHints = hints;
    if (st === COMPLETION_DEFAULT) delete d.status;
    else if (st !== undefined) d.status = st;
  }
  function resetForAddress(p, d, addr, oldLine, newLine) {
    if (addr !== undefined && (addr ?? null) !== (d.address ?? null)) resetLoaded(d, 'address');
    const renumber = tunnelNumbersMandatory(p.etsSchema);
    const hadAddress = !!d.address;
    if (addr !== undefined && !renumber && retargetTunnels(d, oldLine, newLine)) { resetMediumConfig(d, 'lineChange'); d.modified = now(); }
    return { renumber, hadAddress };
  }
  function applyAddress(p, d, { addr, park, oldLine, newLine, renumber, hadAddress }) {
    if (addr !== undefined) delete d.parkedOn;
    if (addr === null) { delete d.address; if (park) d.parkedOn = park; }
    else if (addr !== undefined) d.address = addr;
    if (addr !== undefined && renumber) {
      const r = moveTunnels(p.devices, [{ dv: d, oldLine, newLine, gainedAddress: !hadAddress }], p.etsSchema);
      if (r.error) throw new StoreError(409, r.error.text, { code: 'tunnelLineFull' }, r.error.params);
      if (r.changed.length) { resetMediumConfig(d, 'lineChange'); d.modified = now(); }
    }
  }
  function applyPlacement(p, d, { segNew, newLine, oldLine, sp, spaceMove, renumber }) {
    if (segNew !== undefined) {
      if ((segNew ?? null) !== (d.segment ?? null)) d.modified = now();
      if (segNew) d.segment = segNew; else delete d.segment;
    } else if (newLine !== oldLine) delete d.segment;
    if (sp === null) delete d.space;
    else if (sp !== undefined) d.space = sp;
    if (sp && !deviceLine(d)) d.parkedOn = lineForDevice(p.topology, p.buildings, sp);
    if (spaceMove) {
      if (!renumber && retargetTunnels(d, oldLine, spaceMove)) resetMediumConfig(d, 'lineChange');
      if (spaceMove !== oldLine) delete d.segment;
      d.parkedOn = spaceMove;
    }
  }
  function updateDevice(prj, dev, { name, address, description, index, line, space, comment, installationHints, status, serialNumber, item, productRef, ipConfig, secureCommissioning, secureTunneling, ipSecurity, assignedIp, segment, unicastBroadcastBlocking, rfRetransmitter } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const c = { p, d, filled: false, keyChange: null, pwNext: null, activated: false };
    updateSecureCommissioning(prj, c, secureCommissioning);
    updateSecureTunneling(prj, c, secureTunneling);
    updateBlocking(prj, c, unicastBroadcastBlocking);
    updateSerialNumber(prj, c, serialNumber);
    updateIpSecurity(prj, c, ipSecurity);
    updateAssignedIp(c, assignedIp);
    const hadProduct = !!d.product;
    const ip = checkIpConfig(d, ipConfig);
    fillProduct(prj, c, { item, productRef });
    updateRetransmitter(prj, c, rfRetransmitter);
    const n = checkDeviceName(prj, d, name, hadProduct);
    const { addr, park, oldLine, notice } = resolveAddress(prj, p, d, address, line);
    const newLine = addr === undefined ? oldLine : addr === null ? park : lineOf(addr);
    const segNew = checkDeviceSegment(p, newLine, segment);
    const segAfter = segNew !== undefined ? segNew : newLine === oldLine ? d.segment ?? null : null;
    if (newLine && (newLine !== oldLine || (segAfter ?? null) !== (d.segment ?? null))) checkMediumFits(prj, p, d, newLine, segAfter);
    if (addr) { assertFreeAddress(p, addr, d.id, oldLine === newLine); ensureLine(p.topology, lineOf(addr)); }
    const text = checkText(description);
    const sp = checkDeviceSpace(p, space);
    const spaceMove = sp && !d.address && addr === undefined && line === undefined ? spaceLine(p.topology, p.buildings, sp) : null;
    checkIndex(index, p.devices.length - 1);
    const cm = checkComment(comment);
    const hints = checkComment(installationHints);
    const st = checkStatus(status);
    applyTexts(prj, d, { n, text, cm, hints, st });
    const { renumber, hadAddress } = resetForAddress(p, d, addr, oldLine, newLine);
    if (ip.changed) { d.ipConfig = ip.next; resetMediumConfig(d, 'ipConfig'); }
    if (ip.changed || c.filled || n !== undefined || addr !== undefined || text !== undefined || sp !== undefined || cm !== undefined || hints !== undefined || st !== undefined) d.modified = now();
    const placeBefore = `${d.address ?? ''}|${d.segment ?? ''}`;
    const gasBefore = gasAffected(prj, p, d);
    fastAckAround(prj, p, [d], () => {
      applyAddress(p, d, { addr, park, oldLine, newLine, renumber, hadAddress });
      applyPlacement(p, d, { segNew, newLine, oldLine, sp, spaceMove, renumber });
    });
    const moved = placeBefore !== `${d.address ?? ''}|${d.segment ?? ''}`;
    if (c.pwNext) writePasswordOverrides(prj, d, c.pwNext, p);
    if (c.keyChange === 'on') newToolKey(prj, p, d);
    else if (c.keyChange === 'off') backboneAfterDeviceSecurity(prj, p, d);
    if (c.keyChange || moved) autoGroupKeys(prj, p, new Set([...gasBefore, ...gasAffected(prj, p, d)]));
    saveProject(p, { t });
    return notice ? { ...d, notice } : d;
  }

  function checkDeviceSpace(p, space) {
    if (space === undefined) return undefined;
    if (space === null || space === '') return null;
    const { space: s } = findSpaceOr404(p, space);
    if (!canHoldDevices(s.type)) throw new StoreError(400, 'In {where} können keine Geräte liegen – Raum, Treppenhaus, Flur oder Schaltschrank wählen.', {}, { where: (t) => typeIn(s.type, t) });
    return s.id;
  }

  function assertFreeAddress(p, addr, exceptId = null, sameLine = true) {
    if (isReservedAddress(addr) && p.devices.find((x) => x.id === exceptId)?.address !== addr) {
      throw new StoreError(409, 'Die physikalische Adresse {address} ist reserviert (der Editor nutzt sie für seine Routing-Verbindung).', { code: 'addressReserved' }, { address: addr });
    }
    const own = addressOwner(p.devices, addr, exceptId);
    if (own && !own.extra) throw new StoreError(409, 'Die physikalische Adresse {address} ist bereits vergeben (Gerät „{name}“).', { device: own.device.id }, { address: addr, name: deviceName(own.device), nameDevice: own.device.id });
    if (own) throw new StoreError(409, 'Die physikalische Adresse {address} ist bereits als Zusatzadresse von Gerät „{name}“ vergeben.', { device: own.device.id }, { address: addr, name: deviceName(own.device), nameDevice: own.device.id });
    const me = exceptId && sameLine ? p.devices.find((x) => x.id === exceptId) : null;
    for (const n of me?.additionalAddresses ?? []) {
      const extra = `${lineOf(addr)}.${n}`;
      const other = extra === addr ? { device: me } : addressOwner(p.devices, extra, exceptId);
      if (other) {
        throw new StoreError(409, 'Die Zusatzadresse {address} von Gerät „{name}“ ist bereits vergeben (Gerät „{other}“).', { device: other.device.id },
          { address: extra, name: deviceName(me), nameDevice: me.id, other: deviceName(other.device), otherDevice: other.device.id });
      }
    }
  }

  function duplicateDevice(prj, dev, { space, links, line, segment, project = null } = {}) {
    const p = project ?? readProject(prj);
    const d = findDevice(p, dev);
    let targetLine = null;
    if (line !== undefined && line !== null) {
      targetLine = checkLineTarget(line);
      if (!findLine(p.topology, targetLine)) throw new StoreError(400, 'Linie {line} gibt es nicht.', {}, { line: targetLine });
    }
    const sp = checkDeviceSpace(p, space);
    const state = d.appId ? readState(prj, d) : null;
    let coms = d.coms;
    if (coms === undefined && d.ets?.id && d.appId) {
      const raw = rawComs(rawExtras(prj).get(d.ets.id), d.appId);
      let model = null;
      if (!raw) model = loadDeviceModel(prj, d, { lang: 'de-DE', values: state?.values ?? {} });
      coms = raw ?? currentComs(prj, d, { model, values: model ? fullValues(model, state?.values ?? {}) : null });
    }
    const target = sp === undefined ? d.space : sp ?? undefined;
    const copy = deviceCopy(d, { id: '', created: now(), coms, line: lineForCopy(p.topology, p.buildings, d, target) });
    delete copy.created; copy.modified = now();
    if (sp === null) delete copy.space; else if (sp) copy.space = sp;
    if (targetLine) {
      let addr = hasNoAddress(prj, d.pid, d.product?.productRefId) ? null : addressOnLine(prj, p, copy, targetLine);
      if (addr && p.devices.some((x) => x.address === addr)) addr = null;
      if (addr) { delete copy.parkedOn; copy.address = addr; } else copy.parkedOn = targetLine;
    }
    if (segment !== undefined) {
      const seg = checkDeviceSegment(p, deviceLine(copy), segment);
      if (seg) copy.segment = seg; else delete copy.segment;
    } else if (d.segment && deviceLine(copy) === deviceLine(d)) copy.segment = d.segment;
    if (deviceLine(copy) !== deviceLine(d)) checkMediumFits(prj, p, copy, deviceLine(copy), copy.segment ?? null);
    if (links === true && d.links && Object.keys(d.links).length) copy.links = structuredClone(d.links);
    do copy.id = newId(); while (p.devices.some((x) => x.id === copy.id) || fs.existsSync(stateFile(prj, copy.id)));
    if (state) xmlStageValues(p, copy.id, { values: structuredClone(state.values ?? {}) });
    p.devices.splice(p.devices.indexOf(d) + 1, 0, copy);
    const base = copy.links ? deviceModels(prj, p) : null;
    if (copy.links) fastAckSlots(prj, p, { facts: (x, keys) => base.facts(x === copy ? d : x, keys) }, [...new Set(Object.values(copy.links).flat())].map((ga) => ({ device: copy.id, ga, add: true })));
    if (project) {
      if (state) {
        const { values: _v, valuesSchema: _s, savedAt: _a, changedAt: _c, ...view } = state;
        if (Object.keys(view).length) xmlStageView(project, copy.id, view);
      }
      return copy;
    }
    autoGroupKeys(prj, p, gasAffected(prj, p, copy));
    saveProject(p);
    ctx.cloneFacts?.(prj, d.id, copy.id);
    if (state) {
      const { values: _v, valuesSchema: _s, savedAt: _a, changedAt: _c, ...view } = state;
      if (Object.keys(view).length) writeView(prj, copy.id, view);
    }
    return copy;
  }
  function discardDeviceFiles(prj, dev) {
    try { ctx.dropFactsFiles?.(prj, dev); } catch { }
    const f = stateFile(prj, dev);
    ctx.historyTouchFile?.(prj, f, { loose: true });
    fs.rmSync(f, { force: true });
    fs.rmSync(f.replace(/\.json$/, '.bak.json'), { force: true });
  }

  function removeDevice(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const affected = gasAffected(prj, p, d);
    fastAckRelease(prj, p, [d]);
    p.devices = p.devices.filter((x) => x !== d);
    autoGroupKeys(prj, p, affected);
    saveProject(p);
    discardDeviceFiles(prj, dev);
    return {};
  }

  function getDeviceKoTree(prj, dev, { lang } = {}) {
    return koTreeOf(prj, findDevice(readProjectShared(prj), dev), { lang });
  }

  function getDeviceState(prj, dev, { project = null } = {}) {
    const read = () => xmlDeviceState(prj, findDevice(project ?? readProject(prj), dev));
    return unitOf(ctx, prj) ? read() : runInUnit(ctx, prj, read);
  }
  function getDeviceStateResident(prj, dev) {
    const read = () => {
      const d = findDevice(readProject(prj), dev);
      const model = () => { const t = d.pid && d.appId ? residentTemplate(prj, d.pid, d.appId) : null; if (!t) throw new ModelDeferred(); return t; };
      return xmlDeviceState(prj, d, model);
    };
    try { return unitOf(ctx, prj) ? read() : runInUnit(ctx, prj, read); } catch (e) { if (e instanceof ModelDeferred) return undefined; throw e; }
  }

  function settleActive(prj, d, oldValues, ko) {
    if (!ko.model && !ko.rekey) return;
    const saved = readState(prj, d)?.values ?? {};
    if (ko.model) activeFor(prj, d, saved, ko.model, { init: ko.init });
    else activeRekey(prj, d, oldValues ?? {}, saved);
  }
  const QUIET_MAX = 5000;
  const quietByPrj = new Map();
  onDropMemory((prj) => { quietByPrj.delete(prj); });
  function quietRefs(prj, d) {
    const stamp = d.pid && d.appId ? appStamp(prj, d.pid, d.appId) : null;
    if (!stamp) return null;
    if (!quietByPrj.has(prj)) quietByPrj.set(prj, new Map());
    const m = quietByPrj.get(prj);
    const key = `${d.pid}|${stamp}|${d.appId}`;
    if (!m.has(key)) m.set(key, new Set());
    return m.get(key);
  }
  function koRefsRelevant(prj, d, refs) {
    try {
      if (!refs?.length) return true;
      const tpl = d.pid && d.appId ? localizedTemplate(prj, d.pid, d.appId) : null;
      if (!tpl) return true;
      const mem = ctx.koTable;
      if (!mem.deps.has(tpl)) mem.deps.set(tpl, comRelevantRefs(tpl));
      const deps = mem.deps.get(tpl);
      if (!deps) return true;
      return refs.some((r) => { const key = resolveModelKey(tpl.params, r); return key !== undefined ? comRelevantKey(deps, key) : !deps.known || comRelevantKey(deps, r); });
    } catch { return true; }
  }
  function activeComsChanged(prj, d, oldValues, newValues, { out = null } = {}) {
    const mem = ctx.koTable;
    try {
      const o = oldValues ?? {};
      const n = newValues ?? {};
      const diff = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((k) => o[k] !== n[k]);
      const untouched = () => {
        if (ctx.koStats) ctx.koStats.skipped += 1;
        if (out) out.rekey = true;
        else activeRekey(prj, d, oldValues ?? {}, newValues ?? {});
        return false;
      };
      const quiet = quietRefs(prj, d);
      if (quiet && diff.length && diff.every((k) => quiet.has(k))) return untouched();
      const tpl = d.pid && d.appId ? localizedTemplate(prj, d.pid, d.appId) : null;
      const depsOf = (t) => { if (!mem.deps.has(t)) mem.deps.set(t, comRelevantRefs(t)); return mem.deps.get(t); };
      const deps = tpl ? depsOf(tpl) : null;
      if (deps && !diff.some((k) => comRelevantKey(deps, k))) {
        if (quiet && quiet.size + diff.length <= QUIET_MAX) for (const k of diff) quiet.add(k);
        return untouched();
      }
      const modelOf = (values) => {
        if (!tpl || !deps || deps.known) return loadDeviceModel(prj, d, { values });
        let m = mem.model.get(tpl);
        if (!m) { m = instanceModelFor(tpl, {}); mem.model.set(tpl, m); }
        return m;
      };
      let lastModel = null;
      const keyOf = (values) => {
        const m = modelOf(values);
        lastModel = m;
        if (!m) return null;
        if (ctx.koStats) ctx.koStats.evaluated += 1;
        return crypto.createHash('sha1').update(activeComRefsKey(m, restoreOverlay(m, values, sharedInitialValues(m)))).digest('hex');
      };
      const listed = activeOf(prj, d, oldValues ?? {});
      const before = listed ? listed.refsKey : keyOf(oldValues);
      const after = keyOf(newValues);
      if (after !== null && lastModel) {
        if (out) Object.assign(out, { model: lastModel, init: sharedInitialValues(lastModel) });
        else { try { storeActive(prj, d, newValues ?? {}, lastModel, { init: sharedInitialValues(lastModel), refsKey: after }); } catch { } }
      }
      return before === null || after === null || before !== after;
    } catch (e) {
      if (!mem.warned) { mem.warned = true; console.warn(`KO table check failed, reloading the group objects: ${e?.message ?? e}`); }
      return true;
    }
  }

  function stepsFor(prj, d, values, history, gone) {
    try {
      if (gone.length) throw new Error('zusammen mit entfernten Verknüpfungen');
      return stepsOf(history, values, d.appId);
    } catch (e) {
      console.warn(`Projekt ${prj}, Gerät ${d.id}: Bedienungen eines Speicherns nicht trennbar (${e.message}) – ein gemeinsamer Rückgängig-Schritt.`);
      return { plain: true };
    }
  }

  function putDeviceState(prj, dev, state, { appId, base, unlink, history } = {}) {
    if (unlink !== undefined && (!Array.isArray(unlink) || unlink.length > 5000)) throw new StoreError(400, 'Ungültige Liste der Kommunikationsobjekte.');
    for (const k of unlink ?? []) checkComKey(k);
    const p0 = readProject(prj);
    const d = findDevice(p0, dev);
    if (appId && d.appId !== appId) throw new StoreError(409, 'Das Gerät verwendet inzwischen eine andere Applikation – bitte die Ansicht neu laden. Dieser Stand wurde nicht gespeichert.');
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new StoreError(400, 'Ungültiger Gerätezustand.');
    const old = readState(prj, d);
    const changed = old ? !sameValues(old.values, state.values) : Object.keys(state.values ?? {}).length > 0;
    if (base !== undefined && (old?.changedAt ?? 'none') !== (base || 'none')) {
      throw new StoreError(409, 'Der Stand wurde inzwischen an anderer Stelle geändert – bitte neu laden. Dieser Stand wurde nicht gespeichert.', { code: 'stale' });
    }
    const { values: _v, valuesSchema: _vs, changedAt: _ca, savedAt: _sa, restoredFromBackup: _rb, valuesStamp: _vt, ...view } = state;
    const gone = [...new Set(unlink ?? [])].filter((k) => d.links?.[k]?.length);
    const at = nextAt(old?.savedAt, old?.changedAt);
    let loaded = d.loaded;
    const writes = changed || gone.length > 0;
    const ko = {};
    if (writes) {
      const p = p0;
      const pd = d;
      if (gone.length) {
        const freed = [...new Set(gone.flatMap((k) => pd.links[k]))];
        unlinkComs(pd, gone);
        resetLoaded(pd, 'groups');
        fastAckSlots(prj, p, deviceModels(prj, p), freed.map((ga) => ({ device: pd.id, ga })));
        autoGroupKeys(prj, p, freed);
      }
      if (changed && pd.loaded?.parameters && parAffected(prj, pd, changedKeys(old?.values, state.values))) resetLoaded(pd, 'parameters');
      if (changed) { if (pd.loaded?.groups && activeComsChanged(prj, pd, old?.values, state.values, { out: ko })) resetLoaded(pd, 'groups'); xmlStageValues(p, pd.id, { values: state.values ?? {}, changedAt: at, ...(history !== undefined && { steps: stepsFor(prj, pd, state.values, history, gone) }) }); }
      xmlStageView(p, dev, view, { savedAt: at, strict: true });
      saveProject(p);
      loaded = pd.loaded;
      if (changed) { try { settleActive(prj, pd, old?.values, ko); } catch { } }
    } else writeView(prj, dev, view, { savedAt: at });
    if ((changed || (view.lang ?? null) !== (old?.lang ?? null))) ctx.refreshFacts?.(prj, [dev]);
    const now1 = writes ? readProjectShared(prj).devices.find((x) => x.id === dev) : d;
    return { ...view, values: changed ? (state.values ?? {}) : (old?.values ?? {}), valuesSchema: VALUES_SCHEMA, savedAt: at, ...((changed ? at : old?.changedAt) && { changedAt: changed ? at : old.changedAt }),
      loaded: { ...(now1?.loaded ?? loaded ?? {}) }, ...(unlink !== undefined ? { links: now1?.links ?? {}, removed: gone } : {}) };
  }

  function currentComs(prj, d, { model = null, values = null } = {}) {
    if (d.coms !== undefined) return d.coms;
    if (!d.ets?.id || !d.appId) return {};
    const x = rawExtras(prj).get(d.ets.id);
    const direct = rawComs(x, d.appId);
    if (direct) return direct;
    if (!model) return {};
    const oldPid = pidOfApp(prj, x.appId, d.pid);
    const oldModel = oldPid ? loadDeviceModel(prj, { pid: oldPid, appId: x.appId }, { values: {} }) : null;
    return moveComSettings(rawComSettings(x), { oldAppId: x.appId, oldModel, newModel: model, newValues: values ?? fullValues(model, {}) }).nextComs;
  }

  function ownComs(prj, p, d) {
    if (d.coms !== undefined) return d.coms;
    const raw = d.ets?.id ? rawComs(rawExtras(prj).get(d.ets.id), d.appId) : {};
    let model = null;
    let values = null;
    if (!raw) {
      const own = readState(prj, d)?.values ?? {};
      model = loadDeviceModel(prj, d, { lang: 'de-DE', values: own });
      values = model ? fullValues(model, own) : null;
    }
    return raw ?? currentComs(prj, d, { model, values });
  }

  function updateDeviceCom(prj, dev, ref, body) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (typeof ref !== 'string' || !COM_KEY_RE.test(ref)) throw new StoreError(400, 'Ungültiges Kommunikationsobjekt.');
    const app = d.appId ? deviceModels(prj, p)(d)?.model ?? null : null;
    const comId = resolveModelKey(app?.coms, `${d.appId}_${ref}`);
    const co = app?.coms?.[comId];
    if (!co) throw new StoreError(404, 'Kommunikationsobjekt nicht gefunden.');
    const key = comRef(d.appId, comId);
    const dptList = typeof body?.dpt === 'string' ? listDpts(prj) : null;
    const dpts = dptList ? new Set(dptList.map((x) => x.id)) : null;
    const cur = ownComs(prj, p, d);
    const { patch, error, params, code } = checkComPatch(body, { dpts, com: co, dptBits: dptList && new Map(dptList.map((x) => [x.id, x.bits])), own: cur[key]?.dpt });
    if (error) throw new StoreError(code === 'dptSize' ? 409 : 400, error, code ? { code } : {}, params ?? null);
    const next = { ...cur };
    const s = applyComPatch(cur[key], patch, co);
    if (s) next[key] = s;
    else delete next[key];
    if (Object.keys(next).length || d.ets?.id) d.coms = next;
    else delete d.coms;
    const comm = (x) => JSON.stringify([x?.priority ?? null, x?.flags ?? null]);
    if (comm(cur[key]) !== comm(s)) {
      resetLoaded(d, 'groups');
      fastAckSlots(prj, p, deviceModels(prj, p), Object.entries(d.links ?? {}).filter(([k]) => ref === k || ref.startsWith(`${k}_`)).flatMap(([, l]) => l).map((ga) => ({ device: d.id, ga })));
    }
    d.modified = now();
    saveProject(p);
    return { coms: d.coms ?? {} };
  }

  function updateDeviceTunnel(prj, dev, index, body) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    requireTunnelOrder(p, d);
    const list = tunnelsOf(d);
    const i = /^\d{1,3}$/.test(String(index)) ? +index : -1;
    if (i < 0 || i >= list.length) throw new StoreError(404, 'Tunnel nicht gefunden.');
    const { patch, error, params } = checkTunnelPatch(body, { nameMax: NAME_MAX, textMax: TEXT_MAX });
    if (error) throw new StoreError(400, error, {}, params ?? null);
    const cur = list[i];
    if (patch.password !== undefined) requireSchemaFeature(p, 'secure');
    if (patch.password !== undefined && !tunnelPasswordShown({ ...d, tunnels: list }, cur, appSecure(prj, d))) {
      throw new StoreError(409, N_('Dieser Tunnel hat kein Passwort – Secure Tunneling ist am Gerät nicht aktiv.'), { code: 'tunnelPassword' });
    }
    if (patch.auto) {
      delete patch.auto;
      if (cur.address === undefined) {
        const r = autoTunnelAddress(p.devices, d);
        if (r.conflict) throw new StoreError(409, r.conflict.text, r.conflict.device ? { device: r.conflict.device } : {}, r.conflict.params);
        patch.address = r.number;
      }
    }
    if (patch.address !== undefined && patch.address !== null && patch.address !== (cur.address ?? null)) {
      const c = tunnelConflict(p.devices, d, i, patch.address);
      if (c) throw new StoreError(409, c.text, c.device ? { device: c.device } : {}, c.params);
    }
    const password = patch.password;
    const pwChanged = password !== undefined && password !== tunnelPasswordOf(prj, p, d, cur);
    if (pwChanged) writeTunnelPassword(prj, d, cur, password, p);
    delete patch.password;
    const next = applyTunnelPatch(cur, password !== undefined ? { ...patch, password: true } : patch);
    if (!pwChanged && JSON.stringify(next) === JSON.stringify(cur) && Array.isArray(d.tunnels)) return { tunnels: d.tunnels, loaded: { ...d.loaded } };
    d.tunnels = list.map((x, k) => (k === i ? next : x));
    syncTunnelFields(d);
    if ((next.address ?? null) !== (cur.address ?? null)) resetMediumConfig(d, 'tunnelAddress');
    if (pwChanged) resetMediumConfig(d, 'tunnelPassword');
    d.modified = now();
    saveProject(p);
    return { tunnels: d.tunnels, loaded: { ...d.loaded } };
  }

  function updateTunnelGroups(prj, dev, index, body) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    requireTunnelOrder(p, d);
    const list = tunnelsOf(d);
    const i = /^\d{1,3}$/.test(String(index)) ? +index : -1;
    if (i < 0 || i >= list.length) throw new StoreError(404, 'Tunnel nicht gefunden.');
    const ids = (v) => {
      if (v === undefined) return [];
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !isId(x))) throw new StoreError(400, N_('Ungültige Angaben.'));
      return [...new Set(v)];
    };
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'add' && k !== 'remove')) throw new StoreError(400, N_('Ungültige Angaben.'));
    const add = ids(body.add);
    const remove = ids(body.remove);
    if (p.etsSchema !== undefined && p.etsSchema !== null && !etsCaps(p.etsSchema).busInterfaces) {
      throw new StoreError(409, N_('Verknüpfungen von Tunneln mit Gruppenadressen gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.'), { code: 'schemaBusInterface', schema: 14 }, { schema: 14 });
    }
    const cur = list[i];
    if (cur.bus === undefined) throw new StoreError(409, N_('Dieser Tunnel hat keine Busschnittstelle.'), { code: 'tunnelBus' });
    const known = new Set();
    walkGa(p.groupAddresses, (g, level) => { if (level === 'ga') known.add(g.id); });
    for (const g of add) if (!known.has(g)) throw new StoreError(404, 'Gruppenadresse nicht gefunden.');
    const groups = (cur.groups ?? []).filter((g) => !remove.includes(g));
    for (const g of add) if (!groups.includes(g)) groups.push(g);
    if (groups.length === (cur.groups ?? []).length && groups.every((g, k) => g === cur.groups[k])) return { tunnels: list };
    const next = { ...cur };
    if (groups.length) next.groups = groups; else delete next.groups;
    d.tunnels = list.map((x, k) => (k === i ? next : x));
    syncTunnelFields(d);
    d.modified = now();
    saveProject(p);
    return { tunnels: d.tunnels };
  }

  return { addDevice, startLangOf, getDeviceStateResident, tunnelsForApp, warmTunnelSlots, catalogHardware, activeComsChanged, koRefsRelevant, checkDeviceSpace, currentComs, discardDeviceFiles, duplicateDevice, findDevice, getDevice, getDeviceState, getDeviceKoTree, listDevices, ownComs, putDeviceState, removeDevice, updateDevice, updateDeviceCom, updateDeviceTunnel, updateTunnelGroups, applySecureTunneling, withoutImage };
}
