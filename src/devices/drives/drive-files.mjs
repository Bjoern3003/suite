const SERIAL = /^00FA:[0-9A-Fa-f]{8}$/;
const lines = (text) => String(text ?? '').replace(/^﻿/, '').split(/\r?\n/);

export function parseSupportFile(text) {
  const all = lines(text);
  const head = all.find((l) => l.trim() !== '');
  if (!head || !/^OpenKNX Support File\s*$/.test(head.trim())) return null;
  const r = {
    individualAddress: null, applicationNumber: null, applicationVersion: null, configured: null,
    firmwareName: null, firmwareVersion: null, firmwareNumber: null, board: null, serial: null, cpuMode: null,
  };
  let section = null;
  for (const raw of all) {
    const m = /^(\s*)([A-Za-z][A-Za-z0-9 ()\-]*?):\s*(.*?)\s*$/.exec(raw);
    if (!m) continue;
    const [, indent, key, val] = m;
    if (!indent) {
      if (val === '') { section = key; continue; }
      section = null;
      if (key === 'KNX Address' && /^\d+\.\d+\.\d+$/.test(val)) r.individualAddress = val;
      continue;
    }
    if (indent.length > 2 || !val) continue;
    if (section === 'Application (ETS)') {
      if (key === 'Number') r.applicationNumber = val;
      else if (key === 'Version') r.applicationVersion = val;
      else if (key === 'Configured') r.configured = val === '1' ? true : val === '0' ? false : null;
    } else if (section === 'Firmware') {
      if (key === 'Name') r.firmwareName = val;
      else if (key === 'Version') r.firmwareVersion = val;
      else if (key === 'Number') r.firmwareNumber = val;
    } else if (section === 'Hardware') {
      if (key === 'Board') r.board = val;
      else if (key === 'Serial number' && SERIAL.test(val)) r.serial = `00FA:${val.slice(5).toUpperCase()}`;
      else if (key === 'CPU-Mode') r.cpuMode = val;
    }
  }
  return r;
}

export function parseUf2Info(text) {
  const all = lines(text);
  const head = all.find((l) => l.trim() !== '');
  const h = head ? /^UF2 Bootloader\s*(.*)$/.exec(head.trim()) : null;
  if (!h) return null;
  const field = (name) => { for (const l of all) { const m = new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'i').exec(l); if (m) return m[1]; } return null; };
  const boardId = field('Board-ID');
  const model = field('Model');
  const hint = `${boardId ?? ''} ${model ?? ''}`;
  const chip = /RP2350/i.test(hint) ? 'RP2350' : /RP2/i.test(hint) ? 'RP2040' : null;
  return { version: h[1] || null, model, boardId, chip };
}
