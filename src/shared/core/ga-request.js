export const GA_REQUEST_TYPE = 'application/x-openknx-ga-request';
export const GA_REQUEST_EVENT = 'openknx:ga-request';

export const isGaRequest = (dt) => !!dt && [...(dt.types ?? [])].includes(GA_REQUEST_TYPE);

export function setGaRequest(dt, { token, step }) {
  dt?.setData?.(GA_REQUEST_TYPE, JSON.stringify({ token, step }));
}

export function readGaRequest(dt) {
  try {
    const v = JSON.parse(dt?.getData?.(GA_REQUEST_TYPE) || 'null');
    return v && typeof v.token === 'string' && v.token && typeof v.step === 'string' ? { token: v.token, step: v.step } : null;
  } catch { return null; }
}
