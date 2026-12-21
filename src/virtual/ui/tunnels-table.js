import { el, t, createColumnTable } from './bridge/editor-ui.mjs';
import { wireRowSelect } from './row-select.js';

const led = (on, kind, text) => el('span', `virtual-badge${on ? ` is-on is-${kind}` : ''}`, {}, el('span', 'virtual-led'), el('span', '', { text }));

export function createTunnelsTable({ host, store, filter = () => true }) {
  const columns = [
    { key: 'name', title: t('Schnittstelle'), minWidth: 200, grow: 2 },
    { key: 'address', title: t('Adresse (IP:Port)'), sample: '255.255.255.255:65535' },
    { key: 'transport', title: t('Übertragung'), sample: 'UDP + TCP' },
    { key: 'ia', title: t('Tunneladresse'), sample: '14.1.255' },
    { key: 'state', title: t('Zustand'), sample: 'belegt' },
    { key: 'remote', title: t('Belegt von'), minWidth: 160, grow: 1 },
  ];
  const rows = () => store.state.interfaces.filter(filter).flatMap((i) => {
    const name = i.kind === 'central' ? t('Zentrale Schnittstelle') : i.kind === 'ipDevice' ? t('IP-Gerät {ia}', { ia: i.ia }) : i.kind === 'rfInterface' ? t('RF-Schnittstelle {ia}', { ia: i.ia }) : t('IP-Router {ia}', { ia: i.ia });
    const address = `${i.advertise ?? i.host}:${i.port}`;
    const transport = i.transport === 'udp+tcp' ? t('UDP + TCP') : t('UDP');
    return [
      ...i.slots.map((s) => ({ id: `${i.id}/${s.ia}`, name, address, transport, ia: s.ia, free: s.free, remote: s.remote })),
      ...i.mgmt.map((m) => ({ id: `${i.id}/mgmt${m.channel}`, name, address, transport, ia: '', free: false, remote: m.remote, mgmt: true })),
    ];
  });
  const table = createColumnTable(host, {
    storeKey: 'openknx.cols.virtual.tunnels', cls: 'data-table project-devices-table diag-table', columns, items: [], fitCells: true, onChange: () => table.update({ items: rows() }),
    row: (r) => ({
      tr: el('tr', '', { 'data-iface': r.id }),
      cells: { name: r.name, address: r.address, transport: r.transport, ia: r.mgmt ? t('Verwaltungsverbindung') : r.ia, state: r.mgmt ? led(true, 'busy', t('belegt')) : led(!r.free, 'busy', r.free ? t('frei') : t('belegt')), remote: r.remote ?? '' },
    }),
  });
  const sel = wireRowSelect(host, { rowSel: 'tbody tr[data-iface]' });
  return {
    setItems: () => table.setItems(rows()),
    count: () => store.state.interfaces.filter(filter).reduce((n, i) => n + i.slots.length, 0),
    rows,
    destroy: () => { sel.destroy(); table.destroy?.(); },
  };
}
