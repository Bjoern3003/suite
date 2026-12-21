import { COM_SETTING_ATTRS, COM_DERIVED_ATTRS, comName, comFunctionText, hasComSettings, comSettingsAttrs, orderComAttrs, comSettingsOf, sameComSettings, COM_FLAGS } from './com-settings.js';
import { deviceLabel as label } from './device-label.js';
import { comKey } from './group-addresses.js';
import { N_ } from './i18n.js';
import { unpadIds, resolveModelKey } from './id-zeros.js';
import { deviceModelOf } from './knxproj-device-model.js';
import { comOverridesOf, splitComObjectRef } from './knxproj-read.js';
import { withModuleInstance, sameList, refInInstances } from './knxproj-write-helpers.js';
import { sharedValues } from './knxproj-write-shared.js';
import { visibleComs, comRefMapper } from './upgrade.js';
import { el } from './xml-write.js';
import { child, kids } from './xml.js';

function valuesFor(ctx, m, dev) {
  return sharedValues(ctx, m, ctx.states.get(dev.id) ?? ctx.noValues(dev));
}
export function comRefFor(ctx, m, appId, key, values) {
  const { visibleOf, firstRefOf } = ctx;
  if (!visibleOf.has(values)) visibleOf.set(values, visibleComs(m, values));
  const vis = visibleOf.get(values).get(`_${key}`)?.com?.id;
  if (vis == null && !firstRefOf.has(m)) {
    const first = new Map();
    for (const c of Object.values(m.coms ?? {})) if (!first.has(c.oid)) first.set(c.oid, c.id);
    firstRefOf.set(m, first);
  }
  const id = vis ?? firstRefOf.get(m).get(`${appId}_${key}`);
  return id ? withModuleInstance(unpadIds(id.slice(appId.length + 1))) : null;
}
export function linksAttr(ctx, list) { return list.map(ctx.rel).join(' '); }

export function comLinksOf(ctx, c) {
  const { full } = ctx;
  const conn = child(c, 'Connectors');
  const list = conn ? [child(conn, 'Send')?.attrs.GroupAddressRefId, ...kids(conn, 'Receive').map((r) => r.attrs.GroupAddressRefId)] : [];
  list.push(...String(c.attrs.Links ?? '').split(/\s+/));
  return [...new Set(list.filter(Boolean).map(full))];
}
export function setComLinks(ctx, c, list) {
  const { connectorStyle, full, setAttr } = ctx;
  if (!connectorStyle) { setAttr(c, 'Links', linksAttr(ctx, list)); return; }
  delete c.attrs.Links;
  const old = child(c, 'Connectors');
  const keep = new Map();
  for (const x of old?.children ?? []) if (x.attrs.GroupAddressRefId) keep.set(full(x.attrs.GroupAddressRefId), x.attrs);
  const at = old ? c.children.indexOf(old) : c.children.length;
  if (old) c.children.splice(at, 1);
  if (!list.length) return;
  const attrs = (g) => ({ GroupAddressRefId: g, ...Object.fromEntries(Object.entries(keep.get(g) ?? {}).filter(([k]) => k !== 'GroupAddressRefId')) });
  c.children.splice(at, 0, el('Connectors', {}, [el('Send', attrs(list[0])), ...list.slice(1).map((g) => el('Receive', attrs(g)))]));
}

