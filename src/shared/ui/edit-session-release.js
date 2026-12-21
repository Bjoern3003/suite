
export function releaseOnPageHide({ target = globalThis, ids, release }) {
  if (typeof target?.addEventListener !== 'function') return () => {};
  const onHide = () => { for (const id of [...(ids() ?? [])]) { try { release(id, { keepalive: true }); } catch { } } };
  target.addEventListener('pagehide', onHide);
  return () => target.removeEventListener('pagehide', onHide);
}
