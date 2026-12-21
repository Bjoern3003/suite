import { N_ } from './i18n.js';
import { writeComment } from './knxproj-write-helpers.js';
import { setOrdered } from './knxproj-write-maps.js';
import { COMPLETION_DEFAULT } from './project-info.js';
import { parseObjectPath } from './todo-path.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

export function createFunctionWriter(ctx) {
  const { project, warn, pi, inst, caps, schemaLabel, byId, newId, newPuid, full, existing, insertChild, ensureChild, setReq, arrange, used, gaElId, devEls } = ctx;
  function writeFunctions(S, sEl) {
    const els = (S.functions ?? []).map((F) => {
      let e = existing(F.ets?.id, 'Function');
      const ftNo = /^FT-(\d+)$/.exec(F.type ?? '')?.[1];
      const fType = ftNo !== undefined && Number(ftNo) > caps.functionTypeMax && F.type !== e?.attrs.Type ? '' : F.type;
      if (fType !== F.type) warn('functionType', N_('Funktion „{name}“: Den Funktionstyp gibt es im Schema {schema} nicht – als benutzerdefiniert exportiert.'), { name: F.name ?? '', schema: schemaLabel });
      if (!e) e = el('Function', { Id: newId('F'), Name: F.name ?? '', Type: fType || undefined, Puid: newPuid() });
      used.add(e);
      if ((F.name ?? '') !== (e.attrs.Name ?? '')) setReq(e, 'Name', F.name ?? '');
      if ((fType ?? '') !== (e.attrs.Type ?? '')) setOrdered(e, 'Type', fType);
      if ((F.number ?? '') !== (e.attrs.Number ?? '')) setOrdered(e, 'Number', F.number);
      if ((F.description ?? '') !== (e.attrs.Description ?? '')) setOrdered(e, 'Description', F.description);
      writeComment(e, 'Comment', F.comment, 16, setOrdered);
      const st = (s) => (s && s !== COMPLETION_DEFAULT ? s : '');
      if (F.status !== undefined && st(F.status) !== st(e.attrs.CompletionStatus)) setOrdered(e, 'CompletionStatus', st(F.status) || (e.attrs.CompletionStatus ? COMPLETION_DEFAULT : null));
      const refs = [];
      for (const r of F.groupAddresses ?? []) {
        const gaId = gaElId.get(r.ga);
        if (!gaId) { warn('functionGa', N_('Funktion „{name}“: Gruppenadresse nicht gefunden – Zuordnung nicht exportiert.'), { name: F.name ?? '' }); continue; }
        let re = existing(r.ets?.id, 'GroupAddressRef');
        if (!re) re = el('GroupAddressRef', { Id: newId('GF'), Name: r.name ?? '', Role: r.role || undefined, RefId: gaId, Puid: newPuid() });
        used.add(re);
        if ((r.name ?? '') !== (re.attrs.Name ?? '')) setReq(re, 'Name', r.name ?? '');
        if ((r.role ?? '') !== (re.attrs.Role ?? '')) setOrdered(re, 'Role', r.role);
        if (full(re.attrs.RefId ?? '') !== gaId) setReq(re, 'RefId', gaId);
        refs.push(re);
      }
      arrange(e, 'GroupAddressRef', refs, { keepOrder: true });
      writeImplements(F, e);
      return e;
    });
    arrange(sEl, 'Function', els);
  }

  function channelInstances() {
    if (!channelInstances.scan) {
      const scan = { live: new Set(), mapped: new Set() };
      const mappedDev = new Set(devEls.values());
      const walkCi = (x, owner) => {
        for (const c of x.children) {
          if (c.name === 'ChannelInstance' && c.attrs.Id) { scan.live.add(c.attrs.Id); if (owner) scan.mapped.add(c.attrs.Id); }
          walkCi(c, mappedDev.has(c) ? c : owner);
        }
      };
      walkCi(inst, null);
      channelInstances.scan = scan;
    }
    return channelInstances.scan;
  }
  function todoChannelIds() {
    if (!todoChannelIds.map) {
      const map = new Map();
      const paths = [...(child(pi, 'ToDoItems')?.children ?? []).map((t) => t.attrs.ObjectPath), ...(project.todos ?? []).map((t) => t?.objectPath)];
      for (const path of paths) {
        const p = parseObjectPath(path);
        if (p.kind !== 'channel') continue;
        if (!map.has(p.deviceId)) map.set(p.deviceId, new Set());
        map.get(p.deviceId).add(p.id);
      }
      todoChannelIds.map = map;
    }
    return todoChannelIds.map;
  }
  function writeImplements(F, e) {
    if (F.channels === undefined) return;
    const have = String(e.attrs.Implements ?? '').split(/\s+/).filter(Boolean);
    const scan = channelInstances();
    const want = [];
    for (const c of F.channels) {
      const dEl = devEls.get(c.device);
      if (!dEl) { warn('functionChannel', N_('Funktion „{name}“: Gerät nicht exportiert – Verbindung mit dem Kanal nicht exportiert.'), { name: F.name ?? '' }); continue; }
      const list = child(dEl, 'ChannelInstances')?.children ?? [];
      let ci = list.find((x) => x.name === 'ChannelInstance' && (c.ets?.id ? x.attrs.Id === c.ets.id : x.attrs.RefId === c.channel));
      if (!ci) {
        const taken = todoChannelIds().get(dEl.attrs.Id);
        let n = list.length;
        let id;
        do id = `${dEl.attrs.Id}_CI-${++n}`; while (byId.has(id) || taken?.has(id));
        ci = insertChild(ensureChild(dEl, 'ChannelInstances'), el('ChannelInstance', { Id: id, RefId: c.channel }));
        byId.set(id, ci);
        scan.live.add(id);
        scan.mapped.add(id);
      }
      if (!want.includes(ci.attrs.Id)) want.push(ci.attrs.Id);
    }
    const final = have.filter((tok) => scan.live.has(tok) && (!scan.mapped.has(tok) || want.includes(tok)));
    for (const tok of want) if (!final.includes(tok)) final.push(tok);
    if (final.length !== have.length || final.some((tok, i) => tok !== have[i])) setOrdered(e, 'Implements', final.join(' '));
  }
  return writeFunctions;
}

