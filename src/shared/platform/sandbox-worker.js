
import { INLINE_RUNNER_SOURCE, INLINE_LOG_NAMES } from '../core/calc/inline.js';
import { JSCRIPT_RELAX_SOURCE } from '../core/calc/jscript.js';

import { MAX_TEXT_LENGTH } from '../core/calc/script-write.js';

export const MAX_PROTOCOL_TEXT = 8 * 1024 * 1024;
export const MAX_WRITES = 20000;

export const SANDBOX_ALLOWED_GLOBALS = [
  'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Math', 'JSON', 'Reflect', 'Proxy', 'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet',
  'Date', 'RegExp', 'Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'AggregateError',
  'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'Iterator',
  'globalThis', 'self', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
  'Infinity', 'NaN', 'undefined', 'constructor',
];

export const SANDBOX_ENV_GLOBALS = ['Log', 'info', 'warn', 'warning', 'error', 'debug', 'trace', 'log', 'print', 'ApplicationProgram'];

export const buildWorkerSource = (ext = {}) => `'use strict';
(function () {
  // Gesicherte Referenzen (vor jedem fremden Code; nur diese benutzt der Prolog danach)
  var G = self;
  var send = G.postMessage.bind(G);
  var listen = G.addEventListener.bind(G);
  var gEval = G.eval;
  var apply = Reflect.apply, ownKeys = Reflect.ownKeys, del = Reflect.deleteProperty, getProto = Object.getPrototypeOf,
      gopd = Object.getOwnPropertyDescriptor, defProp = Object.defineProperty, create = Object.create, hasOwn = Object.prototype.hasOwnProperty,
      sIndexOf = String.prototype.indexOf, Str = String, Err = Error, Prx = Proxy;
  // Eigenschaftsbeschreibungen OHNE Prototyp: ein Skript kann Object.prototype.get/set/value/… setzen, ein Literal { value: … } würde sie erben und defineProperty würde werfen
  function dataDesc(v) { var d = create(null); d.value = v; d.writable = true; d.enumerable = true; d.configurable = true; return d; }
  function accDesc(en, g, st) { var d = create(null); d.enumerable = en; d.get = g; d.set = st; return d; }
  function add(a, v) { defProp(a, a.length, dataDesc(v)); }
  function put(o, k, v) { defProp(o, k, dataDesc(v)); }
  // Ausführer der Element-Form (ParameterCalculations „Inline“, src/shared/core/calc/inline.js): vor jedem fremden Code angelegt (sichert seine Referenzen selbst);
  // beim ersten Lauf friert er die Intrinsics ein – Berechnungen laufen deshalb in einem eigenen Worker ohne Skript der Applikation (sandbox.js runnerFor(''))
  // Ohne 'unsafe-eval' (Seitenrichtlinie) scheitert das: der Worker bleibt für die übrigen Nachrichten erreichbar, 'inline' antwortet mit dem Fehler
  var runInline = null, inlineErr = '', inlineScript = '';   // inlineScript: Skript der Applikation für Läufe der Func-Form in der Rekonstruktion (einmal je Worker, Nachricht 'script')
  try { runInline = gEval(${JSON.stringify(INLINE_RUNNER_SOURCE)})(G); } catch (e) { inlineErr = Str(e && e.message ? e.message : e); }
  // JScript-Nachsicht für das Skript der Applikation (jscript.js), vor fremdem Code angelegt
  // Ohne 'unsafe-eval' schlägt auch das fehl: dann keine Nachsicht, der Worker bleibt erreichbar
  var jscriptRelax = null;
  try { jscriptRelax = gEval(${JSON.stringify('(' + JSCRIPT_RELAX_SOURCE + ')')}); } catch (e) { /* ohne unsafe-eval: keine Nachsicht */ }
  var ALLOW = create(null);
  var ALLOWED = ${JSON.stringify(SANDBOX_ALLOWED_GLOBALS) };
  for (var ai = 0; ai < ALLOWED.length; ai++) ALLOW[ALLOWED[ai]] = 1;
${ext.pre ?? ''}
  // Wand 1: alles außer der Erlaubt-Liste von self und der gesamten Prototypkette entfernen (bis Object.prototype, der zum Sprachkern gehört)
  var lockDetail = '';
  (function () {
    var failed = '';
    for (var o = G; o && o !== Object.prototype; o = getProto(o)) {
      var keys = ownKeys(o);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (typeof k !== 'string' || ALLOW[k]) continue;
        var d = gopd(o, k);
        if (apply(del, null, [o, k]) && !apply(hasOwn, o, [k])) continue;
        // nicht entfernbar: nur reine Konstanten (Zahl/Text, nicht schreibbar) bleiben stehen – ohne Wirkung; alles andere macht den Worker unbrauchbar
        if (d && 'value' in d && !d.writable && (typeof d.value === 'number' || typeof d.value === 'string')) continue;
        failed += (failed ? ', ' : '') + k;
      }
    }
    lockDetail = failed;
  })();
  // ETS-Skriptumgebung: Protokollfunktionen gibt es als Log.xyz(...) und global als xyz(...) – alle ohne Wirkung
  var Log = {};
  var logNames = ${JSON.stringify(INLINE_LOG_NAMES)};
  for (var li = 0; li < logNames.length; li++) { Log[logNames[li]] = function () {}; G[logNames[li]] = Log[logNames[li]]; }
  G.Log = Log;
  // Meldungen der Applikation (Static/Messages) in der Sprache des Geräts – je Aufruf gesetzt (msgs: [[Name, Nummer, Text], …]);
  // ApplicationProgram.getMessage (Prüfungen) und device.getMessage (EventHandler) liefern denselben Text nach Name oder Nummer
  var msgs = [];
  function getMessage(k) {
    for (var i = 0; i < msgs.length; i++) if (msgs[i][0] === Str(k) || msgs[i][1] === Str(k)) return msgs[i][2];
    return '';
  }
  G.ApplicationProgram = { getMessage: getMessage };
  // Eigene Fehler (Online-Zugriff, nicht unterstützte Methode): fester Code statt Text – der Hauptthread übersetzt. Erkannt wird der Fehler an seiner
  // Identität (ownErr), nie an Eigenschaften, die ein Skript setzen könnte; fängt das Skript ihn und wirft etwas anderes, geht nur dessen Text zurück.
  var ownErr = null, ownCode = '', ownName = '';
  function fail(code, name, text) {
    ownCode = code; ownName = name;
    ownErr = new Err(text !== undefined ? text : code === 'offline' ? 'Online-Zugriff (Geräteverbindung) ist hier nicht möglich' : name + '() wird hier nicht unterstützt');
    throw ownErr;
  }
  // Objekte, die ein Skript benutzt (device/online/progress): unbekannte Methoden liefern eine klare Meldung statt eines TypeError
  function guard(name, target, quiet) {
    // Handler ohne Prototyp und nur mit get: ein Skript kann über Object.prototype keine weiteren Traps (set, has, apply …) unterschieben
    var handler = create(null);
    handler.get = function (t, k) {
      if (k in t) return t[k];
      if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined;
      return quiet ? function () {} : function () { fail('unsupported', name + '.' + Str(k)); };
    };
    return new Prx(target, handler);
  }
  // Text eines geworfenen Werts; null, wenn er sich nicht darstellen lässt (toString wirft, Objekt ohne Prototyp, werfender Proxy) – dann antwortet der Worker mit dem festen
  // Code „thrown“ statt gar nicht (ein Handler ohne Zeitgrenze würde sonst ewig warten); full: Str(e) statt der Meldung
  var textOf = function (e, full) { try { return full ? Str(e) : Str(e && e.message ? e.message : e); } catch (x) { return null; } };
  var textReply = function (type, id, e, full) {
    var t = textOf(e, full);
    return t === null ? { type: type, id: id, error: 'Fehler', code: 'thrown' } : { type: type, id: id, error: t };
  };
  // Antwort auf einen Handler-Fehler: eigener Fehler → fester Code (ohne Text des Skripts), sonst der Text des Skriptfehlers
  var errReply = function (id, e) {
    if (ownErr !== null && e === ownErr) return { type: 'result', id: id, error: 'Fehler', code: ownCode, name: ownName };
    return textReply('result', id, e, false);
  };
${ext.api ?? ''}
  // Offline-Handler (PAR-38): Zufall und Uhr je Klick festhalten, damit jede Wiederholung des Handlers dieselben Werte sieht. Nur auf Anforderung der Seite (eigene Eigenschaft seed der
  // Nachricht init), vor dem Skript; keine neue globale Funktion, dem Skript wird nichts zusätzlich erreichbar. Zufall: Folge aus dem Startwert. Uhr: beginnt beim Klick und geht mit jedem
  // Ablesen 1 ms weiter – so endet auch eine Warteschleife über Date, ohne echte Zeit zu verbrauchen. Date mit Argumenten rechnet unverändert.
  function steady(seed, now) {
    var s = seed | 0, time = now, D = Date, make = Reflect.construct, imul = Math.imul;
    var hide = function (o, k, v) { var d = dataDesc(v); d.enumerable = false; defProp(o, k, d); };
    var tick = function () { return time++; };
    hide(Math, 'random', function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = imul(s ^ (s >>> 15), 1 | s);
      t = (t + imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    });
    hide(D, 'now', tick);
    var h = create(null);
    h.construct = function (t, a, nt) { return make(t, a.length ? a : [tick()], nt); };
    h.apply = function () { return Str(make(D, [tick()])); };
    var P = new Prx(D, h);
    hide(D.prototype, 'constructor', P);
    hide(G, 'Date', P);
  }
  function onMessage(ev) {
    var m = ev.data || {};
    // Prolog nicht abgesichert (Eigenschaft nicht entfernbar): geschlossen scheitern, kein Skript ausführen; fester Code, der Hauptthread übersetzt
    if (lockDetail) { send({ type: ${ext.readyOn ?? "m.type === 'init'"} ? 'ready' : 'result', id: m.id, code: 'locked', detail: lockDetail }); return; }
${ext.config ?? ''}
    if (m.type === 'init') {
${ext.init ?? ''}
      if (apply(hasOwn, m, ['seed'])) steady(m.seed, m.now);
      try {
        try { gEval(m.script); }
        catch (e0) {
          // JScript-Nachsicht (src/shared/core/calc/jscript.js): nach einem SyntaxError ein zweiter Versuch ohne das Semikolon zwischen } und else
          if (!(e0 instanceof SyntaxError) || !jscriptRelax) throw e0;
          var rs = jscriptRelax(m.script);
          if (rs === m.script) throw e0;
          gEval(rs);
        }
        send({ type: 'ready', id: m.id });
      }
      catch (e) { send(textReply('ready', m.id, e, true)); }
      return;
    }
    if (m.type === 'event') {
      var f = G[m.fn];
      if (typeof f !== 'function') { send({ type: 'result', id: m.id, error: 'Fehler', code: 'missing', name: Str(m.fn) }); return; }
      // device-Objekt wie in der ETS: Parameter nach Name / Referenz-Id, mit .value (lesen/schreiben), .parameterRefId, .isActive
      var refs = m.refs, vals = m.vals, act = m.act, nms = m.names;
      msgs = m.msgs || [];
      ownErr = null;
      var idx = create(null), byName = create(null), objs = create(null);
      for (var i = 0; i < refs.length; i++) {
        idx[refs[i]] = i;
        if (!byName[nms[i]]) byName[nms[i]] = [];
        add(byName[nms[i]], i);
      }
      // Schreibzugriffe (PAR-38): Seite rechnet die Wirkung, der Worker wendet sie an (script-write.js wire)
      var count = 0, chars = 0${ext.effect ? '' : `;
      var fx = apply(hasOwn, m, ['fx']) ? m.fx : [], at = 0, over = false, wref = [], wv = [], wx = [], wu = []`};
      var write = function (i, v) {
        // Text, endliche Zahl, Wahrheitswert und null gehen hinaus; alles andere als Kennung x (script-write.js decodeRaw)
        var t = typeof v, nv = v, x = '';
        if (v === undefined || v === null) nv = null;
        else if (t === 'string') { if (v.length > ${MAX_TEXT_LENGTH}) { nv = null; x = 'long'; } }
        else if (t === 'number') { if (v - v !== 0) { nv = null; x = v !== v ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity'; } }
        else if (t !== 'boolean') { nv = null; x = '?'; }
        if (count >= ${MAX_WRITES}) { ${ext.effect ? '' : "over = 'writes'; "}fail('writes', '', 'Zu viele Schreibzugriffe'); }
        if (typeof nv === 'string' && (chars += nv.length) > ${MAX_PROTOCOL_TEXT}) { ${ext.effect ? '' : "over = 'text'; "}fail('writes', 'text', 'Zu viel Text'); }
        count++;
        ${ext.effect ? `var w = ${ext.effect}(refs[i], nv, x), q;` : `var j = -1;
        for (var s = at; s < fx.length && s < at + 2000; s++) if (fx[s].r === refs[i] && fx[s].v === nv && fx[s].x === x) { j = s; break; }
        add(wref, refs[i]); add(wv, nv); add(wx, x); add(wu, j);
        if (j < 0) { vals[i] = v; return; }
        at = j + 1;
        var w = fx[j], q;`}
        if (w.e !== null) fail('write', Str(count - 1), w.e);
        for (q = 0; q < w.c.length; q++) if (idx[w.c[q]] !== undefined) vals[idx[w.c[q]]] = w.n[q];
        for (q = 0; q < w.on.length; q++) if (idx[w.on[q]] !== undefined) act[idx[w.on[q]]] = 1;
        for (q = 0; q < w.off.length; q++) if (idx[w.off[q]] !== undefined) act[idx[w.off[q]]] = 0;
      };
${ext.effect ? '' : `      var protocol = function () { return { refs: wref, vals: wv, odd: wx, used: wu, over: over }; };
`}      var obj = function (i) {
        if (objs[i]) return objs[i];
        var o = { parameterRefId: refs[i], name: nms[i] };
        var rd = function () { return vals[i]; }, wr = function (v) { write(i, v); };
        defProp(o, 'isActive', accDesc(true, function () { return !!act[i]; }, function () {}));   // folgt den Wirkungen der Schreibzugriffe
        defProp(o, 'value', accDesc(true, rd, wr));
        defProp(o, 'Value', accDesc(false, rd, wr));   // die .NET-API der ETS schreibt auch .Value (Großschreibung)
        return (objs[i] = o);
      };
      var getByName = function (n) {
          var l = byName[n];
          if (!l) throw new Err('Parameter „' + n + '“ nicht gefunden');
          // Werte gelten je Ref: gleichnamige Refs der Modulinstanz – die aktive zuerst, sonst die erste
          var c = [], pick;
          for (var a = 0; a < l.length; a++) if (!m.inst || apply(sIndexOf, refs[l[a]], [m.inst + '_']) === 0) add(c, l[a]);
          if (!c.length) c = l;
          for (var b = 0; b < c.length && pick === undefined; b++) if (act[c[b]]) pick = c[b];
          return obj(pick !== undefined ? pick : c[0]);
      };
      var getById = function (id) {
          if (idx[id] === undefined) throw new Err('Parameter-Referenz „' + id + '“ nicht gefunden');
          return obj(idx[id]);
      };
      // GetParameterByName/GetParameterById: Schreibweise der .NET-API der ETS (MDT-Skripte), gleiche Wirkung
      var device = guard('device', { getParameterByName: getByName, GetParameterByName: getByName, getParameterById: getById, GetParameterById: getById, getMessage: getMessage });
      // Online-Zugriff gibt es hier nicht: alle Aufrufe der offiziellen API werfen denselben Fehler (Code „offline“, der Hauptthread übersetzt)
      var offline = function () { fail('offline', ''); };
      var online = ${ext.onlineExpr ?? `guard('online', { connect: offline, disconnect: offline, invokeFunctionProperty: offline, readFunctionProperty: offline,
        writeProperty: offline, readProperty: offline, getMaxApduLength: offline })`};
      var progress = ${ext.progressExpr ?? `guard('progress', { setText: function () {}, setProgress: function () {}, isCanceled: function () { return false; } }, true)`};
      try {
        f(device, online, progress, m.context);
        ${ext.flush ?? ''}
        send({ type: 'result', id: m.id${ext.effect ? '' : ', output: protocol()'} });
      } catch (e) {
        ${ext.flush ?? ''}
        var rep = errReply(m.id, e);
        ${ext.effect ? '' : "put(rep, 'output', protocol());"}
        send(rep);
      }
      return;
    }
    if (m.type === 'validate') {
      var vf = G[m.fn];
      if (typeof vf !== 'function') { send({ type: 'result', id: m.id, error: 'Fehler', code: 'missing', name: Str(m.fn) }); return; }
      msgs = m.msgs || [];
      try {
        var r = vf(m.input, m.changed, m.prev, m.context);
        var ok = r === null || r === undefined || r === true || (typeof r === 'number' && r !== 0);
        send({ type: 'result', id: m.id, output: { ok: ok, message: ok ? '' : (typeof r === 'string' ? r : '') } });
      } catch (e) { send(textReply('result', m.id, e, false)); }
      return;
    }
    // Element-Form einer ParameterCalculation: Code mit eigenem Bereich je Lauf (Sloppy Mode, implizite Globale bleiben im Lauf), Antwort als JSON-Text
    if (m.type === 'script') { inlineScript = typeof m.script === 'string' ? m.script : ''; send({ type: 'result', id: m.id, output: '' }); return; }
    if (m.type === 'inline') {
      if (!runInline) { send({ type: 'result', id: m.id, error: inlineErr || 'Fehler' }); return; }
      // run fängt Fehler selbst ab und antwortet immer mit Text (JSON-Liste oder „!Fehler“, src/shared/core/calc/inline.js outputError)
      try { send({ type: 'result', id: m.id, output: runInline((m.func ? inlineScript + '\\n' : '') + Str(m.code), m.names, m.vals, m.outs) }); }
      catch (e) { send(textReply('result', m.id, e, true)); }
      return;
    }
    if (m.type === 'call') {
      var fn = G[m.fn];
      if (typeof fn !== 'function') { send({ type: 'result', id: m.id, error: 'Fehler', code: 'missing', name: Str(m.fn) }); return; }
      // zurück gehen nur die Schlüssel des ursprünglichen Ausgabeobjekts (ein Skript kann die Antwort nicht um beliebig viele Einträge aufblähen)
      var out = m.output, outKeys = ownKeys(out);
      try {
        fn(m.input, out, m.context);
        var res = {};
        for (var q = 0; q < outKeys.length; q++) if (typeof outKeys[q] === 'string') put(res, outKeys[q], out[outKeys[q]]);
        send({ type: 'result', id: m.id, output: res });
      } catch (e) { send(textReply('result', m.id, e, true)); }
    }
  }
  // Jede Nachricht wird beantwortet: wirft der Prolog selbst (z. B. durch vergiftete Prototypen), antwortet der Worker mit dem festen Code „thrown“ statt zu schweigen
  listen('message', function (ev) {
    try { onMessage(ev); }
    catch (x) { var m = ev.data || {}; send({ type: ${ext.readyOn ?? "m.type === 'init'"} ? 'ready' : 'result', id: m.id, error: 'Fehler', code: 'thrown' }); }
  });
  // Start fertig (Prolog gelaufen, Schleife hört): Meldung ohne Auftrags-Id. Erst ab hier zählt der Hauptthread die Zeitgrenzen der Aufträge (sandbox.js createRunner) –
  // der Start selbst dauerte unter Last länger als die 3 s eines Skripts. Ein Skript kann sie nicht senden (send liegt in der Closure); vortäuschen brächte nur eine frühere Frist.
  send({ type: 'started' });
})();`;

export const SANDBOX_WORKER_SOURCE = buildWorkerSource();
