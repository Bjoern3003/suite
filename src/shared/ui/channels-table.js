import { findPage } from '../core/model.js';
import { singleLine } from '../core/format.js';
import { createDeviceQuery } from './device-search-fields.js';
import { sortState, sortList, sortHeader } from './column-table.js';
import { el, $ } from './dom.js';
import { markedText } from './search-highlight.js';
import { t } from './i18n.js';
import { createContextMenu } from './context-menu.js';
import { revealMenuItems, isRevealAction, runReveal } from './extension-reveal.js';

export function createChannelsTable(ctx) {
  const deviceQuery = createDeviceQuery();
  let menu = null;
  function openMainPage(id) {
    ctx.commitPending?.(ctx.S);
    ctx.S.tab = 'params'; delete ctx.S.hiddenTab;
    ctx.S.selected.params = id;
    ctx.notePanelTab?.(ctx.S, 'main');
    ctx.render();
    ctx.centerParamPage?.('main');
    ctx.syncDeviceHash?.(ctx.S, 'main');
  }

  function renderChannelsContent(host = $('#content'), { state = ctx.S, search = '', rerender = () => ctx.render(true), onOpenPage = openMainPage } = {}) {
    const vs = state;
    const owner = ctx.S;
    const area = state === owner ? 'main' : 'split';
    const q = deviceQuery('channels', search, {}, state === ctx.S ? 'main' : 'split');
    const ss = sortState('openknx.sort.channels');
    const chans = sortList(ctx.buildChannels().filter((c) => !q || q.match((k) => (k === 'name' ? c.title : undefined))), ss.sort,
      (c, k) => (k === 'name' ? c.title : ''));
    const art = el('article', 'ch-view');
    const table = el('table', 'ch-table');
    const heads = [['name', t('Name')], ['desc', t('Beschreibung')], ['fn', t('Funktionen')]].map(([k, h]) => {
      const th = el('th', '', { text: h });
      sortHeader(th, k, ss, rerender);
      return th;
    });
    table.append(
      el('colgroup', '', {}, el('col', '', { style: 'width:182px' }), el('col', '', { style: 'width:120px' }), el('col', '', { style: 'width:120px' }), el('col')),
      el('thead', '', {}, el('tr', '', {}, ...heads, el('th', 'fill'))));
    const tb = el('tbody', '', { 'data-tooltip-at': 'mouse' });
    const titleEl = (c) => {
      const marked = q ? markedText(c.title, { query: q, field: 'name' }) : null;
      return marked ? el('span', '', {}, marked) : el('span', '', { text: singleLine(c.title) });
    };
    for (const c of chans) {
      const tr = el('tr', c.id === vs.selChannel ? 'selected' : '', { 'data-id': c.id, title: c.number ? t('Kanal {n}', { n: c.number }) : false },
        el('td', '', {}, el('span', 'ch-icon mdi mdi-view-column-outline'), titleEl(c)),
        el('td', '', { text: '' }),
        el('td', '', { text: (ctx.projectChannelFunctions?.(c.id) ?? []).join(', ') }),
        el('td', 'fill'));
      tr.addEventListener('click', () => { vs.selChannel = c.id; tb.querySelectorAll('tr.selected').forEach((x) => x.classList.remove('selected')); tr.classList.add('selected'); ctx.centerChannelIn?.(owner, area === 'main' ? 'split' : 'main', c.id); });

      const openChannel = () => {
        (vs.expanded ?? ctx.S.expanded).add(c.id);
        const page = findPage(ctx.buildPages(ctx.S.model.dynamic), c.id);
        onOpenPage(page && !ctx.hasOwnContent(page) && page.children.length ? (page.children.find(ctx.hasOwnContent) ?? page.children[0]).id : c.id);
      };
      tr.addEventListener('dblclick', openChannel);
      tr.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        menu ??= createContextMenu();
        const place = { names: typeof c.name === 'string' && c.name ? [c.name] : [] };
        const reveal = owner.prj ? revealMenuItems(ctx, owner, area, place) : [];
        menu.open([{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), gesture: 'dblclick' }, ...reveal], e.clientX, e.clientY, (action) => {
          if (action === 'open') openChannel();
          else if (isRevealAction(action)) runReveal(ctx, owner, area, action, place);
        }, { target: e.target });
      });
      tb.append(tr);
    }
    table.append(tb);
    art.append(table);
    host.replaceChildren(art);
  }

  return { renderChannelsContent };
}
