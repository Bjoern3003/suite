
import fs from 'node:fs';
import path from 'node:path';
import { apduRecord, etsApduFields, normalizeApdu } from '../../../../shared/core/apdu.js';
import { effectiveCharset, isCharset } from '../../../../shared/core/charset.js';
import { appLabel, expectedApp, sameApp } from '../../../../shared/core/device-app.js';
import { deviceName } from '../../../../shared/core/device-label.js';
import { addLink, gaOf, gaStyleOf } from '../../../../shared/core/group-addresses.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { isMulticastAddress } from '../../../../shared/core/backbone-security.js';
import { initialValues } from '../../../../shared/core/logic.js';
import { reconstructMode } from '../../../../shared/core/memory.js';
import { hardware2ProgramOf, hardwareCouplerCapabilities, hardwareHasAp2, hardwareNoDownloadWithoutPlugin, hardwareFlagsOfProduct, hardwareOf } from '../../../../shared/core/meta.js';
import { LOADED_FLAGS } from '../../../../shared/core/project-info.js';
import { comKeyByNumber, decodeImageTables, validImage } from '../../../../shared/core/reconstruct-memory.js';
import { readModel, reconstructInstances, templateHasCalcs } from '../../../../shared/core/reconstruct-instances.js';
import { runDerived } from '../../../../shared/core/calc/plan.js';
import { usedAddresses, deviceSegment } from '../../../../shared/core/topology.js';
import { segmentDeviceNumbers } from '../../../core/da-filter-table.js';
import { groupObjectsOfVisible, memoVisible, visibleOfActive } from '../../../core/device-tables.js';
import { catalogItemOf } from '../../../core/rf-path.js';
import { fullValues, hiddenLinks, visibleComs } from '../../../../shared/core/upgrade.js';
import { ensureGroupAddresses, gaIndex, linkPlan } from '../../../core/reconstruct-groups.js';
import { afterSave, isId, newId, RENAMED, StoreError } from './base.js';
import { KEEP, resetLoaded } from './checks.js';
import { secureCommissioningLocked } from '../../../../shared/core/device-security.js';
import { isIPv4 } from '../../../../shared/core/ip-config.js';
import { busAccessKey } from '../../../../shared/core/bus-access.js';
import { late } from './ctx.js';
import { readJson } from './io.js';
import { createServerCalc, calcOptionsFor, reconstructWithCalcs } from '../../calc-vm.js';
import { instanceModelFor } from './derive.js';

