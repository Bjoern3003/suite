
export const REPORT_LENGTH = 64;
const REPORT_ID = 0x01;
const MAX_DATA = 61;
const HEADER_LENGTH = 8;
const START_BODY = MAX_DATA - HEADER_LENGTH;
export const PROTOCOL = { KNX: 0x01, FEATURE: 0x0f };
export const CEMI_ID = 0x03;
const PACKET = { SINGLE: 0x3, PARTIAL: 0x4, START: 0x5, END: 0x6 };
const PACKETS = new Set(Object.values(PACKET));

export const MAX_SEND_BODY = START_BODY + 4 * MAX_DATA;
export const MAX_RECEIVE_BODY = START_BODY + 14 * MAX_DATA;

export function buildReports({ protocol, sub, body }) {
  if (!body.length || body.length > MAX_SEND_BODY) throw new RangeError(`USB-Nachricht mit ${body.length} Oktetten`);
  const data = Uint8Array.from([0x00, HEADER_LENGTH, body.length >> 8, body.length & 0xff, protocol, sub, 0x00, 0x00, ...body]);
  const count = Math.ceil(data.length / MAX_DATA);
  return Array.from({ length: count }, (_, i) => {
    const part = data.subarray(i * MAX_DATA, (i + 1) * MAX_DATA);
    const type = count === 1 ? PACKET.SINGLE : i === 0 ? PACKET.START : i === count - 1 ? PACKET.END : PACKET.PARTIAL;
    const report = new Uint8Array(REPORT_LENGTH);
    report.set([REPORT_ID, ((i + 1) << 4) | type, part.length]);
    report.set(part, 3);
    return report;
  });
}

export function createAssembler({ onDrop = () => {} } = {}) {
  let open = null;
  const drop = (reason) => { open = null; onDrop(reason); return null; };

  function finish() {
    const { protocol, sub, length, octets } = open;
    if (octets.length < length) return drop('body-length');
    open = null;
    return { protocol, sub, body: Uint8Array.from(octets.slice(0, length)) };
  }

  function start(seq, single, data) {
    open = null;
    if (seq !== 1 && !(seq === 0 && single)) return drop('sequence');
    if (data.length < HEADER_LENGTH || data[0] !== 0x00 || data[1] !== HEADER_LENGTH) return drop('header');
    if (data[4] !== PROTOCOL.KNX && data[4] !== PROTOCOL.FEATURE) return drop('protocol');
    if (data[6] !== 0 || data[7] !== 0) return drop('manufacturer');
    const length = (data[2] << 8) | data[3];
    if (length === 0 || length > MAX_RECEIVE_BODY) return drop('body-length');
    open = { protocol: data[4], sub: data[5], length, seq, octets: [...data.subarray(HEADER_LENGTH)] };
    return single ? finish() : null;
  }

  return {
    push(report) {
      if (report[0] !== REPORT_ID || report.length < 3) { onDrop('report-id'); return null; }
      const seq = report[1] >> 4;
      const type = report[1] & 0x0f;
      if (!PACKETS.has(type)) return drop('packet-type');
      if (report[2] > MAX_DATA || report.length < 3 + report[2]) return drop('data-length');
      const data = report.subarray(3, 3 + report[2]);
      if (type === PACKET.SINGLE || type === PACKET.START) return start(seq, type === PACKET.SINGLE, data);
      if (!open) return drop('no-start');
      if (seq !== open.seq + 1) return drop('sequence');
      open.seq = seq;
      open.octets.push(...data);
      return type === PACKET.END ? finish() : null;
    },
    reset() { open = null; },
  };
}
