import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

export const isMac = () => /Mac/i.test(globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || '');

export function mod(e) {
  if (e.altKey) return false;
  return isMac() ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey;
}

const NO_TEXT_INPUT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'image', 'color', 'file']);

export function typing(target) {
  const f = target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  if (f) return !(f.tagName === 'INPUT' && NO_TEXT_INPUT.has(f.type));
  const r = target?.closest?.('[role="textbox"]');
  const active = globalThis.document?.activeElement;
  return !!r && !!active && (r === active || r.contains(active));
}

export const inField = (target) => typing(target) || !!target?.closest?.('input, select, textarea, button, [role="combobox"]');

export const tabDirection = (e) => (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey ? 0 : e.shiftKey ? -1 : 1);

export const isModifierKey = (e) => ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key);

const IDLE_KEYS = new Set(['AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock', 'PrintScreen', 'Pause', 'Eject', 'Power', 'PowerOff', 'Standby', 'WakeUp', 'Hibernate', 'Unidentified']);
export const isIdleKey = (e) => isModifierKey(e) || IDLE_KEYS.has(e.key) || /^(Audio|Media|Microphone|Brightness|Launch|Browser)[A-Z]/.test(e.key ?? '');

export const hasModifier = (e) => !!(e.altKey || e.ctrlKey || e.metaKey);

export const isDragFollow = (e) => !!e.shiftKey;

const none = (e) => !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
const metaOnly = (e) => !!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
const key = (e) => String(e.key ?? '').toLowerCase();

export function isDeleteKey(e) {
  if (inField(e.target)) return false;
  if (e.key === 'Delete') return none(e);
  return isMac() && e.key === 'Backspace' && (none(e) || metaOnly(e));
}

export function isRenameKey(e) {
  if (e.key === 'F2') return none(e);
  return isMac() && key(e) === 'r' && metaOnly(e);
}

export function isOpenKey(e) {
  if (e.key === 'Enter') return none(e);
  return isMac() && (e.key === 'ArrowDown' || key(e) === 'o') && metaOnly(e);
}

export const isActivateKey = (e) => (e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey;

export const isContextClick = (e) => e.button === 2 || (isMac() && !!e.ctrlKey && !e.metaKey);

export const tabMoveKey = (e) => (mod(e) && e.shiftKey ? ({ ArrowLeft: -1, ArrowRight: 1 })[e.key] ?? 0 : 0);

export const rowMoveKey = (e) => (mod(e) && e.shiftKey ? ({ ArrowUp: -1, ArrowDown: 1 })[e.key] ?? 0 : 0);

const CLIP_KEYS = { c: 'copy', x: 'cut', v: 'paste' };
export const clipKey = (e) => (mod(e) && !e.shiftKey && !inField(e.target) ? CLIP_KEYS[key(e)] ?? null : null);

export const countKey = (e) => (hasModifier(e) || e.shiftKey || e.isComposing ? 0 : ({ ArrowUp: 1, ArrowDown: -1 })[e.key] ?? 0);

export const isSelectAll = (e) => mod(e) && !e.shiftKey && key(e) === 'a';
export const isFind = (e) => mod(e) && !e.shiftKey && key(e) === 'f';

const REGION_NAV = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
export function regionKey(e) {
  if (isModifierKey(e) || e.isComposing) return null;
  if (!hasModifier(e)) {
    if (REGION_NAV.includes(e.key)) return 'nav';
    if (e.shiftKey) return null;
    if (e.key === 'Enter') return 'open';
    if (e.key === 'F2') return 'rename';
    if (e.key === 'Delete' || (isMac() && e.key === 'Backspace')) return 'delete';
    return null;
  }
  if (isMac() && metaOnly(e)) {
    if (e.key === 'Backspace') return 'delete';
    if (key(e) === 'r') return 'rename';
    if (e.key === 'ArrowDown' || key(e) === 'o') return 'open';
  }
  if (isSelectAll(e)) return 'all';
  const k = key(e);
  if (mod(e) && (k === 'c' || k === 'x' || k === 'v') && (!e.shiftKey || k === 'v')) return 'clip';
  return null;
}

const OWN_ALL = 'select, [role="combobox"], [role="listbox"]';
const OWN_NAV = '[role="tab"], [role="tablist"], [role="tree"], [role="menu"], [role="menubar"], [role="radiogroup"], [role="slider"], [role="spinbutton"], input[type="radio"], input[type="range"]';
const OWN_ENTER = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], input[type="button"], input[type="submit"], input[type="reset"], input[type="image"], input[type="file"], input[type="color"]';
export function ownsKey(target, kind) {
  if (typing(target)) return true;
  if (!target?.closest) return false;
  if (target.closest(OWN_ALL)) return true;
  if (kind !== 'nav' && kind !== 'open') return false;
  if (target.closest(OWN_NAV)) return true;
  return kind === 'open' && !!target.closest(OWN_ENTER);
}
export const copyKey = (e, View = globalThis) => new View.KeyboardEvent('keydown', {
  key: e.key, code: e.code, location: e.location, repeat: e.repeat,
  ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
  bubbles: true, cancelable: true, composed: true,
});

