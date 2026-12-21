import { el, t, ask, locale, createAccordion, createSerialInput } from './bridge/editor-ui.mjs';
import { entryLabel, busLabel, externStateText, errorText, fieldErrors, maxApduFixedHint, maxApduPathTitle, apduSecureWarningText, apduSecureWarningTitle, apduSecureWarningIcon, serialCell, iaCellWarn, warnIcon, productText, productTitle, hardwareText, hardwareTitle, applicationInfo, firmwareInfo, deviceState, couplerKindText, typeText, couplerTypeText, domainText, mediumText, fdskCopyHint, fdskText, serialEts, noSerial } from './labels.js';
import { iaParts, busMedium, entryWarnings, PLACE_CODES } from './plant-model.js';
import { createIaNumber, iaNumberValid, iaNumberError } from './ia-number.js';
import { serialHex, fdskHex, serialFormatHint, fdskFormatHint } from './identity-fields.js';
import { createBackboneKeySection } from './backbone-key.js';

const SECURE_FAMILIES = { 3: 'Device Management', 4: 'Tunnelling', 5: 'Routing' };

const led = (on, kind, text) => el('span', `virtual-badge${on ? ` is-on is-${kind}` : ''}`, {}, el('span', 'virtual-led'), el('span', '', { text }));

function productName(entry, products) {
  if (!entry.product || entry.productMissing || entry.productName === undefined) return productText(entry, products);
  return entry.productName ?? typeText(entry.type);
}

function section(title, rows) {
  const dl = el('dl', 'details-list');
  for (const [k, v] of rows) {
    if (v === undefined || v === null || v === '') continue;
    dl.append(el('dt', '', { text: k }), el('dd', '', {}, v instanceof Node ? v : document.createTextNode(String(v))));
  }
  return dl.children.length ? el('section', 'details-section', {}, el('h3', '', { text: title }), dl) : null;
}

const OPEN_KEY = 'openknx.virtual.props';
const savedOpen = () => { try { return localStorage.getItem(OPEN_KEY) !== '0'; } catch { return true; } };

function editField({ value, placeholder = '', label, readonly = false, title, commit, onClear = null, clearTitle, spin = null, mono = false, serial = false }) {
  const num = spin ? createIaNumber({ prefix: spin.prefix, value, label, placeholder, readonly, title, onStep: () => { tried = null; submit(); } }) : null;
  const sn = !num && serial ? createSerialInput({ value, inputClass: 'project-input virtual-prop-input', ariaLabel: label, fitWidth: false }) : null;
  if (sn) sn.element.dataset.prop = label;
  const input = num ? num.input : sn ? sn.element : el('input', 'project-input virtual-prop-input', { type: 'text', value, placeholder, spellcheck: 'false', autocomplete: 'off', 'aria-label': label, 'data-prop': label });
  if (readonly && !num) { input.readOnly = true; if (title) input.title = title; }
  if (mono) input.classList.add('virtual-fdsk');
  const error = el('div', 'form-error virtual-prop-error', { role: 'alert', hidden: true });
  let base = value;
  let busy = false;
  let tried = null;
  const show = (msg) => { error.textContent = msg; error.hidden = !msg; if (num) num.invalid(!!msg); else input.classList.toggle('is-invalid', !!msg); };
  const submit = async () => {
    const text = input.value.trim();
    if (readonly || busy || text === base || text === tried) return;
    busy = true;
    try { await commit(text); base = text; tried = null; show(''); } catch (err) {
      tried = text;
      const errors = fieldErrors(err);
      show(errors.length ? errors.map((x) => x.text).join('; ') : errorText(err));
    } finally { busy = false; }
  };
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); tried = null; submit(); } else if (ev.key === 'Escape') { input.value = base; tried = null; show(''); }
  });
  input.addEventListener('input', () => { tried = null; if (!sn) input.classList.remove('is-invalid'); });
  input.addEventListener('blur', () => { submit(); });
  let box = num ? num.element : input;
  if (onClear && !readonly) {
    const text = clearTitle ?? t('Auf Standard zurücksetzen');
    const clear = el('button', 'project-clear', { type: 'button', tabindex: '-1', title: text, 'aria-label': text, 'data-clear': label }, el('span', 'mdi mdi-close', { 'aria-hidden': 'true' }));
    clear.addEventListener('mousedown', (ev) => ev.preventDefault());
    clear.addEventListener('click', async () => {
      try { await onClear(); tried = null; show(''); } catch (err) {
        const errors = fieldErrors(err);
        show(errors.length ? errors.map((x) => x.text).join('; ') : errorText(err));
      }
    });
    input.classList.add('has-clear');
    box = el('div', 'project-field has-clear', {}, input, clear);
  }
  return { element: el('div', 'virtual-prop-edit', {}, box, error), input };
}

