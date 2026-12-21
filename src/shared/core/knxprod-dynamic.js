
import { isTrue } from './xsd-boolean.js';
import { child, kids } from './xml.js';
import { N_ } from './i18n.js';

const REMAP = ['id', 'ref', 'target', 'source', 'tpr', 'pref'];
const tprOf = (el) => (el.attrs.TextParameterRefId ? { tpr: el.attrs.TextParameterRefId } : {});

export function createRun({ raw, warnings, seq, moduleDefs, dynamicEl }) {
  const dynPos = new Map();
  numberDynamic(dynPos, dynamicEl ?? { children: [] });
  return { raw, warnings, seq, moduleDefs, dynPos, whenPath: [], wid: 0 };
}

function numberDynamic(dynPos, root) {
  (function number(e, n) { const i = n.i++; if (e.name === 'Module' || e.name === 'Repeat') dynPos.set(e, i); for (const c of e.children) number(c, n); })(root, { i: 0 });
}

export function convertDynamic(run, dynamicEl) {
  return convertAll(run, dynamicEl?.children ?? []);
}

export function inInstance(n, ctx) {
  const c = { ...n, args: ctx.args, ...(ctx.argTr ? { argTr: ctx.argTr } : {}) };
  for (const k of REMAP) if (c[k]) c[k] = ctx.remap(c[k]);
  for (const k of ['rows', 'cols']) if (c[k]?.some((x) => x.tpr)) c[k] = c[k].map((x) => (x.tpr ? { ...x, tpr: ctx.remap(x.tpr) } : x));
  if (n.id) c.tid = n.id;
  return c;
}

function blockAccess(run, x, ctx) {
  if (x.Access !== undefined || !x.ParamRefId) return x.Access;
  return (ctx?.params ?? run.raw.params)[x.ParamRefId]?.access === 'None' ? 'None' : undefined;
}

const sepOrder = (run, x) => (run.raw.preEts4 && Number.isFinite(Number(x.DisplayOrder)) && x.DisplayOrder !== undefined ? { order: Number(x.DisplayOrder) } : {});

function convertAll(run, list, ctx = null) {
  return list.flatMap((el) => convert(run, el, ctx));
}

function convert(run, el, ctx) {
  const x = el.attrs;
  let n;
  switch (el.name) {
    case 'Channel':
      n = { t: 'ch', id: x.Id, name: x.Name, text: x.Text ?? x.Name ?? '', number: x.Number, tpr: x.TextParameterRefId, icon: x.Icon, help: x.HelpContext, children: convertAll(run, el.children, ctx) };
      break;
    case 'ChannelIndependentBlock':
      n = { t: 'cib', children: convertAll(run, el.children, ctx) };
      break;
    case 'ParameterBlock':
      n = {
        t: 'pb', id: x.Id, name: x.Name, text: x.Text ?? '', tpr: x.TextParameterRefId,
        inline: isTrue(x.Inline), layout: x.Layout, help: x.HelpContext, access: blockAccess(run, x, ctx),
        icon: x.Icon, coTree: isTrue(x.ShowInComObjectTree), pref: x.ParamRefId,
        rows: kids(child(el, 'Rows'), 'Row').map((r) => ({ id: r.attrs.Id, text: r.attrs.Text ?? '', collapse: isTrue(r.attrs.CollapseIfEmpty), ...tprOf(r) })),
        cols: kids(child(el, 'Columns'), 'Column').map((c) => ({ id: c.attrs.Id, text: c.attrs.Text ?? '', width: c.attrs.Width, ...tprOf(c) })),
        children: convertAll(run, el.children, ctx),
      };
      break;
    case 'ParameterRefRef':
      n = { t: 'p', ref: x.RefId, cell: x.Cell, indent: x.IndentLevel ? Number(x.IndentLevel) : 0, help: x.HelpContext, icon: x.Icon };
      break;
    case 'ParameterSeparator':
      n = { t: 'sep', id: x.Id, text: x.Text ?? '', hint: x.UIHint ?? (isTrue(x.HorizontalRuler) ? 'HorizontalRuler' : undefined), cell: x.Cell, tpr: x.TextParameterRefId, icon: x.Icon, access: x.Access, help: x.HelpContext, ...sepOrder(run, x) };
      break;
    case 'ComObjectRefRef':
      n = { t: 'co', ref: x.RefId };
      break;
    case 'Button':
      n = { t: 'btn', id: x.Id, name: x.Name, text: x.Text ?? '', cell: x.Cell, access: x.Access, icon: x.Icon, tpr: x.TextParameterRefId, handler: x.EventHandler, hparams: x.EventHandlerParameters, online: x.EventHandlerOnline };
      break;
    case 'choose':
      n = {
        t: 'choose', ref: x.ParamRefId,
        whens: kids(el, 'when').map((w) => {
          const id = ++run.wid;
          run.whenPath.push(id);
          const children = convertAll(run, w.children, ctx);
          run.whenPath.pop();
          return { wid: id, test: w.attrs.test, def: isTrue(w.attrs.default), children };
        }),
      };
      break;
    case 'Assign':
      n = { t: 'as', target: x.TargetParamRefRef, source: x.SourceParamRefRef, value: x.Value };
      break;
    case 'Rename': case 'ParameterBlockRename':
      n = { t: 'rn', id: x.Id, ref: x.RefId, text: x.Text ?? '' };
      break;
    case 'Module':
      return moduleNode(run, el);
    case 'Repeat':
      return repeatNode(run, el, ctx);
    case 'Rows': case 'Columns':
      return [];
    default:
      run.warnings.add(el.name);
      return [];
  }
  return [n];
}

