export const titleWithVersion = (title, version) => (version && !String(title).endsWith(` ${version}`) ? `${title} ${version}` : String(title));

export function attachVersionTitle(win, version, { title = null } = {}) {
  if (!version) return;
  if (title) win.setTitle(titleWithVersion(title, version));
  win.on('page-title-updated', (event, pageTitle) => { event.preventDefault(); win.setTitle(titleWithVersion(pageTitle || title || '', version)); });
}
