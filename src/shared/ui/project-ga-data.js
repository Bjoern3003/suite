import { koSecure, connectorSecure } from '../core/group-security.js';
import { tunnelsOf, tunnelAddressText } from '../core/tunnels.js';
import { deviceLabel, deviceAddressText } from '../core/device-label.js';
import { assocSortKey } from './project-groups.js';
import { dptText } from '../core/group-addresses.js';
import { t } from './i18n.js';
import { slotName } from './tunnel-slot.js';
import { PRIORITY, rootOf } from './project-kit.js';

export function createProjectGaData(sh) {
  const { ctx, api, linkDrag, P, quiet4xx, setStatus } = sh;
  const { assocGa, deviceRow, F, G, inGroups } = sh;
  const { isActive } = sh;
  const { panesOf } = sh;
  const { centerTabsOf, renderPane, renderPanes } = sh;

  const gaTableShown = (x) => (inGroups(x) && centerTabsOf(x).some((c) => c.key === 'gas')) || (x.panel === 'buildings' && x.sel.kind === 'func');
  let lastValuesBusy = false;
  let lastHiddenSync = -Infinity;
  let lastValuesPending = false;
  const userEditing = () => {
    const a = document.activeElement;
    const typing = !!a && a !== document.body && !a.closest?.('.search-box') && (a.matches?.('input, textarea, select, .ui-sel') || !!a.closest?.('[contenteditable="true"]'));
    if (typing || editingProps() || linkDrag?.active()) return true;
    return [...document.querySelectorAll('.tool-menu, .topology-menu, .ui-sel.is-open')].some((m) => !m.hidden && (m.classList.contains('is-open') || m.getClientRects().length > 0));
  };
  let watchedLv = null;
  function watchLastValues(lv) {
    if (!lv || lv === watchedLv || typeof lv.onChange !== 'function') return;
    watchedLv = lv;
    lv.onChange((prj) => { if (prj === P.active) lastValuesPending = true; });
  }
  async function pollLastValues() {
    const lv = ctx.diagnostics?.lastValues;
    watchLastValues(lv);
    const d = P.data.get(P.active);
    if (lv && !lastValuesBusy && document.hidden && d?.project && P.winHost && !P.winHost.hidden && panesOf(d).some(gaTableShown) && Date.now() - lastHiddenSync >= 20000) {
      lastHiddenSync = Date.now();
      lastValuesBusy = true;
      try { if (await lv.sync(d.id).catch(() => false)) lastValuesPending = true; } finally { lastValuesBusy = false; }
      return;
    }
    if (!lv || lastValuesBusy || document.hidden || !d?.project || !P.winHost || P.winHost.hidden || !panesOf(d).some(gaTableShown)) return;
    lastValuesBusy = true;
    try {
      if (await lv.sync(d.id).catch(() => false)) lastValuesPending = true;
      if (lastValuesPending && !userEditing() && P.data.get(P.active) === d && !P.winHost.hidden) { lastValuesPending = false; patchLastValues(d); }
    } finally { lastValuesBusy = false; }
  }
  function patchLastValues(d) {
    const rest = [];
    for (const x of panesOf(d)) {
      if (!gaTableShown(x)) continue;
      const pane = x.isLower ? P.win?.lower : P.win?.upper;
      const rows = inGroups(x) ? G.gaRows(x) : F.gaRows(x);
      if (!pane?.patchGaLast?.(rows)) rest.push(x);
    }
    if (rest.length) renderPanes(d, (x) => rest.includes(x));
  }

  function loadDpts(x, st = null) {
    const d = rootOf(x);
    if (st && !d.dpts) (d.dptsAsk ??= new Set()).add(st);
    if (d.dpts || d.dptsLoading) return;
    d.dptsLoading = true;
    let failed = false;
    const loaded = api.projects.dpts(d.id).then((list) => { d.dpts = list; }, () => { failed = true; });
    d.dptsReady = loaded;
    loaded
      .finally(() => {
        d.dptsLoading = false;
        const ask = d.dptsAsk ? [...d.dptsAsk] : [];
        d.dptsAsk = null;
        if (failed || !isActive(d.id)) return;
        const groups = panesOf(d).some((p) => p.panel === 'groups');
        if (!groups && !ask.length && ctx.view !== 'device') return;
        if (groups) renderPanes(d, (p) => p.panel === 'groups');
        if (!userEditing()) for (const s of ask) sh.redrawDeviceOf?.(d, s);
        if (!editingProps()) ctx.renderProps();
      });
  }
  function dptsReady(x) {
    const d = rootOf(x);
    if (d.dpts) return undefined;
    loadDpts(d);
    return d.dptsReady;
  }
  function editingProps() {
    const a = document.activeElement;
    if (document.querySelector('#props .ui-sel.is-open')) return true;
    return !!a?.closest?.('#props') && (a.matches('input, textarea, .ui-sel') || !!a.closest('[contenteditable="true"]'));
  }

  function redrawGaLengths(d) {
    if (!isActive(d.id)) return;
    renderPanes(d, (p) => p.panel === 'groups');
    if (!editingProps()) ctx.renderProps?.();
  }
  function loadGaLengths(x, rows) {
    const d = rootOf(x);
    if (d.gaLenDone || d.gaLenBusy || !rows.some((r) => Number(r.count) > 0)) return rows;
    d.gaLenBusy = true;
    const gen = d.gaLenGen ?? 0;
    let failed = false;
    Promise.resolve().then(() => api.projects.groupAddresses.lengths(d.id)).then((res) => new Map(Object.entries(res ?? {})), () => { failed = true; return new Map(); }).then((lengths) => {
      if ((d.gaLenGen ?? 0) !== gen) return;
      d.gaLen = lengths;
      d.gaLenDone = true;
      d.gaLenFailed = failed;
      d.gaLenBusy = false;
      redrawGaLengths(d);
    });
    return rows;
  }
  const resetGaLengths = (x) => { const d = rootOf(x); d.gaLen = new Map(); d.gaLenDone = false; d.gaLenFailed = false; d.gaLenStale = false; d.gaLenBusy = false; d.gaLenGen = (d.gaLenGen ?? 0) + 1; d.gaLenTouch = null; };
  const markGaLengthsStale = (x) => { rootOf(x).gaLenStale = true; };
  function refreshGaLengths(x, gas) {
    const d = rootOf(x);
    const ids = [...new Set((gas ?? []).filter(Boolean))];
    if (!ids.length) return undefined;
    if (!d.gaLenDone || d.gaLenFailed || d.gaLenStale || d.gaLenBusy || ids.length > 100) { resetGaLengths(d); return undefined; }
    const gen = d.gaLenGen ?? 0;
    const seq = (d.gaLenSeq = (d.gaLenSeq ?? 0) + 1);
    const touch = (d.gaLenTouch ??= new Map());
    for (const id of ids) touch.set(id, seq);
    return Promise.resolve().then(() => api.projects.groupAddresses.lengths(d.id, ids)).then((res) => {
      if ((d.gaLenGen ?? 0) !== gen) return;
      let changed = false;
      for (const id of ids) {
        if (touch.get(id) !== seq) continue;
        touch.delete(id);
        const bits = res?.[id];
        const had = d.gaLen.get(id);
        if (Number.isFinite(bits)) { if (had !== bits) { d.gaLen.set(id, bits); changed = true; } }
        else if (d.gaLen.delete(id)) changed = true;
      }
      if (changed) redrawGaLengths(d);
    }, () => {
      if ((d.gaLenGen ?? 0) !== gen) return;
      resetGaLengths(d);
      redrawGaLengths(d);
    });
  }

  function loadAssocs(d) {
    const id = d.sel.kind === 'ga' || d.sel.kind === 'fga' ? d.sel.ga : null;
    if (!id || G.find(d, id)?.level !== 'ga') return;
    const req = (d.assocsReq = (d.assocsReq ?? 0) + 1);
    d.assocsGen = api.writeGeneration?.();
    d.assocsBusy = true;
    d.assocs = { ga: id, rows: d.assocs?.ga === id ? d.assocs.rows : [], loaded: d.assocs?.ga === id && !!d.assocs.loaded, failed: false };
    api.projects.groupAddresses.associations(d.id, id).then((rows) => {
      if (req !== d.assocsReq) return;
      d.assocsBusy = false;
      d.assocs = { ga: id, rows, loaded: true, failed: false };
      if (isActive(d.id)) renderPane(d);
    }, (e) => { if (req === d.assocsReq) { d.assocsBusy = false; d.assocs = { ...d.assocs, failed: true }; if (isActive(d.id)) renderPane(d); setStatus(t('Assoziationen nicht lesbar: {error}', { error: e.message }), quiet4xx(e)); } });
  }
  function dropAssocRows(x0, hit) {
    const d = rootOf(x0);
    const before = [];
    for (const x of [d, d.lowerOpen ? d.lower : null]) {
      if (!x?.assocs?.rows?.length || !x.assocs.rows.some((a) => hit(a, x.assocs.ga))) continue;
      before.push({ x, old: x.assocs, oldReq: x.assocsReq ?? 0, lost: !!x.assocsBusy });
      x.assocs = { ...x.assocs, rows: x.assocs.rows.filter((a) => !hit(a, x.assocs.ga)) };
      x.assocsReq = (x.assocsReq ?? 0) + 1;
      x.assocsBusy = false;
    }
    if (!before.length) return null;
    const draw = () => { if (isActive(d.id)) for (const { x } of before) renderPane(x); };
    draw();
    return (ok) => {
      for (const b of before) {
        const untouched = b.x.assocs && (b.x.assocsReq ?? 0) === b.oldReq + 1 && b.x.assocs.rows.length < b.old.rows.length;
        if (!ok && untouched) b.x.assocs = b.old;
        if (!untouched || b.lost) loadAssocs(b.x);
      }
      if (!ok) draw();
    };
  }
  function assocRows(d) {
    const gaId = assocGa(d);
    if (!gaId || d.assocs?.ga !== gaId) return [];
    const flag = (on, ch) => (on ? ch : '-');
    const rows = d.assocs.rows.filter((a) => {
      if (a.busInterface !== undefined) return true;
      const dv = d.project.devices.find((x) => x.id === a.device);
      if (!dv) return true;
      const own = dv.links?.[a.com];
      return Array.isArray(own) && own.includes(gaId);
    });
    return rows.map((a0) => {
      const dv = d.project.devices.find((x) => x.id === a0.device);
      const own = a0.busInterface === undefined ? dv?.links?.[a0.com] : null;
      const a = Array.isArray(own) ? { ...a0, gas: own, send: own[0] === gaId } : a0;
      const row = dv ? deviceRow(d, dv) : {};
      if (a.busInterface !== undefined) {
        return {
          key: `${a.device}:bi:${a.ref}`, dev: a.device, ga: gaId, bus: true, send: '', dpt: '', c: '', r: '', w: '', t: '', u: '', size: '', priority: '',
          object: t('Busschnittstelle „{name}“', { name: a.busInterface }), sortObject: assocSortKey(dv?.address, null),
          device: dv ? deviceLabel(dv) : a.device, devName: row.name ?? '', address: dv ? deviceAddressText(dv) : '', product: row.product ?? '', app: row.app ?? '',
          gas: (a.gas ?? []).map((g) => G.find(d, g)?.text).filter(Boolean).join(', '), description: dv?.description ?? '',
        };
      }
      return {
        key: `${a.device}:${a.com}`, dev: a.device, com: a.com, number: a.number, ga: gaId, hidden: a.visible === false,
        object: ((o) => (a.visible === false ? t('{object} (ausgeblendet)', { object: o }) : o))(a.number != null ? `${a.number}: ${[a.text, a.fn].filter(Boolean).join(' - ')}` : a.com),
        sortObject: assocSortKey(dv?.address, a.number),
        device: dv ? deviceLabel(dv) : a.device, devName: row.name ?? '', address: dv ? deviceAddressText(dv) : '', send: a.send ? 'S' : '', dpt: a.dpt ? dptText(d.dpts, a.dpt) : '',
        c: flag(a.flags?.c, t('K')), r: flag(a.flags?.r, t('L')), w: flag(a.flags?.w, t('S')), t: flag(a.flags?.t, t('Ü')), u: flag(a.flags?.u, t('A')),
        secure: koSecure({ parked: dv?.address == null, secure: !!row.secureCommissioning, gas: (a.gas ?? []).map((g) => G.secureOf(d, g)).filter(Boolean) }),
        product: row.product ?? '', app: row.app ?? '', size: (a.size ?? '').replace(/Bits?$/, (x) => x.toLowerCase()).replace(/Bytes?$/, (x) => x.toLowerCase()),
        priority: t(PRIORITY[a.priority] ?? PRIORITY.Low),
        gas: (a.gas ?? []).map((g) => G.find(d, g)?.text).filter(Boolean).join(', '),
        description: dv?.description ?? '',
      };
    });
  }

  function busifRows(d) {
    const gaId = assocGa(d);
    if (!gaId) return [];
    const out = [];
    for (const dv of d.project.devices) {
      tunnelsOf(dv).forEach((slot, index) => {
        if (!slot.groups?.includes(gaId)) return;
        const row = deviceRow(d, dv);
        out.push({ key: `${dv.id}:${index}`, dev: dv.id, index, address: tunnelAddressText(dv, slot), name: slotName(slot, index),
          device: deviceLabel(dv), product: row.product ?? '', app: row.app ?? '', count: slot.groups.length, description: slot.description ?? '', secure: connectorSecure(G.secureOf(d, gaId), { secureGroups: slot.secureGroups }) });
      });
    }
    return out;
  }

  return { pollLastValues, loadDpts, dptsReady, editingProps, loadGaLengths, resetGaLengths, refreshGaLengths, markGaLengthsStale, loadAssocs, dropAssocRows, assocRows, busifRows };
}
