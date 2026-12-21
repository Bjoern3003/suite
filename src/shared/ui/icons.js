import { setImageSrc } from '../platform/api-client.js';
import { sourceOf } from '../device/state.js';
import { el } from './dom.js';

export function createIcons(ctx) {
  function baggageIcon(name, cls) {
    const img = el('img', `ui-icon ui-icon-img ${cls}`, { alt: '', 'aria-hidden': 'true', draggable: 'false' });
    setImageSrc(img, sourceOf(ctx.config.api, ctx.S).icon(ctx.S.pid, ctx.S.appId, name, ctx.S.model?.lang));
    return img;
  }

  function hasMdi(name) {
    if (!/^[a-z0-9-]+$/.test(name)) return false;
    if (!ctx.memo.mdiKnown.has(name)) {
      const probe = el('span', `mdi mdi-${name}`);
      probe.style.cssText = 'position:absolute;visibility:hidden';
      document.body.append(probe);
      const c = getComputedStyle(probe, '::before').content;
      probe.remove();
      ctx.memo.mdiKnown.set(name, !!c && c !== 'none' && c !== 'normal' && c !== '""');
    }
    return ctx.memo.mdiKnown.get(name);
  }

  function iconEl(name, cls = '') {
    if (!name) return null;
    if (ctx.S.model?.iconNames?.includes(name)) return baggageIcon(name, cls);
    if (!hasMdi(name)) return null;
    return el('span', `ui-icon mdi mdi-${name} ${cls}`, { 'aria-hidden': 'true' });
  }

  return { baggageIcon, hasMdi, iconEl };
}
