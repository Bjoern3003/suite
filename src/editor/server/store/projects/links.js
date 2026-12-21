
import { comRef, effectiveCom, comFunctionText } from '../../../../shared/core/com-settings.js';
import { objectSizeBits } from '../../../../shared/core/dpt.js';
import { modelChannels } from '../../../../shared/core/function-channels.js';
import { addLink, COM_KEY_RE, gaOf, removeLink, walkGa } from '../../../../shared/core/group-addresses.js';
import { checkLink, combineChecks, comLabel, gaBitsOf, gaLabel, knownBits } from '../../../../shared/core/link-rules.js';
import { deviceLabel as label } from '../../../../shared/core/device-label.js';
import { fmt } from '../../../../shared/core/logic.js';
import { fullValues, visibleComs } from '../../../../shared/core/upgrade.js';
import { ETS5_SCHEMA } from '../../../../shared/knx-convert/src/schema.js';
import { isRfReceiver, reconcileFastAckSlots, slotClassOf } from '../../../core/rf-fast-ack.js';
import { catalogItemOf, rfDomainOf } from '../../../core/rf-path.js';
import { gaIndex } from '../../../core/reconstruct-groups.js';
import { isId, StoreError } from './base.js';
import { resetLoaded } from './checks.js';
import { late } from './ctx.js';
import { instanceModelFor } from './derive.js';

