import { openTunnelLink, TunnelError } from './tunnel-link.mjs';
import { openRoutingLink } from './routing-link.mjs';

export function openLink({ target, secureAccess = null, routingKey = null, routingOpen = null, reserved = null, ...rest } = {}) {
  if (!target) return Promise.reject(new TunnelError('none'));
  if (target.kind === 'routing') return openRoutingLink({ target, routingKey, routingOpen, reserved, ...rest });
  return openTunnelLink({ target, secureAccess, ...rest });
}
