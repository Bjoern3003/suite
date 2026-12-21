import { createSecureAccessRam } from './secure-access-ram.js';

export function createSecureAccess({ keyring = null, ram = createSecureAccessRam(), log = (m) => console.warn(m), projectSource = null, legacySources = () => [] } = {}) {
  const slotOf = (tg) => `${tg?.key}|${tg?.purpose === 'management' ? 'management' : 'tunnel'}`;
  const skip = new Set();

  function fromRam(tg) {
    const a = ram.get(tg);
    if (!a || !a.remember) return a;
    const { remember: _r, remembered, ...rest } = a;
    return { ...rest, confirm: ({ tunnelIa = null } = {}) => remember(tg, a, tunnelIa, remembered) };
  }
  function withDiscard(tg, a, extra = {}) {
    return { ...a, ...extra, discard: () => { skip.add(slotOf(tg)); ram.wrong(tg); } };
  }
  function remember(tg, a, tunnelIa, remembered) {
    try {
      if (!keyring) return;
      if (!tg?.hostIa) { log('Schlüsselbund: Zugang nicht gemerkt – die Individualadresse der Schnittstelle ist nicht bekannt.', { code: 'noHostIa' }); remembered(); return; }
      if (tg.purpose === 'management') keyring.addManagement({ host: tg.hostIa, password: a.password, authCode: a.authCode, serial: tg.serial ?? null });
      else if (tunnelIa) keyring.addInterface({ host: tg.hostIa, tunnelIa, user: a.user, password: a.password, authCode: a.authCode });
      else { log('Schlüsselbund: Zugang nicht gemerkt – die Tunneladresse ist nicht bekannt.', { code: 'noTunnelIa' }); remembered(); return; }
      remembered();
    } catch (e) {
      log(`Schlüsselbund: Zugang nicht gemerkt (${e?.code ?? 'Fehler'}).`, { code: 'notRemembered', reason: e?.code ?? 'error' });
      if (e?.code === 'invalid' || e?.code === 'format') remembered();
    }
  }
  function refresh(tg, a, tunnelIa) {
    try {
      if (!keyring || tg.purpose === 'management' || !tunnelIa) return;
      const old = keyring.state().interfaces.find((i) => i.host === tg.hostIa && i.user === a.user && i.tunnelIa);
      if (old && old.tunnelIa !== tunnelIa) keyring.addInterface({ host: tg.hostIa, tunnelIa, user: a.user, password: a.password, authCode: a.authCode });
    } catch (e) { log(`Schlüsselbund: Tunneladresse nicht aktualisiert (${e?.code ?? 'Fehler'}).`, { code: 'notRefreshed', reason: e?.code ?? 'error' }); }
  }

  const sources = [
    async (tg) => { try { return projectSource ? (await projectSource(tg)) ?? null : null; } catch { return null; } },
    (tg) => {
      try {
        if (!keyring || !(tg?.hostIa || tg?.serial) || skip.has(slotOf(tg))) return null;
        const a = keyring.findInterface({ hostIa: tg.hostIa ?? null, serial: tg.serial ?? null, tunnelIa: null, purpose: tg.purpose === 'management' ? 'management' : 'tunnel' });
        return a ? withDiscard(tg, a, { confirm: ({ tunnelIa = null } = {}) => refresh(tg, a, tunnelIa) }) : null;
      } catch { return null; }
    },
    ...legacySources({ withDiscard, skipped: (tg) => skip.has(slotOf(tg)) }),
    (tg) => fromRam(tg),
  ];

  return {
    async resolve(tg) {
      for (const source of sources) {
        const found = await source(tg);
        if (found) return found;
      }
      ram.miss(tg);
      return null;
    },
    async candidates(tg) {
      const out = [];
      const add = (a, source) => { if (a && Number.isInteger(a.user) && a.password) out.push({ user: a.user, password: a.password, authCode: a.authCode ?? null, source }); };
      try { if (projectSource && tg?.serial) add(await projectSource({ ...tg, purpose: 'tunnel' }), 'project'); } catch { }
      try { if (keyring && (tg?.hostIa || tg?.serial)) add(keyring.findInterface({ hostIa: tg.hostIa ?? null, serial: tg.serial ?? null, tunnelIa: null, purpose: 'tunnel' }), 'keyring'); } catch { }
      return out;
    },
    ram,
    keyring,
  };
}
