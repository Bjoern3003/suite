import { el } from './dom.js';
import { t } from './i18n.js';

export const SECURE_BADGE_CLS = 'has-secure-badge';
export const secureBadgeProps = (props) => ({ ...props, iconCls: `${props.iconCls ?? ''} ${SECURE_BADGE_CLS}`.trim() });

export const assocSecureCell = () => el('span', 'secure-icon is-device mdi mdi-shield', { 'aria-label': t('Sicherheit') });
