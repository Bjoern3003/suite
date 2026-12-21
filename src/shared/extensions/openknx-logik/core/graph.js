
export const FN_OFF = '0';
export const FN_TIMER = '5';
const DPT_SUFFIXES = ['1', '2', '3Dir', '3Dim', '5', '5001', '6', '7', '8', '9', '12', '13', '14', '16', '17'];
export const STEP_SUFFIXES = [
  'OStair', 'OStairtimeTime', 'OStairtimeBase', 'ORetrigger', 'OStairOff', 'OBlinkTime', 'OBlinkBase',
  'ODelay', 'ODelayOnTime', 'ODelayOnBase', 'ODelayOnRepeat', 'ODelayOnReset', 'ODelayOffTime', 'ODelayOffBase', 'ODelayOffRepeat', 'ODelayOffReset',
  'OOutputFilter', 'ORepeat', 'ORepeatOnTime', 'ORepeatOnBase', 'ORepeatOffTime', 'ORepeatOffBase',
  'OLockEnabled', 'OLockKind', 'OLockFunction', 'OLockFunctionRel', 'OLockTriggerLock', 'OLockTriggerUnlock',
  'OInternalOn', 'OInternalOff', 'ODpt', 'OSendOnChange',
  ...['On', 'Off'].flatMap((w) => [`O${w}All`, `O${w}KOKind`, `O${w}KONumber`, `O${w}KONumberRel`, `O${w}Function`, ...DPT_SUFFIXES.map((d) => `O${w}Dpt${d}`)]),
];
export const ENUM_SUFFIXES = ['OOnFunction', 'OOffFunction'];
export const CHANNEL_SUFFIXES = [
  'Logic', 'Disable', 'Name', 'NameDisplay', 'NameOutput', 'NameInput1', 'NameInput2',
  'OOnKOSend', 'OOffKOSend', 'OOnKOSendNumber', 'OOffKOSendNumber', 'OOnKOSendNumberRel', 'OOffKOSendNumberRel',
  'E1', 'E2', 'E1Convert', 'E2Convert', 'E1ConvertInt', 'E2ConvertInt', 'E1ConvertFloat', 'E2ConvertFloat',
  'E1UseOtherKO', 'E2UseOtherKO', 'E1OtherKO', 'E2OtherKO', 'E1OtherKORel', 'E2OtherKORel',
  'I1', 'I2', 'I1InternalInputType', 'I2InternalInputType', 'I1Kind', 'I2Kind', 'I1Function', 'I2Function', 'I1FunctionRel', 'I2FunctionRel', 'I1Name', 'I2Name',
  ...STEP_SUFFIXES,
];
export const PORT_LABEL = { E1: 'E1', E2: 'E2', I1: 'I3', I2: 'I4' };
export const OUT_LABEL = 'A';
export const FN_ICON = { 1: 'gate-and', 2: 'gate-or', 3: 'gate-xor', 4: 'gate-buffer', 5: 'timer-outline', 6: 'toggle-switch-outline' };
export const FN_ICON_OTHER = 'function-variant';
export const fnIcon = (fnId) => FN_ICON[String(fnId)] ?? FN_ICON_OTHER;

const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const channelNode = (c) => `c:${c}`;

export const STEP_ICON = { stair: 'stairs', delayOn: 'timer-sand', delayOff: 'timer-sand-complete', filter: 'filter-outline', repeatOn: 'repeat', repeatOff: 'repeat', lock: 'lock-outline', internal: 'swap-horizontal', dpt: 'export', values: 'arrow-right-bold-outline' };
const MAX_CHANNEL = 99;
const BASE_MS = { 3: 100, 0: 1000, 1: 60000, 2: 3600000 };
const DPT_OF = { 0: '1', 1: '2', 17: '3', 2: '5', 3: '5001', 4: '6', 5: '7', 6: '8', 7: '9', 13: '12', 14: '13', 15: '14', 8: '16', 9: '17', 10: '232' };
export const DPT_NAME = { 0: 'DPT 1', 1: 'DPT 2', 17: 'DPT 3', 2: 'DPT 5', 3: 'DPT 5.001', 4: 'DPT 6', 5: 'DPT 7', 6: 'DPT 8', 7: 'DPT 9', 13: 'DPT 12', 14: 'DPT 13', 15: 'DPT 14', 8: 'DPT 16.001', 9: 'DPT 17.001', 10: 'DPT 232' };
const FIXED_DPT = new Set(['2', '3', '232']);

