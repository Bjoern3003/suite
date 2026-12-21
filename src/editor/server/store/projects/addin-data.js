
import fs from 'node:fs';
import path from 'node:path';
import { ADDIN_APP_MAX_BYTES, ADDIN_APP_MAX_ENTRIES, ADDIN_DIR, ADDIN_ENTRY_MAX_BYTES, addinDataOfXml, addinIdValid, addinNameError } from '../../../../shared/core/addin-data.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { background, rethrowFrozen } from './xml-doc.js';
import { rawPath, rawSize, readBytes, SECRET, writeAtomic } from './io.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { isMissing, unreadableError } from '../read-safe.js';

const low = (s) => String(s ?? '').toLowerCase();

export function createAddinData(ctx) {
  const { saveXmlProject, boxOf, exists, readProject, xmlTree } = late(ctx, 'saveXmlProject', 'boxOf', 'exists', 'readProject', 'xmlTree');

  const relOf = (addinId, name) => `${ADDIN_DIR}${addinId}/${name}.dat`;
  const fileOf = (box, addinId, name) => rawPath(box, `project/${relOf(addinId, name)}`);

  function checked(addinId, name) {
    if (!addinIdValid(addinId)) throw new StoreError(400, 'Ungültige Kennung für Projektdaten.', { code: 'invalidAddinId' });
    if (name !== undefined && addinNameError(name)) throw new StoreError(400, 'Ungültiger Name für Projektdaten: „{name}“.', { code: 'invalidName' }, { name: String(name ?? '').slice(0, 80) });
    return addinId;
  }

  function entriesOf(prj, addinId) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    let all = [];
    try { all = addinDataOfXml(background(() => xmlTree(prj, 'project.xml'))); } catch (e) {
      if (e instanceof StoreError) { if (e.extra?.code !== 'rawMissing' && e.extra?.code !== 'noXml') throw e; } else rethrowFrozen(e);
    }
    return all.filter((a) => a.AddinId === addinId && typeof a.Name === 'string').map((a) => ({ name: a.Name }));
  }
  const findEntry = (list, name) => list.find((x) => low(x.name) === low(name)) ?? null;

  function listAddinData(prj, addinId) {
    checked(addinId);
    const box = boxOf(prj);
    return entriesOf(prj, addinId).map((e) => ({ name: e.name, size: rawSize(box, `project/${relOf(addinId, e.name)}`) }));
  }
  function getAddinData(prj, addinId, name) {
    checked(addinId, name);
    const box = boxOf(prj);
    const e = findEntry(entriesOf(prj, addinId), name);
    if (!e) return null;
    try { return readBytes(box, fileOf(box, addinId, e.name)); } catch (err) { if (err instanceof StoreError) throw err; return null; }
  }

  function readAddinStrict(prj, addinId, name) {
    checked(addinId, name);
    const box = boxOf(prj);
    const e = findEntry(entriesOf(prj, addinId), name);
    if (!e) return null;
    try { return readBytes(box, fileOf(box, addinId, e.name)); } catch (err) { if (isMissing(err)) return null; throw err; }
  }
  function remember(prj, addinId, names) {
    if (!ctx.historyAddinRecording?.(prj, addinId)) return () => {};
    let before;
    try { before = names.map((n) => [n, readAddinStrict(prj, addinId, n)]); } catch (e) {
      if (e instanceof StoreError) throw e;
      throw unreadableError('historyUnreadable', N_('Eine Projektdatei ist gerade nicht lesbar ({detail}) – die Änderung wurde nicht ausgeführt, bitte erneut versuchen.'), { detail: String(e?.code ?? e?.message ?? e) });
    }
    return (after) => ctx.historyRecordAddin(prj, addinId, before.map(([name, b]) => ({ name, before: b, after: after.get(name) ?? null })));
  }

  const conflict = (name) => new StoreError(409, 'Zu „{name}“ gibt es schon eine Datei ohne passenden Eintrag im Projekt; sie wird nicht überschrieben.', { code: 'addinConflict' }, { name: String(name).slice(0, 80) });
  const tooLarge = () => new StoreError(413, 'Der Eintrag ist zu groß (höchstens {max} KiB).', { code: 'tooLarge' }, { max: ADDIN_ENTRY_MAX_BYTES / 1024 });
  const tooMany = () => new StoreError(413, 'Es gibt zu viele Einträge für diese Kennung (höchstens {max}).', { code: 'tooMany' }, { max: ADDIN_APP_MAX_ENTRIES });
  const appTooLarge = () => new StoreError(413, 'Die Projektdaten dieser Kennung sind zu groß (höchstens {max} MiB).', { code: 'appTooLarge' }, { max: ADDIN_APP_MAX_BYTES / (1024 * 1024) });

  function setAddinData(prj, addinId, name, data) {
    checked(addinId, name);
    if (!(data instanceof Uint8Array)) throw new StoreError(400, 'Keine Datei empfangen.');
    if (data.length > ADDIN_ENTRY_MAX_BYTES) throw tooLarge();
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const box = boxOf(prj);
    const list = entriesOf(prj, addinId);
    const before = findEntry(list, name);
    const use = before?.name ?? name;
    const others = list.filter((x) => low(x.name) !== low(use));
    if (!before && list.length >= ADDIN_APP_MAX_ENTRIES) throw tooMany();
    const used = others.reduce((n, x) => n + (rawSize(box, `project/${relOf(addinId, x.name)}`) ?? 0), 0);
    if (used + data.length > ADDIN_APP_MAX_BYTES) throw appTooLarge();
    const file = fileOf(box, addinId, use);
    if (!before && fs.existsSync(file)) throw conflict(use);
    const note = remember(prj, addinId, [use]);
    const touch = (f) => ctx.historyTouchFile?.(prj, f);
    touch(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, Buffer.from(data), box, SECRET);
    if (!before) saveXmlProject(readProject(prj), { touch: false, addinData: { set: [{ addinId, name: use }] } });
    note(new Map([[use, Buffer.from(data)]]));
    return { name: use, size: data.length };
  }

  function deleteAddinData(prj, addinId, name) {
    checked(addinId, name);
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const box = boxOf(prj);
    const e = findEntry(entriesOf(prj, addinId), name);
    if (!e) return false;
    const note = remember(prj, addinId, [e.name]);
    const touch = (f) => ctx.historyTouchFile?.(prj, f);
    const file = fileOf(box, addinId, e.name);
    touch(file);
    saveXmlProject(readProject(prj), { touch: false, addinData: { removed: [{ addinId, name: e.name }] } });
    fs.rmSync(file, { force: true });
    note(new Map());
    return true;
  }

  function batchAddinData(prj, addinId, ops) {
    checked(addinId);
    if (!Array.isArray(ops) || !ops.length || ops.length > ADDIN_APP_MAX_ENTRIES) throw new StoreError(400, 'Ungültige Angabe.', { code: 'invalid' });
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const box = boxOf(prj);
    const list = entriesOf(prj, addinId);
    const seen = new Set();
    const state = new Map(list.map((e) => [low(e.name), { name: e.name, size: rawSize(box, `project/${relOf(addinId, e.name)}`) ?? 0 }]));
    const existing = new Set(state.keys());
    const plan = [];
    for (const op of ops) {
      checked(addinId, op?.name);
      const key = low(op.name);
      if (seen.has(key)) throw new StoreError(400, 'Ungültige Angabe.', { code: 'invalid' });
      seen.add(key);
      if (op.delete === true) {
        const e = state.get(key);
        if (e) { state.delete(key); plan.push({ kind: 'delete', use: e.name }); } else plan.push({ kind: 'none', use: op.name });
        continue;
      }
      if (!(op.data instanceof Uint8Array)) throw new StoreError(400, 'Keine Datei empfangen.');
      if (op.data.length > ADDIN_ENTRY_MAX_BYTES) throw tooLarge();
      const before = state.get(key);
      const use = before?.name ?? op.name;
      if (!before && !existing.has(key) && fs.existsSync(fileOf(box, addinId, use))) throw conflict(use);
      state.set(key, { name: use, size: op.data.length });
      plan.push({ kind: 'set', use, data: op.data, isNew: !existing.has(key) });
    }
    if (state.size > ADDIN_APP_MAX_ENTRIES) throw tooMany();
    if ([...state.values()].reduce((n, x) => n + x.size, 0) > ADDIN_APP_MAX_BYTES) throw appTooLarge();
    const touch = (f) => ctx.historyTouchFile?.(prj, f);
    const sets = plan.filter((x) => x.kind === 'set');
    const dels = plan.filter((x) => x.kind === 'delete');
    const out = () => ({ results: plan.map((x) => (x.kind === 'set' ? { name: x.use, size: x.data.length } : { name: x.use, deleted: x.kind === 'delete' })) });
    if (!sets.length && !dels.length) return out();
    const note = remember(prj, addinId, [...sets, ...dels].map((x) => x.use));
    for (const x of sets) {
      const file = fileOf(box, addinId, x.use);
      touch(file);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, Buffer.from(x.data), box, SECRET);
    }
    for (const x of dels) touch(fileOf(box, addinId, x.use));
    const addEdit = sets.filter((x) => x.isNew).map((x) => ({ addinId, name: x.use }));
    const delEdit = dels.map((x) => ({ addinId, name: x.use }));
    if (addEdit.length || delEdit.length) saveXmlProject(readProject(prj), { touch: false, addinData: { ...(addEdit.length && { set: addEdit }), ...(delEdit.length && { removed: delEdit }) } });
    for (const x of dels) fs.rmSync(fileOf(box, addinId, x.use), { force: true });
    note(new Map(sets.map((x) => [x.use, Buffer.from(x.data)])));
    return out();
  }

  return { listAddinData, getAddinData, readAddinStrict, setAddinData, deleteAddinData, batchAddinData };
}
