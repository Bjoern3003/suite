
import { format, N_ } from '../i18n.js';

export const VBS_MAX_LOOPS = 100000;

const RUNTIME_TEXTS = [N_('Überlauf'), N_('Überlauf (CInt)'), N_('Überlauf (CLng)'), N_('Überlauf (CByte)'), N_('Typen unverträglich'), N_('Typen unverträglich: {wert}'),
  N_('Division durch Null'), N_('Ungültiger Prozeduraufruf (Round)'), N_('Ungültiger Prozeduraufruf (^)'),
  N_('Schleife läuft mehr als {n}-mal (Endlosschleife?)')];

export const VBS_VAR_PREFIX = 'v_';

const KEYWORDS = new Set(['and', 'as', 'boolean', 'byref', 'byte', 'byval', 'call', 'case', 'class', 'const', 'currency', 'dim', 'do', 'double', 'each', 'else',
  'elseif', 'empty', 'end', 'endif', 'enum', 'eqv', 'erase', 'event', 'exit', 'false', 'for', 'function', 'get', 'goto', 'if', 'imp', 'implements', 'in', 'integer',
  'is', 'let', 'like', 'long', 'loop', 'lset', 'me', 'mod', 'new', 'next', 'not', 'nothing', 'null', 'on', 'option', 'optional', 'or', 'paramarray', 'preserve',
  'private', 'public', 'raiseevent', 'redim', 'rem', 'resume', 'rset', 'select', 'set', 'shared', 'single', 'static', 'stop', 'sub', 'then', 'to', 'true', 'type',
  'typeof', 'until', 'variant', 'wend', 'while', 'with', 'xor']);

const table = (o) => Object.freeze(Object.assign(Object.create(null), o));
const FUNCTIONS = table({
  cint: { fn: '__vbs_CInt', min: 1, max: 1 }, clng: { fn: '__vbs_CLng', min: 1, max: 1 }, cbyte: { fn: '__vbs_CByte', min: 1, max: 1 },
  cdbl: { fn: '__vbs_CDbl', min: 1, max: 1 }, cbool: { fn: '__vbs_CBool', min: 1, max: 1 }, cstr: { fn: '__vbs_str', min: 1, max: 1 },
  isnumeric: { fn: '__vbs_IsNumeric', min: 1, max: 1 },
  int: { fn: '__vbs_Int', min: 1, max: 1 }, fix: { fn: '__vbs_Fix', min: 1, max: 1 },
  abs: { fn: '__vbs_Abs', min: 1, max: 1 }, sgn: { fn: '__vbs_Sgn', min: 1, max: 1 }, round: { fn: '__vbs_Round', min: 1, max: 2 },
});

const BINARY = table({
  imp: '__vbs_imp', eqv: '__vbs_eqv', xor: '__vbs_xor', or: '__vbs_or', and: '__vbs_and',
  '=': '__vbs_eq', '<>': '__vbs_ne', '<': '__vbs_lt', '>': '__vbs_gt', '<=': '__vbs_le', '>=': '__vbs_ge',
  '&': '__vbs_cat', '+': '__vbs_add', '-': '__vbs_sub', mod: '__vbs_mod', '\\': '__vbs_idiv', '*': '__vbs_mul', '/': '__vbs_div', '^': '__vbs_pow',
});
const COMPARE = table({ '=': '=', '<>': '<>', '><': '<>', '<': '<', '>': '>', '<=': '<=', '=<': '<=', '>=': '>=', '=>': '>=' });
const LEVELS = [['imp'], ['eqv'], ['xor'], ['or'], ['and'], null , Object.keys(COMPARE), ['&'], ['+', '-'], ['mod'], ['\\'], ['*', '/']];
const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;
const MAX_DEPTH = 200;

class VbsSyntaxError extends Error {
  constructor(key, params, line) { super(format(key, params)); this.key = key; this.params = params; this.line = line; }
}

const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isDigit = (c) => c >= '0' && c <= '9';
const isWordChar = (c) => isLetter(c) || isDigit(c) || c === '_';
const SPACES = ' \t\f\v ﻿';

