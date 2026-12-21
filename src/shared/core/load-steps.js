
import { child } from './xml.js';
import { isTrue, isFalse } from './xsd-boolean.js';

export const LD_OPS = Object.freeze([
  'Unload', 'Load', 'MaxLength', 'ClearCachedObjectTypes', 'LoadCompleted', 'AbsSegment', 'RelSegment', 'TaskSegment', 'TaskPtr', 'TaskCtrl1', 'TaskCtrl2',
  'WriteProp', 'CompareProp', 'LoadImageProp', 'InvokeFunctionProp', 'ReadFunctionProp', 'WriteMem', 'CompareMem', 'LoadImageMem',
  'WriteRelMem', 'CompareRelMem', 'LoadImageRelMem', 'Connect', 'Disconnect', 'Restart', 'MasterReset', 'Delay', 'SetControlVariable',
  'MapError', 'ProgressText', 'DeclarePropDesc', 'ClearLCFilterTable', 'Merge',
]);
const KNOWN = new Set(LD_OPS);

const NUMERIC = new Set([
  'LsmIdx', 'ObjType', 'Occurrence', 'ObjIdx', 'PropId', 'StartElement', 'Count', 'SegType', 'Address', 'Size', 'Access', 'MemType', 'SegFlags',
  'Mode', 'Fill', 'InitPtr', 'SavePtr', 'SerialPtr', 'Callback', 'Seg0', 'Seg1', 'Offset', 'EraseCode', 'ChannelNumber', 'MilliSeconds',
  'OriginalError', 'MappedError', 'LdCtrlFilter', 'TextId', 'MergeId', 'RetryInterval', 'TimeOut', 'MaxElements', 'ReadAccess', 'WriteAccess',
]);
const BOOLEAN = new Set(['Verify', 'Invert', 'AllowCachedValue', 'Trim', 'Value', 'UseFunctionProp', 'Writable']);

function typed(name, value) {
  if (NUMERIC.has(name) && /^-?\d+$/.test(value)) return Number(value);
  if (BOOLEAN.has(name) && (isTrue(value) || isFalse(value))) return isTrue(value);
  return value;
}

export function typedAttrs(attrs) {
  const out = {};
  for (const [k, v] of Object.entries(attrs)) out[k] = typed(k, v);
  return out;
}

function onErrors(el) {
  const list = el.children.filter((c) => c.name === 'OnError').map((c) => ({
    cause: c.attrs.Cause,
    ...(c.attrs.Ignore !== undefined ? { ignore: isTrue(c.attrs.Ignore) } : {}),
    ...(c.attrs.MessageRef !== undefined ? { messageRef: c.attrs.MessageRef } : {}),
  }));
  return list.length ? list : null;
}

export function parseLdSteps(parent) {
  const steps = [];
  for (const el of parent?.children ?? []) {
    if (el.name === 'choose') {
      steps.push({
        op: 'choose', ref: el.attrs.ParamRefId,
        whens: el.children.filter((w) => w.name === 'when').map((w) => ({
          ...(w.attrs.test !== undefined ? { test: w.attrs.test } : {}),
          ...(isTrue(w.attrs.default) ? { default: true } : {}),
          steps: parseLdSteps(w),
        })),
      });
      continue;
    }
    const op = el.name.startsWith('LdCtrl') ? el.name.slice(6) : el.name;
    if (!el.name.startsWith('LdCtrl') || !KNOWN.has(op)) {
      steps.push({ op, unknown: true, attrs: { ...el.attrs } });
      continue;
    }
    const oe = onErrors(el);
    steps.push({ op, ...typedAttrs(el.attrs), ...(oe ? { onError: oe } : {}) });
  }
  return steps;
}

export function parseLoadProcedures(el) {
  return (el?.children ?? []).filter((c) => c.name === 'LoadProcedure').map((p) => ({
    merge: p.attrs.MergeId !== undefined && /^\d+$/.test(p.attrs.MergeId) ? Number(p.attrs.MergeId) : null,
    steps: parseLdSteps(p),
  }));
}

export function walkSteps(steps, fn) {
  for (const s of steps ?? []) {
    fn(s);
    if (s.op === 'choose') for (const w of s.whens) walkSteps(w.steps, fn);
  }
}

