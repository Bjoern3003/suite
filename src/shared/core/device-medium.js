import { findLine, findSegment } from './topology.js';
import { mediumOf } from './topology-media.js';

const CHECKED = ['TP', 'RF', 'IP'];
const up = (m) => String(m ?? '').toUpperCase();

export function targetMedium(topology, line, segment = null) {
  if (!line) return null;
  const ln = findLine(topology, line);
  if (!ln) return 'TP';
  const seg = Number.isInteger(segment) && segment > 0 ? findSegment(ln, segment) : null;
  const m = seg ? mediumOf(seg) : mediumOf(ln);
  return m ? up(m) : null;
}

export function mediumMismatch({ topology, line, segment = null, productMedia = null, coupler = false, ipCapable = false } = {}) {
  const medium = targetMedium(topology, line, segment);
  if (coupler) return line === '0.0' && medium && medium !== 'TP' ? { kind: 'worldCoupler', medium } : null;
  if (!Array.isArray(productMedia) || !productMedia.length) return null;
  if (!medium || !CHECKED.includes(medium)) return null;
  const media = productMedia.map(up);
  if (!media.some((m) => CHECKED.includes(m)) && !ipCapable) return null;
  if (media.includes(medium) || (medium === 'IP' && ipCapable)) return null;
  return { kind: 'medium', medium, products: media.join(', ') };
}
