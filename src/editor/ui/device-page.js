import { DEVICE_ICON } from '../../shared/ui/device-icon.js';
import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createRunToggle } from './run-toggle.js';
import { createReconstructDialog } from '../../shared/ui/reconstruct-dialog.js';
import { reconstructOnline } from '../../shared/ui/reconstruct-online.js';
import { createToolMenu } from '../../shared/ui/tool-menu.js';
import { suggestFilter, SUGGEST_PA_FIELDS } from '../../shared/ui/dialog-search.js';
import { ask } from '../../shared/ui/dialog.js';
import { infoSections, loadingBox } from '../../shared/ui/device-info.js';
import { dsec, emptyNote } from '../../shared/ui/props-panel.js';
import { iaText } from '../../shared/core/knxip.js';
import { parseAddress, lineScanRows, switchProgModeAccess, addressName, addressTunnel } from '../../shared/core/line-scan.js';
import { maskText, manufacturerText, progModeText } from './line-scan-view.js';
import { createRun, reconstructDevices, deviceReport, withPresets, readHints, productLabel, undoEnv, stateEnv, applicationCell } from '../../shared/ui/reconstruct-run.js';
import { rowProgress, progressState, progressText } from '../../shared/ui/row-progress.js';
import { createNotes, conflictNotes, tunnelNotes, progModeNotes } from '../../shared/ui/diag-notes.js';
import { tunnelCheck } from '../core/tunnel-check.js';