function moduleNode(run, el) {
  const def = run.moduleDefs[el.attrs.RefId];
  if (!def) { run.warnings.add(N_('Module (Definition fehlt)')); return []; }
  const args = el.children.filter((a) => /Arg$/.test(a.name) && def.args[a.attrs.RefId]).map((a) => ({
    ref: a.attrs.RefId,
    ...(a.attrs.Value !== undefined ? { value: a.attrs.Value } : {}),
    ...(a.attrs.AllocatorRefId ? { allocator: a.attrs.AllocatorRefId } : {}),
    ...(a.attrs.BaseValue ? { base: a.attrs.BaseValue } : {}),
    ...(a.name === 'TextArg' && a.attrs.Id ? { id: a.attrs.Id } : {}),
  }));
  return [{ t: 'module', id: el.attrs.Id, def: def.id, args, xo: run.dynPos.get(el) }];
}

function repeatNode(run, el, ctx) {
  let count = Number(el.attrs.Count || 0);
  if (!Number.isInteger(count) || count < 0 || count > 4294967295) {
    run.warnings.add(N_('Repeat (Anzahl über Grenze)'));
    count = 0;
  }
  return [{ t: 'repeat', id: el.attrs.Id, ref: el.attrs.ParameterRefId ?? null, count, xo: run.dynPos.get(el), children: convertAll(run, el.children, ctx) }];
}

export function templateAllocators(allocs) {
  const out = Object.create(null);
  for (const [id, a] of Object.entries(allocs)) out[id] = { start: a.start, max: Number.isFinite(a.max) ? a.max : null };
  return out;
}

function templateDef(run, def) {
  numberDynamic(run.dynPos, { children: def.dyn });
  const dynamic = convertAll(run, def.dyn, { params: def.params });
  const unions = [...new Set(Object.values(def.memParams ?? {}).map((m) => m.union).filter(Boolean))];
  return {
    id: def.id,
    args: Object.fromEntries(Object.entries(def.args).map(([id, a]) => [id, { name: a.name, type: a.type, allocates: a.allocates, align: a.align }])),
    allocators: templateAllocators(def.allocators),
    params: def.params, coms: def.coms, memParams: def.memParams ?? Object.create(null), unions,
    validations: def.validations, calcs: def.calcs ?? [],
    ...(def.loadProc ? { loadProc: def.loadProc, loadScan: def.loadScan ?? [] } : {}),
    dynamic,
    subDefs: convertModuleDefs(run, def.sub),
  };
}

export function convertModuleDefs(run, defs) {
  const out = Object.create(null);
  for (const d of Object.values(defs ?? {})) out[d.id] = templateDef(run, d);
  return out;
}
