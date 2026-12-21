import { N_ } from '../../shared/core/i18n.js';
import { t } from '../../shared/ui/i18n.js';

const raw = (s) => ({ raw: s });
const lbl = (text, n) => ({ text, n });
const T = (text) => ({ text });
const channels = (count) => Array.from({ length: count }, (_, i) => lbl(N_('Kanal {n}'), i + 1));

const FAULT = T(N_('Störung'));
const FORCE = T(N_('Anforderung'));
const HOT_LOAD = T(N_('Warmwasserladung aktiv'));
const MORNING = T(N_('Morgenaufheizung'));
const START_OPT = T(N_('Startoptimierung'));
const STOP_OPT = T(N_('Stoppoptimierung'));
const FLOW_LIMIT = T(N_('Vorlauftemperatur begrenzt'));
const RETURN_LIMIT = T(N_('Rücklauftemperatur begrenzt'));

export const BIT_NAMES = {
  '21.001': [T(N_('Außer Betrieb')), FAULT, T(N_('Übersteuert')), T(N_('Im Alarm')), T(N_('Alarm unquittiert'))],
  '21.002': [T(N_('Vom Benutzer gestoppt')), T(N_('Eigene Adresse')), T(N_('Prüfmodus'))],
  '21.100': [FORCE, T(N_('Schutz')), T(N_('Überangebot')), T(N_('Überlauf')), T(N_('Warmwasser normal')), T(N_('Warmwasser Legionellen')),
    T(N_('Raumheizung Komfort')), T(N_('Raumheizung maximal'))],
  '21.101': [FORCE],
  '21.102': [FAULT, T(N_('ECO-Betrieb')), FLOW_LIMIT, RETURN_LIMIT, MORNING, START_OPT, STOP_OPT, T(N_('Sommerbetrieb'))],
  '21.103': [FAULT, HOT_LOAD, T(N_('Solarladung ausreichend'))],
  '21.104': [T(N_('Öl')), T(N_('Gas')), T(N_('Feststoff'))],
  '21.105': [FAULT],
  '21.106': [FAULT, T(N_('Lüfter aktiv')), T(N_('Heizen')), T(N_('Kühlen'))],
  '21.601': [T(N_('Lasterkennungsfehler')), T(N_('Unterspannung')), T(N_('Überstrom')), T(N_('Unterlast')), T(N_('Defekte Last')),
    T(N_('Lampenausfall')), T(N_('Übertemperatur'))],
  '21.1000': [T(N_('Asynchron')), T(N_('BiBat-Master')), T(N_('BiBat-Slave'))],
  '21.1001': [T(N_('Domänenadresse')), T(N_('KNX-Seriennummer')), T(N_('Domänenadresse und Seriennummer'))],
  '21.1002': [T(N_('Sicherheitsfehler'))],
  '21.1010': channels(8),
  '21.1200': Array.from({ length: 8 }, (_, i) => lbl(N_('Trockenkontakt {n}'), i + 1)),
  '22.100': [FAULT, HOT_LOAD, T(N_('Legionellenschutz aktiv')), T(N_('Warmwasser-Push aktiv')), T(N_('Andere Energiequelle aktiv')),
    T(N_('Nur Solarenergie')), T(N_('Solarunterstützung')), T(N_('Temperaturverschiebung aktiv'))],
  '22.101': [FAULT, T(N_('ECO Heizen')), FLOW_LIMIT, RETURN_LIMIT, MORNING, START_OPT, STOP_OPT, T(N_('Heizen gesperrt')), T(N_('Heizbetrieb')),
    T(N_('ECO Kühlen')), T(N_('Vorkühlung')), T(N_('Kühlen gesperrt')), T(N_('Taupunktalarm')), T(N_('Frostalarm')), T(N_('Überhitzungsalarm'))],
  '22.1000': [null, raw('TP1'), raw('PL110'), null, raw('RF'), raw('KNX IP')],
  '22.1010': channels(16),
  '27.001': [
    ...Array.from({ length: 16 }, (_, i) => lbl(N_('Zustand Ausgang {n}'), i + 1)),
    ...Array.from({ length: 16 }, (_, i) => lbl(N_('Ausgang {n} gültig'), i + 1)),
  ],
  '30.1010': channels(24),
};

const MAX_BIT_BOXES = 8;
export const useBitBoxes = (number) => {
  const names = BIT_NAMES[number];
  return !!names && names.some((e) => e && !e.n) && names.filter(Boolean).length <= MAX_BIT_BOXES;
};

export function bitFields(number, bits) {
  const names = BIT_NAMES[number];
  const out = [];
  for (let bit = 0; bit < bits; bit++) {
    if (!names) { out.push({ bit, label: t('Bit {n}', { n: bit }) }); continue; }
    const e = names[bit];
    if (!e) continue;
    out.push({ bit, label: e.raw ?? t(e.text, { n: e.n }) });
  }
  return out;
}
