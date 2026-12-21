import { expand, activeRename, stateMemo } from './logic.js';
import { isBareChannel } from './model.js';

export function buildGroupObjectTree(model, values, rel, { withText = false } = {}) {
  if (!model) return null;
  const memo = stateMemo(model, values);
  const walk = (nodes) => {
    const seen = new Set();
    const out = { objs: [], nodes: [] };
    for (const n of expand(nodes, values, [], memo)) {
      if (n.t === 'co') {
        const c = model.coms[n.ref];
        const r = c ? rel(n.ref) : null;
        if (r && !seen.has(r)) { seen.add(r); out.objs.push(r); }
      } else if (n.t === 'cib' || n.t === 'ch' || n.t === 'pb') {
        const sub = walk(n.children);
        const channel = n.t === 'ch' && !isBareChannel(model, values, n);
        const folder = n.t === 'pb' && n.coTree;
        if ((channel || folder) && n.id && (channel || sub.objs.length || sub.nodes.length)) {
          const node = { type: channel ? 'Channel' : 'Folder', refId: rel(n.id), ...sub };
          const rn = withText ? activeRename(model, values, n, memo) : null;
          if (rn?.id) node.text = rn.id.startsWith(`${model.id}_`) ? `${model.id}_${rel(rn.id)}` : rn.id;
          out.nodes.push(node);
        } else {
          for (const o of sub.objs) if (!seen.has(o)) { seen.add(o); out.objs.push(o); }
          out.nodes.push(...sub.nodes);
        }
      }
    }
    return out;
  };
  return walk(model.dynamic);
}

const listOf = (value) => String(value ?? '').split(/\s+/).filter(Boolean);

export function groupObjectTreeEl(tree) {
  if (!tree || (!tree.objs.length && !tree.nodes.length)) return null;
  const nodeEl = (node) => ({
    name: 'Node',
    attrs: {
      Type: node.type, RefId: node.refId, ...(node.text !== undefined ? { Text: node.text } : {}),
      ...(node.objs.length ? { GroupObjectInstances: node.objs.join(' ') } : {}),
    },
    children: node.nodes.length ? [{ name: 'Nodes', attrs: {}, children: node.nodes.map(nodeEl) }] : [],
  });
  return {
    name: 'GroupObjectTree',
    attrs: tree.objs.length ? { GroupObjectInstances: tree.objs.join(' ') } : {},
    children: tree.nodes.length ? [{ name: 'Nodes', attrs: {}, children: tree.nodes.map(nodeEl) }] : [],
  };
}

export function normalizedTree(x) {
  if (!x) return null;
  const fromEl = (e, root) => {
    const nodes = (e.children ?? []).filter((c) => c.name === 'Nodes').flatMap((c) => c.children.filter((n) => n.name === 'Node'));
    return {
      ...(root ? {} : { type: e.attrs.Type, refId: e.attrs.RefId, text: e.attrs.Text }),
      objs: listOf(e.attrs.GroupObjectInstances), nodes: nodes.map((n) => fromEl(n, false)),
    };
  };
  const fromTree = (t, root) => ({
    ...(root ? {} : { type: t.type, refId: t.refId, text: t.text }), objs: t.objs, nodes: t.nodes.map((n) => fromTree(n, false)),
  });
  return x.name === 'GroupObjectTree' ? fromEl(x, true) : fromTree(x, true);
}
