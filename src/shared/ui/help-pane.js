import { helpOn } from './panel-switches.js';
import { markdown } from '../core/markdown.js';
import { sourceOf } from '../device/state.js';
import { el, $ } from './dom.js';
import { emptyNote } from './props-panel.js';
import { t } from './i18n.js';

export function createHelpPane(ctx) {
  async function helpContent(st = ctx.S, help = st.help) {
    if (!help || !st.helpSet?.has(help)) return emptyNote(st.helpSet?.size ? t('Parameter anklicken, um die Hilfe anzuzeigen') : t('Keine Hilfe in dieser Applikation'));
    const key = `${st.pid}/${st.appId}/${st.model.helpLang}/${help}`;
    if (!ctx.memo.help.has(key)) {
      try { ctx.memo.help.set(key, await sourceOf(ctx.config.api, st).help.get(st.pid, st.appId, st.model.helpLang, help)); }
      catch { return emptyNote(t('Die Hilfe konnte nicht geladen werden')); }
    }
    const h = ctx.memo.help.get(key);
    if (!h) return emptyNote(t('Keine Hilfe verfügbar'));
    const box = el('div', 'help-body');
    if (h.type === 'md' || h.type === 'txt') box.innerHTML = markdown(h.text);
    else box.append(el('pre', 'help-pre', { text: h.type.startsWith('htm') ? h.text.replace(/<[^>]+>/g, '') : h.text }));
    return box;
  }

  async function fillHelpPane(pane, body, st, V) {
    if (!pane || !body) return;
    const lower = V === st?.split;
    const own = lower || ctx.view === 'device';
    const on = helpOn(ctx, lower ? 'split' : 'main', st);
    const show = on && own && !!st?.model && V.tab === 'params' && !!V.help;
    if (pane.hidden === show) pane.hidden = !show;
    if (!show) return;
    const key = `${st.pid}/${st.appId}/${st.lang}/${V.help}`;
    if (pane.dataset.helpKey === key) return;
    const seq = String(Number(pane.dataset.helpSeq ?? 0) + 1);
    pane.dataset.helpSeq = seq;
    let node;
    try { node = await helpContent(st, V.help); } catch { node = emptyNote(t('Die Hilfe konnte nicht geladen werden')); }
    if (pane.dataset.helpSeq !== seq) return;
    pane.dataset.helpKey = key;
    body.replaceChildren(node);
    body.scrollTop = 0;
  }

  function renderHelpPane() {
    const st = ctx.mainState?.() ?? ctx.S;
    if (st) {
      const head = $('#help-pane-title');
      if (head.textContent !== t('Kontexthilfe')) head.textContent = t('Kontexthilfe');
      ctx.applyHelpHeight?.(st);
      fillHelpPane($('#help-pane'), $('#help-pane-body'), st, st);
    }
    ctx.syncParamTools?.();
    ctx.renderSplitHelp?.();
  }

  return { helpContent, fillHelpPane, renderHelpPane };
}
