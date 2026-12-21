export const DEV_HOST_DEFAULT = '127.0.0.1';
export function devHost(env = process.env) {
  const h = String(env.OPENKNX_DEV_HOST ?? '').trim();
  return h || DEV_HOST_DEFAULT;
}
export const devHostLabel = (host) => (['127.0.0.1', '0.0.0.0', '::', '::1'].includes(host) ? 'localhost' : host.includes(':') ? `[${host}]` : host);
