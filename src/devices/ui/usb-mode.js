export async function chooseUsbMode({ api, store, createWatch, whenLoaded = Promise.resolve() }) {
  let about = null;
  try { about = await api.about(); } catch { }
  const local = about?.localUsb !== false;
  store.setLocalUsb(local);
  store.setSameHost(about?.sameHost === true);
  store.setAskLocked(about?.askLocked === true);
  store.setEspLocal?.(about?.espLocal === true);
  const webSerial = about != null && about.desktop !== true;
  store.setWebSerial?.(webSerial);
  if (!webSerial) return 'node';
  await whenLoaded;
  store.attachUsb(createWatch({ canAutoAsk: (device) => !store.hasServerPort(device.usb) }));
  return 'webserial';
}