function lex(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  const push = (t, v) => out.push({ t, v, line });
  const at = (k) => (k < n ? src[k] : '');
  const lineEnd = (k) => k >= n || src[k] === '\n' || src[k] === '\r';
  const skipLine = () => { while (!lineEnd(i)) i++; };
  const breakLen = (k) => (src[k] === '\r' && src[k + 1] === '\n' ? 2 : src[k] === '\r' || src[k] === '\n' ? 1 : 0);

  while (i < n) {
    const c = src[i];
    if (breakLen(i)) {
      push('nl');
      i += breakLen(i);
      line++;
    } else if (SPACES.includes(c)) {
      i++;
    } else if (c === '\'') {
      skipLine();
    } else if (c === '_') {
      let k = i + 1;
      while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
      if (!breakLen(k)) throw new VbsSyntaxError(N_('Unerwartetes Zeichen: {zeichen}'), { zeichen: JSON.stringify(c) }, line);
      i = k + breakLen(k);
      line++;
    } else if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (lineEnd(i)) throw new VbsSyntaxError(N_('Zeichenkette ohne Abschluss'), undefined, line);
        if (src[i] === '"') {
          if (at(i + 1) === '"') { s += '"'; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      push('str', s);
    } else if (isDigit(c) || (c === '.' && isDigit(at(i + 1)))) {
      let j = i;
      while (isDigit(at(j))) j++;
      if (at(j) === '.') { j++; while (isDigit(at(j))) j++; }
      if ((at(j) === 'e' || at(j) === 'E') && (isDigit(at(j + 1)) || ((at(j + 1) === '+' || at(j + 1) === '-') && isDigit(at(j + 2))))) {
        j += 2;
        while (isDigit(at(j))) j++;
      }
      const v = Number(src.slice(i, j));
      i = j;
      if ('#!@%'.includes(at(i)) && at(i) !== '') throw new VbsSyntaxError(N_('Typzeichen an Zahl nicht unterstützt: {zeichen}'), { zeichen: src[i] }, line);
      if (!Number.isFinite(v)) throw new VbsSyntaxError(N_('Zahl zu groß'), undefined, line);
      push('num', v);
    } else if (c === '&' && (/[Hh]/.test(at(i + 1)) ? /[0-9A-Fa-f]/.test(at(i + 2)) : /^[Oo]?[0-7]/.test(src.slice(i + 1, i + 3)))) {
      const hex = /[Hh]/.test(src[i + 1]);
      let j = i + (hex ? 2 : /[Oo]/.test(src[i + 1]) ? 2 : 1);
      const from = j;
      while (hex ? /[0-9A-Fa-f]/.test(at(j)) : /[0-7]/.test(at(j))) j++;
      const digits = src.slice(from, j).replace(/^0+(?=.)/, '');
      i = j;
      let long = false;
      if (at(i) === '&') { long = true; i++; }
      const v = digits.length > (hex ? 8 : 11) ? Infinity : parseInt(digits, hex ? 16 : 8);
      if (v > 0xFFFFFFFF) throw new VbsSyntaxError(N_('Überlauf im Zahlliteral'), undefined, line);
      push('num', !long && v <= 0xFFFF ? (v >= 0x8000 ? v - 0x10000 : v) : (v >= 0x80000000 ? v - 0x100000000 : v));
    } else if (isLetter(c)) {
      let j = i + 1;
      while (isWordChar(at(j))) j++;
      const word = src.slice(i, j);
      i = j;
      const low = word.toLowerCase();
      if (low === 'rem') { skipLine(); continue; }
      if (KEYWORDS.has(low)) push('kw', low);
      else push('id', word);
    } else if (c === '<' || c === '>' || c === '=') {
      const two = src.slice(i, i + 2);
      if (two.length === 2 && COMPARE[two]) { push('op', two); i += 2; } else { push('op', c); i++; }
    } else if ('+-*/\\^(),&'.includes(c)) {
      push('op', c);
      i++;
    } else if (c === ':') {
      push('colon');
      i++;
    } else if (c === '.') {
      throw new VbsSyntaxError(N_('Objekte und Eigenschaften (Punktschreibweise, z. B. Err.Number) nicht unterstützt'), undefined, line);
    } else if (c === '[') {
      throw new VbsSyntaxError(N_('Bezeichner in eckigen Klammern nicht unterstützt'), undefined, line);
    } else {
      throw new VbsSyntaxError(N_('Unerwartetes Zeichen: {zeichen}'), { zeichen: JSON.stringify(c) }, line);
    }
  }
  push('eof');
  return out;
}

function parse(tokens, ident) {
  let p = 0;
  let depth = 0;
  let forDepth = 0;
  let onError = false;
  const declared = new Set();
  const peek = (o = 0) => tokens[Math.min(p + o, tokens.length - 1)];
  const next = () => tokens[p < tokens.length - 1 ? p++ : p];
  const isKw = (v, o = 0) => peek(o).t === 'kw' && peek(o).v === v;
  const isOp = (v, o = 0) => peek(o).t === 'op' && peek(o).v === v;
  const fail = (key, params, tok = peek()) => { throw new VbsSyntaxError(key, params, tok.line); };
  const show = (tok) => (tr) => (tok.t === 'eof' ? tr(N_('Ende des Skripts')) : tok.t === 'nl' ? tr(N_('Zeilenende')) : tok.t === 'colon' ? tr(N_('„:“'))
    : tok.t === 'str' ? tr(N_('Zeichenkette')) : tr(N_('„{wort}“'), { wort: tok.v }));
  const expectKw = (v, label) => { if (!isKw(v)) fail(N_('{wort} erwartet, gefunden {gefunden}'), { wort: label, gefunden: show(peek()) }); next(); };
  const expectOp = (v) => { if (!isOp(v)) fail(N_('{wort} erwartet, gefunden {gefunden}'), { wort: `„${v}“`, gefunden: show(peek()) }); next(); };
  const enter = () => { if (++depth > MAX_DEPTH) fail(N_('Zu tief geschachtelt')); };
  const atLineEnd = () => peek().t === 'nl' || peek().t === 'eof';
  const atStmtEnd = () => atLineEnd() || peek().t === 'colon';
  const skipSeparators = () => { while (peek().t === 'nl' || peek().t === 'colon') next(); };

  function expr() {
    enter();
    const e = level(0);
    depth--;
    return e;
  }
  function level(i) {
    if (i === LEVELS.length) return power();
    if (LEVELS[i] === null) {
      if (isKw('not')) { next(); enter(); const e = { k: 'not', e: level(i) }; depth--; return e; }
      return level(i + 1);
    }
    let left = level(i + 1);
    for (;;) {
      const tok = peek();
      const op = tok.t === 'kw' || tok.t === 'op' ? tok.v : null;
      if (op === null || !LEVELS[i].includes(op)) return left;
      next();
      left = { k: 'bin', op: COMPARE[op] ?? op, l: left, r: level(i + 1) };
    }
  }
  function operand() {
    if (isOp('-') || isOp('+')) {
      const neg = next().v === '-';
      enter();
      const e = operand();
      depth--;
      return neg ? { k: 'neg', e } : e;
    }
    return primary();
  }
  function power() {
    let left = operand();
    while (isOp('^')) {
      next();
      left = { k: 'bin', op: '^', l: left, r: operand() };
    }
    return left;
  }
  function primary() {
    const tok = peek();
    if (tok.t === 'num') { next(); return { k: 'num', v: tok.v }; }
    if (tok.t === 'str') { next(); return { k: 'str', v: tok.v }; }
    if (tok.t === 'op' && tok.v === '(') {
      let k = 0;
      while (isOp('(', k)) k++;
      if (peek(k).t === 'id') {
        let c = 0;
        while (c < k && isOp(')', k + 1 + c)) c++;
        if (c === k && isOp('(', k + 1 + k)) {
          const idTok = peek(k);
          for (let q = 0; q < k; q++) next();
          next();
          for (let q = 0; q < k; q++) next();
          return callTail(idTok, true);
        }
      }
      next();
      const e = expr();
      expectOp(')');
      return e;
    }
    if (tok.t === 'kw') {
      if (tok.v === 'true') { next(); return { k: 'num', v: -1 }; }
      if (tok.v === 'false') { next(); return { k: 'num', v: 0 }; }
      if (tok.v === 'empty') { next(); return { k: 'empty' }; }
      if (tok.v === 'not') { next(); enter(); const e = { k: 'not', e: level(LEVELS.indexOf(null)) }; depth--; return e; }
      fail(N_('Nicht unterstützt im Ausdruck: {gefunden}'), { gefunden: show(tok) });
    }
    if (tok.t === 'id') {
      next();
      return callTail(tok, false);
    }
    fail(N_('Ausdruck erwartet, gefunden {gefunden}'), { gefunden: show(tok) });
  }
  function callTail(tok, geklammert) {
    const low = tok.v.toLowerCase();
    if (isOp('(')) {
      const f = FUNCTIONS[low];
      if (!f && !geklammert) fail(N_('Unbekannte Funktion oder Feld: {name}'), { name: tok.v }, tok);
      next();
      const args = [];
      if (!isOp(')')) { args.push(expr()); while (isOp(',')) { next(); args.push(expr()); } }
      expectOp(')');
      if (!f) return { k: 'mismatch', name: ident(tok.v, tok), args };
      if (args.length < f.min || args.length > f.max) fail(N_('Falsche Zahl von Argumenten für {name}'), { name: tok.v }, tok);
      return { k: 'call', fn: f.fn, args };
    }
    if (FUNCTIONS[low]) fail(N_('Funktion {name} ohne Argumente'), { name: tok.v }, tok);
    return { k: 'var', name: ident(tok.v, tok) };
  }

  function block(stop, missing) {
    enter();
    const body = [];
    for (;;) {
      const tok = peek();
      if (tok.t === 'nl' || tok.t === 'colon') { next(); continue; }
      if (tok.t === 'eof') { if (!stop.length) break; fail(...missing); }
      if (tok.t === 'kw' && stop.includes(tok.v)) break;
      body.push(...statement(false));
      if (!atStmtEnd() && !(peek().t === 'kw' && stop.includes(peek().v))) fail(N_('Anweisungsende erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
    }
    depth--;
    return body;
  }
  const MISSING_IF = [N_('ElseIf, Else oder End If fehlt')];
  const MISSING_WEND = [N_('{wort} fehlt'), { wort: 'Wend' }];
  const MISSING_NEXT = [N_('{wort} fehlt'), { wort: 'Next' }];
  const MISSING_SELECT = [N_('Case, Case Else oder End Select fehlt')];
  function inline() {
    const body = [];
    for (;;) {
      if (peek().t === 'colon') { next(); continue; }
      if (atLineEnd() || isKw('else') || (isKw('end') && isKw('if', 1))) return body;
      body.push(...statement(true));
      if (!atStmtEnd() && !isKw('else') && !isKw('end')) fail(N_('Anweisungsende erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
    }
  }
  function variableName() {
    const id = next();
    if (id.t !== 'id') fail(N_('Variablenname erwartet, gefunden {gefunden}'), { gefunden: show(id) }, id);
    if (FUNCTIONS[id.v.toLowerCase()]) fail(N_('Variable mit dem Namen der Funktion {name}'), { name: id.v }, id);
    return id;
  }
  function statement(inLine) {
    const tok = peek();
    if (tok.t === 'id') {
      next();
      if (!isOp('=')) fail(isOp('(') || !atStmtEnd() ? N_('Aufruf oder Feld nicht unterstützt: {name}') : N_('Unbekannte Anweisung: {name}'), { name: tok.v }, tok);
      if (FUNCTIONS[tok.v.toLowerCase()]) fail(N_('Zuweisung an die Funktion {name}'), { name: tok.v }, tok);
      const name = ident(tok.v, tok);
      next();
      return [{ k: 'assign', name, e: expr() }];
    }
    if (tok.t !== 'kw') fail(N_('Anweisung erwartet, gefunden {gefunden}'), { gefunden: show(tok) });
    switch (tok.v) {
      case 'dim': {
        next();
        const names = [];
        for (;;) {
          const id = variableName();
          if (isOp('(')) fail(N_('Felder (Arrays) nicht unterstützt: {name}'), { name: id.v }, id);
          const canon = ident(id.v, id);
          if (declared.has(canon)) fail(N_('Name erneut definiert: {name}'), { name: id.v }, id);
          declared.add(canon);
          names.push(canon);
          if (!isOp(',')) break;
          next();
        }
        return [{ k: 'dim', names }];
      }
      case 'if': return [ifStatement(inLine)];
      case 'while': {
        if (inLine) fail(N_('While in einem einzeiligen If nicht unterstützt'));
        next();
        const cond = expr();
        if (!atStmtEnd()) fail(N_('Zeilenende nach der While-Bedingung erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
        const body = block(['wend'], MISSING_WEND);
        next();
        return [{ k: 'while', cond, body }];
      }
      case 'for': {
        if (inLine) fail(N_('For in einem einzeiligen If nicht unterstützt'));
        next();
        const id = variableName();
        const name = ident(id.v, id);
        expectOp('=');
        const from = expr();
        expectKw('to', 'To');
        const to = expr();
        let step = null;
        if (peek().t === 'id' && peek().v.toLowerCase() === 'step') { next(); step = expr(); }
        if (!atStmtEnd()) fail(N_('Anweisungsende erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
        forDepth++;
        const body = block(['next'], MISSING_NEXT);
        forDepth--;
        next();
        return [{ k: 'for', name, from, to, step, body }];
      }
      case 'select': {
        if (inLine) fail(N_('Select Case in einem einzeiligen If nicht unterstützt'));
        return [selectStatement()];
      }
      case 'exit': {
        next();
        if (!isKw('for')) fail(N_('Nur „Exit For“ wird unterstützt'));
        if (!forDepth) fail(N_('Exit For außerhalb von For'));
        next();
        return [{ k: 'exitfor' }];
      }
      case 'on': {
        next();
        const err = next();
        const nope = () => fail(N_('Nur „On Error Resume Next“ und „On Error GoTo 0“ werden unterstützt'), undefined, err);
        if (err.t !== 'id' || err.v.toLowerCase() !== 'error') nope();
        onError = true;
        if (isKw('resume')) { next(); expectKw('next', 'Next'); return [{ k: 'onerror', resume: true }]; }
        if (isKw('goto')) { next(); const z = next(); if (z.t === 'num' && z.v === 0) return [{ k: 'onerror', resume: false }]; }
        return nope();
      }
      case 'option': {
        next();
        const w = next();
        if (w.t !== 'id' || w.v.toLowerCase() !== 'explicit') fail(N_('Nur „Option Explicit“ wird unterstützt'), undefined, w);
        return [];
      }
      default: return fail(N_('Nicht unterstützt: {gefunden}'), { gefunden: show(tok) });
    }
  }
  function ifStatement(inLine) {
    next();
    const cond = expr();
    expectKw('then', 'Then');
    if (!atStmtEnd()) {
      const then = inline();
      let els = null;
      if (isKw('else')) { next(); els = inline(); }
      if (isKw('end') && isKw('if', 1)) { next(); next(); }
      return { k: 'if', branches: [{ cond, body: then }], els };
    }
    if (inLine) fail(N_('Block-If in einem einzeiligen If nicht unterstützt'));
    const branches = [{ cond, body: block(['elseif', 'else', 'end'], MISSING_IF) }];
    let els = null;
    while (isKw('elseif')) {
      next();
      const c = expr();
      expectKw('then', 'Then');
      branches.push({ cond: c, body: block(['elseif', 'else', 'end'], MISSING_IF) });
    }
    if (isKw('else')) { next(); els = block(['end'], MISSING_IF); }
    expectKw('end', 'End If');
    expectKw('if', 'End If');
    return { k: 'if', branches, els };
  }
  function selectStatement() {
    next();
    expectKw('case', 'Case');
    const sel = expr();
    if (!atStmtEnd()) fail(N_('Anweisungsende erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
    skipSeparators();
    const cases = [];
    let els = null;
    while (!isKw('end')) {
      if (peek().t === 'eof') fail(...MISSING_SELECT);
      if (!isKw('case')) fail(N_('Case oder End Select erwartet, gefunden {gefunden}'), { gefunden: show(peek()) });
      next();
      if (isKw('else')) {
        next();
        els = block(['case', 'end'], MISSING_SELECT);
        if (isKw('case')) fail(N_('Case Else muss der letzte Fall sein'));
        break;
      }
      const tests = [expr()];
      while (isOp(',')) { next(); tests.push(expr()); }
      cases.push({ tests, body: block(['case', 'end'], MISSING_SELECT) });
    }
    expectKw('end', 'End Select');
    expectKw('select', 'End Select');
    return { k: 'select', e: sel, cases, els };
  }

  const body = block([], []);
  return { body, onError };
}

function num(v) {
  const s = String(v === 0 ? 0 : v);
  if (!/^-?(\d+(\.\d+)?(e[+-]\d+)?|Infinity)$/.test(s) || !Number.isFinite(v)) throw new Error('Ungültige Zahl im Syntaxbaum');
  return v < 0 ? `(${s})` : s;
}
const jsVar = (name) => {
  if (!IDENT.test(name)) throw new Error('Ungültiger Bezeichner im Syntaxbaum');
  return VBS_VAR_PREFIX + name;
};

function genExpr(e) {
  switch (e.k) {
    case 'num': return num(e.v);
    case 'str': return JSON.stringify(e.v);
    case 'empty': return 'undefined';
    case 'var': return jsVar(e.name);
    case 'neg': return `__vbs_neg(${genExpr(e.e)})`;
    case 'not': return `__vbs_not(${genExpr(e.e)})`;
    case 'mismatch': return `__vbs_err('Typen unverträglich')`;
    case 'call': return `${e.fn}(${e.args.map(genExpr).join(', ')})`;
    case 'bin': return `${BINARY[e.op]}(${genExpr(e.l)}, ${genExpr(e.r)})`;
    default: throw new Error(`Unbekannter Knoten ${e.k}`);
  }
}

function genBlock(body, ind, cx) {
  const out = [];
  const cond = (e) => (cx.resume ? `__vbs_t(function () { return __vbs_if(${genExpr(e)}); })` : `__vbs_if(${genExpr(e)})`);
  const guarded = (lines, fail = []) => (cx.resume
    ? [`${ind}try {`, ...lines.map((l) => `${ind}  ${l}`), `${ind}} catch (e) {`, `${ind}  __vbs_onerr(e);`, ...fail.map((l) => `${ind}  ${l}`), `${ind}}`]
    : lines.map((l) => `${ind}${l}`));
  for (const s of body) {
    switch (s.k) {
      case 'dim': break;
      case 'onerror': out.push(`${ind}__vbs_resume = ${s.resume};`); break;
      case 'assign': out.push(...guarded([`${jsVar(s.name)} = ${genExpr(s.e)};`])); break;
      case 'if': {
        s.branches.forEach((b, i) => {
          out.push(`${ind}${i ? '} else ' : ''}if (${cond(b.cond)}) {`);
          out.push(...genBlock(b.body, `${ind}  `, cx));
        });
        if (s.els) { out.push(`${ind}} else {`); out.push(...genBlock(s.els, `${ind}  `, cx)); }
        out.push(`${ind}}`);
        break;
      }
      case 'while':
        out.push(`${ind}while (${cond(s.cond)}) {`, `${ind}  __vbs_loop(++__vbs_steps);`);
        out.push(...genBlock(s.body, `${ind}  `, cx));
        out.push(`${ind}}`);
        break;
      case 'for': {
        const id = ++cx.uid;
        const to = `__vbs_to${id}`;
        const st = `__vbs_st${id}`;
        const ok = `__vbs_ok${id}`;
        const label = `__vbs_for${id}`;
        out.push(`${ind}var ${to}, ${st}${cx.resume ? `, ${ok} = true` : ''};`);
        out.push(...guarded([`${jsVar(s.name)} = __vbs_num(${genExpr(s.from)});`, `${to} = __vbs_num(${genExpr(s.to)});`,
          `${st} = ${s.step ? `__vbs_num(${genExpr(s.step)})` : '1'};`], [`${ok} = false;`]));
        const loopInd = cx.resume ? `${ind}  ` : ind;
        if (cx.resume) out.push(`${ind}if (${ok}) {`);
        out.push(`${loopInd}${label}: for (; __vbs_fchk(${jsVar(s.name)}, ${to}, ${st}); ${jsVar(s.name)} = __vbs_add(${jsVar(s.name)}, ${st})) {`,
          `${loopInd}  __vbs_loop(++__vbs_steps);`);
        cx.labels.push(label);
        out.push(...genBlock(s.body, `${loopInd}  `, cx));
        cx.labels.pop();
        out.push(`${loopInd}}`);
        if (cx.resume) out.push(`${ind}}`);
        break;
      }
      case 'exitfor': out.push(`${ind}break ${cx.labels[cx.labels.length - 1]};`); break;
      case 'select': {
        const id = ++cx.uid;
        const sv = `__vbs_sv${id}`;
        const sk = `__vbs_sk${id}`;
        out.push(`${ind}var ${sv}${cx.resume ? `, ${sk} = true` : ''};`);
        out.push(...guarded([`${sv} = ${genExpr(s.e)};`], [`${sk} = false;`]));
        const chainInd = cx.resume ? `${ind}  ` : ind;
        if (cx.resume) out.push(`${ind}if (${sk}) {`);
        const test = (e) => (cx.resume ? `__vbs_t(function () { return __vbs_selm(${sv}, ${genExpr(e)}); })` : `__vbs_selm(${sv}, ${genExpr(e)})`);
        s.cases.forEach((c, i) => {
          out.push(`${chainInd}${i ? '} else ' : ''}if (${c.tests.map(test).join(' || ')}) {`);
          out.push(...genBlock(c.body, `${chainInd}  `, cx));
        });
        if (s.els) {
          out.push(`${chainInd}${s.cases.length ? '} else ' : ''}{`);
          out.push(...genBlock(s.els, `${chainInd}  `, cx));
        }
        if (s.cases.length || s.els) out.push(`${chainInd}}`);
        if (cx.resume) out.push(`${ind}}`);
        break;
      }
      default: throw new Error(`Unbekannte Anweisung ${s.k}`);
    }
  }
  return out;
}
const hasLoop = (body) => body.some((s) => s.k === 'while' || s.k === 'for'
  || (s.k === 'if' && (s.branches.some((b) => hasLoop(b.body)) || (s.els && hasLoop(s.els))))
  || (s.k === 'select' && (s.cases.some((c) => hasLoop(c.body)) || (s.els && hasLoop(s.els)))));

const decimalOf = (lang) => (lang === undefined || lang === null || /^de/i.test(String(lang)) ? ',' : '.');

export function vbsToJs(code, options = {}) {
  if (typeof code !== 'string') return { ok: false, error: format(N_('Kein Skripttext')), key: N_('Kein Skripttext') };
  const known = new Map();
  for (const n of options.names ?? []) {
    if (typeof n === 'string' && IDENT.test(n) && !known.has(n.toLowerCase())) known.set(n.toLowerCase(), n);
  }
  const used = new Map();
  const ident = (word, tok) => {
    if (!IDENT.test(word)) throw new VbsSyntaxError(N_('Ungültiger Bezeichner: {name}'), { name: word }, tok.line);
    const low = word.toLowerCase();
    const canon = known.get(low) ?? low;
    if (!used.has(canon)) used.set(canon, known.has(low) ? canon : word);
    return canon;
  };
  try {
    const { body, onError } = parse(lex(code), ident);
    const locals = [...used.keys()].filter((c) => !known.has(c.toLowerCase()));
    const head = [`var __vbs_dec = ${JSON.stringify(decimalOf(options.lang))};`];
    if (hasLoop(body)) head.push('var __vbs_steps = 0;');
    if (onError) head.push('var __vbs_resume = false;');
    if (locals.length) head.push(`var ${locals.map((c) => `${jsVar(c)} = undefined`).join(', ')};`);
    const js = [...head, ...genBlock(body, '', { resume: onError, uid: 0, labels: [] })].join('\n');
    const names = [];
    const vars = {};
    for (const [canon, orig] of used) { names.push(orig); Object.defineProperty(vars, orig, { value: jsVar(canon), enumerable: true, writable: true, configurable: true }); }
    return { ok: true, js, names, vars };
  } catch (e) {
    if (e instanceof VbsSyntaxError) return { ok: false, error: e.message, key: e.key, params: e.params, line: e.line };
    if (e instanceof RangeError) return { ok: false, error: format(N_('Skript zu tief geschachtelt')), key: N_('Skript zu tief geschachtelt') };
    return { ok: false, error: String(e?.message ?? e) };
  }
}

export function vbsRuntimeErrorText(message, tr = format) {
  const m = /^VBScript: ([\s\S]*)$/.exec(String(message));
  if (!m) return String(message);
  for (const key of RUNTIME_TEXTS) {
    const parts = key.split(/{(\w+)}/);
    const re = new RegExp('^' + parts.map((p, k) => (k % 2 ? '([\\s\\S]*)' : p.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))).join('') + '$');
    const hit = re.exec(m[1]);
    if (!hit) continue;
    const names = parts.filter((_, k) => k % 2);
    return 'VBScript: ' + tr(key, Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])));
  }
  return String(message);
}

export const VBS_RUNTIME = `function __vbs_err(t) { throw new Error('VBScript: ' + t); }
function __vbs_onerr(e) {
  if (!__vbs_resume || !e || e.vbsFatal || typeof e.message !== 'string' || e.message.indexOf('VBScript: ') !== 0) throw e;
}
function __vbs_t(f) { try { return f(); } catch (e) { __vbs_onerr(e); return true; } }
function __vbs_val(x) {
  if (x === undefined || x === null) return undefined;
  var t = typeof x;
  if (t === 'number') { if (!Number.isFinite(x)) __vbs_err('Überlauf'); return x; }
  if (t === 'string') return x;
  if (t === 'boolean') return x ? -1 : 0;
  if (t === 'bigint') return __vbs_val(Number(x));
  __vbs_err('Typen unverträglich');
}
function __vbs_parse(s) {
  var m;
  s = s.trim();
  if (s.indexOf('.') < 0 && s.indexOf(',') === s.lastIndexOf(',')) s = s.replace(',', '.');
  if (/^[+-]?(\\d+\\.?\\d*|\\.\\d+)(e[+-]?\\d+)?$/i.test(s)) return Number(s);
  if ((m = /^&h([0-9a-f]{1,8})$/i.exec(s))) { var h = parseInt(m[1], 16); return h <= 0xFFFF ? (h >= 0x8000 ? h - 0x10000 : h) : (h >= 0x80000000 ? h - 0x100000000 : h); }
  return undefined;
}
function __vbs_num(x) {
  x = __vbs_val(x);
  if (x === undefined) return 0;
  if (typeof x === 'number') return x;
  var r = __vbs_parse(x);
  if (r === undefined) __vbs_err('Typen unverträglich: ' + JSON.stringify(x));
  return __vbs_fin(r);
}
function __vbs_fin(r) { if (!Number.isFinite(r)) __vbs_err('Überlauf'); return r === 0 ? 0 : r; }
function __vbs_bank(x) { var f = Math.floor(x), d = x - f; return (d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f) || 0; }
function __vbs_lng(x) { var r = __vbs_bank(__vbs_num(x)); if (r < -2147483648 || r > 2147483647) __vbs_err('Überlauf'); return r; }
function __vbs_CInt(x) { var r = __vbs_bank(__vbs_num(x)); if (r < -32768 || r > 32767) __vbs_err('Überlauf (CInt)'); return r; }
function __vbs_CLng(x) { var r = __vbs_bank(__vbs_num(x)); if (r < -2147483648 || r > 2147483647) __vbs_err('Überlauf (CLng)'); return r; }
function __vbs_CByte(x) { var r = __vbs_bank(__vbs_num(x)); if (r < 0 || r > 255) __vbs_err('Überlauf (CByte)'); return r; }
function __vbs_CDbl(x) { return __vbs_num(x); }
function __vbs_IsNumeric(x) { x = __vbs_val(x); return x === undefined || typeof x === 'number' || __vbs_parse(x) !== undefined ? -1 : 0; }
function __vbs_CBool(x) { return __vbs_if(x) ? -1 : 0; }
function __vbs_Int(x) { return Math.floor(__vbs_num(x)) || 0; }
function __vbs_Fix(x) { return Math.trunc(__vbs_num(x)) || 0; }
function __vbs_Abs(x) { return Math.abs(__vbs_num(x)); }
function __vbs_Sgn(x) { var n = __vbs_num(x); return n > 0 ? 1 : n < 0 ? -1 : 0; }
function __vbs_Round(x, n) {
  var v = __vbs_num(x), d = n === undefined ? 0 : __vbs_lng(n);
  if (d < 0 || d > 16) __vbs_err('Ungültiger Prozeduraufruf (Round)');
  if (d === 0) return __vbs_bank(v);
  var p = Math.pow(10, d), r = __vbs_bank(v * p) / p;
  return Number.isFinite(r) ? r || 0 : v;
}
function __vbs_add(a, b) {
  a = __vbs_val(a); b = __vbs_val(b);
  if ((typeof a === 'string' && (typeof b === 'string' || b === undefined)) || (typeof b === 'string' && a === undefined)) return (a === undefined ? '' : a) + (b === undefined ? '' : b);
  return __vbs_fin(__vbs_num(a) + __vbs_num(b));
}
function __vbs_sub(a, b) { return __vbs_fin(__vbs_num(a) - __vbs_num(b)); }
function __vbs_mul(a, b) { return __vbs_fin(__vbs_num(a) * __vbs_num(b)); }
function __vbs_div(a, b) { a = __vbs_num(a); b = __vbs_num(b); if (b === 0) __vbs_err(a === 0 ? 'Überlauf' : 'Division durch Null'); return __vbs_fin(a / b); }
function __vbs_idiv(a, b) { a = __vbs_lng(a); b = __vbs_lng(b); if (b === 0) __vbs_err('Division durch Null'); return __vbs_fin(Math.trunc(a / b)); }
function __vbs_mod(a, b) { a = __vbs_lng(a); b = __vbs_lng(b); if (b === 0) __vbs_err('Division durch Null'); return (a % b) || 0; }
function __vbs_pow(a, b) {
  a = __vbs_num(a); b = __vbs_num(b);
  if ((a < 0 && !Number.isInteger(b)) || (a === 0 && b < 0)) __vbs_err('Ungültiger Prozeduraufruf (^)');
  return __vbs_fin(Math.pow(a, b));
}
function __vbs_neg(a) { return __vbs_fin(-__vbs_num(a)); }
function __vbs_str(x) {
  x = __vbs_val(x);
  if (x === undefined) return '';
  if (typeof x === 'string') return x;
  if (x === 0) return '0';
  var p = Math.abs(x).toExponential(14).split('e'), e = Number(p[1]), d = p[0].replace('.', '').replace(/0+$/, ''), s;
  if (e >= 15 || (e < 0 && -e - 1 + d.length > 15)) s = d.charAt(0) + (d.length > 1 ? '.' + d.slice(1) : '') + 'E' + (e < 0 ? '-' : '+') + (Math.abs(e) < 10 ? '0' : '') + Math.abs(e);
  else if (e < 0) s = '0.' + '0'.repeat(-e - 1) + d;
  else s = d.length <= e + 1 ? d + '0'.repeat(e + 1 - d.length) : d.slice(0, e + 1) + '.' + d.slice(e + 1);
  return (x < 0 ? '-' : '') + (__vbs_dec === ',' ? s.replace('.', ',') : s);
}
function __vbs_cat(a, b) { return __vbs_str(a) + __vbs_str(b); }
function __vbs_and(a, b) { return __vbs_lng(a) & __vbs_lng(b); }
function __vbs_or(a, b) { return __vbs_lng(a) | __vbs_lng(b); }
function __vbs_xor(a, b) { return __vbs_lng(a) ^ __vbs_lng(b); }
function __vbs_eqv(a, b) { return ~(__vbs_lng(a) ^ __vbs_lng(b)); }
function __vbs_imp(a, b) { return ~__vbs_lng(a) | __vbs_lng(b); }
function __vbs_not(a) { return ~__vbs_lng(a); }
function __vbs_cmp(a, b) {
  a = __vbs_val(a); b = __vbs_val(b);
  if (a === undefined) a = typeof b === 'string' ? '' : 0;
  if (b === undefined) b = typeof a === 'string' ? '' : 0;
  var sa = typeof a === 'string', sb = typeof b === 'string';
  if (sa !== sb) { if (sa) a = __vbs_num(a); else b = __vbs_num(b); }
  return a < b ? -1 : a > b ? 1 : 0;
}
function __vbs_eq(a, b) { return __vbs_cmp(a, b) === 0 ? -1 : 0; }
function __vbs_ne(a, b) { return __vbs_cmp(a, b) !== 0 ? -1 : 0; }
function __vbs_lt(a, b) { return __vbs_cmp(a, b) < 0 ? -1 : 0; }
function __vbs_gt(a, b) { return __vbs_cmp(a, b) > 0 ? -1 : 0; }
function __vbs_le(a, b) { return __vbs_cmp(a, b) <= 0 ? -1 : 0; }
function __vbs_ge(a, b) { return __vbs_cmp(a, b) >= 0 ? -1 : 0; }
function __vbs_selm(s, c) {
  s = __vbs_val(s); c = __vbs_val(c);
  if (s === undefined) s = typeof c === 'string' ? '' : 0;
  if (c === undefined) c = typeof s === 'string' ? '' : 0;
  if (typeof s === 'string' && typeof c === 'number') return __vbs_num(s) === c;
  if (typeof s === 'number' && typeof c === 'string') { var n = __vbs_parse(c); return n !== undefined && n === s; }
  return s === c;
}
function __vbs_fchk(v, to, step) { v = __vbs_num(v); return step >= 0 ? v <= to : v >= to; }
function __vbs_if(x) {
  x = __vbs_val(x);
  if (typeof x === 'string') { var s = x.trim().toLowerCase(); if (s === 'true') return true; if (s === 'false') return false; }
  return __vbs_num(x) !== 0;
}
function __vbs_loop(n) {
  if (n > ${VBS_MAX_LOOPS}) { var e = new Error('VBScript: Schleife läuft mehr als ${VBS_MAX_LOOPS}-mal (Endlosschleife?)'); e.vbsFatal = true; throw e; }
}
`;
