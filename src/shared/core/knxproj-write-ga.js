import { isFree } from './group-free.js';
import { writeComment, withKey, collectIds } from './knxproj-write-helpers.js';
import { secAttr, setOrdered } from './knxproj-write-maps.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

export function writeGroupAddresses(ctx) {
  const { removed, project, B, gaKey, inst, caps, reuseId, puidFor, existing, ensureChild, setAttr, setReq, arrange, used, sweepRemoved, gaElId } = ctx;
  const gaMissing = !child(inst, 'GroupAddresses');
  const gasEl = ensureChild(inst, 'GroupAddresses');
  const rangesEl = ensureChild(gasEl, 'GroupRanges');
  const gaState = project.groupAddresses?.mains ?? [];
  const gaEls = new Map();
  const synth = (n, level, abs) => !n.ets?.id && B.synthGa.has(`${level}:${abs}:${n.name ?? ''}`);
  const prepare = (n, level, abs, name) => {
    const e = existing(n.ets?.id, name);
    if (e) used.add(e);
    gaEls.set(n.id, e);
    return e;
  };
  for (const m of gaState) {
    const ma = m.address << 11;
    prepare(m, 1, ma, 'GroupRange');
    for (const mi of m.middles ?? []) {
      const mia = ma | (mi.address << 8);
      prepare(mi, 2, mia, 'GroupRange');
      for (const g of mi.addresses ?? []) prepare(g, 3, mia | g.address, 'GroupAddress');
    }
    for (const g of m.addresses ?? []) prepare(g, 3, ma | g.address, 'GroupAddress');
  }
  const needEl = (n, level, abs, kidsList) => {
    if (gaEls.get(n.id)) return true;
    if (!synth(n, level, abs)) return true;
    return kidsList.some((k) => !gaEls.get(k.n.id) && k.need);
  };
  let gaSecDropped = 0;
  const setSec = (e, security) => {
    if (caps.groupSecurity) { setAttr(e, 'Security', secAttr(security)); return; }
    if (security && security !== 'auto') gaSecDropped++;
  };
  const gaFieldsRange = (n, e, b, level, abs) => {
    const isNewEl = !b;
    if (isNewEl || (n.name ?? '') !== (b.name ?? '')) setReq(e, 'Name', n.name ?? '');
    if (isNewEl || abs !== b.abs) { setReq(e, 'RangeStart', abs); setReq(e, 'RangeEnd', abs + (level === 1 ? 2047 : 255)); }
    if (isNewEl || (n.description ?? '') !== (b.description ?? '')) setAttr(e, 'Description', n.description);
    if (level <= 2 && (isNewEl || (n.security ?? 'auto') !== (b.security ?? 'auto'))) setSec(e, n.security);
    gaExtras(n, e);
  };
  const gaExtras = (n, e) => {
    writeComment(e, 'Comment', n.comment, 16, setOrdered);
    if (n.unfiltered !== undefined && !!n.unfiltered !== (e.attrs.Unfiltered === 'true' || e.attrs.Unfiltered === '1')) setOrdered(e, 'Unfiltered', n.unfiltered ? 'true' : null);
  };
  const gaFields = (n, e, b, abs) => {
    const isNewEl = !b;
    if (isNewEl || abs !== b.abs) setReq(e, 'Address', abs);
    if (isNewEl || (n.name ?? '') !== (b.name ?? '')) setReq(e, 'Name', n.name ?? '');
    if (isNewEl || (n.description ?? '') !== (b.description ?? '')) setAttr(e, 'Description', n.description);
    if (isNewEl || (n.dpt ?? '') !== (b.dpt ?? '')) setAttr(e, 'DatapointType', n.dpt);
    if (isNewEl || !!n.central !== !!b.central) setAttr(e, 'Central', n.central ? 'true' : null);
    const secChanged = isNewEl || (n.security ?? 'auto') !== (b.security ?? 'auto');
    if (secChanged) setSec(e, n.security);
    const storedKey = project.groupKeys?.[n.id];
    if (caps.groupSecurity && (n.security === 'on' || ((n.security ?? 'auto') === 'auto' && n.keyed === true)) && storedKey && e.attrs.Key !== storedKey) {
      if ('Key' in e.attrs) e.attrs.Key = storedKey; else e.attrs = withKey(e.attrs, storedKey);
    } else if (secChanged && caps.groupSecurity && n.security === 'on' && !e.attrs.Key) e.attrs = withKey(e.attrs, gaKey(n));
    else if (isNewEl && caps.groupSecurity && (n.security ?? 'auto') === 'auto' && n.keyed === true && !e.attrs.Key) e.attrs = withKey(e.attrs, gaKey(n));
    else if (secChanged && caps.groupSecurity && n.security === 'off' && e.attrs.Key !== undefined) delete e.attrs.Key;
    else if (caps.groupSecurity && (n.security ?? 'auto') === 'auto' && n.keyed !== true && e.attrs.Key !== undefined && project.groupKeysRetired?.includes(n.id)) delete e.attrs.Key;
    gaExtras(n, e);
  };
  const newRange = (n) => { const id = reuseId('GR', n?.ets?.id); return el('GroupRange', { Id: id, Name: '', RangeStart: '0', RangeEnd: '0', Puid: puidFor(n, id) }); };
  const newGa = (n) => { const id = reuseId('GA', n?.ets?.id); return el('GroupAddress', { Id: id, Address: '1', Name: '', Puid: puidFor(n, id) }); };
  const gaElement = (g, abs) => {
    let ge = gaEls.get(g.id);
    if (!ge) { ge = newGa(g); gaEls.set(g.id, ge); used.add(ge); }
    gaFields(g, ge, B.ga.get(g.ets?.id), abs);
    gaElId.set(g.id, ge.attrs.Id);
    return ge;
  };
  const mainEls = [];
  for (const m of gaState) {
    const ma = m.address << 11;
    const middles = (m.middles ?? []).map((mi) => {
      const mia = ma | (mi.address << 8);
      const gas = (mi.addresses ?? []).map((g) => ({ n: g, abs: mia | g.address, need: true }));
      return { n: mi, abs: mia, gas, need: needEl(mi, 2, mia, gas) };
    });
    const direct = (m.addresses ?? []).map((g) => ({ n: g, abs: ma | g.address, need: true }));
    const need = needEl(m, 1, ma, [...middles, ...direct]);
    let mEl = gaEls.get(m.id);
    if (need && !mEl) { mEl = newRange(m); gaEls.set(m.id, mEl); used.add(mEl); }
    if (mEl) { gaFieldsRange(m, mEl, B.ga.get(m.ets?.id), 1, ma); gaElId.set(m.id, mEl.attrs.Id); mainEls.push(mEl); }
    const midEls = [];
    for (const x of middles) {
      let e = gaEls.get(x.n.id);
      if (x.need && !e) { e = newRange(x.n); gaEls.set(x.n.id, e); used.add(e); }
      if (e) { gaFieldsRange(x.n, e, B.ga.get(x.n.ets?.id), 2, x.abs); gaElId.set(x.n.id, e.attrs.Id); midEls.push(e); }
      const gaList = x.gas.map((g) => gaElement(g.n, g.abs));
      if (e) arrange(e, 'GroupAddress', gaList, { keepOrder: true });
    }
    if (mEl) arrange(mEl, 'GroupRange', midEls, { keepOrder: true });
    if (direct.length && mEl) {
      const gaList = direct.map((g) => gaElement(g.n, g.abs));
      arrange(mEl, 'GroupAddress', gaList, { keepOrder: true });
    }
  }
  if (isFree(project.groupAddresses)) {
    const rangeFields = (n, e, b) => {
      const isNewEl = !b;
      if (isNewEl || (n.name ?? '') !== (b.name ?? '')) setReq(e, 'Name', n.name ?? '');
      if (isNewEl || n.start !== b.start) setReq(e, 'RangeStart', n.start);
      if (isNewEl || n.end !== b.end) setReq(e, 'RangeEnd', n.end);
      if (isNewEl || (n.description ?? '') !== (b.description ?? '')) setAttr(e, 'Description', n.description);
      if (isNewEl ? n.security && n.security !== 'auto' : (n.security ?? 'auto') !== (b.security ?? 'auto')) setSec(e, n.security);
      gaExtras(n, e);
    };
    const claim = (n, name) => {
      const e = existing(n.ets?.id, name);
      if (e) { used.add(e); gaEls.set(n.id, e); }
    };
    const claimAll = (n) => {
      claim(n, 'GroupRange');
      for (const g of n.addresses ?? []) claim(g, 'GroupAddress');
      for (const c of n.ranges ?? []) claimAll(c);
    };
    for (const r of project.groupAddresses.ranges ?? []) claimAll(r);
    const rangeEl = (n) => {
      let e = gaEls.get(n.id);
      if (!e) { e = newRange(n); gaEls.set(n.id, e); used.add(e); }
      rangeFields(n, e, B.ga.get(n.ets?.id));
      gaElId.set(n.id, e.attrs.Id);
      arrange(e, 'GroupRange', (n.ranges ?? []).map(rangeEl), { keepOrder: true });
      const gas = (n.addresses ?? []).map((g) => gaElement(g, g.address));
      arrange(e, 'GroupAddress', gas, { keepOrder: true });
      return e;
    };
    mainEls.push(...(project.groupAddresses.ranges ?? []).map(rangeEl));
  }
  arrange(rangesEl, 'GroupRange', mainEls, { keepOrder: true });
  sweepRemoved(gasEl, ['GroupRange', 'GroupAddress']);
  const removedGaIds = new Set([...removed].flatMap((e) => collectIds(e, ['GroupAddress', 'GroupRange'])));
  return { gaMissing, gasEl, rangesEl, removedGaIds, gaSecDropped };
}
