
const INLINE_MAX = 32;
const SECURITY_OBJECT_TYPE = 17;
const HEX = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const COMPARE_OPS = new Set(['CompareProp', 'CompareMem', 'CompareRelMem']);
const SKIP_ATTRS = new Set(['AppliesTo']);

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/[\t\r\n]+/g, ' ');
const secret = (s) => s?.origin?.kind === 'secure' || (s?.target?.objectType ?? s?.object?.type ?? s?.ObjType) === SECURITY_OBJECT_TYPE;

function attrsOf(e) {
  const s = e.step ?? {};
  const out = new Map();
  for (const [k, v] of Object.entries(s)) {
    if (!/^[A-Z]/.test(k) || SKIP_ATTRS.has(k) || v === null || v === undefined || typeof v === 'object') continue;
    out.set(k, v);
  }
  if (Number.isInteger(e.size)) out.set('Size', e.size);
  const data = COMPARE_OPS.has(e.op) ? e.expected : e.data;
  if (data instanceof Uint8Array) {
    if (e.op === 'WriteRelMem' || e.op === 'WriteMem') out.set('Size', data.length);
    if (secret(s)) { if (out.has('InlineData') || s.dataFrom === 'inline') out.set('InlineData', '[secure]'); }
    else if (data.length <= INLINE_MAX && (s.InlineData !== undefined || COMPARE_OPS.has(e.op))) out.set('InlineData', HEX(data));
    else if (data.length > INLINE_MAX) out.delete('InlineData');
  } else if (secret(s) && out.has('InlineData')) out.set('InlineData', '[secure]');
  return [...out];
}

function onErrorOf(s) {
  return (s?.onError ?? []).map((r) => {
    const a = [['Cause', r.cause], ['Ignore', r.ignore === true ? 'true' : undefined], ['MessageRef', r.messageRef]].filter(([, v]) => v !== undefined && v !== null);
    return `<OnError${a.map(([k, v]) => ` ${k}="${esc(v)}"`).join('')} />`;
  }).join('');
}

export function procedureStepLine(e) {
  const s = e.step ?? {};
  const head = `LdCtrl${e.op}${attrsOf(e).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}`;
  const err = onErrorOf(s);
  const ldctrl = err ? `<${head} >${err}</LdCtrl${e.op}>` : `<${head} />`;
  const o = s.origin ?? {};
  const data = COMPARE_OPS.has(e.op) ? e.expected : e.data ?? e.auto;
  return {
    index: e.index, op: e.op, origin: s.inserted ? 'inserted' : o.kind ?? 'unknown',
    ...(o.merge !== undefined && o.merge !== null ? { merge: o.merge } : {}),
    ...(o.module ? { module: o.module } : {}),
    ...(o.what ? { what: o.what } : {}),
    ...(o.program === 2 ? { program: 2 } : {}),
    ...(s.inserted ? { inserted: s.inserted } : {}),
    ldctrl,
    ...(data instanceof Uint8Array && data.length > INLINE_MAX ? { bytes: data.length } : {}),
    ...(e.skip ? { skip: e.skip } : {}),
  };
}

export const procedureSteps = (entries) => (entries ?? []).map(procedureStepLine);
