import { activeParamRefs, dynamicParamRefs } from '../../../core/active-refs.js';
import { FN_OFF } from './graph.js';

const LOGIC_RE = /^LOG_f\d+Logic$/;
const logicRefsOf = new WeakMap();

function logicRefs(model) {
  let all = logicRefsOf.get(model);
  if (!all) {
    all = Object.values(model.params ?? {}).filter((p) => LOGIC_RE.test(p?.name ?? ''));
    logicRefsOf.set(model, all);
  }
  return all;
}

function anyInOperation(model, values, refs) {
  const used = refs.filter((p) => String(values?.[p.id] ?? p.value ?? '') !== FN_OFF);
  if (!used.length) return false;
  if (!model.dynamic) return true;
  const active = activeParamRefs(model, values);
  return used.some((p) => active.has(p.id) || !dynamicParamRefs(model).has(p.id));
}

export function hasLogicChannel(model, values) {
  return anyInOperation(model, values, logicRefs(model));
}

export function channelInOperation(model, values, c) {
  const name = `LOG_f${c}Logic`;
  return anyInOperation(model, values, logicRefs(model).filter((p) => p.name === name));
}
