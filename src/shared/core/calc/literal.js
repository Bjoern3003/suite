const MAX_TIEFE = 64;
const BS = String.fromCharCode(92);

class LiteralFehler extends Error {}

export function parseLiteral(text) {
  const s = String(text);
  let i = 0;
  const fail = (m) => { throw new LiteralFehler(`${m} (Position ${i})`); };
  const ws = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; }
      else if (s.startsWith('/*', i)) { const e = s.indexOf('*/', i + 2); if (e < 0) fail('Kommentar nicht beendet'); i = e + 2; }
      else return;
    }
  };
  const string = () => {
    const q = s[i++]; let out = '';
    while (i < s.length && s[i] !== q) {
      let c = s[i++];
      if (c === BS) {
        c = s[i++];
        if (c === 'n') out += '\n'; else if (c === 't') out += '\t'; else if (c === 'r') out += '\r'; else if (c === 'b') out += '\b'; else if (c === 'f') out += '\f'; else if (c === '0') out += '\0';
        else if (c === 'x' && /^[0-9a-fA-F]{2}$/.test(s.slice(i, i + 2))) { out += String.fromCharCode(parseInt(s.slice(i, i + 2), 16)); i += 2; }
        else if (c === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(i, i + 4))) { out += String.fromCharCode(parseInt(s.slice(i, i + 4), 16)); i += 4; }
        else if (c === undefined) fail('String nicht beendet');
        else out += c;
      } else out += c;
    }
    if (i >= s.length) fail('String nicht beendet');
    i++;
    return out;
  };
  const number = () => {
    const m = /^[+-]?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s.slice(i));
    if (!m) fail('Zahl erwartet');
    i += m[0].length;
    const neg = m[0][0] === '-', body = m[0].replace(/^[+-]/, '');
    const n = Number(body);
    return neg ? -n : n;
  };
  const ident = () => { const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i)); if (!m) return null; i += m[0].length; return m[0]; };
  const value = (d) => {
    if (d > MAX_TIEFE) fail('zu tief verschachtelt');
    ws();
    const c = s[i];
    if (c === '{') {
      i++; const o = {};
      for (;;) {
        ws();
        if (s[i] === '}') { i++; return o; }
        let key;
        if (s[i] === '"' || s[i] === "'") key = string();
        else if (/[\d.]/.test(s[i] ?? '')) key = String(number());
        else { key = ident(); if (key === null) fail('Schlüssel erwartet'); }
        ws(); if (s[i] !== ':') fail('":" erwartet'); i++;
        const v = value(d + 1);
        if (key !== '__proto__') o[key] = v;
        ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === '}') { i++; return o; }
        fail('"," oder "}" erwartet');
      }
    }
    if (c === '[') {
      i++; const a = [];
      for (;;) {
        ws();
        if (s[i] === ']') { i++; return a; }
        a.push(value(d + 1)); ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; return a; }
        fail('"," oder "]" erwartet');
      }
    }
    if (c === '"' || c === "'") return string();
    if (c !== undefined && /[\d.+-]/.test(c)) return number();
    const id = ident();
    if (id === 'true') return true;
    if (id === 'false') return false;
    if (id === 'null') return null;
    if (id === 'undefined') return undefined;
    return fail(id ? `Ausdruck "${id}" nicht erlaubt` : 'Wert erwartet');
  };
  const v = value(0);
  ws();
  if (i < s.length) fail('Text nach dem Wert');
  return v;
}

export function parseContext(s, what = 'Parameter') {
  if (!s || !String(s).trim()) return {};
  try { return JSON.parse(s); } catch { }
  try { return parseLiteral(s) ?? {}; } catch (e) {
    console.warn(`knxprod: ${what} nicht lesbar (${e.message}): ${String(s).slice(0, 80)}`);
    return {};
  }
}
