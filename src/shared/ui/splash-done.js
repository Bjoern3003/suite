
export const splashActive = () => !!globalThis.__splash || !!globalThis.document?.getElementById('ld-splash');

export function splashDone() {
  const doc = globalThis.document;
  if (globalThis.__splash) { globalThis.__splash.done?.(); return; }
  doc?.getElementById('ld-splash')?.remove();
  doc?.body?.removeAttribute('aria-busy');
}
