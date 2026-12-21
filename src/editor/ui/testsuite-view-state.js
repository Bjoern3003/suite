import { viewStorage } from '../../shared/platform/view-storage.js';

export const VIEW_STATE_KEY = 'openknx.testsuite.view';
const blank = () => ({ open: null, key: null, closed: [], steps: [] });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function readAll() {
  try {
    const all = JSON.parse(viewStorage().getItem(VIEW_STATE_KEY) ?? '{}');
    return isObj(all) ? all : {};
  } catch { return {}; }
}

export function readViewState(prj, slot) {
  const raw = readAll()[prj]?.[slot];
  if (!isObj(raw)) return blank();
  return { open: typeof raw.open === 'string' ? raw.open : null, key: typeof raw.key === 'string' ? raw.key : null, closed: strings(raw.closed), steps: strings(raw.steps) };
}

export function saveViewState(prj, slot, state) {
  try {
    const all = readAll();
    all[prj] = { ...(isObj(all[prj]) ? all[prj] : {}), [slot]: { open: state.open ?? null, key: state.key ?? null, closed: [...state.closed], steps: [...state.steps] } };
    viewStorage().setItem(VIEW_STATE_KEY, JSON.stringify(all));
  } catch { }
}