export function createLinks(ctx) {
  const { autoGroupKeys, comFactsOf, findDevice, findGaOr404, getCatalogEntry, dptBitsOf, localizedTemplate, rawExtras, readProject, readProjectShared, readState, saveProject } = late(ctx, 'autoGroupKeys', 'comFactsOf', 'findDevice', 'findGaOr404', 'getCatalogEntry', 'dptBitsOf', 'localizedTemplate', 'rawExtras', 'readProject', 'readProjectShared', 'readState', 'saveProject');

  function checkComKey(com) {
    if (typeof com !== 'string' || !COM_KEY_RE.test(com)) throw new StoreError(400, 'Ungültiges Kommunikationsobjekt.');
    return com;
  }

  function deviceModels(prj, p = null) {
    const models = new Map();
    const localized = new Map();
    const modelFor = (d, lang, values) => {
      const key = `${d.pid}/${d.appId}/${lang ?? ''}`;
      if (!localized.has(key)) localized.set(key, localizedTemplate(prj, d.pid, d.appId, lang));
      const t = localized.get(key);
      return t ? instanceModelFor(t, values ?? {}) : null;
    };
    const modelOf = (d) => {
      p ??= readProject(prj);
      if (!models.has(d.id)) {
        let r = null;
        try {
          const st = readState(prj, d, () => localizedTemplate(prj, d.pid, d.appId)) ?? {};
          const model = modelFor(d, st.lang ?? 'de-DE', st.values);
          if (model) { const values = fullValues(model, st.values); r = { model, visible: visibleComs(model, values), values }; }
        } catch { r = null; }
        models.set(d.id, r);
      }
      return models.get(d.id);
    };
    const facts = new Map();
    modelOf.facts = (d, keys, { exact = true } = {}) => {
      const memo = `${exact ? 'x' : 'a'}|${d.id}`;
      const have = facts.get(memo);
      if (have && keys.every((k) => have.keys.has(k))) return have.value;
      const all = [...new Set([...(have?.keys ?? []), ...keys, ...Object.keys(d.links ?? {})])];
      let value = null;
      try { value = comFactsOf(prj, d, all, { exact }); } catch { value = null; }
      facts.set(memo, { keys: new Set(all), value });
      return value;
    };
    return modelOf;
  }
  function associationModels(prj) {
    const base = deviceModels(prj);
    const out = new Map();
    return (d) => {
      if (out.has(d.id)) return out.get(d.id);
      const keys = Object.keys(d.links ?? {});
      const f = base.facts(d, keys, { exact: false });
      let r = null;
      if (f) {
        const visible = new Map();
        const coms = {};
        const texts = new Map();
        const fns = new Map();
        for (const k of keys) {
          const com = f.com.get(k);
          if (!com) continue;
          texts.set(k, f.text.get(k) ?? com.text ?? '');
          fns.set(k, f.fn?.get(k) ?? com.fn ?? '');
          if (f.visible.get(k)) visible.set(`_${k}`, { com });
          else coms[k] = com;
        }
        r = { model: { coms }, visible, texts, fns };
      }
      out.set(d.id, r);
      return r;
    };
  }
  function channelsOfDevice(prj, d, modelOf) {
    const m = d ? modelOf(d) : null;
    if (!m) return null;
    return modelChannels(m.model, m.values).map((c) => ({
      channel: c.channel, number: c.number, title: c.title, coms: c.coms.map((x) => ({ com: x.com, ...factsOfModel(m, d, x.com) })),
    }));
  }
  function groupObjectNumbers(prj, dev, ga) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const id = gaIndex(p.groupAddresses).get(ga)?.id;
    const m = id ? deviceModels(prj, p)(d) : null;
    if (!m) return [];
    const numbers = Object.entries(d.links ?? {}).filter(([, list]) => Array.isArray(list) && list.includes(id)).map(([com]) => m.visible.get(`_${com}`)?.com?.number);
    return [...new Set(numbers.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  }
  function deviceChannelList(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    return channelsOfDevice(prj, d, deviceModels(prj)) ?? [];
  }

  function factsOfModel(m, d, com) {
    const oid = `${d.appId}_${com}`;
    const found = m?.visible.get(`_${com}`)?.com ?? (m ? Object.values(m.model.coms ?? {}).find((x) => x.oid === oid) : null);
    if (!found) return { label: com, bits: null, dpt: null };
    const c = effectiveCom(found, d.coms?.[comRef(d.appId, found.id)]);
    let text = c.text ?? '';
    if (c.tpr) { try { text = fmt(m.model, m.values, text, c.tpr); } catch { } }
    let fn = c.fn ?? '';
    try { fn = comFunctionText(m.model, m.values, c); } catch { }
    return { label: comLabel({ number: c.number, text, fn }), bits: objectSizeBits(c.size), dpt: c.dpt || null };
  }
  function comFacts(modelOf, d, com) {
    const f = modelOf.facts(d, [com]);
    const found = f?.com.get(com);
    if (!found) return { label: com, bits: null, dpt: null };
    const c = effectiveCom(found, d.coms?.[comRef(d.appId, found.id)]);
    const text = f.text.get(com) ?? c.text ?? '';
    return { label: comLabel({ number: c.number, text, fn: f.fn?.get(com) ?? c.fn }), bits: objectSizeBits(c.size), dpt: c.dpt || null };
  }

  function planLinks(prj, p, d, comList, found, adoptDpt, modelOf = deviceModels(prj), mixedDpt = false) {
    let dptBits = null;
    const bitsOf = (dpt) => (dpt ? gaBitsOf(dpt, dptBits ??= dptBitsOf(prj)) : null);
    const checks = [];
    for (const f of found) {
      const fresh = comList.filter((c) => !(d.links?.[c] ?? []).includes(f.node.id));
      if (!fresh.length) continue;
      const others = [];
      let sized = false;
      for (const x of p.devices) {
        for (const [k, l] of Object.entries(x.links ?? {})) {
          if (!Array.isArray(l) || !l.includes(f.node.id)) continue;
          if (sized) { others.push({ bits: null }); continue; }
          const o = comFacts(modelOf, x, k);
          others.push(o);
          sized = knownBits(o.bits);
        }
      }
      const result = checkLink({
        coms: fresh.map((c) => comFacts(modelOf, d, c)),
        ga: { text: gaLabel(f.text, f.node.name), dpt: f.node.dpt },
        gaBits: bitsOf(f.node.dpt),
        others,
      });
      checks.push({ id: f.node.id, result });
    }
    const plan = combineChecks(checks);
    if (plan.error) throw new StoreError(409, plan.error.text, { code: plan.error.code }, plan.error.params);
    if (plan.confirm && adoptDpt !== true) {
      throw new StoreError(409, plan.confirm.text, { code: 'divergentSize', gas: plan.confirm.ids, gaTexts: plan.confirm.ids.map((id) => gaLabel(gaOf(p.groupAddresses, id).text, gaOf(p.groupAddresses, id).node.name)) });
    }
    if (plan.mixed && mixedDpt !== true) {
      throw new StoreError(409, plan.mixed.text, { code: 'divergentMainType', gas: plan.mixed.ids, gaTexts: plan.mixed.ids.map((id) => gaLabel(gaOf(p.groupAddresses, id).text, gaOf(p.groupAddresses, id).node.name)) });
    }
    return plan;
  }

  const stateOf = (d) => ({ links: structuredClone(d.links ?? {}), loaded: structuredClone(d.loaded ?? {}) });
  const keysOf = (keys) => ({ keyedAdd: [...(keys?.add ?? [])], keyedDrop: [...(keys?.drop ?? [])] });
  function stampsOf(prj, devIds) {
    const q = readProjectShared(prj);
    const at = {};
    for (const id of devIds) { const m = q.devices.find((x) => x.id === id)?.modified; if (m) at[id] = m; }
    return { at, projectModified: q.modified };
  }
  const withStamp = (prj, id, out) => { const s = stampsOf(prj, [id]); return { ...out, ...(s.at[id] && { modified: s.at[id] }), ...(s.projectModified && { projectModified: s.projectModified }) }; };
  function fastAckSlots(prj, p, modelOf, touched, { receives = null, doa = null } = {}) {
    if (!touched.length || !(Number(p.etsSchema) >= ETS5_SCHEMA)) return new Set();
    const items = new Map();
    const rfOf = (d) => {
      if (!d.pid) return null;
      if (!items.has(d.pid)) { try { items.set(d.pid, getCatalogEntry(prj, d.pid)); } catch { items.set(d.pid, null); } }
      const e = items.get(d.pid);
      return e ? catalogItemOf([e], d)?.rf ?? null : null;
    };
    const infos = new Map();
    const infoOf = (d) => {
      if (!infos.has(d.id)) {
        const zone = doa?.has(d.id) ? doa.get(d.id) : rfDomainOf(p.topology, d);
        const c = zone === null ? null : slotClassOf(rfOf(d));
        infos.set(d.id, c ? { doa: zone, ...c } : null);
      }
      return infos.get(d.id);
    };
    const receivesOf = (d, ga) => {
      const keys = Object.entries(d.links ?? {}).filter(([, l]) => Array.isArray(l) && l.includes(ga)).map(([k]) => k);
      if (!keys.length) return false;
      const f = modelOf.facts(d, keys);
      if (!f) return null;
      let unknown = false;
      for (const k of keys) {
        const com = f.com.get(k);
        if (!com) { unknown = true; continue; }
        if (isRfReceiver(effectiveCom(com, d.coms?.[comRef(d.appId, com.id)]).flags, { unidirectional: infoOf(d)?.semi === true })) return true;
      }
      return unknown ? null : false;
    };
    const r = reconcileFastAckSlots({ devices: p.devices, touched, infoOf, receivesOf: receives ?? receivesOf });
    if (r.limit) throw new StoreError(409, 'Pro Gruppenadresse sind höchstens 64 Empfänger in einer RF-Domäne möglich (Slot 0 gehört dem Medienkoppler); Fast-Ack-Slot für Gerät {device} nicht mehr frei.', { code: 'fastAckSlotLimit', ga: r.limit.ga }, { device: label(p.devices.find((x) => x.id === r.limit.device)) });
    for (const id of r.changed) resetLoaded(p.devices.find((x) => x.id === id), 'groups');
    return r.changed;
  }
  function fastAckRelease(prj, p, devs) {
    return fastAckSlots(prj, p, null, devs.flatMap((d) => (d.rfFastAckSlots ?? []).map((x) => ({ device: d.id, ga: x.ga }))), { receives: () => false });
  }
  function fastAckAround(prj, p, devs, mutate) {
    const cand = devs.filter((d) => d.rfFastAckSlots?.length || Object.keys(d.links ?? {}).length);
    const old = new Map(cand.map((d) => [d.id, rfDomainOf(p.topology, d)]));
    mutate();
    const moved = cand.filter((d) => old.get(d.id) !== rfDomainOf(p.topology, d));
    if (!moved.length) return;
    fastAckSlots(prj, p, null, moved.flatMap((d) => (d.rfFastAckSlots ?? []).map((x) => ({ device: d.id, ga: x.ga }))), { receives: () => false, doa: old });
    fastAckSlots(prj, p, deviceModels(prj, p), moved.flatMap((d) => [...new Set(Object.values(d.links ?? {}).flat())].map((ga) => ({ device: d.id, ga, add: true }))));
  }
  function linkDevice(prj, dev, args = {}) {
    const p = readProject(prj);
    const r = linkIn(prj, p, dev, args);
    const keys = autoGroupKeys(prj, p, r.ids);
    saveProject(p);
    return withStamp(prj, dev, { ...stateOf(r.d), dpts: r.dpts, ...keysOf(keys) });
  }
  function linkIn(prj, p, dev, { com, coms, ga, gas, send, adoptDpt, mixedDpt, fastAck } = {}, modelOf = undefined) {
    const d = findDevice(p, dev);
    const list = (v, one) => (v === undefined ? [one] : Array.isArray(v) && v.length && v.length <= 500 ? v : null);
    const comList = list(coms, com);
    const gaList = list(gas, ga);
    if (!comList || !gaList) throw new StoreError(400, 'Ungültige Liste der Kommunikationsobjekte bzw. Gruppenadressen.');
    if (comList.length > 1 && gaList.length > 1) throw new StoreError(400, 'Mehrere Kommunikationsobjekte nur mit einer Gruppenadresse verknüpfen.');
    comList.forEach(checkComKey);
    if (send !== undefined && typeof send !== 'boolean') throw new StoreError(400, 'send muss ja oder nein sein.');
    if (adoptDpt !== undefined && typeof adoptDpt !== 'boolean') throw new StoreError(400, 'adoptDpt muss ja oder nein sein.');
    if (mixedDpt !== undefined && typeof mixedDpt !== 'boolean') throw new StoreError(400, 'mixedDpt muss ja oder nein sein.');
    const found = gaList.map((id) => {
      const f = findGaOr404(p, id);
      if (f.level !== 'ga') throw new StoreError(400, 'Nur Gruppenadressen (nicht Haupt- oder Mittelgruppen) können verknüpft werden.');
      return f;
    });
    modelOf ??= deviceModels(prj, p);
    const known = modelOf.facts(d, comList);
    const app = known ? null : modelOf(d)?.model;
    for (const c of comList) {
      const ok = known ? !!known.com.get(c) : app && Object.values(app.coms ?? {}).some((x) => x.oid === `${d.appId}_${c}`);
      if (!ok) throw new StoreError(404, 'Kommunikationsobjekt nicht gefunden.');
    }
    const plan = planLinks(prj, p, d, comList, found, adoptDpt, modelOf, mixedDpt);
    const before = JSON.stringify(d.links ?? {});
    for (const f of found) for (const c of comList) addLink(d, c, f.node.id, { send: send === true });
    if (JSON.stringify(d.links ?? {}) !== before) resetLoaded(d, 'groups');
    if (fastAck !== false) fastAckSlots(prj, p, modelOf, found.map((f) => ({ device: d.id, ga: f.node.id, add: true })));
    for (const [id, dpt] of Object.entries(plan.dpts)) {
      const node = gaOf(p.groupAddresses, id).node;
      if (dpt) node.dpt = dpt;
      else delete node.dpt;
    }
    return { d, dpts: plan.dpts, ids: found.map((f) => f.node.id) };
  }

  function unlinkDevice(prj, dev, com, ga) {
    const p = readProject(prj);
    const r = unlinkIn(p, dev, com, ga, prj, deviceModels(prj, p));
    const keys = autoGroupKeys(prj, p, r.removed);
    saveProject(p);
    return withStamp(prj, dev, { ...stateOf(r.d), removed: r.removed, ...keysOf(keys) });
  }
  function unlinkIn(p, dev, com, ga, prj, modelOf) {
    const d = findDevice(p, dev);
    checkComKey(com);
    if (ga !== undefined && !isId(ga)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    const removed = ga === undefined ? [...(d.links?.[com] ?? [])] : [ga];
    if (!removed.length || !removed.every((g) => removeLink(d, com, g))) throw new StoreError(404, 'Verknüpfung nicht gefunden.');
    resetLoaded(d, 'groups');
    fastAckSlots(prj, p, modelOf, removed.map((g) => ({ device: d.id, ga: g })));
    return { d, removed };
  }

  function moveLink(prj, dev, com, from, args = {}) {
    const p = readProject(prj);
    const r = moveIn(prj, p, dev, com, from, args);
    const keys = autoGroupKeys(prj, p, r.ids);
    saveProject(p);
    return withStamp(prj, dev, { ...stateOf(r.d), dpts: r.dpts, ...keysOf(keys) });
  }
  function moveIn(prj, p, dev, com, from, { to, adoptDpt, mixedDpt } = {}, modelOf = undefined) {
    const d = findDevice(p, dev);
    checkComKey(com);
    if (!isId(from) || !isId(to)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    if (adoptDpt !== undefined && typeof adoptDpt !== 'boolean') throw new StoreError(400, 'adoptDpt muss ja oder nein sein.');
    if (mixedDpt !== undefined && typeof mixedDpt !== 'boolean') throw new StoreError(400, 'mixedDpt muss ja oder nein sein.');
    const list = d.links?.[com];
    if (!Array.isArray(list) || !list.includes(from)) throw new StoreError(404, 'Verknüpfung nicht gefunden.');
    const f = findGaOr404(p, to);
    if (f.level !== 'ga') throw new StoreError(400, 'Nur Gruppenadressen (nicht Haupt- oder Mittelgruppen) können verknüpft werden.');
    if (to === from) return { d, dpts: {}, ids: [] };
    if (list.includes(to)) throw new StoreError(409, 'Das Kommunikationsobjekt ist schon mit dieser Gruppenadresse verknüpft.', { code: 'exists' });
    const plan = planLinks(prj, p, d, [com], [f], adoptDpt, modelOf, mixedDpt);
    d.links = { ...d.links, [com]: list.map((g) => (g === from ? to : g)) };
    resetLoaded(d, 'groups');
    fastAckSlots(prj, p, modelOf ?? deviceModels(prj, p), [{ device: d.id, ga: from }, { device: d.id, ga: to, add: true }]);
    for (const [id, dpt] of Object.entries(plan.dpts)) {
      const node = gaOf(p.groupAddresses, id).node;
      if (dpt) node.dpt = dpt;
      else delete node.dpt;
    }
    return { d, dpts: plan.dpts, ids: [from, to] };
  }

  const BATCH_MAX = 500;
  function batchLinks(prj, { ops, adoptDpt, mixedDpt } = {}) {
    if (!Array.isArray(ops) || !ops.length || ops.length > BATCH_MAX) throw new StoreError(400, 'Ungültige Liste der Schritte.');
    if (adoptDpt !== undefined && typeof adoptDpt !== 'boolean') throw new StoreError(400, 'adoptDpt muss ja oder nein sein.');
    if (mixedDpt !== undefined && typeof mixedDpt !== 'boolean') throw new StoreError(400, 'mixedDpt muss ja oder nein sein.');
    const p = readProject(prj);
    const modelOf = deviceModels(prj, p);
    const ids = new Set();
    const results = [];
    const step = (op, device, d, more) => results.push({ op, device, ...stateOf(d), ...more });
    ops.forEach((o, index) => {
      try {
        if (!o || typeof o !== 'object') throw new StoreError(400, 'Ungültiger Schritt.');
        const adopt = o.adoptDpt ?? adoptDpt;
        const mixed = o.mixedDpt ?? mixedDpt;
        let r;
        if (o.op === 'unlink') {
          r = unlinkIn(p, o.device, o.com, o.ga, prj, modelOf);
          r.removed.forEach((g) => ids.add(g));
          step('unlink', o.device, r.d, { removed: r.removed });
        } else if (o.op === 'link') {
          r = linkIn(prj, p, o.device, { com: o.com, coms: o.coms, ga: o.ga, gas: o.gas, send: o.send, adoptDpt: adopt, mixedDpt: mixed, fastAck: o.fastAck }, modelOf);
          r.ids.forEach((g) => ids.add(g));
          step('link', o.device, r.d, { dpts: r.dpts });
        } else if (o.op === 'move') {
          r = moveIn(prj, p, o.device, o.com, o.from, { to: o.to, adoptDpt: adopt, mixedDpt: mixed }, modelOf);
          r.ids.forEach((g) => ids.add(g));
          step('move', o.device, r.d, { dpts: r.dpts });
        } else throw new StoreError(400, 'Unbekannter Schritt.');
      } catch (e) {
        if (e instanceof StoreError) throw new StoreError(e.status, e.text, { ...e.extra, index }, e.params);
        throw e;
      }
    });
    const keys = ids.size ? autoGroupKeys(prj, p, [...ids]) : null;
    saveProject(p);
    const st = stampsOf(prj, new Set(results.map((r) => r.device)));
    for (const r of results) if (st.at[r.device]) r.modified = st.at[r.device];
    return { results, ...keysOf(keys), ...(st.projectModified && { projectModified: st.projectModified }) };
  }

  function busInterfaceRefs(prj, p, ids) {
    const withBus = p.devices.filter((d) => d.ets?.id);
    if (!withBus.length) return [];
    const extras = rawExtras(prj);
    if (!extras.size) return [];
    const byEts = new Map();
    walkGa(p.groupAddresses, (g, level) => { if (level === 'ga' && g.ets?.id) byEts.set(g.ets.id, g.id); });
    const out = [];
    for (const d of withBus) {
      for (const b of extras.get(d.ets.id)?.busInterfaces ?? []) {
        const gas = b.gas.map((g) => byEts.get(g)).filter(Boolean);
        for (const ga of gas) if (ids.has(ga)) out.push({ device: d.id, name: b.name, ref: b.refId, ga, gas });
      }
    }
    return out;
  }

  return { associationModels, batchLinks, busInterfaceRefs, channelsOfDevice, checkComKey, comFacts, deviceChannelList, deviceModels, fastAckAround, fastAckRelease, fastAckSlots, groupObjectNumbers, linkDevice, moveLink, planLinks, unlinkDevice };
}
