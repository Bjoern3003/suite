import { nimmPasswort, nimmInsecure } from '../../shared/server/access/passwort-arg.js';
import { isLoopbackHost } from '../../shared/server/suite/config.js';
import { randomPassword, resolvePassword, insecureFromEnv, passwordGivenFromEnv, throttleOf } from '../../shared/server/access/password-source.js';

export { randomPassword };

export function resolveEditorPassword({ argv = [], env = process.env, dev = false, host = '127.0.0.1', generate } = {}) {
  const pw = nimmPasswort(argv);
  if (pw.fehler) return { error: pw.fehler };
  const ins = nimmInsecure(pw.rest);
  const given = pw.wert ?? passwordGivenFromEnv(env);
  const insecure = ins.insecure || insecureFromEnv(env);
  const r = resolvePassword({ given, insecure, dev: dev && given === '' && isLoopbackHost(host), ...(generate && { generate }) });
  return { password: r.password, source: r.source, throttle: throttleOf(r.source), rest: ins.rest };
}
