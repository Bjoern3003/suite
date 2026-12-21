
export class BusError extends Error {
  constructor(code, detail = '') { super(detail || code); this.code = code; this.detail = detail; }
}

export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

export const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(abortError()); return; }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(abortError()); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

export function closeSocket(s) { try { s.close(); } catch { } }
export function bind(socket, port, address) {
  return new Promise((resolve, reject) => {
    const fail = (e) => reject(e);
    socket.once('error', fail);
    socket.bind({ port, address, exclusive: false }, () => { socket.removeListener('error', fail); resolve(); });
  });
}
export const sendTo = (socket, buf, port, ip) => new Promise((resolve, reject) => { socket.send(Buffer.from(buf), port, ip, (e) => (e ? reject(e) : resolve())); });
