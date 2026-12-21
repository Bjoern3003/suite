
export const RF_OBJECT_TYPE = 19;
const ROUTER_OBJECT_TYPE = 6;
const ETS_ORIGIN = { kind: 'ets', what: 'rfConfig' };

const object = () => ({ type: RF_OBJECT_TYPE, occurrence: 0 });
const ignoreMissing = () => [{ cause: 'ResourceNotFound', ignore: true }];

function writeProp(pid, inline, { start, count, ignore = false } = {}) {
  return {
    op: 'WriteProp', ObjType: RF_OBJECT_TYPE, Occurrence: 0, PropId: pid, ...(start !== undefined ? { StartElement: start } : {}), ...(count > 1 ? { Count: count } : {}), Verify: true, InlineData: inline,
    object: object(), dataFrom: 'inline', ...(ignore ? { onError: ignoreMissing() } : {}), origin: { ...ETS_ORIGIN },
  };
}
function readWriteProp(pid, inline, { ignore = false, disconnected = false } = {}) {
  return {
    op: 'ReadWriteProp', ObjType: RF_OBJECT_TYPE, Occurrence: 0, PropId: pid, StartElement: 1, Count: 1, Verify: true, InlineData: inline,
    object: object(), dataFrom: 'inline', ...(disconnected ? { disconnected: true } : {}), ...(ignore ? { onError: ignoreMissing() } : {}), origin: { ...ETS_ORIGIN },
  };
}

const typeOf = (s) => s.target?.objectType ?? s.ObjType ?? s.object?.type;
const isRouterLsm = (op) => (s) => s.op === op && typeOf(s) === ROUTER_OBJECT_TYPE;
const lastIndex = (list, fn) => { for (let i = list.length - 1; i >= 0; i--) if (fn(list[i])) return i; return -1; };
const firstIndex = (list, fn) => list.findIndex(fn);

