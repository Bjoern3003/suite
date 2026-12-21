import { findLine } from './topology.js';

const isLineSel = (s) => (s?.kind === 'line' || s?.kind === 'segment') && typeof s.line === 'string';

export function lineMover(from, to) {
  const [b, l] = from.split('.');
  const next = to.split('.')[0];
  return (line) => {
    if (l !== '0') return line === from ? to : line;
    const [x, y] = String(line).split('.');
    return x === b ? `${next}.${y}` : line;
  };
}

export function moveSel(sel, move) {
  if (!isLineSel(sel)) return sel;
  const line = move(sel.line);
  return line === sel.line ? sel : { ...sel, line };
}

export function moveKeys(keys, move) {
  const moved = [];
  for (const key of keys) {
    const m = /^(line|segment):(\d+\.\d+)(:.*)?$/.exec(key);
    const line = m && move(m[2]);
    if (m && line !== m[2]) moved.push([key, `${m[1]}:${line}${m[3] ?? ''}`]);
  }
  for (const [key] of moved) keys.delete(key);
  for (const [, key] of moved) keys.add(key);
}

export function moveHash(hash, prjId, move) {
  const base = `#/prj/${prjId}`;
  if (typeof hash !== 'string' || !hash.startsWith(`${base}/`)) return hash;
  return base + hash.slice(base.length).replace(/(^|\/lower)\/line\/(\d{1,2}\.\d{1,2})(?=\/|$)/g, (_, pre, line) => `${pre}/line/${move(line)}`);
}

export function movePlace(place, move) {
  const line = typeof place?.lineSel === 'string' ? move(place.lineSel) : null;
  return line === null || line === place.lineSel ? place : { ...place, lineSel: line };
}

export function moverOfJump(topology, jump) {
  const before = jump?.select;
  const after = Array.isArray(jump?.alt) ? jump.alt[0] : null;
  if (jump?.focus?.key !== 'address' || before?.kind !== 'line' || after?.kind !== 'line') return null;
  const has = [before, after].map((s) => !!findLine(topology, s.line));
  if (has[0] === has[1]) return null;
  return has[0] ? lineMover(after.line, before.line) : lineMover(before.line, after.line);
}
