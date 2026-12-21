
export const SPLASH_STYLE_HASH = 'sha256-37sxwO7ZNlaGPVBtb7GTuvErV4/TX7s72MEF93O94qY=';

const COMMON = [
  ['default-src', ["'none'"]],
  ['script-src', ["'self'", "'unsafe-eval'"]],
  ['connect-src', ["'self'"]],
  ['style-src', ["'self'", `'${SPLASH_STYLE_HASH}'`]],
  ['img-src', ["'self'", 'blob:', 'data:']],
  ['font-src', ["'self'"]],
  ['manifest-src', ["'self'"]],
  ['base-uri', ["'none'"]],
  ['form-action', ["'none'"]],
];

const ONLINE_ENDPOINT = /^https?:\/\/[a-z0-9.\-[\]:]+\/[A-Za-z0-9/_.-]*$/i;

export function pageCsp(variant, opts = {}) {
  if (!['editor', 'viewer', 'virtual', 'styleguide'].includes(variant)) throw new Error(`pageCsp: unbekannte Variante ${variant}`);
  const meta = variant === 'viewer' || variant === 'styleguide';
  const worker = ['worker-src', meta ? ["'self'", 'data:'] : ['data:']];
  const parts = [COMMON[0], COMMON[1], worker, ...COMMON.slice(2)];
  if (variant === 'editor' && typeof opts.onlineEndpoint === 'string' && ONLINE_ENDPOINT.test(opts.onlineEndpoint)) {
    const i = parts.findIndex(([k]) => k === 'connect-src');
    parts[i] = ['connect-src', [...parts[i][1], opts.onlineEndpoint]];
  }
  if (!meta) parts.push(['frame-ancestors', ["'none'"]]);
  return parts.map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
}
