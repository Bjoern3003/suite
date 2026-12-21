import { N_, NP_ } from './i18n.js';

export const SPACE_TYPES = [
  { key: 'building', label: N_('Gebäude'), noun: NP_('im Satz', 'Gebäude'), plural: NP_('Mehrzahl', 'Gebäude'), defaultName: N_('Gebäude'), one: N_('Ein Gebäude'), in: N_('einem Gebäude') },
  { key: 'buildingPart', label: N_('Gebäudeteil'), noun: NP_('im Satz', 'Gebäudeteil'), plural: N_('Gebäudeteile'), defaultName: N_('Gebäudeteil'), one: N_('Ein Gebäudeteil'), in: N_('einem Gebäudeteil') },
  { key: 'floor', label: N_('Etage'), noun: NP_('im Satz', 'Etage'), plural: N_('Etagen'), defaultName: N_('Etage'), one: N_('Eine Etage'), in: N_('einer Etage') },
  { key: 'room', label: N_('Raum'), noun: NP_('im Satz', 'Raum'), plural: N_('Räume'), defaultName: N_('Raum'), one: N_('Ein Raum'), in: N_('einem Raum') },
  { key: 'stairway', label: N_('Treppenhaus'), noun: NP_('im Satz', 'Treppenhaus'), plural: N_('Treppenhäuser'), defaultName: N_('Treppenhaus'), one: N_('Ein Treppenhaus'), in: N_('einem Treppenhaus') },
  { key: 'corridor', label: N_('Flur'), noun: NP_('im Satz', 'Flur'), plural: N_('Flure'), defaultName: N_('Flur'), one: N_('Ein Flur'), in: N_('einem Flur') },
  { key: 'cabinet', label: N_('Schaltschrank'), noun: NP_('im Satz', 'Schaltschrank'), plural: N_('Schaltschränke'), defaultName: N_('Schaltschrank'), one: N_('Ein Schaltschrank'), in: N_('einem Schaltschrank') },
];

export const spaceType = (key) => SPACE_TYPES.find((t) => t.key === key) ?? null;
