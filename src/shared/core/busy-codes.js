export const PROJECT_BUSY_CODES = Object.freeze(['rekeyBusy', 'restoreBusy', 'upgradeBusy', 'workBusy', 'appChangeBusy']);
export function isProjectBusy(e) {
  if (!e || e.status !== 409) return false;
  const code = e.extra?.code ?? e.data?.code ?? e.code;
  return PROJECT_BUSY_CODES.includes(code);
}
