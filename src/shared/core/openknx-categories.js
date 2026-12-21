import { N_ } from './i18n.js';

export const CATEGORIES = [
  { value: 'control', label: N_('Steuerungen') },
  { value: 'gateway', label: N_('Gateways') },
  { value: 'actuator', label: N_('Aktoren') },
  { value: 'sensor', label: N_('Sensoren') },
  { value: 'universal', label: N_('Universalgeräte') },
  { value: 'network', label: N_('Netzwerk') },
  { value: 'other', label: N_('Sonstige') },
];
const BY_VALUE = new Map(CATEGORIES.map((c) => [c.value, c]));

export const categoryValue = (item) => (typeof item?.category === 'string' && item.category.trim() ? item.category.trim() : 'other');

export function categoryOf(value) {
  const v = typeof value === 'string' && value.trim() ? value.trim() : 'other';
  return BY_VALUE.get(v) ?? { value: v, label: v, unknown: true };
}

export function categoryLabel(value, tr = (x) => x) {
  const c = categoryOf(value);
  return c.unknown ? c.value : tr(c.label);
}

export function sortCategories(values, tr = (x) => x) {
  const label = (v) => categoryLabel(v, tr);
  return [...new Set((values ?? []).map((v) => categoryOf(v).value))]
    .sort((a, b) => (a === 'other') - (b === 'other') || label(a).localeCompare(label(b), undefined, { numeric: true, sensitivity: 'base' }));
}
