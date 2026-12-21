import { zoomMenu } from './zoom.mjs';

export function macMenuTemplate(t, appName, zoom = {}) {
  const app = { app: appName };
  return [
    {
      label: appName,
      submenu: [
        { role: 'about', label: t('Über {app}', app) }, { type: 'separator' },
        { role: 'services', label: t('Dienste') }, { type: 'separator' },
        { role: 'hide', label: t('{app} ausblenden', app) }, { role: 'hideOthers', label: t('Andere ausblenden') },
        { role: 'unhide', label: t('Alle einblenden') }, { type: 'separator' },
        { role: 'quit', label: t('{app} beenden', app) },
      ],
    },
    {
      label: t('Bearbeiten'),
      submenu: [
        { role: 'undo', label: t('Rückgängig') }, { role: 'redo', label: t('Wiederholen') }, { type: 'separator' },
        { role: 'cut', label: t('Ausschneiden') }, { role: 'copy', label: t('Kopieren') }, { role: 'paste', label: t('Einfügen') },
        { role: 'selectAll', label: t('Alles auswählen') },
      ],
    },
    ...(zoom === false ? [] : [zoomMenu({ menu: t('Darstellung'), in: t('Vergrößern'), out: t('Verkleinern'), reset: t('Originalgröße') }, zoom)]),
    {
      label: t('Fenster'),
      role: 'window',
      submenu: [
        { role: 'minimize', label: t('Im Dock ablegen') }, { role: 'zoom', label: t('Zoomen') }, { type: 'separator' },
        { role: 'front', label: t('Alle nach vorne bringen') },
      ],
    },
  ];
}
