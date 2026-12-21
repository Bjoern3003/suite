import { parsePeers, peerAllowed, addressText, forwardedAddressText } from './peer-filter.js';

const NAME = 'OPENKNX_ALLOWED_PROXIES';

export function parseProxies(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return { nets: [], errors: [] };
  const { nets, errors } = parsePeers(text, NAME);
  return { nets: errors.length ? [] : nets, errors };
}

export function browserOf(socketAddress, headers = {}, proxies = []) {
  const own = socketAddress ?? '';
  const none = { address: addressText(own) ?? own, valid: true, forwarded: false, trusted: false };
  if (!proxies.length || !peerAllowed(own, proxies)) return none;
  const raw = headers['x-forwarded-for'];
  const text = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
  if (text.trim() === '') return { ...none, trusted: true };
  const hops = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (hops.length === 0) return { address: '', valid: false, forwarded: true, trusted: true };
  let pick = hops[0];
  for (let i = hops.length - 1; i >= 0; i--) {
    const a = forwardedAddressText(hops[i]);
    if (a === null) return { address: '', valid: false, forwarded: true, trusted: true };
    if (!peerAllowed(a, proxies)) { pick = a; break; }
  }
  const address = forwardedAddressText(pick);
  if (address === null) return { address: '', valid: false, forwarded: true, trusted: true };
  return { address, valid: true, forwarded: true, trusted: true };
}
