import { transferSymbols, TransferError } from '../../core/symbol-transfer.js';
import { symbolDeviceOf } from '../../core/symbol-devices.js';
import { sentName } from '../../core/symbol-names.js';
import { parseSent, serializeSent } from '../../core/symbol-sent.js';
import { parseAddress } from '../../../shared/core/line-scan.js';

const failure = (code, more = {}) => Object.assign(new Error(code), { code, ...more });
function failureOf(e) {
  if (!(e instanceof TransferError)) return e;
  if (e.code === 'canceled') return failure('canceled');
  const { params, detail, code, message } = e.cause ?? {};
  return failure(e.code, { params: { ...params, phase: e.phase }, ...((detail || (e.cause && !code)) && { detail: detail || message }) });
}

export function createSymbolsWrite({ deviceBus, deviceOf, projects, transfer = transferSymbols }) {
  function check(project, deviceId, extension) {
    const dev = deviceOf(project, deviceId);
    if (!dev) return { code: 'notFound' };
    const target = symbolDeviceOf(extension, dev.appId);
    if (!target) return { code: 'extension' };
    return dev.address ? { count: target.count, addinId: target.addinId, address: dev.address } : { code: 'noAddress' };
  }

  function saveSent(project, { addinId, count, address }, done) {
    if (!done.length) return null;
    try {
      const name = sentName(parseAddress(address));
      if (!name) return null;
      const sent = parseSent(projects.getAddinData(project, addinId, name), count);
      for (const { slot, expectedCrc } of done) sent[slot] = expectedCrc;
      projects.setAddinData(project, addinId, name, serializeSent(sent));
      return null;
    } catch (e) { return { code: e?.extra?.code ?? e?.code ?? 'project', detail: String(e?.message ?? e) }; }
  }

  async function run({ project, device, data, signal, onSource = () => {}, onProgress = () => {} }) {
    const target = check(project, device, data.extension);
    if (target.code) throw failure(target.code === 'noAddress' ? 'noAddress' : 'invalidDevices');
    const own = { project, deviceId: device };
    const total = data.symbols.length;
    const { sessionId, source } = await deviceBus.open({ ...own, address: target.address, task: true });
    let results;
    try {
      onSource(source ?? null);
      if (signal?.aborted) throw failure('canceled');
      const bus = {
        propRead: (o) => deviceBus.propRead(sessionId, { ...own, ...o }),
        propWrite: ({ data: bytes, ...o }) => deviceBus.propWrite(sessionId, { ...own, ...o, bytes }),
        restart: () => deviceBus.restart(sessionId, own),
      };
      const progress = (done, steps) => onProgress({ work: { done, total: steps }, symbols: { done: Math.min(total, Math.max(0, done - 1)), total } });
      ({ results } = await transfer({ bus, symbols: data.symbols, signal, onProgress: progress }));
    } catch (e) { throw failureOf(e); } finally { await deviceBus.close(sessionId, own).catch(() => {}); }
    const sentError = saveSent(project, target, results.filter((x) => x.ok));
    const slots = results.filter((x) => !x.ok).map((x) => x.slot);
    return { item: sentError ? { sentError } : {}, ...(slots.length && { error: { code: 'symbolsCrc', params: { slots } } }) };
  }

  return { check, run };
}
