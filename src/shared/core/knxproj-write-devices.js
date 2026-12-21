import { etsApduFields, routerApduField } from './apdu.js';
import { effectiveCharset } from './charset.js';
import { deviceLabel as label } from './device-label.js';
import { N_ } from './i18n.js';
import { importDeviceValues, importDeviceLinks, ValuesVerifyError } from './knxproj-values.js';
import { SharedValuesError } from './knxproj-write-shared.js';
import { writeBackbone, writeIpConfig, writeSecurity, writeRetransmitter, writeFastAckSlots, writePasswords, writeTunnels } from './knxproj-write-device-xml.js';
import { serialBase64, writeComment, tunnelAttrs, sameValues, sameLinks, etsTime, sameTime } from './knxproj-write-helpers.js';
import { writeAllLinks, mergeLinks, mergeComSettings, syncDerivedComTexts, setFreshComTexts, dropBareComInstances } from './knxproj-write-links.js';
import { setOrdered, STATUS, SETTABLE_LOADED } from './knxproj-write-maps.js';
import { writeAllValues, writeAllModules, mergeValues, mergeModules, writeGroupObjectTree } from './knxproj-write-values.js';
import { DEVICE_COMMENT_ATTRS, LOADED_FLAGS, loadedAttrOn } from './project-info.js';
import { lineOf, deviceSegment } from './topology.js';
import { el } from './xml-write.js';
import { child, kids } from './xml.js';

export function valuesOfFile(ctx, m, etsDev, charset) {
  try { return importDeviceValues(m, etsDev, { charset, path: ctx.valuesPath === 'full' ? 'full' : ctx.verify ? 'verify' : 'overlay' }).values; } catch (e) { throw e instanceof ValuesVerifyError ? new SharedValuesError(e.message) : e; }
}

