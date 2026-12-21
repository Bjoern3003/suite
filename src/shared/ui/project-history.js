import { controlOf, settingOf } from './device-undo.js';
import { deriveJump, createdSel } from './project-step.js';
import { comKey } from '../core/group-addresses.js';
import { holdsProduct } from '../core/meta.js';
export { deriveJump };

const FRAME = () => new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0)));

export function createProjectHistory(sh) {
  const { ctx, P, tabKey, RO } = sh;
  const { isActive, dropDeviceTabs } = sh;
  const { selKey } = sh;
  const nav = (...a) => sh.nav(...a);
  const selValid = (...a) => sh.selValid(...a);
  const whenRouted = (...a) => sh.whenRouted(...a);
  const afterLinks = (...a) => sh.afterLinks(...a);
  const adoptServerValues = (...a) => sh.adoptServerValues(...a);
  const syncDeviceTabs = (...a) => sh.syncDeviceTabs(...a);
  const jumpServer = (...a) => sh.jumpServer(...a);
  const reopenAfterApplication = (...a) => sh.reopenAfterApplication(...a);

  ctx.tableMarks?.setSource(() => {
    const d = P.data.get(P.active);
    if (RO || !d?.project || !P.win) return null;
    const lower = !!d.lowerOpen && d.focus === 'lower';
    const m = (lower ? P.win.lower : P.win.upper)?.tableMarks?.();
    return m ? { ...m, pane: lower ? 'lower' : 'upper' } : null;
  });
  function restoreTableMarks(d, x, j) {
    const m = ctx.tableMarks?.recall(j.marks);
    if (!m || (m.table !== 'dev' && m.table !== 'ga')) return false;
    const pane = x === d ? P.win?.upper : P.win?.lower;
    const active = pane?.setTableMarks?.(m);
    if (active == null) return false;
    x[m.table === 'dev' ? 'tableSel' : 'gaSel'] = active;
    sh.savePanes?.(x);
    ctx.renderProps?.();
    const attr = m.table === 'dev' ? 'data-dev' : 'data-ga';
    const tr = [...(pane.element?.querySelectorAll('tr[' + attr + ']') ?? [])].find((r) => r.getAttribute(attr) === String(active));
    if (tr) focusEl(tr);
    return true;
  }

  const tabOf = (prj, dev) => ctx.tabs.find((x) => x.key === tabKey(prj, dev));

  async function afterProjectHistory(prj, resp) {
    for (const f of ctx.afterHistory ?? []) await f(prj, resp);
    if (resp?.changed?.addin && resp.changed.project === false) return;
    const d = P.data.get(prj);
    if (!d?.project) return;
    const appBefore = new Map(d.project.devices.map((v) => [v.id, v.appId]));
    const targeted = resp?.changed?.links && sh.adoptHistoryLinks ? await sh.adoptHistoryLinks(d, resp.changed.links) : false;
    const byValues = !targeted && resp?.changed?.values && sh.adoptHistoryValues ? await sh.adoptHistoryValues(d, resp.changed.values) : false;
    if (!targeted && !byValues) await afterLinks(d, ...(sh.followHistory ? [() => sh.followHistory(d, resp?.jump)] : []));
    const dvs = resp?.changed?.devices ?? [];
    let droppedKo = false;
    for (const { id, changedAt, removed } of dvs) {
      const dv = removed ? null : d.project?.devices.find((x) => x.id === id);
      const tb = tabOf(prj, id);
      if (!tb) { const had = [d.koCache?.delete(id), d.koFailed?.delete(id)]; if (had.some(Boolean)) droppedKo = true; continue; }
      if (!dv) { try { await dropDeviceTabs(prj, id, { forget: false }); } catch { } continue; }
      if (appBefore.get(id) !== dv.appId) {
        const showing = ctx.view === 'device' && ctx.S?.prj === prj && ctx.S.dev === id;
        await dropDeviceTabs(prj, id, { forget: false });
        sh.forgetDevicePart(prj, id);
        await reopenAfterApplication(d, id, showing, '', false);
        continue;
      }
      if (tb.state?.model) {
        if (!targeted && !byValues) await adoptServerValues(prj, id);
        if (changedAt && !byValues) tb.state.changedAt = changedAt;
      }
    }
    syncDeviceTabs(d);
    if (droppedKo) sh.renderPanes?.(d, (x) => sh.hasDeviceTree?.(x));
  }

  function focusEl(el) {
    if (!el) return false;
    if (!el.hasAttribute('tabindex') && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(el.tagName)) el.setAttribute('tabindex', '-1');
    try { el.focus({ preventScroll: true }); } catch { return false; }
    try { el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } catch { }
    ctx.projectUndo?.markFocus?.(el);
    return true;
  }
  const esc = (v) => (globalThis.CSS?.escape ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&'));

  const shown = (el) => !!el && el.isConnected && !el.closest('[hidden], .acc-section:not([data-open])');

  const selectedAt = (st, area) => { const V = area === 'split' ? st?.split : st; return V?.highlightCo ? (Array.isArray(V.comSel) && V.comSel.includes(V.highlightCo.split('@')[0]) ? V.comSel : [V.highlightCo.split('@')[0]]) : []; };
  function focusStep(prj, j, sel, st = null, patient = false) {
    const f = j.focus ?? null;
    const root = document.querySelector('.project-window') ?? document;
    const areaHost = j.area === 'split' ? ctx.splitBody?.() ?? null : document.querySelector('#content') ?? document;
    const inArea = (sel2) => (areaHost ? [...areaHost.querySelectorAll(sel2)].filter(shown) : []);
    const hit = (el, ring, extra = {}) => (el && focusEl(el) ? { ring, ...extra } : null);
    if (f?.kind === 'param' && f.ref) {
      const find = () => inArea('.param[data-ref]').find((r) => (r.dataset.refs ?? r.dataset.ref).split(' ').includes(f.ref));
      const row = find();
      const r = row && hit(controlOf(row), () => { const x = find(); return x ? controlOf(x) : null; }, { lead: row });
      if (r) return r;
    }
    if (f?.kind === 'com' && (f.ref || f.com)) {
      const o = st?.model && Object.values(st.model.coms ?? {}).find((c) => (f.ref ? c.id === `${st.appId}_${f.ref}` : comKey(st.appId, c.oid) === f.com));
      const findTr = () => inArea('tr[data-ref]').find((r) => (o ? r.dataset.ref === o.id : r.dataset.ref === f.ref || r.dataset.ref.endsWith(`_${f.ref}`)));
      let tr = findTr();
      if (tr && o && !tr.classList.contains('selected') && selectedAt(st, j.area)?.includes(o.id)) {
        sh.withState?.(st, () => ctx.updateLinkRows?.(j.area === 'split' ? 'split' : 'main', { dev: st.dev, keys: new Set(), st }));
        tr = findTr();
      }
      const r = tr && hit(tr, () => { const x = findTr(); return x?.querySelector(`td.c-${j.cell ?? 'ga'}`) ?? x; });
      if (r) return r;
      if (patient && o) {
        const ids = new Set(Object.values(st.model.coms ?? {}).map((c) => c.id));
        if (!inArea('tr[data-ref]').some((r) => ids.has(r.dataset.ref))) return null;
      }
    }
    if (f?.kind === 'prop' && f.key) {
      const find = () => settingOf(document.querySelector('#props-body'), f.key) ?? settingOf(document.querySelector('.project-adv-page'), f.key);
      const box = find();
      const r = box && hit(/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(box.tagName) ? box : box.querySelector('input:not([type="hidden"]), select, textarea, button') ?? box, find);
      if (r) return r;
    }
    if (f?.kind === 'row' && f.attr === 'assoc' && f.id !== undefined) {
      const pick = (list) => (j.pane === 'lower' ? list.at(-1) : list[0]);
      const findRow = () => pick([...root.querySelectorAll('tr[data-assoc]')].filter((r) => r.dataset.assoc === String(f.id)));
      const findList = () => pick([...root.querySelectorAll('.project-assocs-list')].filter((l) => !l.hidden && l.isConnected));
      const tr = findRow();
      if (tr) { tr.click(); return hit(tr, findRow); }
      const list = findList();
      if (list) return hit(list, () => null);
    }
    if (f?.kind === 'row' && f.attr && f.id !== undefined) {
      const find = () => (j.area ? inArea(`tr[${f.attr}="${esc(f.id)}"], [data-${f.attr}="${esc(f.id)}"]`)[0] : root.querySelector(`tr[${f.attr}="${esc(f.id)}"], [data-${f.attr}="${esc(f.id)}"]`));
      const r = hit(find(), find);
      if (r) return r;
    }
    if (f?.kind === 'attachment' && f.id) {
      const find = () => [...root.querySelectorAll('[data-name]')].find((r) => r.dataset.name === f.id);
      const r = hit(find(), find);
      if (r) return r;
    }
    const target = f?.kind === 'node' && f.select ? f.select : sel;
    if (target) {
      const key = selKey(target);
      const node = [...document.querySelectorAll('[role="treeitem"][data-key]')].find((n) => n.dataset.key === key);
      if (node && focusEl(node)) return { ring: null };
    }
    return null;
  }
  async function focusSettled(superseded, ...a) {
    if (superseded()) return null;
    const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
    const start = document.activeElement;
    let hit = focusStep(a[0], a[1], a[2], a[3], true);
    for (let n = 0; !hit && n < 30; n++) {
      await pause();
      if (superseded()) return null;
      if (!isActive(a[0])) return hit;
      const now = document.activeElement;
      if (now && now !== document.body && now !== start) return hit;
      hit = focusStep(a[0], a[1], a[2], a[3], n < 8);
    }
    for (let n = 0; hit && n < 6; n++) {
      await pause();
      if (superseded() || !isActive(a[0])) break;
      const at = document.activeElement;
      if (at && at !== document.body) break;
      hit = focusStep(a[0], a[1], a[2], a[3]) ?? hit;
    }
    return hit;
  }
  async function assocsReady(superseded, prj, x, ga) {
    for (let n = 0; n < 30 && !superseded() && isActive(prj) && !(x.assocs?.ga === ga && !x.assocsBusy); n++) await new Promise((resolve) => setTimeout(resolve, 50));
    if (isActive(prj)) await FRAME();
  }
  function ring(out, hit) {
    const fl = ctx.deviceUndo?.flash;
    const el = hit?.ring && fl ? hit.ring() : null;
    out.ringed = !!(shown(el) && fl.show(hit.ring, { ...(hit.lead && { lead: hit.lead }) }));
    return true;
  }

  const landed = (out, superseded, hit) => (superseded() ? false : ring(out, hit));

  function resolveSel(d, j) {
    for (const cand of [j.select, ...(Array.isArray(j.alt) ? j.alt : []), j.parent]) if (cand && selValid(d, cand)) return cand;
    return null;
  }

  function withCreated(j, dir) {
    const ids = j.created == null ? [] : [].concat(j.created).filter((x) => x != null && x !== '');
    if (!j.selectCreated && !ids.length) return j;
    const { select, alt, ...rest } = j;
    if (dir === 'undo' || !ids.length) return { ...rest, ...(dir !== 'undo' && select && { select }), ...(dir !== 'undo' && alt && { alt }) };
    const kind = j.createdKind;
    if (kind === 'todo') return { ...rest, focus: { kind: 'row', attr: 'todo', id: ids[0] } };
    if (kind === 'attachment') return { ...rest, focus: { kind: 'attachment', id: ids[0] } };
    const sels = ids.map((id) => createdSel(kind, id)).filter(Boolean);
    if (!sels.length) return j;
    return { ...rest, select: sels[0], ...(sels.length > 1 && { alt: sels.slice(1) }) };
  }

  async function jumpToStep(prj, jump, step, { dir, out = {}, light = false, alive = () => true } = {}) {
    const d = P.data.get(prj);
    if (RO || !d?.project || !isActive(prj)) return false;
    const since = ctx.projectUndo?.choices?.();
    const superseded = () => ctx.projectUndo?.choices?.() !== since;
    const stale = () => superseded() || !alive();
    let j = jump && typeof jump === 'object' ? jump : null;
    if (!j && step?.object) j = deriveJump(step.object) ?? null;
    if (!j) return false;
    j = withCreated(j, dir);
    if ((j.pane || j.area) && !!j.swapped !== !!d.swapped) {
      const side = { upper: 'lower', lower: 'upper', main: 'split', split: 'main' };
      const area = side[j.area];
      j = { ...j, ...(area && { area }), pane: side[j.pane] ?? (area === 'split' ? 'lower' : 'upper') };
    }
    let x = j.pane === 'lower' && d.lowerOpen ? d.lower : j.pane === 'upper' ? d : j.area === 'split' && d.lowerOpen ? d.lower : d.lowerOpen && d.focus === 'lower' ? d.lower : d;
    const devId = j.dev ?? (j.view === 'device' ? step?.object?.id : null);
    if (devId && d.lowerOpen && d.project.devices.some((v) => v.id === devId)) {
      const own = { kind: 'dev', dev: devId };
      const up = sh.devShown(d, own);
      const low = sh.devShown(d.lower, own);
      if (up !== low) {
        x = up ? d : d.lower;
        j = { ...j, area: x === d ? 'main' : 'split' };
      } else if (up && low && !j.pane && j.area) {
        x = j.area === 'split' ? d.lower : d;
      }
    }
    sh.noteRegion?.(x, 'center');
    let sel = null;
    if (devId && d.project.devices.some((v) => v.id === devId)) {
      const target = { kind: 'dev', dev: devId };
      if (!sh.devShown(x, target) || sh.routeAway?.(x)) {
        nav(x, target);
        if (x === d) await whenRouted(location.hash);
        if (stale()) return false;
      }
      const st = ctx.tabs.find((t0) => t0.key === tabKey(prj, devId))?.state;
      const mk = j.kind === 'com' ? ctx.tableMarks?.recall(j.marks) : null;
      const act = mk?.table === 'ko' && st?.model ? Object.values(st.model.coms ?? {}).find((c) => c.id === mk.active) : null;
      if (act) j = { ...j, ref: undefined, com: comKey(st.appId, act.oid) };
      if (st?.model) {
        if (j.kind) jumpServer(st, j, ...(light ? [{ light }] : []));
        else if (j.ref) ctx.deviceUndo?.jumpTo(st, { ref: j.ref, area: j.area, ...(j.paramPage && { paramPage: j.paramPage }) });
      }
      await FRAME();
      return landed(out, stale, await focusSettled(stale, prj, { ...j, area: x === d ? 'main' : 'split', focus: j.focus ?? (j.kind === 'com' ? { kind: 'com', ref: j.ref, com: j.com } : j.ref ? { kind: 'param', ref: j.ref } : null) }, target, st));
    }
    if (j.view === 'advanced') {
      sh.setPanel(x, 'advanced');
      if (j.page) x.advPage = j.page;
      sh.renderPane(x);
      sh.renderBar?.(d);
      await FRAME();
      return landed(out, stale, await focusSettled(stale, prj, j, null));
    }
    if (j.view === 'catalog') {
      sh.setPanel(x, 'catalog');
      if (j.focus?.id) x.entrySel = (d.catalog?.find((e) => e.id === j.focus.id) ?? d.catalog?.find((e) => holdsProduct(e, { ...j.focus, pid: j.focus.id })))?.id ?? j.focus.id;
      sh.renderPane(x);
      await FRAME();
      return landed(out, stale, await focusSettled(stale, prj, j, null));
    }
    sel = resolveSel(d, j) ?? { kind: 'root' };
    const marked = j.marks;
    if (j.view && ['buildings', 'topology', 'groups'].includes(j.view) && x.panel !== j.view && sel.kind === 'root') sh.setPanel(x, j.view);
    for (const k of j.path ?? []) x.expanded?.add(k);
    const before = location.hash;
    nav(x, sel);
    if (x === d && (location.hash !== before || (sel.kind === 'dev' && !sh.devShown(x, sel)))) await whenRouted(location.hash);
    await FRAME();
    if (j.focus?.kind === 'row' && j.focus.attr === 'assoc' && sel.ga) await assocsReady(stale, prj, x, sel.ga);
    const hit = await focusSettled(stale, prj, j, sel);
    if (marked && !stale() && isActive(prj)) restoreTableMarks(d, x, j);
    return landed(out, stale, hit);
  }

  const stepJump = (o) => (o ? { ...o } : undefined);

  return { afterProjectHistory, jumpToStep, stepJump };
}