export function writeTrades(ctx) {
  const { project, B, inst, newId, newPuid, insertChild, setReq, arrange, used, devEls } = ctx;
  let tEl = child(inst, 'Trades');
  const list = project.trades?.trades ?? [];
  if (!tEl && !list.length) return;
  if (!tEl) tEl = insertChild(inst, el('Trades'));
  const byPuid = new Map();
  const index = (p) => { for (const c of p.children) if (c.name === 'Trade') { if (c.attrs.Puid) byPuid.set(c.attrs.Puid, c); if (c.attrs.Id) B.mapped.add(c.attrs.Id); index(c); } };
  index(tEl);
  const mappedDev = new Set([...devEls.values()].map((e) => e.attrs.Id));
  const pre = (l) => { for (const T of l) { const e = T.ets?.puid != null ? byPuid.get(String(T.ets.puid)) : null; if (e) used.add(e); pre(T.trades ?? []); } };
  pre(list);
  const build = (T) => {
    let e = T.ets?.puid != null ? byPuid.get(String(T.ets.puid)) ?? null : null;
    if (!e) e = el('Trade', { Id: newId('T'), Name: T.name ?? '', Puid: newPuid() });
    used.add(e);
    if ((T.name ?? '') !== (e.attrs.Name ?? '')) setReq(e, 'Name', T.name ?? '');
    if ((T.number ?? '') !== (e.attrs.Number ?? '')) setOrdered(e, 'Number', T.number);
    if ((T.description ?? '') !== (e.attrs.Description ?? '')) setOrdered(e, 'Description', T.description);
    writeComment(e, 'Comment', T.comment, 16, setOrdered);
    const st = (s) => (s && s !== COMPLETION_DEFAULT ? s : '');
    if (T.status !== undefined && st(T.status) !== st(e.attrs.CompletionStatus)) setOrdered(e, 'CompletionStatus', st(T.status) || (e.attrs.CompletionStatus ? COMPLETION_DEFAULT : null));
    arrange(e, 'Trade', (T.trades ?? []).map(build));
    const want = (T.devices ?? []).map((d) => devEls.get(d)?.attrs.Id).filter(Boolean);
    const wantSet = new Set(want);
    const have = new Set();
    e.children = e.children.filter((c) => {
      if (c.name !== 'DeviceInstanceRef') return true;
      const d = c.attrs.RefId;
      if (!mappedDev.has(d)) return true;
      if (wantSet.has(d) && !have.has(d)) { have.add(d); return true; }
      return false;
    });
    for (const d of want) if (!have.has(d)) insertChild(e, el('DeviceInstanceRef', { RefId: d }));
    return e;
  };
  arrange(tEl, 'Trade', list.map(build));
}