export function readSegments(st) {
  const segments = [];
  for (const s of child(st, 'Code')?.children ?? []) {
    if (!/Segment$/.test(s.name)) continue;
    const data = child(s, 'Data')?.text?.replace(/\s+/g, '');
    const mask = child(s, 'Mask')?.text?.replace(/\s+/g, '');
    segments.push({
      id: s.attrs.Id, name: s.attrs.Name || s.name.replace('Segment', ''), kind: s.name,
      size: Number(s.attrs.Size || 0), address: s.attrs.Address !== undefined ? Number(s.attrs.Address) : null,
      lsm: s.attrs.LoadStateMachine !== undefined ? Number(s.attrs.LoadStateMachine) : null, fill: 0,
      ...(s.name === 'RelativeSegment' && Number(s.attrs.Offset) > 0 ? { offset: Number(s.attrs.Offset) } : {}),
      ...(data ? { data } : {}), ...(mask ? { mask } : {}),
    });
  }
  return segments;
}

function scanLoadProcedures(loadEl) {
  const lds = [];
  const props = [];
  (function walk(el, merge) {
    for (const c of el?.children ?? []) {
      if (c.name === 'LdCtrlRelSegment') lds.push(c.attrs);
      const fn = /^LdCtrlInvokeFunctionProp$/.test(c.name);
      const m = /^LdCtrl(Write|Compare|LoadImage)Prop$/.exec(c.name);
      const own = c.name === 'LoadProcedure' && c.attrs.MergeId !== undefined ? Number(c.attrs.MergeId) : merge;
      const at = c.attrs;
      const bases = {
        ...(at.BaseStartElement ? { baseStart: at.BaseStartElement } : {}), ...(at.BaseOccurrence ? { baseOccurrence: at.BaseOccurrence } : {}), ...(at.BaseObjIdx ? { baseObjIdx: at.BaseObjIdx } : {}),
      };
      if ((m || fn) && at.PropId !== undefined) {
        props.push({
          op: fn ? 'function' : { Write: 'write', Compare: 'compare', LoadImage: 'loadImage' }[m[1]], pid: Number(at.PropId),
          ...(at.ObjIdx !== undefined ? { objIdx: Number(at.ObjIdx) } : {}), ...(at.ObjType !== undefined ? { objType: Number(at.ObjType) } : {}), ...(at.Occurrence !== undefined ? { occurrence: Number(at.Occurrence) } : {}),
          count: at.Count !== undefined ? Number(at.Count) : 1, start: at.StartElement !== undefined ? Number(at.StartElement) : 1,
          data: at.InlineData ? String(at.InlineData).replace(/\s+/g, '') : null, applies: at.AppliesTo ?? null, merge: own ?? null, ...bases,
          ...(m?.[1] === 'Compare' && at.Invert === 'true' ? { invert: true } : {}), ...(m?.[1] === 'Compare' && at.Mask ? { mask: String(at.Mask).replace(/\s+/g, '') } : {}),
          ...((c.children ?? []).some((x) => x.name === 'OnError' && x.attrs.Cause === 'ResourceNotFound' && x.attrs.Ignore === 'true') ? { ignoreNotFound: true } : {}),
        });
      } else if (c.name === 'LdCtrlDeclarePropDesc' && at.PropId !== undefined) {
        props.push({
          op: 'declare', pid: Number(at.PropId),
          ...(at.ObjIdx !== undefined ? { objIdx: Number(at.ObjIdx) } : {}), ...(at.ObjType !== undefined ? { objType: Number(at.ObjType) } : {}), ...(at.Occurrence !== undefined ? { occurrence: Number(at.Occurrence) } : {}),
          count: 1, start: 1, data: null, propType: at.PropType ?? null, maxElements: at.MaxElements !== undefined ? Number(at.MaxElements) : null,
          readAccess: at.ReadAccess !== undefined ? Number(at.ReadAccess) : null, writeAccess: at.WriteAccess !== undefined ? Number(at.WriteAccess) : null, writable: at.Writable === undefined ? null : at.Writable === 'true',
          applies: at.AppliesTo ?? null, merge: own ?? null, ...bases,
        });
      } else if (c.name === 'LdCtrlMasterReset' && at.EraseCode !== undefined) {
        props.push({ op: 'masterReset', eraseCode: Number(at.EraseCode), channel: at.ChannelNumber !== undefined ? Number(at.ChannelNumber) : 0, count: 1, start: 1, data: null, applies: at.AppliesTo ?? null, merge: own ?? null });
      } else if (/^LdCtrl(Unload|Load|LoadCompleted)$/.test(c.name) && at.LsmIdx === undefined && at.ObjType !== undefined) {
        props.push({
          op: 'lsm', pid: 5, objType: Number(at.ObjType), ...(at.Occurrence !== undefined ? { occurrence: Number(at.Occurrence) } : {}),
          count: 1, start: 1, data: null, applies: at.AppliesTo ?? null, merge: own ?? null, ...bases,
        });
      }
      if (/^LdCtrl(Write|Compare|LoadImage)Mem$/.test(c.name) && at.AddressSpace === 'User' && at.Address !== undefined) {
        const size = at.Size !== undefined ? Number(at.Size) : at.InlineData ? String(at.InlineData).replace(/s+/g, '').length >> 1 : 0;
        if (size > 0) props.push({ op: 'userMem', address: Number(at.Address), size, applies: at.AppliesTo ?? null, merge: own ?? null });
      }
      walk(c, own);
    }
  })(loadEl, null);
  return { lds, props };
}

