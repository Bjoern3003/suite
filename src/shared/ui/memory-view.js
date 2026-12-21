import { el } from './dom.js';
import { compileDevice } from './device-search-fields.js';
import { computeMemory } from '../core/memory.js';
import { loadSettings } from './settings-view.js';
import { effectiveCharset, charsetText, textWarning, zeroTerminated, DEFAULT_CHARSET } from '../core/charset.js';
import { hex, bitAddr as addr, singleLine, keepSpaces, valueText, checkboxChecked } from '../core/format.js';
import { fmt } from '../core/logic.js';
import { diffWritten, entriesTouching } from '../core/written-diff.js';
import { createSplitter } from './splitter.js';
import { isOkxmemName, OKXMEM_ACCEPT } from '../core/memory-export.js';
import { createColumnTable, columnState, sortList } from './column-table.js';
import { viewStorage } from '../platform/view-storage.js';
import { t, tn, locale, decSep } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { reconstructCheck, reconstructCheckDetails } from '../core/reconstruct-check.js';
import { openReconstructCheckDialog, checkTitle } from './reconstruct-check-dialog.js';
import { developerModeOn } from '../platform/developer-mode.js';

const ROW_LIMIT = 1500;

const num = (n) => n.toLocaleString(locale());

function displayRaw(e) {
  const ty = e.type;
  if (ty?.kind === 'enum') return ty.enums.find((x) => x.v === e.raw)?.text ?? e.raw;
  if (ty?.kind === 'checkbox') return checkboxChecked(e.raw) ? t('aktiv') : t('inaktiv');
  return valueText(ty, e.raw, decSep());
}

export function centerIn(box, elm) {
  if (!elm) return;
  const b = box.getBoundingClientRect();
  const r = elm.getBoundingClientRect();
  box.scrollTop += Math.round(r.top - b.top - (box.clientHeight - r.height) / 2);
}
function revealIn(box, row) {
  if (!row) return;
  const b = box.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const top = b.top + (box.querySelector('thead')?.getBoundingClientRect().height ?? 0);
  if (r.top < top || r.bottom > b.top + box.clientHeight) box.scrollTop += Math.round(r.top - top - (box.clientHeight - (top - b.top) - r.height) / 2);
}

const CONFLICT_TEXT = { 'außerhalb': N_('Außerhalb des Segments'), 'überlappt': N_('Überlappt') };

function status(e) {
  if (e.conflict) return ['conflict', t(CONFLICT_TEXT[e.conflict] ?? CONFLICT_TEXT['überlappt'])];
  if (e.written && e.truncated) return ['warning', t('Geschrieben (gekürzt)')];
  if (e.written && e.replaced) return ['warning', t('Geschrieben (Zeichen ersetzt)')];
  if (e.written) return ['written', e.union ? t('Geschrieben (Union aktiv)') : e.invisible === 'default' ? t('Geschrieben (Standardwert)') : t('Geschrieben')];
  if (e.invisible === 'none') return ['skipped', t('Übersprungen (inaktiv)')];
  if (e.invisible === 'background') return ['skipped', t('Grundabbild (inaktiv)')];
  if (e.union) return ['skipped', t('Union inaktiv')];
  return ['skipped', t('Nicht geschrieben')];
}

function statusTitle(e, cls, info, model) {
  if (cls === 'warning') return textWarning(e.raw, Math.floor(e.size / 8), info.charset, { t, label: charsetText(info, t), zeroTerminate: zeroTerminated(model) }) ?? '';
  if (e.conflict) return false;
  if (e.invisible === 'default' && !e.union) return t('Parameter inaktiv – die Applikation schreibt den Standardwert.');
  if (e.invisible === 'none') return t('Parameter inaktiv – die Applikation schreibt ihn nicht, der Speicher im Gerät bleibt unverändert.');
  if (e.invisible === 'background') return t('Parameter inaktiv – im Speicher bleibt das Grundabbild der Applikation.');
  return false;
}