export function createProgramming(ctx) {
  const serverCalc = createServerCalc(calcOptionsFor(ctx.calcSpawn));
  const { publicIndex, comFacts, fastAckSlots, getCatalogEntry, historyProgrammed, autoGroupKeys, boxOf, checkpoint, deviceModels, dirOf, findDevice, getProduct, loadDeviceModel, localizedTemplate, planLinks, putDeviceState, rawInfo, readProject, readProjectShared, readState, saveProject, stateFile, withCertificates, ipSecureFacts, proxyFacts, activeEnsure, activeFor } = late(ctx, 'activeEnsure', 'activeFor', 'comFacts', 'fastAckSlots', 'getCatalogEntry', 'historyProgrammed', 'autoGroupKeys', 'boxOf', 'checkpoint', 'deviceModels', 'dirOf', 'findDevice', 'getProduct', 'loadDeviceModel', 'localizedTemplate', 'planLinks', 'putDeviceState', 'rawInfo', 'readProject', 'readProjectShared', 'readState', 'saveProject', 'stateFile', 'withCertificates', 'ipSecureFacts', 'proxyFacts', 'publicIndex');

  function memoryTarget(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (!d.appId) throw new StoreError(409, N_('Das Gerät hat keine Applikation – es gibt keinen Speicher zu lesen.'));
    if (!d.address) throw new StoreError(409, N_('Das Gerät hat keine physikalische Adresse.'));
    const st = readJson(stateFile(prj, dev), boxOf(prj)) ?? {};
    const tpl = localizedTemplate(prj, d.pid, d.appId, st.lang);
    const values = tpl ? readState(prj, d, () => localizedTemplate(prj, d.pid, d.appId))?.values ?? {} : {};
    const model = tpl ? readModel(tpl, values, { inst: instanceModelFor }) : null;
    if (!model) throw new StoreError(404, 'Applikation nicht im Produkt.');
    return { address: d.address, model };
  }

  function infoTarget(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (!d.address) throw new StoreError(409, N_('Das Gerät hat keine physikalische Adresse.'));
    let model = null;
    if (d.appId) {
      try { model = loadDeviceModel(prj, d, { lang: (readJson(stateFile(prj, dev), boxOf(prj)) ?? {}).lang }); } catch { model = null; }
    }
    const describe = {
      name: deviceName(d), appId: d.appId ?? null, appName: model?.name ?? '', manufacturerId: d.product?.manufacturerId ?? null, manufacturer: d.product?.manufacturer ?? '',
      orderNumber: d.product?.orderNumber ?? '', reconstructable: model ? reconstructMode(model) : null,
    };
    const projectGroups = () => {
      const tree = p.groupAddresses;
      const byId = new Map([...gaIndex(tree)].map(([n, v]) => [v.id, n]));
      const numberOf = (com) => Object.values(model?.coms ?? {}).find((c) => c.oid === `${d.appId}_${com}`)?.number;
      const links = [];
      for (const [com, list] of Object.entries(d.links ?? {})) {
        const asap = numberOf(com);
        const gas = (Array.isArray(list) ? list : []).map((id) => byId.get(id)).filter((n) => Number.isInteger(n));
        if (Number.isInteger(asap) && gas.length) links.push({ asap, gas });
      }
      const index = gaIndex(tree);
      let modelOf = null;
      return {
        style: gaStyleOf(tree), links,
        gaName: (n) => index.get(n)?.node.name ?? '',
        koName: (asap) => {
          const c = Object.values(model?.coms ?? {}).find((x) => x.number === asap && typeof x.oid === 'string' && x.oid.startsWith(`${d.appId}_`));
          if (!c) return String(asap);
          try { return comFacts(modelOf ??= deviceModels(prj, p), d, c.oid.slice(d.appId.length + 1)).label; } catch { return `${asap}: ${c.text ?? ''}`.trim(); }
        },
      };
    };
    return { address: d.address, model, describe, projectGroups: model ? projectGroups : null };
  }

  function programInputs(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const st = readState(prj, d);
    let model = null;
    if (d.appId) model = loadDeviceModel(prj, d, { lang: st?.lang, values: st?.values ?? {} });
    let maskText = model?.mask ?? null;
    let masterXml = null;
    const product = d.pid ? getProduct(prj, d.pid) : null;
    if (!maskText && product) maskText = product.apps?.[0]?.mask ?? null;
    try {
      const e = product?.zip.getEntries().find((x) => /(^|\/)knx_master\.xml$/i.test(x.entryName));
      const text = e ? e.getData().toString('utf8') : null;
      if (text && text.includes('HawkConfigurationData')) masterXml = text;
    } catch { masterXml = null; }
    let hasAp2 = null;
    let hw = null;
    try { if (product && d.appId) { hw = hardwareOf(product.zip); hasAp2 = hardwareHasAp2(product.zip, d.appId, hw); } } catch { hasAp2 = null; }
    const rfEntries = new Map();
    let ap2 = null;
    if (hasAp2 === true) {
      try { ap2 = ap2Of(prj, product, d, hw, st?.lang); } catch { ap2 = { appId: null, unavailable: true }; }
    }
    let segmentCoupler = null;
    try { const caps = product && d.appId ? hardwareCouplerCapabilities(product.zip, d.appId, hw ?? undefined) : null; segmentCoupler = caps ? caps.includes('SegmentCoupler') : null; } catch { segmentCoupler = null; }
    let downloadPlugin = model?.downloadPlugin === true;
    try { if (!downloadPlugin && product && d.appId) downloadPlugin = hardwareNoDownloadWithoutPlugin(product.zip, d.appId, hw ?? undefined); } catch { }
    let applicationNotLoadable = false;
    let ipEnabled = false;
    try { const f = product && d.product?.productRefId ? hardwareFlagsOfProduct(product.zip, d.product.productRefId, hw ?? undefined) : null; applicationNotLoadable = f ? !f.downloadApplicationProgram || (!f.hasApplicationProgram && !d.appId) : false; ipEnabled = f?.ipEnabled === true; } catch { }
    const proxy = proxyFacts?.(prj, p, d) ?? { proxy: false, entries: [] };
    const init = model ? initialValues(model) : null;
    const values = model ? { ...init, ...(st?.values ?? {}) } : null;
    const active = model ? activeFor(prj, d, st?.values ?? {}, model, { init, values }) : null;
    const visible = model ? memoVisible(() => (active ? visibleOfActive(active.coms) : visibleComs(model, values))) : null;
    return {
      id: d.id, address: d.address ?? null, name: deviceName(d), serialNumber: d.serialNumber ?? null, loaded: { ...(d.loaded ?? {}) }, model, maskText, masterXml, schema: p.etsSchema ?? null,
      device: { id: d.id, serialNumber: d.serialNumber ?? null, appId: d.appId ?? null, address: d.address ?? null, segment: d.segment ?? null, links: d.links ?? {}, coms: d.coms ?? {}, hasAp2, ...(ap2 ? { ap2 } : {}), segmentCoupler, downloadPlugin, ...(applicationNotLoadable ? { applicationNotLoadable } : {}), ipConfig: d.ipConfig ?? null, secureCommissioning: d.secureCommissioning === true, securityProxy: proxy.proxy, unicastBroadcastBlocking: d.unicastBroadcastBlocking ?? 'auto', tunnels: d.tunnels ?? [], name: d.name ?? null, productText: d.product?.text ?? null, ...(ipEnabled ? { ipEnabled } : {}) },
      ipMulticast: p.ipMulticast ?? null, tree: p.groupAddresses,
      values, visible, charset: model ? effectiveCharset(model, { project: p }).charset : null,
      projectDevices: p.devices.map((x) => ({ id: x.id, serial: x.serialNumber ?? null })),
      filterProject: { devices: p.devices, groupAddresses: p.groupAddresses, topology: p.topology, etsSchema: p.etsSchema },
      rfCatalog: (x) => { if (!x?.pid) return null; if (!rfEntries.has(x.pid)) rfEntries.set(x.pid, getCatalogEntry(prj, x.pid)); const e = rfEntries.get(x.pid); return e ? catalogItemOf([e], x) : null; },
      rfSendKeys: (x) => {
        try {
          if (!(x?.appId && x.pid)) return null;
          const e = activeEnsure(prj, x);
          if (!e) return null;
          return new Set(groupObjectsOfVisible({ device: x, appId: x.appId, visible: visibleOfActive(e.coms) }).filter((o) => o.flags?.t).map((o) => o.com));
        } catch { return null; }
      },
      downloadCounter: Number.isInteger(d.downloadCounter) ? d.downloadCounter : null,
      secure: { certificate: Boolean(d.serialNumber) && (withCertificates(prj, p).deviceCertificates ?? []).some((c) => c.serialNumber === d.serialNumber), toolKeyLoaded: secureCommissioningLocked(d),
        ip: ipSecureFacts?.(prj, p, d) ?? undefined, proxy: { entries: proxy.entries.map(({ ga, settings }) => ({ ga, settings })) } },
    };
  }

  function ap2Of(prj, product, d, hw, lang) {
    const hp = hardware2ProgramOf(product.zip, { h2pId: d.product?.hardware2ProgramRefId ?? null, appId: d.appId }, hw ?? undefined);
    let missing = null;
    for (const id of hp?.appIds ?? []) {
      if (id === d.appId) continue;
      let model = null;
      try {
        const pid = product.apps?.some((a) => a.id === id) ? d.pid : (publicIndex(prj) ?? []).find((e) => (e.apps ?? []).some((a) => a.id === id))?.id ?? null;
        model = pid ? loadDeviceModel(prj, { pid, appId: id }, { lang, values: {} }) : null;
      } catch { model = null; }
      if (!model) { missing ??= id; continue; }
      if (model.programType === 'PeiProgram') return { appId: id, model };
    }
    return missing ? { appId: missing, unavailable: true } : null;
  }

  function getImage(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (d.written && d.image === undefined) return null;
    if (d.image !== undefined) return d.image && (d.image.checkSums || d.image.loadedImage) ? { checkSums: d.image.checkSums ?? null, loadedImage: d.image.loadedImage ?? null } : null;
    const raw = d.ets?.id ? rawInfo(prj)?.devices.get(d.ets.id)?.image : null;
    return raw ? { ...raw } : null;
  }

  function setLoaded(prj, dev, { set = [], clear = [], lastDownload, serial, image, downloadCounter, ip } = {}) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const keys = new Set(LOADED_FLAGS.map((f) => f.key));
    d.loaded = { ...(d.loaded && typeof d.loaded === 'object' ? d.loaded : {}) };
    for (const k of clear) if (keys.has(k)) delete d.loaded[k];
    for (const k of set) if (keys.has(k)) d.loaded[k] = true;
    if (typeof lastDownload === 'string' && Number.isFinite(Date.parse(lastDownload))) d.lastDownload = new Date(lastDownload).toISOString();
    if (typeof serial === 'string' && /^[0-9A-Fa-f]{12}$/.test(serial)) d.serialNumber = serial.toUpperCase();
    if (Number.isInteger(downloadCounter) && downloadCounter >= 0) d.downloadCounter = downloadCounter;
    else if (downloadCounter === null) d.downloadCounter = null;
    applyAssignedIp(d, ip);
    if (image === null) d.image = { checkSums: null, loadedImage: null };
    else if (image) d.image = { checkSums: String(image.checkSums ?? '') || null, loadedImage: String(image.loadedImage ?? '') || null };
    if (d.written && d.image === undefined) d.image = { checkSums: null, loadedImage: null };
    delete d.written;
    if (isId(dev)) fs.rmSync(path.join(dirOf(prj), 'written', dev + '.json'), { force: true });
    saveProject(p, { touch: false });
    historyProgrammed(prj);
    return { loaded: { ...(d.loaded ?? {}) }, lastDownload: d.lastDownload ?? null, serialNumber: d.serialNumber ?? null };
  }

  function applyAssignedIp(d, ip) {
    if (!isIPv4(ip) || d.ipConfig?.assign === 'Fixed' || d.ipConfig?.ip === ip) return false;
    d.ipConfig = { assign: 'Auto', ...(d.ipConfig ?? {}), ip };
    return true;
  }

  function backboneAddresses(prj) {
    try {
      return new Set([...usedAddresses(readProject(prj).devices ?? [], '0.0').keys()].filter((n) => Number.isInteger(n) && n >= 1 && n <= 255));
    } catch { return new Set(); }
  }

  function backboneConnection(prj) {
    try { return busAccessKey(readProject(prj).backboneBusAccess); } catch { return null; }
  }

  function backboneMulticast(prj) {
    try { const m = readProject(prj).ipMulticast; return isMulticastAddress(m) ? m : null; } catch { return null; }
  }

  function couplerCapsOf(prj, d, memo) {
    let e = memo.get(d.pid);
    if (!e) { const product = getProduct(prj, d.pid); e = { product, hw: product ? hardwareOf(product.zip) : null }; memo.set(d.pid, e); }
    return e.product ? hardwareCouplerCapabilities(e.product.zip, d.appId, e.hw) : null;
  }

  function hasDeviceAt(prj, address) {
    try { return readProjectShared(prj).devices.some((x) => x.address === address); } catch { return null; }
  }

  function segmentCouplerIdsOf(prj, p) {
    const out = new Set();
    const memo = new Map();
    for (const d of p?.devices ?? []) {
      if (!d.loaded?.groups || deviceSegment(d) === null || !d.pid || !d.appId) continue;
      const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(d.address ?? ''));
      if (!m || Number(m[3]) === 0) continue;
      try {
        if (couplerCapsOf(prj, d, memo)?.includes('SegmentCoupler')) out.add(d.id);
      } catch { }
    }
    return out;
  }

  function segmentCouplers(prj) {
    try {
      const p = readProject(prj);
      const out = [];
      const memo = new Map();
      for (const d of p.devices) {
        const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(d.address ?? ''));
        if (!m || Number(m[3]) === 0 || deviceSegment(d) === null || !d.pid || !d.appId) continue;
        const caps = couplerCapsOf(prj, d, memo);
        if (!caps?.includes('SegmentCoupler')) continue;
        const base = (Number(m[1]) << 12) | (Number(m[2]) << 8);
        out.push({ ia: base | Number(m[3]), members: segmentDeviceNumbers(p, d).map((n) => base | n) });
      }
      return out;
    } catch { return []; }
  }

  function routerApduOf(prj, address) {
    try {
      const r = readProject(prj).devices.find((x) => x.address === address)?.routerApdu;
      return r?.source === 'reported' || r?.source === 'file' ? normalizeApdu(r.value) : null;
    } catch { return null; }
  }

  function rememberRouterApdu(prj, address, value) {
    const v = normalizeApdu(value);
    if (v === null) return false;
    const p = readProject(prj);
    const d = p.devices.find((x) => x.address === address);
    if (!d || d.routerApdu?.value === v) return false;
    d.routerApdu = { value: v, source: 'reported', at: new Date().toISOString() };
    saveProject(p, { touch: false });
    return true;
  }

  function rememberDeviceApdus(prj, list) {
    const sameRecord = (x, y) => JSON.stringify({ ...x, at: null }) === JSON.stringify({ ...y, at: null });
    const items = (Array.isArray(list) ? list : []).map((i) => ({ address: i?.address, apdu: i?.apdu })).filter((i) => i.apdu && typeof i.apdu === 'object');
    if (!items.length) return 0;
    const p = readProject(prj);
    let n = 0;
    for (const { address, apdu } of items) {
      const rec = apduRecord({ ...apdu, probe: apdu.source === 'probed' }, typeof apdu.at === 'string' ? apdu.at : new Date().toISOString());
      const d = rec && p.devices.find((x) => x.address === address);
      if (!d) continue;
      if (rec.used === null && normalizeApdu(d.apdu?.used) !== null) rec.used = d.apdu.used;
      if (d.apdu && sameRecord(d.apdu, rec)) continue;
      if (JSON.stringify(etsApduFields(rec)) === JSON.stringify(etsApduFields(d.apdu, { anySource: true }))) continue;
      d.apdu = rec;
      n++;
    }
    if (n) saveProject(p, { touch: false });
    return n;
  }
  function rememberDeviceApdu(prj, address, apdu) { return rememberDeviceApdus(prj, [{ address, apdu }]) > 0; }

  function deviceHasAp2(prj, d) {
    try { const product = d?.pid ? getProduct(prj, d.pid) : null; return product && d.appId ? hardwareHasAp2(product.zip, d.appId) : null; } catch { return null; }
  }

  function paramInputs(prj, tpl, st, { image, charset, params }, d = null) {
    const cs = effectiveCharset(tpl, { project: readProject(prj), setting: isCharset(charset) ? charset : undefined }).charset;
    const t0 = decodeImageTables(image);
    const linked = t0 && !t0.issues.length ? t0.links.map((l) => l.asap) : null;
    return { saved: st.values ?? {}, charset: cs, linked, params, inst: instanceModelFor, hasAp2: deviceHasAp2(prj, d) };
  }

  function beforeValues(tpl, st, calc, model = instanceModelFor(tpl, st.values ?? {})) {
    const v = fullValues(model, st.values);
    if (calc && model.calcs?.length) runDerived(model, v, calc);
    return v;
  }

  async function reconstructDeviceCalc(prj, dev, body = {}, opts = {}) {
    let session = null;
    try {
      if (validImage(body.image) && (body.parts ?? ['params']).includes('params')) {
        const d0 = findDevice(readProject(prj), dev);
        const st = d0.appId ? readState(prj, d0) ?? {} : null;
        const tpl = st ? localizedTemplate(prj, d0.pid, d0.appId, st.lang) : null;
        if (tpl && templateHasCalcs(tpl, instanceModelFor(tpl, st.values ?? {}))) {
          session = serverCalc.session({ lang: opts.lang, script: tpl.script });
          const inputs = paramInputs(prj, tpl, st, body, d0);
          await reconstructWithCalcs(session, (exec) => { beforeValues(tpl, st, exec); return reconstructInstances(tpl, body.image, { ...inputs, calc: exec }); });
        }
      }
    } catch { }
    try { return reconstructDevice(prj, dev, body, { ...opts, calc: session?.exec ?? null }); } finally { session?.close(); }
  }

  function reconstructDevice(prj, dev, { image, parts = ['params', 'groups'], charset, params } = {}, { t = KEEP, calc = null } = {}) {
    if (!validImage(image)) throw new StoreError(400, N_('Ungültiges Speicherbild.'));
    if (!Array.isArray(parts) || !parts.length || !parts.every((x) => x === 'params' || x === 'groups')) throw new StoreError(400, N_('Ungültige Angabe „parts“ (erlaubt: params, groups).'));
    const d0 = findDevice(readProject(prj), dev);
    if (!d0.appId) throw new StoreError(409, N_('Das Gerät hat keine Applikation – es gibt nichts zu übernehmen.'));
    if (image.appId && image.appId !== d0.appId) throw new StoreError(409, N_('Das Speicherbild gehört zu einer anderen Applikation als das Projektgerät.'));
    const live = image.deviceApp ? { ...image.deviceApp, short: image.deviceApp.short === true } : null;
    const want = expectedApp(d0.appId);
    if (live && want && !sameApp(live, want)) throw new StoreError(409, N_('Im Gerät ist Applikation {found} geladen, im Projekt {expected}.'), { code: 'appMismatch' }, { found: appLabel(live), expected: appLabel(want) });
    checkpoint(prj, 'reconstructDevice');
    const st = readState(prj, d0) ?? {};
    const tpl = localizedTemplate(prj, d0.pid, d0.appId, st.lang);
    if (!tpl) throw new StoreError(404, 'Applikation nicht im Produkt.');
    const before = instanceModelFor(tpl, st.values ?? {});
    let model = before;
    ctx.refreshFacts?.(prj, [dev]);
    const result = { params: 0, changed: 0, invalid: 0, reconstructable: reconstructMode(tpl), groups: { found: 0, created: 0, skipped: 0 }, links: { found: 0, added: 0, existing: 0, skipped: 0, mismatched: 0, unknown: 0 }, notes: [] };
    let values = fullValues(model, st.values);

    if (parts.includes('params')) {
      const r = reconstructInstances(tpl, image, { ...paramInputs(prj, tpl, st, { image, charset, params }, d0), calc });
      model = r.model;
      result.params = r.params;
      result.changed = r.changed;
      result.invalid = r.invalid;
      values = r.values;
      if (r.skipped) result.notes.push({ code: r.skipped === 'notReconstructable' ? 'paramsSkipped' : 'paramsDeselected' });
      else {
        if (result.reconstructable === 'no') result.notes.push({ code: 'paramsForced' });
        for (const x of r.invalidItems.slice(0, 50)) result.notes.push({ code: 'invalidValue', name: x.name, value: x.value });
        if (r.unstable) result.notes.push({ code: 'unstable' });
        if (!r.params) result.notes.push({ code: 'noParams' });
        else {
          const lost = hiddenLinks(before, beforeValues(tpl, st, calc, before), fullValues(model, r.saved), d0.links ?? {}, model);
          putDeviceState(prj, dev, { ...st, values: r.saved }, { appId: d0.appId, ...(lost.length && { unlink: lost.map((k) => k.com) }) });
          if (lost.length) {
            const tree0 = readProject(prj).groupAddresses;
            const gaName = (id) => { const f = gaOf(tree0, id); return f ? `${f.level === 'ga' ? f.text : ''} ${f.node?.name ?? ''}`.trim() : id; };
            result.unlinked = lost.map((k) => ({ com: k.com, ko: `${k.number}: ${k.text ?? ''}${k.fn ? ` – ${k.fn}` : ''}`, gas: k.gas.map(gaName) }));
            result.notes.push({ code: 'koUnlinked', n: lost.reduce((n, k) => n + k.gas.length, 0), kos: result.unlinked.map(({ ko, gas }) => ({ ko, gas })) });
          }
        }
      }
    }

    if (parts.includes('groups') && !image.tablesSkipped) {
      const tbl = decodeImageTables(image);
      if (!tbl) result.notes.push({ code: 'noTables' });
      else if (tbl.issues.includes('tableInvalid')) result.notes.push({ code: 'tableInvalid' });
      else {
        const p = readProject(prj);
        const d = findDevice(p, dev);
        const tree = p.groupAddresses;
        const ens = ensureGroupAddresses(tree, tbl.gas, { newId, t });
        result.groups = { found: tbl.gas.length, created: ens.created.length, skipped: ens.skipped.length, createdIds: ens.createdIds };
        if (ens.skipped.length) result.notes.push({ code: 'gaSkipped', n: ens.skipped.length });
        if (tbl.issues.includes('assocUnprogrammed')) result.notes.push({ code: 'assocUnprogrammed' });
        const plan = linkPlan(tbl.links, ens.ids, comKeyByNumber(model, values));
        result.links.unknown = plan.unknown.length;
        result.links.found = plan.entries.reduce((n, e) => n + e.gas.length, 0);
        if (plan.unknown.length) result.notes.push({ code: 'koUnknown', n: plan.unknown.length });
        const modelOf = deviceModels(prj);
        let touched = false;
        const fastPairs = [];
        const touchedIds = new Set();
        const dptBefore = {};
        for (const e of plan.entries) {
          for (const g of e.gas) {
            if ((d.links?.[e.com] ?? []).includes(g)) { result.links.existing++; continue; }
            const found = gaOf(tree, g);
            let ok = null;
            try { ok = planLinks(prj, p, d, [e.com], [found], false, modelOf, true); } catch (err) { if (!(err instanceof StoreError && err.status === 409)) throw err; }
            addLink(d, e.com, g, { send: g === e.send });
            fastPairs.push({ device: d.id, ga: g, add: true });
            if (ok) {
              for (const [id, dpt] of Object.entries(ok.dpts)) {
                const node = gaOf(tree, id).node;
                if ((dpt || null) !== (node.dpt ?? null)) { dptBefore[id] ??= node.dpt ?? null; touchedIds.add(id); }
                if (dpt) node.dpt = dpt;
                else delete node.dpt;
                touched = true;
              }
            } else result.links.mismatched++;
            result.links.added++;
            touchedIds.add(g);
          }
        }
        try { fastAckSlots(prj, p, modelOf, fastPairs); } catch (err) { if (!(err instanceof StoreError && err.status === 409)) throw err; }
        result.groups.touchedIds = [...touchedIds];
        result.groups.dptBefore = dptBefore;
        if (result.links.mismatched) result.notes.push({ code: 'linkSizeMismatch', n: result.links.mismatched });
        if (result.links.added) resetLoaded(d, 'groups');
        const complete = image.bus?.responded === true && image.bus.conflict !== true && image.bus.tablesLoaded === true && !tbl.issues.length && !image.errors?.some((x) => x.part === 'tables') && !plan.unknown.length && !result.links.mismatched;
        const same = () => {
          const want = new Set(plan.entries.flatMap((e) => e.gas.map((g) => `${e.com}|${g}`)));
          const have = new Set(Object.entries(d.links ?? {}).flatMap(([com, list]) => (Array.isArray(list) ? list : []).map((g) => `${com}|${g}`)));
          return want.size === have.size && [...want].every((x) => have.has(x));
        };
        let flagged = false;
        if (complete && same() && !d.loaded?.groups) { d.loaded = { ...(d.loaded ?? {}), groups: true }; flagged = true; }
        if (ens.created.length || result.links.added || touched || flagged) {
          autoGroupKeys(prj, p, touchedIds);
          saveProject(p, { t });
          if (p[RENAMED]) {
            const g = result.groups;
            g.createdIds = (g.createdIds ?? []).map((id) => afterSave(p, id));
            g.touchedIds = g.touchedIds.map((id) => afterSave(p, id));
            g.dptBefore = Object.fromEntries(Object.entries(g.dptBefore).map(([id, v]) => [afterSave(p, id), v]));
          }
        }
      }
    }
    const rec = apduRecord(image.apdu, new Date().toISOString());
    const bus = image.bus;
    const addressOk = bus?.responded === true && bus.conflict !== true;
    if (rec || addressOk) {
      const p = readProject(prj);
      const d = findDevice(p, dev);
      let dirty = false;
      if (rec) { d.apdu = rec; dirty = true; }
      if (addressOk && d.address && !d.loaded?.address) { d.loaded = { ...(d.loaded ?? {}), address: true }; dirty = true; }
      if (dirty) saveProject(p, { touch: false });
    }
    return result;
  }

  return { applyAssignedIp, backboneAddresses, backboneConnection, backboneMulticast, getImage, infoTarget, memoryTarget, programInputs, reconstructDevice, reconstructDeviceCalc, rememberDeviceApdu, rememberDeviceApdus, rememberRouterApdu, routerApduOf, hasDeviceAt, segmentCouplers, segmentCouplerIdsOf, setLoaded };
}
