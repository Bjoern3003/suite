import { t } from './i18n.js';

export const KO_OPEN = 'ko-open';
export const KO_OPEN_SECOND = 'ko-open-second';
export const isKoOpen = (action) => action === KO_OPEN || action === KO_OPEN_SECOND;

export const koJumpItems = (target) => {
  const title = target ? undefined : t('Keine Kommunikationsobjekte');
  return [
    { action: KO_OPEN, icon: 'swap-horizontal-bold', label: t('KOs öffnen'), disabled: !target, title },
    { action: KO_OPEN_SECOND, icon: 'dock-right', label: t('KOs im zweiten Panel öffnen'), disabled: !target, title },
  ];
};
