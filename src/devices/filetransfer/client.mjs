import {
  CMD, FEATURE, HEARTBEAT_MS, FileTransferError, pathBytes, uploadStart, uploadPacket, UPLOAD_END, downloadStart, downloadRequest, checkStatus, checkUploadAck,
  parseDownloadStart, parseDownloadPacket, parseDirEntry, isSafeEntryName, parseFileInfo, parseVersion, maxPayload, concat,
} from './protocol.mjs';
import { fileCrc32 } from '../checksum/crc.mjs';

export const CLIENT_MAJOR = 0;
export const FILE_TIMING = Object.freeze({ retries: 3, restarts: 2, retryPauseMs: 200, minPkg: 32, infoReplyMs: 20000, featuresReplyMs: 2000, listRestarts: 2, rateWindowMs: 10000 });

const TRANSIENT = new Set(['noReply', 'closed', 'crc', 'sequence', 'badResponse']);
const defaultSleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});
const NONE = new Uint8Array(0);

export function normalizeTreePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  const out = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return `/${out.join('/')}`;
}

export function createFileTransferClient({ transport, pkg: defaultPkg = null, timing = {}, now = () => Date.now(), sleep = defaultSleep, log = () => {} } = {}) {
  const T = { ...FILE_TIMING, ...timing };
  let featuresCache = null;
  let lastCall = now();

  async function invoke(pid, data, { reply = 'required', replyMs, signal = null } = {}) {
    if (signal?.aborted) throw new FileTransferError('aborted');
    try {
      const r = await transport.invoke(pid, data, { reply, ...(replyMs !== undefined && { replyMs }) });
      lastCall = now();
      return r;
    } catch (e) {
      if (e instanceof FileTransferError) throw e;
      if (e?.name === 'AbortError') throw new FileTransferError('aborted');
      if (e?.code === 'noReply' || e?.code === 'closed') throw Object.assign(new FileTransferError(e.code), { acked: e.acked });
      if (e?.code === 'blockTooLong') throw new FileTransferError('pathTooLong');
      throw e;
    }
  }
  const call = async (pid, data, opts) => checkStatus(await invoke(pid, data, opts));
  const send = (pid, data, signal) => invoke(pid, data, { reply: 'none', signal });
  const cancelQuiet = async () => { try { await transport.invoke(CMD.cancel, NONE, { reply: 'none' }); } catch { } };

  function pickPkg(requested) {
    const cap = maxPayload(transport.apdu());
    if (cap < 8) throw new FileTransferError('apduTooSmall');
    const want = Number.isInteger(requested) && requested > 0 ? requested : Number.isInteger(defaultPkg) && defaultPkg > 0 ? defaultPkg : cap;
    return Math.max(1, Math.min(want, cap));
  }
  async function ready() {
    if (!transport.open) return;
    try { await transport.open(); } catch (e) {
      if (e instanceof FileTransferError) throw e;
      if (e?.name === 'AbortError') throw new FileTransferError('aborted');
      if (e?.code === 'noReply' || e?.code === 'closed') throw Object.assign(new FileTransferError(e.code), { acked: e.acked });
      throw e;
    }
  }

  function meter(total, onProgress, base = 0) {
    const samples = [{ t: now(), b: base }];
    return (done, phase = 'transfer') => {
      const t = now();
      samples.push({ t, b: done });
      while (samples.length > 2 && t - samples[0].t > T.rateWindowMs) samples.shift();
      const first = samples[0];
      const dt = t - first.t;
      const rate = dt > 0 ? Math.round(((done - first.b) * 1000) / dt) : 0;
      onProgress?.({ phase, done, total, rate, etaS: rate > 0 ? Math.ceil((total - done) / rate) : null });
    };
  }

  async function packet(step, { recover = null, signal = null, first = false, at = null } = {}) {
    let errors = 0;
    let recovered = 0;
    let last = null;
    for (;;) {
      if (signal?.aborted) throw new FileTransferError('aborted');
      try {
        if (recover && now() - lastCall >= HEARTBEAT_MS) { log('file transfer: pause longer than the heartbeat, restarting'); lastCall = now(); await recover(); }
        return await step();
      } catch (e) {
        if (!(e instanceof FileTransferError)) throw e;
        if (e.device === 0x43 && recover && recovered < T.restarts) { recovered += 1; log(`file transfer: device closed the file, restarting (${recovered})`); await recover(); continue; }
        if (!TRANSIENT.has(e.code)) throw e;
        last = e;
        errors += 1;
        const what = `${at ? `packet ${at.seq} (byte ${at.pos}) ` : ''}${e.code}${e.code === 'noReply' ? (e.acked === true ? ' (acked)' : e.acked === false ? ' (not acked)' : '') : ''}`;
        if (errors > T.retries) {
          log(`file transfer: ${what}, giving up after ${T.retries} retries`);
          const out = new FileTransferError('tooManyErrors', { params: null });
          out.cause = last;
          out.firstPacket = first;
          throw out;
        }
        log(`file transfer: ${what}, retry ${errors}/${T.retries}`);
        await sleep(T.retryPauseMs, signal);
      }
    }
  }

  async function version() {
    const v = parseVersion(await invoke(CMD.version, NONE, { reply: 'required' }));
    return { ...v, compatible: v.major === CLIENT_MAJOR };
  }

  const forgetFeatures = () => { featuresCache = null; };

  async function features() {
    if (featuresCache) return featuresCache;
    let bits = null;
    try {
      const r = await invoke(CMD.features, NONE, { reply: 'optional', replyMs: T.featuresReplyMs });
      if (r && r.length >= 1) bits = r[0];
    } catch (e) {
      if (e.code !== 'noReply') throw e;
    }
    featuresCache = bits === null ? { bits: 0, resume: false, update: false, legacy: true } : { bits, resume: !!(bits & FEATURE.resume), update: !!(bits & FEATURE.update), legacy: false };
    return featuresCache;
  }

  async function probe() {
    let v;
    try { v = await version(); } catch (e) {
      if (e instanceof FileTransferError && e.code === 'noReply') throw new FileTransferError(e.acked === false ? 'unreachable' : 'noFileTransfer');
      if (e instanceof FileTransferError && (e.code === 'closed' || e.code === 'badResponse')) throw new FileTransferError('noFileTransfer');
      throw e;
    }
    return { version: v, features: await features() };
  }

  async function exists(path) {
    const r = await call(CMD.exists, pathBytes(path));
    if (r.length < 2) throw new FileTransferError('badResponse');
    return r[1] === 1;
  }

  async function info(path) {
    return parseFileInfo(await invoke(CMD.info, pathBytes(path), { reply: 'required', replyMs: T.infoReplyMs }));
  }

  async function list(path, { signal = null } = {}) {
    const start = pathBytes(path);
    for (let attempt = 0; ; attempt += 1) {
      await cancelQuiet();
      const out = [];
      try {
        let entry = parseDirEntry(await invoke(CMD.list, start, { reply: 'required', signal }));
        while (entry) {
          if (isSafeEntryName(entry.name)) out.push(entry);
          entry = parseDirEntry(await invoke(CMD.list, NONE, { reply: 'required', signal }));
        }
        return out;
      } catch (e) {
        await cancelQuiet();
        if (!(e instanceof FileTransferError) || !TRANSIENT.has(e.code) || attempt >= T.listRestarts || signal?.aborted) throw e;
        await sleep(T.retryPauseMs, signal);
      }
    }
  }

  async function remove(path) { return call(CMD.remove, pathBytes(path)); }
  async function mkdir(path) { return call(CMD.mkdir, pathBytes(path)); }
  async function rmdir(path) { return call(CMD.rmdir, pathBytes(path)); }
  async function removeTree(path, { signal = null, onProgress = null, maxDepth = 32 } = {}) {
    const root = normalizeTreePath(path);
    if (root === null || root === '/') throw new FileTransferError('pathInvalid');
    const plan = [];
    const walk = async (dir, depth) => {
      if (depth > maxDepth) throw new FileTransferError('tooDeep', { params: { max: maxDepth } });
      const entries = await list(dir, { signal });
      const base = dir === '/' ? '' : dir;
      for (const e of entries) if (e.type === 'file') plan.push({ type: 'file', path: `${base}/${e.name}` });
      for (const e of entries) if (e.type === 'dir') await walk(`${base}/${e.name}`, depth + 1);
      plan.push({ type: 'dir', path: dir });
    };
    await walk(root, 0);
    const out = { removed: 0, files: 0, dirs: 0 };
    onProgress?.({ phase: 'remove', done: 0, total: plan.length, path: root });
    for (const item of plan) {
      if (signal?.aborted) throw new FileTransferError('aborted');
      if (item.type === 'file') await remove(item.path); else await rmdir(item.path);
      out.removed += 1;
      out[item.type === 'file' ? 'files' : 'dirs'] += 1;
      onProgress?.({ phase: 'remove', done: out.removed, total: plan.length, path: item.path });
    }
    return out;
  }
  async function rename(from, to) { return call(CMD.rename, concat(pathBytes(from), pathBytes(to))); }
  async function format() { return call(CMD.format, NONE); }
  const cancel = () => cancelQuiet();

  async function download(path, { pkg: want, sink = null, signal = null, onProgress = null, onStart = null, have = 0 } = {}) {
    await ready();
    let size = pickPkg(want);
    let announced = false;
    const once = async (x) => { if (announced) return; announced = true; await onStart?.(x); };
    for (;;) {
      try {
        return { ...(await downloadWith(path, size, { sink, signal, onProgress, onStart: once, have })), pkg: size };
      } catch (e) {
        if ((e.device === 0x04 || (e.firstPacket && !(have > 0))) && size > T.minPkg * 2 - (e.device === 0x04 ? 1 : 0) && !signal?.aborted) { size = Math.max(T.minPkg, size >> 1); log(`file transfer: smaller packets (${size})`); continue; }
        throw e;
      }
    }
  }
  async function downloadWith(path, n, { sink, signal, onProgress, onStart, have = 0 }) {
    const chunks = [];
    const put = sink ?? ((c) => { chunks.push(Uint8Array.from(c)); });
    let total = 0;
    let received = 0;
    let seq = 1;
    const begin = async () => {
      for (let tries = 0; ; tries += 1) {
        try { return parseDownloadStart(await invoke(CMD.download, downloadStart({ pkg: n, path }), { signal })); } catch (e) {
          if (e.device === 0x41 && tries < 1) { await cancelQuiet(); continue; }
          throw e;
        }
      }
    };
    try {
      total = await begin();
      if (total > 65535 * n) throw new FileTransferError('tooLarge');
      const from = total > 0 && have > 0 ? Math.min(Math.floor(have / n), Math.floor((total - 1) / n)) * n : 0;
      received = from; seq = from / n + 1;
      await onStart?.({ size: total, from });
      const progress = meter(total, onProgress, from);
      progress(from);
      if (total === 0) { try { await invoke(CMD.download, downloadRequest(1), { signal }); } catch { } return { bytes: 0, size: 0, data: sink ? null : new Uint8Array(0) }; }
      while (received < total) {
        const want = Math.min(n, total - received);
        const data = await packet(async () => parseDownloadPacket(await invoke(CMD.download, downloadRequest(seq), { signal }), seq), {
          signal, first: seq === from / n + 1, at: { seq, pos: received },
          recover: async () => { await begin(); },
        });
        if (data.length === 0 || (data.length < want && received + data.length < total)) throw new FileTransferError('badResponse');
        const take = Math.min(data.length, total - received);
        await put(take === data.length ? data : data.subarray(0, take));
        received += take;
        seq += 1;
        progress(received);
      }
      return { bytes: received, size: total, from, data: sink ? null : concat(...chunks) };
    } catch (e) {
      await cancelQuiet();
      throw e;
    }
  }

  async function upload(path, data, { pkg: want, resume = true, verify = true, signal = null, onProgress = null, onStart = null } = {}) {
    const buf = data instanceof Uint8Array ? data : Uint8Array.from(data);
    pathBytes(path);
    await ready();
    let size = pickPkg(want);
    for (;;) {
      try {
        return { ...(await uploadWith(path, buf, size, { resume, verify, signal, onProgress, onStart })), pkg: size };
      } catch (e) {
        if ((e.firstPacket || e.device === 0x04) && size > T.minPkg * 2 - (e.device === 0x04 ? 1 : 0) && !signal?.aborted) { size = Math.max(T.minPkg, size >> 1); log(`file transfer: smaller packets (${size})`); continue; }
        throw e;
      }
    }
  }
  async function uploadWith(path, buf, n, { resume, verify, signal, onProgress, onStart }) {
    const f = await features();
    const total = buf.length;
    const packets = Math.ceil(total / n);
    if (packets > 65535) throw new FileTransferError('tooLarge');
    let from = 0;
    if (resume && f.resume && total > 0) {
      try {
        const dev = await info(path);
        if (dev.size > 0 && dev.size <= total && fileCrc32(buf.subarray(0, dev.size)) === dev.crc32) {
          if (dev.size === total) { onStart?.({ from: total, total, pkg: n }); return { bytes: total, resumedFrom: total, skipped: true, device: dev, crcOk: true }; }
          from = Math.floor(dev.size / n) * n;
        }
      } catch (e) {
        if (!(e instanceof FileTransferError) || e.device !== 0x42) throw e;
      }
    }
    onStart?.({ from, total, pkg: n });
    const begin = async (resumeNow) => {
      for (let tries = 0; ; tries += 1) {
        try { checkStatus(await invoke(CMD.upload, uploadStart({ pkg: n, resume: resumeNow, path, legacy: f.legacy }), { signal })); return; } catch (e) {
          if (e.device === 0x41 && tries < 1) { await cancelQuiet(); continue; }
          throw e;
        }
      }
    };
    const progress = meter(total, onProgress, from);
    try {
      await begin(from > 0);
      let seq = from / n + 1;
      let sent = from;
      progress(sent);
      while (sent < total) {
        const payload = buf.subarray(sent, Math.min(total, sent + n));
        const frame = uploadPacket(seq, payload);
        await packet(async () => checkUploadAck(await invoke(CMD.upload, frame, { signal }), seq, frame), {
          signal, first: seq === from / n + 1, at: { seq, pos: sent },
          recover: f.resume ? async () => { await begin(true); } : null,
        });
        sent += payload.length;
        seq += 1;
        progress(sent);
      }
      await invoke(CMD.upload, UPLOAD_END, { reply: 'optional', replyMs: 1500, signal });
    } catch (e) {
      await cancelQuiet();
      throw e;
    }
    let device = null;
    let crcOk = null;
    if (verify) {
      device = await info(path);
      if (device.size !== total) throw new FileTransferError('sizeMismatch', { params: { size: device.size, expected: total } });
      crcOk = device.crc32 === fileCrc32(buf);
    }
    return { bytes: total, resumedFrom: from, skipped: false, device, crcOk };
  }

  async function fwUpdate(path, { signal = null } = {}) {
    const f = await features();
    if (!f.update) throw new FileTransferError('noUpdateSupport');
    await send(CMD.fwUpdate, pathBytes(path), signal);
  }

  return { version, features, forgetFeatures, probe, exists, list, info, download, upload, remove, removeTree, rename, mkdir, rmdir, format, cancel, fwUpdate };
}