export function writeAllLinks(ctx, dev, dEl, desired, before) {
  const { B, model, warn, connectorStyle, puid12, detach, ensureChild, modelOf } = ctx;
  const old = child(dEl, 'ComObjectInstanceRefs');
  const overrides = old && before ? comOverridesOf(old) : [];
  const rawLinks = old && before
    ? kids(old, 'ComObjectInstanceRef').map((c) => ({ refId: c.attrs.RefId ?? '', gas: comLinksOf(ctx, c).filter((g) => !B.mapped.has(g)) })).filter((x) => x.gas.length)
    : [];
  if (old) detach(old);
  const m = modelOf(dev);
  const cur = m ? valuesFor(ctx, m, dev) : null;
  const extras = new Map();
  const extraLinks = new Map();
  let mapper = null;
  const target = (ref) => {
    if (!mapper) {
      const oldT = before.appId ? model({ ...dev, pid: before.pid ?? dev.pid, appId: before.appId }) ?? null : null;
      const oldModel = oldT?.template ? deviceModelOf(oldT, B.etsDevices?.get(dev.ets?.id)) : oldT;
      mapper = m ? comRefMapper({ oldAppId: before.appId ?? '', oldModel, newModel: m, newValues: cur }) : () => null;
    }
    return mapper(ref);
  };
  if (rawLinks.length) {
    let lostLinks = 0;
    for (const x of rawLinks) {
      const to = target(splitComObjectRef(x.refId).ref);
      if (!to) { lostLinks += x.gas.length; continue; }
      const ref = withModuleInstance(to.ref);
      extraLinks.set(ref, [...new Set([...(extraLinks.get(ref) ?? []), ...x.gas])]);
    }
    if (lostLinks) {
      warn('comLinks', lostLinks === 1
        ? N_('Gerät „{device}“: 1 Verknüpfung auf eine nicht übernommene Gruppenadresse der alten Applikation entfällt.')
        : N_('Gerät „{device}“: {count} Verknüpfungen auf nicht übernommene Gruppenadressen der alten Applikation entfallen.'),
      { device: label(dev), count: lostLinks });
    }
  }
  if (overrides.length) {
    const lost = new Set();
    for (const o of overrides) {
      const to = target(splitComObjectRef(o.refId).ref);
      if (!to) { lost.add(o.comKey); continue; }
      const attrs = dev.coms !== undefined ? Object.fromEntries(Object.entries(o.attrs).filter(([k]) => !COM_SETTING_ATTRS.has(k))) : o.attrs;
      const ref = withModuleInstance(to.ref);
      if (Object.keys(attrs).length && !extras.has(ref)) extras.set(ref, attrs);
    }
    if (lost.size) {
      warn('comOverrides', lost.size === 1
        ? N_('Gerät „{device}“: 1 eigene KO-Einstellung (Flags, Priorität, Datentyp, Beschreibung) der alten Applikation entfällt.')
        : N_('Gerät „{device}“: {count} eigene KO-Einstellungen (Flags, Priorität, Datentyp, Beschreibung) der alten Applikation entfallen.'),
      { device: label(dev), count: lost.size });
    }
  }
  const settings = Object.entries(dev.coms ?? {}).filter(([, x]) => hasComSettings(x));
  const keys = [...desired].filter(([, l]) => l.length).map(([k]) => k);
  if (!keys.length && !extras.size && !extraLinks.size && !settings.length) return !!old;
  if (!m) { warn('modelMissing', N_('Gerät „{device}“: Applikation nicht lesbar – Verknüpfungen nicht exportiert.'), { device: label(dev) }); return !!old; }
  const byRef = new Map();
  const linksOf = new Map();
  const entry = (ref) => { if (!byRef.has(ref)) byRef.set(ref, { RefId: ref }); return byRef.get(ref); };
  for (const key of keys) {
    const ref = comRefFor(ctx, m, dev.appId, key, cur);
    if (!ref) { warn('comMissing', N_('Gerät „{device}“: Verknüpfung eines Kommunikationsobjekts, das es in der Applikation nicht gibt – nicht exportiert.'), { device: label(dev) }); continue; }
    const list = desired.get(key);
    Object.assign(entry(ref), connectorStyle ? {} : { Links: linksAttr(ctx, list) });
    linksOf.set(ref, list);
  }
  for (const [ref, attrs] of extras) Object.assign(entry(ref), attrs);
  for (const [ref, gas] of extraLinks) {
    const all = [...new Set([...(linksOf.get(ref) ?? []), ...gas])];
    linksOf.set(ref, all);
    Object.assign(entry(ref), connectorStyle ? {} : { Links: linksAttr(ctx, all) });
  }
  for (const [ref, x] of settings) {
    if (!m.coms?.[resolveModelKey(m.coms, `${dev.appId}_${ref}`)]) { warn('comSettingMissing', N_('Gerät „{device}“: eigene Einstellungen eines Kommunikationsobjekts, das es in der Applikation nicht gibt – nicht exportiert.'), { device: label(dev) }); continue; }
    Object.assign(entry(withModuleInstance(unpadIds(ref))), comSettingsAttrs(x));
  }
  if (!byRef.size) return !!old;
  const cois = ensureChild(dEl, 'ComObjectInstanceRefs');
  for (const a of byRef.values()) {
    const c = el('ComObjectInstanceRef', puid12(orderComAttrs(a)));
    if (connectorStyle && linksOf.has(a.RefId)) setComLinks(ctx, c, linksOf.get(a.RefId));
    cois.children.push(c);
  }
  return true;
}

export function dropInstanceComRefs(ctx, dEl, ids) {
  const cois = child(dEl, 'ComObjectInstanceRefs');
  if (!cois) return false;
  const keep = cois.children.filter((c) => !(c.name === 'ComObjectInstanceRef' && refInInstances(c.attrs.RefId, ids)));
  if (keep.length === cois.children.length) return false;
  cois.children = keep;
  if (!keep.length) ctx.detach(cois);
  delete dEl.attrs.CommunicationPartLoaded;
  return true;
}

