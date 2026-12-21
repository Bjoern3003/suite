
const DATA_NEWER = 'DATA_NEWER';

export function dataNewerText(t, error) {
  if (error?.code !== DATA_NEWER) return null;
  return t('Der Datenordner {dir} stammt von einer neueren Version der OpenKNX Suite ({version}). Bitte diese oder eine neuere Version starten.', error.params ?? {});
}
