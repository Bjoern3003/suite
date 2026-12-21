
export const stepLabel = (key, params) => ({ key, ...(params && { params }) });

const sel = {
  ga: (id) => ({ kind: 'ga', ga: id }),
  line: (id) => ({ kind: 'line', line: id }),
  segment: (line, no) => ({ kind: 'segment', line, segment: no }),
  space: (id) => ({ kind: 'space', space: id }),
  func: (id) => ({ kind: 'func', func: id }),
  trade: (id) => ({ kind: 'trade', trade: id }),
};
export const stepSel = sel;

export const created = (kind, jump) => ({ ...jump, selectCreated: true, createdKind: kind });
export function createdSel(kind, id) {
  if (id == null || id === '') return null;
  if (kind === 'dev') return { kind: 'dev', dev: id };
  return sel[kind]?.(id) ?? null;
}

export function deriveJump(object, parent) {
  if (!object?.kind) return parent ? { view: viewOfSel(parent), parent } : undefined;
  const { kind, id } = object;
  const withParent = (j) => (parent ? { ...j, parent } : j);
  switch (kind) {
    case 'groupAddress': return withParent({ view: 'groups', ...(id != null && id !== '' && { select: sel.ga(id) }) });
    case 'area': return withParent({ view: 'topology', ...(id != null && id !== '' && { select: sel.line(`${id}.0`) }) });
    case 'line': return withParent({ view: 'topology', ...(id != null && id !== '' && { select: sel.line(id) }) });
    case 'space': return withParent({ view: 'buildings', ...(id != null && id !== '' && { select: sel.space(id) }) });
    case 'function': return withParent({ view: 'buildings', ...(id != null && id !== '' && { select: sel.func(id) }) });
    case 'trade': return withParent({ view: 'buildings', ...(id != null && id !== '' && { select: sel.trade(id) }) });
    case 'device': return withParent({ view: 'device', ...(id != null && id !== '' && { dev: id }) });
    case 'todo': return { view: 'advanced', page: 'tasks', ...(id != null && id !== '' && { focus: { kind: 'row', attr: 'todo', id } }) };
    case 'certificate': return { view: 'advanced', page: 'security', ...(id != null && id !== '' && { focus: { kind: 'row', attr: 'serial', id } }) };
    case 'keyring': return { view: 'advanced', page: 'security' };
    case 'catalogEntry': return { view: 'catalog', ...(id != null && id !== '' && { focus: { id } }) };
    case 'topology': return { view: 'topology' };
    case 'catalog': return { view: 'catalog' };
    case 'security': return { view: 'advanced', page: 'security' };
    case 'project': return { view: 'advanced', page: 'settings', ...(id && { focus: { kind: 'prop', key: id } }) };
    case 'cover': return { view: 'advanced', page: 'settings' };
    default: return parent ? { view: viewOfSel(parent), parent } : undefined;
  }
}

function viewOfSel(s) {
  if (s?.kind === 'ga') return 'groups';
  if (s?.kind === 'line' || s?.kind === 'segment') return 'topology';
  return 'buildings';
}

const makeInfo = (info) => () => {
  const i = (typeof info === 'function' ? info() : info) ?? {};
  const jump = i.jump ?? deriveJump(i.object, i.parent);
  return { label: i.label, ...(i.object && { object: i.object }), ...(jump && { jump }) };
};

export function projectOp(api, info, fn) {
  if (typeof api?.op !== 'function') return fn();
  return api.op(makeInfo(info), fn);
}

export function beginOp(api, info) {
  return typeof api?.op === 'function' ? api.op(makeInfo(info)) : null;
}
