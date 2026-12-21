import { N_, t } from '../../shared/ui/i18n.js';
import { createTestsuiteRegistry } from './testsuite-store.js';
import { createNamesSource } from './testsuite-names.js';
import { createTestsuiteView } from './testsuite-view.js';
import { createTestRunControl } from './testsuite-run.js';
import { TESTSUITE_ADDIN_ID } from '../core/testsuite.js';

const saveFailed = (text, e) => (e?.code === 'tooLarge' ? t('Die Änderung ist zu groß und wurde nicht gespeichert.') : t('Die Änderung des Testtools konnte nicht gespeichert werden: {grund}', { grund: text }));

export function projectPanels(ctx) {
  const registry = createTestsuiteRegistry({ api: ctx.config.api, onError: (text, e) => ctx.setStatus(saveFailed(text, e), true), unlock: (prj, data) => ctx.unlockProjectFor?.(prj, data) ?? false });
  const names = createNamesSource(ctx);
  const clipboard = new Map();
  ctx.onlineRuns ??= new Set();
  ctx.onlineRunning ??= (prj, dev = null) => [...ctx.onlineRuns].some((r) => r.prj === prj && (dev === null || dev === undefined || r.dev === dev));
  ctx.testRun = createTestRunControl({ api: ctx.config.api, registry,
    setStatus: (text) => ctx.setStatus(text, true), note: (text) => ctx.setStatus(text, 'note'), onlineRuns: ctx.onlineRuns });
  (ctx.projectSavers ??= []).push({ pending: (prj) => !!registry.peek(prj)?.busy(), settle: (prj) => registry.peek(prj)?.flush() });
  (ctx.afterHistory ??= []).push((prj, resp) => (resp?.changed?.addin?.some((a) => a.addinId === TESTSUITE_ADDIN_ID) ? registry.peek(prj)?.refresh() : undefined));
  (ctx.historyBlocks ??= []).push((prj, step) => {
    if (step?.object?.kind !== 'testtool') return '';
    const s = ctx.testRun.stateOf(prj, step.object.id);
    return s?.running || s?.blocked ? t('Ein Test läuft gerade') : '';
  });
  return [{
    value: 'testsuite', text: N_('Testtool'), icon: 'playlist-check', after: 'diagnostics',
    mount({ menu, main, project = '', slot = 'upper', readonly = false } = {}) {
      const view = createTestsuiteView(ctx, { registry, names, clipboard, menu, main, project, slot: slot === 'lower' ? 'lower' : 'upper', readonly });
      return {
        view,
        props: (tab) => view.props(tab),
        propsTabs: () => view.propsTabs(),
        region: (r) => view.region(r),
        update: (props) => view.update(props),
        destroy: () => { view.destroy(); menu.replaceChildren(); main.replaceChildren(); },
      };
    },
  }];
}
