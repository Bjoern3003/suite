import { ConnectionError } from './connections.js';

const KEY_RE = /^tunnel:([0-9.]{7,15}):(\d{1,5})$/;
const SERIAL_RE = /^[0-9A-Fa-f]{12}$/;
const MAX_TEXT = 64;

const purposeOf = (p) => (p === 'management' ? 'management' : 'tunnel');
const slot = (tg) => `${tg?.serial && SERIAL_RE.test(String(tg.serial)) ? `sn:${String(tg.serial).toUpperCase()}` : tg?.key}|${purposeOf(tg?.purpose)}`;

export function createSecureAccessRam() {
  const entries = new Map();
  let pending = null;

  const text = (v, code) => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string' || v.length > MAX_TEXT || /[\0\r\n]/.test(v)) throw new ConnectionError(400, 'Ungültige Angabe „{field}“.', { code }, { field: code });
    return v;
  };
  const checkKey = (key) => { if (typeof key !== 'string' || !KEY_RE.test(key)) throw new ConnectionError(400, 'Ungültige Verbindung.', { code: 'key' }); };

  function note(tg, wrong) {
    const m = KEY_RE.exec(tg?.key ?? '');
    if (!m) return;
    pending = { key: tg.key, serial: tg.serial ? String(tg.serial).toUpperCase() : null, purpose: purposeOf(tg.purpose), ip: m[1], port: Number(m[2]), name: typeof tg.name === 'string' ? tg.name : '', wrong, canRemember: typeof tg.hostIa === 'string' && tg.hostIa !== '' };
  }

  return {
    get(tg) {
      const id = slot(tg);
      const e = entries.get(id);
      if (!e) return null;
      return { user: e.user, password: e.password, authCode: e.authCode, remember: e.remember === true, remembered: () => { e.remember = false; }, discard: () => { if (entries.get(id) === e) { entries.delete(id); note(tg, true); } } };
    },
    wrong: (tg) => note(tg, true),
    miss: (tg) => { if (!(pending?.wrong && pending.key === tg?.key && pending.purpose === purposeOf(tg?.purpose))) note(tg, false); },
    pending: () => (pending ? { ...pending } : null),
    set(target, input) {
      checkKey(target?.key);
      const b = input && typeof input === 'object' ? input : {};
      const purpose = purposeOf(target.purpose);
      const user = purpose === 'management' ? 1 : (b.user === undefined || b.user === null || b.user === '' ? 2 : Number(b.user));
      if (!Number.isInteger(user) || user < 1 || user > 127) throw new ConnectionError(400, 'Ungültige Angabe „{field}“.', { code: 'user' }, { field: 'user' });
      const e = { key: target.key, purpose, user, password: text(b.password, 'password'), authCode: text(b.authCode, 'authCode') || null, remember: b.remember === true };
      entries.set(slot({ ...target, purpose }), e);
      if (pending && pending.key === target.key && pending.purpose === purpose) pending = null;
      return { key: e.key, purpose, user, hasPassword: e.password !== '', hasAuthCode: !!e.authCode };
    },
    remove(target) {
      checkKey(target?.key);
      if (!entries.delete(slot(target))) throw new ConnectionError(404, 'Zugangsdaten nicht gefunden.');
      return { key: target.key };
    },
    list: () => [...entries.values()].map((e) => ({ key: e.key, purpose: e.purpose, user: e.user, hasPassword: e.password !== '', hasAuthCode: !!e.authCode })),
  };
}
