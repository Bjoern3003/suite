import { t } from '../../shared/ui/i18n.js';
import { GA_STEP_KINDS, KINDS } from '../core/testsuite.js';
import { kindIcon, kindLabel } from './testsuite-text.js';

const renameItem = (off) => ({ action: 'rename', icon: 'pencil-outline', label: t('Umbenennen'), shortcut: 'rename', disabled: off });
const removeItem = (off) => ({ action: 'remove', icon: 'delete-outline', label: t('Löschen'), shortcut: 'delete', disabled: off });

export const kindItems = (prefix, off = false) => KINDS.map((k) => ({ action: `${prefix}:${k}`, icon: kindIcon(k), label: kindLabel(k, t), disabled: off }));

export const treeFreeItems = (off = false) => [{ action: 'new-folder', icon: 'folder-plus-outline', label: t('Neuer Ordner'), disabled: off }];
export const folderItems = (off = false) => [{ action: 'new-test', icon: 'plus', label: t('Neuer Test'), disabled: off }, renameItem(off), removeItem(off)];
const duplicateItem = (off) => ({ action: 'duplicate', icon: 'content-duplicate', label: t('Duplizieren'), disabled: off });
const pasteItem = (off) => ({ action: 'paste', icon: 'content-paste', label: t('Einfügen'), shortcut: 'mod+v', disabled: off });
export const testItems = (off = false, extra = [], noCopy = off) => [{ action: 'open', icon: 'open-in-app', label: t('Öffnen') }, ...extra, duplicateItem(noCopy), renameItem(off), removeItem(off)];

export const stepItems = ({ off = false, full = false, noUp = false, noDown = false, noRename = false, noPaste = false, noType = false, sameKind = null } = {}) => [
  { icon: 'table-row-plus-before', label: t('Element darüber einfügen'), items: kindItems('above', off || full), disabled: off || full },
  { icon: 'table-row-plus-after', label: t('Element darunter einfügen'), items: kindItems('below', off || full), disabled: off || full },
  { separator: true },
  { action: 'cut', icon: 'content-cut', label: t('Ausschneiden'), shortcut: 'mod+x', disabled: off },
  { action: 'copy', icon: 'content-copy', label: t('Kopieren'), shortcut: 'mod+c' },
  pasteItem(off || noPaste),
  duplicateItem(off || full),
  { separator: true },
  { action: 'up', icon: 'arrow-up', label: t('Nach oben'), shortcut: 'mod+shift+up', disabled: off || noUp },
  { action: 'down', icon: 'arrow-down', label: t('Nach unten'), shortcut: 'mod+shift+down', disabled: off || noDown },
  { separator: true },
  { icon: 'swap-horizontal', label: t('Typ ändern'), disabled: off || noType,
    items: GA_STEP_KINDS.map((k) => ({ action: `type:${k}`, icon: kindIcon(k), label: kindLabel(k, t), disabled: off || noType || k === sameKind })) },
  { action: 'rename', icon: 'pencil-outline', label: t('Umbenennen'), shortcut: 'rename', disabled: off || noRename },
  removeItem(off),
];
export const dropKindItems = (title) => [{ header: true, icon: 'plus', label: title }, { separator: true }, ...GA_STEP_KINDS.map((k) => ({ action: k, icon: kindIcon(k), label: kindLabel(k, t) }))];
export const flowFreeItems = ({ off = false, full = false, noPaste = false } = {}) => [{ icon: 'plus', label: t('Element hinzufügen'), items: kindItems('add', off || full), disabled: off || full }, pasteItem(off || noPaste)];

export const ROOT_ICON = 'clipboard-check-multiple-outline';
export function treeNodes(suite) {
  const folders = (suite?.folders ?? []).map((f) => ({
    key: `f:${f.id}`, label: f.name, icon: 'folder', iconCls: 'is-folder',
    ...(f.tests.length ? { kids: f.tests.map((x) => ({ key: `t:${x.id}`, label: x.name, icon: 'playlist-check' })) } : { indent: true }),
  }));
  return [{ key: 'root', label: t('Tests'), icon: ROOT_ICON, collapsible: true, kids: folders }];
}
export const expandedOf = (closed, suite = null) => new Set([...(suite?.folders ?? []).filter((f) => !closed.has(f.id)).map((f) => `f:${f.id}`), ...(closed.has('root') ? ['root:closed'] : [])]);
