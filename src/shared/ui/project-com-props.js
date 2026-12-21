import { selectedComs } from './ko-table.js';
import { emptyNote } from './props-panel.js';
import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { effectiveCom, comRef, comName, comFunctionText, FLAG_KEYS, PRIORITIES } from '../core/com-settings.js';
import { resolveModelKey } from '../core/id-zeros.js';
import { dptLabel } from '../core/logic.js';
import { comKey } from '../core/group-addresses.js';
import { loadingBox } from './loading-box.js';
import { dptTree, objectSizeBits } from '../core/dpt.js';
import { PRIORITY } from './project-kit.js';

const UNDO_COM_SETTINGS = N_('KO-Einstellungen geändert');
const UNDO_COM_DPT = N_('Datentyp von KO {num} geändert');
const FLAG_TEXT = { c: N_('Kommunikation'), r: N_('Lesen'), w: N_('Schreiben'), t: N_('Übertragen'), u: N_('Aktualisieren'), i: N_('Lesen bei Init') };

export function createProjectComProps(sh) {
  const { ctx, api, RO, setStatus, tabKey } = sh;
  const { loadDpts } = sh;
  const { afterLinks, redrawDevice, undoLabel, undoWrap } = sh;

  function comSelected(st) {
    if (st?.focus?.kind !== 'com' || !st.model?.coms?.[st.focus.id]) return false;
    return [st.highlightCo, st.split?.highlightCo].some((h) => typeof h === 'string' && h.split('@')[0] === st.focus.id);
  }

  function comForm(d, dv, st) {
    const area = [st, st.split].find((h) => h && typeof h.highlightCo === 'string' && h.highlightCo.split('@')[0] === st.focus.id);
    const ids = area ? selectedComs(area).filter((id) => st.model.coms[id]) : [];
    const both = area === st && st.split && typeof st.split.highlightCo === 'string' && st.split.highlightCo.split('@')[0] === st.focus.id;
    const pane = both ? (ctx.activeArea?.() === 'split' ? 'split' : 'main') : area && area === st.split ? 'split' : 'main';
    return (ids.length > 1 && comMultiForm(d, dv, st, ids, pane)) || comSettingsForm(d, dv, st, pane);
  }

  function comSettingsForm(d, dv, st, area = null) {
    return comSettingsFormOf(d, dv, st, st.focus.id, { area });
  }

  function comSettingsFormOf(d, dv, st, id, { viewOnly = false, area = null } = {}) {
    const lock = RO || viewOnly;
    const base = st.model.coms[id];
    const ref = comRef(dv.appId, id);
    if (!ref) return emptyNote();
    if (!d.dpts) loadDpts(d);
    const own = dv.coms?.[ref] ?? null;
    const c = effectiveCom(base, own);
    const def = { description: base.desc ?? '', dpt: base.dpt ?? '', priority: base.prio || 'Low' };
    const nr = base.number;
    const save = (body, msg) => saveComSettings(d, dv, ref, body, msg, area);
    const restored = () => t('Kommunikationsobjekt {nr}: Standard der Applikation wiederhergestellt.', { nr });
    const clear = (key, ownKey) => (!lock && c.own[ownKey] ? () => save({ [key]: null }, restored()) : undefined);
    const locked = (k) => !!base.locked?.[k];
    const ownFlags = FLAG_KEYS.filter((k) => c.own.flags[k] && !locked(k));
    const OWN = { description: 'desc', priority: 'prio', dpt: 'dpt' };
    const all = Object.fromEntries(Object.entries(OWN).filter(([, o]) => c.own[o]).map(([k]) => [k, null]));
    if (ownFlags.length) all.flags = Object.fromEntries(ownFlags.map((k) => [k, null]));
    const ownText = (o, v) => (c.own[o] ? v ?? '' : '');
    const fields = [
      { key: 'text', label: t('Name'), kind: 'readonly', value: comName(st.model, st.values, base) },
      { key: 'functionText', label: t('Funktionstext'), kind: 'readonly', value: comFunctionText(st.model, st.values, base) },
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: ownText('desc', c.desc), placeholder: def.description, onClear: clear('description', 'desc'), readonly: lock },
      { key: 'priority', label: t('Priorität'), kind: 'select', value: c.prio || 'Low', options: PRIORITIES.map((v) => ({ value: v, label: t(PRIORITY[v]) })),
        onClear: clear('priority', 'prio'), readonly: lock },
      { key: 'flags', label: t('Flags'), kind: 'checks', readonly: lock,
        items: FLAG_KEYS.map((k) => ({ key: k, text: t(FLAG_TEXT[k]), value: !!c.flags[k], disabled: locked(k) })),
        clearTitle: t('Flags auf Standard zurücksetzen'),
        onClear: !lock && ownFlags.length ? () => save({ flags: Object.fromEntries(ownFlags.map((k) => [k, null])) }, restored()) : undefined },
      { key: 'dpt', label: t('Datentyp'), kind: 'list', value: c.dpt ?? '', items: comDptItems(d, base, def.dpt, c.dpt), readonly: lock,
        clearTitle: t('Datentyp auf Standard zurücksetzen'), onClear: clear('dpt', 'dpt') },
      { key: 'reset', kind: 'button', text: t('Alles auf Standard'), title: t('Alle Einstellungen des Kommunikationsobjekts auf Standard zurücksetzen'),
        disabled: !Object.keys(all).length, onClick: () => save(all, restored()), readonly: lock },
    ];
    return sh.renderSettings(fields, (key, v) => {
      if (lock) return null;
      if (key === 'flags') return save({ flags: Object.fromEntries(Object.entries(v).filter(([k]) => !locked(k)).map(([k, on]) => [k, on === !!base.flags[k] ? null : on])) });
      const std = def[key];
      return save({ [key]: v === '' || v === std ? null : v });
    }, { frozen: viewOnly || !!sh.deviceBusy(d, dv.id) });
  }

  function comMultiForm(d, dv, st, ids, area = null) {
    return comMultiFormOf(d, ids.map((id) => ({ dv, st, id })), { area });
  }

  function comMultiFormOf(d, entries, { mixed, area = null } = {}) {
    if (!d.dpts) loadDpts(d);
    const items = entries.map(({ dv, st, id, hidden }) => {
      const base = st.model.coms[id];
      const ref = comRef(dv.appId, id);
      if (!base || !ref) return null;
      const c = effectiveCom(base, dv.coms?.[ref] ?? null);
      return { dv, id, base, ref, c, hidden: !!hidden, def: { description: base.desc ?? '', dpt: base.dpt ?? '', priority: base.prio || 'Low' }, name: comName(st.model, st.values, base), fn: comFunctionText(st.model, st.values, base) };
    }).filter(Boolean);
    if (items.length < 2) return null;
    const viewOnly = items.some((i) => i.hidden);
    const lock = RO || viewOnly;
    const common = (get) => { const v = get(items[0]); return items.every((i) => get(i) === v) ? v : undefined; };
    const MIXED = mixed ?? t('(verschiedene Werte)');
    const text = (key, get) => { const v = common(get); return { key, kind: 'text', value: v ?? '', placeholder: v === undefined ? MIXED : '', readonly: lock }; };
    const shown = (key, get) => ({ key, kind: 'readonly', value: common(get) ?? MIXED });
    const lockedAny = (k) => items.some((i) => i.base.locked?.[k]);
    const save = (bodies, msg) => saveComSettingsMulti(d, bodies, msg, area);
    const all = items.map((i) => {
      const own = Object.fromEntries(Object.entries({ description: 'desc', priority: 'prio', dpt: 'dpt' }).filter(([, o]) => i.c.own[o]).map(([k]) => [k, null]));
      const fl = FLAG_KEYS.filter((k) => i.c.own.flags[k] && !i.base.locked?.[k]);
      if (fl.length) own.flags = Object.fromEntries(fl.map((k) => [k, null]));
      return { dev: i.dv.id, ref: i.ref, body: own };
    }).filter((b) => Object.keys(b.body).length);
    const sizes = new Set(items.map((i) => objectSizeBits(i.base.size)));
    const dptCur = common((i) => i.c.dpt ?? '');
    const fields = [
      { ...shown('text', (i) => i.name), label: t('Name') },
      { ...shown('functionText', (i) => i.fn), label: t('Funktionstext') },
      { ...text('description', (i) => i.c.desc ?? ''), label: t('Beschreibung'), kind: 'textarea' },
      { key: 'priority', label: t('Priorität'), kind: 'select', value: common((i) => i.c.prio || 'Low') ?? '', readonly: lock,
        options: [...(common((i) => i.c.prio || 'Low') === undefined ? [{ value: '', label: MIXED }] : []), ...PRIORITIES.map((v) => ({ value: v, label: t(PRIORITY[v]) }))] },
      { key: 'flags', label: t('Flags'), kind: 'checks', readonly: lock,
        items: FLAG_KEYS.map((k) => { const v = common((i) => !!i.c.flags[k]); return { key: k, text: t(FLAG_TEXT[k]), value: v === true, mixed: v === undefined, disabled: lockedAny(k) }; }) },
      ...(sizes.size === 1 ? [{ key: 'dpt', label: t('Datentyp'), kind: 'list', readonly: lock,
        value: dptCur === undefined ? '\u0000mixed' : dptCur,
        items: comDptItems(d, items[0].base, common((i) => i.def.dpt) ?? '', dptCur || undefined) }] : []),
      { key: 'reset', kind: 'button', text: t('Alles auf Standard'), title: t('Alle Einstellungen der gewählten Kommunikationsobjekte auf Standard zurücksetzen'),
        disabled: !all.length, onClick: () => save(all, t('{n} Kommunikationsobjekte: Standard der Applikation wiederhergestellt.', { n: items.length })), readonly: lock },
    ];
    return sh.renderSettings(fields, (key, v) => {
      if (lock) return null;
      const bodies = items.map((i) => {
        if (key === 'flags') return { dev: i.dv.id, ref: i.ref, body: { flags: Object.fromEntries(Object.entries(v).filter(([k]) => !i.base.locked?.[k]).map(([k, on]) => [k, on === !!i.base.flags[k] ? null : on])) } };
        const std = i.def[key];
        return { dev: i.dv.id, ref: i.ref, body: { [key]: v === '' || v === std ? null : v } };
      });
      return save(bodies, t('{n} Kommunikationsobjekte: Gespeichert.', { n: items.length }));
    }, { frozen: viewOnly || items.some((i) => sh.deviceBusy(d, i.dv.id)) });
  }

  const loadWatch = new WeakSet();
  let loadNode = null;
  function assocComForm(d) {
    const marks = Object.hasOwn(d, 'assocMarks') && Array.isArray(d.assocMarks) ? new Set(d.assocMarks) : null;
    if (!marks?.size) return null;
    const rows = sh.assocRows(d).filter((r) => marks.has(r.key) && !r.bus && r.com);
    const list = [];
    let waiting = false;
    for (const r of rows) {
      const dv = d.project.devices.find((x) => x.id === r.dev);
      if (!dv?.appId) continue;
      let st = ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state;
      if (!st?.model) {
        const entry = sh.entryOf(d, dv);
        if (!entry || !ctx.loadApp) continue;
        st = sh.deviceState(d, dv, entry);
        if (!st.model) {
          st.loading ??= sh.withState(st, () => ctx.loadApp(st.appId)).finally(() => { st.loading = null; });
          if (!loadWatch.has(st)) {
            loadWatch.add(st);
            st.loading.then(() => { loadWatch.delete(st); if (!sh.editingProps?.()) ctx.renderProps(); }, () => loadWatch.delete(st));
          }
          waiting = true;
          continue;
        }
      }
      const vis = sh.koEntriesOf(d, dv)?.find((e) => e.com === r.com);
      const hit = vis && st.model.coms[vis.id] ? { id: vis.id } : Object.values(st.model.coms ?? {}).find((c) => (comKey(st.appId, c.oid) ?? c.oid) === r.com);
      if (hit) list.push({ dv, st, id: hit.id, hidden: !!r.hidden || !vis });
    }
    if (waiting) return (loadNode ??= loadingBox(t('Wird geladen …')));
    if (!list.length) return null;
    if (list.length === 1) return comSettingsFormOf(d, list[0].dv, list[0].st, list[0].id, { viewOnly: list[0].hidden });
    return comMultiFormOf(d, list, { mixed: t('Mehrfachauswahl') });
  }

  function comDptItems(d, com, def, cur) {
    const tree = dptTree(d.dpts ?? [], { bits: objectSizeBits(com.size), keep: [def, cur] });
    const items = tree.map((x) => ({
      value: x.id, level: x.level,
      label: x.number === null ? dptLabel(x.id) : x.level === 0 ? `${x.number}.* ${x.text}`.trimEnd() : `${x.number} ${x.text}`.trimEnd(),
    }));
    return def ? items : [{ value: '', label: t('Nicht definiert'), level: 0 }, ...items];
  }

  function adoptComs(d, dv, res) {
    if (!res?.coms) return;
    const live = d.project?.devices?.find((x) => x.id === dv.id) ?? dv;
    live.coms = res.coms;
    redrawDevice(d);
  }

  async function saveComSettingsMulti(d, bodies, msg, area = null) {
    const ok = await undoWrap(d, bodies[0]?.dev, { label: undoLabel(UNDO_COM_SETTINGS), parts: ['coms'], jump: { kind: 'com', ref: bodies[0]?.ref }, area }, async () => {
      try {
        for (const b of bodies) adoptComs(d, d.project.devices.find((x) => x.id === b.dev) ?? { id: b.dev }, await api.projects.devices.updateCom(d.id, b.dev, b.ref, b.body));
        return true;
      } catch (e) {
        setStatus(t('Nicht gespeichert: {error}', { error: e.message }), e);
        return false;
      }
    });
    if (!ok) { await afterLinks(d); return false; }
    await afterLinks(d);
    setStatus(msg);
    return true;
  }

  async function saveComSettings(d, dv, ref, body, msg = t('Gespeichert.'), area = null) {
    const only = Object.keys(body ?? {}).length === 1 && 'dpt' in body;
    const coms = ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state?.model?.coms;
    const num = coms?.[resolveModelKey(coms, `${dv.appId}_${ref}`)]?.number ?? ref;
    const label = only ? undoLabel(UNDO_COM_DPT, { num }) : undoLabel(UNDO_COM_SETTINGS);
    const ok = await undoWrap(d, dv.id, { label, parts: ['coms'], jump: { kind: 'com', ref }, area }, async () => {
      try { adoptComs(d, dv, await api.projects.devices.updateCom(d.id, dv.id, ref, body)); return true; } catch (e) {
        setStatus(t('Nicht gespeichert: {error}', { error: e.message }), e);
        return false;
      }
    });
    if (!ok) {
      ctx.renderProps();
      return false;
    }
    await afterLinks(d);
    setStatus(msg);
    return true;
  }

  return { comSelected, comForm, assocComForm, comDptItems, saveComSettings };
}
