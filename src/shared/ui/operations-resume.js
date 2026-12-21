export function createOperationsResume({ api, onError = () => {} }) {
  const handlers = new Map();
  let running = null;
  let listFailed = false;
  let again = false;

  const report = (e, entry) => { try { onError(e, entry); } catch { } };

  async function once() {
    let data;
    try { data = await api.operations.list(); } catch (e) {
      if (!listFailed) { listFailed = true; report(e, null); }
      return;
    }
    listFailed = false;
    for (const entry of data?.operations ?? []) {
      const fn = handlers.get(entry.kind);
      if (!fn) continue;
      try {
        if (!api.operations.claim(entry.id)) continue;
        Promise.resolve(fn(entry)).catch((e) => report(e, entry));
      } catch (e) { report(e, entry); }
    }
  }

  async function loop() {
    do { again = false; await once(); } while (again);
  }

  return {
    register(kind, fn) {
      if (handlers.has(kind)) throw new Error(`Fortsetzung für „${kind}“ schon angemeldet`);
      handlers.set(kind, fn);
    },
    run() {
      if (!api?.operations) return Promise.resolve();
      if (running) { again = true; return running; }
      running = loop().finally(() => { running = null; });
      return running;
    },
  };
}
