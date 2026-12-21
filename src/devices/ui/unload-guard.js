export function attachUnloadGuard(target, isBusy) {
  const onUnload = (e) => {
    if (!isBusy()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  target.addEventListener('beforeunload', onUnload);
  return () => target.removeEventListener('beforeunload', onUnload);
}
