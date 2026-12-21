import fs from 'node:fs';
import { N_, format } from '../bridge/editor-core.mjs';
import { ConfigError, errorLine } from './errors.mjs';
import { XmlFileError } from './xml-file.mjs';

export function classifyUnreadable(e) {
  if (e instanceof XmlFileError) return { kind: e.kind, canReset: true, error: e };
  if (e instanceof ConfigError) return { kind: 'invalid', canReset: true, error: e };
  if (e && typeof e === 'object' && typeof e.code === 'string' && /^E[A-Z0-9]+$/.test(e.code)) return { kind: 'io', canReset: false, error: e };
  return null;
}

export function unreadableReason(e) {
  if (e instanceof XmlFileError) return { text: e.text, params: e.params ?? null, msg: e.message };
  if (e instanceof ConfigError) {
    const params = { errors: e.errors.slice(0, 5).map((x) => errorLine(x)).join('; ') + (e.errors.length > 5 ? ` (+${e.errors.length - 5})` : '') };
    const text = N_('Der Inhalt der Anlagendatei besteht die Prüfung nicht: {errors}');
    return { text, params, msg: format(text, params) };
  }
  const text = N_('Die Anlagendatei lässt sich nicht lesen: {reason}');
  const params = { reason: e?.message ?? String(e) };
  return { text, params, msg: format(text, params) };
}

const p2 = (n) => String(n).padStart(2, '0');
export function asideName(file, { fsImpl = fs, now = Date.now } = {}) {
  const d = new Date(now());
  const stamp = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`;
  const base = `${file}.damaged-${stamp}`;
  let name = base;
  for (let n = 1; fsImpl.existsSync(name) || fsImpl.existsSync(`${name}.bak`); n++) name = `${base}-${n}`;
  return name;
}

export function asideUnreadable(file, { fsImpl = fs, now = Date.now } = {}) {
  const aside = asideName(file, { fsImpl, now });
  fsImpl.renameSync(file, aside);
  let bak = null;
  if (fsImpl.existsSync(`${file}.bak`)) {
    try { fsImpl.renameSync(`${file}.bak`, `${aside}.bak`); bak = `${aside}.bak`; } catch { }
  }
  return { aside, bak };
}

export function recoverUnreadable(file, c, { fsImpl = fs, now = Date.now } = {}) {
  const base = { kind: c.kind, file, reason: unreadableReason(c.error) };
  if (!c.canReset) return { memoryOnly: true, recovery: { ...base, action: 'memoryOnly', saved: false } };
  try {
    const m = asideUnreadable(file, { fsImpl, now });
    return { memoryOnly: false, recovery: { ...base, action: 'setAside', asideFile: m.aside, saved: true } };
  } catch (e) {
    const text = N_('Das Beiseitelegen scheitert: {reason}');
    const params = { reason: e?.message ?? String(e) };
    return { memoryOnly: true, recovery: { ...base, action: 'memoryOnly', saved: false, asideError: { text, params, msg: format(text, params) } } };
  }
}
