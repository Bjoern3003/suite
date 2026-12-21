import { VIEW_CHANNELS } from './view-mirror.mjs';
import { cleanEntries } from '../server/view-store.js';

export { VIEW_FORMAT, VIEW_FILE, VIEW_LIMITS, cleanEntries, parseViewFile, createViewStore } from '../server/view-store.js';
export { VIEW_CHANNELS };

export function adoptOldView({ store, file, log = () => {} }) {
  if (!store || !file) return { adopted: false, changed: false };
  try {
    const r = store.adoptFromFile(file);
    if (store.adoptDeferred) log(`View file ${file} is locked - adoption from the browser skipped in this run`);
    if (r.changed) log(`View adopted once from ${file}`);
    return { adopted: r.adopted === true, changed: r.changed === true };
  } catch (e) {
    log(`View file ${file} could not be adopted: ${e?.message ?? e}`);
    return { adopted: false, changed: false };
  }
}

export function attachViewStore({ ipcMain, store, isTrusted, log = () => {} }) {
  const onLoad = (event) => { event.returnValue = isTrusted(event) ? store.entries() : null; };
  const onSave = (event, snapshot) => {
    if (!isTrusted(event)) return;
    const clean = cleanEntries(snapshot);
    if (!clean) { log('Ansicht der Oberfläche abgelehnt (Form oder Größe)'); return; }
    store.replaceEntries(clean);
  };
  ipcMain.on(VIEW_CHANNELS.load, onLoad);
  ipcMain.on(VIEW_CHANNELS.save, onSave);
  return { detach() { ipcMain.removeListener(VIEW_CHANNELS.load, onLoad); ipcMain.removeListener(VIEW_CHANNELS.save, onSave); } };
}
