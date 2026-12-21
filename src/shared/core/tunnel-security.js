import { N_ } from './i18n.js';

export const TUNNEL_PASSWORD_MAX = 20;
export const USER_PASSWORD_SALT = 'user-password.1.secure.ip.knx.org';
export const USER_PASSWORD_ROUNDS = 65536;

export function checkTunnelPassword(pw) {
  if (typeof pw !== 'string') return { error: N_('Das Passwort muss ein Text sein.') };
  if (!pw.length) return { error: N_('Das Passwort darf nicht leer sein.') };
  if (pw.length > TUNNEL_PASSWORD_MAX) return { error: N_('Das Passwort ist zu lang (höchstens {max} Zeichen).'), params: { max: TUNNEL_PASSWORD_MAX } };
  if (!/^[\x20-\x7E]+$/.test(pw)) return { error: N_('Das Passwort darf nur ASCII-Zeichen enthalten.') };
  return { ok: true };
}

export function userPasswordHash(pbkdf2, password) {
  const bytes = (str, mask) => Uint8Array.from(str, (c) => c.charCodeAt(0) & mask);
  const out = pbkdf2(bytes(String(password), 0xff), bytes(USER_PASSWORD_SALT, 0xff), USER_PASSWORD_ROUNDS, 16, 'sha256');
  return btoa(String.fromCharCode(...out));
}

export const providesSecureTunneling = (tunnels) => (tunnels ?? []).some((x) => x?.hasPassword === true);

export const tunnelSecure = (dv, tunnel, appSecure) => !!appSecure && dv?.secureCommissioning === true && tunnel?.bus !== undefined && tunnel.hasPassword === true;

export function tunnelPasswordShown(dv, tunnel, appSecure) {
  return !!tunnel && tunnel.host !== true && tunnel.bus !== undefined && tunnel.busType === 'Tunneling' && !!appSecure && dv?.secureCommissioning === true && providesSecureTunneling(dv.tunnels);
}

export const secureTunnelSlots = (tunnels) => (tunnels ?? []).map((x, i) => (x?.bus !== undefined && x.host !== true && x.busType === 'Tunneling' ? i : -1)).filter((i) => i >= 0);
export const secureTunnelingAvailable = (dv, appSecure) => !!appSecure && secureTunnelSlots(dv?.tunnels).length > 0;
export const secureTunnelingActive = (dv) => dv?.secureCommissioning === true && providesSecureTunneling(dv.tunnels);
