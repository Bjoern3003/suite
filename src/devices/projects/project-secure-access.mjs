import { parseXml } from '../../shared/core/xml.js';
import { serialHex } from '../../shared/core/knxproj-read.js';
import { passwordsOfAttrs } from '../../shared/core/device-security.js';
import { backboneSecurityFromEts } from '../../shared/core/backbone-security.js';

const kids = (e, name) => (e?.children ?? []).filter((c) => c.name === name);
const wantedSerial = (serial) => { const w = String(serial ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return w.length === 12 ? w : null; };

export function projectSecureAccess(xml) {
  const root = typeof xml === 'string' ? parseXml(xml) : xml;
  const bySerial = new Map();
  let installation = null;
  const walk = (e) => {
    if (e.name === 'Installation' && !installation) installation = e;
    if (e.name === 'DeviceInstance') { collect(e); return; }
    for (const c of e.children ?? []) walk(c);
  };
  function collect(di) {
    const serial = serialHex(di.attrs.SerialNumber);
    if (!serial || bySerial.has(serial)) return;
    const pw = passwordsOfAttrs(kids(di, 'Security')[0]?.attrs) ?? {};
    let tunnel = null;
    const slots = kids(kids(di, 'BusInterfaces')[0], 'BusInterface')
      .map((b) => ({ n: Number(/_BI-(\d+)$/.exec(b.attrs.RefId ?? '')?.[1] ?? 0), password: b.attrs.Password ?? '' }))
      .filter((s) => s.n >= 1 && s.password).sort((a, b) => a.n - b.n);
    if (slots.length) tunnel = { user: slots[0].n + 1, password: slots[0].password, authCode: pw.authenticationCode ?? null };
    const management = pw.managementPassword || pw.authenticationCode ? { user: 1, password: pw.managementPassword ?? '', authCode: pw.authenticationCode ?? null } : null;
    if (tunnel || management) bySerial.set(serial, { tunnel, management });
  }
  walk(root);

  let key = null;
  try {
    const raw = atob(String(installation?.attrs.IPRoutingBackboneKey ?? ''));
    if (raw.length === 16) key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch { }
  const backbone = { mode: backboneSecurityFromEts(installation?.attrs.IPRoutingBackboneSecurity) ?? 'auto', key };

  return {
    access(serial, { purpose = null } = {}) {
      const want = wantedSerial(serial);
      const e = want ? bySerial.get(want) : null;
      const a = e ? (purpose === 'management' ? e.management : (e.tunnel ?? e.management)) : null;
      return a ? { ...a } : null;
    },
    backbone,
  };
}
