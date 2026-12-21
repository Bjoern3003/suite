
const ESC_SEQ = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL = /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g;
const TIMESTAMP = /^(?:\d+d\s+\d{1,2}:\d{2}:\d{2}|\d{4}-\d{1,2}-\d{1,2}\s+\d{1,2}:\d{2}:\d{2}): (?:(?:0_|_1)> )?/;
const SERIAL = /^00FA:[0-9A-Fa-f]{8}$/;
const SECTIONS = new Set(['Device', 'Firmware', 'Programming', 'Runtime']);
const DIVIDER = /^-{20,}$/;

export const stripAnsi = (text) => String(text ?? '').replace(ESC_SEQ, '').replace(/\r\n?/g, '\n').replace(CONTROL, '');

const EMPTY = Object.freeze({
  ok: false, complete: false, deviceId: null, deviceName: null, serial: null, firmwareName: null, firmwareVersion: null, firmwareNumber: null,
  knxType: null, mask: null, cpuMode: null, individualAddress: null, configured: null, applicationVersion: null, applicationNumber: null,
});

export function parseConsoleInfo(text) {
  const r = { ...EMPTY };
  let section = null;
  for (const raw of stripAnsi(text).split('\n')) {
    const m = TIMESTAMP.exec(raw);
    if (!m) continue;
    const body = raw.slice(m[0].length).trim();
    if (SECTIONS.has(body)) { section = body; continue; }
    if (DIVIDER.test(body)) { if (r.firmwareName !== null || r.serial !== null) r.complete = true; continue; }
    const kv = /^([A-Za-z][A-Za-z0-9 \-<>]*?):\s+(\S.*)$/.exec(body);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim();
    if (section === 'Device') {
      if (key === 'ID') r.deviceId = val;
      else if (key === 'Name') r.deviceName = val;
      else if (key === 'Serial number' && SERIAL.test(val)) r.serial = `00FA:${val.slice(5).toUpperCase()}`;
    } else if (section === 'Firmware') {
      if (key === 'Name') r.firmwareName = val;
      else if (key === 'Version') r.firmwareVersion = val;
      else if (key === 'Number') r.firmwareNumber = val;
      else if (key === 'KNX-Type') {
        const t = /^(?:(\w+) \(([0-9A-Fa-f]{4})\)|([0-9A-Fa-f]{4}))$/.exec(val);
        if (t) { r.knxType = t[1] ?? null; r.mask = (t[2] ?? t[3]).toUpperCase(); }
      } else if (key === 'CPU-Mode') r.cpuMode = val;
    } else if (section === 'Programming') {
      if (key === 'Address') {
        const a = /^(\d+\.\d+\.\d+)(?: \((Configured|Unconfigured)\))?$/.exec(val);
        if (a) { r.individualAddress = a[1]; r.configured = a[2] ? a[2] === 'Configured' : null; }
      } else if (key === 'Version') r.applicationVersion = val;
      else if (key === 'Number') r.applicationNumber = val;
    }
  }
  r.ok = r.serial !== null || r.firmwareName !== null;
  if (!r.ok) r.complete = false;
  return r;
}