const cut255 = (s) => (s.length > 255 ? [...s].slice(0, 255).join('') : s);
const MODULE_REF = /^MD-\d+_M-\d+_MI-/;
export function syncDerivedComTexts(ctx, dev, dEl, { fresh = false, only = null } = {}) {
  const { ets5, states, modelOf, puid12, ensureChild } = ctx;
  if (!fresh && !states.has(dev.id)) return;
  const cois = child(dEl, 'ComObjectInstanceRefs');
  const derived = new Map();
  const m = dev.appId ? modelOf(dev) : null;
  if (!m) return;
  const cur = valuesFor(ctx, m, dev);
  if (!ctx.visibleOf.has(cur)) ctx.visibleOf.set(cur, visibleComs(m, cur));
  for (const { refs } of ctx.visibleOf.get(cur).values()) {
    for (const id of refs) {
      const c = m.coms?.[id];
      if (!c) continue;
      const a = {};
      if (ets5) {
        if (!c.tpr) continue;
        if (c.text?.includes('{{')) a.Text = cut255(comName(m, cur, c));
        if (c.fn?.includes('{{')) a.FunctionText = cut255(comFunctionText(m, cur, c));
      } else {
        a.Text = comName(m, cur, c);
        a.FunctionText = comFunctionText(m, cur, c);
      }
      if (Object.keys(a).length) derived.set(unpadIds(id.slice(dev.appId.length + 1)), a);
    }
  }
  if (!cois && (!ets5 || !derived.size)) return;
  const box = cois ?? ensureChild(dEl, 'ComObjectInstanceRefs');
  const seen = new Set();
  for (const c of kids(box, 'ComObjectInstanceRef')) {
    const ref = unpadIds(splitComObjectRef(c.attrs.RefId).ref);
    const mine = !seen.has(ref) ? derived.get(ref) : null;
    seen.add(ref);
    if (only && !only.has(c)) continue;
    let want;
    if (ets5) {
      want = { ...Object.fromEntries(Object.entries(c.attrs).filter(([k]) => !COM_DERIVED_ATTRS.includes(k))), ...mine };
    } else {
      want = { ...c.attrs };
      if (!MODULE_REF.test(c.attrs.RefId ?? '')) for (const k of COM_DERIVED_ATTRS) if (want[k] !== undefined && (want[k] === '' || want[k] === derived.get(ref)?.[k])) delete want[k];
    }
    if (Object.keys(want).length !== Object.keys(c.attrs).length || Object.entries(want).some(([k, v]) => c.attrs[k] !== v)) c.attrs = orderComAttrs(want);
  }
  if (ets5 && !only) for (const [ref, a] of derived) if (!seen.has(ref)) box.children.push(el('ComObjectInstanceRef', puid12(orderComAttrs({ RefId: withModuleInstance(ref), ...a }))));
  dropBareComInstances(ctx, dEl);
}
export function setFreshComTexts(ctx, dev, dEl, fresh) {
  const hints = ctx.linkHints?.(dev);
  if (!hints?.textsOf) return false;
  const texts = new Map();
  for (const c of fresh) {
    const t = hints.textsOf(c.attrs.RefId);
    if (!t) return false;
    texts.set(c, t);
  }
  const seen = new Set();
  for (const c of kids(child(dEl, 'ComObjectInstanceRefs'), 'ComObjectInstanceRef')) {
    const ref = unpadIds(splitComObjectRef(c.attrs.RefId).ref);
    const mine = !seen.has(ref) ? texts.get(c) : null;
    seen.add(ref);
    if (!texts.has(c)) continue;
    const want = { ...Object.fromEntries(Object.entries(c.attrs).filter(([k]) => !COM_DERIVED_ATTRS.includes(k))), ...mine };
    if (Object.keys(want).length !== Object.keys(c.attrs).length || Object.entries(want).some(([k, v]) => c.attrs[k] !== v)) c.attrs = orderComAttrs(want);
  }
  return true;
}
export function dropBareComInstances(ctx, dEl) {
  const box = child(dEl, 'ComObjectInstanceRefs');
  if (!box) return;
  box.children = box.children.filter((c) => !(c.name === 'ComObjectInstanceRef' && !c.children.length && Object.keys(c.attrs).every((k) => k === 'RefId')));
  if (!box.children.length) ctx.detach(box);
}

