import { etsVersion, keepSpaces } from '../core/format.js';
import { deviceLabel } from '../core/device-label.js';
import { el } from './dom.js';
import { uiSelect } from './ui-select.js';
import { createAppChangeDialog } from './app-change-dialog.js';
import { ApiError } from '../platform/api-client.js';
import { etsClassOf } from '../core/schema-caps.js';
import { splitProjectHash } from './routes.js';
import { t, tn, locale } from './i18n.js';
import { appName, sameAppId } from '../core/meta.js';
import { N_ } from '../core/i18n.js';
import { rootOf } from './project-kit.js';
import { beginOp } from './project-step.js';
import { deviceBusyText } from './device-busy-note.js';

const UNDO_APP = N_('Applikation gewechselt: {from} → {to}');
const UNDO_APP_TO = N_('Applikation gewechselt auf {to}');

export function createProjectAppChange(sh) {
  const { ctx, api, P, RO, setStatus } = sh;
  const { entryOf } = sh;
  const { forgetDevicePart, fullHash, inProject, replaceHash, stamp } = sh;
  const { dropDeviceTabs, forgetHistory, refresh } = sh;
  const { renderWindow } = sh;
  const { ensureEntry } = sh;
  const { settingCharset } = sh;
  const { openDevice } = sh;
  const { editingProps } = sh;
  const { undoLabel, undoWrap } = sh;

  const appLabel = (a) => appName(a, ctx.config?.lang?.());
  function appChoices(d, dv) {
    const e = entryOf(d, dv);
    const cur = e?.apps?.find((a) => a.id === dv.appId);
    if (!e || !cur) return [];
    const out = new Map();
    const add = (entry, source) => {
      if (entry.manufacturerId !== e.manufacturerId) return;
      for (const a of entry.apps ?? []) {
        if (out.has(a.id) || a.number !== cur.number) continue;
        if (source === 'global' && [...out.values()].some((c) => c.source === 'global' && c.version === Number(a.version) && etsClassOf(c.schema) !== etsClassOf(entry.schema))) continue;
        out.set(a.id, { pid: entry.id, appId: a.id, id: a.id, name: appLabel(a), number: a.number, version: Number(a.version), replaces: a.replaces, source, schema: entry.schema,
          origin: source === 'global' ? 'catalog' : entry.source?.kind === 'knxproj' ? 'file' : 'project', label: `${appLabel(a)} V${etsVersion(a.version)}` });
      }
    };
    add(e, 'project');
    for (const x of d.catalog) add(x, 'project');
    for (const x of P.global) add(x, 'global');
    const collator = new Intl.Collator(locale());
    return [...out.values()].sort((x, y) => collator.compare(x.name, y.name) || x.version - y.version);
  }

  function choiceLabel(c) {
    if (RO) return c.origin === 'file' ? t('{app} (Projektdatei)', { app: c.label }) : t('{app} (Katalog)', { app: c.label });
    return c.source === 'global' ? t('{app} (globaler Katalog)', { app: c.label }) : c.label;
  }

  function appChange(d, dv, app) {
    if (!P.globalLoaded) { P.globalLoaded = true; api.catalog.list().then((g) => { P.global = g; if (!editingProps()) ctx.renderProps(); }, () => {}); }
    const choices = appChoices(d, dv);
    const progBusy = sh.deviceBusy(d, dv.id);
    const busy = P.appBusy === dv.id || !!progBusy;
    const others = choices.filter((c) => c.appId !== dv.appId);
    const option = (c) => ({ value: c.appId, label: choiceLabel(c), selected: c.appId === dv.appId });
    const sel = uiSelect('project-input project-select', { id: 'project-app-change', 'aria-label': t('Applikationsprogramm ändern') }, choices.map(option));
    sel.value = dv.appId;
    sel.disabled = !others.length || busy;
    if (progBusy) sel.title = deviceBusyText(progBusy);
    sel.addEventListener('change', () => { const c = choices.find((x) => x.appId === sel.value); if (c) changeApplication(d, dv, c); });
    const curVersion = Number(app.version);
    const newest = choices.filter((c) => c.version > curVersion).sort((x, y) => y.version - x.version)[0];
    const upd = el('button', 'btn', { type: 'button', 'data-action': 'app-update', text: t('Aktualisieren'),
      title: newest ? keepSpaces(t('Auf {app} aktualisieren', { app: choiceLabel(newest) }))
        : RO ? t('Keine neuere Version in Projektdatei oder Katalog') : t('Keine neuere Version im Projekt- oder globalen Katalog') });
    upd.disabled = !newest || busy;
    if (progBusy) upd.title = deviceBusyText(progBusy);
    upd.addEventListener('click', () => { if (newest) changeApplication(d, dv, newest); });
    return el('div', 'project-settings project-app-change', {},
      el('div', 'project-setting', { 'data-key': 'app-change' }, el('label', 'project-setting-label', { for: 'project-app-change', text: t('Applikationsprogramm ändern') }),
        el('div', 'project-select-box', {}, sel, el('span', 'project-select-chevron mdi mdi-chevron-down'))),
      el('div', 'project-setting', { 'data-key': 'app-update' }, el('span', 'project-setting-label', { text: t('Applikationsprogramm-Version aktualisieren') }), el('div', '', {}, upd)));
  }

  async function changeApplication(d, dv, c) {
    if (P.appBusy) return;
    if (ctx.onlineRunning?.(rootOf(d).id, dv.id)) { setStatus(t('Eine Online-Funktion läuft gerade'), 'hint'); return; }
    if (sh.refuseBusy(d, dv.id)) return;
    P.appBusy = dv.id;
    ctx.renderProps();
    try { await changeApplicationNow(d, dv, c); } finally { P.appBusy = null; ctx.renderProps(); }
  }

  const koLine = (k) => `${k.number}: ${k.text || t('ohne Namen')}${k.fn ? ` – ${k.fn}` : ''}`;
  const applyPhase = {
    prepare: () => t('Sicherungsstand wird angelegt …'),
    app: () => t('Applikation wird eingesetzt …'),
    write: () => t('Projekt wird geschrieben …'),
    derive: () => t('Projektdaten werden aktualisiert …'),
  };
  const progressView = (p) => {
    const n = Math.max(1, Number(p.done) || 1);
    const total = Number(p.total) || 0;
    const byStep = {
      compat: { title: t('Update-Pfad wird ermittelt …'), sub: '' },
      plan: { title: t('Werte werden übertragen …'), sub: total ? t('Durchgang {n} von {total}', { n: Math.min(n, total), total }) : '' },
      calc: { title: t('Berechnungen werden ausgeführt …'), sub: t('Runde {n}', { n }) },
      reset: { title: t('Standardeinstellung wird vorbereitet …'), sub: '' },
      paths: { title: t('Pfade werden ermittelt …'), sub: '' },
      apply: { title: t('Änderung wird übernommen …'), sub: applyPhase[p.phase]?.() ?? '' },
    };
    return { pct: p.pct ?? 0, ...(byStep[p.step] ?? { title: '', sub: '' }) };
  };
  const linkCount = (list) => (list ?? []).reduce((sum, x) => sum + (x.gas?.length ?? 0), 0);
  const MAX_STALE = 3;

  async function changeApplicationNow(x, dv, c) {
    const d = rootOf(x);
    const e = entryOf(d, dv);
    const cur = e?.apps?.find((a) => a.id === dv.appId);
    const from = cur ? `${appLabel(cur)} V${etsVersion(cur.version)}` : t('bisherige Applikation');
    for (const tb of ctx.tabs.filter((y) => y.prj === d.id && y.dev === dv.id && y.state.model)) {
      await ctx.commitPending?.(tb.state);
      const wasBlocked = tb.state.saveBlocked;
      if (wasBlocked || !(await ctx.saveState(tb.state))) {
        setStatus(t('Applikation nicht gewechselt: Die letzten Änderungen dieses Geräts konnten nicht gespeichert werden. Bitte später erneut versuchen bzw. neu laden.'), wasBlocked ? true : 'note');
        ctx.renderProps();
        return;
      }
    }
    let body = { pid: c.pid, appId: c.appId, global: c.source === 'global', ...settingCharset() };
    const failedText = (err) => t('Applikation nicht gewechselt: {error}', { error: err.message });
    const showing = ctx.view === 'device' && ctx.S?.prj === d.id && ctx.S.dev === dv.id;
    let ac = new AbortController();
    let dialog = null;
    let closeResolve;
    const closed = new Promise((r) => { closeResolve = r; });
    dialog = createAppChangeDialog(document, { deviceLabel: deviceLabel(dv), fromName: from, toName: c.label,
      onCancel: () => { ac.abort(); dialog.destroy(); closeResolve(); } });
    let tabsDropped = false;
    const leave = async () => { dialog.destroy(); if (tabsDropped) await reopenAfterApplication(d, dv.id, showing, '', false); ctx.renderProps(); };
    const isCancelled = (err) => ac.signal.aborted || (err instanceof ApiError && err.data?.code === 'cancelled');
    let stales = 0;
    let staleNote = '';
    const label = cur ? undoLabel(UNDO_APP, { from: `${cur.name} V${etsVersion(cur.version)}`, to: c.label }) : undoLabel(UNDO_APP_TO, { to: c.label });
    let joint;
    const jointOp = () => (joint === undefined ? (joint = beginOp(api, { label, object: { kind: 'device', id: dv.id, text: deviceLabel(dv) }, jump: { view: 'device', dev: dv.id, kind: 'params' } })) : joint);
    let result = null;
    let hint = '';
    const sigOf = (r) => JSON.stringify({ compat: r.compat, ways: r.ways, variants: r.variants });
    let adopted = c.source !== 'global' || RO;
    for (;;) {
      if (!result) {
        ac = new AbortController();
        dialog.step(1);
        if (staleNote) dialog.progress({ pct: 0, title: staleNote, sub: '' });
        try {
          result = await api.projects.devices.checkApplication(d.id, dv.id, body, { onProgress: (p) => dialog.progress(progressView(p)), signal: ac.signal });
        } catch (err) {
          if (isCancelled(err)) { await leave(); return; }
          setStatus(failedText(err), 'note');
          dialog.error(failedText(err));
          await closed;
          await leave();
          return;
        }
      }
      const variant = await dialog.showResult(result, { note: hint });
      hint = '';
      if (!variant) { await leave(); return; }
      if (ctx.onlineRunning?.(d.id, dv.id)) { setStatus(t('Eine Online-Funktion läuft gerade'), 'hint'); await leave(); return; }
      if (sh.refuseBusy(d, dv.id)) { await leave(); return; }
      dialog.step(3);
      let r = null;
      let msg = '';
      let failedChange = false;
      let stale = false;
      let stepOf = null;
      let differs = false;
      try {
        if (!adopted) {
          dialog.progress({ pct: 0, title: t('Applikation wird in den Projektkatalog übernommen …'), sub: '' });
          await ensureEntry(d, { pid: c.pid, label: c.label, appId: c.appId }, { forDevice: false, op: jointOp() });
          const entry = d.catalog.find((e) => e.apps.some((a) => a.id === c.appId)) ?? d.catalog.find((e) => e.apps.some((a) => sameAppId(a.id, c.appId)));
          if (!entry) throw new Error(t('Die gewählte Applikation ist nicht im Projektkatalog, es wurde nichts gewechselt.'));
          adopted = true;
          if (entry.id !== result.to?.pid || Number(entry.schema) !== Number(c.schema)) {
            const appId = (entry.apps.find((a) => a.id === c.appId) ?? entry.apps.find((a) => sameAppId(a.id, c.appId))).id;
            body = { pid: entry.id, appId, ...settingCharset() };
            dialog.progress({ pct: 0, title: t('Prüfung mit dem Projekteintrag …'), sub: '' });
            const again = await api.projects.devices.checkApplication(d.id, dv.id, body, { onProgress: (p) => dialog.progress(progressView(p)) });
            differs = sigOf(again) !== sigOf(result);
            result = again;
          }
        }
        if (!differs) {
          if (!tabsDropped) { await dropDeviceTabs(d.id, dv.id, { forget: false }); tabsDropped = true; }
          r = await undoWrap(d, dv.id, { label, parts: ['app', 'links', 'coms'], viewer: true, jump: { kind: 'params' }, ...(jointOp() && { joinOp: jointOp() }) }, (h) => {
            stepOf = h;
            return api.projects.devices.changeWithTicket(d.id, dv.id, { ticket: result.ticket, variant }, { onProgress: (p) => dialog.progress(progressView(p)) });
          });
          const migrate = variant === 'migrate';
          msg = `${[migrate
            ? tn(r.mapped, 'Applikationsprogramm gewechselt auf {app}: 1 Wert übernommen', 'Applikationsprogramm gewechselt auf {app}: {n} Werte übernommen', { app: c.label })
            : t('Applikationsprogramm gewechselt auf {app} ohne Migration: alle Einstellungen auf Standardwerten', { app: c.label }),
          migrate && r.dropped.length ? t('{n} nicht übernehmbar', { n: r.dropped.length }) : '',
          r.warnings?.length ? t('{n} mit Warnung', { n: r.warnings.length }) : '',
          r.coms?.length ? tn(r.coms.length, '1 Kommunikationsobjekt entfällt', '{n} Kommunikationsobjekte entfallen') : '',
          linkCount(r.unlinked) ? tn(linkCount(r.unlinked), '1 Verknüpfung entfernt', '{n} Verknüpfungen entfernt') : ''].filter(Boolean).join(', ')}.`
            + (migrate && result.ways?.migrate === 'risky' ? ` ${t('Bitte Parameter und Kommunikationsobjekte prüfen.')}` : '')
            + (RO ? ` ${t('Nur im Speicher – nicht gespeichert.')}` : '');
        }
      } catch (err) {
        stale = err instanceof ApiError && err.data?.code === 'changeStale';
        msg = err.message;
        failedChange = true;
        if (!stale) setStatus(msg, 'note');
      }
      if (differs) {
        hint = t('Nach der Übernahme in den Projektkatalog hat sich das Ergebnis geändert – bitte erneut wählen.');
        continue;
      }
      if (stale && stales++ < MAX_STALE) {
        result = null;
        staleNote = t('Der Stand hat sich geändert – die Prüfung wird neu gestartet.');
        dialog.stale(staleNote);
        continue;
      }
      if (failedChange) {
        dialog.error(stale ? t('Der Stand hat sich mehrfach geändert. Bitte erneut versuchen.') : msg);
        await closed;
      }
      try { await refresh(d); } catch { }
      if (!failedChange) {
        forgetDevicePart(d.id, dv.id);
        if (!stepOf?.recorded) forgetHistory(d.id, dv.id);
      }
      dialog.destroy();
      await reopenAfterApplication(d, dv.id, showing, failedChange ? '' : msg, false);
      return;
    }
  }

  async function reopenAfterApplication(d, devId, showing, msg, failedChange) {
    if (showing) {
      d.pendingStatus = { text: msg, error: failedChange };
      const h = stamp(d, `#/prj/${d.id}/dev/${devId}`);
      if (location.hash !== h) {
        location.hash = h;
      } else await openDevice(d, devId);
    } else {
      renderWindow(d);
      ctx.renderProps();
      if (P.active === d.id && (ctx.view === 'project' || ctx.view === 'device')) {
        const want = fullHash(d);
        const old = location.hash;
        if (old !== want && inProject(splitProjectHash(old).main, d.id)) { replaceHash(want); if (ctx.nav?.current()?.hash === old) ctx.nav.mark({ hash: want }); d.lastHash = want; }
      }
      if (msg) setStatus(msg, failedChange);
    }
  }

  return { appLabel, appChange, koLine, reopenAfterApplication };
}
