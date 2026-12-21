import { el } from '../../shared/ui/dom.js';
import { createDiagnosticsView } from '../../editor/ui/diagnostics-view.js';
import { monitorNames } from '../../editor/core/group-monitor.js';
import { busmonTelegram } from '../../editor/core/busmonitor.js';
import { sample, frame, row } from './helfer.js';

export const SECTIONS_DIAGNOSE = [
  { name: 'diagnostics-view', bereich: 'diagnose', doku: 'diagnose/gruppenmonitor.md', title: 'Diagnose – Gruppenmonitor, Busmonitor, Linien-Scan (nur Editor)', css: 'src/shared/design/components/diagnostics-view.css', api: 'diagnostics-view.js: createDiagnosticsView(ctx) → { render(host), props(tab), … } · shell.js: Route #/diagnostics[/<bereich>] · api.diagnostics.monitor / .busmonitor (src/editor/server/knxip/bus.js)',
    intro: 'Eigene Ansicht hinter dem Reiter „Diagnose“ (nur Editor): links das Seitenmenü, rechts Werkzeugleiste (Start/Stopp, Leeren, Projekt für Namen und Datentypen, Filter, Verbindungszustand), Telegrammtabelle wie der Gruppenmonitor der ETS6 (gesendete Telegramme „zum Bus“ abgesetzt) und oben der Sende-Bereich als Liste (je Zeile Gruppenadresse, Datenpunkttyp, Senden (Wert mit Einheit im Rahmen, dahinter der Senden-Knopf; bei 1.x die Wertknöpfe, bei Datentypen mit direkten Werten ein ▾ am Stift), Empfangen (mit dem Lesen-Knopf dahinter), Reihen „+“ und Minus rechtsbündig; Zeilen per „+“ einfügen). Ohne Projekt nur Rohdaten. Dazu der Busmonitor (Menü links): alle Rahmen des Busses inkl. Bestätigungen ACK/NAK/BUSY und Fehlerflags, ohne Sende-Bereich.',
    build(body) {
      const status = { running: true, connected: true, connection: { key: 'tunnel:10.13.4.22:3671', kind: 'tunnel', name: 'OpenKNX: IP-Router (Dev)', ia: '1.0.240' }, error: null };
      const tg = (id, dir, service, src, dst, data, small = false) => ({ id, time: '2026-10-22T14:22:1' + id + '.490Z', dir, kind: dir === 'out' ? 'con' : 'ind', src, dst, group: true,
        prio: 'low', hops: 6, repeat: false, service, apci: service === 'read' ? 0 : service === 'response' ? 0x40 : 0x80, data, small, raw: '' });
      const telegrams = [tg(1, 'in', 'write', 0x100b, 0x711f, [0x0c, 0xe1]), tg(2, 'in', 'read', 0x10d3, 0x103d, []), tg(3, 'in', 'response', 0x10e8, 0x103d, [1], true),
        tg(4, 'out', 'write', 0x10f0, 0x0101, [1], true), tg(5, 'in', 'write', 0x10fc, 0x70c7, [0x45, 0x63, 0x20, 0x00])];
      const project = { groupAddresses: { style: 'ThreeLevel', mains: [{ address: 0, middles: [{ address: 1, addresses: [{ address: 1, name: 'Licht Küche', dpt: 'DPST-1-1' }] }] },
        { address: 2, middles: [{ address: 0, addresses: [{ address: 61, name: 'Fenster Bad', dpt: 'DPST-1-19' }] }] },
        { address: 14, middles: [{ address: 0, addresses: [{ address: 199, name: 'Zähler Takt', dpt: null }] }, { address: 1, addresses: [{ address: 31, name: 'Temperatur Wohnen', dpt: 'DPST-9-1' }] }] }] },
        devices: [{ address: '1.0.11', name: 'Wetterstation' }, { address: '1.0.240', name: 'OpenKNX: IP-Router (Dev)' }] };
      const memStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, x) => m.set(k, String(x)), removeItem: (k) => m.delete(k) }; };
      const seedMonitor = (v, id, list, lastId, state = status) => { const m = v.core.get(id); m.status = state; m.lastId = lastId; for (const x of list) m.telegrams.push(x); };
      const view = (seed, withProject, state = status) => {
        const host = el('section', 'diag-host');
        const api = { status: async () => ({ ...state, lastId: 5, telegrams: [] }), start: async () => state, stop: async () => state, clear: async () => state, send: async () => ({ ok: true }) };
        const v = createDiagnosticsView({ config: { api: { diagnostics: { monitor: api }, projects: { get: async () => project } } }, renderProps() {}, setStatus() {},
          monitorProjects: () => (withProject ? [{ id: 'p', name: 'Wohnhaus' }] : []), activeProjectId: () => 'p' }, { storage: memStorage() });
        seedMonitor(v, 'group', telegrams, 5, state);
        Object.assign(v.state, { ...seed }, withProject ? { project: 'p', projectChosen: true } : { project: '' });
        if (withProject) v.state.names = monitorNames(project);
        v.render(host);
        host.querySelectorAll('[id]:not(.diag-ga):not(.diag-dpt)').forEach((x) => x.removeAttribute('id'));
        host.querySelectorAll('label[for]').forEach((x) => x.removeAttribute('for'));
        host.querySelectorAll('[data-section]').forEach((x) => x.removeAttribute('data-section'));
        return host;
      };
      const fcs = (b) => [...b, (~b.reduce((x, y) => x ^ y, 0)) & 0xff];
      const busEntry = (id, frame, st = 0) => ({ id, time: '2026-10-22T14:22:1' + id + '.490Z', dir: 'in', ...busmonTelegram(Uint8Array.from([0x2b, 0x07, 0x03, 0x01, st, 0x04, 0x02, 0x00, 0x10 + id, ...frame])) });
      const busTelegrams = [busEntry(1, fcs([0xbc, 0x10, 0x0b, 0x71, 0x1f, 0xe3, 0x00, 0x80, 0x0c, 0xe1])), busEntry(2, [0xcc]),
        busEntry(3, fcs([0xb4, 0x10, 0x0b, 0x11, 0x05, 0x61, 0x43, 0x00])), busEntry(4, [0x0c]), busEntry(5, fcs([0x9c, 0x10, 0x0b, 0x71, 0x1f, 0xe3, 0x00, 0x80, 0x0c, 0xe1]), 0x20),
        busEntry(6, [0xc0])];
      const busView = () => {
        const host = el('section', 'diag-host');
        const api = { status: async () => ({ ...status, mode: 'busmon', lastId: 6, telegrams: [] }), start: async () => status, stop: async () => status, clear: async () => status };
        const v = createDiagnosticsView({ config: { api: { diagnostics: { busmonitor: api, monitor: api }, projects: { get: async () => project } } }, renderProps() {}, setStatus() {},
          monitorProjects: () => [{ id: 'p', name: 'Wohnhaus' }], activeProjectId: () => 'p' }, { storage: memStorage() });
        v.switchArea('busmonitor');
        seedMonitor(v, 'busmon', busTelegrams, 6);
        Object.assign(v.state, { sel: 1, project: 'p', projectChosen: true, names: monitorNames(project) });
        v.render(host);
        host.querySelectorAll('[id]:not(.diag-ga):not(.diag-dpt)').forEach((x) => x.removeAttribute('id'));
        host.querySelectorAll('label[for]').forEach((x) => x.removeAttribute('for'));
        host.querySelectorAll('[data-section]').forEach((x) => x.removeAttribute('data-section'));
        return host;
      };
      const usbStatus = { ...status, connection: { key: 'usb:147b:5120:1', kind: 'usb', name: 'KNX-USB Interface', ia: '1.1.255', usb: { ia: 0x11ff, manufacturer: null, busConnected: false } } };
      const monBar = (ic, text, cls) => el('div', 'view-frame diag-frame', { style: 'width:760px;height:auto' },
        el('div', 'cat-toolbar', {},
          el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-play'), el('span', '', { text: 'Start' })),
          el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-delete-outline'), el('span', '', { text: 'Leeren' })),
          el('span', 'spacer'),
          el('div', 'search-box', {}, el('input', '', { type: 'text', placeholder: 'Suchen' })),
          el('span', 'diag-conn-host', {},
            el('div', 'ui-sel tool-select conn-sel monitor-conn-sel ' + cls, { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Schnittstelle' },
              el('span', 'ui-sel-body', {}, el('span', 'mdi conn-ic mdi-' + ic, { 'aria-hidden': 'true' }), el('span', 'ui-sel-text', { text }))))));
      body.append(row(
        sample('mit Projekt „Wohnhaus“: Namen, Datentypen, Werte; Telegramm 4 gesendet („zum Bus“), Telegramm 1 gewählt', frame('sg-fixed sg-flex', 'width:980px;height:300px', view({ sel: 1 }, true))),
        sample('ohne Projekt: Rohdaten', frame('sg-fixed sg-flex', 'width:980px;height:300px', view({}, false)))),
      row(sample('KNX-USB-Schnittstelle mit Einschränkungen: ein Hinweiskasten direkt über der Tabelle, je Hinweis eine Zeile (nur im laufenden Monitor)', frame('sg-fixed sg-flex', 'width:980px;height:360px', view({}, false, usbStatus)))),
      row(sample('Busmonitor: Rahmen 1 mit ACK, 3 mit NAK, 5 mit Paritätsfehler (rot), Rahmen 6 = BUSY; Rahmen 1 gewählt; Zeitstempel und Rahmen ausgeblendet', frame('sg-fixed sg-flex', 'width:980px;height:300px', busView()))),
      row(sample('Schnittstelle je Monitor (nur Editor, letztes Element der Leiste, 200 px, Höhe 24 px = Suchfeld): Automatisch verbunden (st-on, grün) · in Benutzung (st-busy, lan-pending, Akzentfarbe) · nicht verbunden (st-idle, grau) · gestört (st-err, rot) · eigene Wahl verbunden · eigene Wahl nicht verfügbar, Automatisch gilt (is-auto, kursiv) · keine Verbindung (is-none, auto-fix, grau-kursiv)', frame('sg-wide', '',
        ...[['lan-connect', 'Automatisch', 'st-on', false], ['lan-pending', 'Automatisch', 'st-busy', false], ['lan-connect', 'Automatisch', 'st-idle', false], ['lan-disconnect', 'Automatisch', 'st-err', false],
          ['lan-connect', 'OpenKNX: IP-Router (Dev)', 'st-on', false], ['lan-connect', 'OpenKNX: IP-Router (Dev)', 'st-on is-auto', true], ['auto-fix', 'Automatisch', 'is-none', true]].map(([ic, text, cls, bus]) => monBar(ic, text, cls, bus)))),
        sample('Menü im Gruppenmonitor: oben „Automatisch“, Schnittstelle im Busmonitor-Modus gesperrt „(Busmonitor)“ (is-disabled, Haken bleibt, Tooltip „Die Schnittstelle ist im Busmonitor-Modus.“), Routing nie gesperrt', frame('sg-wide sg-fixed', 'height:190px',
          el('div', 'tool-menu tool-menu-split', { role: 'menu', style: 'position:static;display:inline-block' },
            ...[['auto-fix', 'Automatisch', '', ''], ['lan-connect', 'OpenKNX: IP-Router (Dev) (Busmonitor)', 'is-disabled', 'Die Schnittstelle ist im Busmonitor-Modus.'], ['lan-connect', 'KNX-USB-Tunnel 192.168.1.20', '', ''], ['lan-connect', 'Routing 224.0.23.12', '', '']].map(([ic, text, cls, tip]) =>
              el('div', 'tool-menu-item ' + cls, { role: 'menuitemradio', title: tip }, el('span', 'tool-menu-check mdi' + (text.includes('(Busmonitor)') ? ' mdi-check' : '')), el('span', 'tool-menu-icon mdi mdi-' + ic), text))))),
        sample('Menü im Busmonitor: Tunnel eines Routers gesperrt „(Router – kein Busmonitor)“ (is-disabled, gedämpft, Tooltip „Ein Router unterstützt keinen Busmonitor.“), Interface und Routing wählbar', frame('sg-wide sg-fixed', 'height:170px',
          el('div', 'tool-menu tool-menu-split', { role: 'menu', style: 'position:static;display:inline-block' },
            ...[['auto-fix', 'Automatisch', ''], ['lan-connect', 'Enertex IP-Router (Router – kein Busmonitor)', 'is-disabled'], ['lan-connect', 'KNX-USB-Tunnel 192.168.1.20', ''], ['lan-connect', 'Routing 224.0.23.12', '']].map(([ic, text, cls]) =>
              el('div', 'tool-menu-item ' + cls, { role: 'menuitemradio', title: cls ? 'Ein Router unterstützt keinen Busmonitor.' : '' }, el('span', 'tool-menu-check mdi'), el('span', 'tool-menu-icon mdi mdi-' + ic), text)))))));
    } },

];
