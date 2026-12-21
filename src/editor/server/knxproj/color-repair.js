import { colorRepair, colorRepairCandidate } from '../../../shared/core/format.js';

const COLOR_CANDIDATE = /<ParameterInstanceRef\b[^>]*\bValue="(?:\s*-\d|#|[0-9A-Fa-f]{8}"|[0-9A-Fa-f]{6}")/;

function replaceColors(text, isColor) {
  let fixed = 0;
  const out = text.replace(/<ParameterInstanceRef((?:\s+[\w:.-]+="[^"]*")*)(\s*\/?>)/g, (all, attrs, end) => {
    const v = /\bValue="([^"]*)"/.exec(attrs);
    const r = /\bRefId="([^"]*)"/.exec(attrs);
    if (!v || !r || !colorRepairCandidate(v[1])) return all;
    const fixedValue = colorRepair(v[1]);
    if (!fixedValue || !isColor(r[1])) return all;
    fixed += 1;
    return `<ParameterInstanceRef${attrs.slice(0, v.index)}Value="${fixedValue}"${attrs.slice(v.index + v[0].length)}${end}`;
  });
  return { text: out, fixed };
}

function deviceSpans(text) {
  const out = [];
  const re = /<DeviceInstance\b([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(text))) {
    const id = /(?:^|\s)Id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(m[1]);
    let end = re.lastIndex;
    if (!m[2]) {
      const close = text.indexOf('</DeviceInstance>', end);
      if (close < 0) break;
      end = close + '</DeviceInstance>'.length;
      re.lastIndex = end;
    }
    if (id) out.push({ id: id[1] ?? id[2], start: m.index, end });
  }
  return out;
}
export function colorCandidatesByDevice(bytes) {
  const text = typeof bytes === 'string' ? bytes : (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)).toString('latin1');
  const out = new Map();
  if (!COLOR_CANDIDATE.test(text)) return out;
  for (const d of deviceSpans(text)) {
    const list = [];
    for (const m of text.slice(d.start, d.end).matchAll(/<ParameterInstanceRef((?:\s+[\w:.-]+="[^"]*")*)(\s*\/?>)/g)) {
      const v = /\bValue="([^"]*)"/.exec(m[1]);
      const r = /\bRefId="([^"]*)"/.exec(m[1]);
      if (v && r && colorRepairCandidate(v[1]) && colorRepair(v[1])) list.push({ refId: r[1], value: v[1] });
    }
    if (list.length) out.set(d.id, [...(out.get(d.id) ?? []), ...list]);
  }
  return out;
}
export function colorBytesMatch(candidates, fixed) {
  const ids = new Set(fixed.map((x) => x.refId));
  const key = (x) => `${x.refId}|${x.value}`;
  const have = (candidates ?? []).filter((x) => ids.has(x.refId)).map(key).sort();
  const want = fixed.map(key).sort();
  return have.length === want.length && have.every((k, i) => k === want[i]);
}
export function repairColorBytesByDevice(bytes, plan) {
  if (!plan?.size) return { bytes, fixed: 0, devices: [], mismatch: [] };
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const text = buf.toString('latin1');
  let out = '';
  let at = 0;
  let fixed = 0;
  const devices = [];
  const mismatch = [];
  const seen = new Set();
  for (const d of deviceSpans(text)) {
    const list = plan.get(d.id);
    if (!list?.length) continue;
    seen.add(d.id);
    const refIds = new Set(list);
    const r = replaceColors(text.slice(d.start, d.end), (refId) => refIds.has(refId));
    if (r.fixed !== list.length) { mismatch.push(d.id); continue; }
    out += text.slice(at, d.start) + r.text;
    at = d.end;
    fixed += r.fixed;
    devices.push(d.id);
  }
  for (const id of plan.keys()) if (!seen.has(id) && plan.get(id)?.length) mismatch.push(id);
  if (!fixed) return { bytes, fixed: 0, devices, mismatch };
  return { bytes: Buffer.from(out + text.slice(at), 'latin1'), fixed, devices, mismatch };
}
