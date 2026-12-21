const GUELTIG = /^[A-Za-z0-9-]{1,64}$/;

export function windowOf(req) {
  const v = req?.headers?.['x-openknx-window'];
  return typeof v === 'string' && GUELTIG.test(v) ? v : null;
}
