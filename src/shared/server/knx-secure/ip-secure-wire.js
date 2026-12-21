import { ccmEncrypt, ccmDecrypt, equalBytes, buildWrapper, parseWrapper, openWrapper, WRAPPER_MIN, SEQ_MAX, bytes, header } from './ip-secure-ccm.js';
import { createSessionKeys, passwordHash, deviceAuthenticationCode, sessionResponseMac, sessionAuthenticateMac, SALT_DEVICE, SALT_USER, PBKDF2_ROUNDS } from './ip-secure-session.js';

export const SECURE_SERVICE = Object.freeze({ WRAPPER: 0x0950, SESSION_REQUEST: 0x0951, SESSION_RESPONSE: 0x0952, SESSION_AUTHENTICATE: 0x0953, SESSION_STATUS: 0x0954 });
export const SESSION_STATUS = Object.freeze({ AUTHENTICATION_SUCCESS: 0x00, AUTHENTICATION_FAILED: 0x01, UNAUTHENTICATED: 0x02, TIMEOUT: 0x03, KEEPALIVE: 0x04, CLOSE: 0x05 });
export { WRAPPER_MIN, SEQ_MAX };
export { SALT_DEVICE, SALT_USER, PBKDF2_ROUNDS };

export { createSessionKeys, passwordHash, deviceAuthenticationCode, sessionResponseMac, sessionAuthenticateMac };
export { ccmEncrypt, ccmDecrypt, equalBytes, buildWrapper, parseWrapper, openWrapper };

const HPAI_TCP_ROUTE_BACK = [0x08, 0x02, 0, 0, 0, 0, 0, 0];
export const TCP_ROUTE_BACK_HPAI = Uint8Array.from(HPAI_TCP_ROUTE_BACK);
export const buildSessionRequest = (clientPublic) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_REQUEST, 0x2e), ...HPAI_TCP_ROUTE_BACK, ...bytes(clientPublic, 32, 'X')]);
export const buildSessionAuthenticate = (userId, mac) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_AUTHENTICATE, 0x18), 0x00, userId & 0xff, ...bytes(mac, 16, 'MAC')]);
export const buildSessionStatus = (status) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_STATUS, 0x08), status & 0xff, 0x00]);
export function parseSessionResponse(buf) {
  const b = bytes(buf);
  if (b.length !== 0x38 || ((b[2] << 8) | b[3]) !== SECURE_SERVICE.SESSION_RESPONSE || ((b[4] << 8) | b[5]) !== 0x38) return null;
  return { sessionId: (b[6] << 8) | b[7], publicKey: b.slice(8, 40), mac: b.slice(40, 56) };
}
