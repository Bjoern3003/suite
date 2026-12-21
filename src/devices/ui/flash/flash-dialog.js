import { el } from '../../../shared/ui/dom.js';
import { createDialogFrame } from '../../../shared/ui/dialog-frame.js';
import { createStepBar } from '../../../shared/ui/step-bar.js';
import { t, pt } from '../../../shared/ui/i18n.js';
import { errorText as apiErrorText } from '../labels.js';
import { judge, bestWay, driveIdent, kindText, knxText, progressView, resultView, verifyView, transferBytes, errorText, noWayReason, sizeText } from './flash-model.js';
import { flashEspViaWebSerial } from './esp-flash.js';
import { issueTexts, estimateText, eventError } from '../files/files-model.js';
import { createFlashSource } from './flash-source.js';
import { GROUP_ICON, GROUP_IMPORTED } from '../catalog-groups.js';
import { tabIcon } from '../devices-tabs.js';
import { versionText } from './flash-catalog.js';
import { openFlashLog } from './flash-log-view.js';
import { isChromium, WEB_SERIAL_HINT } from './browser-support.js';
import { isIp } from '../reachability.js';
import { messageBox } from '../../../shared/ui/dialog.js';
import { createKnxprodExport } from '../knxprod-export.js';

const safeName = (f) => String(f?.name ?? '').split(/[\\/]/).pop();
const WAY_RANK = { 'rp-drive': 0, 'rp-usb': 1, 'esp-usb': 2, ota: 3, knx: 4 };
const byRank = (a, b) => (WAY_RANK[a.id] ?? 9) - (WAY_RANK[b.id] ?? 9);
const WAY_TITLE = { 'rp-drive': () => t('USB'), 'rp-usb': () => t('USB'), 'esp-usb': () => t('USB'), ota: () => t('Netzwerk'), knx: () => t('KNX') };

