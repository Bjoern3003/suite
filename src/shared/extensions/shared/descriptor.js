
export const EXTENSION_ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MAKER_RE = /^M-[0-9A-Fa-f]{4}$/;

export function descriptorErrors(ext) {
  const bad = [];
  if (!ext || typeof ext !== 'object') return ['keine Beschreibung'];
  if (typeof ext.id !== 'string' || !EXTENSION_ID_RE.test(ext.id) || ext.id.length > 60) bad.push('id');
  if (typeof ext.name !== 'string' || !ext.name) bad.push('name');
  if (typeof ext.maker !== 'string' || !MAKER_RE.test(ext.maker)) bad.push('maker');
  if (ext.makerName !== undefined && (typeof ext.makerName !== 'string' || !ext.makerName.trim())) bad.push('makerName');
  if (!Array.isArray(ext.devices) || ext.devices.length === 0 || !ext.devices.every((d) => d && typeof d.application === 'string' && d.application && typeof d.text === 'string' && d.text)) bad.push('devices');
  if (!ext.tab || typeof ext.tab.title !== 'string' || !ext.tab.title || typeof ext.tab.icon !== 'string' || !/^[a-z0-9-]+$/.test(ext.tab.icon)) bad.push('tab');
  if (ext.hasContent !== undefined && typeof ext.hasContent !== 'function') bad.push('hasContent');
  if (ext.reveal !== undefined && !(ext.reveal && typeof ext.reveal === 'object' && typeof ext.reveal.label === 'string' && ext.reveal.label.trim() && typeof ext.reveal.target === 'function')) bad.push('reveal');
  if (typeof ext.load !== 'function') bad.push('load');
  return bad;
}

export { matchesApplication } from '../../core/extension-match.js';
