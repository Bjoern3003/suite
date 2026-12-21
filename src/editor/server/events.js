
export function createEvents({ boot, dev = false, pingMs = 20000 } = {}) {
  const clients = new Set();
  let closed = false;
  let timer = null;
  let rev = 0;

  const ping = () => { for (const res of clients) res.write(': ping\n\n'); };
  const startTimer = () => {
    if (timer) return;
    timer = setInterval(ping, pingMs);
    timer.unref?.();
  };
  const stopTimer = () => { if (timer) { clearInterval(timer); timer = null; } };

  const frame = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

  return {
    route(req, res) {
      if (closed) return res.status(503).end();
      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      res.write(frame('hello', { boot, dev: !!dev, rev }));
      clients.add(res);
      startTimer();
      res.on('close', () => {
        clients.delete(res);
        if (!clients.size) stopTimer();
      });
    },
    send(type, data = {}) {
      if (type === 'reload') rev++;
      const text = frame(type, data);
      for (const res of clients) res.write(text);
    },
    closeAll() {
      closed = true;
      stopTimer();
      for (const res of [...clients]) res.end();
      clients.clear();
    },
    get size() { return clients.size; },
  };
}
