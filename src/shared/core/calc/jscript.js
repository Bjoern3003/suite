export const JSCRIPT_RELAX_SOURCE = String.raw`function jscriptRelax(code) {
  var s = String(code), n = s.length, cuts = [], last = '', word = '', i = 0;
  var isId = function (c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$'; };
  var kw = ' return typeof case do else in instanceof new delete void throw ';
  var skip = function (p) {
    while (p < n) {
      var c = s[p];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\u00a0' || c === '\ufeff' || c === '\u2028' || c === '\u2029') p++;
      else if (c === '/' && s[p + 1] === '/') { while (p < n && s[p] !== '\n' && s[p] !== '\r') p++; }
      else if (c === '/' && s[p + 1] === '*') { p += 2; while (p < n && !(s[p] === '*' && s[p + 1] === '/')) p++; p += 2; }
      else break;
    }
    return p < n ? p : n;
  };
  while (i < n) {
    var ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) { i = skip(i); continue; }
    if (isId(ch)) { var st = i; while (i < n && isId(s[i])) i++; word = ''; for (var w = st; w < i; w++) word += s[w]; last = 'a'; continue; }
    if (ch === '"' || ch === "'" || ch === '\x60') {
      i++;
      while (i < n && s[i] !== ch) { if (s[i] === '\\') i++; i++; }
      i++; last = 'a'; word = ''; continue;
    }
    if (ch === '/' && (last === '' || (last !== 'a' && last !== ')' && last !== ']' && last !== '}') || (last === 'a' && kw.indexOf(' ' + word + ' ') >= 0))) {
      i++;
      var cls = false;
      while (i < n && s[i] !== '\n' && s[i] !== '\r') {
        var d = s[i];
        if (d === '\\') i++;
        else if (d === '[') cls = true;
        else if (d === ']') cls = false;
        else if (d === '/' && !cls) break;
        i++;
      }
      i++;
      while (i < n && isId(s[i])) i++;
      last = 'a'; word = ''; continue;
    }
    if (ch === ';' && last === '}') {
      var q = skip(i + 1);
      if (s[q] === 'e' && s[q + 1] === 'l' && s[q + 2] === 's' && s[q + 3] === 'e' && !isId(s[q + 4] || ' ')) cuts[cuts.length] = i;
    }
    last = ch; word = ''; i++;
  }
  if (!cuts.length) return s;
  var out = '', from = 0;
  for (var k = 0; k < cuts.length; k++) { for (var x = from; x < cuts[k]; x++) out += s[x]; from = cuts[k] + 1; }
  for (var y = from; y < n; y++) out += s[y];
  return out;
}`;
