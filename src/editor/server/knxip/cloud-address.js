export const CLOUD_MAPPING_URL = 'https://openapi.knx.org/v1/serviceMapping/cloudconnect/';
export const LOOKUP_MS = 8000;
const MAX_ANSWER = 4096;

export function parseCloudAddress(text) {
  try {
    const value = JSON.parse(text);
    if (typeof value !== 'string' || value.length > 1000) return null;
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) return null;
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url;
  } catch { return null; }
}

export function lookupCloudAddress({ serial, request, signal, timeoutMs = LOOKUP_MS }) {
  return new Promise((resolve, reject) => {
    const fail = (why) => reject(new Error(why));
    const limit = setTimeout(() => { req.destroy(); fail('timeout'); }, timeoutMs);
    limit.unref?.();
    const req = request(new URL(serial, CLOUD_MAPPING_URL), { agent: false, signal, headers: { Accept: 'application/json' } });
    req.on('close', () => clearTimeout(limit));
    req.on('error', (e) => fail(e?.code ?? 'connect'));
    req.on('response', (res) => {
      if (res.statusCode !== 200) { fail(`HTTP ${res.statusCode}`); req.destroy(); return; }
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; if (text.length > MAX_ANSWER) { fail('size'); req.destroy(); } });
      res.on('error', (e) => fail(e?.code ?? 'connect'));
      res.on('end', () => { const url = parseCloudAddress(text); if (url) resolve(url); else fail('address'); });
    });
    req.end();
  });
}
