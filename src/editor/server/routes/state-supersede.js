import { windowIdOf } from '../store/projects/edit-lock.js';
import { N_ } from '../../../shared/core/i18n.js';

export const FROM_HEADER = 'X-OpenKNX-From';
export const SUPERSEDES_HEADER = 'X-OpenKNX-Supersedes';
export const SUPERSEDED_MAX = 2000;
const PER_REQUEST = 20;
export const SUPERSEDED_MSG = N_('Dieser Stand stammt von einer inzwischen neu geladenen Seite und wurde nicht gespeichert.');

export const deviceKey = (...parts) => JSON.stringify(parts);

export function createSupersede({ max = SUPERSEDED_MAX } = {}) {
  const retired = new Set();
  const k = (device, id) => `${device}${JSON.stringify(id)}`;
  return {
    isLate(device, req) {
      const from = windowIdOf(req.get(FROM_HEADER));
      return !!from && retired.has(k(device, from));
    },
    retire(device, req) {
      const raw = req.get(SUPERSEDES_HEADER);
      if (typeof raw !== 'string' || !raw) return;
      for (const id of raw.split(',').slice(0, PER_REQUEST).map((x) => windowIdOf(x.trim())).filter(Boolean)) {
        retired.delete(k(device, id));
        retired.add(k(device, id));
      }
      while (retired.size > max) retired.delete(retired.values().next().value);
    },
  };
}

export const sendSuperseded = (req, res) => res.status(409).json({ error: req.t(SUPERSEDED_MSG), code: 'superseded' });
