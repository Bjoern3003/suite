import { el } from '../shared/ui/dom.js';
import { uiSelect } from '../shared/ui/ui-select.js';
import { createDptInput, dptInputKind } from '../editor/ui/dpt-input.js';
import { DPT_ROWS } from '../shared/core/dpt-spec-data.js';
import { dptInfo, normalizeDpt } from '../shared/core/dpt-spec.js';
import { encodeDpt, dptCodable } from '../editor/core/dpt-codec.js';
import { rawText } from '../editor/core/group-monitor.js';
import { ETS_DE_VALUES } from '../shared/core/i18n/de/dpt-values.js';

function specValues(main, sub, text) {
  if (!text) return null;
  const parts = String(text).split(/;\s*(?=\d+\s*=)/);
  const items = parts.map((p) => /^(\d+)\s*=\s*([\s\S]*)$/.exec(p.trim()));
  if (items.length < 2 || items.some((m) => !m)) return null;
  const de = (orig, attr) => {
    const ets = main === 1 ? ETS_DE_VALUES[`DPST-1-${sub}_F-1|${attr}`] : undefined;
    return ets ?? orig;
  };
  return items.map((m, i) => ({ value: Number(m[1]), text: de(m[2].trim(), i === 0 ? 'Cleared' : 'Set') }));
}

const shorten = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const resultText = (r) => shorten(JSON.stringify(r));

function makeRow(spec) {
  const { id, number, name, format, size, values, note } = spec;
  const kind = dptInputKind(id, values);
  const codable = dptCodable(id);
  const input = createDptInput({ dpt: id, values, onEnter: () => show() });
  const readOut = el('code', 'sg-dpt-read');
  const hexOut = el('code', 'sg-dpt-hex');
  function show() {
    const r = input.read();
    readOut.textContent = `read() → ${resultText(r)}`;
    let enc;
    if (r.error) enc = { error: r.error };
    else if (r.hex) enc = { bytes: r.hex };
    else enc = encodeDpt(id, r.value);
    hexOut.classList.toggle('is-error', !!enc?.error && kind !== 'hex');
    hexOut.textContent = enc === null ? 'nicht codierbar (Hex)' : enc.error ? `Fehler: ${enc.error}` : `Oktette: ${rawText(enc.bytes) || '(leer)'}`;
  }
  input.element.addEventListener('input', show);
  input.element.addEventListener('change', show);
  const row = el('div', 'sg-dpt-row', { 'data-dpt': number, 'data-kind': kind, 'data-codable': codable ? '1' : '0' },
    el('div', 'sg-dpt-id', {}, el('span', 'sg-dpt-num', { text: number }), el('span', 'sg-dpt-name', { text: name ?? 'Haupttyp' }),
      note ? el('span', 'sg-dpt-values', { text: note }) : null),
    el('div', 'sg-dpt-format', { text: [format, size].filter(Boolean).join(' · ') }),
    el('div', 'sg-dpt-kind', { text: kind }),
    el('div', 'sg-dpt-input', {}, input.element),
    el('div', 'sg-dpt-result', {}, readOut, hexOut));
  show();
  return { row, kind, codable, haystack: `${number} ${name ?? ''} ${kind} ${format ?? ''}`.toLowerCase() };
}

export function buildDptAll(main) {
  const byMain = new Map();
  for (const r of DPT_ROWS) {
    const m = Number(r[0].split('.')[0]);
    if (!byMain.has(m)) byMain.set(m, []);
    byMain.get(m).push(r);
  }
  const entries = [];
  const groups = [...byMain.entries()].sort((a, b) => a[0] - b[0]).map(([m, rows]) => {
    const head = dptInfo(`DPT-${m}`);
    const list = el('div', 'sg-dpt-list');
    const items = [];
    const add = (spec) => { const e = makeRow(spec); list.append(e.row); items.push(e); entries.push(e); };
    add({ id: `DPT-${m}`, number: `${m}.*`, name: null, format: head.format, size: head.size, values: null, note: 'Haupttyp – nur Format, daher Hex-Oktette' });
    for (const [number, nm, format, , , , , , , vtext] of rows) {
      const [mm, ss] = number.split('.').map(Number);
      const vals = specValues(mm, ss, vtext);
      add({ id: normalizeDpt(number), number, name: `DPT_${nm}`, format, size: dptInfo(number).size, values: vals,
        note: vals ? vals.map((v) => `${v.value}=${v.text}`).join('; ') : null });
    }
    const title = el('h3', 'sg-dpt-main', { text: `DPT ${m} · ${head.format}${head.size ? ` · ${head.size}` : ''} · ${rows.length} Untertypen` });
    const group = el('section', 'sg-dpt-group', { id: `sg-dpt-${m}` }, title, list);
    return { group, items };
  });

  const search = el('input', 'dpt-field sg-dpt-search', { type: 'search', placeholder: 'Suche: Nummer, Name, Art …', 'aria-label': 'Suche' });
  const mode = uiSelect('tool-select sg-dpt-mode', { 'aria-label': 'Anzeige' },
    [{ value: 'all', label: 'alle' }, { value: 'own', label: 'nur mit eigener Eingabe' }, { value: 'nocodec', label: 'nur nicht codierbare (Hex)' }, { value: 'hex', label: 'nur Art Hex' }]);
  const count = el('span', 'sg-dpt-count');
  const kinds = el('p', 'sg-dpt-kinds');
  const hint = el('p', 'sg-dpt-hint', { text: 'Werttexte (Listen für Bit und Aufzählungen) stammen aus dem Wertetext der Spec, übersetzt mit den Texten der ETS6 (sonst englischer Originaltext) – die Musterseite hat keinen Server und damit keine knx_master. In der App liefert readDpts die Texte der knx_master.' });

  function filter() {
    const q = search.value.trim().toLowerCase();
    const m = mode.value;
    let n = 0, own = 0, hex = 0;
    const perKind = {};
    for (const g of groups) {
      let any = false;
      for (const e of g.items) {
        const ok = (!q || e.haystack.includes(q))
          && (m === 'all' || (m === 'own' && e.kind !== 'hex') || (m === 'nocodec' && !e.codable) || (m === 'hex' && e.kind === 'hex'));
        e.row.hidden = !ok;
        if (!ok) continue;
        any = true; n++;
        if (e.kind === 'hex') hex++; else own++;
        perKind[e.kind] = (perKind[e.kind] ?? 0) + 1;
      }
      g.group.hidden = !any;
    }
    count.textContent = `${n} DPTs${n === entries.length ? '' : ` (von ${entries.length})`}, davon ${own} mit eigener Eingabe, ${hex} Hex`;
    kinds.textContent = `Arten: ${Object.entries(perKind).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${c}`).join(' · ')}`;
  }
  search.addEventListener('input', filter);
  mode.addEventListener('change', filter);

  main.append(
    el('header', 'sg-title', {}, el('h1', '', { text: 'Alle Datenpunkttypen' }),
      el('p', '', { text: 'Je Datenpunkttyp der Spec (Haupttyp und alle Untertypen) die echte Eingabe createDptInput aus src/editor/ui/dpt-input.js – bedienbar; daneben read() und die Oktette aus encodeDpt.' })),
    el('div', 'sg-dpt-bar', {}, search, mode, count),
    kinds, hint,
    ...groups.map((g) => g.group));
  filter();
  const perKind = {};
  for (const e of entries) perKind[e.kind] = (perKind[e.kind] ?? 0) + 1;
  return { count: entries.length, kinds: perKind };
}
