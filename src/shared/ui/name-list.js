import { tn } from './i18n.js';

export function listNames(names, max = 5) {
  const head = names.slice(0, max).join('\n');
  const rest = names.length - max;
  return rest > 0 ? `${head}\n${tn(rest, '… und 1 weitere', '… und {n} weitere')}` : head;
}
