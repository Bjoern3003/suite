import { el } from '../../../../../shared/ui/dom.js';
import { t } from '../../../../../shared/ui/i18n.js';
import { uiSelect } from '../../../../../shared/ui/ui-select.js';
import { createColumnTable } from '../../../../../shared/ui/column-table.js';
import { createPixelImage } from '../../../../../shared/ui/pixel-image.js';
import { SIZE, toGray } from '../../../../core/symbol-format.js';
import { errorText } from './controller.js';

export function createUsedView({ context, spec, ctl }) {
  const used = spec.usedTab;
  const element = el('div', 'sym-used');
  const status = el('p', 'settings-hint sym-used-status', { hidden: '' });
  const body = el('div', 'sym-used-body');
  element.append(status, body);
  let model = null;
  let signature = '';
  let reloading = false;
  let timer = null;
  let off = null;
  let alive = true;
  const images = [];
  let tbl = null;

  const options = Array.from({ length: used.last - used.first + 1 }, (_, i) => ({ value: String(used.first + i), label: t('Symbol {n}', { n: used.first + i + 1 }) }));
  const setStatus = (text, error = true) => { status.textContent = text; status.hidden = !text; status.classList.toggle('is-error', !!text && error); };

  function labelText(label) {
    if (label.kind === 'text') return label.text || t('keine Beschriftung');
    if (label.kind === 'choice') return [t('keine Beschriftung'), t('Funktionsname über Statuselement 1'), t('Funktionsname über Statuselement 2'), t('Funktionsname über Alarm')][label.value] ?? t('Beschriftung über Texteingabe');
    return t('Funktion nicht aktiv');
  }
  const COLS = ['s1', 's2', 's3', 's4'];
  const columns = [{ key: 'key', title: t('Ebene / Taste'), grow: 0 }, ...COLS.map((k, i) => ({ key: k, title: t('Symbol {n}', { n: i + 1 }), grow: 0 }))];
  const empty = () => '';

  function picture(slot) {
    const img = createPixelImage(null, { width: SIZE, height: SIZE, gray: toGray(ctl.dataOf(slot)), mode: 'fit', label: t('Symbol {n}', { n: slot + 1 }) });
    images.push(img);
    return el('span', 'sym-used-img', {}, img.element);
  }
  function symbolCell(sym) {
    if (sym.kind === 'inactive') return empty();
    if (sym.kind === 'special') return el('span', 'is-muted', { text: t('Sondersymbol ausgewählt') });
    const select = uiSelect('sym-used-select', { 'aria-label': t('Symbol') }, options, { value: String(sym.slot) });
    const pic = picture(sym.slot);
    select.addEventListener('change', async () => {
      const slot = Number(select.value);
      if (!Number.isInteger(slot)) return;
      try { await used.writeSymbol(context.params, sym.name, slot); setStatus(''); render(); } catch (e) { setStatus(errorText(e)); }
    });
    return el('span', 'sym-used-pick', {}, pic, select);
  }
  const keyCell = (title, text) => el('span', 'sym-used-key', {}, el('strong', '', { text: title }), el('span', '', { text }));
  function render() {
    for (const i of images.splice(0)) i.destroy();
    if (!model?.found) { tbl?.destroy(); tbl = null; body.replaceChildren(el('p', 'settings-hint', { text: t('Das Gerät hat keine Parameter für Symbole.') })); return; }
    const items = [];
    for (const g of model.groups) {
      if (g.level) items.push({ key: keyCell(t('Ebene {n}', { n: g.level.n + 1 }), g.level.text), cells: [symbolCell(g.level.cell), empty(), empty(), empty()], level: true });
      for (const k of g.keys) {
        if (k.pair === 'grouped' && k.k % 2 === 1) continue;
        const title = k.pair === 'off' ? t('Taste {k} nicht aktiv', { k: k.k + 1 }) : k.pair === 'grouped' ? t('Taste {k}/{k2} gruppiert', { k: k.k + 1, k2: k.k + 2 }) : t('Taste {k}', { k: k.k + 1 });
        items.push({ key: keyCell(title, labelText(k.label)), cells: k.cells.map(symbolCell) });
      }
    }
    const props = {
      simple: true, cls: 'data-table sym-used-table', columns, items,
      row: (it) => ({ tr: el('tr', it.level ? 'is-level' : ''), cells: { key: it.key, ...Object.fromEntries(COLS.map((c, i) => [c, it.cells[i]])) } }),
    };
    if (tbl) tbl.update(props); else { body.replaceChildren(); tbl = createColumnTable(body, props); }
  }
  const sig = () => ctl.slots().map((n) => ctl.dataOf(n)[512] * 256 + ctl.dataOf(n)[513]).join(',');
  function refresh() {
    if (!model?.found) return;
    const s = sig();
    if (s !== signature) { signature = s; render(); }
  }
  async function load({ force = false } = {}) {
    if (reloading || !alive) return;
    reloading = true;
    try {
      const next = await used.readModel(context.params, (done, total) => setStatus(t('Parameter einlesen: Schritt {done} von {total}', { done, total }), false));
      if (!alive) return;
      const same = JSON.stringify(next) === JSON.stringify(model);
      model = next;
      setStatus('');
      if (!same || force) { signature = sig(); render(); }
      if (!off) off = context.params.onChange(() => { clearTimeout(timer); timer = setTimeout(() => load(), 200); });
    } catch (e) { setStatus(errorText(e)); } finally { reloading = false; }
  }

  return { element, load, refresh, destroy() { alive = false; clearTimeout(timer); off?.(); for (const i of images.splice(0)) i.destroy(); tbl?.destroy(); tbl = null; element.remove(); } };
}
