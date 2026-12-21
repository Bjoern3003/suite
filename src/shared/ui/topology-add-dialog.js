import { t } from './i18n.js';
import { createAddDialog } from './add-dialog.js';
import { defaultName, assignNumbers } from '../core/topology.js';

export async function askTopologyAdd({ kind, title, under, medias, defaultMedium, min = 1, max = 15, taken = new Set(), prefix = '', suffix = '', label = (n) => String(n) }) {
  const withNumbers = kind !== 'segment';
  const placeholder = (row, i, count) => {
    const nums = kind === 'segment' ? assignNumbers({ count, mode: 'fill', taken, min, max }).numbers ?? [] : [];
    return defaultName(kind, row.medium, t, nums[i] ?? '');
  };
  const v = await createAddDialog(document.body, { title, under, medias, defaultMedium, rows: [{ name: '', medium: defaultMedium }], placeholder, ...(withNumbers && { numbers: { min, max, taken, prefix, suffix, label } }) }).result;
  if (!v) return null;
  return { rows: v.rows.map((r) => ({ medium: r.medium, ...(r.name && { name: r.name }), ...(r.number !== undefined && { number: r.number }) })) };
}
