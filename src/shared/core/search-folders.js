
import { N_ } from './i18n.js';

export const FOLDER_KINDS = ['devices-all', 'buildings', 'topology', 'gas'];
export const isDeviceKind = (kind) => kind === 'devices-all' || kind === 'topology' || kind === 'buildings';
export const FOLDER_NAME_MAX = 255;
export const FOLDER_QUERY_MAX = 4096;
export const FOLDER_COUNT_MAX = 500;

export const PRESET_FOLDERS = Object.freeze([
  Object.freeze({ id: 'preset-cabinets', name: N_('Schaltschränke'), kind: 'buildings', query: 'teiltyp:Schaltschrank', preset: 'cabinets' }),
]);
export function folderLabel(folder, t) {
  const preset = folder?.preset && PRESET_FOLDERS.find((p) => p.preset === folder.preset);
  return preset && folder.name === preset.name ? t(preset.name) : folder?.name ?? '';
}
export const folderNameToSave = (folder, input, t) => (folder?.preset && input === folderLabel(folder, t) ? folder.name : input);
