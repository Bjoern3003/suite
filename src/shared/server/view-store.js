import fs from 'node:fs';
import { N_ } from '../core/i18n.js';
import { notAdopted } from '../core/view-keys.js';
import { writeFileAtomicDurable } from './durable-write.js';

export const VIEW_FORMAT = 1;
export const VIEW_FILE = 'view.json';
export const VIEW_LIMITS = Object.freeze({ keys: 2000, keyLength: 300, bytes: 2 * 1024 * 1024 });
export const VIEW_PREFIX = 'openknx.';
export const RETIRED_MAX = 500;
const RETIRED_PER_PATCH = 20;

export { notAdopted };

export const viewChangeOf = (body, delta = { set: body.set, remove: body.remove }) => ({
  ...(typeof body.from === 'string' && { from: body.from.slice(0, 100) }),
  ...(delta.set && Object.keys(delta.set).length && { set: delta.set }),
  ...(delta.remove?.length && { remove: delta.remove }),
});

export class ViewError extends Error {
  constructor(status, message, code = 'invalid') {
    super(message);
    this.name = 'ViewError';
    this.status = status;
    this.code = code;
    this.text = message;
  }

  translate(t) { return t(this.text); }
}

function inspect(raw, prefix = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { status: 400, text: N_('Die Ansicht muss ein Objekt mit Textwerten sein') };
  const out = {};
  let n = 0;
  let bytes = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string') return { status: 400, text: N_('Die Ansicht muss ein Objekt mit Textwerten sein') };
    if (prefix && !k.startsWith(prefix)) return { status: 400, text: N_('Ungültiger Schlüssel der Ansicht (erwartet wird der Anfang „openknx.“)') };
    if (k.length > VIEW_LIMITS.keyLength) return { status: 413, text: N_('Ein Schlüssel der Ansicht ist zu lang') };
    bytes += k.length + v.length;
    if (++n > VIEW_LIMITS.keys || bytes > VIEW_LIMITS.bytes) return { status: 413, text: N_('Die Ansicht ist zu groß') };
    out[k] = v;
  }
  return { entries: out };
}

export function cleanEntries(raw, { prefix = '' } = {}) {
  return inspect(raw, prefix).entries ?? null;
}

export function parseViewFile(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const entries = cleanEntries(o.entries ?? {});
  if (!entries) return null;
  return { entries, ...(o.adopted === true && { adopted: true }) };
}

const same = (a, b) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
};

