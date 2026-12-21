import { el, t, ask } from './bridge/editor-ui.mjs';

const SEEN_KEY = 'openknx.virtual.recoverySeen';
const seen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
const remember = (v) => { try { localStorage.setItem(SEEN_KEY, v); } catch { } };

export function recoveryText(r) {
  const p = { name: r.name, aside: r.asideName ?? '' };
  if (r.action !== 'setAside') return t('Die Anlagendatei „{name}“ lässt sich nicht lesen und blieb unverändert. Virtual läuft mit einer leeren Anlage, nichts wird gespeichert.', p);
  if (r.kind === 'newer') return t('Die Anlagendatei „{name}“ stammt aus einer neueren Version von Virtual und wurde nach „{aside}“ verschoben. Virtual hat mit einer leeren Anlage begonnen.', p);
  if (r.kind === 'foreign') return t('Die Anlagendatei „{name}“ ist keine Anlagendatei von Virtual und wurde nach „{aside}“ verschoben. Virtual hat mit einer leeren Anlage begonnen.', p);
  return t('Die Anlagendatei „{name}“ war beschädigt und wurde nach „{aside}“ verschoben. Virtual hat mit einer leeren Anlage begonnen.', p);
}

export function createRecoveryDialog({ store }) {
  let shown = null;
  const check = () => {
    const r = store.state.recovery ?? null;
    const id = r && (r.asideName ?? r.name);
    if (!r) { shown = null; return; }
    if (shown === id || (r.action === 'setAside' && seen() === id)) return;
    shown = id;
    const reasons = [r.reason, r.asideError].filter(Boolean).map((x) => el('p', 'msg-para', { text: t(x.text, x.params) }));
    void ask(recoveryText(r), { title: t('OpenKNX Virtual'), kind: 'error', icon: 'alert-circle-outline', content: reasons, buttons: [{ label: t('OK'), value: true, primary: true }] })
      .then(() => { if (r.action === 'setAside') remember(id); });
  };
  const off = store.on((ev) => { if (ev.kind === 'load') check(); });
  if (store.state.loaded) check();
  return { destroy: off };
}
