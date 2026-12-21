import { el, t, tn, uiLang, createReadonlyParams, createTableState, LOAD_DELAY_MS } from './bridge/editor-ui.mjs';
import { errorText, errorDetail } from './labels.js';

const LATER_MS = 120;

export function stateHint(r) {
  if (r.state === 'notLoaded') return { text: t('Das Gerät hat keine Applikation geladen – es gibt noch keine Parameter. Sie erscheinen, sobald die ETS das Gerät programmiert hat.'), kind: '' };
  if (r.state === 'noProduct') {
    const why = r.reason?.text ? ` ${t(r.reason.text, r.reason.params ?? undefined)}` : '';
    return { text: `${t('Zu diesem Gerät gibt es keine Produktdatei – ohne sie lassen sich die programmierten Parameter nicht deuten.')}${why}`, kind: 'is-warning' };
  }
  if (r.state === 'otherApp') {
    return { text: t('Im Gerät steckt die Applikation {device}, das Produkt dieses Geräts gehört aber zu {product}. Die Parameter werden nicht gezeigt, weil sie sonst falsch gedeutet würden.', { device: r.deviceApp?.text ?? '–', product: r.productApp?.text ?? '–' }), kind: 'is-warning' };
  }
  if (r.state === 'unsupported') return { text: t('Die Applikation dieses Geräts lässt sich bei dieser Maske nicht aus dem Gerätespeicher lesen.'), kind: 'is-warning' };
  return { text: '', kind: '' };
}

export function createParamsView({ host, api, store, serial, notify = null }) {
  let alive = true;
  let visible = false;
  let dirty = true;
  let rp = null;
  let shownModel = null;
  let seq = 0;
  let timer = null;
  let sig = signature();
  const loading = createTableState({ delay: LOAD_DELAY_MS });

  const body = el('div', 'virtual-params-body');
  const foot = el('div', 'virtual-params-foot', { 'data-params-foot': '', hidden: true });
  const element = el('div', 'virtual-params-view', {}, body, foot);
  host.append(element);

  function signature() {
    const e = store.entry(serial);
    return e ? [e.loaded, e.appId, e.product, e.application?.state, e.application?.key].join('|') : '';
  }

  function hint(text, kind = '', state = 'error') {
    rp?.destroy();
    rp = null;
    shownModel = null;
    foot.hidden = true;
    loading.sync({});
    body.replaceChildren(el('p', `empty-hint ${kind}`.trim(), { 'data-params-state': state, role: 'status', text }));
  }

  function failed(e) {
    if (notify) { notify.setStatus(errorDetail(e), true); hint('', '', 'error'); } else hint(errorText(e), 'is-error');
  }

  async function load() {
    const mine = ++seq;
    dirty = false;
    if (!rp) {
      body.replaceChildren(loading.node);
      loading.sync({ loading: true });
    }
    const lang = uiLang();
    let r;
    try { r = await api.deviceParams(serial, lang); } catch (e) { if (alive && mine === seq) failed(e); return; }
    if (!alive || mine !== seq) return;
    if (r.state !== 'ok') { const h = stateHint(r); hint(h.text, h.kind, r.state); return; }
    let model;
    try { model = await api.deviceModel(serial, lang); } catch (e) { if (alive && mine === seq) failed(e); return; }
    if (!alive || mine !== seq) return;
    if (rp && shownModel === model) rp.update({ values: r.values });
    else if (rp) {
      shownModel = model;
      rp.update({ model: model.model, values: r.values });
    } else {
      rp?.destroy();
      body.replaceChildren();
      shownModel = model;
      rp = createReadonlyParams(body, { model: model.model, values: r.values });
    }
    loading.sync({});
    foot.hidden = false;
    foot.textContent = `${tn(r.read, '1 Parameter gelesen', '{n} Parameter gelesen')} · ${t('{n} nicht lesbar', { n: r.unreadable })}`;
  }

  function later() {
    dirty = true;
    if (!visible || !alive) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (alive && visible && dirty) load(); }, LATER_MS);
  }

  const off = store.on((ev) => {
    if (!alive) return;
    if (ev.kind === 'tables' && ev.key === serial) later();
    else if (ev.kind === 'device' && ev.key === serial) { const s = signature(); if (s !== sig) { sig = s; later(); } } else if (ev.kind === 'load') { sig = signature(); later(); }
  });

  return {
    element,
    refresh() { dirty = true; return load(); },
    show() { visible = true; if (dirty) load(); },
    hide() { visible = false; clearTimeout(timer); timer = null; },
    destroy() {
      if (!alive) return;
      alive = false;
      clearTimeout(timer);
      loading.destroy();
      off();
      rp?.destroy();
      element.remove();
    },
  };
}
