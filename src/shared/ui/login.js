import { askLogin } from './login-screen.js';
import { t } from './i18n.js';

export const THROTTLE_MAX_WAIT_MS = 30000;
const THROTTLE_MAX_STEP_S = 15;

export function throttleWaitMs(e) {
  if (e?.status !== 429 || (e.code ?? e.data?.code) !== 'throttle') return null;
  const s = Number(e.data?.retryAfter ?? e.params?.s);
  return (Number.isFinite(s) && s >= 1 ? Math.min(Math.ceil(s), THROTTLE_MAX_STEP_S) : 1) * 1000;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createLogin({ api, ask = askLogin, logo = '', productName, hint, wait = sleep }) {
  const state = { dialog: null };

  async function verify(password) {
    try {
      const s = await api.auth.status({ password });
      if (s.ok || !s.required) { api.auth.set(password); return ''; }
      return t('Falsches Passwort.');
    } catch (e) {
      return e instanceof TypeError || [502, 503, 504].includes(e?.status) ? t('Server nicht erreichbar.') : (e?.message || t('Anmeldung fehlgeschlagen.'));
    }
  }

  async function prompt() {
    while (!(await ask({ verify, logo, ...(productName ? { productName } : {}), ...(hint ? { hint } : {}) }))) { }
  }

  function run() {
    state.dialog ??= prompt().finally(() => { state.dialog = null; });
    return state.dialog;
  }

  return {
    async ensure({ tolerate = () => false } = {}) {
      let s;
      let waited = 0;
      for (;;) {
        try { s = await api.auth.status(); break; } catch (e) {
          if (tolerate(e)) return;
          const ms = throttleWaitMs(e);
          if (ms === null || waited + ms > THROTTLE_MAX_WAIT_MS) throw e;
          waited += ms;
          await wait(ms);
        }
      }
      if (!s.required || s.ok) return;
      api.auth.clear();
      await run();
    },
    watch() { return api.auth.onLost(() => { run(); }); },
  };
}