export function stepsOf(v, c) {
  const n = (sfx, d) => num(v(sfx, String(d)), d);
  const ms = (time, base, dTime, dBase) => n(time, dTime) * (BASE_MS[n(base, dBase)] ?? 1000);
  const steps = [];
  const add = (kind, o = {}) => steps.push({ kind, icon: STEP_ICON[kind], ...o });
  if (n('OStair', 0) === 1) add('stair', { ms: ms('OStairtimeTime', 'OStairtimeBase', 30, 0), retrigger: n('ORetrigger', 1) !== 0, off: n('OStairOff', 1) === 1, blinkMs: ms('OBlinkTime', 'OBlinkBase', 0, 3) });
  if (n('ODelay', 0) === 1) {
    for (const w of ['On', 'Off']) {
      const t = ms(`ODelay${w}Time`, `ODelay${w}Base`, 0, 3);
      if (t > 0) add(`delay${w}`, { ms: t, repeat: n(`ODelay${w}Repeat`, 0), reset: n(`ODelay${w}Reset`, 1) });
    }
  }
  const filter = n('OOutputFilter', 0);
  if (filter >= 1 && filter <= 3) add('filter', { mode: filter });
  if (n('ORepeat', 0) === 1) {
    for (const w of ['On', 'Off']) { const t = ms(`ORepeat${w}Time`, `ORepeat${w}Base`, 0, 3); if (t > 0) add(`repeat${w}`, { ms: t }); }
  }
  const lock = n('OLockEnabled', 0);
  if (lock === 1 || lock === 2) {
    const raw = n('OLockKind', 1) === 2 ? c + n('OLockFunctionRel', 0) : n('OLockFunction', 1);
    const channel = raw >= 1 && raw <= MAX_CHANNEL ? raw : null;
    add('lock', { inverted: lock === 2, channel, onLock: n('OLockTriggerLock', 0), onUnlock: n('OLockTriggerUnlock', 0) });
  }
  const iOn = n('OInternalOn', 1) === 1; const iOff = n('OInternalOff', 1) === 1;
  if (!iOn || !iOff) add('internal', { on: iOn, off: iOff });
  const dpt = n('ODpt', 0); const onChange = n('OSendOnChange', 0) === 1;
  if (dpt !== 0 || onChange) add('dpt', { dpt, onChange });
  const side = (w, dVal) => {
    const mode = n(`O${w}All`, 1);
    const o = { mode };
    if (mode === 1) { const d = DPT_OF[dpt] ?? '1'; o.dpt = d; o.fixed = FIXED_DPT.has(d); o.value = v(`O${w}Dpt${d}`, dVal); }
    else if (mode === 9) o.ko = { rel: n(`O${w}KOKind`, 1) === 2, number: n(`O${w}KONumber${n(`O${w}KOKind`, 1) === 2 ? 'Rel' : ''}`, 0) };
    else if (mode === 8) o.fn = v(`O${w}Function`, '1');
    return o;
  };
  const on = side('On', '1'); const off = side('Off', '0');
  const std = (s, val) => s.mode === 1 && s.dpt === '1' && num(s.value, -1) === val;
  if (dpt !== 0 || !std(on, 1) || !std(off, 0)) add('values', { on, off });
  return steps;
}

