
export function connectorSecure(ga, { secureGroups = true } = {}) {
  if (!ga) return false;
  if (ga.security === 'on') return true;
  return secureGroups !== false && !!ga.keyed;
}

export function koSecure({ parked = false, secure = false, gas = [] } = {}) {
  if (parked || !secure || !gas.length) return false;
  if (gas.some((g) => g.security === 'off')) return false;
  if (gas.some((g) => g.security === 'on')) return true;
  return gas.every((g) => gaSecure(g));
}

export const gaAutoSecure = ({ security, keyed = false } = {}) => security === 'auto' && !!keyed;

export function gaSecure({ security = 'auto', keyed = false } = {}) {
  if (security === 'off') return false;
  if (security === 'on') return true;
  return gaAutoSecure({ security, keyed });
}
