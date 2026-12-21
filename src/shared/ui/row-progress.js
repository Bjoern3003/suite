import { el } from './dom.js';
import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

const STATES = {
  waiting: { icon: 'clock-outline', text: N_('Wartet') },
  running: { icon: 'loading mdi-spin', text: N_('Läuft …') },
  ok: { icon: 'check-circle-outline', text: N_('Fertig') },
  skipped: { icon: 'minus-circle-outline', text: N_('Übersprungen') },
  error: { icon: 'alert-circle-outline', text: N_('Fehler') },
  cancelled: { icon: 'cancel', text: N_('Abgebrochen') },
};
const DONE = new Set(['ok', 'skipped']);
const SETTLED = new Set(['ok', 'skipped', 'error', 'cancelled']);
const clamp = (x) => Math.min(1, Math.max(0, x ?? 0));

export const createProgressItem = (steps = []) => ({ steps: steps.map((s) => ({ id: s.id, label: s.label, state: 'waiting', text: '', progress: null, ...(s.preset && { preset: true }) })), final: null, text: '' });

export function setProgressStep(item, id, { state = 'waiting', text = '', progress = null } = {}) {
  const step = item.steps.find((x) => x.id === id);
  if (step) Object.assign(step, { state, text, progress });
  return item;
}

export function finishProgressItem(item, { state = 'ok', text = '', warn = false } = {}) {
  item.final = state;
  item.text = text;
  item.warn = warn === true;
  return item;
}

export function progressState(item) {
  if (item.final) return item.final;
  const s = item.steps;
  if (s.some((x) => x.state === 'error')) return 'error';
  if (s.some((x) => x.state === 'cancelled')) return 'cancelled';
  if (s.length && s.every((x) => DONE.has(x.state))) return 'ok';
  return s.some((x) => x.state === 'running' || (DONE.has(x.state) && !x.preset)) ? 'running' : 'waiting';
}
export const progressSettled = (item) => SETTLED.has(progressState(item));

export function progressFraction(item) {
  if (item.final === 'ok') return 1;
  const own = item.steps.filter((x) => !x.preset);
  if (!own.length) return 0;
  const sum = own.reduce((a, x) => a + (DONE.has(x.state) ? 1 : x.state === 'running' ? clamp(x.progress) : 0), 0);
  return sum / own.length;
}

export function progressText(item) {
  const state = progressState(item);
  if (item.text) return item.text;
  const s = item.steps;
  if (state === 'error') return s.find((x) => x.state === 'error')?.text || t(STATES.error.text);
  if (state === 'running') {
    const run = s.find((x) => x.state === 'running') ?? s.find((x) => x.state === 'waiting');
    if (run?.state === 'running' && run.progress != null && !run.text) return t('{prozent} %', { prozent: Math.floor(clamp(run.progress) * 100) });
    return run?.text || (run ? t(run.label) : t(STATES.running.text));
  }
  if (state === 'ok') return [...s].reverse().find((x) => x.text)?.text || t(STATES.ok.text);
  return t(STATES[state].text);
}

const stepsTitle = (item) => item.steps.map((x) => `${t(x.label)}: ${x.text || t(STATES[x.state].text)}`).join('\n');

export function rowProgress(item) {
  if (!item) return null;
  const state = progressState(item);
  const text = progressText(item);
  const pct = Math.round(progressFraction(item) * 100);
  const title = state === 'error' || state === 'skipped' ? [text, stepsTitle(item)].filter(Boolean).join('\n') : stepsTitle(item) || text;
  const warn = item.warn === true && state === 'ok';
  return el('span', `row-progress is-${state}${warn ? ' is-warn' : ''}`, { title, 'data-state': state },
    el('span', 'row-progress-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) },
      el('span', 'row-progress-fill', { style: `width:${pct}%` })),
    el('span', `row-progress-icon mdi mdi-${warn ? 'alert-outline' : STATES[state].icon}`, { 'aria-hidden': 'true' }),
    el('span', 'row-progress-text', { text }));
}
