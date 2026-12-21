import fs from 'node:fs';
import { createSecureAccessRam } from '../../../shared/server/knxip/secure-access-ram.js';
import { createSecureAccess as createSharedSecureAccess } from '../../../shared/server/knxip/secure-access.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';

const KEY_RE = /^tunnel:[0-9.]{7,15}:\d{1,5}$/;

export function createSecureAccess({ dataDir, projectAccess = null, keyring = null, ram = createSecureAccessRam(), log = (m) => console.warn(m) } = {}) {
  if (!dataDir) throw new Error('createSecureAccess: dataDir fehlt');
  const FILE = dataLayout(dataDir).editor.secureAccess;

  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      const out = {};
      for (const [k, v] of Object.entries(j?.entries ?? {})) {
        if (KEY_RE.test(k) && v && Number.isInteger(v.user) && v.user >= 1 && v.user <= 127) out[k] = { user: v.user, password: typeof v.password === 'string' ? v.password : '', authCode: typeof v.authCode === 'string' && v.authCode ? v.authCode : null };
      }
      return out;
    } catch { return {}; }
  }

  return createSharedSecureAccess({
    keyring, ram, log,
    projectSource: (tg) => (tg?.serial && projectAccess ? projectAccess(tg.serial, { purpose: tg.purpose ?? null }) : null),
    legacySources: ({ withDiscard, skipped }) => [(tg) => { const own = skipped(tg) ? null : load()[tg?.key]; return own ? withDiscard(tg, own) : null; }],
  });
}
