import { ConnectionError } from './connections.js';

const secretOk = (v) => typeof v === 'string' && /^[ -~]{1,23}$/.test(v);
const targetOf = (b) => ({ key: b?.key, serial: typeof b?.serial === 'string' && b.serial ? b.serial : null, purpose: b?.purpose === 'management' ? 'management' : null });

export function unlockKeyringFor(keyring, password) {
  try {
    if (keyring.state().damaged) throw new ConnectionError(400, 'Die Schlüsselbund-Datei ist beschädigt oder kein Schlüsselbund.', { code: 'format' });
    if (!keyring.state().locked) return;
    if (typeof password !== 'string' || password === '') throw new ConnectionError(403, 'Der Schlüsselbund ist gesperrt – bitte zuerst entsperren.', { code: 'locked' });
    keyring.unlock(password);
  } catch (e) {
    if (e instanceof ConnectionError || e?.name !== 'KeyringError') throw e;
    throw new ConnectionError(e.status, e.text, { code: e.code, ...(e.retryAfter && { retryAfter: e.retryAfter }) }, e.params);
  }
}

export function createSecureAccessSessionApi({ ram, keyring = null } = {}) {
  if (!ram) throw new Error('createSecureAccessSessionApi: ram fehlt');
  const checkRememberable = (b) => {
    if (!secretOk(b.password)) throw new ConnectionError(400, 'Das Passwort ist ungültig (1 bis 23 druckbare ASCII-Zeichen).', { code: 'invalid', field: 'password' });
    if (typeof b.authCode === 'string' && b.authCode !== '' && !secretOk(b.authCode)) throw new ConnectionError(400, 'Der Authentifizierungscode ist ungültig (1 bis 23 druckbare ASCII-Zeichen).', { code: 'invalid', field: 'authCode' });
  };
  return {
    pending() {
      const p = ram.pending();
      if (!p) return null;
      let k = null;
      try { const st = p.canRemember ? keyring?.state() : null; if (st) k = { exists: st.exists, protected: st.protected, locked: st.locked, damaged: st.damaged }; } catch { }
      return { ...p, keyring: k };
    },
    list: () => ram.list(),
    put(body) {
      const b = body ?? {};
      const t = targetOf(b);
      const p = ram.pending();
      const remember = b.remember === true && !!keyring && p?.canRemember === true && p.key === t.key && p.purpose === (t.purpose ?? 'tunnel');
      if (remember) { checkRememberable(b); unlockKeyringFor(keyring, b.keyringPassword); }
      return { ...ram.set(t, { ...b, remember }), remember };
    },
    remove: (query) => ram.remove(targetOf(query)),
  };
}
