import { compareMakers } from './meta.js';

const SEP = '/';

const pathKey = (path, root = 'all', first = SEP) => root + first + path.join(SEP);

const keyPart = (key, root = 'all', first = SEP) => (key.startsWith(root + first) ? key.slice(root.length + first.length) : '');

const pathUnder = (path, prefix) => !prefix || (path.join(SEP) + SEP).startsWith(prefix + SEP);

function buildCatalogTree(paths, keyOf = (p) => pathKey(p), extra = []) {
  const root = { count: 0, kids: new Map() };
  const add = (path, counted) => {
    if (!path?.length) return;
    if (counted) root.count++;
    let node = root;
    path.forEach((part, i) => {
      if (!node.kids.has(part)) node.kids.set(part, { key: keyOf(path.slice(0, i + 1)), title: part, path: path.slice(0, i + 1), count: 0, kids: new Map() });
      node = node.kids.get(part);
      if (counted) node.count++;
    });
  };
  for (const path of paths) add(path, true);
  for (const path of extra) add(path, false);
  const finish = (node, depth) => ({
    ...node,
    kids: [...node.kids.values()]
      .sort((a, b) => (depth === 0 ? compareMakers(a.title, b.title) : a.title.localeCompare(b.title, 'de')))
      .map((k) => finish(k, depth + 1)),
  });
  const done = finish(root, 0);
  delete done.key;
  return done;
}

export { SEP, pathKey, keyPart, pathUnder, buildCatalogTree };
