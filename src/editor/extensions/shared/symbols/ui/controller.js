import { pt, t, tn } from '../../../../../shared/ui/i18n.js';
import { symbolsErrorText, symbolsProgressText } from '../../../../../shared/ui/symbols-text.js';
import { deviceBusyText } from '../../../../../shared/ui/device-busy-note.js';
import { SIZE, DATA_BYTES, crcOf, invertSymbol, bmpFromGray, toDeviceData, toGray, withCrc } from '../../../../core/symbol-format.js';
import { applyChanges } from '../store.js';
import { TransferError, readSymbols } from '../../../../core/symbol-transfer.js';
import { getSent, readSent, setSent, writeSent } from '../sent.js';
import { readZip, writeZip } from '../zip.js';
import { decodeImage } from './decode.js';

const ZIP_NAME_RE = /^Symbol_(\d+)\.bmp$/i;
export const errorText = symbolsErrorText;

export function createController({ context, spec, lib, state, onChange = () => {} }) {
  const st = (state.run ??= { busy: false });
  const special = spec.special ?? 0;
  const generations = spec.generations ?? [1];
  const sent = (state.sentLive ??= state.sent ? Uint16Array.from(state.sent) : getSent(context, spec.count));
  const commitSent = async (updates) => {
    const next = Uint16Array.from(sent);
    for (const [slot, crc] of updates) next[slot] = crc;
    await writeSent(context, state.pa, next);
    sent.set(next);
    setSent(context, sent);
  };
  const slots = () => Array.from({ length: spec.count }, (_, n) => n);
  const number = (n) => n + 1;
  const standard = (n, gen = state.generation) => lib.symbol(n, gen);
  const dataOf = (n) => state.own[n] ?? standard(n);
  const isOwn = (n) => !!state.own[n];
  const isDirty = (n) => sent[n] !== crcOf(dataOf(n));
  const isSpecial = (n) => n < special;
  const warn = (text) => { Promise.resolve(context.dialog.message(text, { kind: 'warning' })).catch(() => {}); };
  const fail = (e) => { Promise.resolve(context.dialog.message(e instanceof Error || e?.code ? errorText(e) : String(e), { kind: 'error' })).catch(() => {}); };
  const ask = async (text, opts) => !!(await context.dialog.ask(text, opts));

  async function run(fn) {
    if (st.busy) { warn(t('Es läuft bereits eine Aktion, bitte warten.')); return false; }
    const blocked = context.device.busy?.();
    if (blocked) { warn(deviceBusyText(blocked)); return false; }
    st.busy = true; onChange();
    try { return await fn(); } catch (e) { fail(e); return false; } finally { st.busy = false; onChange(); }
  }

  async function put(items, label) {
    await applyChanges(context, spec, state.pa, { put: items.map(({ n, data }) => ({ n, data })), label });
    for (const { n, data } of items) state.own[n] = data;
  }
  async function drop(list, label, extra = {}) {
    await applyChanges(context, spec, state.pa, { drop: list, label, ...extra });
    for (const n of list) state.own[n] = null;
  }

  function kindOf(n) {
    const own = state.own[n];
    if (!own) return state.generation;
    const same = (g) => lib.has(g) && standard(n, g).subarray(0, DATA_BYTES).every((v, i) => v === own[i]);
    if (same(state.generation)) return state.generation;
    const other = generations.find((g) => g !== state.generation);
    return other && same(other) ? other : 'user';
  }

  async function withBus(title, fn) {
    let op = null;
    let session = null;
    let end = 'error';
    let summary = '';
    try {
      if ((await context.device.settle?.()) === false) return false;
      op = context.operation.start(title);
      session = await context.bus.open();
      const r = await fn({ bus: session, op });
      end = r?.end ?? 'done';
      summary = r?.summary ?? '';
      return true;
    } catch (e) {
      if (e instanceof TransferError && e.code === 'canceled') end = 'cancelled';
      else { summary = errorText(e); if (!op) fail(e); }
      return false;
    } finally {
      await session?.close().catch(() => {});
      op?.end(end, summary);
    }
  }

  const api = {
    state: st,
    get generation() { return state.generation; },
    number, standard, dataOf, isOwn, isDirty, isSpecial, kindOf, slots,
    dirtyList: () => slots().filter(isDirty),

    async reloadSent() {
      try { sent.set(await readSent(context, state.pa, spec.count)); } catch (e) { console.warn('Übertragungsstand der Symbole:', e); return; }
      setSent(context, sent);
      onChange();
    },

    changeSymbol: (n, data) => run(async () => { await put([{ n, data }], t('Symbol {n} geändert', { n: number(n) })); return true; }),

    useStandard: (n, gen) => run(async () => {
      if (gen === state.generation) { if (state.own[n]) await drop([n], t('Symbol {n} zurückgesetzt', { n: number(n) })); } else await put([{ n, data: standard(n, gen) }], t('Symbol {n} geändert', { n: number(n) }));
      return true;
    }),

    loadDefaults: (gen = generations[0]) => run(async () => {
      const text = spec.generations ? t('Geänderte Symbole gehen verloren. Vorlage {generation} jetzt laden?', { generation: gen === 1 ? 'A' : 'B' }) : t('Geänderte Symbole gehen verloren. Standard-Symbole jetzt laden?');
      if (!(await ask(text, { title: t('Symbole laden') }))) return false;
      const own = slots().filter(isOwn);
      await drop(own, t('Bibliothek geändert'), spec.generations ? { generation: gen } : {});
      if (spec.generations) state.generation = gen;
      return true;
    }),

    resetMany: (list) => run(async () => {
      const own = list.filter((n) => isOwn(n) && kindOf(n) !== state.generation);
      if (!own.length) return false;
      if (!(await ask(tn(own.length, 'Standard-Symbol für ein markiertes Symbol laden?', 'Standard-Symbol für {n} markierte Symbole laden?'), { title: t('Symbole zurücksetzen') }))) return false;
      await drop(own, t('Symbole zurückgesetzt'));
      return true;
    }),

    setStandardMany: (list, gen) => run(async () => {
      if (!list.length) return false;
      if (!(await ask(tn(list.length, 'Vorlage {generation} für ein markiertes Symbol laden?', 'Vorlage {generation} für {n} markierte Symbole laden?', { generation: gen === 1 ? 'A' : 'B' }), { title: t('Vorlage laden') }))) return false;
      if (gen === state.generation) await drop(list.filter(isOwn), t('Bibliothek geändert'));
      else await put(list.map((n) => ({ n, data: standard(n, gen) })), t('Bibliothek geändert'));
      return true;
    }),

    invertMany: (list) => run(async () => {
      if (!list.length) return false;
      if (!(await ask(tn(list.length, 'Ein markiertes Symbol invertieren?', '{n} markierte Symbole invertieren?'), { title: t('Symbole invertieren') }))) return false;
      await put(list.map((n) => ({ n, data: invertSymbol(dataOf(n)) })), t('Symbole invertiert'));
      return true;
    }),

    exportSymbol: (n) => run(async () => {
      context.file.save({ name: `Symbol_${number(n)}.bmp`, type: 'image/bmp', bytes: bmpFromGray(toGray(dataOf(n))) });
      return true;
    }),

    exportZip: () => run(async () => {
      const files = [];
      for (let n = special; n < spec.count; n++) files.push({ name: `Symbol_${number(n)}.bmp`, data: bmpFromGray(toGray(dataOf(n))) });
      const address = String(context.device.address?.() ?? '');
      context.file.save({ name: `Symbols_${address ? address.replaceAll('.', '-') : 'library'}.zip`, type: 'application/zip', bytes: writeZip(files) });
      return true;
    }),

    loadZip: (bytes) => run(async () => {
      const files = await readZip(bytes);
      const byName = new Map();
      for (const f of files) { const m = ZIP_NAME_RE.exec(f.name.split(/[\\/]/).pop()); if (m) byName.set(Number(m[1]), f.data); }
      const missing = [];
      for (let n = special; n < spec.count; n++) if (!byName.has(number(n))) missing.push(`Symbol_${number(n)}.bmp`);
      if (missing.length) { fail(t('In der Bibliothek fehlt: {files}', { files: missing.join(', ') })); return false; }
      const items = [];
      for (let n = special; n < spec.count; n++) {
        let img;
        try { img = await decodeImage(new Blob([byName.get(number(n))])); } catch { fail(t('Symbol {n} in der Bibliothek nicht verwendbar: {reason}', { n: number(n), reason: t('Das Bild konnte nicht gelesen werden.') })); return false; }
        if (img.width !== SIZE || img.height !== SIZE) { fail(t('Symbol {n} in der Bibliothek nicht verwendbar: {reason}', { n: number(n), reason: t('Das Bild muss genau 64×64 Pixel groß sein.') })); return false; }
        items.push({ n, data: withCrc(toDeviceData(img.gray)) });
      }
      await put(items, t('Symbolbibliothek geladen'));
      return true;
    }),

    loadFromDevice: (list = null) => run(() => withBus(pt('Symbole', 'Herunterladen'), async ({ bus, op }) => {
      const wanted = slots().filter((n) => !list || list.includes(n));
      const r = await readSymbols({ bus, slots: wanted, signal: op.signal, onProgress: (done, total) => op.progress(done, total, symbolsProgressText(done, total)) });
      const same = (a, b) => a.length >= DATA_BYTES && b.length >= DATA_BYTES && a.subarray(0, DATA_BYTES).every((v, i) => v === b[i]);
      await commitSent(r.symbols.map((x) => [x.slot, crcOf(x.data)]));
      const changed = r.symbols.filter((x) => !same(x.data, dataOf(x.slot)));
      if (changed.length) await put(changed.map((x) => ({ n: x.slot, data: withCrc(x.data) })), tn(changed.length, 'Ein Symbol vom Gerät übernommen', '{n} Symbole vom Gerät übernommen'));
      return { end: 'done', summary: changed.length ? tn(changed.length, 'Ein Symbol übernommen', '{n} Symbole übernommen') : t('Keine Abweichungen') };
    })),

    writeToDevice: (list) => run(async () => {
      if (!list.length) { warn(t('Keine geänderten Symbole zu übertragen.')); return false; }
      if (!(await ask(tn(list.length, 'Ein Symbol zum Gerät übertragen? Das Gerät startet danach neu.', '{n} Symbole zum Gerät übertragen? Das Gerät startet danach neu.'), { title: list.length === 1 ? t('Symbol hochladen') : t('Symbole hochladen') }))) return false;
      if ((await context.device.settle?.()) === false) return false;
      context.serverTask.start('symbols-write', { symbols: list.map((slot) => ({ slot, data: dataOf(slot).subarray(0, DATA_BYTES) })) });
      return true;
    }),
  };
  return api;
}
