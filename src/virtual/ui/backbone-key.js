import { el, t, createFormDialog, messageBox } from './bridge/editor-ui.mjs';
import { errorText, errorDetail } from './labels.js';

const SOURCE = {
  keyring: () => t('Aus dem Schlüsselbund'),
  plant: () => t('Aus der Anlagendatei (früher von Hand hinterlegt)'),
  participants: () => t('Keiner an der Brücke – nur Teilnehmer mit eigenem Key routen gesichert'),
};
const KEYRING = {
  none: () => t('Nicht angebunden (rein virtuell oder Test)'),
  missing: () => t('Nicht vorhanden'),
  damaged: () => t('Beschädigt'),
  locked: () => t('Gesperrt (mit Passwort geschützt)'),
  noKey: () => t('Ohne Backbone Key'),
  key: () => t('Mit Backbone Key'),
  error: () => t('Nicht lesbar'),
};
const warn = (attr, text) => el('div', 'virtual-ia-warn', { [attr]: '' }, el('span', 'mdi mdi-alert virtual-ia-warn-icon', { 'aria-hidden': 'true' }), el('span', '', { text }));

export async function unlockKeyringDialog({ api }) {
  let error = '';
  for (;;) {
    const dlg = createFormDialog(document.body, {
      title: t('Schlüsselbund entsperren'), icon: 'lock-open-outline', okLabel: t('Entsperren'), error,
      fields: [{ key: 'password', label: t('Passwort des Schlüsselbunds'), type: 'password', required: true }],
      note: () => t('Der Schlüsselbund ist mit einem Passwort geschützt und gesperrt.'),
    });
    const r = await dlg.result;
    if (!r) return false;
    try { await api.unlockKeyring(r.password); return true; } catch (e) {
      if (e?.code === 'password' || e?.code === 'throttle') { error = errorText(e); continue; }
      await messageBox(errorDetail(e), { title: t('OpenKNX Virtual'), kind: 'error' });
      return false;
    }
  }
}

export function createBackboneKeySection({ store, api = null }) {
  const b = store.state.coupling?.backbone ?? {};
  const source = SOURCE[b.source]?.() ?? t('Keiner');
  const keyring = (KEYRING[b.keyring] ?? KEYRING.none)();
  const dl = el('dl', 'details-list', {},
    el('dt', '', { text: t('Backbone Key') }), el('dd', '', { text: source, 'data-backbone-key-state': b.keySet ? 'set' : 'unset', 'data-backbone-key-source': b.source ?? '' }),
    el('dt', '', { text: t('Schlüsselbund') }), el('dd', '', { text: keyring, 'data-backbone-keyring': b.keyring ?? 'none' }));
  const warnings = [
    ...(b.unused ? [warn('data-backbone-unused', t('Kein Teilnehmer trägt diesen Backbone Key: die entschlüsselten Rahmen des echten Busses nimmt innen niemand an.'))] : []),
    ...((b.conflicts ?? []).length ? [warn('data-backbone-warning', t('Mindestens ein virtueller Router routet mit einem anderen Backbone Key und erreicht den echten Bus nicht.'))] : []),
  ];
  const hint = el('p', 'muted virtual-backbone-key-hint', { text: t('Den Backbone Key pflegen Editor und Gerätemanager im gemeinsamen Schlüsselbund; Virtual liest ihn nur (ein geschützter Schlüsselbund lässt sich hier entsperren) und zeigt ihn nie an. Teilnehmer ohne eigenen Key routen weiter offen.') });
  const button = (action, icon, label, run) => {
    const btn = el('button', 'tool-btn', { type: 'button', 'data-action': action }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: label }));
    btn.addEventListener('click', async () => { btn.disabled = true; try { await run(); } finally { btn.disabled = false; } });
    return btn;
  };
  const actions = !api ? null
    : b.keyring === 'locked' ? button('keyring-unlock', 'lock-open-outline', t('Entsperren'), () => unlockKeyringDialog({ api }))
    : b.protected && (b.keyring === 'key' || b.keyring === 'noKey') ? button('keyring-lock', 'lock-outline', t('Sperren'), async () => {
      try { await api.lockKeyring(); } catch (e) { await messageBox(errorDetail(e), { title: t('OpenKNX Virtual'), kind: 'error' }); }
    }) : null;
  return el('section', 'details-section', { 'data-section': 'backbone-key' }, el('h3', '', { text: t('Backbone Key') }), dl, ...(actions ? [el('div', 'virtual-backbone-key-actions', {}, actions)] : []), ...warnings, hint);
}
