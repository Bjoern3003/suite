
const BOOL_FALSE = ['IsAccessory', 'HasApplicationProgram2', 'IsPowerSupply', 'IsChoke', 'IsCoupler', 'IsPowerLineRepeater', 'IsPowerLineSignalFilter', 'IsCable', 'IsIPEnabled', 'NoDownloadWithoutPlugin'];
const TYPES = {
  Hardware: {
    ...Object.fromEntries(BOOL_FALSE.map((a) => [a, ['b', 'false']])),
    HasIndividualAddress: ['b'], HasApplicationProgram: ['b'], VersionNumber: ['i'], BusCurrent: ['f'], NonRegRelevantDataVersion: ['i', '0'],
  },
  Product: { IsRailMounted: ['b'], WidthInMillimeter: ['f'], NonRegRelevantDataVersion: ['i', '0'] },
  RegistrationInfo: { RegistrationKey: ['s', 'knxconv'] },
  TranslationUnit: { Version: ['i', '0'] },
};
const ORDER = {
  Hardware: ['Products', 'Hardware2Programs'],
  Product: ['Baggages', 'Attributes', 'RegistrationInfo'],
  Hardware2Program: ['ApplicationProgramRef', 'RegistrationInfo'],
};

const bool = (v) => (v === 'true' || v === '1' ? 'true' : v === 'false' || v === '0' ? 'false' : v);
const int = (v) => (/^\s*[+-]?\d+\s*$/.test(v) ? String(Number(v)) : v);

export function formatFloat(v) {
  const x = Number(String(v).trim());
  if (!Number.isFinite(x)) return v;
  const f = Math.fround(x);
  if (f === 0) return '0';
  for (const p of [7, 9]) {
    const s = f.toPrecision(p);
    if (p === 9 || Math.fround(Number(s)) === f) return gFormat(s, p);
  }
  return v;
}
function gFormat(s, p) {
  const [mant, expPart] = Number(s).toExponential(p - 1).split('e');
  const exp = Number(expPart);
  const trim = (t) => (t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t);
  if (exp < -5 || exp >= p) {
    const e = Math.abs(exp);
    return `${trim(mant)}E${exp < 0 ? '-' : '+'}${e < 10 ? `0${e}` : e}`;
  }
  return trim(Number(s).toFixed(Math.max(0, p - 1 - exp)));
}

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const XSD = 'http://www.w3.org/2001/XMLSchema';

export function normalizeHardware11(knx) {
  const root = { 'xmlns:xsi': XSI, 'xmlns:xsd': XSD };
  for (const [k, v] of Object.entries(knx.attrs)) if (!k.startsWith('xmlns:')) root[k] = v;
  knx.attrs = root;
  const rec = (e) => {
    for (const [k, v] of Object.entries(e.attrs)) if (v.includes('\t')) e.attrs[k] = v.replace(/\t/g, ' ');
    const t = TYPES[e.name];
    if (t) {
      for (const [a, [type, def]] of Object.entries(t)) {
        let v = e.attrs[a];
        if (v === undefined) continue;
        if (type === 'b') v = bool(v);
        else if (type === 'i') v = int(v);
        else if (type === 'f') v = formatFloat(v);
        if (def !== undefined && v === def) delete e.attrs[a]; else e.attrs[a] = v;
      }
    }
    const order = ORDER[e.name];
    if (order && e.children.length > 1) {
      const rank = (c) => { const i = order.indexOf(c.name); return i < 0 ? order.length : i; };
      e.children = e.children.map((c, i) => [c, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
    }
    for (const c of e.children) rec(c);
  };
  rec(knx);
}