const TARGET_POLL_MS = 2000;
const POLL_MS = 300;
const FROM = 'device';
export function createDevicePage(ctx, deps) {
  const st = { host: null, address: '', state: null, busy: false, text: '', destroyed: false, seenJob: null, buttons: {}, toggle: null, input: null, hint: null,
    recon: null };
  const menu = createToolMenu();
  const api = () => ctx.config.api.diagnostics.device;
  const q = (sel) => st.host?.querySelector(sel);
  const ia = () => parseAddress(st.address);
  const nameOf = () => (ia() === null ? '' : addressName(deps.names().devices?.get(ia())));
  const blinking = () => !!deps.blink?.blinks(st.address);
  const otherBlinks = () => deps.blink?.running() && !blinking();
  const current = () => (st.state && st.state.address === st.address ? st.state : null);
  function setState(s) { st.state = s; st.stateKey = st.target?.key ?? null; }
  const infoNow = () => (st.info && st.info.address === st.address ? st.info : null);
  function merge(s) {
    setState(s);
    const prev = st.info && st.info.address === s.address ? st.info.view : null;
    st.info = { address: s.address, state: s, view: { ...prev, address: s.address, info: { ...(prev?.info ?? {}), ...s } } };
  }

  const alert = (text) => ask(text, { title: t('Gerät'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
  const say = (text) => { st.text = text; const n = q('.diag-device-live'); if (n) n.textContent = text; };

  function projectNow() {
    if (!deps.project() || ia() === null) return null;
    const names = deps.names();
    const appId = names.deviceApps?.get(ia()) ?? '';
    const server = infoNow()?.view?.project ?? null;
    const name = nameOf();
    const out = { ...(server ?? {}), ...(name && { name }), ...(appId && !server?.appId && { appId }) };
    return Object.keys(out).length ? out : null;
  }
  const viewNow = () => ({ address: st.address, info: infoNow()?.view?.info ?? null, project: projectNow() });
  const sectionsNow = () => (infoNow() ? infoSections(viewNow(), { progDot: true }) : []);
  const infoList = (secs) => el('div', 'diag-device-info', {}, ...secs.map((s) => dsec(s.title, s.rows)).filter(Boolean));
  function stateView() {
    const rc = reconView();
    const secs = st.reading ? [] : sectionsNow();
    return el('div', 'diag-device-state', {}, ...(rc ? [el('div', 'details', {}, rc)] : []), ...(st.reading ? [loadingBox(t('Geräteinfo wird abgefragt …'), true)] : []), ...(secs.length ? [infoList(secs)] : st.reading ? [] : [emptyNote(ia() === null ? t('Physikalische Adresse eingeben (Bereich.Linie.Gerät), z. B. 1.1.5.') : t('„Erreichbarkeit prüfen“ liest die Geräteinfo.'))]));
  }
  function renderNotes() {
    if (!st.notes) return;
    const s = current();
    const failed = !!s && !s.reachable && st.stateKey === st.target?.key;
    const tunnel = deps.project() && st.target?.kind === 'tunnel' ? tunnelCheck(st.target, deps.names().devices ?? new Map(), deps.names().deviceLabels) : null;
    st.notes.set([...(s && !s.reachable ? [{ level: 'warning', id: 'unreachable', text: t('{address}: nicht erreichbar', { address: s.address }) }] : []), ...(s ? conflictNotes([{ address: s.address, conflict: s.conflict ?? null }]) : []), ...tunnelNotes(tunnel), ...(deps.usbNotes?.(st.target, { last: failed }) ?? []), ...progModeNotes(s?.progModeDevices ?? [])]);
  }
  async function refreshTarget() {
    clearTimeout(st.targetTimer);
    st.targetTimer = null;
    const before = JSON.stringify(st.target ?? null);
    try { const s = await deps.groupStatus?.(); st.target = s?.target ?? null; } catch { st.target = null; }
    if (st.destroyed) return;
    if (JSON.stringify(st.target) !== before) renderNotes();
    if (st.host?.isConnected) st.targetTimer = setTimeout(refreshTarget, TARGET_POLL_MS);
  }
  function renderState() {
    const box = q('.diag-device-body');
    if (box) {
      box.replaceChildren(stateView());
    }
    renderNotes();
  }

  function why(kind) {
    if (ia() === null) return t('Zuerst eine gültige physikalische Adresse eingeben (Bereich.Linie.Gerät).');
    if (st.busy) return t('Eine Aktion läuft.');
    if (kind === 'reconstruct') {
      if (deps.blink?.running()) return t('Das Gerät blinkt – erst „Stopp“ drücken.');
      if (!deps.project()) return t('Kein Projekt gewählt – die Rekonstruktion braucht ein Projekt.');
      if (!ctx.config.api.projects?.devices?.add) return t('In diesem Projekt können keine Geräte angelegt werden.');
      return '';
    }
    if (kind === 'blink') {
      if (otherBlinks()) return t('Es blinkt bereits ein anderes Gerät ({address}).', { address: deps.blink.address() ?? '' });
    } else if (deps.blink?.running()) return t('Das Gerät blinkt – erst „Stopp“ drücken.');
    const s = current();
    if ((kind === 'on' || kind === 'off' || kind === 'blink') && s?.reachable && !s.access) return t('Dieses Gerät unterstützt das Schalten des Programmiermodus nicht (Maskenversion {mask}).', { mask: maskText(s.mask) });
    return '';
  }
  function sync() {
    if (st.destroyed || !st.host?.isConnected) return;
    const lock = st.busy || !!deps.blink?.running();
    for (const [kind, btn] of Object.entries(st.buttons)) { const w = why(kind); btn.disabled = !!w; btn.title = w || btn.dataset.tip; }
    st.toggle?.update({ running: blinking(), disabled: !!why('blink'), title: why('blink') });
    if (st.input) { st.input.disabled = lock; st.input.classList.toggle('is-invalid', !!st.address && ia() === null); }
  }

  async function reconstruct() {
    if (why('reconstruct')) return;
    const address = st.address;
    const ia0 = ia();
    const prj = deps.project();
    st.busy = true;
    st.recon = { address, ia: ia0, prj, run: null, row: null, plan: null };
    say(t('{address}: erkenne die Applikation …', { address }));
    sync();
    let failed = '';
    try {
      const s = await api().check(address, { application: true, project: deps.project(), from: FROM });
      if (st.destroyed) return;
      merge(s);
      renderState();
      if (!s.reachable) {
        st.recon = null;
        st.busy = false;
        say('');
        alert(t('{address}: nicht erreichbar', { address }));
      } else {
        const names = deps.names();
        const found = { address, ia: ia0, how: 'disconnect', state: 'read', mask: s.mask, manufacturer: s.manufacturer, serial: s.serial, application: s.application ?? null, orderInfo: s.orderInfo ?? null, hardwareType: s.hardwareType ?? null, conflict: s.conflict ?? null };
        const dlg = createReconstructDialog(document.body, {
          subtitle: `${address}${nameOf() ? ` ${nameOf()}` : ''}`,
          onCancel: () => { if (st.recon?.run) st.recon.run.cancelled = true; dlg.update(); },
          onClose: () => { if (st.recon && !st.recon.run) { st.recon = null; say(''); } },
          prepare: {
            api: ctx.config.api, online: reconstructOnline(ctx), project: prj, canAdd: !!ctx.config.api.projects?.devices?.add, readOnly: !!ctx.projectArchived?.(prj), catalogs: deps.catalogs,
            rowsFor: (index) => lineScanRows([found], names.devices ?? new Map(), { compare: true, projectApps: names.deviceApps ?? new Map(), projectProducts: names.deviceProducts ?? new Map(), index, lang: ctx.config.lang?.() }),
            onStart: (sel) => runPrepared(dlg, sel, { address, ia0, prj }),
          },
        });
        say(t('{address}: Rekonstruktion vorbereiten …', { address }));
        st.busy = false;
      }
    } catch (e) {
      if (st.destroyed) return;
      st.recon = null;
      st.busy = false;
      say('');
      failed = e?.message ?? String(e);
    }
    if (st.destroyed) return;
    renderState();
    sync();
    ctx.renderProps?.();
    if (failed) alert(failed);
  }
  async function runPrepared(dlg, sel, { address, ia0, prj }) {
    st.busy = true;
    const plans = sel.plans.map(({ r, plan }) => ({ r, plan: withPresets(plan, { connect: t('Gerät erreichbar'), detect: applicationCell(r) ?? '' }) }));
    const run = createRun(plans, { choice: sel.choice });
    Object.assign(st.recon, { run, row: plans[0].r, plan: plans[0].plan });
    dlg.begin(plans.map(({ r, plan }) => ({ id: String(r.ia), name: `${address} ${nameOf() || plan.product?.name || ''}`.trim(), item: run.items.get(r.ia),
      report: () => deviceReport(run, r.ia, { errorText: deps.errorText, project: prj }) })));
    say(t('{address}: Rekonstruktion läuft …', { address }));
    sync();
    const redraw = () => { dlg.update(); };
    redraw();
    let failed = '';
    try {
      await reconstructDevices({ api: ctx.config.api, project: prj, errorText: deps.errorText, choice: sel.choice, applyChoice: sel.applyChoice, undo: undoEnv(ctx), ...stateEnv(ctx), redraw, renderProps: () => ctx.renderProps?.(), wantDevice: true, from: FROM }, plans, run);
      run.active = false;
      if (st.destroyed) return;
      try { await deps.projectChanged?.(); } catch (e) { failed = e?.message ?? String(e); }
      const item = run.items.get(ia0);
      const state = progressState(item);
      say(state === 'ok' ? t('{address}: Rekonstruktion beendet – {text}', { address, text: progressText(item) })
        : state === 'cancelled' ? t('{address}: Rekonstruktion abgebrochen', { address }) : t('{address}: Rekonstruktion fehlgeschlagen – {text}', { address, text: progressText(item) }));
    } catch (e) {
      failed = e?.message ?? String(e);
    } finally {
      run.active = false;
      if (st.destroyed) dlg.destroy(); else dlg.finish();
    }
    if (st.destroyed) return;
    st.busy = false;
    renderState();
    sync();
    ctx.renderProps?.();
    if (failed) alert(failed);
  }
  function reconView() {
    const rc = st.recon;
    if (!rc?.run || rc.run.active || rc.address !== st.address) return null;
    const item = rc.run.items.get(rc.ia);
    const res = rc.run.results?.get(rc.ia);
    const got = res?.got;
    const done = !rc.run.active;
    const pp = rc.plan.projectProduct;
    const used = rc.run.used.get(rc.ia) ?? (pp ? { name: pp.text || pp.orderNumber, orderNumber: pp.text ? pp.orderNumber : '' } : rc.plan.product);
    const hints = done && got?.image ? readHints(got, deps.errorText) : [];
    const open = done && res?.device ? el('a', 'diag-device-open', { href: `#/prj/${rc.prj}/dev/${res.device.id}`, 'data-action': 'device-open-project' }, el('span', 'mdi mdi-open-in-new', { 'aria-hidden': 'true' }), el('span', '', { text: t('Im Projekt öffnen') })) : null;
    return dsec(t('Rekonstruktion'), [
      [t('Zustand'), rowProgress(item)],
      [t('Applikation'), applicationCell(rc.row)],
      [t('Produkt'), used ? productLabel(used) : ''],
      ...(done && got?.image ? (got.image.tablesSkipped
        ? [[t('Parameter'), String(got.params)]]
        : [[t('Parameter'), String(got.params)], [t('Gruppenadressen'), String(got.groups)], [t('Verknüpfungen'), String(got.links)]]) : []),
      [t('Hinweise'), hints.length ? el('ul', 'diag-device-hints', {}, ...hints.map((h) => el('li', '', { text: h }))) : ''],
      [t('Projektgerät'), open]]);
  }

  async function run(label, fn) {
    if (st.busy) return;
    const address = st.address;
    st.busy = true;
    say(label);
    sync();
    try {
      const s = await fn(address);
      if (st.destroyed) return;
      if (st.info?.state !== s) merge(s);
      setState(s);
      say(summary(s));
    } catch (e) {
      if (st.destroyed) return;
      say('');
      alert(e?.message ?? String(e));
    }
    st.busy = false;
    renderState();
    sync();
    ctx.renderProps?.();
  }
  function summary(s) {
    if (!s.reachable) return t('{address}: nicht erreichbar', { address: s.address });
    const prog = s.progMode === null ? '' : t(', Programmiermodus {state}', { state: progModeText(s.progMode) });
    return t('{address}: erreichbar – Maskenversion {mask}, Hersteller {man}{prog}', { address: s.address, mask: maskText(s.mask), man: manufacturerText(s.manufacturer), prog });
  }
  async function readInfo(address) {
    st.reading = true;
    renderState();
    try { return await readInfoJob(address); } finally { st.reading = false; }
  }
  async function readInfoJob(address) {
    let v = await api().info.startAt(address, { project: deps.project(), from: FROM });
    while (v.state === 'running') {
      if (st.destroyed) { api().info.cancel(v.id).catch(() => {}); return { address, reachable: false }; }
      await new Promise((r) => { setTimeout(r, deps.pollMs ?? POLL_MS); });
      v = await api().info.get(v.id);
    }
    if (v.state === 'error' && v.error) throw new Error(deps.errorText ? deps.errorText(v.error.code, v.error.detail, v.error.params) : String(v.error.code));
    const info = v.state === 'done' && v.info ? v.info : { address, reachable: false };
    const state = { ...info, address, access: Number.isInteger(info.mask) ? switchProgModeAccess(info.mask) : null, source: v.source ?? null };
    st.info = { address, view: { address, info: state, project: v.project ?? null }, state };
    return state;
  }
  const check = () => run(t('Prüfe {address} …', { address: st.address }), readInfo);
  const quickCheck = () => run(t('Prüfe {address} …', { address: st.address }), (a) => api().check(a, { project: deps.project(), from: FROM }));
  const setProg = (on) => run(on ? t('Schalte den Programmiermodus von {address} ein …', { address: st.address }) : t('Schalte den Programmiermodus von {address} aus …', { address: st.address }),
    async (a) => { const s = await api().setProgMode(a, on, { project: deps.project(), from: FROM }); return s; });
  async function startBlink() { if (!why('blink')) { say(t('{address}: Blinken …', { address: st.address })); await deps.blink.start(st.address, { project: deps.project(), from: FROM }); sync(); } }

  function onBlink() {
    if (st.destroyed) return;
    const job = deps.blink.job();
    if (job && job.state !== 'running' && st.seenJob === job.id) {
      st.seenJob = null;
      if (job.address === st.address) {
        say(job.error ? t('{address}: Blinken fehlgeschlagen', { address: job.address })
          : t('{address}: Blinken beendet – Programmiermodus wiederhergestellt ({state})', { address: job.address, state: progModeText(job.original) }));
        sync();
        if (st.host?.isConnected) quickCheck();
      }
      return;
    }
    if (job?.state === 'running') {
      st.seenJob = job.id;
      if (job.address === st.address && st.host?.isConnected) say(job.phase === 'restoring' ? t('{address}: stelle den Programmiermodus wieder her …', { address: job.address }) : t('{address}: Blinken …', { address: job.address }));
    }
    sync();
  }
  const offBlink = deps.blink?.on(onBlink);

  function suggest() {
    const devices = deps.names().devices;
    if (!deps.project() || !devices?.size) { menu.close(); return; }
    const hit = suggestFilter(st.input.value, SUGGEST_PA_FIELDS);
    const items = [...devices].sort((a, b) => a[0] - b[0]).filter(([, e]) => !addressTunnel(e)).map(([n, e]) => ({ addr: iaText(n), name: addressName(e) }))
      .filter((x) => hit((k) => (k === 'pa' ? x.addr : x.name || undefined)))
      .map((x) => ({ kind: x.addr, label: `${x.addr} ${x.name}`.trim(), icon: DEVICE_ICON }));
    if (!items.length) { menu.close(); return; }
    menu.open({ items, anchor: st.input, owner: st.input, cls: 'diag-ga-menu', minWidth: st.input.getBoundingClientRect().width,
      onPick: (kind) => { st.input.dataset.picked = '1'; take(kind); st.input.focus(); delete st.input.dataset.picked; } });
  }
  function take(value, { navigate = true } = {}) {
    const text = String(value ?? '').trim();
    st.address = text;
    if (st.input && st.input.value !== text) st.input.value = text;
    if (navigate && ia() !== null) ctx.navigateArea?.('diagnostics', 'device', text);
    renderState();
    sync();
    ctx.renderProps?.();
  }

  function addressField() {
    st.input = el('input', 'diag-input diag-device-address', { type: 'text', id: 'diag-device-address', value: st.address, placeholder: t('z. B. 1.1.5'), spellcheck: 'false', 'aria-autocomplete': 'list',
      title: t('Physikalische Adresse (Bereich.Linie.Gerät)'), ...NO_AUTOFILL });
    st.input.addEventListener('focus', () => { if (!st.input.dataset.picked) suggest(); });
    st.input.addEventListener('click', () => { if (!menu.isOpen(st.input)) suggest(); });
    st.input.addEventListener('input', () => { st.address = st.input.value.trim(); suggest(); renderState(); sync(); ctx.renderProps?.(); });
    st.input.addEventListener('change', () => take(st.input.value));
    st.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !why('check')) { menu.close(); take(st.input.value); check(); } });
    return el('span', 'diag-device-box', {}, el('label', 'diag-field-label', { for: 'diag-device-address', text: t('Physikalische Adresse') }), st.input);
  }

  function tools() {
    const btn = (kind, action, icon, text, tip, onClick) => {
      const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, title: tip, 'data-tip': tip }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
      b.addEventListener('click', onClick);
      st.buttons[kind] = b;
      return b;
    };
    st.buttons = {};
    st.toggle = createRunToggle({ action: 'device-blink', startText: t('Blinken'), stopText: t('Stopp'), startIcon: 'led-on', onStart: startBlink, onStop: () => deps.blink.stop(),
      startTitle: t('Programmiermodus abwechselnd ein- und ausschalten, bis „Stopp“ – am Ende wird der vorherige Zustand wiederhergestellt'), stopTitle: t('Blinken beenden und den vorherigen Zustand wiederherstellen') });
    const reconTip = t('Applikation des Geräts erkennen, das Gerät im Projekt anlegen bzw. ergänzen und seine Programmierung aus dem Gerät lesen (nur lesende Telegramme) – der Fortschritt steht im Dialog „Rekonstruktion“');
    const reconBtn = btn('reconstruct', 'device-reconstruct', 'hammer-wrench', t('Rekonstruieren'), reconTip, reconstruct);
    return [addressField(), btn('check', 'device-check', 'access-point-check', t('Erreichbarkeit prüfen'), t('Prüfen, ob das Gerät antwortet, und seinen Zustand lesen (nur lesende Telegramme)'), check),
      el('span', 'tool-sep'), el('span', 'diag-field-label diag-device-label', { text: t('Programmiermodus') }),
      btn('on', 'device-on', 'toggle-switch', t('Ein'), t('Programmiermodus des Geräts dauerhaft einschalten'), () => setProg(true)),
      btn('off', 'device-off', 'toggle-switch-off-outline', t('Aus'), t('Programmiermodus des Geräts dauerhaft ausschalten'), () => setProg(false)),
      st.toggle.element, el('span', 'tool-sep'), reconBtn, el('span', 'spacer')];
  }
  function main() {
    st.notes = createNotes();
    return [st.notes.element, el('div', 'diag-scroll diag-device-body'),
    el('span', 'diag-device-live', { role: 'status', 'aria-live': 'polite', text: st.text })];
  }
  function mount(frame) {
    st.host = frame;
    st.destroyed = false;
    renderState();
    sync();
    refreshTarget();
    if (deps.blink?.running()) onBlink();
  }
  function props() { return el('div', 'details'); }

  return {
    tools, main, mount, props, state: st,
    rerender: () => { renderState(); sync(); },
    setAddress: (pa) => { if (String(pa ?? '').trim() !== st.address) take(pa, { navigate: false }); },
    address: () => (ia() === null ? '' : st.address),
    refreshTarget,
    destroy() { st.destroyed = true; clearTimeout(st.targetTimer); menu.destroy(); offBlink?.(); },
  };
}