export function scanLoadProps(loadEl) {
  return scanLoadProcedures(loadEl).props;
}

export const BASE_ATTRS = Object.freeze({ BaseStartElement: ['StartElement', 1], BaseOccurrence: ['Occurrence', 0], BaseObjIdx: ['ObjIdx', 0] });

export function applyBaseAttrs(s, argNum) {
  let out = null;
  for (const [base, [attr, def]] of Object.entries(BASE_ATTRS)) {
    if (s[base] === undefined) continue;
    const v = argNum(s[base]);
    if (!Number.isFinite(v)) return { missing: s[base], attr: base };
    out ??= { ...s };
    out[attr] = v + (typeof s[attr] === 'number' ? s[attr] : def);
    delete out[base];
  }
  return { step: out ?? s };
}

export function resolveModuleLoadProp(p, argNum) {
  const { baseStart, baseOccurrence, baseObjIdx, ...rest } = p;
  const add = (id, cur, def) => { const v = argNum(id); return Number.isFinite(v) ? v + (cur ?? def) : NaN; };
  if (baseStart !== undefined) rest.start = add(baseStart, p.start, 1);
  if (baseOccurrence !== undefined) rest.occurrence = add(baseOccurrence, p.occurrence, 0);
  if (baseObjIdx !== undefined) rest.objIdx = add(baseObjIdx, p.objIdx, 0);
  return [rest.start, rest.occurrence, rest.objIdx].some((x) => x !== undefined && !Number.isFinite(x)) ? null : rest;
}

const FULL_DOWNLOAD = /^(full|auto|all|full,par|full,grp)$/;

export function applyLoadProcedureScan(segments, loadEl) {
  const { lds, props } = scanLoadProcedures(loadEl);
  const relLsms = new Set(segments.filter((x) => x.kind === 'RelativeSegment' && x.lsm !== null).map((x) => x.lsm));
  const lsmOf = (x) => {
    if (x.LsmIdx !== undefined) return Number(x.LsmIdx);
    if (Number(x.ObjType) === 3 && Number(x.Occurrence ?? 0) === 0 && relLsms.size === 1) return [...relLsms][0];
    return null;
  };
  for (const seg of segments) {
    if (seg.lsm === null) continue;
    const mine = lds.filter((x) => lsmOf(x) === seg.lsm);
    if (!mine.length) continue;
    const filling = mine.filter((x) => Number(x.Mode) !== 0 && x.Fill !== undefined);
    const pick = filling.find((x) => FULL_DOWNLOAD.test(x.AppliesTo ?? 'auto')) ?? filling[0];
    seg.fill = pick ? Number(pick.Fill) & 0xff : null;
  }
  return { unassigned: lds.some((x) => lsmOf(x) === null), loadProps: props };
}
