import { viewStorage } from '../../shared/platform/view-storage.js';

export const RECENT_GAS_KEY = 'openknx.diag.recentGas';
export const RECENT_GAS_MAX = 5;
export const NO_PROJECT_KEY = '_ohne-projekt';
const keyOf = (projectId) => projectId || NO_PROJECT_KEY;

function readAll() {
  try {
    const all = JSON.parse(viewStorage().getItem('openknx.diag.recentGas') ?? '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch { return {}; }
}

export function recentGas(projectId) {
  const list = readAll()[keyOf(projectId)];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((n) => Number.isInteger(n) && n >= 0))].slice(0, RECENT_GAS_MAX);
}

export function rememberGa(projectId, ga) {
  if (!Number.isInteger(ga)) return;
  try {
    const all = readAll();
    all[keyOf(projectId)] = [ga, ...recentGas(projectId).filter((n) => n !== ga)].slice(0, RECENT_GAS_MAX);
    viewStorage().setItem('openknx.diag.recentGas', JSON.stringify(all));
  } catch { }
}

export function suggestItems({ gas, recent = [], visible = () => true }) {
  const top = recent.filter((n) => visible(n));
  const shown = new Set(top);
  const rest = [...gas.keys()].filter((n) => !shown.has(n) && visible(n)).sort((a, b) => a - b);
  return [...top.map((ga) => ({ ga, recent: true })), ...(top.length && rest.length ? [{ separator: true }] : []), ...rest.map((ga) => ({ ga, recent: false }))];
}