function readState(fsImpl, f) {
  let text;
  try { text = fsImpl.readFileSync(f, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { absent: true } : { error: e }; }
  const state = parseViewFile(text);
  return state ? { state } : { corrupt: true };
}

export function createViewStore(file, { log: outerLog = () => {}, rename = fs.renameSync, fsImpl = fs, prefix = '' } = {}) {
  const log = (m) => outerLog(m);
  let entries = {};
  let adopted = false;
  let source = 'none';
  let locked = false;
  let backedUp = false;
  let adoptDeferred = false;

  const asideName = () => {
    for (let i = 0; ; i++) {
      const name = `${file}.defekt${i ? `-${i + 1}` : ''}`;
      if (!fsImpl.existsSync(name)) return name;
    }
  };

  let readLocked = false;
  let asideFailed = false;
  function load(quiet) {
    const log = quiet ? () => {} : outerLog;
    const first = readState(fsImpl, file);
    if (first.state) {
      ({ entries } = first.state);
      adopted = first.state.adopted === true;
      source = 'file';
    } else if (first.corrupt) {
      try {
        const dst = asideName();
        rename(file, dst);
        log(`View file ${file} is unreadable - set aside as ${dst}`);
      } catch (e) {
        locked = true;
        asideFailed = true;
        log(`View file ${file} is unreadable and could not be set aside (${e?.message ?? e}) - left untouched`);
      }
      const bak = readState(fsImpl, `${file}.bak`);
      if (bak.state) {
        ({ entries } = bak.state);
        adopted = bak.state.adopted === true;
        source = 'bak';
        log('View loaded from the backup (.bak)');
      }
    } else if (first.error) {
      locked = true;
      readLocked = true;
      log(`View file ${file} cannot be read (${first.error?.message ?? first.error}) - it is not written to until it can be read again`);
    }
  }
  load(false);

  function ensureLoaded() {
    if (!readLocked && !asideFailed) return true;
    locked = false;
    readLocked = false;
    asideFailed = false;
    load(true);
    return !readLocked;
  }

  function save() {
    ensureLoaded();
    if (locked) return false;
    try {
      writeFileAtomicDurable(file, JSON.stringify({ format: VIEW_FORMAT, entries, ...(adopted && { adopted: true }) }), { fsImpl, rename, backup: backedUp ? null : `${file}.bak` });
      backedUp = true;
      return true;
    } catch (e) {
      log(`View file ${file} could not be written: ${e?.message ?? e}`);
      return false;
    }
  }

  function commit(nextEntries, nextAdopted) {
    const before = { entries, adopted };
    entries = nextEntries;
    adopted = nextAdopted;
    if (save()) return;
    ({ entries, adopted } = before);
    throw new ViewError(503, N_('Die Ansicht konnte nicht gespeichert werden'), 'notSaved');
  }

  function incoming(raw) {
    const r = inspect(raw, prefix);
    if (!r.entries) throw new ViewError(r.status, r.text, r.status === 413 ? 'tooLarge' : 'invalid');
    return r.entries;
  }
  function incomingKeys(keys) {
    if (keys.length > VIEW_LIMITS.keys) throw new ViewError(413, N_('Die Ansicht ist zu groß'), 'tooLarge');
    for (const k of keys) {
      if (prefix && !k.startsWith(prefix)) throw new ViewError(400, N_('Ungültiger Schlüssel der Ansicht (erwartet wird der Anfang „openknx.“)'));
      if (k.length > VIEW_LIMITS.keyLength) throw new ViewError(413, N_('Ein Schlüssel der Ansicht ist zu lang'), 'tooLarge');
    }
  }
  function merged(next) {
    const r = inspect(next);
    if (!r.entries) throw new ViewError(413, N_('Die Ansicht ist zu groß'), 'tooLarge');
    return r.entries;
  }

  function adopt(raw) {
    ensureLoaded();
    const add = incoming(raw);
    if (adopted) return { entries, adopted: true, changed: false };
    if (adoptDeferred) return { entries, adopted: false, changed: false };
    const next = { ...entries };
    const added = {};
    for (const [k, v] of Object.entries(add)) if (!Object.hasOwn(next, k)) { next[k] = v; added[k] = v; }
    commit(merged(next), true);
    return { entries, adopted: true, changed: true, added };
  }

  const retired = new Set();
  const retire = (ids) => {
    if (!Array.isArray(ids)) return;
    for (const id of ids.slice(0, RETIRED_PER_PATCH)) {
      if (typeof id !== 'string' || !id || id.length > 100) continue;
      retired.delete(id);
      retired.add(id);
    }
    while (retired.size > RETIRED_MAX) retired.delete(retired.values().next().value);
  };

  function patch({ set = {}, remove = [], from, supersedes } = {}) {
    if (!Array.isArray(remove) || remove.some((k) => typeof k !== 'string')) throw new ViewError(400, N_('„remove“ muss eine Liste von Schlüsseln sein'));
    ensureLoaded();
    const add = incoming(set);
    incomingKeys(remove);
    retire(supersedes);
    if (typeof from === 'string' && retired.has(from)) return false;
    const next = { ...entries };
    for (const k of remove) delete next[k];
    Object.assign(next, add);
    if (same(entries, next)) return false;
    const delta = {
      set: Object.fromEntries(Object.entries(next).filter(([k, v]) => entries[k] !== v)),
      remove: Object.keys(entries).filter((k) => !Object.hasOwn(next, k)),
    };
    commit(merged(next), adopted);
    return delta;
  }

  return {
    file,
    entries: () => entries,
    get adopted() { return adopted; },
    get source() { return source; },
    get locked() { return locked; },
    get adoptDeferred() { return adoptDeferred; },
    ensureLoaded,
    replaceEntries(next) {
      ensureLoaded();
      if (same(entries, next)) return false;
      entries = next;
      return save();
    },
    save,
    patch,
    setMany: (set) => patch({ set }),
    removeMany: (keys) => patch({ remove: keys }),
    adopt,
    adoptFromFile(oldFile) {
      if (adopted) return { entries, adopted: true, changed: false };
      let old = readState(fsImpl, oldFile);
      if (!old.state) {
        const lockedOld = old.error;
        old = readState(fsImpl, `${oldFile}.bak`);
        if ((lockedOld || old.error) && !old.state) { adoptDeferred = true; log(`Old view file ${oldFile} cannot be read - the adoption from the browser is skipped in this run`); }
      }
      if (!old.state) return { entries, adopted: false, changed: false };
      const own = Object.fromEntries(Object.entries(old.state.entries).filter(([k]) => k.startsWith(prefix) && !notAdopted(k)));
      return adopt(own);
    },
  };
}
