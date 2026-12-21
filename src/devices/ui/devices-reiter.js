import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { tabButton } from './tab-bar.js';
import { createReiterFit } from '../../shared/ui/reiter-fit.js';
import { viewStorage } from '../../shared/platform/view-storage.js';
import { chooseProject, defaultAsk } from './project-choice.js';
import { MANUAL_ICON, PROJECT_ICON } from './devices-found.js';

export const TAB_KEY = 'openknx.devices.tab';
export const FOUND = 'found';
export const MANUAL = 'manual';
export const projectTab = (id) => `project:${id}`;
export const projectIdOf = (key) => (String(key).startsWith('project:') ? String(key).slice('project:'.length) : null);
export const isListKey = (key) => key === FOUND || key === MANUAL || /^project:.+/.test(String(key ?? ''));
export const modeOf = (key) => (projectIdOf(key) ? 'project' : key === MANUAL ? MANUAL : FOUND);

export function createDevicesReiter({ store, showNote = () => {}, askPassword = defaultAsk, onChange = () => {} }) {
  let alive = true;
  let active = FOUND;
  let busy = false;
  let counts = { found: 0, manual: 0, project: 0 };
  const FOUND_ICON = 'radar';
  let foundMark = { title: '' };
  const known = new Map();
  const ac = new AbortController();
  const bar = el('div', 'device-tabs devices-list-tabs');
  const nav = el('nav', 'tab-list', { role: 'tablist', 'aria-label': t('Geräte'), 'data-no-overlay-scrollbar': '' });
  const fit = createReiterFit(bar, nav);
  bar.append(nav, fit.box);

  const project = () => store.state.project;
  const projects = () => {
    const p = project();
    const list = (p.projects ?? []).filter((x) => !x.archived && x.openknx !== false);
    if (!p.loaded && p.selected && !list.some((x) => x.id === p.selected.id)) return [{ id: p.selected.id, name: p.selected.name, encrypted: Boolean(p.selected.encrypted), openknx: true, openknxDevices: null }];
    return list;
  };

  function countOf(p) {
    const sel = project().selected;
    if (sel?.id === p.id && !sel.error) { known.set(p.id, sel.devices.length); return sel.devices.length; }
    if (p.encrypted) return known.get(p.id) ?? null;
    return Number.isInteger(p.openknxDevices) ? p.openknxDevices : null;
  }

  function items() {
    return [
      { key: FOUND, label: t('Gefunden'), icon: FOUND_ICON, count: counts.found, title: foundMark.title || t('Alles, was per Netzwerk (mDNS) und USB gefunden ist') },
      { key: MANUAL, label: t('Manuell'), icon: MANUAL_ICON, count: counts.manual, title: t('Die von Hand angelegten und übernommenen Geräte') },
      ...projects().map((p) => {
        const sel = project().selected;
        const unlocked = sel?.id === p.id || known.has(p.id);
        return {
          key: projectTab(p.id), label: p.name, icon: PROJECT_ICON, count: countOf(p),
          title: t('Die OpenKNX-Geräte des Projekts „{project}“ aus dem Editor (nur gelesen)', { project: p.name }) + (p.encrypted && !unlocked ? `\n${t('Verschlüsselt – beim Öffnen wird das Projektpasswort abgefragt')}` : ''),
        };
      }),
    ];
  }
  const iconOf = (key) => (key === FOUND ? FOUND_ICON : items().find((i) => i.key === key)?.icon ?? '');
  const labelOf = (key) => items().find((i) => i.key === key)?.label ?? '';

  function draw() {
    if (!alive) return;
    const list = items();
    nav.replaceChildren(...list.map((i) => tabButton(i, i.key === active, (key) => { setActive(key); }, { signal: ac.signal })));
    fit.remeasure();
  }
  nav.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || !e.target.closest?.('button[role=tab]')) return;
    const list = items();
    const next = list[(list.findIndex((i) => i.key === active) + dir + list.length) % list.length];
    e.preventDefault();
    setActive(next.key).then(() => nav.querySelector('button.active')?.focus());
  }, { signal: ac.signal });

  const remember = (key) => { try { viewStorage().setItem(TAB_KEY, key); } catch { } };

  async function setActive(key, { quiet = false } = {}) {
    if (!alive || busy || !items().some((i) => i.key === key)) return false;
    if (key === active) return true;
    const id = projectIdOf(key);
    if (id && id !== project().selected?.id) {
      busy = true;
      try { if (!(await chooseProject({ store, id, askPassword, showNote }))) return false; } finally { busy = false; }
      if (!alive) return false;
    }
    active = key;
    remember(key);
    draw();
    if (!quiet) onChange(key);
    return true;
  }

  async function restore(preferred = null) {
    let want = preferred;
    if (!want) { try { want = viewStorage().getItem(TAB_KEY); } catch { want = null; } }
    if (want && want !== FOUND && items().some((i) => i.key === want)) {
      if (await setActive(want, { quiet: true })) { onChange(active); return; }
    }
    if (active !== FOUND) { active = FOUND; draw(); }
    onChange(active);
  }

  async function refresh() {
    try { await store.loadProjects(); } catch { }
    if (!alive) return;
    if (projectIdOf(active) && !items().some((i) => i.key === active)) { active = FOUND; draw(); onChange(active); return; }
    draw();
  }
  const off = store.on((ev) => {
    if (!alive) return;
    if (ev.kind === 'project') {
      if (projectIdOf(active) && !items().some((i) => i.key === active)) { active = FOUND; draw(); onChange(active); } else draw();
    }
    if (ev.kind === 'loaded') refresh();
  });
  draw();

  return {
    element: bar,
    active: () => active,
    mode: () => modeOf(active),
    setActive, restore, refresh, labelOf, iconOf,
    update({ counts: c = counts, found = foundMark } = {}) {
      const same = ['found', 'manual', 'project'].every((k) => c[k] === counts[k]) && found.title === foundMark.title;
      counts = c;
      foundMark = found;
      if (!same) draw();
    },
    destroy() { if (!alive) return; alive = false; off(); ac.abort(); fit.destroy(); bar.remove(); },
  };
}