function exportTools(actions) {
  if (!actions) return [];
  const canExport = actions.canExport !== false;
  const exp = el('button', 'tool-btn', { type: 'button', 'data-mem': 'export', disabled: !canExport,
    title: canExport ? t('Speicherabbild des Geräts als OpenKNX-Speicherabbild speichern (.okxmem)') : t('Diese Applikation beschreibt keine Speichersegmente.') },
  el('span', 'mdi mdi-file-export-outline'), el('span', 'tool-btn-text', { text: t('Export') }));
  exp.addEventListener('click', () => actions.onExport());
  const input = el('input', '', { type: 'file', accept: OKXMEM_ACCEPT, hidden: '', 'data-mem': 'import-file' });
  input.addEventListener('change', () => { const f = input.files?.[0]; input.value = ''; if (f) actions.onImport(f); });
  const imp = el('button', 'tool-btn', { type: 'button', 'data-mem': 'import', disabled: !actions.canImport,
    title: actions.canImport ? t('OpenKNX-Speicherabbild (.okxmem) laden und die Parameterwerte daraus zurückrechnen – nur bei gleicher Applikation und Version') : (canExport ? t('Dieses Gerät ist schreibgeschützt.') : t('Diese Applikation beschreibt keine Speichersegmente.')) },
  el('span', 'mdi mdi-file-import-outline'), el('span', 'tool-btn-text', { text: t('Import …') }));
  imp.addEventListener('click', () => input.click());
  return [exp, imp, input];
}

