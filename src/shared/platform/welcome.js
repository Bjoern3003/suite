
export const welcomeEnabledOf = (settings) => settings?.showWelcome !== false;

export function welcomeOn(config) {
  if (config?.features?.welcome !== true) return false;
  let settings = null;
  try { settings = config.settings?.get?.() ?? null; } catch { return false; }
  return welcomeEnabledOf(settings);
}

export function welcomeShouldShow(config) {
  if (config?.settings?.loaded === false) return false;
  return welcomeOn(config);
}
