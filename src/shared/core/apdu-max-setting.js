import { APDU_STD, APDU_MAX, ETS_MAX_COMMUNICATION_APDU } from './apdu.js';

export const DEFAULT_APDU_MAX = ETS_MAX_COMMUNICATION_APDU;
export const APDU_MAX_LIMITS = Object.freeze([APDU_STD, APDU_MAX]);

export const isApduMax = (v) => typeof v === 'number' && Number.isInteger(v) && (v === 0 || (v >= APDU_STD && v <= APDU_MAX));

export const apduMaxOf = (settings) => (isApduMax(settings?.apduMax) ? settings.apduMax : settings?.apduLimit239 === false ? 0 : DEFAULT_APDU_MAX);

export const wayCapOf = (settings) => apduMaxOf(settings) || APDU_MAX;
