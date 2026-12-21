import { el } from './dom.js';
import { t, pt } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { writeClipboard } from './app-context-menu.js';
import { hasUpdate, plainVersion, channelLabel, errorText } from './update-status.js';

export const dockerCommands = (channel) => ['docker compose pull && docker compose up -d', `docker pull ghcr.io/openknx/suite:${channel === 'test' ? 'test' : 'latest'}`];

function actionText(code) {
  switch (code) {
    case 'busy': return t('Es läuft bereits ein Vorgang.');
    case 'no-update': return t('Es gibt keine neuere Version mehr.');
    case 'not-ready': return t('Das Update ist noch nicht heruntergeladen.');
    case 'not-possible': return t('Diese Version aktualisiert sich nicht selbst.');
    default: return t('Die Aktion ist fehlgeschlagen.');
  }
}

export function openUpdateDialog(status, { host = document.body, onClose, pollMs = 1000, delay = (fn, ms) => setTimeout(fn, ms), cancelDelay = (h) => clearTimeout(h), open = (url) => { window.open(url, '_blank', 'noopener,noreferrer'); } } = {}) {
  let closed = false;
  let busy = false;
  let restarting = false;
  let actionError = '';
  let shownKey = null;
  let pollTimer = null;
  const frame = createDialogFrame({ kind: 'info', size: 's', title: t('Update verfügbar'), icon: 'arrow-up-circle-outline', className: 'update-dialog', onCancel: () => close() });
  const bar = el('span', 'update-progress-bar');
  const progress = el('div', 'update-progress', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, bar);
  const setPercent = (p) => { const v = Math.max(0, Math.min(100, Math.round(Number(p) || 0))); bar.style.width = `${v}%`; progress.setAttribute('aria-valuenow', String(v)); frame.setStatus(t('Wird heruntergeladen …') + ` ${v} %`); };

  const modeOf = (st) => {
    if (st.distribution === 'docker') return 'docker';
    const inst = st.install;
    return inst?.possible ? `install-${inst.state}` : 'manual';
  };
  const btn = (text, cls, onClick) => {
    const b = el('button', `msg-btn ${cls}`.trim(), { type: 'button', text });
    b.addEventListener('click', onClick);
    return b;
  };
  const textP = (text, cls = 'update-text') => el('p', cls, { text });
  const command = (text) => {
    const copy = el('button', 'msg-btn', { type: 'button', title: t('Befehl kopieren'), 'aria-label': t('Befehl kopieren') }, el('span', 'mdi mdi-content-copy', { 'aria-hidden': 'true' }));
    copy.addEventListener('click', () => { writeClipboard(text); });
    return el('div', 'update-cmd', {}, el('code', '', { text }), copy);
  };

  async function run(name) {
    if (busy || closed) return;
    busy = true;
    actionError = '';
    for (const b of frame.foot.querySelectorAll('button')) b.disabled = true;
    try {
      await status[name]();
      if (name === 'install') restarting = true;
    } catch (e) { actionError = actionText(e?.code); }
    busy = false;
    render(true);
  }

  function render(force = false) {
    if (closed) return;
    const st = status.state;
    if (!hasUpdate(st)) { if (!restarting) close(); return; }
    if (restarting && st.install && st.install.installing === false && (st.install.state === 'ready' || st.install.state === 'error')) restarting = false;
    const mode = restarting ? 'restarting' : modeOf(st);
    const failed = st.install?.state === 'error' ? errorText(st.install.error) : '';
    const key = `${mode}|${st.current}|${st.latest.version}|${st.newer}|${actionError}|${failed}`;
    if (force || key !== shownKey) {
      shownKey = key;
      buildContent(st, mode, failed);
    }
    if (mode === 'restarting' && pollTimer === null) pollTimer = delay(() => { pollTimer = null; if (!closed) status.load().catch(() => {}); }, pollMs);
    if (mode === 'install-downloading') {
      setPercent(st.install.percent);
      if (pollTimer === null) pollTimer = delay(() => { pollTimer = null; if (!closed) status.load().catch(() => {}); }, pollMs);
    }
  }

  function buildContent(st, mode, failed) {
    const facts = el('dl', 'update-facts', {},
      el('dt', '', { text: t('Installiert') }), el('dd', '', { text: plainVersion(st.current) }),
      el('dt', '', { text: t('Neu') }), el('dd', '', { text: plainVersion(st.latest.version) }),
      el('dt', '', { text: t('Kanal') }), el('dd', '', { text: channelLabel(st.channel) }));
    const parts = [facts];
    if (st.newer > 1) parts.push(textP(t('{n} Versionen seit deiner Version', { n: st.newer }), 'update-since'));
    const notes = st.newer > 1 ? (st.listUrl || st.latest.url) : st.latest.url;
    parts.push(el('p', 'update-text', {}, el('a', 'update-link', { href: notes, target: '_blank', rel: 'noopener noreferrer', 'data-key': 'release-notes' },
      el('span', '', { text: t('Was ist neu? Release Notes auf GitHub') }), el('span', 'mdi mdi-open-in-new', { 'aria-hidden': 'true' }))));
    let buttons = [];
    let statusText = '';
    if (mode === 'docker') {
      const [compose, plain] = dockerCommands(st.channel);
      parts.push(textP(t('Das Image aktualisiert sich nicht selbst. Auf dem Docker-Rechner ausführen:')), command(compose), textP(t('ohne Compose:'), 'update-text is-muted'), command(plain),
        textP(t('Danach den Container neu erstellen. Die Daten im Volume /data bleiben erhalten.'), 'update-text is-muted'));
      buttons = [btn(t('Schließen'), 'is-cancel', () => close())];
    } else if (mode === 'install-idle') {
      buttons = [btn(t('Herunterladen und installieren'), 'is-primary', () => run('download')), btn(t('Später'), 'is-cancel', () => close())];
    } else if (mode === 'install-downloading') {
      parts.push(progress);
      buttons = [btn(t('Abbrechen'), 'is-cancel', () => run('cancel'))];
    } else if (mode === 'install-ready') {
      parts.push(textP(t('Das Update ist heruntergeladen und wird beim Neustart installiert.')));
      buttons = [btn(t('Jetzt neu starten'), 'is-primary', () => run('install')), btn(t('Später'), 'is-cancel', () => close())];
    } else if (mode === 'install-error') {
      parts.push(el('p', 'update-text update-error', {}, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Das Herunterladen ist fehlgeschlagen: {reason}', { reason: failed }) })));
      buttons = [btn(t('Erneut versuchen'), 'is-primary', () => run('download')), btn(t('Später'), 'is-cancel', () => close())];
    } else if (mode === 'restarting') {
      statusText = t('Wird neu gestartet …');
    } else {
      parts.push(textP(t('Diese Version aktualisiert sich nicht selbst; „Herunterladen“ öffnet die Release-Seite.'), 'update-text is-muted'));
      buttons = [btn(pt('Update', 'Herunterladen'), 'is-primary', () => open(st.latest.url)), btn(t('Später'), 'is-cancel', () => close())];
    }
    if (actionError) parts.push(el('p', 'update-text update-error', {}, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', '', { text: actionError })));
    frame.body.replaceChildren(...parts);
    frame.setButtons(buttons);
    frame.setStatus(statusText);
    frame.setLocked(mode === 'restarting');
    frame.focusDefault();
  }

  function stopPoll() { if (pollTimer !== null) { cancelDelay(pollTimer); pollTimer = null; } }
  const unsub = status.subscribe(() => render());
  function close() {
    if (closed) return;
    closed = true;
    stopPoll();
    unsub();
    frame.close();
    onClose?.();
  }
  render(true);
  if (!closed) frame.open(host);
  if (!closed) frame.focusDefault();
  return { dialog: frame.dialog, close, destroy: close };
}
