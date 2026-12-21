const API_RAW = /^\/api(\/|\?|#|$)/i;
const API_PATH = /^\/api(\/|$)/i;

export const isApiRequest = (rawUrl, pathname) => API_RAW.test(String(rawUrl ?? '')) || API_PATH.test(String(pathname ?? ''));
