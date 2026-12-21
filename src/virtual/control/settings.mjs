import fs from 'node:fs';
import { N_, createLanguageStore, isLanguage, LanguageError } from '../bridge/editor-core.mjs';
import { writeFileAtomicSync, moveFileSync, readFileSync, freeAsideName } from '../plant/fs-atomic.mjs';
import { jsonText } from '../plant/json-text.mjs';
import { ControlError } from './control-error.mjs';

export const SETTINGS_FORMAT = 'openknx-virtual-settings';
export const SETTINGS_VERSION = 1;
export const SETTINGS_FILE = 'settings.json';
export function createLanguageFile(file, bak, { fsImpl = fs, log = null, io = {}, now } = {}) {
  const o = { fsImpl, log, ...io };
  return createLanguageStore({
    file, bak, ...(now && { now }),
    io: {
      read(f) { try { return String(readFileSync(f, o)); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; } },
      write: (f, text) => writeFileAtomicSync(f, text, o),
      copy: (from, to) => fsImpl.copyFileSync(from, to),
    },
  });
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

export const SCHEMA = {
  network: {
    default: null,
    check: (v) => {
      if (v === null) return null;
      if (!isObj(v) || typeof v.address !== 'string' || !IPV4.test(v.address)) return undefined;
      const name = v.name === undefined || v.name === null ? '' : v.name;
      return typeof name === 'string' && name.length <= 200 ? { name, address: v.address } : undefined;
    },
  },
  routing: { default: false, check: (v) => (v === true || v === false ? v : undefined) },
};

export const asideSettingsFile = (file) => String(file).replace(/(\.json)?$/i, '.alt.json');

export function createSettings(file, { fsImpl = fs, log = null, io = {}, language = null } = {}) {
  const values = Object.fromEntries(Object.entries(SCHEMA).map(([k, s]) => [k, s.default]));
  let stored = {};
  let unreadable = false;
  let rest = {};
  const listeners = new Set();
  let memoryLang = '';
  const currentLang = () => (language ? language.get() : memoryLang);
  const current = () => ({ lang: currentLang(), ...values });

  function aside(reason, params = {}) {
    const alt = freeAsideName(asideSettingsFile(file), { fsImpl });
    try { moveFileSync(file, alt, { fsImpl }); } catch (e) { log?.(N_('Die Einstellungsdatei „{file}“ lässt sich nicht beiseitelegen: {reason}'), { file, reason: e.message }); return; }
    log?.(reason, { file, alt, ...params });
  }

  function read() {
    let content;
    try { content = String(readFileSync(file, { fsImpl, log, ...io })); } catch (e) {
      if (e?.code === 'ENOENT') return;
      unreadable = true;
      log?.(N_('Die Einstellungsdatei „{file}“ lässt sich nicht lesen: {reason}. Die Einstellungen werden in dieser Sitzung nicht gespeichert, damit die gespeicherten erhalten bleiben'), { file, reason: e?.message ?? String(e) });
      return;
    }
    let raw;
    try { raw = JSON.parse(content); } catch (e) { aside(N_('Die Einstellungsdatei „{file}“ ist kein gültiges JSON ({reason}) und wurde als „{alt}“ beiseitegelegt'), { reason: e.message }); return; }
    if (!isObj(raw) || raw.format !== SETTINGS_FORMAT || !isObj(raw.settings) || !Number.isInteger(raw.formatVersion)) {
      aside(N_('Die Datei „{file}“ ist keine Einstellungsdatei von OpenKNX Virtual und wurde als „{alt}“ beiseitegelegt'));
      return;
    }
    if (raw.formatVersion > SETTINGS_VERSION) {
      aside(N_('Die Einstellungsdatei „{file}“ hat die neuere Version {version} (unterstützt: {supported}) und wurde als „{alt}“ beiseitegelegt'), { version: raw.formatVersion, supported: SETTINGS_VERSION });
      return;
    }
    for (const [k, v] of Object.entries(raw.settings)) {
      if (k === 'enabled' && typeof v === 'boolean') { stored = { enabled: v }; continue; }
      const ok = SCHEMA[k] ? SCHEMA[k].check(v) : undefined;
      if (ok !== undefined) values[k] = ok; else rest[k] = v;
    }
  }
  let backedUp = false;
  if (file) read();

  function checked(patch) {
    if (!isObj(patch)) throw new ControlError('badRequest', N_('Die Einstellungen müssen als Objekt gesendet werden'));
    const out = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'lang') {
        if (!isLanguage(v)) throw new ControlError('badRequest', N_('Ungültiger Wert für die Einstellung „{name}“'), { name: k });
        out.lang = v;
        continue;
      }
      if (!SCHEMA[k]) throw new ControlError('badRequest', N_('Unbekannte Einstellung „{name}“'), { name: k });
      const ok = SCHEMA[k].check(v);
      if (ok === undefined) throw new ControlError('badRequest', N_('Ungültiger Wert für die Einstellung „{name}“'), { name: k });
      out[k] = ok;
    }
    return out;
  }

  const text = (next, others = rest, own = stored) => jsonText({ format: SETTINGS_FORMAT, formatVersion: SETTINGS_VERSION, settings: { ...next, ...own, ...others } });
  function write(content) {
    if (!file || unreadable) return;
    try { writeFileAtomicSync(file, content, { fsImpl, backup: backedUp ? null : `${file}.bak` }); backedUp = true; } catch (e) {
      throw new ControlError('writeFailed', N_('Die Einstellungen lassen sich nicht speichern: {reason}'), { reason: e?.message ?? String(e) }, 500);
    }
  }

  return {
    file: file ?? null,
    get persistent() { return !!file && !unreadable; },
    get: current,
    validate: (patch) => checked(patch),
    update(patch) {
      const { lang: newLang, ...own } = checked(patch);
      const next = { ...values, ...own };
      const restNext = { ...rest };
      for (const k of Object.keys(own)) delete restNext[k];
      if (Object.keys(own).length) write(text(next, restNext));
      if (newLang !== undefined) {
        try { if (language) language.set(newLang); else memoryLang = newLang; } catch (e) {
          throw new ControlError('writeFailed', N_('Die Einstellungen lassen sich nicht speichern: {reason}'), { reason: e instanceof LanguageError ? e.message : e?.message ?? String(e) }, 500);
        }
      }
      rest = restNext;
      Object.assign(values, next);
      for (const fn of [...listeners]) { try { fn(current()); } catch { } }
      return current();
    },
    get enabled() { return stored.enabled === true; },
    setEnabled(on) {
      const next = { enabled: on === true };
      if (next.enabled === stored.enabled) return;
      const others = { ...rest };
      delete others.enabled;
      write(text(values, others, next));
      stored = next;
      rest = others;
    },
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    text: () => text(values),
  };
}
