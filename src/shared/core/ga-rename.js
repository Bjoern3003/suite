
export function commonNamePrefix(names) {
  const list = names.map((n) => String(n ?? ''));
  if (!list.length) return '';
  let p = list[0];
  for (const n of list) while (!n.startsWith(p)) p = p.slice(0, -1);
  const boundary = list.every((n) => n.length === p.length || n[p.length] === ' ');
  const cut = boundary ? p.length : p.lastIndexOf(' ');
  return cut < 0 ? '' : p.slice(0, cut).trimEnd();
}

export function renameName(name, search, replacement) {
  const n = String(name ?? '');
  return search && n.includes(search) ? n.split(search).join(replacement ?? '') : n;
}

export const nameHits = (name, search) => !!search && String(name ?? '').includes(search);

export function renameChanges(items, search, replacement) {
  return items.map((g) => ({ id: g.id, name: renameName(g.name, search, replacement), old: g.name ?? '' })).filter((c) => c.name !== c.old).map(({ id, name }) => ({ id, name }));
}
