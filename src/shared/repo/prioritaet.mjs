import os from 'node:os';

export function niedrigePrioritaet() {
  if (process.env.OPENKNX_PRIORITAET === 'normal') return false;
  try {
    const ziel = os.constants.priority.PRIORITY_BELOW_NORMAL;
    if (os.getPriority() >= ziel) return false;
    os.setPriority(ziel);
    return true;
  } catch {
    return false;
  }
}
