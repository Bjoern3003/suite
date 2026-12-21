
import fs from 'node:fs';
import { LAYOUT } from '../../shared/repo/layout.mjs';
import { relevant as relevantIn, watchDirs } from '../../shared/server/dev-reload.js';

export const WATCHED = LAYOUT.uiRoots;

export function relevant(rel) {
  return relevantIn(rel, LAYOUT.devReload.skip);
}

export function watchUi({ root, send, watch = fs.watch, debounceMs, log = () => {} }) {
  return watchDirs({ root, dirs: WATCHED, skip: LAYOUT.devReload.skip, send, watch, debounceMs, log });
}
