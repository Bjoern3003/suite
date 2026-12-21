import { t, pt, locale } from './i18n.js';
import { knownErrorCode } from '../core/update-errors.js';

export const plainVersion = (v) => String(v ?? '').replace(/^test\//, '');
export const hasUpdate = (st) => Boolean(st && st.enabled && st.newer > 0 && st.latest);
export function errorText(code) {
  switch (knownErrorCode(code)) {
    case 'no-connection': return t('Keine Verbindung zu GitHub.');
    case 'bad-response': return t('GitHub antwortet nicht richtig.');
    case 'file-missing': return t('Die Datei fehlt im Release.');
    case 'checksum': return t('Die Prüfsumme der Datei stimmt nicht.');
    case 'not-writable': return t('Die Programmdatei oder ihr Ordner ist nicht beschreibbar.');
    default: return t('Unbekannter Fehler.');
  }
}
export const channelLabel = (channel) => (channel === 'test' ? t('Vorabversion') : t('Release'));

export function updateAction(st, phase = 'idle') {
  if (!st?.enabled) return null;
  if (phase === 'checking' || st.checking) return { kind: 'checking', label: t('Suche …'), icon: 'loading', title: '' };
  if (hasUpdate(st)) return { kind: 'update', label: t('Update'), icon: 'arrow-up-circle', title: t('Neue Version: {version}', { version: plainVersion(st.latest.version) }) };
  if (st.error) return { kind: 'error', label: t('Erneut prüfen'), icon: 'alert-outline', title: t('Prüfen fehlgeschlagen: {reason}', { reason: errorText(st.error) }) };
  if (phase === 'current') return { kind: 'current', label: pt('Update', 'Aktuell'), icon: 'check', title: '' };
  const checked = Number.isFinite(st.checkedAt) ? t('Zuletzt geprüft: {time}', { time: new Date(st.checkedAt).toLocaleString(locale()) }) : t('Noch nicht geprüft');
  return { kind: 'check', label: t('Jetzt prüfen'), icon: '', title: checked };
}

export function createUpdateStatus(client, { delay = (fn, ms) => setTimeout(fn, ms), cancelDelay = (h) => clearTimeout(h), currentMs = 5000, pollMs = 1000, doc = typeof document === 'undefined' ? null : document } = {}) {
  let state = null;
  let phase = 'idle';
  let timer = null;
  let pollTimer = null;
  let destroyed = false;
  const subs = new Set();
  const emit = () => { for (const f of [...subs]) { try { f(); } catch { } } };
  const stopTimer = () => { if (timer !== null) { cancelDelay(timer); timer = null; } };
  const adopt = (st) => { if (st) state = st; };

  async function load() {
    const st = await client.state();
    if (destroyed) return state;
    adopt(st);
    emit();
    if (state?.checking && pollTimer === null) pollTimer = delay(() => { pollTimer = null; if (!destroyed) load().catch(() => {}); }, pollMs);
    return state;
  }
  async function check() {
    if (phase === 'checking') return state;
    stopTimer();
    phase = 'checking';
    emit();
    const st = await client.check();
    if (destroyed) return state;
    adopt(st);
    phase = 'idle';
    if (st && !st.error && !hasUpdate(st)) {
      phase = 'current';
      timer = delay(() => { timer = null; if (phase === 'current') { phase = 'idle'; emit(); } }, currentMs);
    }
    emit();
    return st ? state : null;
  }
  const act = (name) => async () => {
    const st = await client[name]();
    if (destroyed) return state;
    adopt(st);
    emit();
    return state;
  };
  const onVisible = () => { if (!destroyed && doc?.visibilityState === 'visible' && phase !== 'checking') load().catch(() => {}); };
  doc?.addEventListener?.('visibilitychange', onVisible);
  return {
    get state() { return state; },
    get phase() { return phase; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    load, check, download: act('download'), cancel: act('cancel'), install: act('install'),
    destroy() { destroyed = true; stopTimer(); if (pollTimer !== null) { cancelDelay(pollTimer); pollTimer = null; } doc?.removeEventListener?.('visibilitychange', onVisible); subs.clear(); },
  };
}
