import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame, kindFromIcon } from './dialog-frame.js';

const defaultButtons = () => [{ label: t('Ja'), value: true, primary: true }, { label: t('Nein'), value: false }];

const textIds = { n: 0 };
const nodesOf = (content) => (content == null ? [] : Array.isArray(content) ? content.filter(Boolean) : [content]);

const deriveKind = (icon) => (icon === null ? 'info' : kindFromIcon(icon, 'question'));

export function createDialog(host, { text = '', content = null, icon, kind = null, buttons = defaultButtons(), check = null, onClose, title = null } = {}) {
  let props = { text, content, icon, buttons, onClose };
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const cancelValue = () => props.buttons[props.buttons.length - 1]?.value;

  const frame = createDialogFrame({ kind: kind ?? deriveKind(icon), size: 'm', title: title ?? '', icon: icon ?? '', text: true, onCancel: () => done(cancelValue()) });
  const dlg = frame.dialog;
  const textEl = el('div', 'msg-text', { text, id: `msg-text-${++textIds.n}` });
  const renderText = () => { textEl.textContent = props.text; textEl.append(...nodesOf(props.content)); };
  if (content) renderText();
  frame.body.append(textEl);
  dlg.setAttribute('aria-describedby', textEl.id);
  const checkBox = check ? el('input', 'project-check', { type: 'checkbox', id: `msg-check-${textIds.n}` }) : null;
  if (checkBox) {
    checkBox.checked = check.checked !== false;
    frame.setStatus(el('label', 'project-check-row msg-check', { for: checkBox.id }, checkBox, el('span', '', { text: check.label ?? '' })));
  }
  const syncRole = () => { if (frame.kind === 'error' || frame.kind === 'danger') dlg.setAttribute('role', 'alertdialog'); else dlg.removeAttribute('role'); };
  syncRole();
  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    props.onClose?.(v);
    resolve(checkBox ? { value: v, checked: checkBox.checked } : v);
  };
  const renderButtons = () => {
    frame.setButtons(props.buttons.map((b, i, all) => {
      const isCancel = b.cancel ?? (all.length > 1 && i === all.length - 1 && (b.value === false || b.value === null));
      const btn = el('button', 'msg-btn' + (b.primary ? ' is-primary' : '') + (b.danger ? ' is-danger' : '') + (isCancel ? ' is-cancel' : ''), { type: 'button', text: b.label });
      btn.addEventListener('click', () => done(b.value));
      return btn;
    }));
  };
  renderButtons();
  frame.open(host);
  frame.focusDefault();

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      props = { ...props, ...next };
      if ('text' in next || 'content' in next) renderText();
      if ('title' in next) frame.setTitle(next.title);
      if ('kind' in next) kind = next.kind;
      if ('icon' in next) frame.setIcon(next.icon);
      if ('icon' in next || 'kind' in next) { frame.setKind(kind ?? deriveKind(props.icon)); syncRole(); }
      if ('buttons' in next) { renderButtons(); frame.focusDefault(); }
    },
    destroy() { done(cancelValue()); },
  };
}

export const YES_NO_SAFE = () => [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }];

export function ask(text, { icon, kind = null, title = null, buttons = defaultButtons(), content = null, check = null } = {}) {
  return createDialog(document.body, { text, content, icon, kind, title, buttons, check }).result;
}

export function messageBox(text, { title = '', kind = null, icon = null } = {}) {
  return createDialog(document.body, { text, title: title || null, kind, icon, buttons: [{ label: t('OK'), value: true, primary: true }] }).result;
}

export function messageBlocks(blocks) {
  return blocks.filter(Boolean).map((b) => {
    if (typeof b === 'string') return el('p', 'msg-para', { text: b });
    const max = b.max ?? 15;
    const items = b.items.slice(0, max).map((x) => el('li', '', { text: x }));
    if (b.items.length > max) items.push(el('li', 'msg-more', { text: t('… und {n} weitere', { n: b.items.length - max }) }));
    return el('div', 'msg-section', {}, ...(b.head ? [el('p', 'msg-para', { text: b.head })] : []), el('ul', 'msg-list', {}, ...items));
  });
}
