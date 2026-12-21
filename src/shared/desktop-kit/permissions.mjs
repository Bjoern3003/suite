
export const APP_PERMISSIONS = Object.freeze(['clipboard-read', 'clipboard-sanitized-write']);

export function permissionAllowed(permission, url, { isOwnUrl, extra, webContents } = {}) {
  if (typeof isOwnUrl !== 'function' || !isOwnUrl(String(url ?? ''))) return false;
  if (APP_PERMISSIONS.includes(permission)) return true;
  return typeof extra === 'function' && extra(permission, webContents, url) === true;
}

export function attachPermissionPolicy(ses, { isOwnUrl, extra, log } = {}) {
  const reported = new Set();
  const decide = (permission, url, webContents) => {
    const ok = permissionAllowed(permission, url, { isOwnUrl, extra, webContents });
    if (!ok && log && !reported.has(permission)) { reported.add(permission); log(`Berechtigung „${permission}“ abgelehnt`); }
    return ok;
  };
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => callback(decide(permission, details?.requestingUrl ?? webContents?.getURL?.(), webContents)));
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => decide(permission, details?.requestingUrl ?? requestingOrigin, webContents));
}