export function createDeviceProps({ store, api = null, actions = null }) {
  const body = el('div', 'props-body virtual-props-body');
  const element = el('aside', 'props virtual-props', { 'aria-label': t('Eigenschaften') },
    el('section', 'acc-section', { 'data-section': 'props', 'data-open': '' },
      el('header', 'props-head acc-head', {}, el('button', 'acc-toggle', { type: 'button' }, el('span', 'mdi mdi-file-document-outline', { 'aria-hidden': 'true' }), el('span', 'props-title', { text: t('Eigenschaften') })),
        el('button', 'props-collapse', { type: 'button', 'data-action': 'props-close', title: t('Ausblenden'), 'aria-label': t('Ausblenden') }, el('span', 'mdi mdi-chevron-right'))),
      el('div', 'acc-body', {},
        el('nav', 'props-tabs', { role: 'tablist' }, el('button', 'active', { type: 'button', role: 'tab', 'aria-selected': 'true', 'data-ptab': 'props' }, el('span', 'mdi mdi-cog-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Einstellungen') }))),
        body)));
  const accordion = createAccordion(element);
  const rail = el('div', 'props-rail', { 'data-props-rail': '' },
    el('div', 'props-rail-row', {}, el('button', 'props-collapse', { type: 'button', 'data-action': 'props-open', title: t('Eigenschaften einblenden'), 'aria-label': t('Eigenschaften einblenden') }, el('span', 'mdi mdi-chevron-left'))),
    el('button', 'props-rail-item is-active', { type: 'button', 'data-action': 'props-open-rail', title: t('Eigenschaften'), 'aria-label': t('Eigenschaften') }, el('span', 'mdi mdi-file-document-outline')));
  let open = savedOpen();
  const setOpen = (on, { save = true } = {}) => {
    open = !!on;
    element.hidden = !open;
    rail.hidden = open;
    if (save) { try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { } }
  };
  let editing = null;
  setOpen(open, { save: false });
  element.querySelector('[data-action="props-close"]').addEventListener('click', () => setOpen(false));
  rail.querySelector('[data-action="props-open"]').addEventListener('click', () => setOpen(true));
  rail.querySelector('[data-action="props-open-rail"]').addEventListener('click', () => setOpen(true));

  function iaField(e, placeWarns = []) {
    const parts = iaParts(e);
    const f = editField({
      value: parts.number, placeholder: e.factory ? '–' : '', label: t('Physikalische Adresse'), readonly: parts.locked,
      title: parts.locked ? t('Die Adresse eines Kopplers oder Routers ergibt sich aus seiner Lage und lässt sich nicht ändern.') : undefined,
      spin: { prefix: parts.prefix },
      commit: async (text) => {
        if (!iaNumberValid(text)) throw new Error(iaNumberError());
        const d = await api.changeIa(e.key, `${parts.prefix}.${Number(text)}`);
        store.apply(d);
        await store.reload();
      },
    });
    return placeWarns.length ? el('span', 'virtual-prop-with-warn virtual-ia-warn', {}, f.element, warnIcon(placeWarns)) : f.element;
  }

  function serialField(e) {
    return editField({
      value: serialEts(e.serial), label: t('Seriennummer'), serial: true,
      commit: async (text) => {
        const hex = serialHex(text);
        if (!hex) throw new Error(serialFormatHint());
        if (hex === e.serial) return;
        store.rekey(e.key, await api.changeSerial(e.key, hex));
        await store.reload();
      },
    }).element;
  }

  function fdskField(e) {
    return editField({
      value: fdskText(e.fdsk), label: t('FDSK'), mono: true, placeholder: t('leer: aus der Seriennummer abgeleitet'),
      onClear: e.fdskDerived === false ? async () => { store.apply(await api.changeFdsk(e.key, null)); } : null,
      clearTitle: t('Auf den aus der Seriennummer abgeleiteten FDSK zurücksetzen'),
      commit: async (text) => {
        const hex = text === '' ? null : fdskHex(text);
        if (text !== '' && !hex) throw new Error(fdskFormatHint());
        if (hex === e.fdsk) return;
        store.apply(await api.changeFdsk(e.key, hex));
      },
    }).element;
  }

  function apduField(e) {
    const max = e.maxApduMax;
    const fixed = !(max > 15);
    const own = !fixed && e.maxApduSet !== null && e.maxApduSet !== undefined;
    const f = editField({
      value: fixed ? String(e.maxApdu) : (e.maxApduSet === null || e.maxApduSet === undefined ? '' : String(e.maxApduSet)),
      placeholder: t('Standard ({max})', { max }), label: t('APDU'), readonly: fixed, title: fixed ? maxApduFixedHint() : undefined,
      onClear: own ? async () => { store.apply(await api.changeMaxApdu(e.key, { maxApdu: null })); } : null,
      commit: async (text) => {
        const n = text === '' ? null : /^\d+$/.test(text) ? Number(text) : NaN;
        if (n !== null && (Number.isNaN(n) || n < 15 || n > max)) throw new Error(t('Die APDU muss eine ganze Zahl von 15 bis {max} sein (leer = Standard).', { max }));
        store.apply(await api.changeMaxApdu(e.key, { maxApdu: n }));
      },
    });
    return f.element;
  }

  function productCell(e) {
    return el('span', e.productMissing ? 'virtual-product-missing' : '', { text: productName(e, store.state.products), title: productTitle(e) });
  }

  function firmwareCell(e) {
    const f = firmwareInfo(e);
    return el('span', f.warn ? 'virtual-app-warn' : '', { text: f.text, title: f.title, 'data-firmware': '', ...(f.warn ? { 'data-firmware-warn': '' } : {}) });
  }

  function applicationCell(e) {
    const a = applicationInfo(e);
    return el('span', a.warn ? 'virtual-app-warn' : '', { text: a.text, title: a.title, ...(a.warn ? { 'data-app-warn': '' } : {}) });
  }

  function certificateCell(e) {
    const text = el('span', 'virtual-cert', { text: e.certificate, 'data-certificate': '' });
    if (!actions) return text;
    const btn = el('button', 'tool-btn icon-only', { type: 'button', 'data-action': 'copy-fdsk', title: fdskCopyHint(), 'aria-label': t('FDSK kopieren') }, el('span', 'mdi mdi-content-copy', { 'aria-hidden': 'true' }));
    btn.addEventListener('click', () => { actions.run('copyFdsk', e.key); });
    return el('span', 'virtual-prop-copy', {}, text, btn);
  }

  function secureRows(e) {
    const s = e.secureState;
    if (!s) return [];
    const f = s.failures ?? {};
    const rows = [
      [t('Security Mode'), el('span', '', { text: s.securityMode ? t('an') : t('aus'), 'data-secure-mode': s.securityMode ? 'on' : 'off' })],
      [t('Tool Key'), el('span', '', { text: s.toolKey === 'fdsk' ? t('FDSK (Werkszustand)') : t('gesetzt'), 'data-tool-key': s.toolKey })],
      [t('Sequenznummer (Senden)'), String(s.seqSend ?? 0)],
      [t('Fehlerzähler'), el('span', '', { text: t('Sequenz {seq} · Krypto {crypto} · Zugriff {access}', { seq: f.seq ?? 0, crypto: f.crypto ?? 0, access: f.access ?? 0 }), title: t('Abgewiesene Telegramme: Sequenznummer zu alt, Prüfung bzw. Entschlüsselung fehlgeschlagen, Zugriff nicht erlaubt') })],
    ];
    if (s.ip) {
      const families = (s.ip.securedFamilies ?? []).map((n) => SECURE_FAMILIES[n] ?? `0${n}h`);
      rows.push([t('Gesicherte Dienste (IP Secure)'), families.length ? families.join(', ') : s.ip.factoryNew ? t('keine (Werkszustand)') : t('keine')]);
    }
    if (s.proxy) {
      const route = (list) => (list ?? []).map((v, i) => `${i === 0 ? t('zur Primärseite') : t('zur Sekundärseite')} ${v === 'block' ? t('gesperrt') : t('nach Regel')}`).join(', ');
      rows.push([t('Einzeltelegramme (Proxy)'), route(s.proxy.ptp)], [t('Broadcasts (Proxy)'), route(s.proxy.bc)], [t('Proxy-Gruppenschlüssel'), String(s.proxy.groups ?? 0)]);
    }
    return rows;
  }

  function mediumRows(e) {
    const rows = [];
    if (e.domain) rows.push([t('Domänenadresse'), domainText(e.domain)]);
    if (e.retransmitter !== null && e.retransmitter !== undefined) rows.push([t('RF-Weiterleitung'), el('span', '', { text: e.retransmitter ? t('Retransmitter') : t('aus'), 'data-retransmitter': e.retransmitter ? 'on' : 'off' })]);
    if (e.unidirectional !== null && e.unidirectional !== undefined) rows.push([t('Richtung'), e.unidirectional ? t('im Betrieb nur senden (unidirektional)') : t('senden und empfangen (bidirektional)')]);
    if (e.couplerType) rows.push([t('Kopplertyp'), couplerTypeText(e.couplerType)]);
    return rows;
  }

  function apduPathCell(e) {
    const value = el('span', '', { text: String(e.maxApduPath ?? e.maxApdu), title: maxApduPathTitle(e) });
    return e.apduSecureWarning ? el('span', 'virtual-prop-with-warn virtual-ia-warn', { 'data-apdu-warning': '' }, value, apduSecureWarningIcon(e.apduSecureWarning)) : value;
  }

  const FAULT_LIMITS = { from: [1, 65535], count: [1, 255], disconnectAfter: [0, 65535], replyDelayMs: [1, 60000] };
  function faultsSection(e) {
    if (!api || e.faults === undefined) return null;
    const cur = e.faults ?? {};
    const st = {
      swallow: !!cur.swallow, from: String(cur.swallow?.from ?? 1), count: String(cur.swallow?.count ?? 4),
      disc: cur.disconnectAfter !== undefined && cur.disconnectAfter !== null, disconnectAfter: String(cur.disconnectAfter ?? 5),
      delay: cur.replyDelayMs !== undefined && cur.replyDelayMs !== null, replyDelayMs: String(cur.replyDelayMs ?? 500),
    };
    const active = st.swallow || st.disc || st.delay;
    const error = el('div', 'form-error virtual-prop-error', { role: 'alert', hidden: true, 'data-faults-error': '' });
    const rangeText = (key) => t('Ganze Zahl von {min} bis {max}', { min: FAULT_LIMITS[key][0], max: FAULT_LIMITS[key][1] });
    const showError = (msg) => { error.textContent = msg; error.hidden = !msg; };
    let busy = false;
    const boxes = [];
    const send = async (over = {}) => {
      const cand = { ...st, ...over };
      const faults = {};
      const num = (key) => {
        const text = String(cand[key]).trim();
        const n = /^\d+$/.test(text) ? Number(text) : NaN;
        if (Number.isNaN(n) || n < FAULT_LIMITS[key][0] || n > FAULT_LIMITS[key][1]) throw new Error(rangeText(key));
        return n;
      };
      try {
        if (cand.swallow) faults.swallow = { from: num('from'), count: num('count') };
        if (cand.disc) faults.disconnectAfter = num('disconnectAfter');
        if (cand.delay) faults.replyDelayMs = num('replyDelayMs');
      } catch (err) { showError(err.message); return false; }
      busy = true;
      for (const b of boxes) b.disabled = true;
      try { store.apply(await api.changeFaults(e.key, Object.keys(faults).length ? faults : null)); Object.assign(st, over); showError(''); return true; } catch (err) {
        const errors = fieldErrors(err);
        showError(errors.length ? errors.map((x) => x.text).join('; ') : errorText(err));
        return false;
      } finally { busy = false; for (const b of boxes) b.disabled = false; }
    };
    const inputs = [];
    const numberField = (key, label, unit) => {
      const input = el('input', 'project-input virtual-prop-input virtual-fault-input', { type: 'text', inputmode: 'numeric', value: st[key], spellcheck: 'false', autocomplete: 'off', 'aria-label': label, 'data-fault': key });
      let base = st[key];
      const submit = async () => {
        if (busy || input.value.trim() === base) return;
        const text = input.value.trim();
        if (await send({ [key]: text })) base = text; else input.classList.add('is-invalid');
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); submit(); } else if (ev.key === 'Escape') { input.value = base; input.classList.remove('is-invalid'); showError(''); }
      });
      input.addEventListener('input', () => input.classList.remove('is-invalid'));
      input.addEventListener('blur', () => { submit(); });
      inputs.push([key, input]);
      return el('label', 'virtual-fault-value', {}, el('span', 'muted', { text: unit }), input);
    };
    const check = (flag, label, tip, ...fields) => {
      const box = el('input', 'ui-checkbox', { type: 'checkbox', checked: st[flag], 'aria-label': label, 'data-fault-on': flag });
      boxes.push(box);
      const group = fields.map(([key]) => key);
      const sync = () => { for (const [key, input] of inputs) if (group.includes(key)) input.disabled = !box.checked; };
      box.addEventListener('change', async () => {
        const want = box.checked;
        sync();
        if (!(await send({ [flag]: want }))) { box.checked = !want; sync(); }
      });
      const row = el('div', 'virtual-fault-row', { title: tip }, el('label', 'virtual-prop-check', {}, box, el('span', '', { text: label })), ...fields.map(([, node]) => node));
      sync();
      return row;
    };
    const fieldOf = (key, label, unit) => [key, numberField(key, label, unit)];
    const rows = [
      check('swallow', t('Antworten verschlucken'), t('Ab dem n-ten schreibenden Speicherrahmen (A_Memory_Write, A_MemoryExtended_Write, A_UserMemory_Write) gehen für k Sendungen Quittung (T_ACK) und Antwort verloren; Wiederholungen zählen mit (k = 4 lässt einen Client mit 3 Wiederholungen aufgeben, k = 2 erzwingt nur Wiederholungen). Das Gerät verarbeitet die Rahmen trotzdem.'),
        fieldOf('from', t('ab Telegramm'), t('ab Telegramm')), fieldOf('count', t('Anzahl'), t('Anzahl'))),
      check('disc', t('Verbindung trennen'), t('Nach n angenommenen Datenrahmen sendet das Gerät beim nächsten ein T_Disconnect und beendet die Verbindung, ohne den Rahmen zu quittieren. Wirkt nur einmal; erneutes Setzen (Haken aus und an oder Wert übernehmen) und der Neustart der Anlage machen sie wieder scharf.'),
        fieldOf('disconnectAfter', t('nach Telegrammen'), t('nach Telegrammen'))),
      check('delay', t('Antworten verzögern'), t('Jede Antwort des Geräts und jede Wiederholung geht um diese Zeit später hinaus; das T_ACK auf den Rahmen des Absenders bleibt unverzögert.'),
        fieldOf('replyDelayMs', t('Verzögerung in ms'), t('ms'))),
    ];
    const dl = el('dl', 'details-list');
    for (const row of rows) dl.append(el('dd', 'virtual-fault-dd', {}, row));
    const head = el('h3', '', {}, el('span', '', { text: t('Störungen') }));
    if (active) head.append(el('span', 'virtual-ia-warn', { 'data-faults-active': '', title: t('Am Gerät ist eine Störung eingeschaltet') }, el('span', 'mdi mdi-alert-outline virtual-ia-warn-icon', { 'aria-hidden': 'true' }), el('span', '', { text: t('aktiv') })));
    return el('section', `details-section${active ? ' has-faults' : ''}`, { 'data-section': 'faults' }, head, dl, error);
  }

  function deviceBody(e) {
    const warns = entryWarnings(store.state, e);
    const placeWarns = warns.filter((w) => PLACE_CODES.has(w.code));
    const headWarns = warns.filter((w) => !PLACE_CODES.has(w.code));
    const state = deviceState(e);
    return [
      el('div', 'details-head', {}, headWarns.length ? el('h2', 'virtual-ia-warn', {}, el('span', '', { text: entryLabel(e) }), warnIcon(headWarns)) : el('h2', '', { text: entryLabel(e) }), el('div', 'muted', { text: e.kind === 'coupler' ? couplerKindText(e.couplerKind) : t('Endgerät') })),
      section(t('Gerät'), [
        [t('Produkt'), productCell(e)],
        [t('Bestellnummer'), e.productMissing ? '' : e.productOrder], [t('Hardware'), el('span', '', { text: hardwareText(e), title: hardwareTitle(e) })],
        [t('Firmware'), firmwareCell(e)], [t('Applikation'), applicationCell(e)], [t('Maske'), e.mask],
      ]),
      section(t('Adresse'), [
        [t('Physikalische Adresse'), api ? iaField(e, placeWarns) : iaCellWarn(e, placeWarns)], [t('Linie'), e.segment ? `${e.line} #${e.segment}` : e.line], [t('Seriennummer'), api && !noSerial(e) ? serialField(e) : serialCell(e)],
        ...mediumRows(e),
      ]),
      e.certificate || e.secureState ? section(t('KNX Secure'), [
        ...(e.certificate ? [[t('FDSK'), api ? fdskField(e) : el('span', 'virtual-fdsk', { text: fdskText(e.fdsk), 'data-fdsk': '' })], [t('Gerätezertifikat'), certificateCell(e)]] : []),
        ...secureRows(e),
      ]) : null,
      section(t('Zustand'), [
        [t('Gerätestatus'), el('span', '', { text: state.text, title: state.title })],
        [t('Programmiermodus'), led(e.progMode, 'prog', e.progMode ? t('an') : t('aus'))], [t('Spannung'), led(e.powered, 'power', e.powered ? t('an') : t('aus'))],
      ]),
      section(t('APDU'), [
        [t('APDU'), api ? apduField(e) : e.maxApduMax > 15 ? String(e.maxApdu) : el('span', '', { text: String(e.maxApdu), title: maxApduFixedHint() })],
        [t('APDU bis Backbone'), apduPathCell(e)],
        ...(e.apduSecureWarning ? [[t('Hinweis'), el('span', 'virtual-ia-warn', { 'data-apdu-hint': '', title: apduSecureWarningTitle(e.apduSecureWarning) },
          el('span', 'mdi mdi-alert virtual-ia-warn-icon', { 'aria-hidden': 'true' }), el('span', '', { text: apduSecureWarningText() }))]] : []),
      ]),
      faultsSection(e),
    ].filter(Boolean);
  }

  let statsRun = 0;
  function telegramsSection(node) {
    if (!api) return null;
    const dl = el('dl', 'details-list');
    const sec = el('section', 'details-section', { 'data-section': 'telegrams' }, el('h3', '', { text: t('Telegramme') }), dl);
    const run = ++statsRun;
    const fill = (r) => {
      const rows = [];
      if (store.state.connection !== 'open') rows.push([t('Verbindung'), store.state.connection === 'closed' ? t('Getrennt') : t('Verbindung unterbrochen, verbinde erneut …')]);
      if (r) {
        rows.push([t('Beobachtet'), r.total.toLocaleString(locale())], [t('Im Puffer'), t('{n} von {max}', { n: (r.total - r.discarded).toLocaleString(locale()), max: r.size.toLocaleString(locale()) })]);
        if (r.discarded > 0) rows.push([t('Aus dem Puffer gefallen'), r.discarded.toLocaleString(locale())]);
      }
      dl.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', '', { text: k }), el('dd', '', { text: v })]));
    };
    fill(null);
    api.telegrams({ line: node.kind === 'bus' ? [node.bus.id] : null, limit: 1 }).then((r) => { if (run === statsRun) fill(r); }).catch(() => {});
    return sec;
  }

  function couplingSection() {
    if (!api) return null;
    const on = store.state.coupling?.sendLimit !== false;
    const hintText = t('Spezifikationskonform (KNXnet/IP-Routing): höchstens ein Rahmen alle 20 ms zum echten Netz. Ausgeschaltet sendet Virtual ohne festen Mindestabstand; ROUTING_BUSY und ROUTING_LOST_MESSAGE der Gegenseite pausieren das Senden weiterhin. Gilt für diese Anlage und bleibt in der Anlagendatei gespeichert.');
    const box = el('input', 'ui-checkbox', { type: 'checkbox', checked: on, 'data-prop': 'sendLimit', 'aria-label': t('Sendegrenze') });
    const error = el('div', 'form-error virtual-prop-error', { role: 'alert', hidden: true });
    box.addEventListener('change', async () => {
      const want = box.checked;
      error.hidden = true;
      box.disabled = true;
      try {
        const r = await api.setSendLimit(want);
        if (store.state.coupling) store.state.coupling.sendLimit = r.sendLimit;
      } catch (err) {
        box.checked = !want;
        error.textContent = errorText(err);
        error.hidden = false;
      } finally { box.disabled = false; }
    });
    const label = el('label', 'virtual-prop-check', { title: hintText }, box, el('span', '', { text: t('Höchstens 50 Rahmen je Sekunde zum echten Netz') }));
    return section(t('Kopplung'), [[t('Sendegrenze'), el('span', '', {}, label, error)]]);
  }

  function externSection(node) {
    const bus = node.bus;
    if (!api || !bus || bus.kind === 'backbone' || busMedium(bus) !== 'TP') return null;
    const ep = (store.state.externPorts ?? []).find((x) => x.bus === bus.id);
    const error = el('div', 'form-error virtual-prop-error', { role: 'alert', hidden: true });
    const fail = (err) => { const e = fieldErrors(err); error.textContent = e.length ? e.map((x) => x.text).join('; ') : errorText(err); error.hidden = false; };
    const run = async (btn, fn) => {
      error.hidden = true; btn.disabled = true;
      try { await fn(); } catch (err) { fail(err); } finally { btn.disabled = false; }
    };
    const button = (name, text, fn, title) => {
      const b = el('button', 'msg-btn', { type: 'button', 'data-action': name, text, ...(title ? { title } : {}) });
      b.addEventListener('click', () => run(b, fn));
      return b;
    };
    if (!ep) {
      const hint = el('span', 'muted', { text: t('Die Linie nimmt keine externen Programme an.') });
      const setup = button('extern-setup', t('Einrichten'), async () => {
        const { suggest } = await api.externPorts();
        store.applyExternPort(await api.setExternPort(bus.id, { port: suggest, active: true }));
      }, t('Einen Port auf 127.0.0.1 öffnen: externe Programme mit KNX-Stack verbinden sich damit als Teilnehmer dieser Linie'));
      return section(t('Externer Zugang'), [[t('Zustand'), el('span', '', {}, hint)], ['', el('span', '', {}, el('div', 'virtual-extern-actions', {}, setup), error)]]);
    }
    const box = el('input', 'ui-checkbox', { type: 'checkbox', checked: ep.active, 'data-prop': 'externActive', 'aria-label': t('Aktiv') });
    box.addEventListener('change', () => run(box, async () => {
      const want = box.checked;
      try { store.applyExternPort(await api.setExternPort(bus.id, { active: want })); } catch (err) { box.checked = !want; throw err; }
    }));
    const portField = editField({
      value: String(ep.port), label: t('Port'),
      commit: async (text) => {
        if (!/^[0-9]+$/.test(text) || Number(text) < 1 || Number(text) > 65535) throw new Error(t('Der Port muss eine ganze Zahl von 1 bis 65535 sein'));
        store.applyExternPort(await api.setExternPort(bus.id, { port: Number(text) }));
      },
    });
    const st = externStateText(ep);
    const remove = button('extern-remove', t('Entfernen'), async () => {
      if (ep.connections.length && !(await ask(t('Den externen Zugang von {line} entfernen? {n} offene Verbindungen werden getrennt.', { line: busLabel(bus), n: ep.connections.length }), { title: t('Externen Zugang entfernen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] }))) return;
      await api.removeExternPort(bus.id);
      store.applyExternPort(null, bus.id);
    }, t('Den externen Zugang dieser Linie entfernen: der Port wird geschlossen'));
    const time = (ms) => new Date(ms).toLocaleTimeString(locale());
    const conns = ep.connections.length
      ? ep.connections.flatMap((c) => [[c.name || c.remote, el('span', 'virtual-extern-conn', { 'data-extern-conn': String(c.id), text: [c.remote, `${t('seit')} ${time(c.since)}`, `${t('Telegramme')}: rx ${c.counters?.rx ?? 0}, tx ${c.counters?.tx ?? 0}${c.counters?.dropped > 0 ? `, ${t('verworfen')} ${c.counters.dropped}` : ''}`].join('\n') })]])
      : [[t('Verbindungen'), el('span', 'muted', { text: t('Keine Verbindung') })]];
    return el('div', 'virtual-extern', { 'data-section': 'extern' },
      section(t('Externer Zugang'), [
        [t('Aktiv'), el('label', 'virtual-prop-check', {}, box)],
        [t('Port'), portField.element],
        [t('Zustand'), el('span', 'virtual-extern-state', { text: st.text, 'data-extern-state': ep.error ?? (st.ok ? 'open' : 'off') })],
        ['', el('span', '', {}, el('div', 'virtual-extern-actions', {}, remove), error)],
      ]),
      section(t('Verbindungen'), conns));
  }

  function nodeBody(node, count) {
    if (!node) return [el('div', 'props-empty', { text: t('Kein Gerät gewählt') })];
    return [
      el('div', 'details-head', {}, el('h2', '', { text: node.label }), el('div', 'muted', { text: node.kind === 'plant' ? t('Anlage') : t('Linie') })),
      section(node.kind === 'plant' ? t('Anlage') : t('Linie'), [
        ...(node.kind === 'bus' ? [[t('Medium'), mediumText(busMedium(node.bus))], ...(node.bus?.domain ? [[t('Domänenadresse'), domainText(node.bus.domain)]] : [])] : []),
        [t('Geräte'), String(count ?? 0)],
      ]),
      node.kind === 'plant' ? couplingSection() : null,
      node.kind === 'bus' ? externSection(node) : null,
      node.kind === 'bus' && node.bus?.kind === 'backbone' ? createBackboneKeySection({ store, api }) : null,
      telegramsSection(node),
    ].filter(Boolean);
  }

  return {
    element, rail,
    isOpen: () => open,
    setOpen,
    update({ entry = null, node = null, count = 0 } = {}) {
      if (entry && editing === entry.key && body.contains(document.activeElement) && document.activeElement.classList?.contains('virtual-prop-input') && !document.activeElement.readOnly) return;
      if (!entry && node && editing === `node:${node.key}` && body.contains(document.activeElement) && document.activeElement.classList?.contains('virtual-prop-input') && !document.activeElement.readOnly) return;
      editing = entry ? entry.key : node ? `node:${node.key}` : null;
      body.replaceChildren(...(entry ? deviceBody(entry) : nodeBody(node, count)));
    },
    destroy() { accordion.destroy(); element.remove(); rail.remove(); },
  };
}