export function channelsFrom(values, kos, fnTexts = new Map()) {
  const byObject = new Map();
  for (const k of kos) if (k.objectName && !byObject.has(k.objectName)) byObject.set(k.objectName, k);
  const koNo = (c, sfx) => byObject.get(`LOG_KOf${c}${sfx}`)?.number ?? null;
  const out = [];
  const numbers = [...values.keys()].map((k) => /^LOG_f(\d+)Logic$/.exec(k)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  for (const c of numbers) {
    const v = (sfx, d = '') => (values.has(`LOG_f${c}${sfx}`) ? String(values.get(`LOG_f${c}${sfx}`)) : d);
    const fnId = v('Logic', FN_OFF);
    if (fnId === FN_OFF) continue;
    const ch = { c, fnId, fn: fnTexts.get(fnId) ?? fnId, suspended: v('Disable', '0') === '1', name: v('Name').trim() || v('NameDisplay').trim(), out: koNo(c, 'O'), outName: v('NameOutput').trim(), inputs: [], steps: [], sends: [] };
    if (fnId !== FN_TIMER) {
      const isDelta = (k) => v(`E${k}`, '0') !== '0' && ['Convert', 'ConvertInt', 'ConvertFloat'].some((n) => ['1', '3'].includes(v(`E${k}${n}`)));
      for (const k of [1, 2]) {
        const mode = v(`E${k}`, '0');
        if (mode === '0' && !isDelta(3 - k)) continue;
        const own = koNo(c, `E${k}`);
        const use = v(`E${k}UseOtherKO`, '0');
        let source = { type: 'own', ko: own };
        if (use === '1') source = { type: 'abs', ko: num(v(`E${k}OtherKO`)) };
        else if (use === '2') source = { type: 'rel', ko: own == null ? null : own + num(v(`E${k}OtherKORel`)) };
        ch.inputs.push({ key: `E${k}`, label: PORT_LABEL[`E${k}`], desc: v(`NameInput${k}`).trim(), inv: mode === '2', source });
      }
      for (const k of [1, 2]) {
        const mode = v(`I${k}`, '0');
        if (mode === '0') continue;
        let source;
        if (v(`I${k}InternalInputType`, '0') === '1') source = { type: 'status' };
        else if (v(`I${k}Kind`, '1') === '2') source = { type: 'channel', channel: c + num(v(`I${k}FunctionRel`)) };
        else source = { type: 'channel', channel: num(v(`I${k}Function`)) };
        ch.inputs.push({ key: `I${k}`, label: PORT_LABEL[`I${k}`], desc: v(`I${k}Name`).trim(), inv: mode === '2', source });
      }
    }
    ch.steps = stepsOf((sfx, d = '') => v(sfx, d), c);
    for (const w of ['On', 'Off']) {
      const kind = v(`O${w}KOSend`, '0');
      if (kind === '1') ch.sends.push({ side: w.toLowerCase(), type: 'abs', ko: num(v(`O${w}KOSendNumber`)) || null });
      else if (kind === '2') ch.sends.push({ side: w.toLowerCase(), type: 'rel', ko: ch.out == null ? null : ch.out + num(v(`O${w}KOSendNumberRel`)) });
    }
    out.push(ch);
  }
  return out;
}

export function buildGraph(channels, kos) {
  const nodes = new Map();
  const edges = [];
  const byNumber = new Map();
  const byObject = new Map();
  for (const k of kos) { if (!byNumber.has(k.number)) byNumber.set(k.number, k); if (k.objectName && !byObject.has(k.objectName)) byObject.set(k.objectName, k); }
  const chOfOut = new Map();
  for (const ch of channels) if (ch.out != null) chOfOut.set(ch.out, ch.c);
  const known = new Set(channels.map((c) => c.c));
  const inOwner = new Map();
  for (const ch of channels) for (const inp of ch.inputs) if ((inp.key === 'E1' || inp.key === 'E2') && inp.source.type === 'own' && inp.source.ko != null && !inOwner.has(inp.source.ko)) inOwner.set(inp.source.ko, { c: ch.c, key: inp.key });
  for (const ch of channels) nodes.set(channelNode(ch.c), { id: channelNode(ch.c), kind: 'ch', c: ch.c, name: ch.name, fn: ch.fn, fnId: ch.fnId, suspended: !!ch.suspended, inputs: ch.inputs, steps: ch.steps ?? [], out: ch.out, outName: ch.outName ?? '' });
  const gaNode = (ga) => {
    const id = `g:${ga.address}`;
    if (!nodes.has(id)) nodes.set(id, { id, kind: 'ga', address: ga.address, number: ga.number ?? null, name: ga.name ?? '', dpt: ga.dpt ?? '', path: ga.path ?? [] });
    return id;
  };
  const koNode = (n) => {
    const id = `k:${n}`;
    if (!nodes.has(id)) {
      const k = byNumber.get(n);
      nodes.set(id, { id, kind: 'ko', number: n, name: k?.name ?? '', func: k?.func ?? '', dpt: k?.dpt ?? '', flags: k?.flags ?? null, gas: k?.groupAddresses ?? [] });
    }
    return id;
  };
  const seen = new Set();
  const add = (e) => { const key = `${e.from}|${e.fromPort}|${e.to}|${e.toPort}`; if (!seen.has(key)) { seen.add(key); edges.push(e); } };

  for (const ch of channels) {
    const me = channelNode(ch.c);
    const outKo = ch.out != null ? byNumber.get(ch.out) : null;
    for (const ga of outKo?.groupAddresses ?? []) add({ from: me, fromPort: 'O', to: gaNode(ga), toPort: 'I', kind: 'ga' });
    for (const inp of ch.inputs) {
      const s = inp.source;
      if (s.type === 'own') {
        const ko = s.ko != null ? byNumber.get(s.ko) : null;
        for (const ga of ko?.groupAddresses ?? []) add({ from: gaNode(ga), fromPort: 'O', to: me, toPort: inp.key, kind: 'ga' });
      } else if (s.type === 'abs' || s.type === 'rel') {
        if (s.ko == null) continue;
        const src = chOfOut.get(s.ko);
        const owner = inOwner.get(s.ko);
        if (src != null && src !== ch.c) add({ from: channelNode(src), fromPort: 'O', to: me, toPort: inp.key, kind: 'ko', label: String(s.ko) });
        else if (src === ch.c) add({ from: me, fromPort: 'O', to: me, toPort: inp.key, kind: 'ko', label: String(s.ko) });
        else if (src == null && owner && owner.c !== ch.c) add({ from: channelNode(owner.c), fromPort: owner.key, to: me, toPort: inp.key, kind: 'shared', label: String(s.ko) });
        else if (src == null) add({ from: koNode(s.ko), fromPort: 'O', to: me, toPort: inp.key, kind: 'ko' });
      } else if (s.type === 'channel') {
        if (known.has(s.channel)) add({ from: channelNode(s.channel), fromPort: 'O', to: me, toPort: inp.key, kind: 'int' });
      }
    }
    const targets = new Map();
    for (const sd of ch.sends ?? []) {
      if (sd.ko == null || sd.ko === ch.out) continue;
      const outCh = chOfOut.get(sd.ko);
      const owner = inOwner.get(sd.ko);
      let to; let toPort;
      if (outCh != null && outCh !== ch.c) { to = channelNode(outCh); toPort = 'O'; }
      else if (outCh == null && owner) { to = channelNode(owner.c); toPort = owner.key; }
      else { to = koNode(sd.ko); toPort = 'I'; }
      const key = `${to}|${toPort}`;
      const t = targets.get(key) ?? targets.set(key, { to, toPort, ko: sd.ko, on: false, off: false }).get(key);
      t[sd.side] = true;
    }
    for (const t of targets.values()) add({ from: me, fromPort: 'O', to: t.to, toPort: t.toPort, kind: 'send', label: String(t.ko), on: t.on, off: t.off });
  }

  const groupsOf = (chs, es) => {
    const parent = new Map(chs.map((c) => [channelNode(c.c), channelNode(c.c)]));
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const union = (a, b) => parent.set(find(a), find(b));
    for (const e of es) if (parent.has(e.from) && parent.has(e.to)) union(e.from, e.to);
    for (const n of nodes.values()) {
      if (n.kind !== 'ga' && n.kind !== 'ko') continue;
      const senders = es.filter((e) => e.to === n.id).map((e) => e.from);
      const members = new Set([...senders, ...es.filter((e) => e.from === n.id).map((e) => e.to)]);
      const heard = es.some((e) => e.from === n.id);
      if (senders.length && heard && members.size > 1) for (const m of members) union(senders[0], m);
    }
    const comps = new Map();
    for (const ch of chs) { const r = find(channelNode(ch.c)); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(channelNode(ch.c)); }
    const out = [...comps.values()].map((ids) => {
      const set = new Set(ids);
      const ge = es.filter((e) => set.has(e.from) || set.has(e.to));
      const gn = new Set(ids);
      for (const e of ge) { gn.add(e.from); gn.add(e.to); }
      return { id: ids[0], channels: ids, nodes: [...gn].map((id) => nodes.get(id)), edges: ge, links: ge.filter((e) => e.from !== e.to && set.has(e.from) && set.has(e.to)).length };
    });
    out.sort((a, b) => b.channels.length - a.channels.length || b.links - a.links || nodes.get(a.channels[0]).c - nodes.get(b.channels[0]).c);
    return out;
  };
  const groups = groupsOf(channels, edges);
  return { nodes, edges, groups };
}

export function chainOf(edges, id) {
  const out = new Map(); const inn = new Map();
  for (const e of edges) { (out.get(e.from) ?? out.set(e.from, []).get(e.from)).push(e.to); (inn.get(e.to) ?? inn.set(e.to, []).get(e.to)).push(e.from); }
  const walk = (map) => { const seen = new Set([id]); const st = [id]; while (st.length) for (const n of map.get(st.pop()) ?? []) if (!seen.has(n)) { seen.add(n); st.push(n); } return seen; };
  return new Set([...walk(out), ...walk(inn)]);
}