export function createFlashDialog({ host = document.body, store, deviceName = '', ways: waysIn = [], firmware = null, presetFirmware = null, reportedChips = [], runningVersion = null, place = '', flashEsp = flashEspViaWebSerial, deviceId = null, deviceSn = null, ip = null, beforeFlash = async () => {}, chromium = isChromium(), editor = null, project = null, exportKnxprod = null, setStatus = null, navigate = (url) => globalThis.location.assign(url), job = null, tile = null } = {}) {
  let ways = [...waysIn].sort(byRank);
  const hasCatalog = typeof store.catalogAsset === 'function';
  const S = { phase: 'choose', step: 1, file: null, analysis: null, inspecting: false, inspectError: '', way: ways[0] ?? null, confirmed: false, password: '', progress: null, result: null, mode: null, cancelable: false, source: hasCatalog ? 'catalog' : 'file', knxIssues: [] };
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const life = new AbortController();
  let abort = null;
  let jobId = null;
  let runNo = null;
  let offStore = () => {};
  const aim = () => {
    const tg = fromCat() ? source.target() : null;
    return { targetVersion: tg?.raw || undefined, targetFirmware: (fromCat() ? source.targetFirmware() : null) || undefined, deviceName: deviceName || undefined, deviceSn: deviceSn || undefined, release: fromCat() && !cat.imported ? cat.release?.tag || undefined : undefined };
  };
  const aimTarget = () => (fromCat() ? source.target() : S.attached ? { app: '', version: S.attached.targetVersion ? versionText(S.attached.targetVersion) : '' } : null);
  const attachedSummary = () => S.attached.release || (S.attached.targetVersion ? versionText(S.attached.targetVersion) : '');
  const source = createFlashSource({
    store, firmware: presetFirmware ?? firmware, runningFirmware: firmware, reportedChips, deviceId, getWays: () => ways, getWay: () => S.way, setWay: (w) => { if (S.source !== 'file') S.way = w; },
    onChange: () => { if (!closed && S.phase === 'choose') draw(); },
    onPick: (file) => { if (S.source === 'file' || S.phase !== 'choose') return Promise.resolve(); return chooseFile(file); },
    onReset: () => { if (S.source === 'file' || S.phase !== 'choose') return; resetFile(); },
    onMode: (mode) => { if (closed || S.phase !== 'choose' || S.source === mode) return; S.source = mode; resetFile(); draw(); },
  });
  const cat = source.cat;
  const variantText = (variant, device) => t('Gewählt ist die Firmware für „{variant}“, das Gerät meldet sich als „{device}“.', { variant: variant ?? '', device: device ?? '' });
  const fromCat = () => S.source !== 'file';
  const waysShown = () => {
    if (fromCat()) return source.shownWays();
    const fit = S.analysis ? ways.filter((w) => judge(w, S.analysis).ok) : [];
    return fit.length ? fit : ways;
  };
  const noWay = () => (S.source === 'file' && S.analysis ? noWayReason(ways, S.analysis, { deviceChip: source.deviceChip() }) : null);

  const frame = createDialogFrame({
    kind: 'info', size: 'l', title: t('Firmware auf „{name}“ aufspielen', { name: deviceName }), icon: 'flash-outline', className: 'flash-dialog form-dialog', enterSubmits: false,
    onCancel: () => { if (S.phase === 'choose') close(null); else if (S.phase === 'done') close(S.result?.ok ? { ok: true, mode: S.mode } : null); else if (S.phase === 'running' && S.mode === 'knx') detach(); },
  });
  const pinged = { firmware: null, version: null, knx: undefined, ip: undefined };
  let fwAbort = null;
  const dlg = frame.dialog;
  let stepBar = null;
  let barSkip = null;
  const content = el('div', 'flash-content');
  frame.body.append(content);
  const fileInput = el('input', 'flash-file-input', { type: 'file', accept: '.uf2,.bin,.gz', hidden: true, tabindex: '-1' });

  const verdict = () => (S.analysis && S.way ? judge(S.way, S.analysis, { deviceChip: source.deviceChip() }) : null);
  const canNext = () => S.phase === 'choose' && S.step === 1 && Boolean(S.analysis) && !S.inspecting && !S.inspectError && !noWay() && !source.importing();
  const needStep2 = () => S.forceStep2 === true || waysShown().length > 1 || S.way?.id === 'ota' || (S.way?.id === 'esp-usb' && !S.way.local && !S.way.granted && !S.way.portName) || S.knxIssues.length > 0
    || Boolean(S.analysis && (!verdict()?.ok || verdict().warn));
  const canStart = () => {
    const v = verdict();
    return S.phase === 'choose' && (S.step === 2 || !needStep2()) && Boolean(v?.ok) && !noWay() && !S.inspecting && !source.importing() && (!v.warn || S.confirmed) && S.knxIssues.every((i) => i.checked);
  };

  let flashingMarked = false;
  function markFlashing(on) {
    if (flashingMarked === on) return;
    flashingMarked = on;
    store.setFlashing?.(on);
  }

  function close(value) {
    if (closed) return;
    closed = true;
    life.abort();
    fwAbort?.abort();
    inspectAbort?.abort();
    markFlashing(false);
    offStore();
    source.destroy();
    frame.close();
    resolve(value);
  }

  let inspectAbort = null;
  function resetFile() { inspectAbort?.abort(); inspectAbort = null; S.file = null; S.analysis = null; S.inspecting = false; S.inspectError = ''; S.upload = null; S.confirmed = false; S.knxIssues = []; S.variantNote = ''; S.forceStep2 = false; }

  function setSource(mode) {
    if (S.phase !== 'choose' || S.source === mode || !['catalog', 'import', 'file'].includes(mode) || !hasCatalog) return;
    S.source = mode;
    S.step = 1;
    resetFile();
    draw();
    source.setMode(mode);
  }

  function selectWay(id) {
    const w = ways.find((x) => x.id === id);
    if (!w || S.phase !== 'choose') return;
    S.way = w;
    S.confirmed = false;
    S.knxIssues = [];
    draw();
    if (fromCat()) source.refilter();
  }

  function next() {
    if (!canNext() || !needStep2()) return;
    S.step = 2;
    draw();
  }
  function back() {
    if (S.phase !== 'choose' || S.step !== 2) return;
    S.step = 1;
    draw();
  }

  function setConfirmed(flag) { S.confirmed = flag === true; drawButtons(); }
  function setPassword(text) { S.password = String(text ?? ''); }

  async function chooseFile(file) {
    if (!file || S.phase !== 'choose') return;
    S.file = file;
    if (!file.catalog && S.source !== 'file') { S.source = 'file'; source.setMode('file'); }
    S.analysis = null;
    S.inspectError = '';
    S.confirmed = false;
    S.knxIssues = [];
    S.inspecting = true;
    S.upload = file.catalog ? null : { done: 0, total: Number(file.size) || 0 };
    draw();
    const onProgress = (fraction) => { if (closed || S.file !== file || !S.upload) return; S.upload.done = Math.round(Math.min(1, Math.max(0, fraction)) * S.upload.total); paintUpload(); };
    inspectAbort?.abort();
    const ac = file.catalog ? null : new AbortController();
    inspectAbort = ac;
    if (ac) store.setBound?.(true);
    try {
      const a = await store.flashInspect(file.catalog ? null : file, { name: safeName(file), firmware, ...(file.catalog ? { catalog: file.catalog } : { onProgress, signal: ac.signal }) });
      if (closed || S.file !== file) return;
      S.analysis = a;
      if (!file.catalog) S.way = bestWay(ways, a);
    } catch (e) {
      if (closed || S.file !== file) return;
      S.inspectError = apiErrorText(e);
    } finally {
      if (ac) store.setBound?.(false);
      if (inspectAbort === ac) inspectAbort = null;
    }
    S.inspecting = false;
    S.upload = null;
    draw();
  }

  const fileArg = () => (S.file.catalog ? null : S.file);
  const catOpt = () => (S.file.catalog ? { catalog: S.file.catalog } : {});

  function planLines(plan) {
    const lines = [];
    if (plan.mode === 'rp' && S.way.id === 'rp-usb') lines.push(t('Das Gerät speichert seine Zustände und startet danach im Bootloader neu. Währenddessen ist es nicht erreichbar.'));
    else if (plan.mode === 'rp') lines.push(t('Die Datei wird auf das Bootloader-Laufwerk kopiert; das Gerät startet danach mit der neuen Firmware.'));
    else if (plan.mode === 'ota') lines.push(t('Das Gerät lädt die Firmware über das Netzwerk und startet danach neu.'));
    else if (plan.mode === 'knx') {
      lines.push(t('Die Datei wird über den KNX-Bus nach /firmware.bin im Gerät übertragen; danach startet das Gerät neu und installiert sie.'));
      const time = estimateText(transferBytes(S.analysis));
      if (time) lines.push(t('Das dauert bei 400 bis 570 Byte/s etwa {time}. Währenddessen belegt der Vorgang einen Tunnel der KNX-Schnittstelle.', { time }));
    }
    else if (plan.kind === 'factory') lines.push(t('Das komplette Image ersetzt Bootloader, Partitionstabelle und Applikation im Flash des ESP32.'));
    else lines.push(t('Die Applikation im Flash des ESP32 wird ersetzt; das Gerät startet danach neu.'));
    return lines;
  }

  async function start() {
    const v = verdict();
    if (!canStart()) return;
    const plan = v.plan;
    fwAbort?.abort();
    S.preDrives = new Set(bootloaderDrives().map((d) => d.mount));
    S.before = runningLine();
    S.phase = 'running';
    markFlashing(true);
    S.mode = plan.mode;
    S.progress = { phase: plan.mode === 'esp' ? 'reset' : plan.mode === 'knx' ? 'connect' : 'check' };
    S.cancelable = plan.mode !== 'rp';
    draw();
    const confirm = [...new Set([v.warn && S.confirmed ? 'mismatch' : null, source?.variantManual?.() ? 'variant' : null, ...S.knxIssues.filter((i) => i.checked && i.confirm).map((i) => i.confirm)])].filter(Boolean).join(',') || undefined;
    const rpChip = plan.mode === 'rp' || (plan.mode === 'ota' && plan.chip !== 'esp');
    try {
      if (plan.mode === 'esp' && !S.way.local) await beforeFlash(S.way);
      if (plan.mode === 'esp' && !S.way.local) await runEsp(plan);
      else if (plan.mode === 'knx') await runKnx();
      else await runServer(plan, confirm, rpChip);
    } catch (e) {
      const q = plan.mode === 'knx' || closed ? null : serverQuestion(e);
      if (q?.code === 'variantMismatch') {
        source.clearVariant();
        S.variantNote = q.lines[0];
        markFlashing(false); S.phase = 'choose'; S.step = 1; S.progress = null; S.cancelable = false; draw();
        return;
      }
      if (q) {
        if (!S.knxIssues.some((i) => i.code === q.code)) S.knxIssues.push({ ...q, checked: false });
        markFlashing(false); S.phase = 'choose'; S.step = 2; S.progress = null; S.cancelable = false; draw();
        return;
      }
      finish({ ok: false, error: e?.code ?? 'internal' }, plan.mode, rpChip, e);
    }
  }

  const sha256Hex = async (bytes) => { try { return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { return null; } };

  async function runEsp(plan) {
    abort = new AbortController();
    try {
      const image = new Uint8Array(S.file.catalog ? await store.catalogAssetFile(S.file.catalog) : await S.file.arrayBuffer());
      S.imageSha = await sha256Hex(image);
      if (abort.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
      const ident = S.way.ident ? { vendorId: S.way.ident.vendorId, productId: S.way.ident.productId, serialNumber: S.way.ident.serialNumber } : undefined;
      let granted;
      if (S.way.granted) {
        granted = store.portOfUsb?.(S.way.usbId) ?? null;
        if (!granted) throw Object.assign(new Error('port-not-found'), { code: 'port-not-found' });
      }
      const r = await flashEsp({ portName: S.way.portName ?? undefined, port: granted ?? undefined, ident, image, kind: plan.kind, signal: abort.signal, onProgress: (p) => { S.progress = p; noteStep(p); draw(); } });
      if (r?.info) {
        try { await store.reportEspInfo(r.info, S.way.comName ?? null); } catch (e) { console.warn('Gerätedaten konnten nicht gemeldet werden', e); }
      }
      const noReboot = r?.rebooted === false;
      finish({ ok: true, ...(noReboot ? { needsRestart: true, verify: { state: 'timeout' } } : {}) }, 'esp', false);
      reportEsp(true, null, null);
    } catch (e) {
      finish({ ok: false, error: e?.code ?? 'internal' }, 'esp', false, e);
      reportEsp(false, e, e?.trace ?? null);
    } finally {
      if (S.way.usbId) store.releasedUsb?.(S.way.usbId);
    }
  }

  const espSteps = [];
  function noteStep(p) {
    const last = espSteps[espSteps.length - 1];
    const step = { phase: String(p?.phase ?? ''), done: Number.isFinite(p?.done) ? p.done : undefined, total: Number.isFinite(p?.total) ? p.total : undefined };
    if (last && last.phase === step.phase) Object.assign(last, step); else espSteps.push(step);
  }
  function reportEsp(ok, error, trace) {
    if (typeof store.reportEspWeb !== 'function') return;
    const a = aim();
    const body = {
      device: { name: deviceName || null, sn: deviceSn || null, path: S.way?.portName ?? S.way?.comName ?? null },
      file: { name: S.file ? safeName(S.file) : null, size: S.analysis?.size ?? null, sha256: S.imageSha ?? null, source: S.file?.catalog ? (cat.imported ? 'import' : 'catalog') : 'local', release: a.release ?? null },
      version: a.targetVersion ?? null, firmware: a.targetFirmware ?? null, ok, steps: espSteps.map((s) => ({ ...s })),
      ...(error ? { error: { code: error.code ?? 'internal', message: String(error.detail ?? error.message ?? '') } } : {}), ...(Array.isArray(trace) ? { trace } : {}),
    };
    Promise.resolve(store.reportEspWeb(body)).then((r) => { if (r?.logId && !closed) { S.logId = r.logId; if (S.result) S.result.logId = r.logId; if (S.phase === 'done') draw(); } }, () => {});
  }

  async function runServer(plan, confirm, rpChip) {
    const name = safeName(S.file);
    const own = { tile: tile ?? undefined, chip: plan.chip ?? S.analysis?.chip ?? undefined };
    const r = await (plan.mode === 'esp'
      ? store.flashEspUsb(fileArg(), { path: S.way.path, name, ident: S.way.ident?.text, confirm, ...catOpt(), ...aim(), ...own })
      : plan.mode === 'rp'
      ? store.flashRp(fileArg(), { ...(S.way.id === 'rp-usb' ? { path: S.way.path, ident: S.way.ident?.text } : { drive: S.way.mount, ident: S.way.ident }), name, confirm, ...catOpt(), ...aim(), ...own })
      : store.flashOta(fileArg(), { id: S.way.deviceId, name, deviceChip: source.deviceChip() ?? undefined, host: S.way.host, confirm, password: S.password, ...catOpt(), ...aim(), ...own }));
    attachServer({ id: r?.id ?? null, run: r?.run ?? null, mode: plan.mode, rpChip });
  }

  function attachServer({ id, run, mode, rpChip }, seed = null) {
    if (closed) return;
    jobId = id;
    runNo = run;
    S.endEvent = null;
    const apply = (ev) => {
      if (!ev || ev.id !== jobId || ev.run !== runNo || closed || S.phase === 'done') return;
      if (ev.logId) S.logId = ev.logId;
      if (ev.running === false) { offStore(); S.endEvent = ev; finish({ ok: ev.ok === true, error: ev.error, hint: ev.hint, message: ev.message, trace: ev.trace, lastStep: ev.lastStep, verify: ev.verify, needsRestart: ev.needsRestart === true, logId: ev.logId }, mode, rpChip); return; }
      S.progress = ev;
      draw();
    };
    offStore();
    offStore = store.on((e) => { if (e.kind === 'flash') apply(e.event); else if (e.kind === 'loaded') {
      const cur = store.state.flash.get(jobId);
      if (!closed && S.phase !== 'done' && (!cur || cur.run !== runNo)) { offStore(); finish({ ok: false, text: t('Verbindung zum Programm verloren') }, mode, rpChip); return; }
      apply(cur);
    } });
    const cur = store.state.flash.get(jobId);
    apply(cur?.run === runNo ? cur : seed);
  }

  async function runKnx() {
    const name = safeName(S.file);
    const confirm = [...new Set([...S.knxIssues.filter((i) => i.checked && i.confirm).map((i) => i.confirm), source?.variantManual?.() ? 'variant' : null])].filter(Boolean).join(',') || undefined;
    const force = S.knxIssues.some((i) => i.checked && !i.confirm);
    let job;
    try {
      job = await store.files.fwupdate(fileArg(), { target: S.way.address, name, confirm, force, ...catOpt(), ...aim() });
    } catch (e) {
      const q = knxQuestion(e);
      if (closed) return;
      if (!q) {
        finish({ ok: false, error: e?.code ?? 'internal', text: e?.code === 'noUpdateSupport' ? errorText('knx', 'noUpdateSupport') : apiErrorText(e) }, 'knx', false);
        return;
      }
      if (!S.knxIssues.some((i) => i.code === q.code)) S.knxIssues.push({ ...q, checked: false });
      markFlashing(false); S.phase = 'choose'; S.step = 2; S.progress = null; S.cancelable = false; draw();
      return;
    }
    if (closed) return;
    watchKnx(S.way.address, job?.run ?? null);
    draw();
  }

  function watchKnx(address, run) {
    S.job = { address, run };
    const apply = (ev) => {
      if (!ev || closed || ev.target !== address || ev.op !== 'fwupdate') return;
      if (S.job.run != null && ev.run != null && ev.run !== S.job.run) return;
      S.job.run = ev.run ?? S.job.run;
      if (ev.logId) S.logId = ev.logId;
      if (ev.running === false) {
        offStore();
        finish({ ok: ev.ok === true, error: ev.error?.code, ...(ev.error?.text ? { text: eventError(ev) } : {}), verify: ev.verify, logId: ev.logId }, 'knx', false);
        return;
      }
      S.progress = ev;
      draw();
    };
    offStore = store.on((e) => {
      if (e.kind === 'files') apply(e.event);
      else if (e.kind === 'loaded') {
        const cur = store.state.files.get(address);
        if (!closed && (!cur || cur.op !== 'fwupdate')) { offStore(); finish({ ok: false, text: t('Verbindung zum Programm verloren') }, 'knx', false); return; }
        if (!closed && S.job.run != null && Number.isFinite(cur.run) && cur.run !== S.job.run) { offStore(); finish({ ok: false, text: t('Der Vorgang ist nicht mehr bekannt.') }, 'knx', false); return; }
        apply(cur);
      }
    });
    apply(store.state.files.get(address));
  }

  function detach() {
    if (S.phase !== 'running' || S.mode !== 'knx' || !S.job) return;
    close({ ok: true, mode: 'knx', started: true, background: true, address: S.job?.address ?? S.way?.address ?? null });
  }
  function retryNow() {
    if (S.phase !== 'running' || S.mode !== 'knx' || !S.progress?.retry) return;
    Promise.resolve(store.files.retryNow?.(S.job?.address ?? S.way.address)).catch(() => {});
  }

  function knxQuestion(e) {
    if (e?.code === 'firmwareMismatch') return { code: e.code, confirm: 'mismatch', lines: [t('Die Firmware passt nicht zum Gerät:'), ...issueTexts(e.params?.issues).map((x) => `• ${x}`)] };
    if (e?.code === 'firmwareUnchecked') return { code: e.code, confirm: 'unchecked', lines: [t('Die Datei lässt sich nicht gegen das Gerät prüfen:'), ...issueTexts(e.params?.issues).map((x) => `• ${x}`)] };
    if (e?.code === 'versionIncompatible') return { code: e.code, confirm: null, lines: [apiErrorText(e)] };
    if (e?.code === 'defaultIaOccupied') return { code: e.code, confirm: 'defaultIa', lines: [t('Unter der Standardadresse 15.15.255 antwortet bereits ein Gerät. Fällt das aktualisierte Gerät auf diese Adresse zurück, ist es nicht eindeutig zu finden.')] };
    return null;
  }

  function serverQuestion(e) {
    if (e?.code === 'variantMismatch') return { code: e.code, confirm: 'variant', lines: [variantText(e.params?.variant, e.params?.device)] };
    if (e?.code === 'mismatch') return { code: e.code, confirm: 'mismatch', lines: [apiErrorText(e)] };
    return null;
  }

  function finish(r, mode, rp, error = null) {
    if (S.phase === 'done') return;
    const view = resultView(mode, r, { rp, phase: S.progress?.phase ?? null });
    const own = error && error.status ? (error.code === 'noUpdateSupport' ? errorText('knx', 'noUpdateSupport') : apiErrorText(error)) : (r.text ?? null);
    const bootloader = mode === 'rp' && S.way?.id === 'rp-usb' && !view.ok && !view.unconfirmed && ['wait-drive', 'copy'].includes(S.progress?.phase);
    const tg = aimTarget();
    const vv = view.ok ? verifyView(r.verify, { app: tg?.app ?? '', version: tg?.version ?? '', needsRestart: r.needsRestart === true, knx: mode === 'knx' }) : null;
    S.result = { version: r.verify?.version ?? null, bootloader, warn: vv?.warn === true, logId: r.logId ?? S.logId ?? null, ok: view.ok, unconfirmed: view.unconfirmed === true, text: own ?? vv?.text ?? view.text, hint: vv ? null : view.hint, trace: error?.trace ?? r.trace ?? null, lastStep: error?.lastStep ?? r.lastStep ?? null, error: error ? { code: error.code, detail: error.detail } : r.error ? { code: r.error, detail: r.message } : null };
    S.mode = mode;
    S.phase = 'done';
    if (mode === 'knx' && S.job) { const ev = store.state?.files?.get(S.job.address); if (ev?.op === 'fwupdate' && ev.run === S.job.run && store.resultOpen?.(ev)) store.ackFlash(ev); }
    if (mode !== 'knx' && S.endEvent && store.resultOpen?.(S.endEvent)) store.ackFlash(S.endEvent);
    markFlashing(false);
    S.cancelable = false;
    abort = null;
    draw();
  }

  function cancel() {
    if (S.phase === 'choose') { close(null); return; }
    if (S.phase !== 'running' || !(S.cancelable || S.progress?.phase === 'restart-wait')) return;
    if (S.mode === 'knx') store.files.cancel(S.way.address).catch(() => {});
    else if (jobId) store.flashCancel(jobId, runNo ?? undefined).catch(() => {});
    else if (S.mode === 'esp') abort?.abort();
  }

  fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) chooseFile(f); });

  const webSerialWeak = () => S.way?.id === 'esp-usb' && !S.way.local && !chromium;
  const webSerialNote = () => el('p', 'form-note is-warning', { 'data-role': 'webserial-hint', text: WEB_SERIAL_HINT() });
  const infoP = (text, role) => el('p', 'flash-info', { ...(role ? { 'data-role': role } : {}), text });
  const checkRow = (checked, onChange, label) => {
    const box = el('input', 'ui-checkbox', { type: 'checkbox', ...(checked ? { checked: true } : {}) });
    box.addEventListener('change', () => onChange(box.checked));
    return el('label', 'flash-confirm', {}, box, el('span', '', { text: label }));
  };
  const bootloaderDrives = () => [...(store.state?.drives?.values?.() ?? [])].filter((d) => d.kind === 'bootloader' && d.mount);
  function bootloaderWay() {
    const list = bootloaderDrives().filter((d) => !S.preDrives?.has(d.mount));
    return list.length === 1 ? { id: 'rp-drive', mount: list[0].mount, chip: list[0].chip ?? null, ident: driveIdent(list[0]) } : null;
  }
  function retry() {
    const w = S.phase === 'done' && S.result?.bootloader && !S.attached ? bootloaderWay() : null;
    if (!w) return;
    ways = [...ways.filter((x) => x.id !== 'rp-usb'), w].sort(byRank);
    S.forceStep2 = true;
    Object.assign(S, { phase: 'choose', step: 2, way: w, result: null, progress: null, mode: null, cancelable: false, confirmed: false, knxIssues: [], logId: null });
    draw();
    if (fromCat()) source.refilter(); else if (S.file) chooseFile(S.file);
  }
  function syncBar() {
    const skip = S.phase === 'choose' ? (S.step === 2 ? false : !needStep2()) : barSkip ?? !needStep2();
    if (!stepBar || skip !== barSkip) {
      const next = createStepBar(document, skip ? [t('Firmware'), t('Aufspielen'), t('Abschluss')] : [t('Firmware'), t('Übertragungsweg'), t('Aufspielen'), t('Abschluss')]);
      if (stepBar) stepBar.node.replaceWith(next.node); else frame.body.prepend(next.node);
      stepBar = next;
      barSkip = skip;
    }
    const last = barSkip ? 3 : 4;
    const failed = S.phase === 'done' && !S.result?.ok && !S.result?.unconfirmed;
    stepBar.set(S.phase === 'choose' ? (S.step === 1 ? 1 : 2) : S.phase === 'running' || failed ? last - 1 : last + (S.result?.ok ? 1 : 0), { busy: S.phase === 'running', error: failed });
  }

  function draw() {
    const parts = S.phase === 'running' ? drawRun() : S.phase === 'done' ? drawDone() : S.step === 1 ? drawPick() : drawWay();
    content.classList.toggle('is-pick', S.phase === 'choose' && S.step === 1);
    const act = document.activeElement;
    const keep = content.contains(act) && act.matches('input[type="radio"][name]') ? `input[type="radio"][name="${act.name}"][value="${act.value}"]` : null;
    content.replaceChildren(...parts, fileInput);
    if (keep) content.querySelector(keep)?.focus();
    syncBar();
    drawButtons();
  }

  function runningLine() {
    const run = source.running();
    const name = run.name ?? (run.number ? t('Firmware {number}', { number: run.number }) : '');
    const version = String(pinged.firmware ? pinged.version ?? '' : runningVersion ?? '').trim();
    return name ? `${name}${version ? ` ${versionText(version)}` : ''}` : '';
  }
  function headNode() {
    const line = runningLine();
    if (!line && !place) return null;
    return headBox(line);
  }
  const headBox = (line) => el('div', 'awd-head', { 'data-role': 'running' },
    ...(line ? [el('div', 'awd-versions', { 'data-role': 'running-app' }, el('span', '', { text: line }))] : []),
    ...(place ? [infoP(place, 'place')] : []));

  function sourceCards() {
    const group = el('div', 'awd-choices flash-source', { role: 'radiogroup', 'aria-label': t('Quelle der Firmware'), 'data-role': 'source' });
    for (const [mode, label, icon, text] of [
      ['catalog', t('Katalog'), tabIcon('catalog'), t('Release aus dem OpenKNX-Katalog')],
      ['import', t('Importiert'), GROUP_ICON[GROUP_IMPORTED], t('Eigenes Zip aus dem Katalog')],
      ['file', t('Einzeldatei'), 'file-outline', t('.uf2, .bin oder Factory-Image')],
    ]) {
      const input = el('input', '', { type: 'radio', name: 'flash-source', value: mode, ...(S.source === mode ? { checked: true } : {}) });
      input.addEventListener('change', () => { if (input.checked) setSource(mode); });
      group.append(el('label', `awd-choice${S.source === mode ? ' is-selected' : ''}`, { 'data-source': mode },
        el('span', 'ui-radio awd-choice-head', {}, input, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: label })),
        el('div', 'awd-device', { text })));
    }
    return group;
  }
  let uploadBar = null;
  function paintUpload(force = false) {
    if (!uploadBar || !S.upload || (!force && !uploadBar.fill.isConnected)) return;
    const { done, total } = S.upload;
    const pct = total ? Math.round((done / total) * 100) : 0;
    uploadBar.fill.style.width = `${pct}%`;
    uploadBar.count.textContent = total ? `${pct} % · ${t('{done} von {total}', { done: sizeText(done), total: sizeText(total) })}` : '';
  }
  function fileField() {
    const reason = noWay();
    const name = el('input', `form-input flash-file-path${reason ? ' is-invalid' : ''}`, { type: 'text', readonly: true, value: S.file ? safeName(S.file) : '', placeholder: t('Keine Datei gewählt'), 'aria-label': t('Datei'), 'data-role': 'file-name', ...(reason ? { 'aria-invalid': 'true' } : {}) });
    const pick = el('button', 'msg-btn', { type: 'button', 'data-action': 'pick', text: t('Durchsuchen …') });
    pick.addEventListener('click', () => fileInput.click());
    const field = el('div', 'form-field', {}, el('span', 'form-label', { text: t('Datei') }), el('div', 'flash-file', {}, name, pick));
    if (S.inspecting && S.upload) {
      const fill = el('div', 'import-bar-fill');
      const count = el('div', 'flash-progress-line', { 'data-role': 'upload-line' });
      uploadBar = { fill, count };
      paintUpload(true);
      field.append(el('div', 'flash-progress', { 'data-role': 'upload' }, el('div', 'import-bar', {}, fill), count));
    } else if (S.analysis) field.append(infoP(t('Erkannt: {kind}', { kind: kindText(S.analysis) }), 'file-kind'));
    if (reason) field.append(el('div', 'form-error', { role: 'alert', 'data-role': 'file-error', text: reason }));
    return field;
  }

  function drawPick() {
    const parts = [];
    const head = headNode();
    if (head) parts.push(head);
    if (hasCatalog) parts.push(sourceCards());
    if (hasCatalog && fromCat()) parts.push(...source.parts());
    if (webSerialWeak() && !needStep2()) parts.push(webSerialNote());
    if (S.variantNote && !source?.variantManual?.()) parts.push(el('div', 'form-note is-warning', { role: 'alert', 'data-role': 'variant-note' }, el('p', '', { text: S.variantNote }), el('p', '', { text: t('Bitte die Firmware (Gerät) selbst wählen.') })));
    if (S.source === 'file') parts.push(fileField());
    else if (S.inspecting) parts.push(infoP(t('Datei wird geprüft …')));
    if (S.inspectError) parts.push(el('p', 'flash-reject', { role: 'alert', text: S.inspectError }));
    return parts;
  }

  const wayDetail = (w) => {
    if (w.id === 'rp-drive') return w.mount;
    if (w.id === 'rp-usb') return w.path;
    if (w.id === 'ota') return w.host;
    if (w.id === 'knx') { const time = S.analysis ? estimateText(transferBytes(S.analysis)) : ''; return time ? t('{address}, etwa {time}', { address: w.address, time }) : w.address; }
    if (w.local) return w.path;
    if (w.granted) return t('im Browser freigegebene Schnittstelle');
    return w.portName ?? w.comName ?? t('Anschluss im Browser wählen');
  };

  function drawWay() {
    const v = verdict();
    const parts = [];
    const head = headNode();
    if (head) parts.push(head);
    const shown = waysShown();
    if (shown.length > 1) {
      const cards = el('div', 'awd-choices', { role: 'radiogroup', 'aria-label': t('Übertragungsweg') });
      for (const w of shown) {
        const input = el('input', '', { type: 'radio', name: 'flash-way', value: w.id, ...(w === S.way ? { checked: true } : {}) });
        input.addEventListener('change', () => selectWay(w.id));
        const silent = (w.id === 'knx' && pinged.knx === false) || (w.id === 'ota' && pinged.ip === false);
        cards.append(el('label', `awd-choice${w === S.way ? ' is-selected' : ''}`, { 'data-way': w.id }, el('span', 'ui-radio awd-choice-head', {}, input, el('span', '', { text: WAY_TITLE[w.id]?.() ?? w.id })), el('div', 'awd-device', { text: wayDetail(w) }),
          ...(silent ? [el('p', 'form-note is-warning', { 'data-role': 'ping-note', text: t('Keine Antwort beim Anpingen.') })] : [])));
      }
      parts.push(cards);
    } else if (S.forceStep2 && S.way) parts.push(infoP(`${WAY_TITLE[S.way.id]?.() ?? ''} – ${wayDetail(S.way)}`, 'way-name'));
    if (S.inspecting) { parts.push(infoP(t('Datei wird geprüft …'))); return parts; }
    if (!S.analysis) return parts;
    parts.push(infoP(t('Datei: {name}', { name: safeName(S.file) })));
    parts.push(infoP(t('Erkannt: {kind}', { kind: kindText(S.analysis) }), 'kind'));
    const knx = knxText(S.analysis);
    if (knx) parts.push(infoP(knx));
    for (const n of v?.notes ?? []) parts.push(infoP(n));
    if (v?.reject) parts.push(el('p', 'flash-reject', { role: 'alert', 'data-role': 'reject', text: v.reject.text }));
    if (v?.warn) parts.push(el('div', 'form-note is-warning', { role: 'alert', 'data-role': 'warn' }, el('p', '', { text: v.warn.text }), checkRow(S.confirmed, setConfirmed, t('Trotzdem aufspielen'))));
    for (const issue of S.knxIssues) parts.push(el('div', 'form-note is-warning', { role: 'alert', 'data-role': 'knx-issue', 'data-code': issue.code }, ...issue.lines.map((text) => el('p', '', { text })), checkRow(issue.checked, (on) => { issue.checked = on; drawButtons(); }, t('Trotzdem aufspielen'))));
    if (S.way?.id === 'esp-usb' && S.way.local) {
      parts.push(infoP(t('Das Programm spricht den Anschluss „{port}“ selbst an – ohne Auswahlfenster und ohne Erlaubnis des Browsers.', { port: S.way.path }), 'pick'));
    } else if (S.way?.id === 'esp-usb' && S.way.granted) {
      parts.push(infoP(t('Es wird die im Browser freigegebene Schnittstelle dieses Eintrags benutzt; ein Auswahlfenster erscheint nicht.'), 'pick'));
    } else if (S.way?.id === 'esp-usb' && !S.way.portName) {
      parts.push(infoP(S.way.comName ? t('Im Auswahlfenster des Browsers bitte den Eintrag mit dem Anschluss „{port}“ wählen (z. B. „USB-SERIAL CH340 ({port})“). Es werden nur Geräte mit derselben USB-Kennung angeboten.', { port: S.way.comName }) : t('Im Auswahlfenster des Browsers bitte das Gerät wählen. Es werden nur Geräte mit derselben USB-Kennung angeboten.'), 'pick'));
      parts.push(infoP(t('In der Desktop-Version ist keine Auswahl nötig.')));
    }
    if (S.way?.id === 'ota') {
      const pw = el('input', 'form-input', { type: 'password', autocomplete: 'new-password', value: S.password, 'aria-label': t('Passwort des Geräts') });
      pw.addEventListener('input', () => { S.password = pw.value; });
      parts.push(el('label', 'form-field', {}, el('span', 'form-label', { text: t('Passwort des Geräts (nur falls eines gesetzt ist)') }), pw));
    }
    if (webSerialWeak()) parts.push(webSerialNote());
    if (v?.ok) for (const line of planLines(v.plan)) parts.push(infoP(line, 'plan'));
    return parts;
  }

  function drawRun() {
    const view = progressView(S.mode, S.progress ?? {});
    const fill = el('div', 'import-bar-fill');
    fill.style.width = `${Math.round((view.fraction ?? 0) * 100)}%`;
    const parts = [infoP(S.file ? t('Datei: {name}', { name: safeName(S.file) }) : '')];
    const line = [view.fraction === null ? '' : `${Math.round(view.fraction * 100)} %`, view.text].filter(Boolean).join(' · ');
    parts.push(el('div', 'flash-progress', { 'data-role': 'progress' }, el('div', 'import-bar', {}, fill), el('div', 'flash-progress-line', { 'data-role': 'phase', text: line })));
    if (S.mode === 'rp') parts.push(infoP(t('Das Gerät bitte nicht trennen.')));
    return parts;
  }

  function showLog() { if (S.result?.logId) openFlashLog({ store, id: S.result.logId, host }); }

  function nowLine() {
    const tg = aimTarget();
    const ver = S.result?.version ? versionText(S.result.version) : '';
    if (tg?.app) return `${tg.app}${ver || tg.version ? ` ${ver || tg.version}` : ''}`;
    const name = source.running().name;
    return name && ver ? `${name} ${ver}` : '';
  }
  function wayLine() {
    const w = S.way;
    if (!w) return '';
    const detail = w.id === 'ota' ? w.host : w.id === 'knx' ? w.address : w.id === 'rp-drive' ? w.mount : w.path ?? w.portName ?? w.comName ?? '';
    return `${WAY_TITLE[w.id]?.() ?? ''}${detail ? ` (${w.id === 'ota' ? 'OTA, ' : ''}${detail})` : ''}`;
  }
  const mdi = (n, cls = '') => el('span', `mdi mdi-${n} ${cls}`.trim(), { 'aria-hidden': 'true' });

  function summaryNode(r) {
    const rows = [[t('Firmware'), fromCat() ? source.summary() : S.attached ? attachedSummary() : ''], [pt('Flashen', 'Weg'), wayLine()], [t('Vorher'), S.before ?? '']].filter(([, v]) => v);
    return el('div', 'flash-sum', {},
      el('div', 'flash-sum-head flash-ok', { role: 'alert', 'data-role': 'result' }, mdi('check-circle'), el('span', '', { text: r.text })),
      ...(rows.length ? [el('dl', 'flash-sum-list', { 'data-role': 'summary' }, ...rows.flatMap(([k, v]) => [el('dt', '', { text: k }), el('dd', '', { text: v })]))] : []));
  }
  const canEditor = () => Boolean(editor?.offered?.(project)) && source.hasAppNumber(project?.firmware) === true && Boolean(source.exportRef());
  function nextCard(action, icon, title, text) {
    const b = el('button', 'flash-next', { type: 'button', 'data-action': action, ...(S.card ? { disabled: true } : {}) },
      mdi(S.card === action ? 'loading' : icon, S.card === action ? 'mdi-spin' : ''), el('span', 'flash-next-text', {}, el('span', 'flash-next-title', { text: title }), el('span', 'flash-next-sub', { text })));
    b.addEventListener('click', action === 'editor' ? openInEditor : createKnxprod);
    return b;
  }
  function offerNode() {
    if (!source.exportRef()) return null;
    const cards = [];
    if (canEditor()) cards.push(nextCard('editor', 'open-in-app', t('In den Editor laden'), t('In Katalog und Projekt übernehmen, dann Gerät {pa} öffnen', { pa: project.address ?? '' })));
    cards.push(nextCard('knxprod', 'package-down', t('.knxprod erstellen'), t('Produktdatenbank')));
    return el('div', 'flash-offer', { 'data-role': 'offer' }, el('div', 'form-label', { text: t('Wie geht es weiter?') }), el('div', 'flash-next-list', {}, ...cards));
  }
  const showError = (e) => { if (!closed) messageBox(apiErrorText(e), { kind: 'error', title: t('Fehler') }); };
  const handoffText = (e) => {
    if (e?.name !== 'HandoffError') return apiErrorText(e);
    if (e.code === 'network') return t('Der Editor ist nicht erreichbar.');
    return e.detail ? t('Die Produktdatenbank konnte nicht in den Editor geladen werden: {reason}', { reason: e.detail }) : t('Die Produktdatenbank konnte nicht in den Editor geladen werden.');
  };
  async function openInEditor() {
    if (S.card || !canEditor()) return;
    S.card = 'editor';
    draw();
    try {
      const ex = source.exportRef();
      const out = await store.knxprodExport(ex.ref);
      await editor.load({ blob: out.blob, name: out.name ?? `${String(ex.fileName).replace(/\.zip$/i, '')}.nosign.knxprod`, projectId: project.projectId });
      if (!closed) navigate(editor.deviceUrl(project));
    } catch (e) {
      if (!closed) messageBox(handoffText(e), { kind: 'error', title: t('Fehler') });
    } finally {
      S.card = '';
      if (!closed) draw();
    }
  }
  const exporter = exportKnxprod ?? createKnxprodExport({ store, onError: showError, setStatus: (text, art) => { if (closed) return; if (setStatus) setStatus(text, art); else messageBox(text, { title: t('Hinweis') }); }, isAlive: () => !closed, signal: life.signal }).exportKnxprod;
  async function createKnxprod() {
    const ex = source.exportRef();
    if (S.card || !ex) return;
    S.card = 'knxprod';
    draw();
    try { await exporter(ex.ref, ex.fileName); } finally { S.card = ''; if (!closed) draw(); }
  }

  function drawDone() {
    const r = S.result;
    const good = r.ok && !r.warn;
    const parts = [];
    if (good) { const line = nowLine(); if (line || place) parts.push(headBox(line)); parts.push(summaryNode(r)); }
    else parts.push(infoP(S.file ? t('Datei: {name}', { name: safeName(S.file) }) : ''), el('p', r.ok ? (r.warn ? 'form-note is-warning' : 'flash-ok') : 'flash-reject', { role: 'alert', 'data-role': 'result', ...(r.warn ? { 'data-warn': 'true' } : {}), text: r.text }));
    if (r.hint) parts.push(el('p', 'form-note is-warning', { text: r.hint }));
    if (!r.ok && S.mode === 'esp' && webSerialWeak()) parts.push(webSerialNote());
    if (r.bootloader) parts.push(el('p', 'form-note is-warning', { 'data-role': 'bootloader', text: S.attached ? t('Das Gerät wartet vermutlich im Bootloader. Zum erneuten Aufspielen diesen Dialog schließen, an der Kachel des Bootloader-Laufwerks „Firmware aufspielen …“ öffnen und dort die Datei wählen.') : t('Das Gerät wartet vermutlich im Bootloader. Die Firmware lässt sich erneut aufspielen.') }));
    if (r.trace?.length && r.lastStep) { const last = r.lastStep; parts.push(infoP(t('Letzter Schritt: {step}', { step: `${last.step}${last.detail ? ` ${last.detail}` : ''}` }), 'laststep')); }
    if (r.logId) {
      const b = el('button', 'msg-btn', { type: 'button', 'data-action': 'show-log', text: t('Log anzeigen') });
      b.addEventListener('click', showLog);
      parts.push(el('div', 'flash-file', {}, b));
    }
    if (good && fromCat()) { const offer = offerNode(); if (offer) parts.push(offer); }
    return parts;
  }

  function drawButtons() {
    const btn = (text, action, { primary = false, disabled = false } = {}) => {
      const b = el('button', 'msg-btn' + (primary ? ' is-primary' : '') + (action === 'cancel' ? ' is-cancel' : ''), { type: 'button', 'data-action': action, text });
      b.disabled = disabled;
      b.addEventListener('click', (ev) => { if (action === 'start' && ev.detail > 1) return; ({ start, cancel, next, back, retry, background: detach, 'retry-now': retryNow, close: () => close(S.result?.ok ? { ok: true, mode: S.mode } : null) })[action](); });
      return b;
    };
    if (S.phase === 'choose' && S.step === 1) {
      const go = needStep2() ? btn(t('Weiter'), 'next', { primary: true, disabled: !canNext() }) : btn(t('Aufspielen'), 'start', { primary: true, disabled: !canStart() });
      frame.setButtons([go, btn(t('Abbrechen'), 'cancel')]);
    } else if (S.phase === 'choose') frame.setButtons([btn(t('Zurück'), 'back'), btn(t('Aufspielen'), 'start', { primary: true, disabled: !canStart() }), btn(t('Abbrechen'), 'cancel')]);
    else if (S.phase === 'running' && S.mode === 'knx') {
      const noStop = S.progress?.phase === 'start';
      const cancelBtn = btn(t('Abbrechen'), 'cancel', { disabled: !S.cancelable || noStop });
      if (noStop) cancelBtn.title = t('Das Gerät führt das Firmware-Update gerade aus und startet neu. Das lässt sich nicht mehr abbrechen.');
      frame.setButtons([btn(t('Im Hintergrund weiter'), 'background', { primary: true, disabled: !S.job }), ...(S.progress?.retry ? [btn(t('Jetzt versuchen'), 'retry-now')] : []), cancelBtn]);
    }
    else if (S.phase === 'running') frame.setButtons([btn(t('Abbrechen'), 'cancel', { disabled: !(S.cancelable || S.progress?.phase === 'restart-wait') })]);
    else { const again = S.result?.bootloader && !S.attached && bootloaderWay(); frame.setButtons([...(again ? [btn(t('Erneut versuchen'), 'retry', { primary: true })] : []), btn(t('Schließen'), 'close', { primary: !again })]); }
    frame.setLocked(S.phase === 'running' && (S.mode !== 'knx' || !S.job));
    frame.setKind(S.phase === 'done' && !S.result?.ok && !S.result?.unconfirmed ? 'error' : 'info');
    const key = `${S.phase}${S.step}`;
    if (focusKey !== key) {
      focusKey = key;
      if (S.phase === 'done') frame.focusDefault();
      else if (S.phase === 'choose') focusFirst();
    }
  }
  let focusKey = null;
  function focusFirst() {
    const first = content.querySelector('.ui-radio-group input:checked, .awd-choices input:checked') ?? content.querySelector('button, .ui-sel, input:not([hidden]):not([readonly])');
    (first ?? frame.foot.querySelector('button:not(:disabled)'))?.focus?.();
  }

  const knxAddress = ways.find((w) => w.id === 'knx')?.address ?? null;
  const known = knxAddress ? store.state?.files?.get(knxAddress) : null;
  const serverJob = job?.id && job.mode !== 'esp-info' ? job : null;
  const resumed = !serverJob && Boolean(known && known.op === 'fwupdate' && store.jobVisible?.(known));
  if (serverJob) {
    S.attached = serverJob;
    S.source = 'file';
    S.way = ways.find((w) => w.id === serverJob.way) ?? { id: serverJob.way, ...(serverJob.mode === 'esp' ? { local: true } : {}) };
    S.file = serverJob.file ? { name: serverJob.file } : null;
    S.phase = 'running'; S.mode = serverJob.mode; S.cancelable = serverJob.mode !== 'rp'; S.progress = serverJob;
    const rpChip = serverJob.mode === 'rp' || (serverJob.mode === 'ota' && !String(serverJob.chip ?? '').toLowerCase().startsWith('esp'));
    attachServer({ id: serverJob.id, run: serverJob.run ?? null, mode: serverJob.mode, rpChip }, serverJob);
  } else if (resumed) {
    S.way = ways.find((w) => w.id === 'knx');
    S.phase = 'running'; S.mode = 'knx'; S.cancelable = true; S.progress = known;
    watchKnx(knxAddress, known.run ?? null);
  }
  const busy = Boolean(serverJob) || resumed;
  draw();
  frame.open(host);
  focusFirst();
  if (hasCatalog && !busy) source.init();
  if (hasCatalog && !busy && !(presetFirmware ?? firmware) && knxAddress && typeof store.files?.firmware === 'function') {
    fwAbort = new AbortController();
    Promise.resolve(store.files.firmware(knxAddress, { signal: fwAbort.signal })).then((r) => { if (!closed && S.phase === 'choose' && r?.firmware) source.suggest(r.firmware); }, () => {});
  }

  function pingDevice() {
    if (typeof store.ping !== 'function') return;
    const address = ways.find((w) => w.id === 'knx')?.address ?? null;
    const ipAddr = [ip, ways.find((w) => w.id === 'ota')?.host].find((x) => isIp(x)) ?? null;
    const done = (fn) => (r) => { if (!closed && r) { const was = headNode()?.textContent; const wasKnx = pinged.knx; const wasIp = pinged.ip; fn(r); const silentNow = (pinged.knx === false && wasKnx !== false) || (pinged.ip === false && wasIp !== false); if (S.phase === 'choose' && (headNode()?.textContent !== was || (silentNow && S.step === 2))) draw(); } };
    if (address) {
      Promise.resolve(store.ping({ address })).then(done((r) => {
        if (!r.knx) return;
        pinged.knx = r.knx.reachable === true ? true : r.knx.reachable === false ? false : null;
        if (r.knx.reachable === true && r.knx.firmware && S.phase === 'choose') { pinged.firmware = r.knx.firmware; pinged.version = r.knx.version ?? null; source.observe(r.knx.firmware); }
      }), () => {});
    }
    if (ipAddr) Promise.resolve(store.ping({ ip: ipAddr })).then(done((r) => { if (r.ip) pinged.ip = r.ip.reachable === true ? true : r.ip.reachable === false ? false : null; }), () => {});
  }
  if (!busy) pingDevice();

  return {
    result, element: dlg, chooseFile, next, back, retry, selectWay, selectEntry: (k) => source.selectEntry(k), selectVersion: (k) => source.selectVersion(k), selectVariant: (v) => source.selectVariant(v), loadAsset: () => source.loadAsset(),
    setPassword, setConfirmed, start, cancel,
    setSource, importZip: (f) => source.importZip(f),
    snapshot: () => ({ source: S.source, step: S.step, importing: source.importing(), noWay: noWay(), needStep2: needStep2(), catalog: { imported: cat.imported, app: cat.app?.key ?? null, release: cat.release?.tag ?? null, asset: cat.asset?.url ?? null, state: cat.state, file: cat.file, variant: cat.variant, files: cat.files, info: cat.info, error: cat.error || cat.loadError }, ways: waysShown().map((w) => w.id), phase: S.phase, way: S.way?.id ?? null, analysis: S.analysis, verdict: verdict(), confirmed: S.confirmed, canStart: canStart(), canNext: canNext(), knxIssues: S.knxIssues.map((i) => ({ code: i.code, checked: i.checked })), progress: S.progress, result: S.result }),
  };
}
