
export const ONLINE_CAP_PATH = '/api/diagnostics/device/online/cap';

export function isOnlineCapCall(req) {
  return req?.method === 'POST' && req.originalUrl === ONLINE_CAP_PATH && req.headers?.origin === 'null';
}
