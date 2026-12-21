import { t } from '../../shared/ui/i18n.js';
import { statusText, formFactorText, listText } from './catalog-device.js';
import { dateText } from './catalog-format.js';

export const DEVICES_COLS_KEY = 'openknx.cols.devicesCategoryDevices';
export const APPS_COLS_KEY = 'openknx.cols.devicesCategoryApps';

export const deviceListColumns = () => [
  { key: 'name', title: t('Name'), grow: 1, minWidth: 120, shrink: 'middle' },
  { key: 'id', title: t('Kennung'), grow: 0, minWidth: 90, sample: 'REG1-Base', optional: 5 },
  { key: 'nr', title: t('Nr'), grow: 0, minWidth: 48, sample: '88', optional: 9 },
  { key: 'platform', title: t('Plattform'), grow: 0, minWidth: 80, sample: 'RP2040', optional: 4 },
  { key: 'formFactor', title: t('Bauform'), grow: 0, minWidth: 90, sample: 'REG, 4 TE', optional: 6 },
  { key: 'mcu', title: t('MCU'), grow: 0, minWidth: 70, sample: 'ESP32-S3', optional: 3 },
  { key: 'network', title: t('Netzwerk'), grow: 0, minWidth: 80, sample: 'KNX TP', optional: 7 },
  { key: 'power', title: t('Versorgung'), grow: 0, minWidth: 90, sample: 'KNX-Bus', optional: 8 },
  { key: 'status', title: t('Status'), grow: 0, minWidth: 70, sample: 'Veraltet', optional: 2 },
  { key: 'apps', title: t('Applikationen'), grow: 0, minWidth: 90, sample: '88', optional: 1 },
];

export const appListColumns = () => [
  { key: 'app', title: t('Applikation'), grow: 1, minWidth: 120, shrink: 'middle' },
  { key: 'status', title: t('Status'), grow: 0, minWidth: 70, sample: 'Veraltet', optional: 1 },
  { key: 'version', title: t('Neueste Version'), grow: 0, minWidth: 100, sample: '88.88.88', optional: 4 },
  { key: 'date', title: t('Datum'), grow: 0, minWidth: 100, sample: '30.12.2026', optional: 2 },
  { key: 'appid', title: t('App-IDs'), grow: 0, minWidth: 110, sample: '$A012, $A013', optional: 5, hidden: true },
];

const TEXT = {
  name: (d) => d.name, id: (d) => d.id, nr: (d) => d.nr, platform: (d) => d.platform, formFactor: (d) => formFactorText(d.formFactor), mcu: (d) => d.mcu,
  network: (d) => listText('network', d.network), power: (d) => listText('power', d.power), status: (d) => statusText(d.status), apps: (d) => String(d.applications.length),
};
export const deviceListText = (dev, key) => TEXT[key]?.(dev) ?? null;
export const deviceListValue = (dev, key) => (key === 'apps' ? dev.applications.length : String(deviceListText(dev, key) ?? ''));

export const newestRelease = (app) => app.releases.find((r) => !r.prerelease) ?? app.releases[0] ?? null;
const appIdsOf = (app) => app.appIds.map((a) => a.appId).join(', ');
export const appListText = (app, key) => {
  const r = newestRelease(app);
  return ({
    app: app.label ?? app.key, status: statusText(app.status), version: r ? (r.version ?? r.tag) : null,
    date: r?.publishedAt ? dateText(r.publishedAt) : null, appid: appIdsOf(app) || null,
  })[key] ?? null;
};
export const appListValue = (app, key) => {
  if (key === 'date') { const r = newestRelease(app); return r?.publishedAt ? Date.parse(r.publishedAt) : 0; }
  return String(appListText(app, key) ?? '');
};
