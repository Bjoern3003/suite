import { forwardedPrefix, forwardedProto, gatewaySecretOk } from '../../shared/server/access/gateway.js';

export function publicPrefix(req) {
  return req.app?.locals?.behindGateway ? forwardedPrefix(req.headers) : '';
}

export function publicProto(req) {
  if (!req.app?.locals?.behindGateway) return req.protocol;
  return forwardedProto(req.headers) || (req.socket?.encrypted ? 'https' : 'http');
}

export function gatewayGuard(secret) {
  return (req, res, next) => (gatewaySecretOk(req.headers, secret) ? next() : res.status(403).type('text/plain').send('Forbidden'));
}
