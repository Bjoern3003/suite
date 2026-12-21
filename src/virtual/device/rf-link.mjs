export const LFN_TABLE_MAX = 7;
export const HISTORY_MAX = 7;
export const HISTORY_MS = 3000;
export const LFN_TABLE_MS = 3000;
export const RC_READY = 6;

const hex = (b) => Array.from(b ?? [], (v) => v.toString(16).padStart(2, '0')).join('');

export const senderKey = (rf, src) => (rf.aet === 0 ? `sn:${hex(rf.addr)}` : `ia:${src}`);

export function createLfnTable({ max = LFN_TABLE_MAX, timeoutMs = LFN_TABLE_MS, now = () => Date.now() } = {}) {
  let seen = [];
  const prune = () => { const t = now(); seen = seen.filter((e) => t - e.at < timeoutMs); };
  return {
    accept(key, lfn) {
      prune();
      if (seen.some((e) => e.key === key && e.lfn === lfn)) return false;
      seen.push({ key, lfn, at: now() });
      if (seen.length > max) seen.shift();
      return true;
    },
    size: () => { prune(); return seen.length; },
    clear: () => { seen = []; },
  };
}

export function createHistoryList({ max = HISTORY_MAX, timeoutMs = HISTORY_MS, now = () => Date.now() } = {}) {
  let list = [];
  const prune = () => { const t = now(); list = list.filter((e) => t - e.at < timeoutMs); };
  return {
    check(key, lfn) {
      prune();
      if (list.some((e) => e.key === key && e.lfn === lfn)) return false;
      list.push({ key, lfn, at: now() });
      if (list.length > max) list.shift();
      return true;
    },
    size: () => { prune(); return list.length; },
    clear: () => { list = []; },
  };
}

export function retransmitDecision(rc, limit = 0) {
  return rc > 0 && rc > limit ? { repeat: true, rc: rc - 1 } : { repeat: false, rc };
}