export function mergeComSettings(ctx, dev, dEl) {
  const { puid12, detach, ensureChild, dropped } = ctx;
  const cois = child(dEl, 'ComObjectInstanceRefs');
  const inst = (cois?.children ?? []).filter((c) => c.name === 'ComObjectInstanceRef').map((c) => ({ c, ref: unpadIds(splitComObjectRef(c.attrs.RefId).ref) }));
  const raw = comSettingsOf(inst.map((x) => ({ ref: x.ref, attrs: x.c.attrs })));
  const want = dev.coms ?? {};
  const gone = dropped.get(dev.id);
  const refs = [...new Set([...Object.keys(raw), ...Object.keys(want)])].filter((r) => !refInInstances(r, gone) && !sameComSettings(raw[r], want[r]));
  if (!refs.length) return null;
  const box = cois ?? ensureChild(dEl, 'ComObjectInstanceRefs');
  let comm = false;
  const bare = (attrs) => Object.keys(attrs).every((k) => k === 'Id' || k === 'RefId' || k === 'ChannelId');
  for (const r of refs) {
    const s = hasComSettings(want[r]) ? want[r] : null;
    const before = comSettingsAttrs(raw[r]);
    const after = comSettingsAttrs(s);
    if (['Priority', ...Object.values(COM_FLAGS)].some((k) => before[k] !== after[k])) comm = true;
    const mine = inst.filter((x) => x.ref === r);
    if (!mine.length) {
      if (s) box.children.push(el('ComObjectInstanceRef', puid12(orderComAttrs({ RefId: withModuleInstance(r), ...after }))));
      continue;
    }
    mine.forEach((x, i) => {
      const rest = Object.fromEntries(Object.entries(x.c.attrs).filter(([k]) => !COM_SETTING_ATTRS.has(k) || COM_DERIVED_ATTRS.includes(k)));
      x.c.attrs = orderComAttrs(i === 0 ? { ...rest, ...after } : rest);
    });
    const empty = new Set(mine.filter((x) => !x.c.children.length && bare(x.c.attrs)).map((x) => x.c));
    if (empty.size) box.children = box.children.filter((c) => !empty.has(c));
  }
  if (!box.children.length) detach(box);
  return { comm };
}

export function mergeLinks(ctx, dev, dEl, desired, base) {
  const { B, warn, puid12, detach, ensureChild, modelOf } = ctx;
  const keys = new Set([...desired.keys(), ...base.keys()]);
  const diff = [...keys].filter((k) => !sameList(desired.get(k) ?? [], base.get(k) ?? []));
  if (!diff.length) return false;
  const hints = ctx.linkHints?.(dev) ?? null;
  let held;
  const model = () => (held === undefined ? (held = modelOf(dev)) : held);
  const cois = ensureChild(dEl, 'ComObjectInstanceRefs');
  const keyOf = (c) => {
    const s = splitComObjectRef(c.attrs.RefId);
    const hinted = hints?.keyOf(s.ref);
    if (hinted !== undefined) return hinted;
    const m = model();
    const co = m?.coms?.[resolveModelKey(m?.coms, `${dev.appId}_${s.ref}`)];
    return (co && comKey(dev.appId, co.oid)) ?? s.comKey;
  };
  if (!hints) model();
  const entries = cois.children.filter((c) => c.name === 'ComObjectInstanceRef').map((c) => ({ c, key: keyOf(c) }));
  let cur = null;
  for (const key of diff) {
    const list = desired.get(key) ?? [];
    const mine = entries.filter((x) => x.key === key);
    const keepRaw = mine.flatMap((x) => comLinksOf(ctx, x.c)).filter((g) => !B.mapped.has(g) && !list.includes(g));
    const all = [...list, ...new Set(keepRaw)];
    if (mine.length) {
      const target = mine.find((x) => comLinksOf(ctx, x.c).length) ?? mine[0];
      for (const x of mine) if (x !== target && comLinksOf(ctx, x.c).length) setComLinks(ctx, x.c, []);
      setComLinks(ctx, target.c, all);
      const bare = (c) => !c.children.length && Object.keys(c.attrs).every((k) => k === 'Id' || k === 'RefId' || k === 'ChannelId' || k === 'Puid');
      if (!all.length && bare(target.c)) cois.children = cois.children.filter((c) => c !== target.c);
      continue;
    }
    if (!all.length) continue;
    let ref = hints?.refOf(key) ?? null;
    if (!ref) {
      const m = model();
      if (!m) { warn('modelMissing', N_('Gerät „{device}“: Applikation nicht lesbar – Verknüpfungen nicht exportiert.'), { device: label(dev) }); continue; }
      cur ??= valuesFor(ctx, m, dev);
      ref = comRefFor(ctx, m, dev.appId, key, cur);
      if (!ref) { warn('comMissing', N_('Gerät „{device}“: Verknüpfung eines Kommunikationsobjekts, das es in der Applikation nicht gibt – nicht exportiert.'), { device: label(dev) }); continue; }
    }
    hints?.created?.(ref, key);
    const c = el('ComObjectInstanceRef', puid12({ RefId: ref }));
    setComLinks(ctx, c, all);
    cois.children.push(c);
    ctx.createdComs?.add(c);
  }
  if (!cois.children.length) detach(cois);
  return true;
}
