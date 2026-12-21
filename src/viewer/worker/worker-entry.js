import { createEngine } from './engine.js';

const { route } = createEngine();

self.onmessage = async (e) => {
  const { id, method, path, url, headers, body } = e.data;
  try {
    const req = new Request(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body });
    const res = await route(req, path);
    const buf = await res.arrayBuffer();
    self.postMessage({ id, status: res.status, headers: [...res.headers], body: buf }, [buf]);
  } catch (err) {
    const body = new TextEncoder().encode(JSON.stringify({ error: String(err?.message ?? err) })).buffer;
    self.postMessage({ id, status: 500, headers: [['content-type', 'application/json; charset=utf-8']], body }, [body]);
  }
};
