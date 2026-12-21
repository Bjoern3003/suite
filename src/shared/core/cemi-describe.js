import { CEMI } from './cemi.js';
import { iaText } from './knxip.js';
import { busmonFromCemi } from './busmonitor.js';

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const gaText = (v) => `${(v >> 11) & 31}/${(v >> 8) & 7}/${v & 255}`;

export function describeCemi(cemi) {
  const b = Uint8Array.from(cemi ?? []);
  const code = b[0];
  const msg = code === CEMI.L_DATA_REQ ? 'req' : code === CEMI.L_DATA_IND ? 'ind' : code === CEMI.L_DATA_CON ? 'con' : `0x${(code ?? 0).toString(16).padStart(2, '0')}`;
  const out = { msg, src: '-', dst: '-', service: '-', transport: '-', hex: hex(b) };
  if (![CEMI.L_DATA_REQ, CEMI.L_DATA_IND, CEMI.L_DATA_CON].includes(code)) return out;
  if (code === CEMI.L_DATA_CON && b.length > 2 + b[1]) out.msg = (b[2 + b[1]] & 1) === 1 ? 'con:error' : 'con:ok';
  const copy = Uint8Array.from(b);
  copy[0] = CEMI.L_DATA_IND;
  const d = busmonFromCemi(copy);
  if (!d) return out;
  out.src = iaText(d.src);
  out.dst = d.group ? (d.dst === 0 ? 'broadcast' : gaText(d.dst)) : iaText(d.dst);
  out.service = d.serviceName ?? (Number.isInteger(d.apci) ? `APCI_0x${d.apci.toString(16)}` : '-');
  out.transport = d.transport ? `${d.transport}${d.seq !== null && d.seq !== undefined ? ` seq=${d.seq}` : ''}` : '-';
  return out;
}
