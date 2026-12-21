import { el } from './dom.js';

export function createMakerIcons({ api, onChange } = {}) {
  let icons = {};

  async function load() {
    try {
      const s = await api.status();
      icons = s?.icons && typeof s.icons === 'object' ? s.icons : {};
    } catch {
      icons = {};
    }
  }

  async function sync() {
    const r = await api.sync();
    await load();
    onChange?.(r);
    return r;
  }

  const has = (id) => !!id && Object.prototype.hasOwnProperty.call(icons, id);

  function node(id, cls = '') {
    const n = el('span', `${cls} maker-icon maker-icon-file`.trim());
    n.dataset.makerIcon = id;
    const set = (src) => { if (src) n.style.backgroundImage = `url("${src}")`; };
    const src = api.src(id, icons[id]);
    if (src && typeof src.then === 'function') src.then(set, () => {}); else set(src);
    return n;
  }

  return { load, sync, has, node };
}
