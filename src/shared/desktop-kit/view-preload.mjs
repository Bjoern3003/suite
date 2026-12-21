import { ipcRenderer } from 'electron';
import { createViewMirror, VIEW_CHANNELS } from './view-mirror.mjs';

try {
  createViewMirror({
    storage: window.localStorage,
    load: () => ipcRenderer.sendSync(VIEW_CHANNELS.load),
    send: (entries) => ipcRenderer.send(VIEW_CHANNELS.save, entries),
    listen: (type, fn) => window.addEventListener(type, fn),
    every: (fn, ms) => setInterval(fn, ms),
  }).start();
} catch { }
