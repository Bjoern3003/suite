import { t } from './i18n.js';
import { DEVICE_ICON_PROPS, tunnelIconProps } from './device-icon.js';
import { tunnelHasBus, tunnelDefaultName, tunnelName } from '../core/tunnels.js';

export const slotHasBus = tunnelHasBus;

export const slotDefaultName = (slot, index) => tunnelDefaultName(slot, index, t);

export const slotName = (slot, index) => tunnelName(slot, index, t);

export const slotIconProps = (slot, secure = false) => (slotHasBus(slot) ? tunnelIconProps(secure) : DEVICE_ICON_PROPS);