export function writeDevices(ctx, { topoEl, holderOf, inLine }) {
  const { project, states, changedAt, B, productRefs, now, warn, caps, ets5, parent, newId, newPuid, existing, insertChild, detach, ensureChild, setReq, used, removed, sweepRemoved, gaElId, devEls, lineEls, segEls, segDrops, deletedDevIds, counts, fileModelOf } = ctx;
  writeBackbone(ctx);
  let prevDevEl = null;
  for (const dev of project.devices ?? []) {
    const bd = dev.ets?.id ? B.devices.get(dev.ets.id) : null;
    let dEl = existing(dev.ets?.id, 'DeviceInstance');
    const created = !dEl;
    const appChanged = !created && !!bd && (dev.appId ?? null) !== (bd.appId ?? null);
    let changed = created;
    if (created) {
      const refs = productRefs(dev);
      if (!refs?.productRefId) {
        warn('deviceProduct', N_('Gerät „{device}“: Produkt nicht in den Produktdaten gefunden – nicht exportiert.'), { device: label(dev) });
        counts.skippedDevices++;
        continue;
      }
      dEl = el('DeviceInstance', { Id: newId('DI'), Name: dev.name || undefined, ProductRefId: refs.productRefId, Hardware2ProgramRefId: refs.hardware2ProgramRefId, Puid: newPuid() });
    } else if (appChanged) {
      const refs = productRefs(dev);
      if (!refs?.productRefId) {
        warn('deviceProduct', N_('Gerät „{device}“: Produkt der neuen Applikation nicht in den Produktdaten gefunden – Gerät bleibt unverändert im alten Stand, Änderungen nicht exportiert.'), { device: label(dev) });
        used.add(dEl);
        counts.skippedDevices++;
        continue;
      }
      setReq(dEl, 'ProductRefId', refs.productRefId);
      setOrdered(dEl, 'Hardware2ProgramRefId', refs.hardware2ProgramRefId);
      for (const k of ['ApplicationProgramLoaded', 'ParametersLoaded', 'CommunicationPartLoaded']) delete dEl.attrs[k];
      for (const name of ['ChannelInstances', 'ModuleInstances', 'GroupObjectTree']) { const c = child(dEl, name); if (c) detach(c); }
      changed = true;
    }
    used.add(dEl);
    devEls.set(dev.id, dEl);
    const priorDevEl = prevDevEl;
    prevDevEl = dEl;
    counts.devices++;

    const line = lineOf(dev.address);
    let homeless = false;
    const segNo = deviceSegment(dev);
    const segChanged = !created && segNo !== deviceSegment(bd);
    const holderFor = (le) => (!ets5 && segNo ? segEls.get(le)?.get(segNo) : null) ?? holderOf(le);
    const inPlace = (seg, le) => (inLine(seg, le) || seg === le) && (!segChanged || seg === holderFor(le));
    if (line) {
      const le = lineEls.get(line);
      const seg = parent.get(dEl);
      if (!le) {
        warn('deviceLine', created
          ? N_('Gerät „{device}“: Linie {line} fehlt in der Topologie – das Gerät wurde ohne Adresse unter den nicht zugeordneten Geräten exportiert.')
          : N_('Gerät „{device}“: Linie {line} fehlt in der Topologie – Platz unverändert.'), { device: label(dev), line });
        if (created) { insertChild(ensureChild(topoEl, 'UnassignedDevices'), dEl); homeless = true; }
      }
      else if (!inLine(seg, le) || (segChanged && seg !== holderFor(le))) {
        if (seg) detach(dEl);
        insertChild(holderFor(le), dEl);
      }
    } else if (!dev.address && dev.parkedOn && lineEls.get(dev.parkedOn)) {
      const le = lineEls.get(dev.parkedOn);
      const seg = parent.get(dEl);
      if (!inPlace(seg, le)) {
        if (seg) detach(dEl);
        insertChild(holderFor(le), dEl);
      }
    } else if (created) insertChild(ensureChild(topoEl, 'UnassignedDevices'), dEl);
    if (created && priorDevEl && priorDevEl !== dEl && parent.get(dEl) && parent.get(priorDevEl) === parent.get(dEl)) {
      const holder = parent.get(dEl);
      holder.children = holder.children.filter((c) => c !== dEl);
      holder.children.splice(holder.children.indexOf(priorDevEl) + 1, 0, dEl);
    }
    const addrChanged = created || (bd?.address ?? null) !== (dev.address ?? null);
    if (addrChanged && !created) { delete dEl.attrs.IndividualAddressLoaded; changed = true; }
    if (addrChanged) setOrdered(dEl, 'Address', dev.address && !homeless ? dev.address.split('.')[2] : null);

    if (!created) {
      if ((dev.name ?? '') !== (bd?.name ?? '') && (dev.name ?? '') !== (dEl.attrs.Name ?? '')) {
        if (!dev.name && 'Name' in dEl.attrs) dEl.attrs.Name = ''; else setOrdered(dEl, 'Name', dev.name);
        changed = true;
      }
      if ((dev.description ?? '') !== (bd?.description ?? '')) { setOrdered(dEl, 'Description', dev.description); changed = true; }
      if ((dev.serialNumber ?? '') !== (bd?.serialNumber ?? '')) { setOrdered(dEl, 'SerialNumber', serialBase64(dev.serialNumber)); changed = true; }
      if ((dev.status ?? '') !== (bd?.status ?? '')) { setOrdered(dEl, 'CompletionStatus', STATUS.includes(dev.status) ? dev.status : null); changed = true; }
    } else {
      setOrdered(dEl, 'Description', dev.description);
      setOrdered(dEl, 'SerialNumber', serialBase64(dev.serialNumber));
      if (STATUS.includes(dev.status)) setOrdered(dEl, 'CompletionStatus', dev.status);
    }
    for (const [key, attr] of Object.entries(DEVICE_COMMENT_ATTRS)) if (writeComment(dEl, attr, dev[key], 16, setOrdered)) changed = true;
    if (dev.ipConfig !== undefined && writeIpConfig(ctx, dEl, dev.ipConfig)) changed = true;
    if (writeSecurity(ctx, dEl, dev, bd)) changed = true;
    if (writeRetransmitter(ctx, dEl, dev, bd)) changed = true;
    if (writeFastAckSlots(ctx, dEl, dev, created ? null : bd)) changed = true;
    if (writePasswords(ctx, dEl, dev)) changed = true;
    const extraAddr = created ? (dev.additionalAddresses ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= 255) : [];
    const slots = created && Array.isArray(dev.tunnels) ? dev.tunnels.filter((x) => x?.host !== true) : [];
    if (created && slots.length) {
      const els = slots.map((x) => el('Address', tunnelAttrs(x))).filter((e) => caps.tunnelAddressOptional || e.attrs.Address !== undefined);
      if (els.length) insertChild(dEl, el('AdditionalAddresses', {}, els));
    } else if (extraAddr.length) insertChild(dEl, el('AdditionalAddresses', {}, extraAddr.map((n) => el('Address', { Address: String(n) }))));
    if (created && Array.isArray(dev.tunnels) && dev.tunnels.some((x) => x?.host === true) && writeTunnels(ctx, dEl, dev.tunnels.filter((x) => x?.host === true))) changed = true;
    else if (!created && Array.isArray(dev.tunnels) && writeTunnels(ctx, dEl, dev.tunnels, project.tunnelPasswords?.[dev.id], { appChanged })) changed = true;

    const stored = states.get(dev.id) ?? ctx.noValues(dev);
    let treeDirty = created || appChanged;
    if (created || appChanged) {
      if (writeAllValues(ctx, dev, dEl, stored)) changed = true;
      if (writeAllModules(ctx, dev, dEl, stored)) changed = true;
    } else if (dev.appId) {
      let base = B.valuesOf?.(dev.ets.id);
      const etsDev = B.etsDevices?.get(dev.ets.id);
      if (!base && etsDev) {
        const m = fileModelOf(dev, etsDev);
        base = m ? valuesOfFile(ctx, m, etsDev, effectiveCharset(m, { project: { charset: B.project.charset ?? undefined } }).charset) : null;
      }
      if (base && !sameValues(stored, base)) {
        treeDirty = true;
        if (mergeValues(ctx, dev, dEl, stored, base)) { if (!dev.loaded?.parameters) delete dEl.attrs.ParametersLoaded; changed = true; }
        if (mergeModules(ctx, dev, dEl, stored, base)) changed = true;
      } else if (!base) warn('valuesUnknown', N_('Gerät „{device}“: Stand des Imports unbekannt – Parameterwerte unverändert exportiert.'), { device: label(dev) });
    }

    if (treeDirty && dev.appId) writeGroupObjectTree(ctx, dev, dEl, stored);

    const desired = new Map(Object.entries(dev.links ?? {}).map(([k, list]) => [k, list.map((g) => gaElId.get(g)).filter(Boolean)]));
    if (created || appChanged) {
      if (writeAllLinks(ctx, dev, dEl, desired, appChanged ? bd : null)) changed = true;
    } else if (dev.appId) {
      let base = B.linksOf?.(dev.ets.id);
      const etsDev = B.etsDevices?.get(dev.ets.id);
      if (!base && etsDev) {
        const m = fileModelOf(dev, etsDev);
        base = m ? new Map(Object.entries(importDeviceLinks(m, dev.appId, etsDev, B.gaIdentity ?? new Map()).links)) : null;
      }
      if (base && !sameLinks(desired, base)) {
        if (mergeLinks(ctx, dev, dEl, desired, base)) { delete dEl.attrs.CommunicationPartLoaded; changed = true; }
      }
    }

    if (!created && !appChanged && dev.appId && dev.coms !== undefined) {
      const r = mergeComSettings(ctx, dev, dEl);
      if (r) {
        changed = true;
        if (r.comm) delete dEl.attrs.CommunicationPartLoaded;
      }
    }
    const textsKept = !created && !appChanged && !treeDirty;
    if (changed && dev.appId) {
      if (!textsKept) syncDerivedComTexts(ctx, dev, dEl, { fresh: created || appChanged });
      else {
        const fresh = ets5 ? kids(child(dEl, 'ComObjectInstanceRefs') ?? { children: [] }, 'ComObjectInstanceRef').filter((c) => ctx.createdComs?.has(c)) : [];
        if (fresh.length && !setFreshComTexts(ctx, dev, dEl, fresh)) syncDerivedComTexts(ctx, dev, dEl, { only: new Set(fresh) });
        dropBareComInstances(ctx, dEl);
      }
    }
    if (dev.loaded && typeof dev.loaded === 'object') {
      for (const f of LOADED_FLAGS) {
        const on = !!dev.loaded[f.key];
        const fileOn = loadedAttrOn(dEl.attrs[f.attr]);
        if (!created && fileOn && !on) { delete dEl.attrs[f.attr]; changed = true; }
        else if (on && SETTABLE_LOADED.has(f.key) && !fileOn) setOrdered(dEl, f.attr, 'true');
      }
    }
    if (dev.lastDownload) {
      const stamp = etsTime(dev.lastDownload);
      if (stamp && !(dEl.attrs.LastDownload && sameTime(dEl.attrs.LastDownload, dev.lastDownload))) setOrdered(dEl, 'LastDownload', stamp);
    }
    if (Number.isInteger(dev.downloadCounter) && dev.downloadCounter >= 0) { if (dEl.attrs.DownloadCounter !== String(dev.downloadCounter)) setOrdered(dEl, 'DownloadCounter', String(dev.downloadCounter)); } else if (dev.downloadCounter === null) delete dEl.attrs.DownloadCounter;
    if (dev.image && typeof dev.image === 'object') {
      for (const [attr, key] of [['CheckSums', 'checkSums'], ['LoadedImage', 'loadedImage']]) {
        const v = dev.image[key];
        if (typeof v === 'string' && v) { if (dEl.attrs[attr] !== v) setOrdered(dEl, attr, v); } else delete dEl.attrs[attr];
      }
    } else if (dev.written) for (const k of ['CheckSums', 'LoadedImage']) delete dEl.attrs[k];
    const apduFields = etsApduFields(dev.apdu, { anySource: dev.apdu?.source === 'file' && !!bd && !bd.apdu });
    if (dev.routerApdu) delete apduFields.ReadMaxRoutingAPDULength;
    for (const [k, v] of Object.entries(apduFields)) setOrdered(dEl, k, v);
    if (!dev.apdu && bd?.apdu) for (const k of ['ReadMaxAPDULength', 'ReadMaxRoutingAPDULength', 'LastUsedAPDULength']) delete dEl.attrs[k];
    const routerField = routerApduField(dev.routerApdu);
    if (routerField !== null && dEl.attrs.ReadMaxRoutingAPDULength !== routerField) setOrdered(dEl, 'ReadMaxRoutingAPDULength', routerField);
    const stamp = [dev.modified ?? (created ? dev.created : null), changedAt.get(dev.id)].filter(Boolean).sort().pop() ?? null;
    if (changed && !created) { setOrdered(dEl, 'LastModified', stamp && stamp > (bd?.modified ?? '') ? stamp : now); counts.changedDevices++; }
    if (created) { setOrdered(dEl, 'LastModified', stamp ?? now); counts.newDevices++; }
  }
  const dropDevices = (p) => {
    p.children = p.children.filter((c) => {
      if (c.name === 'DeviceInstance' && B.mapped.has(c.attrs.Id) && !used.has(c)) { deletedDevIds.add(c.attrs.Id); removed.add(c); return false; }
      return true;
    });
    for (const c of p.children) if (c.name !== 'DeviceInstance') dropDevices(c);
  };
  dropDevices(topoEl);
  for (const { lineEl, segEl } of segDrops) {
    for (const dEl of kids(segEl, 'DeviceInstance')) { detach(dEl); insertChild(holderOf(lineEl), dEl); }
    detach(segEl);
    removed.add(segEl);
  }
  const rescueFrom = (root) => {
    const keep = [];
    const find = (x) => { for (const k of x.children) { if (k.name === 'DeviceInstance') { if (used.has(k) || !B.mapped.has(k.attrs.Id)) keep.push(k); } else find(k); } };
    find(root);
    for (const dEl of keep) { detach(dEl); insertChild(ensureChild(topoEl, 'UnassignedDevices'), dEl); }
  };
  const rescueTree = (p) => { for (const c of [...p.children]) { if (['Area', 'Line'].includes(c.name) && B.mapped.has(c.attrs.Id) && !used.has(c)) rescueFrom(c); else rescueTree(c); } };
  for (const e of [...removed]) if (['Area', 'Line'].includes(e.name)) rescueFrom(e);
  rescueTree(topoEl);
  sweepRemoved(topoEl, ['Area', 'Line']);
}
