import { createAuth, AUTH_HEADER, t, createUpdateClient } from './bridge/editor-ui.mjs';

export class ApiError extends Error {
  constructor(status, error = {}) {
    super(error.msg ?? error.text ?? error.code ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code ?? 'error';
    this.text = error.text ?? null;
    this.params = error.params ?? null;
    this.errors = Array.isArray(error.errors) ? error.errors : [];
    this.devices = Array.isArray(error.devices) ? error.devices : [];
    const { text: _t, params: _p, msg: _m, errors: _e, devices: _d, ...rest } = error;
    this.data = { ...rest, error: this.message, code: this.code };
  }
}

const enc = encodeURIComponent;
const API = 'api/';
const RETRY_MS = 2000;
const IDLE_MS = 45000;

function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

function failure(res, data) {
  const error = data?.error ?? {};
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    const e = new ApiError(res.status, { ...error, code: error.code ?? (res.status === 403 ? 'forbidden' : 'auth') });
    if (res.status === 429 && error.text) e.message = t(error.text, error.params ?? undefined);
    return e;
  }
  return new ApiError(res.status, error);
}

export function createApi({ auth = createAuth() } = {}) {
  const dev = (sn) => `${API}devices/${enc(sn)}`;

  async function send(method, path, body, headers = {}, { raw = false } = {}) {
    const sent = auth.header()[AUTH_HEADER] ?? null;
    let res;
    try {
      res = await fetch(path, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: { ...auth.header(), ...headers, ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined && { body: raw ? body : JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, { code: 'network' });
    }
    return { res, sent };
  }

  function fileNameOf(res, fallback) {
    const cd = res.headers.get('Content-Disposition') ?? '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    if (star) { try { return decodeURIComponent(star[1]); } catch { } }
    return /filename="([^"]+)"/i.exec(cd)?.[1] ?? fallback;
  }

  const models = new Map();

  async function request(method, path, body) {
    const { res, sent } = await send(method, path, body);
    let data = null;
    try { data = await res.json(); } catch { }
    if (!res.ok) {
      if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
      throw failure(res, data);
    }
    return data;
  }

  return {
    auth: {
      async status({ password } = {}) {
        const headers = password !== undefined ? { [AUTH_HEADER]: enc(String(password)) } : {};
        let res;
        try { res = await fetch(`${API}auth`, { credentials: 'same-origin', cache: 'no-store', headers: { ...(password === undefined ? auth.header() : {}), ...headers } }); } catch { throw new ApiError(0, { code: 'network' }); }
        let data = null;
        try { data = await res.json(); } catch { }
        if (!res.ok) throw failure(res, data);
        return data;
      },
      set: (password) => auth.set(password),
      clear: () => auth.clear(),
      onLost: (fn) => auth.onLost(fn),
      stash: () => auth.stash(),
      restore: () => auth.restore(),
      get active() { return auth.active; },
    },
    snapshot: () => request('GET', `${API}snapshot`),
    devices: async () => (await request('GET', `${API}devices`)).devices,
    tunnels: async () => (await request('GET', `${API}tunnels`)).interfaces,
    products: () => request('GET', `${API}products`),
    async importKnxprod(file) {
      const { res, sent } = await send('POST', `${API}products`, file, { 'Content-Type': 'application/octet-stream', 'X-File-Name': enc(file.name ?? 'upload.knxprod') }, { raw: true });
      let data = null;
      try { data = await res.json(); } catch { }
      if (!res.ok) {
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      return data;
    },
    removeKnxprodFile: (sha8) => request('DELETE', `${API}products/file/${enc(sha8)}`),
    async downloadKnxprod(key) {
      const { res, sent } = await send('GET', `${API}products/${enc(key)}/knxprod`);
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch { }
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      return { blob: await res.blob(), name: fileNameOf(res, `${key}.knxprod`) };
    },
    async downloadAllKnxprods() {
      const { res, sent } = await send('GET', `${API}products/knxprods.zip`);
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch { }
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      return { blob: await res.blob(), name: fileNameOf(res, 'openknx-virtual-testprodukte.zip') };
    },
    master: {
    list: () => request('GET', `${API}master`),
    async upload(file) {
      const { res, sent } = await send('POST', `${API}master`, file, { 'Content-Type': 'application/octet-stream' }, { raw: true });
      let data = null;
      try { data = await res.json(); } catch { }
      if (!res.ok) {
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      return { schema: data.schema, version: data.version, relation: data.relation };
    },
    load: async (schema) => { const { schema: s, present, version, size, fetchedAt } = await request('POST', `${API}master/${enc(schema)}/load`); return { schema: s, present, version, size, fetchedAt }; },
    remove: async (schema) => { await request('DELETE', `${API}master/${enc(schema)}`); },
    async download(schema) {
      const { res, sent } = await send('GET', `${API}master/${enc(schema)}`);
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch { }
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      return { blob: await res.blob(), name: fileNameOf(res, `knx_master_${schema}.xml`) };
    },
    },
    async productModel(key, lang = null) {
      const id = `${key}|${lang ?? ''}`;
      const have = models.get(id);
      const { res, sent } = await send('GET', `${API}products/${enc(key)}/model${query({ lang })}`, undefined, have ? { 'If-None-Match': have.etag } : {});
      if (res.status === 304 && have) return have.data;
      let data = null;
      try { data = await res.json(); } catch { }
      if (!res.ok) {
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      const etag = res.headers.get('ETag');
      if (etag) models.set(id, { etag, data });
      return data;
    },
    async deviceModel(sn, lang = null) {
      const id = `dev|${sn}|${lang ?? ''}`;
      const have = models.get(id);
      const { res, sent } = await send('GET', `${dev(sn)}/model${query({ lang })}`, undefined, have ? { 'If-None-Match': have.etag } : {});
      if (res.status === 304 && have) return have.data;
      let data = null;
      try { data = await res.json(); } catch { }
      if (!res.ok) {
        if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
        throw failure(res, data);
      }
      const etag = res.headers.get('ETag');
      if (etag) models.set(id, { etag, data });
      return data;
    },
    deviceParams: (sn, lang = null) => request('GET', `${dev(sn)}/params${query({ lang })}`),
    lines: async () => (await request('GET', `${API}lines`)).lines,
    linesFor: ({ product, mask } = {}) => request('GET', `${API}lines${query({ product, mask })}`),
    settings: () => request('GET', `${API}settings`),
    updateSettings: (patch) => request('PUT', `${API}settings`, patch),
    about: () => request('GET', `${API}about`),
    update: createUpdateClient((method, sub) => send(method, `../_update${sub}`).then(({ res }) => res)),
    network: () => request('GET', `${API}network`),
    coupling: () => request('GET', `${API}coupling`),
    enabled: () => request('GET', `${API}enabled`),
    setEnabled: (on) => request('PUT', `${API}enabled`, { on: !!on }),
    sendLimit: () => request('GET', `${API}send-limit`),
    setSendLimit: (on) => request('PUT', `${API}send-limit`, { sendLimit: !!on }),
    externPorts: () => request('GET', `${API}extern-ports`),
    setExternPort: async (bus, body) => (await request('PUT', `${API}extern-ports/${enc(bus)}`, body)).externPort,
    removeExternPort: (bus) => request('DELETE', `${API}extern-ports/${enc(bus)}`),
    backboneKey: () => request('GET', `${API}backbone-key`),
    unlockKeyring: (password) => request('POST', `${API}keyring/unlock`, { password }),
    lockKeyring: () => request('POST', `${API}keyring/lock`, {}),
    telegrams: ({ line = null, since = 0, limit, kind = 'all' } = {}) => request('GET', `${API}telegrams${query({ line, since, limit, kind })}`),
    addDevice: async (spec) => (await request('POST', `${API}devices`, spec)).device,
    addCoupler: async (spec) => (await request('POST', `${API}couplers`, spec)).device,
    tables: (sn) => request('GET', `${dev(sn)}/tables`),
    removeDevice: (sn) => request('DELETE', dev(sn)),
    suggestion: ({ line = null, ia = null, serial = null, product = null, mask = null, style = null } = {}) => request('GET', `${API}suggestion${query({ line, ia, serial, product, mask, style })}`),
    changeSerial: async (sn, serial) => (await request('PUT', `${dev(sn)}/serial`, { serial })).device,
    changeFdsk: async (sn, fdsk) => (await request('PUT', `${dev(sn)}/fdsk`, { fdsk })).device,
    removeLine: (id, { recursive = false } = {}) => request('DELETE', `${API}lines/${enc(id)}${recursive ? '?recursive=1' : ''}`),
    progButton: async (sn) => (await request('POST', `${dev(sn)}/prog`)).device,
    restart: async (sn) => (await request('POST', `${dev(sn)}/restart`)).device,
    factoryReset: async (sn) => (await request('POST', `${dev(sn)}/factory`)).device,
    unload: async (sn) => (await request('POST', `${dev(sn)}/unload`)).device,
    unloadAll: async (keys) => (await request('POST', `${API}unload`, keys ? { keys } : undefined)).devices,
    changeIa: async (sn, ia) => (await request('PUT', `${dev(sn)}/ia`, { ia })).device,
    changeMaxApdu: async (sn, body) => (await request('PUT', `${dev(sn)}/max-apdu`, body)).device,
    changeFaults: async (sn, faults) => (await request('PUT', `${dev(sn)}/faults`, { faults })).device,
    move: async (sn, target) => (await request('POST', `${dev(sn)}/move`, target)).device,
    power: async (sn, on) => (await request('POST', `${dev(sn)}/power`, { on: !!on })).device,

    openEvents({ line = null, kind = 'all', telegrams = true } = {}, { onBatch, onState = () => {} } = {}) {
      const path = `${API}events${query({ line, kind: kind === 'all' ? null : kind, telegrams: telegrams ? null : 0 })}`;
      const ac = new AbortController();
      let closed = false;
      let current = null;
      const pause = () => new Promise((resolve) => {
        const done = () => { clearTimeout(id); ac.signal.removeEventListener('abort', done); resolve(); };
        const id = setTimeout(done, RETRY_MS);
        ac.signal.addEventListener('abort', done, { once: true });
      });

      async function run() {
        while (!closed) {
          const sent = auth.header()[AUTH_HEADER] ?? null;
          const conn = new AbortController();
          current = conn;
          let idle = null;
          const arm = () => { clearTimeout(idle); idle = setTimeout(() => conn.abort(), IDLE_MS); };
          try {
            arm();
            const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'text/event-stream', ...auth.header() }, signal: conn.signal });
            if (!res.ok) {
              let data = null;
              try { data = await res.json(); } catch { }
              if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
              onState('retry');
            } else {
              onState('open');
              await readStream(res.body, (packet) => onBatch?.(packet), arm);
              if (!closed) onState('retry');
            }
          } catch { if (!closed) onState('retry'); }
          clearTimeout(idle);
          if (!closed) await pause();
        }
      }
      run();
      return { close() { closed = true; ac.abort(); current?.abort(); onState('closed'); } };
    },
  };
}

async function readStream(body, onPacket, onChunk = () => {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    onChunk();
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!/^event: batch$/m.test(block)) continue;
      const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
      try { onPacket(JSON.parse(data)); } catch { }
    }
  }
}
