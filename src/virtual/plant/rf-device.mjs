import { N_, iaText } from '../bridge/editor-core.mjs';
import { profileOf } from '../device/profiles.mjs';
import { BACKBONE_LINE } from './ip-device.mjs';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

export function isRfDevice(mask) {
  if (mask === null || mask === undefined) return false;
  try { const p = profileOf(mask); return p.family !== 'coupler' && !!p.rfMedium; } catch { return false; }
}

export function rfCapabilitiesOf(entry) {
  const caps = entry.info?.rfCapabilities ?? null;
  const unidirectional = entry.unidirectional ?? (caps ? !caps.rx && !!caps.tx : false);
  const multi = !!caps && [caps.rx, caps.tx].some((c) => c && c !== 'Ready');
  return { unidirectional, multi };
}

export function checkRf(config, e) {
  const lineById = new Map(config.lines.map((l) => [l.id, l]));
  const busOf = (line, seg) => (seg ? `${line}#${seg}` : line);
  const mediumOf = (line, seg = 0) => (/^\d+\.0$/.test(line) ? 'TP' : lineById.get(line)?.media?.[seg] ?? 'TP');
  const domainOf = (line, seg = 0) => (mediumOf(line, seg) === 'RF' ? lineById.get(line)?.domains?.[seg] ?? null : null);
  const parseBus = (bus) => { const [line, seg = '0'] = String(bus).split('#'); return { line, seg: Number(seg) }; };

  const owners = new Map();
  config.lines.forEach((l, i) => {
    if (l.domain === null) return;
    const rfSegs = l.media.map((m, k) => (m === 'RF' ? k : -1)).filter((k) => k >= 0);
    if (!rfSegs.length) { e(`lines[${i}].domain`, N_('Die Domänenadresse gibt es nur auf RF-Linien und -Segmenten: die Linie {line} hat kein RF'), { line: l.id }); return; }
    l.domains.forEach((d, k) => {
      if (d === null) return;
      const path = Array.isArray(l.domain) ? `lines[${i}].domain[${k}]` : `lines[${i}].domain`;
      if (l.media[k] !== 'RF') { if (Array.isArray(l.domain)) e(path, N_('Das Segment {segment} der Linie {line} ist TP und hat keine Domänenadresse'), { segment: k, line: l.id }); return; }
      const other = owners.get(d);
      if (other !== undefined && other !== l.id) e(path, N_('Die Domänenadresse {domain} ist doppelt (auch bei Linie {other}): jede RF-Domäne braucht eine eigene'), { domain: d, other });
      else owners.set(d, l.id);
    });
  });

  const numbers = new Map();
  config.couplers.forEach((c, i) => {
    c.doa = null;
    if (c.rfTranslation && c.mask !== null && c.mask !== undefined && c.mask !== 0x2920) e(`couplers[${i}].rfTranslation`, N_('Die Übersetzung erweiterter Gruppenadressen gibt es nur am TP/RF-Medienkoppler (Maske 2920), nicht an {mask}'), { mask: hex4(c.mask) });
    if (c.rfTranslation && c.ends && c.mask === 0x2920) {
      const sec = parseBus(c.ends.secondary);
      if (mediumOf(sec.line, sec.seg) !== 'RF') e(`couplers[${i}].rfTranslation`, N_('Die Übersetzung erweiterter Gruppenadressen braucht eine RF-Sekundärseite: der Koppler {ia} hat keine'), { ia: iaText(c.ia) });
      else if (numbers.has(c.rfTranslation.number)) e(`couplers[${i}].rfTranslation.number`, N_('Die Kopplernummer {number} hat schon der Koppler {other}: jeder übersetzende Medienkoppler braucht eine eigene'), { number: c.rfTranslation.number, other: numbers.get(c.rfTranslation.number) });
      else numbers.set(c.rfTranslation.number, iaText(c.ia));
    }
    if (!c.ends) return;
    const prim = parseBus(c.ends.primary);
    const sec = parseBus(c.ends.secondary);
    const ia = iaText(c.ia);
    if (mediumOf(prim.line, prim.seg) === 'RF') { e(`couplers[${i}]`, N_('Der Koppler {ia} hat seine Primärseite auf dem RF-Bus {bus}: ein TP/RF-Medienkoppler (2920) hat die Primärseite auf TP und die Sekundärseite auf RF'), { ia, bus: c.ends.primary }); return; }
    if (mediumOf(sec.line, sec.seg) !== 'RF') { if (c.cells) e(`couplers[${i}].cell`, N_('Eine Funkzelle gibt es nur am RF-Bus: der Koppler {ia} hat keine RF-Seite'), { ia }); return; }
    if (c.mask !== 0x2920) { e(`couplers[${i}].mask`, N_('Der Koppler {ia} verbindet den RF-Bus {bus}: dafür braucht es einen TP/RF-Medienkoppler (Maske 2920), nicht {mask}'), { ia, bus: c.ends.secondary, mask: hex4(c.mask) }); return; }
    if (c.preload === 'loaded') c.doa = domainOf(sec.line, sec.seg);
  });

  config.devices.forEach((d, i) => {
    d.doa = null;
    d.rf = null;
    d.retransmitterStart = false;
    d.serialTableStart = null;
    if (d.cells && (d.line === BACKBONE_LINE || mediumOf(d.line, d.segment) !== 'RF')) e(`devices[${i}].cell`, N_('Eine Funkzelle gibt es nur am RF-Bus: das Gerät liegt auf dem Bus {bus}'), { bus: busOf(d.line, d.segment) });
    if (d.mask === null) return;
    const rf = isRfDevice(d.mask);
    if (d.unidirectional !== null && !rf) e(`devices[${i}].unidirectional`, N_('Nur RF-Geräte (Maske 2705, 27B0) können unidirektional sein, nicht die Maske {mask}'), { mask: hex4(d.mask) });
    if (d.retransmitter !== undefined && d.retransmitter !== null && !rf) e(`devices[${i}].retransmitter`, N_('Nur RF-Geräte (Maske 2705, 27B0) können Retransmitter sein, nicht die Maske {mask}'), { mask: hex4(d.mask) });
    if (d.serialTable && !rf) e(`devices[${i}].serialTable`, N_('Eine Seriennummertabelle (PID 80) haben nur RF-Geräte (Maske 2705, 27B0), nicht die Maske {mask}'), { mask: hex4(d.mask) });
    if (d.groupAddressing && !rf) e(`devices[${i}].groupAddressing`, N_('Die Gruppenadressierung wählen nur RF-Geräte (Maske 2705, 27B0), nicht die Maske {mask}'), { mask: hex4(d.mask) });
    if (d.line === BACKBONE_LINE) return;
    const medium = mediumOf(d.line, d.segment);
    const path = `devices[${i}].${d.segment ? 'segment' : 'line'}`;
    if (rf && medium !== 'RF') e(path, N_('Ein RF-Gerät (Maske {mask}) gehört auf eine RF-Linie bzw. ein RF-Segment, nicht auf den TP-Bus {bus}'), { mask: hex4(d.mask), bus: busOf(d.line, d.segment) }, 'mediumMismatch');
    else if (!rf && medium === 'RF') e(path, N_('Ein TP-Gerät (Maske {mask}) gehört nicht auf den RF-Bus {bus}'), { mask: hex4(d.mask), bus: busOf(d.line, d.segment) }, 'mediumMismatch');
    if (!rf) return;
    d.rf = rfCapabilitiesOf(d);
    if (d.ia !== null || d.preload === 'loaded') { d.doa = domainOf(d.line, d.segment); d.retransmitterStart = d.retransmitter === true; d.serialTableStart = d.serialTable ?? null; }
  });
}
