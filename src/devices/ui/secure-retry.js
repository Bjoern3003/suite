import { handleSecureError, isSecureAccessCode } from '../../shared/ui/secure-access-prompt.js';

const MAX_ASKS = 3;
const retryable = (name) => name.startsWith('files') && name !== 'filesCancel';

export function withSecureAccess(api, { host = null, handle = handleSecureError } = {}) {
  const wrapped = { ...api };
  for (const [name, fn] of Object.entries(api)) {
    if (typeof fn !== 'function' || !retryable(name)) continue;
    wrapped[name] = async (...args) => {
      let error;
      try { return await fn(...args); } catch (e) { if (!isSecureAccessCode(e?.code)) throw e; error = e; }
      for (let asked = 0; asked < MAX_ASKS; asked += 1) {
        let outcome = null;
        let last = error;
        const handled = await handle({
          api, code: error.code, host,
          retry: async () => { try { outcome = { value: await fn(...args) }; } catch (e) { if (!isSecureAccessCode(e?.code)) throw e; last = e; outcome = { again: true }; } },
        });
        if (outcome && 'value' in outcome) return outcome.value;
        if (!outcome?.again || !handled) throw last;
        error = last;
      }
      throw error;
    };
  }
  return wrapped;
}
