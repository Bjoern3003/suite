
export const DIAG_KEYS = { groupmonitor: 'group-monitor', busmonitor: 'bus-monitor', linescan: 'line-scan', progmode: 'programming-mode', device: 'device' };
const PARAM_KEYS = new Set(['device', 'group-monitor', 'bus-monitor']);

export function parseViewHash(hash) {
  const m = /^#\/(settings|diagnostics)(?:\/([^/?#]*)(?:\/([^/?#]*))?)?\/?$/.exec(hash);
  if (!m) return null;
  let key, param;
  try {
    key = m[2] ? decodeURIComponent(m[2]) : null;
    param = m[3] ? decodeURIComponent(m[3]) : undefined;
  } catch { return null; }
  if (m[3] !== undefined && m[3] !== '' && !(m[1] === 'diagnostics' && PARAM_KEYS.has(key))) return null;
  return { view: m[1], key, ...(param !== undefined ? { param } : {}) };
}

export const diagKeyOf = (id) => DIAG_KEYS[id] ?? null;
export const diagIdOf = (key) => Object.keys(DIAG_KEYS).find((id) => DIAG_KEYS[id] === key) ?? null;
export const viewHash = (view, key, param) => `#/${view}${key ? `/${encodeURIComponent(key)}${param ? `/${encodeURIComponent(param)}` : ''}` : ''}`;

const RESERVED = new Set(['split', 'lower', 'view', 'tab']);
const PART_TABS = { page: 'params', coms: 'coms', channels: 'channels', memory: 'memory' };
const TAB_PARTS = { params: 'page', coms: 'coms', channels: 'channels', memory: 'memory' };
const EXT_PART = 'ext';

export function devicePart(V) {
  const word = TAB_PARTS[V?.tab];
  if (!word && typeof V?.tab === 'string' && V.tab.startsWith('ext:') && V.tab.length > 4) return `/${EXT_PART}/${encodeURIComponent(V.tab.slice(4))}`;
  if (!word) return '';
  const enc = (k) => { const e = encodeURIComponent(String(k)); return `/${RESERVED.has(e) ? `%${e.charCodeAt(0).toString(16)}${e.slice(1)}` : e}`; };
  if (word === 'page') return V.selected?.params ? `/page${enc(V.selected.params)}` : '';
  if (word === 'coms') return `/coms${V.selected?.coms && V.selected.coms !== 'root' ? enc(V.selected.coms) : ''}`;
  if (word === 'memory') return `/memory${V.mem?.seg !== null && V.mem?.seg !== undefined ? enc(V.mem.seg) : ''}`;
  return '/channels';
}

export function parseDevicePath(tail) {
  if (!tail) return { main: null, split: null };
  const tokens = tail.split('/').slice(1);
  let i = 0;
  const one = () => {
    if (tokens[i] === EXT_PART) {
      i++;
      if (i >= tokens.length) return undefined;
      let id;
      try { id = decodeURIComponent(tokens[i]); } catch { return undefined; }
      i++;
      return id ? { tab: `ext:${id}`, key: null } : undefined;
    }
    const tab = PART_TABS[tokens[i]];
    if (!tab) return undefined;
    const word = tokens[i++];
    let key = null;
    if (word !== 'channels' && i < tokens.length && tokens[i] !== 'split') { try { key = decodeURIComponent(tokens[i]); } catch { return undefined; } i++; }
    return { tab, key };
  };
  const main = one();
  if (!main) return null;
  let split = null;
  if (tokens[i] === 'split') { i++; if (i < tokens.length) { split = one(); if (!split) return null; } }
  return i === tokens.length ? { main, split } : null;
}

export function parseCatalogTail(rest) {
  if (!rest) return { app: null, main: null, split: null };
  const slash = rest.indexOf('/');
  let app;
  try { app = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash)); } catch { app = rest; }
  const parts = parseDevicePath(slash < 0 ? '' : rest.slice(slash));
  return { app, main: parts?.main ?? null, split: parts?.split ?? null };
}

export function applyDevicePart(V, part, segments = null) {
  if (!V || !part) return false;
  let changed = false;
  if (V.tab !== part.tab) { V.tab = part.tab; delete V.hiddenTab; changed = true; }
  if (part.tab === 'params' && part.key && V.selected.params !== part.key) { V.selected.params = part.key; V.multi = null; changed = true; }
  if (part.tab === 'coms') {
    const g = part.key ?? 'root';
    if ((V.selected.coms ?? 'root') !== g) { V.selected.coms = g; V.highlightCo = null; changed = true; }
  }
  if (part.tab === 'memory' && part.key !== null) {
    const seg = segments?.find((s) => String(s.id) === part.key)?.id ?? part.key;
    if (V.mem.seg !== seg) { V.mem.seg = seg; V.mem.byte = null; V.mem.sel = null; changed = true; }
  }
  return changed;
}

export const upperHashOf = (hash) => { const sp = splitProjectHash(hash); return `${sp.main}${sp.view ? `/view/${sp.view}` : ''}`; };

export function navKeyOf(hash) {
  if (typeof hash !== 'string' || hash === '' || hash === '#') return null;
  const vr = parseViewHash(hash);
  if (vr) return vr.view;
  const prj = /^#\/prj(?:\/([^/]+))?(?:\/|$)/.exec(hash);
  if (prj) return prj[1] ? `prj:${prj[1]}` : 'prj';
  const p = /^#\/p\/([0-9a-f]+)(?:\/(.+))?$/.exec(hash);
  if (p) return `p:${p[1]}/${parseCatalogTail(p[2]).app ?? ''}`;
  if (/^#\/start\/?$/.test(hash)) return 'start';
  return 'catalog';
}

export function splitProjectHash(hash) {
  let main = hash;
  let lower = null;
  const i = main.search(/\/lower(?=\/|$)/);
  if (i >= 0) { lower = main.slice(i + 6); main = main.slice(0, i); }
  let view = null;
  const m = /\/view\/([a-z]+)$/.exec(main);
  if (m) { view = m[1]; main = main.slice(0, m.index); }
  return { main, view, lower };
}