function toggleTool(key, icon, text, title, on, onToggle, disabled = false) {
  const b = el('button', 'tool-btn' + (on ? ' is-pressed' : ''), { type: 'button', 'data-mem': key, title, 'aria-pressed': on ? 'true' : 'false', disabled },
    el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
  b.addEventListener('click', () => onToggle(!on));
  return b;
}

function placeTools(art, opts, list) {
  if (opts.tools) { opts.tools.replaceChildren(...list); opts.tools.hidden = false; return; }
  art.prepend(el('div', 'mem-tools', {}, ...list));
}

export function memoryCheck(ctx) {
  if (!developerModeOn(ctx)) return null;
  const app = ctx.S?.template ?? ctx.S?.model;
  const entry = (ctx.S?.meta?.apps ?? []).find((a) => a?.id === ctx.S?.appId);
  return app ? { app, hasAp2: typeof entry?.hasAp2 === 'boolean' ? entry.hasAp2 : null } : null;
}

function checkTools(state, check, rerender, model, values) {
  if (!check) return [];
  const running = state.check?.app === check.app && !!state.check.running;
  const btn = el('button', 'tool-btn', { type: 'button', 'data-mem': 'check', disabled: running,
    title: t('Aus der Applikation ermitteln, ob eine Rekonstruktion aus dem Gerät eindeutig möglich ist – ohne Gerät, es wird nichts geändert') },
  el('span', `mdi ${running ? 'mdi-loading mdi-spin' : 'mdi-clipboard-check-outline'}`), el('span', 'tool-btn-text', { text: t('Rekonstruierbarkeit prüfen') }));
  btn.addEventListener('click', () => {
    state.check = { app: check.app, running: true };
    rerender();
    setTimeout(() => {
      if (state.check?.app !== check.app || !state.check.running) return;
      let result = null;
      let error = '';
      try { result = reconstructCheck(check.app, { hasAp2: check.hasAp2 ?? null }); } catch (e) { error = String(e?.message ?? e); }
      state.check = null;
      rerender();
      openReconstructCheckDialog({ result, error, model, values, title: checkTitle(model?.name), details: (u) => reconstructCheckDetails(check.app, u, { hasAp2: check.hasAp2 ?? null }) });
    }, 0);
  });
  return [btn];
}

function importDrop(art, actions) {
  if (!actions?.canImport) return;
  art.addEventListener('drop', (e) => {
    const f = [...(e.dataTransfer?.files ?? [])].find((x) => isOkxmemName(x.name));
    if (!f) return;
    e.preventDefault();
    actions.onImport(f);
  });
}

function loadWritten(state, written, rerender) {
  const ver = written.version?.() ?? '';
  if (state.writtenVer === ver && state.writtenData !== undefined) return;
  state.writtenVer = ver;
  state.writtenData = state.writtenData === undefined ? 'loading' : state.writtenData;
  Promise.resolve().then(() => written.load()).catch(() => null).then((v) => {
    if (state.writtenVer !== ver) return;
    state.writtenData = v && Array.isArray(v.blocks) ? v : null;
    rerender();
  });
}

const splitters = new WeakMap();
const memTables = new WeakMap();
const COLS_KEY = 'openknx.cols.memory';
const hostIds = new WeakMap();
const hostId = (host) => { if (!hostIds.has(host)) hostIds.set(host, Math.random().toString(36).slice(2, 8)); return hostIds.get(host); };
const OLD_SORT_KEY = 'openknx.sort.memory';
export function adoptMemorySort() {
  try {
    const store = viewStorage();
    if (store.getItem(COLS_KEY)) return;
    const old = JSON.parse(store.getItem(OLD_SORT_KEY) || 'null');
    if (old && typeof old.key === 'string' && (old.dir === 1 || old.dir === -1)) store.setItem(COLS_KEY, JSON.stringify({ sort: { key: old.key, dir: old.dir } }));
  } catch { }
}
export function releaseMemory(host) {
  splitters.get(host)?.destroy();
  splitters.delete(host);
  memTables.get(host)?.destroy();
  memTables.delete(host);
}
const MEM_COLUMNS = [
  { key: 'addr', title: N_('Adresse'), cls: 'mono' }, { key: 'bits', title: N_('Bits'), cls: 'num' }, { key: 'name', title: N_('Name'), cls: 'mono' },
  { key: 'text', title: N_('Text'), cls: 'name' }, { key: 'value', title: N_('Wert') }, { key: 'hex', title: N_('Hex'), cls: 'mono' }, { key: 'status', title: N_('Status'), cls: 'status' },
];

export function renderMemory(host, model, values, state, rerender, opts = {}) {
  const { charset: cs, actions = null, check = null } = opts;
  const written = actions?.written ?? null;
  const info = cs ?? effectiveCharset(model, { setting: loadSettings().charset });
  const mem = computeMemory(model, values, { charset: info.charset });
  const seg = mem.segments.find((s) => s.id === state.seg) ?? mem.segments.find((s) => s.name === 'Parameters') ?? mem.segments[0];
  if (!seg) {
    const empty = el('p', 'empty', { text: t('Diese Applikation beschreibt keine Speichersegmente.') });
    if (!actions && !check) { releaseMemory(host); host.replaceChildren(empty); return mem; }
    const art = el('article', 'mem-view', {}, empty);
    placeTools(art, opts, [...exportTools(actions), ...checkTools(state, check, rerender, model, values)]);
    importDrop(art, actions);
    releaseMemory(host);
    host.replaceChildren(art);
    return mem;
  }
  state.seg = seg.id;

  const writtenCount = seg.entries.filter((e) => e.written).length;
  const art = el('article', 'mem-view');

  if (written) loadWritten(state, written, rerender);
  const loading = !!written && state.writtenData === 'loading';
  const block = written && state.writtenData && !loading && seg.lsm !== null ? state.writtenData.blocks.find((b) => b.obj === seg.lsm) ?? null : null;
  const changesOn = !!written && !loading && !!state.changes;
  const diff = changesOn ? diffWritten(seg.bytes, block) : null;
  const changedEntries = diff ? entriesTouching(seg.entries, diff.changed) : null;
  const changesSwitch = !written ? null : (() => {
    return toggleTool('changes', 'file-compare', t('Markiere Änderung'),
      t('Bytes markieren, die vom zuletzt in das Gerät geschriebenen Stand abweichen. Ist kein Stand bekannt, gilt der ganze Inhalt als geändert.'),
      changesOn, (v) => { state.changes = v; rerender(); }, loading);
  })();

  const onlySwitch = toggleTool('only', 'pencil', t('Nur geschriebene'), t('Nur die Parameter zeigen, die die Applikation in den Speicher schreibt'),
    !!state.onlyWritten, (v) => { state.onlyWritten = v; rerender(); });
  placeTools(art, opts, [onlySwitch, ...(changesSwitch ? [changesSwitch] : []), ...exportTools(actions), ...checkTools(state, check, rerender, model, values)]);

  const stat = (k, v, cls = '') => el('div', `mem-stat ${cls}`, {}, el('span', 'mem-stat-v', { text: v }), el('span', 'mem-stat-k', { text: k }));
  art.append(el('header', 'mem-head', {},
    el('div', 'mem-stats', {},
      stat(t('Segment'), seg.name),
      stat(t('Größe'), tn(seg.size, '1 Byte', '{n} Byte', { n: num(seg.size) })),
      stat(t('Belegt'), tn(seg.usedBytes, '1 Byte ({pct} %)', '{n} Byte ({pct} %)', { n: num(seg.usedBytes), pct: seg.size ? Math.round(seg.usedBytes / seg.size * 100) : 0 })),
      stat(t('Parameter geschrieben'), `${num(writtenCount)} / ${num(seg.entries.length)}`),
      stat(t('Konflikte'), String(seg.conflicts), seg.conflicts ? 'is-bad' : ''),
      seg.textWarnings ? stat(t('Texte gekürzt'), String(seg.textWarnings), 'is-warning') : null,
      seg.baseBytes ? stat(t('Grundabbild'), tn(seg.baseBytes, '1 Byte', '{n} Byte', { n: num(seg.baseBytes) })) : null,
      seg.baseBytes < seg.size ? stat(t('Füllwert'), seg.fill === null ? t('unverändert') : `0x${hex(seg.fill || 0, 2)}`) : null,
      seg.lsm !== null ? stat('LSM', String(seg.lsm)) : null,
      diff ? stat(t('Geänderte Bytes'), `${num(diff.changed.size)}`, diff.changed.size ? 'is-warning' : '') : null,
      info.source === 'applikation' || info.source === 'windows' || info.charset !== DEFAULT_CHARSET ? stat(t('Zeichensatz'), charsetText(info, t)) : null)));
  importDrop(art, actions);

  const sel = state.sel ? seg.entries.find((e) => e.pid === state.sel) : null;
  const selFrom = sel ? sel.bit >> 3 : -1;
  const selTo = sel ? (sel.bit + Math.max(sel.size, 1) - 1) >> 3 : -1;
  const conflictBytes = new Set();
  for (const e of seg.entries) if (e.conflict) for (let b = e.bit >> 3; b <= (e.bit + e.size - 1) >> 3; b++) conflictBytes.add(b);

  const dump = el('div', 'mem-dump', { 'data-tooltip-at': 'mouse' });
  const head = el('div', 'mem-row mem-row--head', {}, el('span', 'mem-addr', { text: 'Offset' }));
  for (let i = 0; i < 16; i++) head.append(el('span', 'mem-byte', { text: hex(i, 2) }));
  head.append(el('span', 'mem-ascii', { text: 'ASCII' }));
  dump.append(head);
  const frag = document.createDocumentFragment();
  for (let row = 0; row < seg.size; row += 16) {
    const r = el('div', 'mem-row');
    r.append(el('span', 'mem-addr', { text: hex(row, 4) }));
    let ascii = '';
    for (let i = 0; i < 16; i++) {
      const b = row + i;
      if (b >= seg.size) { r.append(el('span', 'mem-byte mem-byte--void')); continue; }
      const v = seg.bytes[b];
      let cls = 'mem-byte';
      if (conflictBytes.has(b)) cls += ' is-conflict';
      else if (seg.bitsUsed[b] === 0xff) cls += ' is-used';
      else if (seg.bitsUsed[b]) cls += ' is-partial';
      if (diff?.changed.has(b)) cls += ' is-changed';
      if (b >= selFrom && b <= selTo) cls += ' is-sel';
      if (b === state.byte) cls += ' is-cursor';
      r.append(el('span', cls, { 'data-b': b, text: hex(v, 2) }));
      ascii += v >= 32 && v < 127 ? String.fromCharCode(v) : '·';
    }
    r.append(el('span', 'mem-ascii', { text: ascii }));
    frag.append(r);
  }
  dump.append(frag);
  dump.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-b]');
    if (!b) return;
    const n = Number(b.dataset.b);
    state.byte = state.byte === n ? null : n;
    state.sel = null;
    rerender();
  });
  dump.addEventListener('mouseover', (ev) => {
    const b = ev.target.closest('[data-b]');
    if (!b || b.title) return;
    const n = Number(b.dataset.b);
    const owners = seg.entries.filter((e) => e.written && (e.bit >> 3) <= n && ((e.bit + e.size - 1) >> 3) >= n);
    b.title = `0x${hex(n, 4)} = 0x${hex(seg.bytes[n], 2)} (${seg.bytes[n]})` + (diff?.changed.has(n) ? `
${diff.changed.get(n) === null ? t('Kein bekannter Stand') : `${t('Zuletzt geschrieben')}: 0x${hex(diff.changed.get(n), 2)}`}` : '') + (owners.length ? '\n' + owners.map((e) => `${addr(e.bit)} ${keepSpaces(e.name)}`).join('\n') : `\n${t('nicht belegt')}`);
  });

  const q = compileDevice('memory', opts.search ?? state.filter);
  const textOf = (e) => fmt(model, values, e.text, model.params[e.ref]?.tpr);
  let rows = seg.entries;
  if (state.byte !== null && state.byte !== undefined) rows = rows.filter((e) => (e.bit >> 3) <= state.byte && ((e.bit + Math.max(e.size, 1) - 1) >> 3) >= state.byte);
  else if (state.onlyWritten) rows = rows.filter((e) => e.written || e.conflict || e.pid === state.sel);
  if (q) {
    const memValue = (e, k) => {
      switch (k) {
        case 'name': return e.name || undefined;
        case 'text': return textOf(e) || undefined;
        case 'wert': { const v = displayRaw(e); return v === '' || v === undefined || v === null ? undefined : String(v); }
        case 'adresse': return addr(e.bit);
        default: return undefined;
      }
    };
    rows = rows.filter((e) => q.match((k) => memValue(e, k)));
  }
  adoptMemorySort();
  const columns = MEM_COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
  const ss = columnState(COLS_KEY, columns);
  rows = sortList(rows, ss.sort, (e, k) => ({ addr: e.bit, bits: e.size, name: e.name, text: textOf(e).trim(), value: displayRaw(e), hex: e.hex, status: status(e)[1] })[k]);

  const selIdx = state.sel ? rows.findIndex((e) => e.pid === state.sel) : -1;
  const start = selIdx >= ROW_LIMIT ? Math.min(selIdx - Math.floor(ROW_LIMIT / 2), rows.length - ROW_LIMIT) : 0;
  const list = el('div', 'mem-list', { 'data-mem-scope': hostId(host) });
  const table = createColumnTable(list, {
    storeKey: COLS_KEY, scope: `[data-mem-scope="${hostId(host)}"]`, cls: 'data-table mem-table', columns, fitCells: true, presorted: true, value: () => '',
    items: rows.slice(start, start + ROW_LIMIT), onChange: rerender,
    row: (e) => {
      const [cls, txt] = status(e);
      const tr = el('tr', `mem-entry is-${cls}` + (changedEntries?.has(e.pid) ? ' is-changed' : '') + (e.pid === state.sel ? ' selected' : ''), { 'data-pid': e.pid });
      tr.addEventListener('click', () => { state.sel = state.sel === e.pid ? null : e.pid; state.byte = null; state.scrollToSel = true; rerender(); });
      return { tr, cells: {
        addr: addr(e.bit), bits: String(e.size),
        name: singleLine(e.name), text: singleLine(textOf(e)), value: String(displayRaw(e) ?? ''), hex: e.hex,
        status: txt,
      }, titles: { status: statusTitle(e, cls, info, model) } };
    },
  });
  if (start > 0) list.prepend(el('p', 'mem-more', { text: `… ${t('{n} vorherige – Suche oder Byte-Auswahl verwenden.', { n: num(start) })}` }));
  if (rows.length > start + ROW_LIMIT) list.append(el('p', 'mem-more', { text: `… ${t('{n} weitere – Suche oder Byte-Auswahl verwenden.', { n: num(rows.length - start - ROW_LIMIT) })}` }));
  if (!rows.length) list.append(el('p', 'empty', { text: t('Keine Parameter für diese Auswahl.') }));
  if (state.byte !== null && state.byte !== undefined) {
    const clear = el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-close'), el('span', '', { text: t('Byte {addr} – Auswahl aufheben', { addr: `0x${hex(state.byte, 4)}` }) }));
    clear.addEventListener('click', () => { state.byte = null; rerender(); });
    list.prepend(clear);
  }

  art.append(el('div', 'mem-body', {}, dump, list));
  splitters.get(host)?.destroy();
  splitters.delete(host);
  memTables.get(host)?.destroy();
  memTables.set(host, table);
  splitters.set(host,createSplitter(dump, { key: 'memdump', edge: 'right', min: 160, max: () => art.clientWidth - 200 }));
  host.replaceChildren(art);

  if (state.scrollToSel) { centerIn(dump, dump.querySelector('.is-sel')); revealIn(list, list.querySelector('tr.selected')); state.scrollToSel = false; }
  return mem;
}
