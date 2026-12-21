import { el } from './dom.js';

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', '', { href: url, download: name });
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
