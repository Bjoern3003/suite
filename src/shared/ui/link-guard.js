import { hiddenLinks } from '../core/upgrade.js';
import { ask, messageBlocks, YES_NO_SAFE } from './dialog.js';
import { t, tn } from './i18n.js';
import { modelFor, syncModel } from '../device/state.js';

export function createLinkGuard(ctx, { linksOf, koText, gaText, deviceName, wrap, after }) {
  const has = (st) => {
    const l = linksOf(st);
    return !!l && Object.values(l).some((gas) => gas?.length);
  };
  const hidden = (st, after, before = st.values) => (st?.model
    ? hiddenLinks(before === st.values ? st.model : modelFor(st, before), before, after, linksOf(st) ?? {}, modelFor(st, after))
    : []);

  const count = (list) => list.reduce((n, k) => n + k.gas.length, 0);

  function confirm(entries, { lead = null } = {}) {
    const n = entries.reduce((sum, e) => sum + count(e.hidden), 0);
    const head = tn(n, 'Mit dieser Änderung geht 1 Verknüpfung verloren.', 'Mit dieser Änderung gehen {n} Verknüpfungen verloren.');
    const several = new Set(entries.map((e) => e.st)).size > 1;
    const sections = entries.map(({ st, hidden: list }) => ({
      head: several ? deviceName(st) : undefined,
      items: list.map((k) => `${koText(k)}  →  ${k.gas.map((id) => gaText(st, id)).join(', ')}`),
    }));
    return ask(lead ?? head, {
      title: lead ? t('Standardwerte laden') : t('Verknüpfungen entfernen'), kind: 'warning', icon: 'alert-outline',
      buttons: YES_NO_SAFE(),
      content: messageBlocks([lead ? head : null, ...sections, t('Die Gruppenadressen bleiben im Projekt bestehen.'), lead ? null : t('Trotzdem ändern?')]),
    });
  }

  async function commit(st, hidden0, info, run) {
    const confirmed = new Set(hidden0.map((k) => k.com));
    let saved = false;
    await wrap(st, { ...info, parts: ['values', 'links'], viewer: true, appId: st.appId }, async (h) => {
      const before = { ...st.values };
      const modelBefore = st.model;
      await run();
      syncModel(st);
      st.pendingUnlink = hiddenLinks(modelBefore, before, st.values, linksOf(st) ?? {}, st.model).map((k) => k.com).filter((k) => confirmed.has(k));
      try { saved = (await ctx.saveState(st)) !== false; } catch { saved = false; } finally { st.pendingUnlink = null; }
      if (!saved) h?.cancel?.();
    });
    if (saved) await after(st);
    return saved;
  }

  const describe = (st, list) => list.map((k) => ({ ko: koText(k), gas: k.gas.map((id) => gaText(st, id)) }));

  return { has, hidden, describe, refresh: after, confirm, commit };
}
