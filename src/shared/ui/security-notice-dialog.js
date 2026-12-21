import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

export function createSecurityNotice(host, { subtitle = '', toolKey = true, groupAddresses = [], onClose } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const frame = createDialogFrame({ kind: 'warning', size: 'm', title: t('Sicherheitshinweis'), icon: 'shield-alert-outline', text: true, className: 'notice-dialog', onCancel: () => done(false) });
  const sub = el('p', 'notice-sub', { text: subtitle });
  sub.hidden = !subtitle;
  const intro = el('p', 'notice-intro', { text: t('Das Ausführen der angeforderten Operation hat die folgenden Nebenwirkungen auf die Sicherheitskonfiguration Ihres Projekts:') });
  const box = el('div', 'notice-box', { 'data-part': 'impacts' });
  if (toolKey) box.append(el('p', 'notice-line', { text: t('Wenn Sie fortfahren, wird das Gerät zukünftig unsicher geladen.'), 'data-part': 'toolkey' }));
  if (groupAddresses.length) {
    box.append(el('p', 'notice-line', { text: t('Die folgenden Gruppenadressen werden unverschlüsselt kommunizieren:'), 'data-part': 'plain-head' }),
      el('ul', 'notice-list', { 'data-part': 'plain' }, ...groupAddresses.map((g) => el('li', 'notice-item', { 'data-ga': g.id },
        el('span', 'mdi mdi-view-grid-outline is-ga', { 'aria-hidden': 'true' }), el('span', '', { text: [g.address, g.name].filter(Boolean).join(' ') })))));
  }
  frame.body.append(sub, intro, box);
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Weiter') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    onClose?.(v);
    resolve(v);
  };
  ok.addEventListener('click', () => done(true));
  cancel.addEventListener('click', () => done(false));
  frame.open(host);
  frame.focusDefault();
  return { result, element: frame.dialog, destroy: () => done(false) };
}

export const askSecurityNotice = (host, opts) => createSecurityNotice(host, opts).result;
