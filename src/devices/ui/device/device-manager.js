import { t } from '../../../shared/ui/i18n.js';
import { ask } from '../../../shared/ui/dialog.js';
import { CONSOLE_ICON, FILES_ICON } from '../devices-tabs.js';
import { tabKeyOf } from '../devices-model.js';
import { consoleChoice } from '../console/console-model.js';
import { createConsoleSession } from '../console/console-session.js';
import { createConsoleView } from '../console/console-view.js';
import { filesChoice, addressChoice, addressProblem } from '../files/files-model.js';
import { createFilesView } from '../files/files-view.js';

export function askCloseRunning({ op = null, phase = null } = {}) {
  const text = op === 'fwupdate'
    ? (phase === 'start'
      ? t('Das Gerät führt das Firmware-Update gerade aus und startet neu. Das lässt sich nicht mehr abbrechen – der Reiter wird nur geschlossen, das Update läuft im Gerät weiter. Reiter schließen?')
      : t('Das Firmware-Update überträgt gerade die Datei ins Gerät. Abbrechen ist harmlos: das Gerät behält seine bisherige Firmware, das Update lässt sich später wiederholen. Abbrechen und den Reiter schließen?'))
    : t('Am Gerät läuft gerade ein Dateivorgang. Abbrechen und den Reiter schließen?');
  return ask(text, {
    title: t('Reiter schließen'), kind: 'warning', icon: 'alert-outline',
    buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }],
  });
}

export function createDeviceManager({
  host, toolsHost = null, store, tabs, showTab, resolve = () => null, onChange = () => {}, setStatus = undefined, confirmClose = askCloseRunning, busyDelayMs = 300,
  createSession = createConsoleSession, createConsole = createConsoleView, createFiles = createFilesView,
}) {
  const entries = new Map();

  const pending = new Map();
  const lit = new Set();
  const applyState = (key, s) => {
    const tip = s.state === 'busy' ? t('läuft: {text}', { text: s.text }) : s.state === 'error' ? (s.text ? t('Fehler: {text}', { text: s.text }) : t('Fehler')) : '';
    if (s.state === 'busy') lit.add(key); else lit.delete(key);
    tabs.setState?.(key, s.state, tip);
  };
  function setTabState(key, s) {
    const p = pending.get(key);
    if (s.state === 'busy' && busyDelayMs > 0) {
      if (p) { p.state = s; return; }
      if (lit.has(key)) { applyState(key, s); return; }
      const entry = { state: s, timer: setTimeout(() => { pending.delete(key); applyState(key, entry.state); }, busyDelayMs) };
      pending.set(key, entry);
      return;
    }
    if (p) { clearTimeout(p.timer); pending.delete(key); }
    applyState(key, s);
  }

  const titleOf = (kind, name, address) => {
    const pa = address && addressProblem(address) === null ? address : null;
    const n = typeof name === 'string' && name.trim() && name.trim() !== pa ? name.trim() : null;
    const art = kind === 'console' ? t('Konsole') : t('Dateien');
    const title = [pa, n].filter(Boolean).join(' ') || art;
    const tip = pa && n ? t(kind === 'console' ? 'Konsole – {name} ({address})' : 'Dateien – {name} ({address})', { name: n, address: pa })
      : pa || n ? t(kind === 'console' ? 'Konsole – {name}' : 'Dateien – {name}', { name: pa ?? n }) : art;
    return { title, tip };
  };

  function bring(key) {
    tabs.select(key);
    showTab(key);
    onChange();
    return key;
  }

  function openConsole(node) {
    const tabKey = tabKeyOf(node);
    const key = `console:${tabKey}`;
    if (entries.has(key)) return bring(key);
    const choice = consoleChoice(node, store.state, { portOfUsb: (id) => store.portOfUsb(id) });
    if (!choice.usb.enabled) return null;
    const target = choice.usb.target;
    const session = createSession({ kind: target.kind, store, path: target.path ?? null, port: target.usbId ? store.portOfUsb(target.usbId) : null, ident: target.ident ?? null, usbId: target.usbId ?? null, pairedPaths: target.pairedPaths ?? [], pairedWeb: target.pairedWeb === true });
    const view = createConsole({ host, toolsHost, session, label: target.label, ...(setStatus ? { setStatus } : {}) });
    entries.set(key, { kind: 'console', tabKey, view, target });
    tabs.add({ key, icon: CONSOLE_ICON, ...titleOf('console', node.label, addressChoice(node).address) });
    view.connect();
    return bring(key);
  }

  function openFiles(node) {
    const tabKey = tabKeyOf(node);
    const key = `files:${tabKey}`;
    if (entries.has(key)) return bring(key);
    const choice = filesChoice(node, store.state);
    if (!choice.enabled) return null;
    const view = createFiles({ host, toolsHost, store, target: { address: choice.target.address, label: choice.target.label }, ...(setStatus ? { setStatus } : {}), onState: (s) => setTabState(key, s) });
    entries.set(key, { kind: 'files', tabKey, view, target: choice.target });
    tabs.add({ key, icon: FILES_ICON, ...titleOf('files', node.label, choice.target.address) });
    return bring(key);
  }

  async function close(key) {
    const e = entries.get(key);
    if (!e) return;
    const snap = e.kind === 'files' ? e.view.snapshot?.() : null;
    if (snap?.running) {
      if (!(await confirmClose({ op: snap.op ?? null, phase: snap.phase ?? null }))) return;
      if (!entries.has(key)) return;
      if (!(snap.op === 'fwupdate' && snap.phase === 'start')) await e.view.run?.('cancel');
    }
    if (!entries.delete(key)) return;
    clearTimeout(pending.get(key)?.timer);
    pending.delete(key);
    e.view.destroy();
    const now = tabs.remove(key);
    if (now) showTab(now);
    onChange();
  }

  async function closeForFlash(way) {
    if (!way) return;
    const keys = [...new Set([way.path, way.comName, way.portName].filter(Boolean).map((p) => `usb:${p}`)), ...(way.usbId ? [`web:${way.usbId}`] : [])];
    await Promise.all([...entries.values()].filter((e) => e.kind === 'console' && keys.includes(e.target.key)).map((e) => e.view.closeForFlash()));
  }

  function refresh() {
    for (const [key, e] of entries) {
      const node = resolve(e.tabKey);
      if (!node) continue;
      const { title, tip } = titleOf(e.kind, node.label, e.kind === 'files' ? (filesChoice(node, store.state).target?.address ?? e.target.address) : addressChoice(node).address);
      tabs.retitle?.(key, title, tip);
    }
  }
  const off = store.on((ev) => { if (['managed', 'change', 'loaded', 'drive', 'serial', 'usb'].includes(ev.kind)) refresh(); });

  return {
    openConsole, openFiles, close, closeForFlash, refresh, has: (key) => entries.has(key), get size() { return entries.size; },
    stateOf(node) {
      const tabKey = tabKeyOf(node);
      const c = entries.has(`console:${tabKey}`);
      const f = entries.has(`files:${tabKey}`);
      return { open: c || f, console: c, files: f };
    },
    show(key) {
      for (const [k, e] of entries) {
        const on = k === key;
        e.view.element.hidden = !on;
        if (e.view.tools) e.view.tools.hidden = !on;
        if (on) e.view.activate();
      }
    },
    closeAll() { for (const p of pending.values()) clearTimeout(p.timer); pending.clear(); for (const k of [...entries.keys()]) { const e = entries.get(k); entries.delete(k); e.view.destroy(); tabs.remove(k); } },
    destroy() { off(); for (const e of entries.values()) e.view.destroy(); entries.clear(); },
  };
}
