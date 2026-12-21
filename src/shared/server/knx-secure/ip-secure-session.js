import { createHash, createPublicKey, createPrivateKey as importRaw, diffieHellman, generateKeyPairSync, pbkdf2Sync } from 'node:crypto';
import { ccmEncrypt, bytes, be16, xor, header, SERVICE_SESSION_RESPONSE, SERVICE_SESSION_AUTHENTICATE } from './ip-secure-ccm.js';

export const SALT_DEVICE = 'device-authentication-code.1.secure.ip.knx.org';
export const SALT_USER = 'user-password.1.secure.ip.knx.org';
export const PBKDF2_ROUNDS = 65536;

const ASN1_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const rawPublic = (keyObject) => Uint8Array.from(Buffer.from(keyObject.export({ format: 'jwk' }).x, 'base64url'));

export function createSessionKeys(seed) {
  let own;
  if (seed === undefined) own = generateKeyPairSync('x25519').privateKey;
  else own = importRaw({ key: Buffer.concat([ASN1_X25519, Buffer.from(bytes(seed, 32, 'Schlüsselstamm'))]), format: 'der', type: 'pkcs8' });
  const publicKey = rawPublic(createPublicKey(own));
  function derive(peerPublic) {
    try {
      const peer = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(bytes(peerPublic, 32, 'öffentlicher Schlüssel')).toString('base64url') }, format: 'jwk' });
      const secret = Uint8Array.from(diffieHellman({ privateKey: own, publicKey: peer }));
      return { secret, sessionKey: Uint8Array.from(createHash('sha256').update(secret).digest().subarray(0, 16)) };
    } catch { return null; }
  }
  return { publicKey, derive };
}

const pbkdf2 = (text, salt) => Uint8Array.from(pbkdf2Sync(Buffer.from(String(text ?? ''), 'latin1'), Buffer.from(salt.normalize('NFKC'), 'utf8'), PBKDF2_ROUNDS, 16, 'sha256'));
export const passwordHash = (password) => pbkdf2(password, SALT_USER);
export const deviceAuthenticationCode = (password) => pbkdf2(password, SALT_DEVICE);

const ZERO6 = new Uint8Array(6);
export function sessionResponseMac(authCode, sessionId, clientPublic, serverPublic) {
  const a = Uint8Array.from([...header(SERVICE_SESSION_RESPONSE, 0x38), ...be16(sessionId), ...xor(bytes(clientPublic, 32, 'X'), bytes(serverPublic, 32, 'Y'))]);
  return ccmEncrypt({ key: authCode, seq: 0, serial: ZERO6, tag: 0, a }).mac;
}
export function sessionAuthenticateMac(hash, userId, clientPublic, serverPublic) {
  const a = Uint8Array.from([...header(SERVICE_SESSION_AUTHENTICATE, 0x18), 0x00, userId & 0xff, ...xor(bytes(clientPublic, 32, 'X'), bytes(serverPublic, 32, 'Y'))]);
  return ccmEncrypt({ key: hash, seq: 0, serial: ZERO6, tag: 0, a }).mac;
}
