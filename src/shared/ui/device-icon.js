import { el } from './dom.js';
import { secureBadgeProps } from './secure-shield.js';

export const DEVICE_ICON = 'network-outline';
export const DEVICE_ICON_CLS = 'is-device';
export const DEVICE_ICON_PROPS = { icon: DEVICE_ICON, iconCls: DEVICE_ICON_CLS };

export function deviceIconEl(extra = '') {
  return el('span', `mdi mdi-${DEVICE_ICON} ${DEVICE_ICON_CLS} ${extra}`.trim(), { 'aria-hidden': 'true' });
}

const TUNNEL_ICON = 'tunnel-outline';
const TUNNEL_ICON_CLS = 'is-tunnel';
export const TUNNEL_ICON_PROPS = { icon: TUNNEL_ICON, iconCls: TUNNEL_ICON_CLS };
export const tunnelIconProps = (secure) => (secure ? secureBadgeProps(TUNNEL_ICON_PROPS) : TUNNEL_ICON_PROPS);