function insertions(list, { mask, rf, tables, full, group, cfg }) {
  const out = [];
  const add = (at, steps) => { if (at >= 0 && steps.length) out.push({ at, steps }); };
  const end = (() => { const d = lastIndex(list, (s) => s.op === 'Disconnect'); return d >= 0 ? d : list.length; })();
  const doa = String(rf.doa ?? '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (mask === 0x2920) {
    const multi = rf.selfMulti === true;
    const unload = firstIndex(list, isRouterLsm('Unload'));
    const load = firstIndex(list, isRouterLsm('Load'));
    const p57 = lastIndex(list, (s) => s.op === 'WriteProp' && typeOf(s) === ROUTER_OBJECT_TYPE && s.PropId === 57);
    if (group && multi && unload >= 0) add(unload + 1, [writeProp(82, '0000', { start: 0 }), writeProp(83, '0000', { start: 0 })]);
    if (full && multi && load >= 0) add(load + 1, [writeProp(78, '01')]);
    if (full) {
      const a = lastIndex(list, (x) => x.op === 'Unload' || x.op === 'ClearLCFilterTable');
      const c = firstIndex(list, (x) => x.op === 'Connect');
      add(a >= 0 ? a + 1 : c >= 0 ? c + 1 : 0, [multi ? readWriteProp(51, '01', { disconnected: true }) : readWriteProp(51, '00', { ignore: true })]);
    }
    const firstCompleted = firstIndex(list, (s) => s.op === 'LoadCompleted');
    const tablesAt = p57 >= 0 ? p57 + 1 : firstCompleted >= 0 ? firstCompleted : end;
    if (group && multi && (tables?.p82 || tables?.p83)) add(tablesAt, [...(tables.p82 ? [writeProp(82, tables.p82, { count: tables.p82.length / 22 })] : []), ...(tables.p83 ? [writeProp(83, tables.p83, { count: tables.p83.length / 6 })] : [])]);
    const tail = [];
    if (cfg && multi) tail.push(writeProp(92, '00'), writeProp(93, '0000', { start: 0, ignore: true }), writeProp(94, '0000', { start: 0, ignore: true }));
    if (cfg && doa.length === 12 && rf.rfInterface !== true) tail.push(writeProp(56, doa));
    add(end, tail);
    return out;
  }
  const multi = rf.deviceMulti === true;
  const lsmOf = (s) => s.LsmIdx ?? s.target?.lsm;
  const addrUnload = (() => { const i = firstIndex(list, (s) => s.op === 'Unload' && (lsmOf(s) === 1 || typeOf(s) === 1)); return i; })();
  if (full) {
    const a = lastIndex(list, (x) => x.op === 'Unload' || x.op === 'ClearLCFilterTable');
    const c = firstIndex(list, (x) => x.op === 'Connect');
    add(a >= 0 ? a + 1 : c >= 0 ? c + 1 : 0, [multi ? readWriteProp(51, '01', { disconnected: true }) : readWriteProp(51, '00', { ignore: true })]);
  }
  if (group && multi && addrUnload >= 0) add(addrUnload + 1, [writeProp(76, '0000', { start: 0 }), writeProp(77, '0000', { start: 0 })]);
  const firstDone = firstIndex(list, (s) => s.op === 'LoadCompleted');
  const lastRestart = lastIndex(list, (s) => s.op === 'Restart');
  const masterReset = lastIndex(list, (s) => s.op === 'MasterReset' && s.EraseCode === 1);
  const tablesAt = firstDone >= 0 ? firstDone : lastRestart >= 0 ? lastRestart : masterReset >= 0 ? masterReset : end;
  if (group && multi) add(tablesAt, [...(tables?.p76 ? [writeProp(76, tables.p76, { count: tables.p76.length / 22 })] : []), ...(tables?.p77 ? [writeProp(77, tables.p77, { count: tables.p77.length / 6 })] : []), writeProp(88, '00')]);
  const image = lastIndex(list, (s) => s.op === 'LoadImageProp');
  const restart = lastIndex(list, (s) => s.op === 'Restart');
  const after = image >= 0 ? image + 1 : restart >= 0 ? restart : end;
  const tail = [];
  if (cfg && multi) tail.push(writeProp(92, '00'));
  if (cfg && (rf.retransmitter === true || rf.retransmitterCapable === true)) tail.push(rf.retransmitter === true ? writeProp(57, '01') : writeProp(57, '00', { ignore: true }));
  if (cfg && multi) tail.push(writeProp(93, '0000', { start: 0, ignore: true }), writeProp(94, '0000', { start: 0, ignore: true }));
  add(after, tail);
  return out;
}

export function withRfSteps(steps, { mask, rf, sub = 'all', cfg = false, tables = null } = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const full = sub === 'all';
  const group = full || sub === 'grp' || sub === 'par,grp';
  const cfgPart = full || cfg === true;
  if (!rf?.rf || !(group || cfgPart) || ![0x2920, 0x2705, 0x27b0].includes(mask)) return { steps: list, inserted: false };
  const ins = insertions(list, { mask, rf, tables, full, group, cfg: cfgPart });
  if (!ins.length) return { steps: list, inserted: false };
  const out = [];
  for (let i = 0; i <= list.length; i++) {
    for (const x of ins) if (x.at === i) out.push(...x.steps);
    if (i < list.length) out.push(list[i]);
  }
  if (full && mask !== 0x2920 && rf.deviceMulti === true && !out.some((s) => s.op === 'MasterReset' && s.EraseCode === 1)) {
    const r = lastIndex(out, (s) => s.op === 'Restart');
    if (r >= 0) out.splice(r, 1, { op: 'MasterReset', EraseCode: 1, ChannelNumber: 0, origin: { ...ETS_ORIGIN } });
    else { const d = lastIndex(out, (s) => s.op === 'Disconnect'); out.splice(d >= 0 ? d : out.length, 0, { op: 'MasterReset', EraseCode: 1, ChannelNumber: 0, origin: { ...ETS_ORIGIN } }); }
  }
  return { steps: out, inserted: true };
}
