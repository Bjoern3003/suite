import { el } from './dom.js';
import { t, tn, uiLang } from './i18n.js';
import { dsec, emptyNote } from './props-panel.js';
import { renderSettings as renderSettingsPlain } from './project-props.js';
import { setImageSrc } from '../platform/api-client.js';
import { etsAppMatches, etsAppName } from '../core/etsapp-match.js';
import { deviceLabel } from '../core/device-label.js';
import { ATTACHMENT_COMMENT_MAX } from '../core/project-attachments.js';
import { fmtSize } from './import-dialog.js';
import { attachmentIcon } from './project-advanced-attachments.js';

const kindText = (a) => (a.kind === 'etsApp' ? t('ETS App') : t('Datei'));

export const attachmentPropsTabs = () => [['info', 'information-outline', t('Info')]];

const devicesOfApp = (app, devices) => (app ? (devices ?? []).filter((dv) => dv?.appId && etsAppMatches(app, dv.appId)) : []);

export function attachmentProps({ attachment: a, app = null, devices = [], readonly = false, iconSrc = () => null, onComment, onDevice, renderSettings = renderSettingsPlain } = {}) {
  if (!a) return emptyNote();
  const editable = !readonly && a.kind !== 'etsApp';
  const lang = uiLang();
  const icon = app?.icon ? el('img', 'project-adv-attach-icon', { alt: '', width: '32', height: '32' }) : el('span', `project-adv-attach-icon mdi mdi-${attachmentIcon(a)}`, { 'aria-hidden': 'true' });
  if (app?.icon) setImageSrc(icon, iconSrc(app));
  const title = app ? etsAppName(app, lang) : a.name;
  const head = el('header', 'details-head project-adv-attach-head', {}, icon, el('div', '', {}, el('h2', '', { text: title }), el('div', 'muted', { text: kindText(a) })));
  const parts = [head, dsec(t('Anhang'), [[t('Name'), a.name], [t('Typ'), kindText(a)], [t('Größe'), Number.isFinite(a.size) ? fmtSize(a.size) : ''], ...(editable ? [] : [[t('Kommentar'), a.comment || null]])])];
  if (editable) parts.push(renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'textarea', value: a.comment ?? '', maxLength: ATTACHMENT_COMMENT_MAX }], (k, v) => (k === 'comment' ? onComment?.(String(v ?? '')) : undefined)));
  if (app) {
    parts.push(dsec(t('ETS App'), [[t('Name'), etsAppName(app, lang)], [t('App-Kennung'), app.appId], [t('Programmdatei'), app.assembly || null], [t('Signiert'), app.signed ? t('Ja') : t('Nein')]]));
    const apps = app.applications ?? [];
    const list = el('details', 'project-adv-attach-apps', {},
      el('summary', '', { text: tn(apps.length, '1 zugehörige Applikation', '{n} zugehörige Applikationen') }),
      el('ul', 'project-adv-attach-list', {}, ...apps.map((x) => el('li', 'mono', { text: x.id }))));
    parts.push(el('section', 'details-section', {}, el('h3', '', { text: t('Applikationen') }), apps.length ? list : el('div', 'muted', { text: t('Keine') })));
    const devs = devicesOfApp(app, devices);
    const jumps = devs.map((dv) => {
      const b = el('button', 'project-adv-attach-device', { type: 'button', 'data-device': dv.id, title: t('Zum Gerät springen') },
        el('span', 'mdi mdi-arrow-right-circle-outline', { 'aria-hidden': 'true' }), el('span', '', { text: deviceLabel(dv) }));
      b.addEventListener('click', () => onDevice?.(dv));
      return el('li', '', {}, b);
    });
    parts.push(el('section', 'details-section', {}, el('h3', '', { text: t('Geräte im Projekt') }),
      jumps.length ? el('ul', 'project-adv-attach-list', {}, ...jumps) : el('div', 'muted', { text: t('Kein Gerät im Projekt nutzt diese App.') })));
  }
  return el('div', 'details', {}, ...parts.filter(Boolean));
}
