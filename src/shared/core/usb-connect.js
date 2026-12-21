import { N_ } from './i18n.js';

const KEY_RE = /^usb:([0-9a-z:._-]{1,200})$/;
export const usbKey = (id) => `usb:${id}`;
export const usbIdOf = (key) => (typeof key === 'string' ? KEY_RE.exec(key)?.[1] ?? null : null);

export const USB_ERROR_TEXT = {
  usbGone: N_('Die KNX-USB-Schnittstelle ist nicht angeschlossen. Es wurde keine andere Verbindung benutzt – bitte die Schnittstelle anstecken oder eine andere Verbindung wählen.'),
  usbBusy: N_('Die KNX-USB-Schnittstelle wird von einem anderen Programm benutzt – bitte dort trennen.'),
  usbAccess: N_('Kein Zugriff auf die KNX-USB-Schnittstelle – dem Programm fehlen die Rechte für das Gerät. Unter Linux braucht es dafür eine udev-Regel.'),
  usbUnsupported: N_('KNX-USB-Schnittstellen werden auf diesem System nicht unterstützt.'),
  usbOpen: N_('Die KNX-USB-Schnittstelle ließ sich nicht öffnen ({detail}).'),
  usbWrite: N_('An die KNX-USB-Schnittstelle ließ sich nicht senden ({detail}).'),
  usbNoKnx: N_('Das USB-Gerät antwortet nicht als KNX-Schnittstelle – bitte ab- und wieder anstecken.'),
  usbNoEmi: N_('Diese KNX-USB-Schnittstelle meldet kein cEMI, sie beherrscht nur ein älteres Protokoll (EMI1 bzw. EMI2). Der OpenKNX Editor braucht cEMI und kann sie nicht benutzen.'),
  usbNoBusmonitor: N_('Die KNX-USB-Schnittstelle unterstützt keinen Busmonitor.'),
  usbInit: N_('Die KNX-USB-Schnittstelle ließ sich nicht einrichten ({detail}).'),
  usbBusmonitor: N_('Auf der KNX-USB-Schnittstelle läuft der Busmonitor, sie kann nur eines zur Zeit – bitte zuerst den Busmonitor anhalten.'),
};
export const USB_BUSMONITOR_BUSY_TEXT = N_('Auf der KNX-USB-Schnittstelle läuft schon ein Gruppenmonitor oder ein Auftrag, sie kann nur eines zur Zeit – bitte zuerst dort anhalten, dann den Busmonitor starten.');
export const USB_FINAL = new Set(Object.keys(USB_ERROR_TEXT));
