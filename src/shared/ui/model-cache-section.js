import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { fmtSize } from './import-dialog.js';

export function renderModelCacheSection(ctx, { sectionHead }) {
  const api = () => ctx.config.api.modelCache;
  const state = el('p', 'settings-hint', { 'data-role': 'model-cache-state', text: t('wird ermittelt …') });
  const limit = el('p', 'settings-hint', { 'data-role': 'model-cache-limit', hidden: true });
  const button = el('button', 'tool-btn', { type: 'button', 'data-action': 'model-cache-clear', disabled: true }, el('span', 'mdi mdi-delete-sweep-outline'), el('span', '', { text: t('Zwischenspeicher leeren') }));
  let seq = 0;

  const show = (u) => {
    if (!u?.enabled) {
      state.textContent = u?.reason === 'noParserSum'
        ? t('Der Zwischenspeicher ist aus, weil die Fassung des Programms nicht ermittelt werden konnte.')
        : t('Der Zwischenspeicher ist ausgeschaltet.');
      limit.hidden = true;
      button.disabled = true;
      return;
    }
    state.textContent = u.files ? tn(u.files, '1 Datei, {size} belegt', '{n} Dateien, {size} belegt', { size: fmtSize(u.bytes) }) : t('Der Zwischenspeicher ist leer.');
    limit.textContent = t('Obergrenze: {size}; darüber wird das am längsten nicht benutzte Modell entfernt.', { size: fmtSize(u.maxBytes) });
    limit.hidden = false;
    button.disabled = !u.files;
  };
  const refresh = () => {
    const mine = ++seq;
    api().usage().then((u) => { if (mine === seq) show(u); }, () => {
      if (mine !== seq) return;
      state.textContent = t('Die Belegung des Zwischenspeichers konnte nicht ermittelt werden.');
      button.disabled = true;
    });
  };
  button.addEventListener('click', () => {
    button.disabled = true;
    ++seq;
    api().clear().then(() => refresh(), (e) => { ctx.setStatus?.(e?.message ?? String(e), true); refresh(); });
  });
  refresh();

  return el('section', 'settings-section settings-model-cache', { 'data-section': 'model-cache' },
    sectionHead('database-clock-outline', t('Zwischenspeicher'), button),
    el('div', 'project-setting', {},
      el('p', 'settings-hint', { text: t('Damit Geräte nach dem Start schneller öffnen, legt der Editor die abgeleiteten Applikationsmodelle auf der Platte ab – keine Projektdaten. Leeren macht nur das nächste Öffnen einmal langsamer.') }),
      state,
      limit));
}