export const PROGRAM_KEYS = {
  'prog-ia-full': 'mod+shift+l',
  'prog-partial': 'mod+d',
  'prog-ia': 'mod+shift+i',
  'prog-overwrite': 'mod+shift+alt+i',
  'prog-app': 'mod+shift+alt+d',
  'unload-all': 'mod+u',
  restart: 'mod+r',
  devinfo: 'mod+i',
};
export const programShortcut = (action) => (action === 'restart' && isMac() ? undefined : PROGRAM_KEYS[action]);
const letterOf = (e) => (/^Key[A-Z]$/.test(e.code ?? '') ? e.code.slice(3).toLowerCase() : key(e));
export function programKey(e) {
  if (typing(e.target)) return null;
  const hasMod = isMac() ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey;
  if (!hasMod) return null;
  const l = letterOf(e);
  for (const [action, spec] of Object.entries(PROGRAM_KEYS)) {
    const parts = spec.split('+');
    if (parts.at(-1) !== l || parts.includes('shift') !== !!e.shiftKey || parts.includes('alt') !== !!e.altKey) continue;
    return programShortcut(action) ? action : null;
  }
  return null;
}

const NAMES = {
  mod: N_('Strg'), shift: N_('Umschalt'), delete: N_('Entf'), home: N_('Pos1'), end: N_('Ende'),
};
const MAC_MODS = [['alt', '⌥'], ['shift', '⇧'], ['mod', '⌘']];
const MAC_KEYS = { delete: '⌫', up: '↑', down: '↓' };
const WIN_KEYS = { up: '↑', down: '↓', enter: 'Enter', esc: 'Esc', f2: 'F2' };
const ALIASES = { rename: ['f2', 'mod+r'], open: ['enter', 'enter'], undo: ['mod+z', 'mod+z'], redo: ['mod+y', 'shift+mod+z'] };

const ARIA_NAMES = { delete: 'Delete', backspace: 'Backspace', enter: 'Enter', up: 'ArrowUp', down: 'ArrowDown', home: 'Home', end: 'End' };
const ARIA_MAC_ALT = { delete: 'backspace' };
export function ariaShortcut(spec) {
  const mac = isMac();
  const one = (s) => {
    const parts = String(s).toLowerCase().split('+').filter(Boolean).flatMap((p) => (ALIASES[p] ? ALIASES[p][mac ? 1 : 0].split('+') : [p]));
    const mods = { mod: mac ? 'Meta' : 'Control', shift: 'Shift', alt: 'Alt' };
    const order = ['Control', 'Alt', 'Shift', 'Meta'];
    const m = order.filter((o) => parts.some((p) => mods[p] === o));
    const k = parts.filter((p) => !mods[p]).map((p) => ARIA_NAMES[p] ?? p.toUpperCase());
    return [...m, ...k].join('+');
  };
  const list = mac && spec === 'rename' ? [one('f2'), one('mod+r')] : [one(spec)];
  if (mac && ARIA_MAC_ALT[spec]) list.push(one(ARIA_MAC_ALT[spec]));
  return list.join(' ');
}

export function formatShortcut(spec) {
  const mac = isMac();
  const parts = String(spec).toLowerCase().split('+').filter(Boolean).flatMap((p) => (ALIASES[p] ? ALIASES[p][mac ? 1 : 0].split('+') : [p]));
  const mods = new Set(parts.filter((p) => p === 'mod' || p === 'shift' || p === 'alt'));
  const keys = parts.filter((p) => !mods.has(p));
  const keyText = (k) => {
    if (mac && MAC_KEYS[k]) return MAC_KEYS[k];
    if (NAMES[k]) return t(NAMES[k]);
    if (WIN_KEYS[k]) return WIN_KEYS[k];
    return k.toUpperCase();
  };
  if (mac) return MAC_MODS.filter(([m]) => mods.has(m)).map(([, s]) => s).join('') + keys.map(keyText).join('');
  const modText = ['mod', 'shift', 'alt'].filter((m) => mods.has(m)).map((m) => (m === 'alt' ? 'Alt' : t(NAMES[m])));
  return [...modText, ...keys.map(keyText)].join('+');
}

const GESTURES = { click: N_('Klick'), dblclick: N_('Doppelklick'), touch: N_('Touch'), dbltouch: N_('Doppel-Touch'), middleclick: N_('Mittelklick'), drag: N_('Ziehen') };
const GESTURE_ICONS = {
  click: 'mdi-mouse-left-click-outline', dblclick: 'mdi-mouse-left-click-outline', middleclick: 'mdi-mouse-scroll-wheel', drag: 'mdi-cursor-move',
};
export const touchGesture = (spec) => ({ click: 'touch', dblclick: 'dbltouch' })[String(spec).toLowerCase()];
export const gestureIcon = (spec) => GESTURE_ICONS[String(spec).toLowerCase().split('+').filter(Boolean).at(-1)];
export function formatGesture(spec) {
  const parts = String(spec).toLowerCase().split('+').filter(Boolean);
  const name = parts.at(-1);
  const text = GESTURES[name] ? t(GESTURES[name]) : name;
  return [...(parts.includes('mod') ? [isMac() ? '⌘' : t('Strg')] : []), text].join('+');
}
